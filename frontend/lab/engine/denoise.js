// @ts-check
// Noise reduction, on a rectangle of the sensor's own pixels after the demosaic (full.js): like sharpening it
// only shows at 100 % and in an export. Everything is measured against the sensor's own noise at the shot's
// ISO (noise.js): each value is first rescaled so that noise is the same size, 1, in shadows and highlights
// (the variance-stabilising transform darktable's profiled denoise uses), which makes one threshold right
// everywhere and at every ISO: at ISO 125 real detail is hundreds of times the noise and passes untouched.
//   colour    in that scale a pixel is a brightness and two colour differences. What the differences should
//             be given the brightness is read off the neighbourhood (a guided filter over cells of 8 pixels:
//             He, Sun and Tang), and a pixel's own are pulled to that the more, the nearer they already are:
//             within the noise they are replaced, far outside it (a real coloured thing) they are kept.
//             (Tried and dropped: a bilateral mean against the cells' own means. It blurred real colour
//             detail and scored 4 dB worse on a noise test.)
//   brightness a blur in two widening steps (à trous; Dammertz et al.) that mixes a pixel only with neighbours
//             that look like it: not by their own brightness against its own, which is itself noisy, but by the
//             3 × 3 patch round each against the patch round it (the weight of non-local means; Buades, Coll
//             and Morel). Measured at ISO 6400 it keeps about 0.4 dB more of the green than the single-value
//             weight did, nearly what a full non-local means finds, for a twelfth of its reads.
//   coarse    colour again, at half size in three widening steps (à trous, holes of 2, 4 and 8 pixels): the guided fit
//             reaches about 20 pixels, and a 40 MP sensor's colour noise at high ISO is blotches larger than that. In
//             the same scale, so one threshold serves everywhere (after darktable's profiled wavelets, which shrink
//             each scale's detail by that scale's noise), each step's colour detail is let through where it is well
//             over that step's noise and taken out where it is within it; each step's mean mixes only pixels whose
//             brightness is alike (the guide, so a colour edge that is also a brightness edge stays where it is). Only
//             the change is laid back on the full-size colour (read between the half-size pixels), so finer colour is
//             as the guided fit left it. Its threshold follows the Color noise dial; its buffers are the passes' own spare ones.
//             On by default from process 3 above ISO 800, its share growing to ISO 3200 (denoise-coarse.js `coarseAt`); before,
//             only when asked (`run`'s `coarse`): measured on the made-up photo it is a wash (white noise has no blotches).
//   wavelets  process 3 (n2, `run`'s `wave`): instead of all the above, one five-level wavelet chain (denoise-wave.js):
//             brightness kept per level by how far its local energy stands over that level's noise (a Wiener gain, so
//             texture stays and flat areas keep a share of fine grain), colour shrunk harder at every level, and the
//             way back undoes the demosaic's clamp at black so dark areas keep their colour. Lightroom's Detail and
//             Contrast steer the fine and coarse levels. The old stages above stay for processes 1 and 2.
import { COARSE, COARSE_PASSES } from './denoise-coarse.js';
import { WAVE, WAVE_FIELDS, WAVE_PASSES, WAVE_REACH, clipTables, waveEdges, waveRow } from './denoise-wave.js';

