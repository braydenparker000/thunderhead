// @ts-check
// Geometry: where each pixel of the finished picture comes from on the sensor. One pass makes a copy of the
// photo already laid out as the picture (cropped, straightened, turned upright, the lens's distortion, colour
// fringing and darkened corners undone: lens.js), in the editing copy's own form, so the frame pass stays one
// read a pixel and every control costs what it did. The same pass serves the editing copy and, a rectangle at
// a time, the sensor's own pixels (full.js).
//
// From a point of the picture back to the sensor: out of the crop and its straighten angle, through the
// perspective, across the flips, back through the quarter turns, then outwards or inwards along the line from
// the centre by the lens table, once for each colour.
import { N, REACH, lensTable, trimLens } from './lens.js';
import { frame, isNone } from './crop.js';
import { SPOTS, SPOT_ROWS, mendWGSL } from './mend.js';

const ROT = /** @type {Record<string, number>} */ ({ Rotate90: 1, Rotate180: 2, Rotate270: 3 });
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** @typedef {{ W: number, H: number, rot: number, flip: number, cos: number, sin: number, cx: number, cy: number, ow: number, oh: number, h: number[], lens: Float32Array, head: number, unfringe?: Float32Array | null, spots?: Float32Array | null,
 *   patches?: { rows: Float32Array, atlas: { key: string, w: number, h: number, data: Uint16Array } } | null }} Geo
 * the sensor's size; quarter turns; flips (1 across, 2 down); the straighten angle; the crop's centre in the
 * upright picture; the picture's size; the perspective's 3 × 3; the lens table and its largest gain */

/** A photo's geometry. @param {any} meta the decoder's (orientation, fullWidth, fullHeight, lens)
 * @param {{ distortion?: number, vignetting?: number, profile?: boolean, ca?: boolean, crop?: import('./crop.js').Crop | null }} [o] the lens corrections added by
 * hand, each −1..1; the crop (none: the whole upright picture) @returns {Geo} */
export function geometry(meta, o = {}) {
  const W = meta.fullWidth, H = meta.fullHeight, rot = ROT[meta.orientation] || 0, [uw, uh] = rot % 2 ? [H, W] : [W, H];
  const profile = o.profile !== false, ca = o.ca !== false, one = () => new Float32Array(N * 4).fill(1);
  const lens = lensTable(trimLens(meta.lens, profile, ca), W, H, o.distortion || 0, o.vignetting || 0) || one();
  // Chromatic aberration off where the demosaic laid red and blue on green's places already (`aligned`, every L0 scene of a
  // lens with a fringe table): the warp puts the fringe back, reading red at k_g²/k_r (where the demosaic took it from)
  let unfringe = /** @type {Float32Array | null} */ (null);
  if (!ca && meta.lens && (meta.lens.red.some(Boolean) || meta.lens.blue.some(Boolean))) {
    const full = lensTable(trimLens(meta.lens, profile, true), W, H, o.distortion || 0, o.vignetting || 0) || one();
    unfringe = lens.slice();
    for (let j = 0; j < N * 4; j += 4) { const k = lens[j + 1]; unfringe[j] = (k * k) / full[j]; unfringe[j + 2] = (k * k) / full[j + 2]; }
  }
  let head = 1;
  for (let j = 3; j < lens.length; j += 4) head = Math.max(head, lens[j]);
  if (!o.crop || isNone(o.crop)) return { W, H, rot, flip: 0, cos: 1, sin: 0, cx: uw / 2, cy: uh / 2, ow: uw, oh: uh, h: IDENTITY, lens, head, unfringe };
  // the crop's frame in its box, enlarged (cos holds the enlargement: the crop's own turns and flips are in its 3 × 3);
  // the picture's size in whole editing-copy pixels
  const c = frame(o.crop, uw, uh), cell = W / meta.width || 3, whole = (/** @type {number} */ v) => Math.max(8 * cell, Math.round(v / cell) * cell);
  return { W, H, rot, flip: 0, cos: c.mag, sin: 0, cx: c.rect.x + c.rect.w / 2, cy: c.rect.y + c.rect.h / 2, ow: whole(c.ow), oh: whole(c.oh), h: c.h, lens, head, unfringe };
}
/** Where a point of the picture was recorded on the sensor (both in sensor pixels, a pixel's middle at .5).
 * @param {Geo} g @param {number} x @param {number} y @param {number} [colour] 0 red, 1 green, 2 blue */
