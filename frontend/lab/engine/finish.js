// @ts-check
// The last pass of a full-size view (full.js): sharpening, defringing, then the dither. Sharpening is only ever done on the
// sensor's own pixels (100 % and export): the editing copy is a third of their size, where it would not show.
// The photo's own Sharpening is deconv.js's, done before this on the rectangle's linear values. What is left here
// is a mask's Sharpness: an unsharp mask on brightness (each pixel moves away from a Gaussian blur of its surroundings). Detail
// decides what counts: low, only clear edges are sharpened (small differences are mostly noise) and no edge
// may pass its neighbours' brightest and darkest; high, everything is and edges may overshoot a little. A mask's own
// Sharpness (local.js) comes with each pixel, in the frame pass's fourth value: more sharpening there, or with less
// than none a softening towards the blur.
// Defringe takes the purple or green rim a lens leaves along a hard edge (its colours not quite focused together):
// where brightness changes sharply and the pixel is purple or green, its colour is drawn back to grey.
import { DITHER } from './wgsl.js';
import { GRAIN_HELPERS } from './grade.js';
import { XA } from './graph/wgsl/extras.js';
import { LAYOUT } from './graph/params.js';
import { GLOW_WGSL } from './halation.js';

/** Size in bytes of struct F uniform block. */
export const FINISH_USIZE = 144;

/** The pass's settings (struct F) for a view's rectangle, from the frame's block (full.js `hook.frame` and graph/nodes/finish.js):
 * its size and dither, the radius (scaled by `scale` at coarser pyramid levels) and detail a mask's sharpening uses,
 * Defringe (and WP3 hue ranges/green amount), resolution-referred film grain, and optical film Halation & Bloom.
 * @param {Float32Array} f the frame's block @param {number} w @param {number} h @param {boolean} dither @param {number} [scale] */
export function finishBlock(f, w, h, dither, scale = 1) {
  const fu = new ArrayBuffer(FINISH_USIZE);
  const X = LAYOUT.xa + XA.fringe * 4;
  const n = new Uint32Array(f.buffer, f.byteOffset, 64);
  const fl = n[LAYOUT.size + 3] || 0;
  const rough = (fl & 1073741824) !== 0;
  const gx = LAYOUT.xa + XA.grain * 4;
  const hx = LAYOUT.xa + XA.halo * 4;
  const view = f[LAYOUT.xa + XA.view * 4] || 0;
  const skipGrain = (view === 1 && f[LAYOUT.mi + 1] > 0) || view === 3 ? 1 : 0;
  const sc = Math.max(1, scale);
  new Uint32Array(fu).set([w, h, dither ? 1 : 0, 0]);
  new Float32Array(fu).set([
    0, Math.max(0.5, (f[LAYOUT.sharp + 1] || 1) / sc), f[LAYOUT.sharp + 2], f[LAYOUT.mi + 3], ...f.subarray(X, X + 8),
    f[LAYOUT.sharp + 3], f[LAYOUT.chroma + 3] || 1, f[LAYOUT.f + 3] || scale / 3, skipGrain,
    rough ? f[gx] : 0.72, rough ? f[gx + 1] : 0.28, rough ? f[gx + 2] : 1.0, 0,
    f[LAYOUT.k + 2], f[LAYOUT.k + 3], 0, 0,
    f[hx], f[hx + 1], Math.max(1, f[hx + 2] / sc), 0,
    f[hx + 4], f[hx + 5], Math.max(1, f[hx + 6] / sc), 0,
  ], 4);
  return fu;
}

