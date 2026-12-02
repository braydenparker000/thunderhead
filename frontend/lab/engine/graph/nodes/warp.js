// @ts-check
// G1, geometry (docs/design/EDITOR-ARCHITECTURE.md §1.2): the picture at a level laid out from the scene at that level by
// warp.js's own pass (lens distortion and vignetting, crop, straighten, quarter turns, flips, keystone with its Aspect,
// retouch spots read at k ≥ 1), run with offsets so it reads the resident scene and writes the graph's surface. A pure
// function of picture coordinates (each output pixel samples the whole resident scene by its own global place), so it is
// cut anywhere: no halo of its own. Also the photo's geometry services: the picture's size, picture ↔ mask units, heal sources.
import { registerNode } from '../node.js';
import { SCALE } from '../grid.js';
import { WARP, reach, warpUniform, patchTexture } from '../../warp.js';
import { patchKey } from '../../patch.js';
import { through, toMask, fromMask } from '../../local.js';
import { findSource } from '../../heal.js';
import { edit as replace } from '../wgsl/frame.js';
import { copyWidth, geoOf, fitted } from './develop.js';

/** The warp pass reading its source from a word offset and writing rows of a stride (both in the uniform's spare slots). */
const CODE = replace(WARP, [
  ['return src[(u32(c.y) * g.dims.z + u32(c.x)) * 2u + k]; }', 'return src[bitcast<u32>(g.sen.z) + (u32(c.y) * g.dims.z + u32(c.x)) * 2u + k]; }'],
  ['let i = (u32(c.y) * g.dims.z + u32(c.x)) * 2u;', 'let i = bitcast<u32>(g.sen.z) + (u32(c.y) * g.dims.z + u32(c.x)) * 2u;'],
  ['let i = (id.y * g.dims.x + id.x) * 2u;', 'let i = bitcast<u32>(g.sen.w) + (id.y * bitcast<u32>(g.out.w) + id.x) * 2u;'],
]);
/** Sensor pixels read round what `reach` finds: the cubic's 2 (and the clip bits' 1), the 16 places a side it looks at
 * missing a bulge of the lens between them, and a margin. */
export const REACH_PAD = 8;
/** The scene node a level's picture is laid out from (WP2's; the photo may say otherwise). @param {Record<string, any>} meta @param {number} level */
export const sceneOf = (meta, level) => meta.scene?.(level) ?? (level === 0 ? { id: 'detail.l0', level: 0 } : { id: 'proxy', level });

/** The picture's rectangle `r` at `level` laid out from the resident scene `src` into `dst` (from word `off`, rows of
 * `stride` pixels): the warp node's run, and the analysis node's whole-picture copy. @param {import('../node.js').Job} job
 * @param {import('../node.js').Input} src @param {GPUBuffer} dst @param {number} off @param {number} stride @param {import('../grid.js').Rect} r @param {number} level */
export async function warpInto(job, src, dst, off, stride, r, level) {
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta, g = geoOf(meta, job.edit);
  // the source's scale: sensor pixels to one of its; the picture's at this level the same way (L0: the sensor's own, and
  // the source is the sensor rectangle the picture's rectangle reads, `need`, placed by its own origin)
  // (the picture's scale from the editing copy's cell, L1, whatever level the source is: a source at L2–L4 is that level's
  // own proxy, half the one below; from its own cell, 2026-12-02, L2 read the scene at twice, L3 at four times, its place)
  const cell = level === 0 ? 1 : meta.fullWidth / src.rect.w, scale = level === 0 ? 1 : ((meta.fullWidth / copyWidth(meta)) * SCALE[level]) / 3;
  // (Lanczos-3 on every settled pass, 2026-12-02: the cubic gave up 6–30 % of the fine detail on any lens-corrected,
  // straightened or keystoned picture; the classic pipeline's warper keeps the cubic)
  const b = warpUniform(g, { x: r.x * scale, y: r.y * scale, scale, w: r.w, h: r.h }, { x: level === 0 ? src.rect.x : 0, y: level === 0 ? src.rect.y : 0, scale: cell, w: src.rect.w, h: src.rect.h }, job.tier !== 'draft', level > 0, level === 0 && !!meta.fringeAligned, true);   // (at L0 the demosaic laid red and blue on green's places already where the lens has a fringe table: sensor-photo.js `fringeAligned`, as full.js `bend.run(…, !!info.fringe)`)
  const u = new Uint32Array(b);
  u[30] = src.offset / 4; u[31] = off; u[3] = stride;   // (sen.z, sen.w, out.w: spare slots, read as bits)
  const uni = /** @type {GPUBuffer} */ (job.uniform(b));
  const pipe = await job.pipeline('warp', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: CODE }), entryPoint: 'warp' } }));
  const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: dst } }, { binding: 3, resource: patchTexture(device, g).createView() }] });
  await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); p.end(); });
}

registerNode({
  id: 'warp', domain: 'picture', cache: null, cost: 'B', words: 2, precision: 'packed', stage: 'warp',
  inputs: (ctx) => [sceneOf(ctx.photo.meta, ctx.level)],
  // at L0 the sensor rectangle the picture's rectangle draws on (warp.js `reach`: every colour's place through the lens,
  // the crop, straighten, keystone and quarter turns, with REACH_PAD round it for the cubic's four taps and the clip bits'
  // two, and a margin), never the whole 40 MP layer; above it the resident scene of that level, whole
  need: (rect, ctx) => {
    const s = sceneOf(ctx.photo.meta, ctx.level);
    if (ctx.level !== 0) return { [s.id]: 'all' };
    const [x, y, w, h] = reach(geoOf(ctx.photo.meta, ctx.edit), rect.x, rect.y, rect.w, rect.h, REACH_PAD);
    return { [s.id]: { x, y, w, h } };
  },
  keyFields: (edit) => ({ optics: [edit?.optics?.distortion || 0, edit?.optics?.vignetting || 0, edit?.optics?.profile !== false, edit?.optics?.ca !== false], geometry: edit?.geometry || null, retouch: edit?.retouch || [], patches: patchKey(edit?.retouch) }),
  run: (job) => { const o = job.out, r = job.rect; return warpInto(job, job.inputs[sceneOf(job.meta, job.level).id], /** @type {GPUBuffer} */ (o.store.buffer), o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)) * 2, o.stride, r, job.level); },
  services: {
    /** The picture's L0 size under an edit (the classic frame's, three times its editing-copy pixels). */
    size: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta) => { const [w, h] = fitted(meta, geoOf(meta, edit)), cell = meta.fullWidth / copyWidth(meta); return [Math.round(w * cell), Math.round(h * cell)]; },
    /** Picture pixels at L0 → mask units, and back (local.js: the masks' own 3 × 3). */
    toMask: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta, /** @type {number} */ x, /** @type {number} */ y) => { const g = geoOf(meta, edit); return through(toMask(g), x / g.ow, y / g.oh); },
    fromMask: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta, /** @type {number} */ x, /** @type {number} */ y) => { const g = geoOf(meta, edit), [u, v] = through(fromMask(g), x, y); return [u * g.ow, v * g.oh]; },
    healSource: (/** @type {any} */ photo, /** @type {any} */ edit, /** @type {any} */ spot, /** @type {boolean} */ wide) => findSource(spot, geoOf(photo.meta, edit), photo.meta.copy, wide, edit?.retouch || []),   // (the photo's other spots: no source twice)
  },
});
