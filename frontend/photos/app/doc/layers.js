// @ts-check
// Capture One-style layers (docs/design/EDITOR-ARCHITECTURE.md §2.2): each a mask made of items (brush, linear, radial,
// luminance, colour, all, and the AI subject/sky as a frozen raster with the model that made it), combined in order by
// add / subtract / intersect, each item inverted or not and at its own amount; the combined mask feathered, inverted
// and held to a density; the layer's own adjustments laid through it at its opacity. Here: the ops that change them
// (pure: `…Op` builders for open.js `apply`, tested alone) and the same as one-call changes of the open document; and
// `combine`, the reference maths of how items make one mask, which the develop kernel (WP3) must equal.
import * as doc from './open.js';
import { LIMITS, emptyLayer } from './schema.js';
import { getAt } from './paths.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').Layer} Layer @typedef {import('./types.js').MaskItem} MaskItem
 * @typedef {import('./types.js').OpBody} OpBody @typedef {import('./types.js').Stroke} Stroke */

/** What the owner reads for each kind of mask item. */
export const NAMES = /** @type {Record<MaskItem['kind'], string>} */ ({ all: 'Everything', brush: 'Brush', linear: 'Linear gradient', radial: 'Radial gradient', luma: 'Brightness', color: 'Color', subject: 'Subject', sky: 'Sky' });
/** The next free id with a prefix ('L4', 'I2'). @param {{ id: string }[]} list @param {string} prefix */
export const nextId = (list, prefix) => `${prefix}${list.reduce((m, x) => Math.max(m, x.id.startsWith(prefix) ? Number(x.id.slice(prefix.length)) || 0 : 0), 0) + 1}`;

/** Why an item of `kind` cannot be added to the edit (to layer `layerId`), or '' when it can (§2.2 limits). @param {Edit} e
 * @param {string | null} layerId @param {MaskItem['kind']} [kind] */
export function refusal(e, layerId, kind) {
  const all = e.layers.flatMap((l) => l.mask.items), l = layerId ? e.layers.find((x) => x.id === layerId) : null;
  if (!layerId && e.layers.length >= LIMITS.layers) return `${LIMITS.layers} layers at most`;
  if (layerId && !l) return 'no such layer';
  if (l && l.mask.items.length >= LIMITS.items) return `${LIMITS.items} mask items a layer at most`;
  if (kind && all.length >= LIMITS.allItems) return `${LIMITS.allItems} mask items at most`;
  if (kind === 'brush' && all.filter((m) => m.kind === 'brush').length >= LIMITS.brushes) return `${LIMITS.brushes} brush items at most`;
  if ((kind === 'subject' || kind === 'sky') && all.filter((m) => m.raster).length >= LIMITS.rasters) return `${LIMITS.rasters} AI masks at most`;
  return '';
}
/** A new mask item. Gradients take their place `a` in mask units (the viewer gives it: §0.2); range masks their `pick`;
 * an AI item its frozen raster: the blob id in OPFS masks/<photo>/<blob>.png, the model and version that made it
 * ('birefnet-lite@1.0'), its size. A model update never changes a saved mask: the raster is what was made then.
 * @param {MaskItem['kind']} kind @param {Partial<MaskItem>} [o] @param {string} [id] @returns {MaskItem} */
export function newItem(kind, o = {}, id = 'I1') {
  if ((kind === 'subject' || kind === 'sky') && !(o.raster && o.raster.blob && o.raster.model)) throw new TypeError('an AI mask item needs its raster and model');
  return { id, kind, op: 'add', invert: false, amount: 100, ...(kind === 'brush' ? { strokes: [] } : {}), ...(kind === 'linear' || kind === 'radial' || kind === 'luma' || kind === 'color' ? { feather: 50 } : {}), ...(kind === 'luma' || kind === 'color' ? { range: 30 } : {}), ...o };
}
/** A new layer with one item of `kind` (none: an empty mask, the owner adds items), named after it as masks.js names
 * masks ("Radial gradient 2"). @param {Edit} e @param {MaskItem['kind'] | null} kind @param {Partial<MaskItem>} [o] @returns {Layer} */
