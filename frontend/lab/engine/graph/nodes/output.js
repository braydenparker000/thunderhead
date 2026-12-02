// @ts-check
// O1, the encoder (docs/design/EDITOR-ARCHITECTURE.md §1.2): the finished f32 picture to the screen's 8 bits with the
// classic frame's own dither (wgsl.js DITHER) hashed on global coordinates, or to 16-bit codes for a file (no dither),
// as full.js `halves` writes them. Pointwise: no halo. The sink every picture request ends in.
import { registerNode } from '../node.js';
import { OUTPUT } from '../wgsl/frame.js';

registerNode({
  id: 'output', domain: 'picture', cache: 'picture', cost: 'A', stage: 'output', inputs: () => ['finish'],
  words: (ctx) => (ctx.output?.depth === 16 ? 2 : 1), precision: (ctx) => (ctx.output?.depth === 16 ? 'rgba16' : 'rgba8'),
  keyFields: (_e, ctx) => ({ depth: ctx.output?.depth ?? 8, dither: ctx.output?.dither ?? true }),
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.finish, o = job.out, r = job.rect, deep = job.ctx.output?.depth === 16, words = deep ? 2 : 1;
    const b = new ArrayBuffer(32), i = new Int32Array(b), u = new Uint32Array(b);
    i.set([r.x, r.y]); u.set([r.w, r.h, src.offset / 4, o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)) * words, o.stride, deep ? 2 : job.ctx.output?.dither === false ? 1 : 0], 2);
    const uni = /** @type {GPUBuffer} */ (job.uniform(b));
    const pipe = await job.pipeline('output', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: OUTPUT }), entryPoint: 'main' } }));
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (o.store.buffer) } }] });
    await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); p.end(); });
  },
});