export function toSensor(g, x, y, colour = 1) {
  const dx = x - g.ow / 2, dy = y - g.oh / 2, [uw, uh] = g.rot % 2 ? [g.H, g.W] : [g.W, g.H], m = g.h;
  let ux = g.cx + dx * g.cos - dy * g.sin, uy = g.cy + dx * g.sin + dy * g.cos;
  const q = m[6] * ux + m[7] * uy + m[8]; [ux, uy] = [(m[0] * ux + m[1] * uy + m[2]) / q, (m[3] * ux + m[4] * uy + m[5]) / q];
  if (g.flip & 1) ux = uw - ux;
  if (g.flip & 2) uy = uh - uy;
  return fromUpright(g, ux, uy, colour);
}
/** From a point of the upright, uncropped picture (in its pixels) to the sensor: back through the quarter turns,
 * then along the lens table. @param {Geo} g @param {number} ux @param {number} uy @param {number} [colour] */
export function fromUpright(g, ux, uy, colour = 1) {
  const [sx, sy] = [[ux, uy], [uy, g.H - ux], [g.W - ux, g.H - uy], [g.W - uy, ux]][g.rot];
  const vx = sx - g.W / 2, vy = sy - g.H / 2, t = Math.min(1, Math.hypot(vx, vy) / Math.hypot(g.W / 2, g.H / 2) / REACH) * (N - 1), i = Math.min(N - 2, Math.floor(t));
  const k = g.lens[i * 4 + colour] + (g.lens[(i + 1) * 4 + colour] - g.lens[i * 4 + colour]) * (t - i);
  return [g.W / 2 + vx * k, g.H / 2 + vy * k];
}
/** The sensor rectangle a rectangle of the picture draws on: [x, y, w, h], whole pixels, with room (`pad` on every
 * side) for the resampling's neighbours, sharpening's rounds and noise reduction's neighbourhoods (denoise.js), kept
 * on the sensor. @param {Geo} g @param {number} X @param {number} Y @param {number} w @param {number} h @param {number} [pad] */
export function reach(g, X, Y, w, h, pad = 36) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const see = (/** @type {number} */ x, /** @type {number} */ y) => { for (const c of [0, 2]) { const [sx, sy] = toSensor(g, x, y, c); x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); } };
  for (let i = 0; i <= 16; i++) { see(X + (w * i) / 16, Y); see(X + (w * i) / 16, Y + h); see(X, Y + (h * i) / 16); see(X + w, Y + (h * i) / 16); }
  const ax = Math.max(0, Math.floor(x0) - pad), ay = Math.max(0, Math.floor(y0) - pad);
  return [ax, ay, Math.max(8, Math.min(g.W, Math.ceil(x1) + pad) - ax), Math.max(8, Math.min(g.H, Math.ceil(y1) + pad) - ay)];
}