export function newLayer(e, kind, o = {}) {
  const id = nextId(e.layers, 'L'), base = kind ? NAMES[kind] : 'Layer', n = e.layers.filter((l) => l.name === base || l.name.startsWith(`${base} `)).length + 1;
  const l = emptyLayer(id, n > 1 ? `${base} ${n}` : base);
  return kind ? { ...l, mask: { ...l.mask, items: [newItem(kind, o)] } } : l;
}

const layerOf = (/** @type {Edit} */ e, /** @type {string} */ id) => { const at = e.layers.findIndex((l) => l.id === id); if (at < 0) throw new RangeError(`no layer ${id}`); return { l: e.layers[at], at }; };
/** @param {Edit} e @param {Layer} layer @param {number} [at] @returns {OpBody} */
export const addLayerOp = (e, layer, at = e.layers.length) => ({ k: 'layer.add', layer, at });
/** @param {Edit} e @param {string} id @returns {OpBody} */
export const removeLayerOp = (e, id) => { const { l, at } = layerOf(e, id); return { k: 'layer.remove', id, was: l, at }; };
/** @param {Edit} e @param {string} id @param {number} to @returns {OpBody} */
export const moveLayerOp = (e, id, to) => ({ k: 'layer.move', id, from: layerOf(e, id).at, to: Math.max(0, Math.min(e.layers.length - 1, to)) });
/** A copy of a layer, just above it ("Brush copy"). @param {Edit} e @param {string} id @returns {OpBody} */
export const duplicateOp = (e, id) => { const { l, at } = layerOf(e, id); return { k: 'layer.add', layer: { ...structuredClone(l), id: nextId(e.layers, 'L'), name: `${l.name} copy` }, at: at + 1 }; };
/** @param {Edit} e @param {string} layer @param {MaskItem} item @param {number} [at] @returns {OpBody} */
export const addItemOp = (e, layer, item, at) => { const { l } = layerOf(e, layer); return { k: 'item.add', layer, item: { ...item, id: nextId(l.mask.items, 'I') }, ...(at === undefined ? {} : { at }) }; };
/** @param {Edit} e @param {string} layer @param {string} id @returns {OpBody} */
export const removeItemOp = (e, layer, id) => { const items = layerOf(e, layer).l.mask.items, at = items.findIndex((m) => m.id === id); if (at < 0) throw new RangeError(`no item ${id}`); return { k: 'item.remove', layer, id, was: items[at], at }; };
/** A brush stroke laid on a brush item (engine/brush.js Stroke, unchanged; `erase` strokes rub out). @param {string} layer @param {string} item @param {Stroke} stroke @returns {OpBody} */
export const strokeOp = (layer, item, stroke) => ({ k: 'stroke', layer, item, stroke });

/** How the items of a layer make its mask at one place, given each item's own weight there (0..1, before its invert
 * and amount): items in order, the first laid on nothing; `add` takes the larger, `subtract` takes away, `intersect`
 * keeps only what both have; then the layer's invert and density. The layer's feather blurs the combined mask
 * (a neighbourhood: the kernel's); its opacity is how strongly its adjustments are laid through it, not part of the mask.
 * @param {{ op: MaskItem['op'], invert: boolean, amount: number }[]} items @param {number[]} weights @param {{ invert: boolean, density: number }} mask */
export function combine(items, weights, mask) {
  let w = 0;
  items.forEach((m, i) => {
    let x = Math.max(0, Math.min(1, weights[i] ?? 0));
    if (m.invert) x = 1 - x;
    x *= m.amount / 100;
    w = m.op === 'subtract' ? w * (1 - x) : m.op === 'intersect' ? (i === 0 ? x : w * x) : Math.max(w, x);
  });
  if (mask.invert) w = 1 - w;
  return w * (mask.density / 100);
}