const WGSL = /* wgsl */ `
struct D { at: vec4u,    // the rectangle's width and height, its cells across and down
           a: vec4f, b: vec4f,   // the noise: a value x has variance a·x + b, for red, green, blue (a.w: the coarse steps' share)
           k: vec4f,     // how many times the noise a brightness difference may be and still be blurred; the same for colour;
                         // where the rectangle starts in its first cell (its sensor x and y, modulo 8): cells lie on the sensor's own grid
           w: vec4f,     // process 3's wavelet chain: the shot's white balance, red and blue over green (denoise-wave.js \`GREY\`)
           ${WAVE_FIELDS} };
@group(0) @binding(0) var<storage, read> inp: array<u32>;
@group(0) @binding(1) var<uniform> d: D;
@group(0) @binding(2) var<storage, read_write> outp: array<u32>;
@group(0) @binding(3) var<storage, read> sIn: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> sOut: array<vec4f>;
@group(0) @binding(5) var<storage, read> yIn: array<f32>;          // brightness, in the noise's own scale, a value a pixel
@group(0) @binding(6) var<storage, read_write> yOut: array<f32>;
@group(0) @binding(7) var<storage, read> cIn: array<u32>;          // packed half2 colour differences (r-g, b-g) in GAT scale
@group(0) @binding(8) var<storage, read_write> cOut: array<u32>;
@group(0) @binding(10) var<storage, read_write> ha: array<u32>;   // half size: colour and what each step let through (half floats, two u32 a pixel), then brightness (f32) after them
@group(0) @binding(11) var<storage, read_write> hb: array<u32>;   // half size: the same, the other of the pair
const R = 2;          // a neighbourhood's reach in cells
const EPS = 2.0;      // how much brightness must vary across it before colour is taken to follow brightness
fn off() -> vec3f { return 0.375 + d.b.xyz / (d.a.xyz * d.a.xyz); }   // exact Generalized Anscombe offset (b is variance, not sigma)
fn steady(x: vec3f) -> vec3f { return 2.0 * sqrt(max(x / d.a.xyz + off(), vec3f(0.0))); }
fn back(y: vec3f) -> vec3f { let h = 0.5 * y; return max(d.a.xyz * (h * h - off()), vec3f(0.0)); }
fn px(q: vec2i) -> vec3f {
  let c = clamp(q, vec2i(0), vec2i(d.at.xy) - 1); let i = (u32(c.y) * d.at.x + u32(c.x)) * 2u;
  return steady(vec3f(f32(inp[i] & 0xffffu), f32(inp[i] >> 16u), f32(inp[i + 1u] & 0xffffu)) / 65535.0);
}
fn ycc(c: vec3f) -> vec3f { return vec3f(0.25 * (c.r + 2.0 * c.g + c.b), c.r - c.g, c.b - c.g); }
fn yAt(q: vec2i) -> f32 { let c = clamp(q, vec2i(0), vec2i(d.at.xy) - 1); return yIn[u32(c.y) * d.at.x + u32(c.x)]; }
fn cAt(q: vec2i) -> vec2f { let c = clamp(q, vec2i(0), vec2i(d.at.xy) - 1); return unpack2x16float(cIn[u32(c.y) * d.at.x + u32(c.x)]); }
// a cell's means: brightness, the two colour differences, brightness squared; then brightness times each difference
@compute @workgroup_size(8, 8)
fn stat(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.z || id.y >= d.at.w) { return; }
  let o = vec2i(id.xy) * 8 - vec2i(d.k.zw); let lo = vec2u(max(o, vec2i(0))); let hi = vec2u(min(o + 8, vec2i(d.at.xy))); var s = vec4f(0.0); var t = vec2f(0.0);
  for (var y = lo.y; y < hi.y; y++) { for (var x = lo.x; x < hi.x; x++) {
    let idx = y * d.at.x + x; let y0 = yIn[idx]; let cbcr = unpack2x16float(cIn[idx]);
    s += vec4f(y0, cbcr, y0 * y0); t += y0 * cbcr;
  } }
  let n = f32((hi.x - lo.x) * (hi.y - lo.y)); let i = (id.y * d.at.z + id.x) * 2u;
  sOut[i] = s / n; sOut[i + 1u] = vec4f(t / n, 0.0, 0.0);
}
fn mean(at: vec2u, dir: vec2i, k: u32) -> vec4f {
  var s = vec4f(0.0); var n = 0.0;
  for (var j = -R; j <= R; j++) { let q = vec2i(at) + dir * j; if (all(q >= vec2i(0)) && all(q < vec2i(d.at.zw))) { s += sIn[(u32(q.y) * d.at.z + u32(q.x)) * 2u + k]; n += 1.0; } }
  return s / n;
}
@compute @workgroup_size(8, 8)
fn across(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.z || id.y >= d.at.w) { return; }
  let i = (id.y * d.at.z + id.x) * 2u; sOut[i] = mean(id.xy, vec2i(1, 0), 0u); sOut[i + 1u] = mean(id.xy, vec2i(1, 0), 1u);
}
// down the columns, then each colour difference as slope × brightness + offset
@compute @workgroup_size(8, 8)
fn fitted(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.z || id.y >= d.at.w) { return; }
  let m = mean(id.xy, vec2i(0, 1), 0u); let p = mean(id.xy, vec2i(0, 1), 1u);
  let a = (p.xy - m.x * m.yz) / (max(m.w - m.x * m.x, 0.0) + EPS); let i = (id.y * d.at.z + id.x) * 2u;
  sOut[i] = vec4f(a.x, m.y - a.x * m.x, a.y, m.z - a.y * m.x); sOut[i + 1u] = vec4f(0.0);
}
@compute @workgroup_size(8, 8)
fn down(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.z || id.y >= d.at.w) { return; }
  let i = (id.y * d.at.z + id.x) * 2u; sOut[i] = mean(id.xy, vec2i(0, 1), 0u); sOut[i + 1u] = vec4f(0.0);
}
fn cell(q: vec2i) -> vec4f { let c = clamp(q, vec2i(0), vec2i(d.at.zw) - 1); return sIn[(u32(c.y) * d.at.z + u32(c.x)) * 2u]; }
@compute @workgroup_size(8, 8)
fn lum(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let v = ycc(px(vec2i(id.xy))); let i = id.y * d.at.x + id.x;
  yOut[i] = v.x; cOut[i] = pack2x16float(v.yz);
}
// brightness: the pixels two each way, a hole apart, weighted by distance and by how alike the 3 × 3 patch of
// brightness round each is to the one round this pixel. Reads precomputed GAT yIn + packed cIn (zero sqrt in loop).
fn blur(at: vec2i, hole: i32, own: f32) -> vec3f {
  if (d.k.x <= 0.0) { return vec3f(yAt(at), cAt(at)); }
  var mine: array<f32, 9>;
  for (var k = 0; k < 9; k++) { mine[k] = yAt(at + vec2i(k % 3 - 1, k / 3 - 1)); }
  let w1 = vec3f(0.375, 0.25, 0.0625); let s2 = -1.0 / (d.k.x * d.k.x * 0.288); let sc = -0.5 / (d.k.x * d.k.x * 0.375); var sum = vec3f(0.0); var ws = vec2f(0.0);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = at + vec2i(x, y) * hole; var far = 0.0;
    for (var k = 0; k < 9; k++) { let e = mine[k] - yAt(q + vec2i(k % 3 - 1, k / 3 - 1)); far += e * e; }
    let yq = yAt(q); let dy = yq - mine[4];
    let w = w1[abs(x)] * w1[abs(y)] * vec2f(exp(s2 * max(far / 9.0 - own, 0.0)), exp(sc * dy * dy));
    sum += vec3f(w.x * yq, w.y * cAt(q)); ws += w;
  } }
  return sum / ws.xyy;
}
fn put(at: vec2u, c: vec3f) {
  let i = (at.y * d.at.x + at.x) * 2u; let o = vec3u(clamp(back(c) * 65535.0, vec3f(0.0), vec3f(65535.0)) + 0.5);
  outp[i] = o.r | (o.g << 16u); outp[i + 1u] = o.b | (outp[i + 1u] & 0xffff0000u);
}
@compute @workgroup_size(8, 8)
fn first(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  var v = blur(vec2i(id.xy), 1, 0.75);
  if (d.k.y > 0.0) {
    let u = (vec2f(id.xy) + d.k.zw + 0.5) / 8.0 - 0.5; let i = vec2i(floor(u)); let f = u - floor(u);
    let ab = mix(mix(cell(i), cell(i + vec2i(1, 0)), f.x), mix(cell(i + vec2i(0, 1)), cell(i + vec2i(1, 1)), f.x), f.y);
    let want = ab.xz * v.x + ab.yw; let far = (v.yz - want) / (d.k.y * 1.414);
    v = vec3f(v.x, want + (v.yz - want) * (1.0 - exp(-dot(far, far))));   // within the noise: the neighbourhood's colour; far outside it: its own
  }
  let idx = id.y * d.at.x + id.x; yOut[idx] = v.x; cOut[idx] = pack2x16float(v.yz);
}
${COARSE}
${WAVE}
@compute @workgroup_size(8, 8)
fn second(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let v = blur(vec2i(id.xy), 2, 0.25); let g = v.x - 0.25 * (v.y + v.z); put(id.xy, vec3f(g + v.y, g, g + v.z));
}`;

