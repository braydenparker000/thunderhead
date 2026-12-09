// @ts-check
// M1, the mask rasters (docs/design/EDITOR-ARCHITECTURE.md §1.2): the brush items' strokes laid and the AI items' frozen
// rasters, one texture layer each (brush.js: up to 8 slots, 2048 on the long side, in mask units), kept resident for the
// develop node to read wherever it is cut. Keyed by what is painted, so a tone edit never lays them again. The texture's
// bytes (§1.6 M1: 11 MB for 4 layers, 22 MB for 8) are on the budget's ledger under 'resident' while it is kept.
import { registerNode } from '../node.js';
import { hashOf } from '../keys.js';
import { brushes, LAYERS, LONG } from '../../brush.js';
import { fromEdit, paints } from '../../local.js';
import { guideOf } from '../../brush-auto.js';
import { fromUpright, geometry } from '../../warp.js';
import { attach, isLoaded } from '../../seg/rasters.js';
import { sideOf } from './sensor-photo.js';

/** What the layers paint, as its key: each painted item's strokes (an Auto stroke's flag), or its raster's blob; with an
 * Auto stroke, the lens corrections its guide is drawn through. @param {any} edit */
const painted = (edit) => {
  const items = paints(fromEdit(edit?.layers)), auto = items.some((it) => it.strokes?.some((/** @type {any} */ s) => s.auto));
  return [...items.map((it) => (it.raster ? { blob: it.raster.blob, w: it.raster.w, h: it.raster.h, loaded: !!(it.raster.data || isLoaded(it.raster.blob)) } : (it.strokes || []).map((/** @type {any} */ s) => [s.id, s.r, s.feather, s.flow, !!s.erase, s.opacity ?? 1, s.pts.length, hashOf(s.pts), ...(s.auto ? [1] : [])]))),
    ...(auto ? [{ guide: opticsOf(edit) }] : [])];
};
/** The lens corrections an edit asks (warp.js `geometry`'s options, no crop). @param {any} edit */
const opticsOf = (edit) => { const o = edit?.optics || {}, h = (/** @type {number} */ x) => (x || 0) / 100; return { distortion: h(o.distortion), vignetting: h(o.vignetting), profile: o.profile !== false, ca: o.ca !== false }; };
/** The photo's guide for Auto strokes (brush-auto.js), from the decoder's copy, made once a photo and lens corrections. */
const guides = /** @type {Map<string, import('../../brush-auto.js').Guide | null>} */ (new Map());
/** @param {string} id @param {Record<string, any>} meta @param {any} edit */
function guideFor(id, meta, edit) {
  const o = opticsOf(edit), key = `${id}|${JSON.stringify(o)}`;
  if (guides.has(key)) return guides.get(key) || null;
  const side = sideOf(id), proxy = meta.copy?.proxy || side.bin || side.source.kept?.l1 || null, cw = meta.copy?.width ?? meta.copyWidth, ch = meta.copy?.height ?? meta.copyHeight;
  let G = null;
  if (proxy && cw > 0 && ch > 0 && meta.fullWidth > 0) {
    const g = geometry(meta, o), cell = g.W / cw, uw = g.rot % 2 ? g.H : g.W, uh = g.rot % 2 ? g.W : g.H;
    G = guideOf({ proxy, width: cw, height: ch }, (ux, uy) => fromUpright(g, ux, uy).map((v) => v / cell), uw, uh, meta.wb);
  }
  while (guides.size >= 2) guides.delete(/** @type {string} */ (guides.keys().next().value));   // (this photo's, and one other)
  guides.set(key, G);
  return G;
}
/** The bytes of the layers' texture for the upright picture `uw` × `uh` and `n` painted items (brush.js `brushes`: r8, as
 * many layers as are used, 4 then 8). @param {number} uw @param {number} uh @param {number} n */
export function maskBytes(uw, uh, n) {
  const W = uw >= uh ? LONG : Math.max(1, Math.round((LONG * uw) / uh)), H = uw >= uh ? Math.max(1, Math.round((LONG * uh) / uw)) : LONG, k = Math.min(n, LAYERS);
  return k ? W * H * (k > 4 ? 8 : 4) : 1;
}
registerNode({
  id: 'masks', domain: 'whole', cache: 'resident', cost: 'B', words: 1, precision: 'u32', stage: 'masks', extent: () => [1, 1],
  keyFields: (edit) => ({ painted: hashOf(painted(edit)) }),
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), m = job.meta, odd = /Rotate(90|270)/.test(m.orientation || '');
    const uw = odd ? m.fullHeight : m.fullWidth, uh = odd ? m.fullWidth : m.fullHeight, b = brushes(device, uw, uh), items = paints(fromEdit(attach(job.edit?.layers, job.ctx.photo?.id || '')));
    const auto = items.some((it) => it.strokes?.some((/** @type {any} */ s) => s.auto));
    try {
      b.sync(items, auto ? guideFor(job.ctx.photo.id, m, job.edit) : null);
      await job.submit(() => {});
      job.keep(b, () => b.destroy(), maskBytes(uw, uh, items.length));
    } catch (err) { b.destroy(); throw err; }
  },
});