// The same as changes of the open document, one op each (History rows: "Radial gradient added", "Brush 2 deleted").
const edit = () => { const c = doc.current(); if (!c) throw new Error('no photo is open'); return c.edit; };
const name = (/** @type {string} */ id) => edit().layers.find((l) => l.id === id)?.name || id;
/** Adds a layer (with one item of `kind`, or none) on top; its id, or '' with the reason when there is no room. @param {MaskItem['kind'] | null} kind @param {Partial<MaskItem>} [o] */
export function add(kind, o = {}) {
  const e = edit(), why = refusal(e, null, kind || undefined);
  if (why) return { id: '', why };
  const l = newLayer(e, kind, o);
  doc.apply(addLayerOp(e, l), { label: `${l.name} added` });
  return { id: l.id, why: '' };
}
/** @param {string} id */
export const remove = (id) => doc.apply(removeLayerOp(edit(), id), { label: `${name(id)} deleted` });
/** @param {string} id @param {number} to its place, bottom first */
export const move = (id, to) => doc.apply(moveLayerOp(edit(), id, to), { label: `${name(id)} moved` });
/** Why duplicating layer `id` would exceed §2.2 limits, or '' when allowed. @param {Edit} e @param {string} id */
export function duplicateRefusal(e, id) {
  const l = e.layers.find((x) => x.id === id);
  if (!l) return 'no such layer';
  if (e.layers.length >= LIMITS.layers) return `${LIMITS.layers} layers at most`;
  const all = e.layers.flatMap((x) => x.mask.items), mine = l.mask.items;
  if (all.length + mine.length > LIMITS.allItems) return `${LIMITS.allItems} mask items at most`;
  if (all.filter((m) => m.kind === 'brush').length + mine.filter((m) => m.kind === 'brush').length > LIMITS.brushes) return `${LIMITS.brushes} brush items at most`;
  if (all.filter((m) => m.raster).length + mine.filter((m) => m.raster).length > LIMITS.rasters) return `${LIMITS.rasters} AI masks at most`;
  return '';
}
/** @param {string} id */
export const duplicate = (id) => (duplicateRefusal(edit(), id) ? null : doc.apply(duplicateOp(edit(), id), { label: `${name(id)} duplicated` }));
/** A layer's own setting ('name', 'on', 'opacity', 'mask.invert', 'mask.feather', 'mask.density') or adjustment
 * ('adjust.exposure', 'adjust.grade.h'). @param {string} id @param {string} key @param {any} v @param {{ gesture?: string }} [o] */
export const setLayer = (id, key, v, o = {}) => doc.set(`layers.${id}.${key}`, v, o);
/** Adds an item to a layer's mask ('add' unless `o.op` says). Its id, or '' with the reason. @param {string} id @param {MaskItem['kind']} kind @param {Partial<MaskItem>} [o] */
export function addItem(id, kind, o = {}) {
  const e = edit(), why = refusal(e, id, kind);
  if (why) return { id: '', why };
  const op = addItemOp(e, id, newItem(kind, o));
  doc.apply(op, { label: `${name(id)} · ${NAMES[kind]} ${o.op === 'subtract' ? 'subtracted' : o.op === 'intersect' ? 'intersected' : 'added'}` });
  return { id: /** @type {any} */ (op).item.id, why: '' };
}
/** @param {string} id @param {string} item */
export const removeItem = (id, item) => doc.apply(removeItemOp(edit(), id, item), { label: `${name(id)} · item deleted` });
/** An item's setting ('op', 'invert', 'amount', 'feather', 'range', 'a', 'pick'). @param {string} id @param {string} item @param {string} key @param {any} v @param {{ gesture?: string }} [o] */
export const setItem = (id, item, key, v, o = {}) => doc.set(`layers.${id}.mask.items.${item}.${key}`, v, o);
/** A stroke painted (or rubbed out) on a brush item: one op a stroke, however long. @param {string} id @param {string} item @param {Stroke} stroke */
export function paint(id, item, stroke) {
  const m = getAt(edit(), `layers.${id}.mask.items.${item}`);
  if (!m || m.kind !== 'brush') throw new RangeError('not a brush item');
  return doc.apply(strokeOp(id, item, stroke), { label: `${name(id)} ${stroke.erase ? 'rubbed out' : 'painted'}` });
}
