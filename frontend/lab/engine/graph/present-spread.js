// @ts-check
// A shown layer spread onto a 100 % layer's back buffer (present.js): each L0 pixel takes the pixel of the coarser layer it
// lies in (nearest, as the canvas's CSS scale already shows it), so Starfish's parts can come up over what is on screen
// without a standard full-detail layer made first. What is spread is never kept or shown as a picture of its own: the
// parts replace it cell by cell and the whole Starfish layer replaces all of it. rgba8 words, one a pixel.
import { SCALE } from './grid.js';

/** @typedef {import('./cache.js').Surface} Surface */

const WGSL = /* wgsl */ `
struct U { dst: vec4i, src: vec4i, s: i32, dstStride: u32, srcStride: u32, dstOff: u32, srcOff: u32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(0) var<storage, read_write> o: array<u32>;
@group(0) @binding(1) var<storage, read> i: array<u32>;
@group(0) @binding(2) var<uniform> u: U;
fn fdiv(a: i32, b: i32) -> i32 { return select(a / b, (a - b + 1) / b, a < 0); }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u32(u.dst.z) || g.y >= u32(u.dst.w)) { return; }
  let q = u.dst.xy + vec2i(g.xy);
  let p = clamp(vec2i(fdiv(q.x, u.s), fdiv(q.y, u.s)) - u.src.xy, vec2i(0), u.src.zw - vec2i(1));
  o[u.dstOff + g.y * u.dstStride + g.x] = i[u.srcOff + u32(p.y) * u.srcStride + u32(p.x)];
}`;
/** @type {WeakMap<GPUDevice, Promise<GPUComputePipeline>>} */
const pipes = new WeakMap();

/** The L0 pixel (x, y)'s source in a level-k surface, clamped to what it holds. @param {number} x @param {number} y @param {Surface} src @param {number} s */
const from = (x, y, src, s) => {
  const px = Math.min(Math.max(Math.floor(x / s) - src.rect.x, 0), src.rect.w - 1), py = Math.min(Math.max(Math.floor(y / s) - src.rect.y, 0), src.rect.h - 1);
  return src.offset / 4 + py * src.stride + px;
};

/** Fills `dst` (an L0 layer's back buffer) from `src` (a shown layer at `level`), in one submission of `ticket`.
 * @param {any} eng the engine (backend, scheduler) @param {any} ticket @param {Surface} dst @param {Surface} src @param {number} level */
export async function spread(eng, ticket, dst, src, level) {
  const s = SCALE[level], r = dst.rect, backend = eng.backend;
  if (backend.kind === 'cpu') {
    await eng.sched.submit(ticket, () => {
      const o = /** @type {Uint32Array} */ (dst.store.data), i = /** @type {Uint32Array} */ (src.store.data), base = dst.offset / 4;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) o[base + y * dst.stride + x] = i[from(r.x + x, r.y + y, src, s)];
    });
    return;
  }
  const device = /** @type {GPUDevice} */ (backend.device);
  let pipe = pipes.get(device);
  if (!pipe) { pipe = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: WGSL }), entryPoint: 'main' } }); pipes.set(device, pipe); pipe.catch(() => pipes.delete(device)); }
  const P = await pipe, ab = new ArrayBuffer(64), iv = new Int32Array(ab), uv = new Uint32Array(ab);
  iv.set([r.x, r.y, r.w, r.h, src.rect.x, src.rect.y, src.rect.w, src.rect.h, s]);
  uv.set([dst.stride, src.stride, dst.offset / 4, src.offset / 4], 9);
  const uni = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(uni, 0, ab);
  const bind = device.createBindGroup({ layout: P.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (dst.store.buffer) } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 2, resource: { buffer: uni } }] });
  try {
    await eng.sched.submit(ticket, (/** @type {GPUCommandEncoder} */ enc) => { const pass = enc.beginComputePass(); pass.setPipeline(P); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); pass.end(); });
  } finally { uni.destroy(); }
}