/** Remove's patches (patch.js) the pass holds, and their rows in its settings (declared before the code, which reads them). */
export const PATCHES = 8, PATCH_ROWS = 1 + PATCHES * 2;
/** The pass's code (graph/nodes/warp.js runs it with offsets: graph/wgsl/frame.js `edit`). */
export const WARP = /* wgsl */ `
struct G { out: vec4f,    // this pass's first pixel in the picture (x, y); picture pixels to one of this pass's; unused
           pic: vec4f,    // the picture's size; the cosine and sine of its straighten angle
           crop: vec4f,   // the crop's centre in the upright picture; the upright picture's size
           h0: vec4f, h1: vec4f, h2: vec4f,   // the perspective, a row each
           src: vec4f,    // the source's first pixel on the sensor (x, y); sensor pixels to one of its; 1 / the largest gain
           sen: vec4f,    // the sensor's size; unused
           dims: vec4u,   // this pass's size; the source's size
           mode: vec4u,   // quarter turns; flips (1 across, 2 down); 1: fine (cubic, each colour from its own place), 2: fine, the colours already in place, + 4: Lanczos-3 in place of the cubic; spots to retouch
           lens: array<vec4f, ${N}>,     // by distance from the centre: red, green and blue's shift, the gain
           sp: array<vec4f, ${SPOTS * SPOT_ROWS}>,   // retouching (heal.js), for the editing copy: the sensor's own pixels come already retouched
           pt: array<vec4f, ${PATCH_ROWS}>,       // Remove's patches (patch.js): counts and the atlas's size; then a patch's sensor rectangle, and its place in the atlas (x, opacity, w, h)
           off: vec4u };                           // graph word offsets & output stride: (srcOff, dstOff, dstStride, 0) as native u32 (never subnormal f32 bitcast)
@group(0) @binding(0) var<storage, read> src: array<u32>;
@group(0) @binding(1) var<uniform> g: G;
@group(0) @binding(2) var<storage, read_write> dst: array<u32>;
@group(0) @binding(3) var patches: texture_2d<u32>;
// Remove's fill at a place on the sensor: the patches over it laid on in turn, each by its own weight (bilinear between
// its pixels, the editing copy's, so the same at every zoom and in the export)
fn patched(at: vec2f, raw: vec3f) -> vec3f {
  var v = raw; let pn = u32(g.pt[0].x);
  for (var i = 0u; i < pn; i++) {
    let r = g.pt[1u + i * 2u]; if (at.x < r.x || at.y < r.y || at.x >= r.z || at.y >= r.w) { continue; }
    let a = g.pt[2u + i * 2u]; let t = (at - r.xy) / (r.zw - r.xy) * a.zw - 0.5; let f = t - floor(t); let b = vec2i(floor(t));
    let hi = vec2i(a.zw) - 1; let o = vec2i(i32(a.x), 0);
    let p00 = vec4f(textureLoad(patches, clamp(b, vec2i(0), hi) + o, 0)); let p10 = vec4f(textureLoad(patches, clamp(b + vec2i(1, 0), vec2i(0), hi) + o, 0));
    let p01 = vec4f(textureLoad(patches, clamp(b + vec2i(0, 1), vec2i(0), hi) + o, 0)); let p11 = vec4f(textureLoad(patches, clamp(b + vec2i(1, 1), vec2i(0), hi) + o, 0));
    let p = mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y);
    v = mix(v, p.rgb, p.a / 65535.0 * a.y);
  }
  return v;
}
fn word(q: vec2i, k: u32) -> u32 { let c = clamp(q, vec2i(0), vec2i(g.dims.zw) - 1); return src[(u32(c.y) * g.dims.z + u32(c.x)) * 2u + k]; }
fn own(q: vec2i, colour: u32) -> f32 { if (colour == 2u) { return f32(word(q, 1u) & 0xffffu); } return f32((word(q, 0u) >> (16u * colour)) & 0xffffu); }
${mendWGSL('g.sp', 'g.mode.w')}
fn own3(q: vec2i) -> vec3f {
  let c = clamp(q, vec2i(0), vec2i(g.dims.zw) - 1); let i = (u32(c.y) * g.dims.z + u32(c.x)) * 2u;
  let w0 = src[i]; let w1 = src[i + 1u];
  return vec3f(f32(w0 & 0xffffu), f32(w0 >> 16u), f32(w1 & 0xffffu));
}
// one colour of one of the source's pixels: its own, or near a retouched spot what the spot puts there
fn one(q: vec2i, colour: u32) -> f32 {
  var v = own(q, colour); if (near == 0u) { return v; }
  let s = (vec2f(q) + 0.5) * g.src.z + g.src.xy;
  for (var i = 0u; i < g.mode.w; i++) { if ((near & (1u << i)) == 0u) { continue; } let k = spot(i, s, colour); if (k.x > 0.0) { v = mix(v, own(q + vec2i(g.sp[i * ${SPOT_ROWS}u + 1u].xy / g.src.z), colour) * k.y, k.x); } }
  return v;
}
fn one3(q: vec2i) -> vec3f {
  var v = own3(q); if (near == 0u) { return v; }
  let s = (vec2f(q) + 0.5) * g.src.z + g.src.xy;
  for (var i = 0u; i < g.mode.w; i++) {
    if ((near & (1u << i)) == 0u) { continue; }
    let src3 = own3(q + vec2i(g.sp[i * ${SPOT_ROWS}u + 1u].xy / g.src.z));
    for (var k = 0u; k < 3u; k++) { let m = spot(i, s, k); if (m.x > 0.0) { v[k] = mix(v[k], src3[k] * m.y, m.x); } }
  }
  return v;
}
fn cubic(t: f32) -> vec4f { let t2 = t * t; let t3 = t2 * t; return vec4f(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2); }
// one colour at a place on the sensor: cubic through sixteen, held between the middle four so an edge doesn't ring
fn sample(s: vec2f, colour: u32) -> f32 {
  let b = (s - g.src.xy) / g.src.z - 0.5; let i = vec2i(floor(b)); let f = b - floor(b);
  let wx = cubic(f.x); let wy = cubic(f.y); var sum = 0.0; var lo = 1e9; var hi = -1e9;
  for (var y = 0; y < 4; y++) { var row = 0.0; for (var x = 0; x < 4; x++) {
    let v = one(i + vec2i(x - 1, y - 1), colour); row += wx[x] * v;
    if ((x == 1 || x == 2) && (y == 1 || y == 2)) { lo = min(lo, v); hi = max(hi, v); }
  } sum += wy[y] * row; }
  return clamp(sum, lo, hi);
}
// Lanczos-3 (process 3, graph/nodes/warp.js w2): thirty-six taps, sharper in the pass band than the cubic (Catmull-Rom
// gives up about 6 % at a third of the way to the sensor's limit and 30 % at half of it, Lanczos-3 about 1 % and 13 %),
// and held between the middle four as the cubic is, so an edge doesn't ring either
fn lz3(t: f32) -> f32 { let a = abs(t); if (a < 1e-4) { return 1.0; } if (a >= 3.0) { return 0.0; } let p = 3.14159265 * a; return 3.0 * sin(p) * sin(p / 3.0) / (p * p); }
fn lzRow(i: vec2i, dy: i32, c: u32, w0: f32, w1: f32, w2: f32, w3: f32, w4: f32, w5: f32) -> f32 {
  return w0 * one(i + vec2i(-2, dy), c) + w1 * one(i + vec2i(-1, dy), c) + w2 * one(i + vec2i(0, dy), c)
       + w3 * one(i + vec2i(1, dy), c) + w4 * one(i + vec2i(2, dy), c) + w5 * one(i + vec2i(3, dy), c);
}
fn lanczos(s: vec2f, colour: u32) -> f32 {
  let b = (s - g.src.xy) / g.src.z - 0.5; let i = vec2i(floor(b)); let f = b - floor(b);
  let wx0 = lz3(f.x + 2.0); let wx1 = lz3(f.x + 1.0); let wx2 = lz3(f.x); let wx3 = lz3(f.x - 1.0); let wx4 = lz3(f.x - 2.0); let wx5 = lz3(f.x - 3.0);
  let wy0 = lz3(f.y + 2.0); let wy1 = lz3(f.y + 1.0); let wy2 = lz3(f.y); let wy3 = lz3(f.y - 1.0); let wy4 = lz3(f.y - 2.0); let wy5 = lz3(f.y - 3.0);
  let sx = wx0 + wx1 + wx2 + wx3 + wx4 + wx5; let sy = wy0 + wy1 + wy2 + wy3 + wy4 + wy5;
  let v22 = one(i, colour); let v32 = one(i + vec2i(1, 0), colour); let v23 = one(i + vec2i(0, 1), colour); let v33 = one(i + vec2i(1, 1), colour);
  let lo = min(min(v22, v32), min(v23, v33)); let hi = max(max(v22, v32), max(v23, v33));
  let r0 = lzRow(i, -2, colour, wx0, wx1, wx2, wx3, wx4, wx5);
  let r1 = lzRow(i, -1, colour, wx0, wx1, wx2, wx3, wx4, wx5);
  let r2 = wx0 * one(i + vec2i(-2, 0), colour) + wx1 * one(i + vec2i(-1, 0), colour) + wx2 * v22 + wx3 * v32 + wx4 * one(i + vec2i(2, 0), colour) + wx5 * one(i + vec2i(3, 0), colour);
  let r3 = wx0 * one(i + vec2i(-2, 1), colour) + wx1 * one(i + vec2i(-1, 1), colour) + wx2 * v23 + wx3 * v33 + wx4 * one(i + vec2i(2, 1), colour) + wx5 * one(i + vec2i(3, 1), colour);
  let r4 = lzRow(i, 2, colour, wx0, wx1, wx2, wx3, wx4, wx5);
  let r5 = lzRow(i, 3, colour, wx0, wx1, wx2, wx3, wx4, wx5);
  return clamp((wy0 * r0 + wy1 * r1 + wy2 * r2 + wy3 * r3 + wy4 * r4 + wy5 * r5) / (sx * sy), lo, hi);
}
fn lzRow3(i: vec2i, dy: i32, w0: f32, w1: f32, w2: f32, w3: f32, w4: f32, w5: f32) -> vec3f {
  return w0 * one3(i + vec2i(-2, dy)) + w1 * one3(i + vec2i(-1, dy)) + w2 * one3(i + vec2i(0, dy))
       + w3 * one3(i + vec2i(1, dy)) + w4 * one3(i + vec2i(2, dy)) + w5 * one3(i + vec2i(3, dy));
}
fn lanczos3(s: vec2f) -> vec3f {
  let b = (s - g.src.xy) / g.src.z - 0.5; let i = vec2i(floor(b)); let f = b - floor(b);
  let wx0 = lz3(f.x + 2.0); let wx1 = lz3(f.x + 1.0); let wx2 = lz3(f.x); let wx3 = lz3(f.x - 1.0); let wx4 = lz3(f.x - 2.0); let wx5 = lz3(f.x - 3.0);
  let wy0 = lz3(f.y + 2.0); let wy1 = lz3(f.y + 1.0); let wy2 = lz3(f.y); let wy3 = lz3(f.y - 1.0); let wy4 = lz3(f.y - 2.0); let wy5 = lz3(f.y - 3.0);
  let sx = wx0 + wx1 + wx2 + wx3 + wx4 + wx5; let sy = wy0 + wy1 + wy2 + wy3 + wy4 + wy5;
  let v22 = one3(i); let v32 = one3(i + vec2i(1, 0)); let v23 = one3(i + vec2i(0, 1)); let v33 = one3(i + vec2i(1, 1));
  let lo = min(min(v22, v32), min(v23, v33)); let hi = max(max(v22, v32), max(v23, v33));
  let r0 = lzRow3(i, -2, wx0, wx1, wx2, wx3, wx4, wx5);
  let r1 = lzRow3(i, -1, wx0, wx1, wx2, wx3, wx4, wx5);
  let r2 = wx0 * one3(i + vec2i(-2, 0)) + wx1 * one3(i + vec2i(-1, 0)) + wx2 * v22 + wx3 * v32 + wx4 * one3(i + vec2i(2, 0)) + wx5 * one3(i + vec2i(3, 0));
  let r3 = wx0 * one3(i + vec2i(-2, 1)) + wx1 * one3(i + vec2i(-1, 1)) + wx2 * v23 + wx3 * v33 + wx4 * one3(i + vec2i(2, 1)) + wx5 * one3(i + vec2i(3, 1));
  let r4 = lzRow3(i, 2, wx0, wx1, wx2, wx3, wx4, wx5);
  let r5 = lzRow3(i, 3, wx0, wx1, wx2, wx3, wx4, wx5);
  return clamp((wy0 * r0 + wy1 * r1 + wy2 * r2 + wy3 * r3 + wy4 * r4 + wy5 * r5) / (sx * sy), lo, hi);
}
// all three colours at the same place: one load pair per pixel instead of three
fn sample3(s: vec2f) -> vec3f {
  let b = (s - g.src.xy) / g.src.z - 0.5; let i = vec2i(floor(b)); let f = b - floor(b);
  if (g.mode.z == 0u) { return mix(mix(one3(i), one3(i + vec2i(1, 0)), f.x), mix(one3(i + vec2i(0, 1)), one3(i + vec2i(1, 1)), f.x), f.y); }
  let wx = cubic(f.x); let wy = cubic(f.y); var sum = vec3f(0.0); var lo = vec3f(1e9); var hi = vec3f(-1e9);
  for (var y = 0; y < 4; y++) { var row = vec3f(0.0); for (var x = 0; x < 4; x++) {
    let v = one3(i + vec2i(x - 1, y - 1)); row += wx[x] * v;
    if ((x == 1 || x == 2) && (y == 1 || y == 2)) { lo = min(lo, v); hi = max(hi, v); }
  } sum += wy[y] * row; }
  return clamp(sum, lo, hi);
}
@compute @workgroup_size(8, 8)
fn warp(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.dims.x || id.y >= g.dims.y) { return; }
  let d = (vec2f(id.xy) + 0.5) * g.out.z + g.out.xy - 0.5 * g.pic.xy;
  var u = g.crop.xy + vec2f(d.x * g.pic.z - d.y * g.pic.w, d.x * g.pic.w + d.y * g.pic.z);
  let q = vec3f(dot(g.h0.xyz, vec3f(u, 1.0)), dot(g.h1.xyz, vec3f(u, 1.0)), dot(g.h2.xyz, vec3f(u, 1.0))); u = q.xy / q.z;
  if ((g.mode.y & 1u) != 0u) { u.x = g.crop.z - u.x; }
  if ((g.mode.y & 2u) != 0u) { u.y = g.crop.w - u.y; }
  var s = u;
  switch (g.mode.x) { case 1u: { s = vec2f(u.y, g.sen.y - u.x); } case 2u: { s = g.sen.xy - u; } case 3u: { s = vec2f(g.sen.x - u.y, u.x); } default: {} }
  let c = 0.5 * g.sen.xy; let v = s - c; let t = min(1.0, length(v) / length(c) / ${REACH}) * ${N - 1}.0; let j = min(u32(t), ${N - 2}u);
  let k = mix(g.lens[j], g.lens[j + 1u], t - f32(j));
  let at = c + v * k.g;
  nearby(at, 6.0 * g.src.z);
  var raw: vec3f;
  if (g.mode.z == 1u) { raw = vec3f(sample(c + v * k.r, 0u), sample(at, 1u), sample(c + v * k.b, 2u)); }
  else if (g.mode.z == 5u) { raw = vec3f(lanczos(c + v * k.r, 0u), lanczos(at, 1u), lanczos(c + v * k.b, 2u)); }
  else if (g.mode.z == 6u) { raw = lanczos3(at); }
  else { raw = sample3(at); }
  if (g.pt[0].x > 0.0) { raw = patched(at, raw); }
  let n = vec2i(floor((at - g.src.xy) / g.src.z - 0.5));   // a colour the sensor clipped in any of the four pixels around stays marked
  let bits = ((word(n, 1u) | word(n + vec2i(1, 0), 1u) | word(n + vec2i(0, 1), 1u) | word(n + vec2i(1, 1), 1u)) >> 16u) & 7u;
  let o = vec3u(clamp(raw * (k.a * g.src.w), vec3f(0.0), vec3f(65535.0)) + 0.5);
  let i = (id.y * g.dims.x + id.x) * 2u;
  dst[i] = o.r | (o.g << 16u); dst[i + 1u] = o.b | (bits << 16u);
}`;
/** Word offset of `off: vec4u` inside `struct G` (u32 index). */
export const OFF_U32 = 40 + N * 4 + SPOTS * SPOT_ROWS * 4 + PATCH_ROWS * 4;
/** Remove's patches (patch.js) the pass lays in: how many, and the rows they take (one of counts, two a patch). */
export const SIZE = (OFF_U32 + 4) * 4;   // the pass's settings in bytes (struct G, including trailing `off: vec4u`)
export const warpPipe = (/** @type {GPUDevice} */ device) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: WARP }), entryPoint: 'warp' } });

