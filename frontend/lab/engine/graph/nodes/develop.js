// @ts-check
// D1, the develop node (docs/design/EDITOR-ARCHITECTURE.md §1.2): the classic frame pass's own `main` (graph/wgsl/frame.js
// DEVELOP, made from wgsl.js by exact replacements), its settings made by graph/params.js `developParams` from the edit,
// so a develop feature exists in both pipelines or in neither (§9.1). Pointwise apart from the highlight rebuild's
// neighbours (2 pixels) and, at L0, the area tools' 3 × 3 brightness of rebuilt pixels (1 more): halo 3. Reads the warp's packed picture,
// the analysis maps (A1, at L1) and the painted/frozen masks (M1), the colour table baked from the same settings (tiers
// draft/preview: 33/65 points) or the exact maths (full/best: §0.3 5). Writes f32 rgba (a draft: f16, `halfOf`),
// undithered: the output node encodes. Every place-dependent step reads the pixel's global place, so a tile equals the whole (seamCheck).
//
// What a photo must say for these nodes (its source node's meta): the decoder's geometry fields (`fullWidth`, `fullHeight`,
// `orientation`, `lens`; `copy` = the editing copy on the CPU { proxy, width, height } when there is one), `colour(edit)` → the profile's state and tables for an edit
// (gpu.js `colour()` gives the classic engine's), and optionally `shotEv` (session.js) and `scene(level)` → the scene node's { id, level } (WP2's; default detail.l0 / proxy).
import { registerNode } from '../node.js';
import { SCALE } from '../grid.js';
import { hashOf } from '../keys.js';
import { DRAFT_LUT, developParams, settledKey } from '../params.js';
import { geometry } from '../../warp.js';
import { patchKey, patchRows } from '../../patch.js';
import { spotRows } from '../../heal.js';
import { WGSL, N } from '../../wgsl.js';
import { DEVELOP, DEVELOP16 } from '../wgsl/frame.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx */
export const HALO = 3;   // the highlight rebuild's 2, and at L0 one more: the area tools' 3 × 3 brightness reads pixels whose rebuild reads 2 further

/** The editing copy's width (L1 scene): the CPU copy's, else a third of the sensor's (the X-Trans proxy's). @param {Record<string, any>} meta */
export const copyWidth = (meta) => meta.copy?.width ?? Math.round(meta.fullWidth / 3);
const geos = /** @type {Map<string, any>} */ (new Map());
const copyIds = /** @type {WeakMap<object, number>} */ (new WeakMap());
let nextCopyId = 0;
const copyIdOf = (/** @type {any} */ c) => { if (!c || typeof c !== 'object') return 0; let id = copyIds.get(c); if (!id) copyIds.set(c, (id = ++nextCopyId)); return id; };
/** The edit's geometry for the photo (warp.js), kept for the last few. @param {Record<string, any>} meta @param {any} edit */
export function geoOf(meta, edit) {
  const o = { distortion: (edit?.optics?.distortion || 0) / 100, vignetting: (edit?.optics?.vignetting || 0) / 100, profile: edit?.optics?.profile !== false, ca: edit?.optics?.ca !== false, crop: edit?.geometry || null };
  const key = JSON.stringify([meta.fullWidth, meta.fullHeight, meta.orientation, meta.lens || null, copyWidth(meta), copyIdOf(meta.copy), o, edit?.retouch || [], patchKey(edit?.retouch)]);
  let g = geos.get(key);
  if (!g) {
    g = geometry({ ...meta, width: copyWidth(meta) }, o);
    g.spots = meta.copy && edit?.retouch?.length ? spotRows(edit.retouch, g, meta.copy) : null;
    g.patches = edit?.retouch?.length ? patchRows(edit.retouch) : null;   // Remove's fills (patch.js), laid in by the warp
    geos.set(key, g); if (geos.size > 8) geos.delete(/** @type {string} */ (geos.keys().next().value));
  }
  return g;
}
/** The picture's size at L1 in editing-copy pixels, as the classic frame has it (gpu.js `lay`). @param {Record<string, any>} meta @param {any} g */
export const fitted = (meta, g) => { const cell = meta.fullWidth / copyWidth(meta); return [Math.round(g.ow / cell), Math.round(g.oh / cell)]; };
/** An HDR rendition's headroom, stops over white (`output.hdr`: true, the export's Ultra HDR gain map, photos/app/hdr.js;
 * a number: that many stops, for a look at the scene's highlights). */
