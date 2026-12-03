// @ts-check
// D2, the picture neighbourhood (docs/design/EDITOR-ARCHITECTURE.md §1.2): at L0, finish.js's own pass (a layer's
// Sharpness as an unsharp mask on brightness, Defringe with its purple and green hues), reading the develop output with a
// halo of 4 (the widest kernel it has, radius 4; defringe's 3), undithered; a draft's words are half floats (develop.js `halfOf`). At coarser levels the classic fitted
// frame has no picture neighbourhood but its fitted sharpening (fit-sharp.js), which is not on the graph yet: the node
// passes the develop output through there (said in WP3's report).
import { registerNode } from '../node.js';
import { finishBlock } from '../../finish.js';
import { FINISH, FINISH16 } from '../wgsl/frame.js';
import { blockOf, halfOf, jobUniform } from './develop.js';

export const HALO = 4;
registerNode({
  id: 'finish', domain: 'picture', cache: null, cost: 'B', words: (ctx) => (halfOf(ctx) ? 2 : 4), precision: (ctx) => (halfOf(ctx) ? 'f16' : 'f32'), halo: HALO, stage: 'finish',
  inputs: () => ['develop'],
  need: (rect, ctx) => ({ develop: ctx.level === 0 ? { x: rect.x - HALO, y: rect.y - HALO, w: rect.w + 2 * HALO, h: rect.h + 2 * HALO } : rect }),
  keyFields: (edit, ctx) => { if (ctx.level !== 0) return {}; const f = new Float32Array(blockOf({ ...ctx, edit }).buffer); return { s: Array.from(new Float32Array(finishBlock(f, 0, 0, false)).subarray(4)) }; },
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.develop, o = job.out, r = job.rect, half = halfOf(job.ctx), px = half ? 8 : 16;
    if (job.level !== 0) {   // a copy, row by row, into the graph's surface
      await job.submit((enc) => { for (let y = 0; y < r.h; y++) enc.copyBufferToBuffer(/** @type {GPUBuffer} */ (src.store.buffer), src.offset + (y * src.stride) * px, /** @type {GPUBuffer} */ (o.store.buffer), o.offset + ((r.y - o.rect.y + y) * o.stride + (r.x - o.rect.x)) * px, r.w * px); });
      return;
    }
    const f = new Float32Array(blockOf({ ...job.ctx, edit: job.edit }).buffer);
    const fu = /** @type {GPUBuffer} */ (job.uniform(finishBlock(f, src.rect.w, src.rect.h, false))), ju = /** @type {GPUBuffer} */ (job.uniform(jobUniform(job, src, half ? 2 : 4)));
    const pipe = await job.pipeline(half ? 'finish.l016' : 'finish.l0', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: half ? FINISH16 : FINISH }), entryPoint: 'finish' } }));
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: fu } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (o.store.buffer) } }, { binding: 10, resource: { buffer: ju } }] });
    await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(src.rect.w / 8), Math.ceil(src.rect.h / 8)); p.end(); });
  },
});
