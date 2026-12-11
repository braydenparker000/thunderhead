// @ts-check
// O1, the encoder (docs/design/EDITOR-ARCHITECTURE.md §1.2): the finished f32 picture to the screen's 8 bits with the
// classic frame's own dither (wgsl.js DITHER) hashed on global coordinates, or to 16-bit codes for a file (no dither),
// as full.js `halves` writes them. Pointwise: no halo. The sink every picture request ends in.
//
// D2 at k ≥ 1, the fitted sharpening (§1.4: fit-sharp.js), is done here: the classic settled frame sharpens its ENCODED
// 8-bit frame (gpu.js `render`: the frame pass, then `crisp.run` on its rgba8 texture), so the same pass on the same
// dithered words is the only way to the same bytes. Only for a view of the photo (purpose view/compare) at 8 bits with
// Sharpening above 0, exactly where the classic session asks `fitSharpen`; it reads one encoded pixel round the core (the
// encoding is pointwise, so the ring is encoded here from the finish output). A draft (a finger down) has it too, with the
// settled frame's settings: a draft is asked at the settled view's own level (present.js `layer`), so its pixels are the
// same size and the pass the same (2026-12-03: without it the fitted picture lost a third of its fine detail while a
// slider moved and stepped back crisp on lift; one 3 x 3 pass, within the draft's frame time).
import { registerNode } from '../node.js';
import { FIT, OUTPUT, OUTPUT16 } from '../wgsl/frame.js';
import { halfOf, HALF } from './develop.js';
import { fitParams } from '../../fit-sharp.js';
import { sharpOf } from './sensor-photo.js';

/** @typedef {import('../node.js').Ctx} Ctx */
/** The fitted sharpening's settings for a request, or null where the classic frame has none. @param {Ctx} ctx @returns {[number, number] | null} */
export function fitOf(ctx) {
  const S = ctx.edit?.detail?.sharpen, amount = sharpOf(S?.amount || 0).amount;
  if (ctx.level === 0 || (ctx.output?.depth ?? 8) !== 8 || !(amount > 0) || !(ctx.purpose === 'view' || ctx.purpose === 'compare')) return null;
  return fitParams(amount, (S.detail ?? 25) / 100);
}

registerNode({
  id: 'output', domain: 'picture', cache: 'picture', cost: 'A', stage: 'output', inputs: () => ['finish'],
  words: (ctx) => (ctx.output?.depth === 16 ? 2 : 1), precision: (ctx) => (ctx.output?.depth === 16 ? 'rgba16' : 'rgba8'),
  need: (rect, ctx) => /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ (fitOf(ctx) ? { finish: { x: rect.x - 1, y: rect.y - 1, w: rect.w + 2, h: rect.h + 2 } } : {}),
  keyFields: (_e, ctx) => ({ depth: ctx.output?.depth ?? 8, dither: ctx.output?.dither ?? true, fit: fitOf(ctx) || 0 }),
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.finish, o = job.out, r = job.rect, deep = job.ctx.output?.depth === 16, words = deep ? 2 : 1;
    const fit = fitOf(job.ctx), inW = halfOf(job.ctx) ? 2 : 4;   // (the finish output's words: half floats in a draft)
    // without the sharpening: the core straight into the graph's surface; with it: the whole gathered rectangle encoded into scratch first
    const enc8 = fit ? { at: src.rect, store: job.scratch(src.rect.w * src.rect.h * 4), off: 0, stride: src.rect.w } : { at: r, store: o.store, off: o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)) * words, stride: o.stride };
    const b = new ArrayBuffer(32), i = new Int32Array(b), u = new Uint32Array(b);
    i.set([enc8.at.x, enc8.at.y]); u.set([enc8.at.w, enc8.at.h, (src.offset / 4) + (fit ? 0 : ((r.y - src.rect.y) * src.rect.w + (r.x - src.rect.x)) * inW), enc8.off, enc8.stride, deep ? 2 : job.ctx.output?.dither === false ? 1 : 0], 2);
    if (!fit && (src.rect.x !== r.x || src.rect.y !== r.y || src.rect.w !== r.w)) throw new Error('output: its input is the core');
    const uni = /** @type {GPUBuffer} */ (job.uniform(b));
    const pipe = await job.pipeline(inW === 2 ? 'output16' : 'output', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: inW === 2 ? OUTPUT16 : OUTPUT }), entryPoint: 'main' } }));
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (enc8.store.buffer) } }] });
    let sharp = /** @type {null | { pipe: GPUComputePipeline, bind: GPUBindGroup }} */ (null);
    if (fit) {
      const fb = new ArrayBuffer(64), fi = new Int32Array(fb), fu = new Uint32Array(fb), ff = new Float32Array(fb);
      fu.set([r.w, r.h]); ff.set(fit, 2); fi.set([src.rect.x, src.rect.y, job.frame.w, job.frame.h, r.x - src.rect.x, r.y - src.rect.y], 4);
      fu.set([src.rect.w, 0, o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)), o.stride], 10);
      const fpipe = await job.pipeline('output.fit', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: FIT }), entryPoint: 'main' } }));
      sharp = { pipe: fpipe, bind: device.createBindGroup({ layout: fpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (enc8.store.buffer) } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (o.store.buffer) } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (job.uniform(fb)) } }] }) };
    }
    await job.submit((enc) => {
      const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(enc8.at.w / 8), Math.ceil(enc8.at.h / 8));
      if (sharp) { p.setPipeline(sharp.pipe); p.setBindGroup(0, sharp.bind); p.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); }
      p.end();
    });
  },
  warm: (_d, pipeline, draft) => { if (draft && !HALF.on) return; void pipeline(draft ? 'output16' : 'output', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: draft ? OUTPUT16 : OUTPUT }), entryPoint: 'main' } })).catch(() => {}); },
});
