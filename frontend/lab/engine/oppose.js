// @ts-check
// Blown highlights rebuilt on the sensor's own sites, before the demosaic looks at them: darktable's "inpaint opposed"
// (Hanno Schwalm, darktable src/iop/hlreconstruct/opposed.c, GPL 3; this repository is GPL 3 too and keeps its
// sources), laid out for X-Trans. Each colour clips at its own level (raw's 0.97 of white: this sensor's blue stops
// about 2 % short of it, engine/raw/README.md). A clipped site's colour is guessed from the two others round it, in
// the 3 x 3 sense: each colour's mean over the 3 x 3 sites about it, white-balanced, then the cube of the mean cube
// root of the two that are not the site's own (the "opposed" reference). The photo's own colours near its clipped
// places say how far real colours sit from that reference (the chroma offset): the decoder measures it once for the
// photo over the unclipped sites of a clipped cell's dilated neighbourhood, three cells round (engine/raw/src/lib.rs
// `chroma`, the metadata's `chroma`), and that same figure is used here, so the fitted view (which rebuilds the
// editing copy's 3 x 3 cells the same way: wgsl.js `rebuild`) and the full-size views agree. A clipped site then
// reads max(its own value, reference + offset): never less than it recorded.
//
// Until 2026-11 the rebuild ran only after the demosaic, on its RGB: green made from clipped greens, red and blue as
// ratios to that green, and the 3 x 3 colour guess taken against values already flattened. Here every pass of the
// demosaic (demosaic.js `raw`) reads the rebuilt sites instead. The demosaic's result is still held to the sensor's
// white (its form is 16 bits of 0..1): what is above it the frame pass lifts again from the flagged colours, as it
// does for the editing copy, so the two stay one picture.
//
// Memory: no buffer of its own. One pass (`oppose`) writes the rebuilt value of each site of the rectangle and 18
// round it as half floats (two to a u32) into the demosaic's result buffer, which nothing else uses until its last
// pass (`pick`) writes the result there; a read from further out (a retouched spot's source) works it out again.

/** Sites round the rectangle whose rebuilt values `oppose` keeps (the first look reads 16 out: guess's reach and 4). */
export const MARGIN = 18;

/** Appended to demosaic.js's shader; uses its names (d, mosaic, fold, colour). */
export const OPPOSE = /* wgsl */ `
@group(0) @binding(9) var<storage, read_write> opp: array<u32>;   // the rebuilt sites (half floats, two a u32): the rectangle and ${MARGIN} more each way
fn site(p: vec2i) -> f32 { return (f32(textureLoad(mosaic, p, 0).r) - d.black) * d.scale; }   // p inside the frame
fn mask3(k: u32) -> vec3f { return vec3f(f32(k == 0u), f32(k == 1u), f32(k == 2u)); }   // (no vector indexed by a number known only as it runs: Mali)
// the site at p (inside the frame), v its own reading (clipped), rebuilt
fn opposed(p: vec2i, v: f32) -> f32 {
  var m = vec3f(0.0); var n = vec3f(0.0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let t = fold(p + vec2i(i, j)); let k = mask3(colour(t)); m += k * max(site(t), 0.0); n += k;
  } }
  let r = pow(m * d.wb.xyz / max(n, vec3f(1.0)), vec3f(1.0 / 3.0)); let me = mask3(colour(p));
  let half = 0.5 * dot(r, vec3f(1.0) - me); let wb = dot(d.wb.xyz, me);
  return max(v, (half * half * half + dot(d.hl.xyz, me) * wb) / wb);
}
fn oppAt(q: vec2i) -> i32 {   // where q's value is kept, or -1 when it lies beyond what oppose made
  let s = q - d.at.xy + ${MARGIN}; let ww = (d.at.z + ${2 * MARGIN} + 1) & ~1;
  if (any(s < vec2i(0)) || s.x >= ww || s.y >= d.at.w + ${2 * MARGIN}) { return -1; }
  return s.y * ww + s.x;
}
// a site's reading (q anywhere: off the frame, the same colour's site a whole number of patterns in), its clipped colours rebuilt
fn own(q: vec2i) -> f32 {
  let p = fold(q); let v = site(p);
  if (v < CLIP || d.hl.w == 0.0) { return v; }
  let i = oppAt(q); if (i < 0) { return unpack2x16float(pack2x16float(vec2f(opposed(p, v), 0.0))).x; }   // (rounded as a kept one is: a site's value never depends on the rectangle made round it)
  let two = unpack2x16float(opp[u32(i) >> 1u]); return select(two.x, two.y, (i & 1) == 1);
}
@compute @workgroup_size(8, 8)
fn oppose(@builtin(global_invocation_id) id: vec3u) {
  let ww = (d.at.z + ${2 * MARGIN} + 1) & ~1;
  if (i32(id.x) * 2 >= ww || i32(id.y) >= d.at.w + ${2 * MARGIN}) { return; }
  let q = d.at.xy - ${MARGIN} + vec2i(i32(id.x) * 2, i32(id.y)); let on = d.hl.w != 0.0;
  let p0 = fold(q); let v0 = site(p0); let p1 = fold(q + vec2i(1, 0)); let v1 = site(p1);
  opp[id.y * u32(ww / 2) + id.x] = pack2x16float(vec2f(select(v0, opposed(p0, v0), on && v0 >= CLIP), select(v1, opposed(p1, v1), on && v1 >= CLIP)));
}`;

/** Bytes the rebuilt sites of a rectangle up to w x h take (they lie in the demosaic's result buffer, which must hold them). @param {number} w @param {number} h */
export const oppBytes = (w, h) => (((w + 2 * MARGIN + 1) & ~1) * (h + 2 * MARGIN) * 2 + 3) & ~3;
