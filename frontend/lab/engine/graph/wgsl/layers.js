// @ts-check
// Layers in the frame pass (docs/design/EDITOR-ARCHITECTURE.md §2.2, §6): each layer's mask made from its items, in
// order, by add / subtract / intersect, each item inverted or not and at its own amount, then the layer's invert and
// density, exactly as editor/app/doc/layers.js `combine` says (tests/lab-develop-layers-browser.test.mjs holds the two
// together); the layer's feather blurs that combined mask over a ring around the place (mask units, so the same at every
// zoom and in the export); the layer's own adjustments laid through it at its opacity. The rows are local.js `layerRows`'.
// A layer of one added item at full opacity and density, unfeathered, is a mask of before: the same sums in the same
// order, so it draws to the same bit.
import { XA } from './extras.js';

export const LOCAL = /* wgsl */ `
// What the layers add at one place: exposure, contrast, highlights, shadows · whites, blacks, saturation, hue ·
// white balance (stops on each of the camera's colours) · clarity, texture, dehaze, sharpness · vibrance, the one-wheel
// grade's step in Oklab, noise · and how much of the layer being shown is here.
struct Local { a: vec4f, b: vec4f, wb: vec3f, fx: vec4f, v: vec4f, show: f32 }
@group(0) @binding(9) var brushed: texture_2d_array<f32>;   // the painted and frozen (AI) masks, a layer each (brush.js)
fn painted(q: vec2f, layer: i32) -> f32 {
  let n = vec2i(textureDimensions(brushed)); let t = q * f32(n.x) - 0.5; let i = vec2i(floor(t)); let f = t - floor(t);
  let a = clamp(i, vec2i(0), n - 1); let b = clamp(i + 1, vec2i(0), n - 1);
  return mix(mix(textureLoad(brushed, a, layer, 0).r, textureLoad(brushed, vec2i(b.x, a.y), layer, 0).r, f.x),
    mix(textureLoad(brushed, vec2i(a.x, b.y), layer, 0).r, textureLoad(brushed, b, layer, 0).r, f.x), f.y);
}
// How much of item i a place gets, its invert and amount laid on. q: the place in mask units; tone: its lightness and its
// colour as local.js's toneOf gives them.
fn weigh(i: u32, q: vec2f, tone: vec3f) -> f32 {
  let r = p.it[i * 4u]; let s = p.it[i * 4u + 1u]; let e = p.it[i * 4u + 2u]; var w = 0.0;
  switch (u32(r.x)) {
    case 1u: { w = painted(q, i32(p.it[i * 4u + 3u].x)); }
    case 2u: { let d = s.zw - s.xy; let t = dot(q - s.xy, d) / max(dot(d, d), 1e-9); w = 1.0 - smoothstep(0.5 - 0.5 * e.x, 0.5 + 0.5 * e.x + 1e-4, t); }
    case 3u: { let v = q - s.xy; let d = vec2f(v.x * e.x + v.y * e.y, v.y * e.x - v.x * e.y) / max(s.zw, vec2f(1e-5)); w = 1.0 - smoothstep(1.0 - e.z, 1.0001, length(d)); }
    case 4u: { w = 1.0 - smoothstep(s.z * (1.0 - s.w), s.z * 1.0001, distance(tone.yz, s.xy)); }
    case 5u: { w = 1.0 - smoothstep(s.y * (1.0 - s.z), s.y * 1.0001, abs(tone.x - s.x)); }
    case 6u: { w = 1.0; }
    default: { return 0.0; }
  }
  return mix(clamp(w, 0.0, 1.0), 1.0 - clamp(w, 0.0, 1.0), r.z) * r.w;
}
// A layer's mask at one place: its items combined in order (doc/layers.js combine), then its invert and density.
fn combined(l: u32, q: vec2f, tone: vec3f) -> f32 {
  let h = p.ly[l * 8u]; let first = u32(h.x); let n = u32(h.y); var w = 0.0;
  for (var j = 0u; j < n; j++) {
    let i = first + j; let x = weigh(i, q, tone); let op = u32(p.it[i * 4u].y);
    if (op == 1u) { w = w * (1.0 - x); } else if (op == 2u) { w = select(w * x, x, j == 0u); } else { w = max(w, x); }
  }
  if (h.w > 0.5) { w = 1.0 - w; }
  return w * p.ly[l * 8u + 1u].x;
}
fn toneFrom(c: vec3f) -> vec3f { let v = lab(c * exp2(p.mi.z)); return vec3f(clamp(v.x, 0.0, 1.0), v.yz / max(v.x, 1e-4)); }
fn toneAtPx(px: vec2i) -> vec3f { let q = vec2u(clamp(px, vec2i(0), vec2i(p.size.xy) - 1)); return toneFrom(pixel(q.x, q.y)); }
// The layer's feather: its combined mask averaged over the place and eight around it, a feather's radius away (mask units).
// When the layer includes a Color or Luma range mask (hasTone), neighbors also sample surrounding pixels' tone (±1 px,
// guaranteed within develop's HALO=3 even on clipped highlights so graph tiles stay seam-free).
fn layerAt(l: u32, q: vec2f, tone: vec3f, px: vec2i, hasTone: bool) -> f32 {
  let r = p.ly[l * 8u + 1u].y; let w = combined(l, q, tone);
  if (r <= 0.0) { return w; }
  var s = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let a = f32(k) * 0.7853982; let d1 = vec2f(cos(a), sin(a)); let d2 = vec2f(cos(a + 0.39), sin(a + 0.39));
    var t1 = tone; var t2 = tone;
    if (hasTone) { t1 = toneAtPx(px + vec2i(round(d1))); t2 = mix(tone, t1, 0.5); }
    s += combined(l, q + r * d1, t1) + combined(l, q + 0.5 * r * d2, t2);
  }
  return 0.2 * w + 0.05 * s;
}
fn toMaskAt(spot: vec2f) -> vec2f {
  let h = vec3f(dot(p.mh[0].xyz, vec3f(spot, 1.0)), dot(p.mh[1].xyz, vec3f(spot, 1.0)), dot(p.mh[2].xyz, vec3f(spot, 1.0)));
  return h.xy / h.z;
}
fn locals(spot: vec2f, c: vec3f, px: vec2i) -> Local {
  var o = Local(vec4f(0.0), vec4f(0.0), vec3f(0.0), vec4f(0.0), vec4f(0.0), 0.0);
  let q = toMaskAt(spot);
  let n = u32(p.mi.x);
  var toneMask = 0u;
  for (var l = 0u; l < n; l++) {
    let h = p.ly[l * 8u];
    for (var j = 0u; j < u32(h.y); j++) { let kd = u32(p.it[(u32(h.x) + j) * 4u].x); if (kd == 4u || kd == 5u) { toneMask |= (1u << l); } }
  }
  var tone = vec3f(0.0);
  if (toneMask != 0u) { tone = toneFrom(c); }
  let mode = u32(p.xa[${XA.view}u].x);
  for (var l = 0u; l < n; l++) {
    let hasTone = (toneMask & (1u << l)) != 0u;
    var w = layerAt(l, q, tone, px, hasTone);
    if (f32(l) + 1.0 == p.mi.y) {
      o.show = w;
      if (mode == 2u) {   // edges: how fast the mask changes from this pixel to the next, as a line
        let st = p.f.w / max(p.noise.zw, vec2f(1.0));
        let tx = select(tone, toneAtPx(px + vec2i(1, 0)), hasTone);
        let ty = select(tone, toneAtPx(px + vec2i(0, 1)), hasTone);
        o.show = clamp(8.0 * (abs(layerAt(l, toMaskAt(spot + vec2f(st.x, 0.0)), tx, px + vec2i(1, 0), hasTone) - w) + abs(layerAt(l, toMaskAt(spot + vec2f(0.0, st.y)), ty, px + vec2i(0, 1), hasTone) - w)), 0.0, 1.0);
      }
    }
    w = w * p.ly[l * 8u].z;   // the layer's opacity
    if (w <= 0.0) { continue; }
    o.a += w * p.ly[l * 8u + 2u]; o.b += w * p.ly[l * 8u + 3u]; o.wb += w * p.ly[l * 8u + 4u].xyz; o.fx += w * p.ly[l * 8u + 5u]; o.v += w * p.ly[l * 8u + 6u];
  }
  // A mask's white balance is made as the photo's own is: gains on the camera's channels, before its colour matrix
  // (pixel(): ProPhoto = M camera, so in ProPhoto M diag(g) M^-1). The frame pass multiplies this pixel's three values
  // by what o.wb comes to (wgsl.js main), so it is given back as that: the stops from c to where the gains take it.
  if (any(o.wb != vec3f(0.0))) {
    let r0 = p.m0.xyz; let r1 = p.m1.xyz; let r2 = p.m2.xyz; let det = dot(r0, cross(r1, r2));
    if (abs(det) > 1e-12) {
      let cam = (cross(r1, r2) * c.x + cross(r2, r0) * c.y + cross(r0, r1) * c.z) / det;   // M^-1 c (the inverse's columns, as cross products of M's rows)
      let to = max(mv(p.m0, p.m1, p.m2, cam * exp2(o.wb)), vec3f(0.0));
      o.wb = select(vec3f(0.0), log2(max(to, vec3f(1e-12)) / max(c, vec3f(1e-12))), c > vec3f(1e-7));
    }
  }
  return o;
}
// The masks' own saturation and hue, in Oklab: the colour turned round its lightness and made stronger or weaker.
fn tinted(c: vec3f, sat: f32, hue: f32) -> vec3f {
  let v = lab(c); let co = cos(hue); let si = sin(hue);
  return unlab(vec3f(v.x, vec2f(v.y * co - v.z * si, v.y * si + v.z * co) * max(1.0 + sat, 0.0)));
}
// A layer's one-wheel grade: a step in Oklab's colour plane, stronger in the light (as grading's wheels, grade.js).
fn layerGrade(c: vec3f, g: vec2f) -> vec3f { let v = lab(c); return unlab(vec3f(v.x, v.yz + g * (0.3 + 0.7 * clamp(v.x, 0.0, 1.0)))); }`;