export const HDR_STOPS = 2;
/** The develop settings for an edit at a ctx: the classic block (params.js), and what the colour state gave. @param {Ctx} ctx @param {Record<string, any>} [over] */
export function blockOf(ctx, over = {}) {
  const meta = ctx.photo.meta, edit = ctx.edit, c = meta.colour(edit), g = geoOf(meta, edit), [ow, oh] = fitted(meta, g), aids = /** @type {any} */ (ctx.aids || {});
  const req = { exact: ctx.tier === 'full' || ctx.tier === 'best', draft: ctx.tier === 'draft', wide: ctx.output?.space === 'display-p3', dither: false,
    showMaskNo: aids.mask?.layer ?? -1, maskView: aids.mask?.view, rangeShown: aids.range,
    ...(ctx.output?.hdr ? { hdrNoShoulder: true, hdr: typeof ctx.output.hdr === 'number' ? ctx.output.hdr : HDR_STOPS } : {}), ...over };
  const r = developParams(edit, { state: c.state, geo: g, ow, oh, picture: c.picture, air: c.air, stops: c.stops, shotEv: meta.shotEv ?? 0 }, req);
  return { ...r, colour: c, geo: g, ow, oh };
}

/** Drafts in half floats (§1.9; graph/wgsl/frame.js DEVELOP16): `on` false makes them f32 as every other tier (a test's
 * comparison; the switch, should a GPU get half floats wrong). */
export const HALF = { on: true };
/** Whether a request's develop and finish words are half floats (2 a pixel) rather than f32 (4): drafts only (they are
 * never cached, exported or compared, so view = export is untouched). @param {Ctx} ctx */
export const halfOf = (ctx) => HALF.on && ctx.tier === 'draft';

/** Per device: the profile's tables as a buffer, and colour tables baked by key (with inflight dedup). */
const perDevice = /** @type {WeakMap<GPUDevice, { tabs: WeakMap<Float32Array, GPUBuffer>, luts: Map<string, GPUTexture>, baking: Map<string, Promise<GPUTexture>>, dummy: GPUTexture }>} */ (new WeakMap());
function stash(/** @type {GPUDevice} */ device) {
  let s = perDevice.get(device);
  if (!s) { s = { tabs: new WeakMap(), luts: new Map(), baking: new Map(), dummy: device.createTexture({ size: [2, 2, 2], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }) }; perDevice.set(device, s); }
  return s;
}
/** The tables buffer for a colour state. @param {GPUDevice} device @param {Float32Array} t */
export function tablesOf(device, t) {
  const s = stash(device); let b = s.tabs.get(t);
  if (!b) { b = device.createBuffer({ size: Math.max(16, t.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, t); s.tabs.set(t, b); }
  return b;
}
const LUT_CAP = 16;
/** The colour table a block reads (baked once per key, last 16 kept in LRU order), or a placeholder for the exact path. @param {Job} job @param {ReturnType<typeof blockOf>} b @param {GPUBuffer} uni @param {GPUBuffer} tab */
async function lutOf(job, b, uni, tab) {
  const device = /** @type {GPUDevice} */ (job.device), s = stash(device);
  if (b.flags & 64) return s.dummy;
  const key = `${b.lutKey}|${b.colour.tabV ?? ''}`;
  const hit = s.luts.get(key);
  if (hit) { s.luts.delete(key); s.luts.set(key, hit); return hit; }
  const inflight = s.baking.get(key);
  if (inflight) {
    try { return await inflight; } catch { /* retry below on our own job */ }
  }
  const n = b.draftLut ? 33 : N;
  const make = (async () => {
    const t = device.createTexture({ size: [n, n, n], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    try {
      const pipe = await job.pipeline('develop.bake', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: WGSL }), entryPoint: 'bake' } }));
      const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 1, resource: { buffer: uni } }, { binding: 3, resource: { buffer: tab } }, { binding: 4, resource: t.createView() }] });
      await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(n / 4), Math.ceil(n / 4), Math.ceil(n / 4)); p.end(); });
      s.luts.set(key, t);
      while (s.luts.size > LUT_CAP) {
        const first = s.luts.entries().next().value;
        if (!first) break;
        s.luts.delete(first[0]);
        const ev = first[1];
        void device.queue.onSubmittedWorkDone().finally(() => ev.destroy());
      }
      return t;
    } catch (err) { t.destroy(); throw err; }
  })();
  s.baking.set(key, make);
  try { return await make; } finally { if (s.baking.get(key) === make) s.baking.delete(key); }
}
/** The job's place: gathered origin, core within it, offsets in words, output stride. @param {Job} job @param {import('../node.js').Input} src @param {number} words */
export function jobUniform(job, src, words) {
  const r = job.rect, o = job.out, b = new ArrayBuffer(48), i = new Int32Array(b), u = new Uint32Array(b);
  i.set([src.rect.x, src.rect.y, r.x - src.rect.x, r.y - src.rect.y, r.x - src.rect.x + r.w, r.y - src.rect.y + r.h]);
  u.set([src.offset / 4, o.offset / 4 + ((r.y - o.rect.y) * o.stride + (r.x - o.rect.x)) * words, o.stride], 6);
  return b;
}

