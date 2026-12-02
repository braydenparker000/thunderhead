// @ts-check
// M1, the mask rasters (docs/design/EDITOR-ARCHITECTURE.md §1.2): the brush items' strokes laid and the AI items' frozen
// rasters, one texture layer each (brush.js: up to 8 slots, 2048 on the long side, in mask units), kept resident for the
// develop node to read wherever it is cut. Keyed by what is painted, so a tone edit never lays them again.
import { registerNode } from '../node.js';
import { hashOf } from '../keys.js';
import { brushes } from '../../brush.js';
import { fromEdit, paints } from '../../local.js';

/** What the layers paint, as its key: each painted item's strokes, or its raster's blob. @param {any} edit */
const painted = (edit) => paints(fromEdit(edit?.layers)).map((it) => (it.raster ? { blob: it.raster.blob, w: it.raster.w, h: it.raster.h } : (it.strokes || []).map((/** @type {any} */ s) => [s.id, s.r, s.feather, s.flow, !!s.erase, s.opacity ?? 1, s.pts.length, hashOf(s.pts)])));
registerNode({
  id: 'masks', domain: 'whole', cache: 'resident', cost: 'B', words: 1, precision: 'u32', stage: 'masks', extent: () => [1, 1],
  keyFields: (edit) => ({ painted: hashOf(painted(edit)) }),
  run: async (job) => {
    const device = /** @type {GPUDevice} */ (job.device), m = job.meta, odd = /Rotate(90|270)/.test(m.orientation || '');
    const b = brushes(device, odd ? m.fullHeight : m.fullWidth, odd ? m.fullWidth : m.fullHeight);
    b.sync(paints(fromEdit(job.edit?.layers)));
    await job.submit(() => {});
    job.keep(b, () => b.destroy());
  },
});
