// @ts-check
// G1, geometry (docs/design/EDITOR-ARCHITECTURE.md §1.2): the picture at a level laid out from the scene at that level by
// warp.js's own pass (lens distortion and vignetting, crop, straighten, quarter turns, flips, keystone with its Aspect,
// retouch spots read at k ≥ 1), run with offsets so it reads the resident scene and writes the graph's surface. A pure
// function of picture coordinates (each output pixel samples the whole resident scene by its own global place), so it is
// cut anywhere: no halo of its own. Also the photo's geometry services: the picture's size, picture ↔ mask units, heal sources.
import { registerNode, nodeOf } from '../node.js';
import { SCALE, levelSize } from '../grid.js';
import { WARP, OFF_U32, reach, warpUniform, patchTexture } from '../../warp.js';
import { patchKey } from '../../patch.js';
import { through, toMask, fromMask } from '../../local.js';
import { findSource } from '../../heal.js';
import { edit as replace } from '../wgsl/frame.js';
import { copyWidth, geoOf, fitted } from './develop.js';
import { detailOf } from './detail.js';
import { copyRect } from './sensor-photo.js';

/** The warp pass reading its source from a word offset and writing rows of a stride (native u32 `g.off`). */
export const CODE = replace(WARP, [
  ['return src[(u32(c.y) * g.dims.z + u32(c.x)) * 2u + k]; }', 'return src[g.off.x + (u32(c.y) * g.dims.z + u32(c.x)) * 2u + k]; }'],
  ['let i = (u32(c.y) * g.dims.z + u32(c.x)) * 2u;', 'let i = g.off.x + (u32(c.y) * g.dims.z + u32(c.x)) * 2u;'],
  ['let i = (id.y * g.dims.x + id.x) * 2u;', 'let i = g.off.y + (id.y * g.off.z + id.x) * 2u;'],
]);
/** A function of a shader's text, from its head to the brace that closes it, written anew. @param {string} code @param {string} head @param {string} to */
function rewrite(code, head, to) {
  const i = code.indexOf(head), j = code.indexOf('\n}\n', i);
  if (i < 0 || j < 0 || code.indexOf(head, i + 1) >= 0) throw new Error(`warp.js: '${head}' is not in the pass once: it changed under the graph`);
  return code.slice(0, i) + to + code.slice(j + 3);
}
/** The same pass for a picture with no spot to lay in (every one at L0, where the demosaic has mended them, and most
 * above it): a read is the source's own number, with no look at which spots are near. The pass makes over a hundred reads
 * a pixel, and that look, though it said "none" each time, was nearly all of its time: 25 to 40 times slower with it on
 * a software GPU, for the same numbers to the bit (2026-12-27; the phone's own time is in its export log, save's `warp`). */
export const PLAIN = replace(rewrite(rewrite(CODE,
  'fn one(q: vec2i, colour: u32) -> f32 {', 'fn one(q: vec2i, colour: u32) -> f32 { return own(q, colour); }'),
  'fn one3(q: vec2i) -> vec3f {', 'fn one3(q: vec2i) -> vec3f { return own3(q); }'),
  [['  nearby(at, 6.0 * g.src.z);\n', '']]);
/** How many spots a pass's settings hold (warp.js `warpUniform`: g.mode.w). @param {Uint32Array} u */
const spotsIn = (u) => u[39];
/** The pass's program, by whether it has spots to lay in: [its name in the engine's list, how it is compiled]. @param {boolean} spots @returns {[string, (d: GPUDevice) => Promise<GPUComputePipeline>]} */
const program = (spots) => [spots ? 'warp.spots' : 'warp', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: spots ? CODE : PLAIN }), entryPoint: 'warp' } })];
/** Sensor pixels read round what `reach` finds: the cubic's 2 (and the clip bits' 1), the 16 places a side it looks at
 * missing a bulge of the lens between them, and a margin. */
export const REACH_PAD = 8;
/** A draft's context as the settled picture has it, one for each (a plan keeps the answers it was made with: sensor-photo.js `drawnOf`). */
const settledOf = /** @type {WeakMap<object, import('../node.js').Ctx>} */ (new WeakMap());
const settled = (/** @type {import('../node.js').Ctx} */ ctx) => {
  if (ctx.tier !== 'draft') return ctx;
  const c = settledOf.get(ctx) || { ...ctx, tier: /** @type {const} */ ('best') };
  settledOf.set(ctx, c);
  return c;
};
/** The scene node a level's picture is laid out from (WP2's; the photo may say otherwise). When L0 detail has nothing
 * to do (no noise reduction, no sharpening, no grain to put back, nothing drawn to mix in), read `scene.l0` directly
 * instead of copying 240² tiles through N2. A draft shows the tiles last made, so it reads where the settled picture does
 * (its own tier has no grain to put back, and read by that the grain went while a finger moved and came back after).
 * @param {Record<string, any>} meta @param {number} level @param {import('../node.js').Ctx} [ctx] */