/** The uniform's size: denoise.js's 80 bytes, then the wavelet chain's (denoise-wave.js `waveRow`, `clipTables`). */
const UNI = 128 + 3 * 64 * 4 + 48;
const made = /** @type {WeakMap<GPUDevice, Promise<Record<string, GPUComputePipeline>>>} */ (new WeakMap());
const pipes = (/** @type {GPUDevice} */ device) => {
  const have = made.get(device);
  if (have) return have;
  const module = device.createShaderModule({ code: WGSL });
  const all = Promise.all(['stat', 'across', 'fitted', 'down', 'lum', 'first', 'second', ...COARSE_PASSES, ...WAVE_PASSES].map(async (entryPoint) => [entryPoint, await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })])).then(Object.fromEntries);
  made.set(device, all);
  return all;
};

export const compile = pipes;   // starts compiling the passes, so the first 100 % does not wait for them
/** Noise reduction for a demosaicer's rectangles: `run` adds its passes to a frame's commands and leaves the
 * result where it found the rectangle, in `raw`. @param {GPUDevice} device @param {GPUBuffer} raw the demosaic's result, two u32 a pixel
 * @param {boolean} [edges] room for the wavelet chain's mirrored margin at the frame's edge (`run`'s `wave.frame`) */
export async function denoiser(device, raw, edges = false) {
  const P = await pipes(device), buf = (/** @type {number} */ size, /** @type {number} */ usage) => device.createBuffer({ size, usage });
  // (`edges`: room for the wavelet chain's mirrored margin where a rectangle meets the frame's edge, denoise-wave.js `waveEdges`)
  const room = edges ? (Math.ceil(Math.sqrt(raw.size / 8)) + 2 * WAVE_REACH) ** 2 : raw.size / 8, plane = Math.max(raw.size / 2, room * 4);
  const uni = buf(UNI, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), y = [0, 1].map(() => buf(plane, GPUBufferUsage.STORAGE)), c = [0, 1].map(() => buf(plane, GPUBufferUsage.STORAGE));
  const cells = Math.ceil(raw.size / 8 / 64) + 4096, s = [0, 1].map(() => buf(cells * 32, GPUBufferUsage.STORAGE));   // a rectangle's cells, whatever its shape
  const group = (/** @type {string} */ name, /** @type {Record<number, GPUBuffer | undefined>} */ at) => ({ pipe: P[name], bind: device.createBindGroup({ layout: P[name].getBindGroupLayout(0), entries: [[1, uni], ...Object.entries(at).filter(([, b]) => b)].map(([binding, buffer]) => ({ binding: +binding, resource: { buffer: /** @type {GPUBuffer} */ (buffer) } })) }) });
  const init = group('lum', { 0: raw, 6: y[0], 8: c[0] });
  const small = [group('stat', { 4: s[0], 5: y[0], 7: c[0] }), group('across', { 3: s[0], 4: s[1] }), group('fitted', { 3: s[1], 4: s[0] }), group('across', { 3: s[0], 4: s[1] }), group('down', { 3: s[1], 4: s[0] })];
  const big = [group('first', { 3: s[0], 5: y[0], 6: y[1], 7: c[0], 8: c[1] }), group('second', { 2: raw, 5: y[1], 7: c[1] })];
  // the coarse colour (denoise-coarse.js), between them: half size in y[0] and c[0] (free once the first step has read them), the new colour into y[0]
  const halfs = [group('halve', { 5: y[1], 7: c[1], 10: y[0] }), ...[0, 1, 2].map((k) => group(`coarse${k}`, { 10: y[0], 11: c[0] }))];
  const widen = group('widen', { 5: y[1], 7: c[1], 8: y[0], 11: c[0] }), last = group('second', { 2: raw, 5: y[1], 7: y[0] });
  // the wavelet chain (denoise-wave.js, process 3): level 1 reads what lum left in y[0] and c[0], each level's lowpass goes to
  // the other pair (y[1], c[1], then back), the kept detail into two planes of its own; the last level's gain writes `raw`
  const acc = [0, 1, 2].map(() => buf(plane, GPUBufferUsage.STORAGE)), wl = group('lw', { 0: raw, 6: y[0], 8: c[0] });
  const chain = [0, 1, 2, 3, 4].flatMap((j) => {
    const [pY, pC, lY, lC] = j % 2 ? [y[1], c[1], y[0], c[0]] : [y[0], c[0], y[1], c[1]];
    return [group(`lp${j + 1}`, { 12: pY, 13: pC, 14: lY, 15: lC, 17: acc[1] }), group(`gn${j + 1}`, { 12: pY, 14: lY, 16: acc[0], ...(j === 1 ? { 18: acc[2] } : {}), ...(j === 4 ? { 15: lC, 17: acc[1], 18: acc[2], 2: raw } : {}) })];
  });
  return {
    /** @param {GPUCommandEncoder} enc @param {number} rw @param {number} rh the rectangle's size
     * @param {{ a: number[], b: number[] }} noise the sensor's, at the shot's ISO @param {number} luma @param {number} colour how many times the noise counts as noise (0: off)
     * @param {boolean | number} [coarse] colour's coarse steps too (denoise-coarse.js), a number their share (process 3:
     *   `coarseAt` the ISO; true is all of them). Off unless asked: on the made-up photo they moved
     *   colour by -0.01 to +0.07 dB (its noise is white, a site at a time; a real high-ISO RAF's blotches are what they are for,
     *   and none was to hand to tune them on)
     * @param {{ x: number, y: number } | null} [origin] where the rectangle starts on the sensor: the guided fit's cells of 8 (and the
     *   coarse steps' half-size pixels) lie on the sensor's own grid, so a pixel comes out the same whatever rectangle it is made in
     *   (graph/nodes/detail.js cuts the sensor into tiles; docs/design/EDITOR-ARCHITECTURE.md §1.5 rule 1). Until 2026-12 they
     *   began at the rectangle's corner.
     * @param {{ detail: number, contrast: number, wb?: number[] | null, frame?: { w: number, h: number, phase?: number[] | null } } | null} [wave] process 3 (n2): the wavelet chain (denoise-wave.js
     *   `waveRow`) with Lightroom's Luminance Detail and Contrast, each 0..1 (0.5 and 0 their starts), and the shot's white balance
     *   (red, green, blue: the fine grain is laid back grey in it); replaces the stages above. `frame`: the sensor's size and
     *   pattern phase, so that where the rectangle meets the frame's edge the chain reads the frame mirrored on the pattern
     *   past it, as the graph's tiles hold it (`waveEdges`; the denoiser made with `edges`). */
    run(enc, rw, rh, noise, luma, colour, coarse = false, origin = null, wave = null) {
      const sx = (((origin?.x || 0) % 8) + 8) % 8, sy = (((origin?.y || 0) % 8) + 8) % 8, cw = Math.ceil((rw + sx) / 8), ch = Math.ceil((rh + sy) / 8), u = new ArrayBuffer(UNI);
      const wv = wave && (luma > 0 || colour > 0) ? wave : null, k = luma;
      const share = coarse === true ? 1 : Number(coarse) || 0;
      new Uint32Array(u).set([rw, rh, cw, ch]); new Float32Array(u).set([...noise.a, share, ...noise.b, 0, k, colour, sx, sy, 0, 0, 0, 0], 4);
      let ew = rw, eh = rh;
      if (wv) {
        const E = waveEdges(origin?.x || 0, origin?.y || 0, rw, rh, edges && origin ? wv.frame : null);
        if (E.w * E.h <= room) ({ w: ew, h: eh } = E); else E.e.set([0, 0, rw, rh, 0, 0, 0, 0], 0);
        new Uint32Array(u).set([ew, eh], 0); new Int32Array(u).set(E.e, (UNI - 48) / 4);
        const wb = wv.wb && wv.wb[1] > 0 ? wv.wb : [1, 1, 1];
        new Float32Array(u).set([wb[0] / wb[1] || 1, wb[2] / wb[1] || 1, 0, 0], 16); new Float32Array(u).set(waveRow(luma, colour, wv), 20); new Float32Array(u).set(clipTables(noise), 32);
      }
      device.queue.writeBuffer(uni, 0, u);
      const pass = enc.beginComputePass();
      if (wv) { for (const g of [wl, ...chain]) { pass.setPipeline(g.pipe); pass.setBindGroup(0, g.bind); pass.dispatchWorkgroups(Math.ceil(ew / 8), Math.ceil(eh / 8)); } pass.end(); return; }
      pass.setPipeline(init.pipe); pass.setBindGroup(0, init.bind); pass.dispatchWorkgroups(Math.ceil(rw / 8), Math.ceil(rh / 8));
      if (colour > 0) for (const g of small) { pass.setPipeline(g.pipe); pass.setBindGroup(0, g.bind); pass.dispatchWorkgroups(Math.ceil(cw / 8), Math.ceil(ch / 8)); }
      const at = (/** @type {{ pipe: GPUComputePipeline, bind: GPUBindGroup }} */ g, /** @type {number} */ w, /** @type {number} */ h) => { pass.setPipeline(g.pipe); pass.setBindGroup(0, g.bind); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); };
      at(big[0], rw, rh);
      const both = colour > 0 && share > 0;
      if (both) { for (const g of halfs) at(g, Math.ceil((rw + (sx & 1)) / 2), Math.ceil((rh + (sy & 1)) / 2)); at(widen, rw, rh); }
      at(both ? last : big[1], rw, rh);
      pass.end();
    },
    /** Buffers free once `run` has been added to a frame: sharpening (deconv.js), which comes next, works in them. */
    spare: [y[0], y[1], c[0], c[1]],
    destroy: () => { for (const b of [uni, ...s, ...y, ...c, ...acc]) b.destroy(); },
  };
}