/** The pass's code for an output format (graph/wgsl/frame.js makes the graph's from it). */
export const wgsl = (/** @type {string} */ format) => /* wgsl */ `
struct F { size: vec4u,   // width, height, 1: dither, unused
           s: vec4f,      // amount, radius in pixels, detail 0..1, defringe 0..1 (purple; green too, unless e.y)
           d: vec4f,      // defringe's purple hues from, to; green's from, to (0..1 of their sliders)
           e: vec4f,      // green's amount, 1: by hue ranges (WP3; 0: today's one-amount defringe), unused
           g: vec4f,      // grain amount, grain size, editing-copy px per frame px (p.f.w), skip grain on mask views
           gr: vec4f,     // grain roughness octaves (r.x, r.y, r.z), unused
           pos: vec4f,    // origin in editing-copy pixels (p.k.zw), unused
           hl: vec4f,     // halation: amount 0..1, threshold, radius in level px, unused
           bl: vec4f };   // bloom: amount 0..1, threshold, radius in level px, unused
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> f: F;
@group(0) @binding(2) var dst: texture_storage_2d<${format}, write>;
${DITHER}
${GRAIN_HELPERS}
const W = vec3f(0.2126, 0.7152, 0.0722);
fn rgbAt(q: vec2i) -> vec3f { return textureLoad(src, clamp(q, vec2i(0), vec2i(f.size.xy) - 1), 0).rgb; }
fn lum(q: vec2i) -> f32 { return dot(rgbAt(q), W); }
${GLOW_WGSL}
@compute @workgroup_size(8, 8)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= f.size.x || id.y >= f.size.y) { return; }
  let at = vec2i(id.xy); let px = textureLoad(src, at, 0); var o = px.rgb;
  // the frame pass leaves 1 + the masks' sharpness (0..2) and 3 × their noise reduction in twentieths on top (wgsl.js main)
  let nq = floor((px.a + 0.05) / 3.0); let nz = nq / 20.0; let sa = px.a - 3.0 * nq;
  let amount = f.s.x + 2.0 * (sa - 1.0);   // the photo's sharpening, and the masks' here
  if (amount != 0.0 || f.s.w > 0.0 || f.e.x > 0.0 || nz > 0.0) {
    let l = dot(o, W); var lo = l; var hi = l;
    if (amount != 0.0) {
      let r = min(i32(ceil(f.s.y * 2.0)), 4); let k = -0.5 / (f.s.y * f.s.y);
      var sum = 0.0; var ws = 0.0;
      for (var y = -r; y <= r; y++) { for (var x = -r; x <= r; x++) {
        let v = lum(at + vec2i(x, y)); let w = exp(k * f32(x * x + y * y)); sum += w * v; ws += w;
        if (abs(x) <= 1 && abs(y) <= 1) { lo = min(lo, v); hi = max(hi, v); }
      } }
      var d = l - sum / ws;
      if (amount > 0.0) {
        let quiet = (1.0 - f.s.z) * 0.012;   // differences under this are left alone
        d *= smoothstep(quiet * 0.5, quiet * 1.5 + 1e-6, abs(d));
        let over = 0.02 + 0.10 * f.s.z;      // how far past its neighbours an edge may go
        o += clamp(l + amount * d, lo - over, hi + over) - l;
      } else { o -= d * min(1.0, -amount); }
    } else {
      for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let v = lum(at + vec2i(x, y)); lo = min(lo, v); hi = max(hi, v); } }
    }
    if (nz > 0.0) {
      // a mask's Noise (Lightroom's local Noise): an edge-keeping blur over ±3 of the developed picture, brightness steps under
      // the tolerance mixed and colour more freely, as much as the mask asks (the photo's own noise reduction ran on the sensor)
      let c0 = px.rgb; let l0 = dot(c0, W); let tol = 0.015 + 0.05 * nz; let sp = -0.5 / (1.0 + 2.0 * nz * nz * 4.0);
      var sum = vec3f(0.0); var ws = 0.0;
      for (var y = -3; y <= 3; y++) { for (var x = -3; x <= 3; x++) {
        let n = rgbAt(at + vec2i(x, y)); let e = (dot(n, W) - l0) / tol;
        let w = exp(sp * f32(x * x + y * y) - 0.5 * e * e); sum += w * n; ws += w;
      } }
      let m = sum / ws; let ml = dot(m, W);
      // brightness by the mask's amount, colour (what is left once brightness is taken off) a little sooner
      o = o + nz * (ml - dot(o, W)) + min(1.0, 1.5 * nz) * ((m - vec3f(ml)) - (o - vec3f(dot(o, W))));
    }
    if (f.s.w > 0.0 || f.e.x > 0.0) {
      let fringe = max(min(o.r, o.b) - o.g, o.g - max(o.r, o.b));   // how purple, or how green
      var amt = f.s.w;
      if (f.e.y > 0.5) {   // by hue: purple's sliders over 200..360°, green's over 60..180°, each with its own amount
        let mx = max(o.r, max(o.g, o.b)); let dd = mx - min(o.r, min(o.g, o.b)); var hh = 0.0;
        if (dd > 0.0) { if (mx == o.r) { hh = (o.g - o.b) / dd; } else if (mx == o.g) { hh = 2.0 + (o.b - o.r) / dd; } else { hh = 4.0 + (o.r - o.g) / dd; } }
        let deg = fract(hh / 6.0 + 1.0) * 360.0; let pu = select(deg, deg + 360.0, deg < 90.0);
        let inP = smoothstep(200.0 + 160.0 * f.d.x - 8.0, 200.0 + 160.0 * f.d.x, pu) * (1.0 - smoothstep(200.0 + 160.0 * f.d.y, 200.0 + 160.0 * f.d.y + 8.0, pu));
        let inG = smoothstep(60.0 + 120.0 * f.d.z - 8.0, 60.0 + 120.0 * f.d.z, deg) * (1.0 - smoothstep(60.0 + 120.0 * f.d.w, 60.0 + 120.0 * f.d.w + 8.0, deg));
        amt = select(f.e.x * inG, f.s.w * inP, min(o.r, o.b) > o.g);
      }
      // how near a hard edge: over ±2 pixels (2026-12-02; ±1 before), since a lens's rim runs 2 to 4 pixels out from the edge
      // that makes it on a 26–40 MP sensor and the outer half of it was left purple (darktable's and Lightroom's defringe look
      // as far out)
      var elo = lo; var ehi = hi;
      if (fringe > 0.01) { for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) { if (max(abs(x), abs(y)) == 2) { let v = lum(at + vec2i(x, y)); elo = min(elo, v); ehi = max(ehi, v); } } } }
      let t = min(1.0, 1.5 * amt) * smoothstep(0.04, 0.18, ehi - elo) * smoothstep(0.01, 0.05, fringe);
      if (t > 0.0) {
        // Neighbor-guided chroma replacement: borrows true edge color from unfringed neighbors (±3, past a 2–4 pixel rim)
        // instead of greying out.
        let ol = dot(o, W); var cSum = vec3f(0.0); var wSum = 0.0;
        for (var dy = -3; dy <= 3; dy++) { for (var dx = -3; dx <= 3; dx++) {
          if (dx == 0 && dy == 0) { continue; }
          let n = textureLoad(src, clamp(at + vec2i(dx, dy), vec2i(0), vec2i(f.size.xy) - 1), 0).rgb;
          let nf = max(min(n.r, n.b) - n.g, n.g - max(n.r, n.b));
          let nl = dot(n, W);
          let wt = (1.0 - smoothstep(0.005, 0.03, nf)) * exp(-abs(nl - ol) * 8.0) * exp(-0.12 * f32(dx * dx + dy * dy));
          cSum += wt * (n - vec3f(nl)); wSum += wt;
        } }
        let rep = clamp(vec3f(ol) + select(vec3f(0.0), cSum / max(wSum, 1e-4), wSum > 0.05), vec3f(0.0), vec3f(1.0));
        o = mix(o, rep, t);
      }
    }
  }
  if ((f.hl.x > 0.0 || f.bl.x > 0.0) && f.g.w < 0.5) { o = applyGlow(at, o, f.hl, f.bl); }
  let gat = id.xy;
  if (f.g.x > 0.0 && f.g.w < 0.5) { o = applyGrain(o, (vec2f(gat) + 0.5) * f.g.z + f.pos.xy, f.g.y, f.g.z, f.g.x, f.gr.xyz); }
  if (f.size.z != 0u) { o = dither(o, gat); }
  textureStore(dst, at, vec4f(o, 1.0));
}`;
const made = /** @type {WeakMap<GPUDevice, Record<string, Promise<GPUComputePipeline>>>} */ (new WeakMap());
/** The pass, compiled once for a device and an output format. @param {GPUDevice} device @param {'rgba8unorm' | 'rgba16float' | 'rgba32float'} format */
export function finishPipe(device, format) {
  const mine = made.get(device) || {};
  made.set(device, mine);
  return (mine[format] ||= device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: wgsl(format) }), entryPoint: 'finish' } }));
}