registerNode({
  id: 'develop', domain: 'picture', cache: null, cost: 'A', words: (ctx) => (halfOf(ctx) ? 2 : 4), precision: (ctx) => (halfOf(ctx) ? 'f16' : 'f32'), halo: HALO, stage: 'develop', variants: { '*': true },
  inputs: () => ['warp', { id: 'analysis', level: 1 }, { id: 'masks', level: 0 }],
  need: (rect) => ({ warp: { x: rect.x - HALO, y: rect.y - HALO, w: rect.w + 2 * HALO, h: rect.h + 2 * HALO }, analysis: 'all', masks: 'all' }),
  keyFields: (edit, ctx) => { const b = blockOf({ ...ctx, edit }); return { block: hashOf(Array.from(new Uint32Array(b.buffer))), tab: b.colour.tabV ?? 0 }; },
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), src = job.inputs.warp, ctx = { ...job.ctx, edit: job.edit };
    let b = blockOf(ctx); const f = new Float32Array(b.buffer), n = new Uint32Array(b.buffer);
    // a draft whose colour is the settled frame's reads the settled frame's 65-point table where it is baked (no bake, no shift as it settles)
    if (b.draftLut) { const k = settledKey(b.buffer); if (stash(device).luts.has(`${k}|${b.colour.tabV ?? ''}`)) { n[55] &= ~DRAFT_LUT; b = { ...b, flags: n[55], draftLut: false, lutKey: k }; } }
    // the gathered rectangle is the pass's frame; the tone mask's cells are L1 picture pixels (f[51]); the place is global (job.org)
    n[52] = src.rect.w; n[53] = src.rect.h; n[55] |= 1024 | (job.level === 0 ? 524288 : 0); f[51] = SCALE[job.level] / 3; f[74] = 0; f[75] = 0;
    const half = halfOf(job.ctx), uni = /** @type {GPUBuffer} */ (job.uniform(b.buffer)), ju = /** @type {GPUBuffer} */ (job.uniform(jobUniform(job, src, half ? 2 : 4)));
    const tab = tablesOf(device, b.colour.tables), lut = await lutOf(job, b, uni, tab);
    const a = /** @type {any} */ (job.inputs.analysis.value), m = /** @type {any} */ (job.inputs.masks.value);
    const pipe = await job.pipeline(half ? 'develop.main16' : 'develop.main', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: half ? DEVELOP16 : DEVELOP }), entryPoint: 'main' } }));
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (src.store.buffer) } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (job.out.store.buffer) } },
      { binding: 3, resource: { buffer: tab } }, { binding: 5, resource: lut.createView() }, { binding: 6, resource: a.tone.view }, { binding: 7, resource: a.fine.view }, { binding: 8, resource: a.haze.view },
      { binding: 9, resource: m.view() }, { binding: 10, resource: { buffer: ju } }] });
    await job.submit((enc) => { const p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(src.rect.w / 8), Math.ceil(src.rect.h / 8)); p.end(); });
  },
  warm: (_d, pipeline, draft) => {
    if (draft) { if (HALF.on) void pipeline('develop.main16', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: DEVELOP16 }), entryPoint: 'main' } })).catch(() => {}); return; }
    void pipeline('develop.bake', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: WGSL }), entryPoint: 'bake' } })).catch(() => {});
    void pipeline('develop.main', (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: DEVELOP }), entryPoint: 'main' } })).catch(() => {});
  },
});
