// @ts-check
// The graph's GPU backend: stores (storage buffers), the one gather every input goes through, readback, submission.
// The gather is where §1.5's rules 3 and 4 are kept for every node at once: a node is handed exactly its core + need
// as one dense surface, read from its parent's tiles at their folded places (the sensor mirrored on its pattern,
// anything else clamped to the edge pixel), so what a node can see never depends on how the region was cut. One
// dispatch per source tile over the part of the destination that lands in it (`preimage`), a plain word copy (no
// runtime-indexed arrays, no workgroup memory: Mali's rules, §1.9).
import { fold1 } from './grid.js';
import { NoRoom } from './budget.js';

/** @typedef {import('./cache.js').Store} Store @typedef {import('./cache.js').Surface} Surface @typedef {import('./grid.js').Rect} Rect
 * @typedef {{ w: number, h: number, r: [number, number] }} Frame   a source node's frame and fold residues (−1: clamp) */

/** The part of `rect` (destination, global coordinates) whose reads, folded into `frame`, land in `src` (bounding box),
 * or null. Without a frame the read is the place itself. @param {Rect} rect @param {Rect} src @param {Frame | null} frame @returns {Rect | null} */
export function preimage(rect, src, frame) {
  const axis = (/** @type {number} */ a, /** @type {number} */ len, /** @type {number} */ s0, /** @type {number} */ s1, /** @type {number} */ n, /** @type {number} */ r) => {
    if (!frame || (a >= 0 && a + len <= n)) { const lo = Math.max(a, s0), hi = Math.min(a + len, s1); return hi > lo ? [lo, hi] : null; }
    let lo = Infinity, hi = -Infinity;
    for (let q = a; q < a + len; q++) { const f = fold1(q, n, r); if (f >= s0 && f < s1) { if (q < lo) lo = q; hi = q; } }
    return hi >= lo ? [lo, hi + 1] : null;
  };
  const x = axis(rect.x, rect.w, src.x, src.x + src.w, frame?.w ?? 0, frame?.r[0] ?? -1);
  const y = x && axis(rect.y, rect.h, src.y, src.y + src.h, frame?.h ?? 0, frame?.r[1] ?? -1);
  return x && y ? { x: x[0], y: y[0], w: x[1] - x[0], h: y[1] - y[0] } : null;
}

/** The gather kernel. Params (one uniform block a source): the dispatch's rect `run` (global), the destination's rect,
 * the source's rect, the frame (w = 0: no fold), residues, offsets and strides in words, words a pixel. */
export const GATHER = /* wgsl */ `
struct P { run: vec4i, dst: vec4i, src: vec4i, frame: vec2i, res: vec2i, dstOff: u32, dstStride: u32, srcOff: u32, srcStride: u32, words: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> src: array<u32>;
@group(0) @binding(1) var<storage, read_write> dst: array<u32>;
@group(0) @binding(2) var<uniform> p: P;
fn fold1(q: i32, n: i32, r: i32) -> i32 {
  if (n == 0 || (q >= 0 && q < n)) { return q; }
  if (r < 0) { return select(n - 1, 0, q < 0); }
  var f: i32;
  if (q < 0) { f = (r + 1) % 6 - 1 - q; } else { f = 2 * n - 1 - ((2 * n - 1 - r) % 6 + 6) % 6 - q; }
  if (f >= 0 && f < n) { return f; }
  if (q < 0) { return q + 6 * ((-q + 5) / 6); }
  return q - 6 * ((q - n + 1 + 5) / 6);
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u32(p.run.z) || g.y >= u32(p.run.w)) { return; }
  let q = p.run.xy + vec2i(g.xy);
  let f = vec2i(fold1(q.x, p.frame.x, p.res.x), fold1(q.y, p.frame.y, p.res.y));
  let s = f - p.src.xy;
  if (s.x < 0 || s.y < 0 || s.x >= p.src.z || s.y >= p.src.w) { return; }
  let d = q - p.dst.xy;
  let si = p.srcOff + (u32(s.y) * p.srcStride + u32(s.x)) * p.words;
  let di = p.dstOff + (u32(d.y) * p.dstStride + u32(d.x)) * p.words;
  for (var k = 0u; k < p.words; k++) { dst[di + k] = src[si + k]; }
}`;

const USAGE = () => GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;

/** The GPU backend on a device. `onOom` hears an allocation the GPU could not make (the budget comes down: budget.js `lower`).
 * @param {GPUDevice} device @param {{ onOom?: () => void }} [o] */
