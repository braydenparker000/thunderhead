// @ts-check
// A1, the analysis maps (docs/design/EDITOR-ARCHITECTURE.md §1.2): the tone mask (cells of 8), the finer one (cells of 4)
// and the haze's (dark channel) that Highlights, Shadows, Clarity, Texture and Dehaze read, made by mask.js's own passes
// over the whole picture at L1, once for a geometry and a colour matrix, and kept (resident) for every level's develop to
// read at its own place (`areaOf` scales by level). A whole: never cut, so it has no seam to check.
import { registerNode } from '../node.js';
import { hashOf } from '../keys.js';
import { USIZE } from '../../wgsl.js';
import { maskPipes, masks } from '../../mask.js';
import { blockOf } from './develop.js';

const pipesOf = /** @type {WeakMap<GPUDevice, ReturnType<typeof maskPipes>>} */ (new WeakMap());
registerNode({
  id: 'analysis', domain: 'whole', cache: 'resident', cost: 'B', words: 1, precision: 'u32', stage: 'analysis', extent: () => [1, 1],
  inputs: () => [{ id: 'warp', level: 1 }],
  need: () => ({ warp: 'all' }),
  // what the maps are made of: the picture's geometry and what pixel() reads (matrix, white gains, highlight rebuild), the haze's colour
  keyFields: (edit, ctx) => { const b = blockOf({ ...ctx, edit, level: 1 }), f = new Float32Array(b.buffer), n = new Uint32Array(b.buffer);
    return { geometry: [edit?.geometry || null, edit?.optics?.distortion || 0, edit?.optics?.vignetting || 0], at: hashOf([Array.from(f.subarray(0, 12)), Array.from(f.subarray(80, 88)), Array.from(f.subarray(92, 95)), n[55] & 512]) }; },
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.warp, b = blockOf({ ...job.ctx, edit: job.edit, level: 1 });
    const n = new Uint32Array(b.buffer); n[52] = src.rect.w; n[53] = src.rect.h;
    // the maps' passes read the picture from the start of a buffer of their own (what the graph gathered may sit at an offset)
    const own = device.createBuffer({ size: src.rect.w * src.rect.h * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const uni = device.createBuffer({ size: USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(uni, 0, b.buffer);
    let p = pipesOf.get(device); if (!p) { p = maskPipes(device); pipesOf.set(device, p); }
    const m = masks(device, await p, own, uni, src.rect.w, src.rect.h);
    await job.submit((enc) => { enc.copyBufferToBuffer(/** @type {GPUBuffer} */ (src.store.buffer), src.offset, own, 0, src.rect.w * src.rect.h * 8); m.tone.run(enc); m.fine.run(enc); m.haze.run(enc); });
    job.keep(m, () => { m.destroy(); own.destroy(); uni.destroy(); });
  },
});
