// @ts-check
// A1, the analysis maps (docs/design/EDITOR-ARCHITECTURE.md §1.2): the tone mask (cells of 8), the finer one (cells of 4)
// and the haze's (dark channel) that Highlights, Shadows, Clarity, Texture and Dehaze read, made by mask.js's own passes
// over the whole picture at L1, once for a geometry and a colour matrix, and kept (resident) for every level's develop to
// read at its own place (`areaOf` scales by level). A whole: never cut, so it has no seam to check. Its resident is the
// picture laid out at L1 (G1@L1, §1.6: 35 MB on the X-E5), counted under the budget's 'resident' part, and laid out in
// bands of rows (one submission each, as a phone wants them short), never gathered whole into scratch. The maps' own
// textures (two rgba32f a map: tone and haze at cells of 8, fine at 4, the tone mask's coarse scale at 32; ≈ 13 MB for the X-E5's L1) are on the ledger too.
import { registerNode } from '../node.js';
import { hashOf } from '../keys.js';
import { USIZE } from '../../wgsl.js';
import { maskBytes, maskPipes, masks } from '../../mask.js';
import { patchKey } from '../../patch.js';
import { blockOf, fitted, geoOf } from './develop.js';
import { sceneOf, warpInto } from './warp.js';

/** Rows of the L1 picture laid out a submission. */
const BAND = 256;
/** The bytes of the maps' textures for an L1 picture `w` × `h` (mask.js `maskBytes`: two rgba32f a map, cells of 8, 4, 8, and
 * the tone mask's coarse scale at 32, process 3's: +1/16 of the tone mask's) and their settings. @param {number} w @param {number} h */
export const mapBytes = (w, h) => maskBytes(w, h) + USIZE;
const pipesOf = /** @type {WeakMap<GPUDevice, ReturnType<typeof maskPipes>>} */ (new WeakMap());
registerNode({
  id: 'analysis', domain: 'whole', cache: 'resident', cost: 'B', words: 2, precision: 'packed', stage: 'analysis',
  extent: (ctx) => /** @type {[number, number]} */ (fitted(ctx.photo.meta, geoOf(ctx.photo.meta, ctx.edit))),
  // the scene at L1 (resident), laid out as the picture here into this node's own resident (the classic frame's `flat`): a
  // whole L1 picture gathered as scratch would not fit the phone's (8 MB, budget.js), and G1@L1 is this copy
  inputs: (ctx) => [sceneOf(ctx.photo.meta, 1)],
  need: (_r, ctx) => ({ [sceneOf(ctx.photo.meta, 1).id]: 'all' }),
  // what the maps are made of: the picture's geometry and what pixel() reads (matrix, white gains, highlight rebuild, chroma — excluding f[87] grainSize), the haze's colour
  keyFields: (edit, ctx) => { const b = blockOf({ ...ctx, edit, level: 1 }), f = new Float32Array(b.buffer), n = new Uint32Array(b.buffer);
    return { geometry: [edit?.geometry || null, edit?.optics?.distortion || 0, edit?.optics?.vignetting || 0, edit?.optics?.profile !== false, edit?.optics?.ca !== false, edit?.retouch?.length ? hashOf(edit.retouch) : 0, patchKey(edit?.retouch)], at: hashOf([Array.from(f.subarray(0, 12)), Array.from(f.subarray(80, 87)), Array.from(f.subarray(92, 95)), n[55] & 512]) }; },
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), b = blockOf({ ...job.ctx, edit: job.edit, level: 1 }), [w, h] = fitted(job.meta, geoOf(job.meta, job.edit));
    const n = new Uint32Array(b.buffer); n[52] = w; n[53] = h;
    const own = /** @type {GPUBuffer} */ (job.out.store.buffer), at = job.out.offset / 4;
    for (let y = 0; y < h; y += BAND) await warpInto({ ...job, tier: 'full' }, job.inputs[sceneOf(job.meta, 1).id], own, at + y * w * 2, w, { x: 0, y, w, h: Math.min(BAND, h - y) }, 1);
    const uni = device.createBuffer({ size: USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    let m = /** @type {ReturnType<typeof masks> | null} */ (null);
    try {
      device.queue.writeBuffer(uni, 0, b.buffer);
      let p = pipesOf.get(device); if (!p) { p = maskPipes(device); pipesOf.set(device, p); }
      m = masks(device, await p, own, uni, w, h);
      await job.submit((enc) => { m?.tone.run(enc); m?.fine.run(enc); m?.haze.run(enc); });
      job.keep(m, () => { m?.destroy(); uni.destroy(); }, mapBytes(w, h));
    } catch (err) { m?.destroy(); uni.destroy(); throw err; }
  },
  warm: (device, _pipeline, draft) => { if (!draft && !pipesOf.has(device)) { const p = maskPipes(device); pipesOf.set(device, p); p.catch(() => { if (pipesOf.get(device) === p) pipesOf.delete(device); }); } },
});