export function gpuBackend(device, o = {}) {
  const module = device.createShaderModule({ code: GATHER });
  const gatherPipe = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const be = {
    kind: /** @type {'gpu'} */ ('gpu'), device,
    /** A storage buffer of `bytes` (an out-of-memory is heard in its own scope: one job stream, so scopes nest).
     * @param {number} bytes @returns {Store} */
    alloc(bytes) {
      const cap = device.limits?.maxBufferSize || Infinity;
      if (bytes > cap) throw new NoRoom(`buffer: ${Math.round(bytes / 1048576)} MB exceeds maxBufferSize (${Math.round(cap / 1048576)} MB)`);
      device.pushErrorScope('out-of-memory');
      const buffer = device.createBuffer({ size: bytes, usage: USAGE() });
      const store = { buffer, data: null, bytes, oom: false, destroy() { buffer.destroy(); } };
      device.popErrorScope().then((e) => { if (e) { store.oom = true; buffer.destroy(); o.onOom?.(); } }, () => {});
      return store;
    },
    /** Records the gather of `rect` into `dst` from `sources` (see the file's note). @param {GPUCommandEncoder} enc @param {Surface} dst
     * @param {Rect} rect @param {Surface[]} sources @param {Frame | null} frame */
    gather(enc, dst, rect, sources, frame) {
      const runs = /** @type {[Surface, Rect][]} */ ([]);
      for (const s of sources) { const run = preimage(rect, s.rect, frame); if (run) runs.push([s, run]); }
      if (!runs.length) return;
      const params = device.createBuffer({ size: 256 * runs.length, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
      const all = params.getMappedRange(), pass = enc.beginComputePass();
      runs.forEach(([s, run], k) => {
        const i = new Int32Array(all, k * 256, 24), u = new Uint32Array(all, k * 256, 24);
        i.set([run.x, run.y, run.w, run.h, dst.rect.x, dst.rect.y, dst.rect.w, dst.rect.h, s.rect.x, s.rect.y, s.rect.w, s.rect.h,
          frame?.w ?? 0, frame?.h ?? 0, frame?.r[0] ?? -1, frame?.r[1] ?? -1]);
        u.set([dst.offset / 4, dst.stride, s.offset / 4, s.stride, dst.words], 16);
        const group = device.createBindGroup({ layout: gatherPipe.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (s.store.buffer) } },
          { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (dst.store.buffer) } },
          { binding: 2, resource: { buffer: params, offset: k * 256, size: 96 } }] });
        pass.setPipeline(gatherPipe); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(run.w / 8), Math.ceil(run.h / 8));
      });
      pass.end(); params.unmap();
      queueMicrotask(() => device.queue.onSubmittedWorkDone().finally(() => params.destroy()));
    },
    /** A surface's words, row by row without the stride's slack. @param {Surface} s @returns {Promise<Uint32Array>} */
    async read(s) {
      const row = s.rect.w * s.words * 4, bytes = row * s.rect.h;
      const out = device.createBuffer({ size: Math.max(4, bytes), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      let mapped = false;
      try {
        const enc = device.createCommandEncoder(), src = /** @type {GPUBuffer} */ (s.store.buffer);
        if (s.stride === s.rect.w) enc.copyBufferToBuffer(src, s.offset, out, 0, bytes);
        else for (let y = 0; y < s.rect.h; y++) enc.copyBufferToBuffer(src, s.offset + y * s.stride * s.words * 4, out, y * row, row);
        device.queue.submit([enc.finish()]);
        await out.mapAsync(GPUMapMode.READ);
        mapped = true;
        return new Uint32Array(out.getMappedRange().slice(0));
      } finally { if (mapped) try { out.unmap(); } catch { /* lost */ } out.destroy(); }
    },
    /** One submission: `build` records it. @param {(enc: GPUCommandEncoder) => void} build */
    submit(build) {
      const enc = device.createCommandEncoder();
      build(enc);
      device.queue.submit([enc.finish()]);
      return { done: device.queue.onSubmittedWorkDone() };
    },
    destroy() {},
  };
  return be;
}
/** What every backend offers (gpuBackend here, cpuBackend in cpu.js): `enc` is a GPUCommandEncoder on the GPU, null on the CPU.
 * @typedef {{ kind: 'gpu' | 'cpu', device: GPUDevice | null, alloc(bytes: number): Store,
 *   gather(enc: any, dst: Surface, rect: Rect, sources: Surface[], frame: Frame | null): void,
 *   read(s: Surface): Promise<Uint32Array>, submit(build: (enc: any) => void): { done: Promise<unknown> }, destroy(): void }} Backend */