/** The pass's settings (struct G). @param {Geo} g @param {{ x: number, y: number, scale: number, w: number, h: number }} to
 * @param {{ x: number, y: number, scale: number, w: number, h: number }} from @param {boolean} fine @param {boolean} mend @param {boolean} aligned
 * @param {boolean} [sharp] a fine pass by Lanczos-3, not the cubic (process 3's warp, w2) */
export function warpUniform(g, to, from, fine, mend, aligned, sharp = false) {
  const b = new ArrayBuffer(SIZE), f = new Float32Array(b), n = new Uint32Array(b), [uw, uh] = g.rot % 2 ? [g.H, g.W] : [g.W, g.H], m = g.h;
  f.set([to.x, to.y, to.scale, 0, g.ow, g.oh, g.cos, g.sin, g.cx, g.cy, uw, uh, m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, from.x, from.y, from.scale, 1 / g.head, g.W, g.H, 0, 0]);
  n.set([to.w, to.h, from.w, from.h, g.rot, g.flip, fine ? (aligned && !g.unfringe ? 2 : 1) + (sharp ? 4 : 0) : 0, mend && g.spots ? g.spots[0] : 0], 32); f.set(aligned && g.unfringe ? g.unfringe : g.lens, 40);
  if (mend && g.spots) f.set(g.spots.subarray(4), 40 + N * 4);
  if (g.patches) f.set(g.patches.rows, 40 + N * 4 + SPOTS * SPOT_ROWS * 4);   // (laid in from either source: a patch is not a spot the demosaic mends)
  n.set([0, 0, to.w, 0], OFF_U32);
  return b;
}
const patchTex = /** @type {WeakMap<GPUDevice, { key: string, tex: GPUTexture }>} */ (new WeakMap());
/** The texture the pass reads Remove's patches from (patch.js `patchRows` atlas), made again only when the patches
 * change; a pixel's worth when there are none. @param {GPUDevice} device @param {Geo} g */
