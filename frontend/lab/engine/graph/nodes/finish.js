// @ts-check
// D2, the picture neighbourhood (docs/design/EDITOR-ARCHITECTURE.md §1.2): finish.js's pass (a layer's Sharpness as an
// unsharp mask on brightness, a layer's local Noise, Defringe with its purple and green hues, and post-finish film grain),
// reading the develop output with a halo of 4 when a neighbourhood kernel runs (L0, or L1–L4 with Defringe / layer
// Sharpness / layer Noise), undithered; a draft's words are half floats (develop.js `halfOf`). When L1–L4 has none of
// those controls active (nor grain), the node fast-copies develop straight into its output so idle fitted frames stay free.
import { registerNode } from '../node.js';
import { SCALE } from '../grid.js';
import { finishBlock } from '../../finish.js';
import { GLOW_HALO, glowHalo } from '../../halation.js';
import { FINISH, FINISH16 } from '../wgsl/frame.js';
import { blockOf, halfOf, jobUniform, HALF } from './develop.js';

export const HALO = 4;
const hasKernel = (/** @type {any} */ edit) => {
  const o = edit?.optics?.defringe;
  if (o && ((o.amount || 0) > 0 || (o.greenAmount || 0) > 0)) return true;
  return (edit?.layers || []).some((/** @type {any} */ l) => l && l.on !== false && ((l.adjust?.sharpness || 0) !== 0 || (l.adjust?.noise || 0) > 0));
};
const hasGlow = (/** @type {any} */ edit) => (edit?.effects?.halation?.amount || 0) > 0 || (edit?.effects?.bloom?.amount || 0) > 0;
const hasGrain = (/** @type {any} */ edit) => (edit?.effects?.grain?.amount || 0) > 0;
const active = (/** @type {import('../node.js').Ctx} */ ctx) => hasKernel(ctx.edit) || hasGlow(ctx.edit) || hasGrain(ctx.edit);
const haloOf = (/** @type {import('../node.js').Ctx} */ ctx) => {
  const base = hasKernel(ctx.edit) ? HALO : 0;
  return Math.max(base, glowHalo(ctx.edit, SCALE[ctx.level] || 1));
};

const blockFor = (/** @type {import('../node.js').Ctx} */ ctx, /** @type {number} */ w, /** @type {number} */ h) => {
  const scale = SCALE[ctx.level] || 1, f = new Float32Array(blockOf(ctx).buffer);
  f[51] = scale / 3; f[74] = 0; f[75] = 0;
  return finishBlock(f, w, h, false, scale);
};

registerNode({
  id: 'finish', domain: 'picture', cache: null, cost: 'B', words: (ctx) => (halfOf(ctx) ? 2 : 4), precision: (ctx) => (halfOf(ctx) ? 'f16' : 'f32'), halo: GLOW_HALO, stage: 'finish',
  inputs: () => ['develop'],
  through: (ctx) => (active(ctx) ? null : 'develop'),   // (no effect on: its readers are given the developed picture itself, where a copy of it was made for every picture)
  need: (rect, ctx) => { const h = haloOf(ctx); return { develop: h ? { x: rect.x - h, y: rect.y - h, w: rect.w + 2 * h, h: rect.h + 2 * h } : rect }; },
  keyFields: (edit, ctx) => { if (!active({ ...ctx, edit })) return {}; return { s: Array.from(new Float32Array(blockFor({ ...ctx, edit }, 0, 0)).subarray(4)) }; },
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.develop, o = job.out, r = job.rect, half = halfOf(job.ctx), px = half ? 8 : 16;
    const ctx = { ...job.ctx, edit: job.edit };
    if (!active(ctx)) {   // fast-copy into the graph's surface (single bulk copy when contiguous, row-by-row otherwise)
      await job.submit((enc) => {
        const sb = /** @type {GPUBuffer} */ (src.store.buffer), ob = /** @type {GPUBuffer} */ (o.store.buffer);
        if (src.stride === r.w && o.stride === r.w && r.x === o.rect.x && r.y === o.rect.y) { enc.copyBufferToBuffer(sb, src.offset, ob, o.offset, r.w * r.h * px); return; }
        for (let y = 0; y < r.h; y++) enc.copyBufferToBuffer(sb, src.offset + (y * src.stride) * px, ob, o.offset + ((r.y - o.rect.y + y) * o.stride + (r.x - o.rect.x)) * px, r.w * px);
      });
      return;
    }
    const fu = /** @type {GPUBuffer} */ (job.uniform(blockFor(ctx, src.rect.w, src.rect.h))), ju = /** @type {GPUBuffer} */ (job.uniform(jobUniform(job, src, half ? 2 : 4)));
    const pipe = await job.pipeline(half ? 'finish.l016' : 'finish.l0', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: half ? FINISH16 : FINISH }), entryPoint: 'finish' } }));
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: fu } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (o.store.buffer) } }, { binding: 10, resource: { buffer: ju } }] });
    await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(src.rect.w / 8), Math.ceil(src.rect.h / 8)); p.end(); });
  },
  warm: (_d, pipeline, draft) => { if (draft && !HALF.on) return; void pipeline(draft ? 'finish.l016' : 'finish.l0', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: draft ? FINISH16 : FINISH }), entryPoint: 'finish' } })).catch(() => {}); },
});
