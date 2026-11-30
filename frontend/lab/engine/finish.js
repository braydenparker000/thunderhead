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

const wgsl = (/** @type {string} */ format) => /* wgsl */ `
struct F { size: vec4u,   // width, height, 1: dither, unused
           s: vec4f };    // amount, radius in pixels, detail 0..1, defringe 0..1
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> f: F;
@group(0) @binding(2) var dst: texture_storage_2d<${format}, write>;
${DITHER}
const W = vec3f(0.2126, 0.7152, 0.0722);
fn lum(q: vec2i) -> f32 { return dot(textureLoad(src, clamp(q, vec2i(0), vec2i(f.size.xy) - 1), 0).rgb, W); }
@compute @workgroup_size(8, 8)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= f.size.x || id.y >= f.size.y) { return; }
  let at = vec2i(id.xy); let px = textureLoad(src, at, 0); var o = px.rgb;
  let amount = f.s.x + 2.0 * (px.a - 1.0);   // the photo's sharpening, and the masks' here (the frame pass leaves 1 + theirs)
  if (amount != 0.0 || f.s.w > 0.0) {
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
    if (f.s.w > 0.0) {
      let fringe = max(min(o.r, o.b) - o.g, o.g - max(o.r, o.b));   // how purple, or how green
      let t = min(1.0, 1.5 * f.s.w) * smoothstep(0.04, 0.18, hi - lo) * smoothstep(0.01, 0.05, fringe);
      if (t > 0.0) {
        // Neighbor-guided chroma replacement: borrows true edge color from unfringed neighbors instead of greying out.
        let ol = dot(o, W); var cSum = vec3f(0.0); var wSum = 0.0;
        for (var dy = -2; dy <= 2; dy++) { for (var dx = -2; dx <= 2; dx++) {
          if (dx == 0 && dy == 0) { continue; }
          let n = textureLoad(src, clamp(at + vec2i(dx, dy), vec2i(0), vec2i(f.size.xy) - 1), 0).rgb;
          let nf = max(min(n.r, n.b) - n.g, n.g - max(n.r, n.b));
          let nl = dot(n, W);
          let wt = (1.0 - smoothstep(0.005, 0.03, nf)) * exp(-abs(nl - ol) * 8.0);
          cSum += wt * (n - vec3f(nl)); wSum += wt;
        } }
        let rep = clamp(vec3f(ol) + select(vec3f(0.0), cSum / max(wSum, 1e-4), wSum > 0.05), vec3f(0.0), vec3f(1.0));
        o = mix(o, rep, t);
      }
    }
  }
  if (f.size.z != 0u) { o = dither(o, id.xy); }
  textureStore(dst, at, vec4f(o, 1.0));
}`;
const made = /** @type {WeakMap<GPUDevice, Record<string, Promise<GPUComputePipeline>>>} */ (new WeakMap());
/** The pass, compiled once for a device and an output format. @param {GPUDevice} device @param {'rgba8unorm' | 'rgba16float' | 'rgba32float'} format */
export function finishPipe(device, format) {
  const mine = made.get(device) || {};
  made.set(device, mine);
  return (mine[format] ||= device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: wgsl(format) }), entryPoint: 'finish' } }));
}