export function patchTexture(device, g) {
  const a = g.patches?.atlas, key = a ? a.key : '', got = patchTex.get(device);
  if (got && got.key === key) return got.tex;
  if (got) {
    const prev = got.tex;
    try { void device.queue.onSubmittedWorkDone().finally(() => prev.destroy()); }
    catch { prev.destroy(); }
  }
  const w = a ? a.w : 1, h = a ? a.h : 1, tex = device.createTexture({ size: [w, h], format: 'rgba16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  if (a) device.queue.writeTexture({ texture: tex }, a.data, { bytesPerRow: w * 8 }, [w, h]);
  patchTex.set(device, { key, tex });
  return tex;
}
/** A pass from a source buffer (the editing copy, or a demosaiced rectangle) to a buffer laid out as the picture.
 * @param {GPUDevice} device @param {GPUComputePipeline} pipe @param {GPUBuffer} src @param {GPUBuffer} dst */
export function warper(device, pipe, src, dst) {
  const uni = device.createBuffer({ size: SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let bind = /** @type {GPUBindGroup | null} */ (null), bound = /** @type {GPUTexture | null} */ (null);
  return {
    /** @param {GPUCommandEncoder} enc @param {Geo} g
     * @param {{ x: number, y: number, scale: number, w: number, h: number }} to this pass's part of the picture, and its size in its own pixels
     * @param {{ x: number, y: number, scale: number, w: number, h: number }} from the source's place on the sensor, likewise @param {boolean} [fine]
     * @param {boolean} [mend] retouch here (the editing copy): the geometry's spots are laid in
     * @param {boolean} [aligned] the source's red and blue are on green's places already (the demosaic undid the lens's fringing) */
    run(enc, g, to, from, fine = true, mend = false, aligned = false) {
      device.queue.writeBuffer(uni, 0, warpUniform(g, to, from, fine, mend, aligned, true));   // (Lanczos-3 as the graph's warp node: one picture)
      const tex = patchTexture(device, g);
      if (!bind || tex !== bound) { bound = tex; bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: src } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: dst } }, { binding: 3, resource: tex.createView() }] }); }
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(to.w / 8), Math.ceil(to.h / 8)); pass.end();
    },
    destroy: () => uni.destroy(),
  };
}