export const sceneOf = (meta, level, ctx) => {
  const custom = meta.scene?.(level);
  if (custom) return custom;
  if (level !== 0) return { id: 'proxy', level };
  if (ctx?.photo) {
    const d = detailOf(ctx.edit, settled(ctx));
    if (!d.noise && !d.sharp && !d.grain && !d.drawn) return { id: 'scene.l0', level: 0 };
  }
  return { id: 'detail.l0', level: 0 };
};
/** Whether settled L1 warp can copy directly from `analysis`'s resident G1@L1 buffer (bit-exact `warpInto(..., 1)`). @param {import('../node.js').Ctx} ctx */
function canReuseAnalysis(ctx) {
  if (ctx.level !== 1 || ctx.tier === 'draft' || ctx.photo.meta.scene || typeof ctx.photo.meta.colour !== 'function') return false;
  try { nodeOf('analysis'); } catch { return false; }
  const g = geoOf(ctx.photo.meta, ctx.edit), [fw, fh] = fitted(ctx.photo.meta, g), cell = ctx.photo.meta.fullWidth / copyWidth(ctx.photo.meta);
  const [pw, ph] = levelSize(Math.round(fw * cell), Math.round(fh * cell), 1);
  return fw === pw && fh === ph;
}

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
  u.set([src.offset / 4, off, stride, 0], OFF_U32);
  const uni = /** @type {GPUBuffer} */ (job.uniform(b));
  const pipe = await job.pipeline(...program(spotsIn(u) > 0));
  const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: dst } }, { binding: 3, resource: patchTexture(device, g).createView() }] });
  await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); p.end(); });
}

registerNode({
  id: 'warp', domain: 'picture', cache: null, cost: 'B', words: 2, precision: 'packed', stage: 'warp', steady: true,
  inputs: (ctx) => [canReuseAnalysis(ctx) ? { id: 'analysis', level: 1 } : sceneOf(ctx.photo.meta, ctx.level, ctx)],
  // at L0 the sensor rectangle the picture's rectangle draws on (warp.js `reach`: every colour's place through the lens,
  // the crop, straighten, keystone and quarter turns, with REACH_PAD round it for the cubic's four taps and the clip bits'
  // two, and a margin), never the whole 40 MP layer; above it the resident scene (or G1@L1 analysis buffer) whole
  need: (rect, ctx) => {
    if (canReuseAnalysis(ctx)) return /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ ({ analysis: 'all' });
    const s = sceneOf(ctx.photo.meta, ctx.level, ctx);
    if (ctx.level !== 0) return /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ ({ [s.id]: 'all' });
    const [x, y, w, h] = reach(geoOf(ctx.photo.meta, ctx.edit), rect.x, rect.y, rect.w, rect.h, REACH_PAD);
    return /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ ({ [s.id]: { x, y, w, h } });
  },
  keyFields: (edit) => ({ optics: [edit?.optics?.distortion || 0, edit?.optics?.vignetting || 0, edit?.optics?.profile !== false, edit?.optics?.ca !== false], geometry: edit?.geometry || null, retouch: edit?.retouch || [], patches: patchKey(edit?.retouch) }),
  run: (job) => {
    const o = job.out, r = job.rect, a = job.inputs.analysis;
    if (a) {
      return job.submit((enc) => {
        if (r.x === 0 && r.w === a.rect.w && o.stride === r.w && r.x === o.rect.x && r.y === o.rect.y) {
          enc.copyBufferToBuffer(/** @type {GPUBuffer} */ (a.store.buffer), a.offset + (r.y - a.rect.y) * a.rect.w * 8, /** @type {GPUBuffer} */ (o.store.buffer), o.offset, r.w * r.h * 8);
          return;
        }
        copyRect(enc, /** @type {GPUBuffer} */ (a.store.buffer), a.rect, o, r, a.offset);
      });
    }
    return warpInto(job, job.inputs[sceneOf(job.meta, job.level, job.ctx).id], /** @type {GPUBuffer} */ (o.store.buffer), o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)) * 2, o.stride, r, job.level);
  },
  services: {
    /** The picture's L0 size under an edit (the classic frame's, three times its editing-copy pixels). */
    size: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta) => { const [w, h] = fitted(meta, geoOf(meta, edit)), cell = meta.fullWidth / copyWidth(meta); return [Math.round(w * cell), Math.round(h * cell)]; },
    /** Picture pixels at L0 → mask units, and back (local.js: the masks' own 3 × 3). */
    toMask: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta, /** @type {number} */ x, /** @type {number} */ y) => { const g = geoOf(meta, edit); return through(toMask(g), x / g.ow, y / g.oh); },
    fromMask: (/** @type {any} */ edit, /** @type {Record<string, any>} */ meta, /** @type {number} */ x, /** @type {number} */ y) => { const g = geoOf(meta, edit), [u, v] = through(fromMask(g), x, y); return [u * g.ow, v * g.oh]; },
    healSource: (/** @type {any} */ photo, /** @type {any} */ edit, /** @type {any} */ spot, /** @type {boolean} */ wide) => findSource(spot, geoOf(photo.meta, edit), photo.meta.copy, wide, edit?.retouch || []),   // (the photo's other spots: no source twice)
  },
  warm: (_d, pipeline, draft) => { void pipeline(...program(!!draft)).catch(() => {}); },   // (the one with spots, slower to compile and seldom wanted, once the first are done)
});
