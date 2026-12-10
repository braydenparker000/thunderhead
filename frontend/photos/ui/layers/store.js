// @ts-check
// The open photo's layers and which one is chosen. Where WP5's document runs over the session (wave 1, deps.js `doc`)
// they are the document's, changed through app/doc/layers.js and open.js `set` (one op each; a drag one op by its
// gesture). Without it, they are read from the engine's flat mask list (model.js `decode`), changed as whole lists and
// written back as one step of the photo's history each (model.js `encode`, deps.js `engine.putMasks`). A drag passes a gesture key so it stays one step however long it lasts; every other
// change is its own step, so Undo takes back exactly one action. Which layer is chosen is the tabs' own state (the
// Background row, 'bg', is the photo's own adjustments).
import * as deps from './deps.js';
import * as M from './model.js';

/** @typedef {import('./model.js').Layer} Layer @typedef {import('./model.js').MaskItem} MaskItem */
let cache = { masks: /** @type {M.Mask[] | null} */ (null), layers: /** @type {Layer[]} */ ([]) };
let segOn = false;
void deps.seg().then((v) => { segOn = v; });
/** Whether AI subject/sky masks can be made here. */
export const segmentation = () => segOn;

/** The photo's layers, bottom first: the wave-1 document's (deps.js `doc`), else read from the engine's masks. */
export function layers() {
  const d = deps.doc();
  if (d) return /** @type {Layer[]} */ (d.open.current().edit.layers);
  const masks = deps.engine.masks();
  if (masks !== cache.masks) cache = { masks, layers: M.decode(masks) };
  return cache.layers;
}
/** The engine's index of a layer among enabled layers (matching local.js `fromEdit`), −1 when hidden or out of range. @param {string} id */
export const engineIndex = (id) => { const i = layers().filter((l) => l && l.on !== false).findIndex((l) => l.id === id); return i >= 0 && i < deps.caps().layers ? i : -1; };
/** Writes a changed list: one step of the history named `label` (`key` set: a drag, one step while it keeps moving).
 * @param {Layer[]} next @param {string} label @param {string} [key] @param {string} [val] */
export function commit(next, label, key = '', val = '') {
  layers();
  const masks = M.encode(next, deps.caps(), /** @type {any} */ (cache), segOn);
  deps.engine.putMasks(masks, key, label, val);
  cache = { masks: deps.engine.masks(), layers: M.decode(deps.engine.masks()) };
  tell();
}

// ---- the chosen layer ('bg': the Background, the photo's own adjustments) ----
let sel = 'bg', item = '';
const fns = /** @type {Set<() => void>} */ (new Set());
/** Tells the tabs something of theirs changed (the choice, a tool). */
export const tell = () => { for (const f of [...fns]) f(); };
/** Hears the tabs' own changes and the photo's (a frame drawn, an undo, another photo): `fn` runs at most once a frame. @param {() => void} fn */
export function listen(fn) {
  let pending = false, dead = false;
  const due = () => { if (pending || dead) return; pending = true; queueMicrotask(() => { pending = false; if (!dead) fn(); }); };
  fns.add(due);
  const off = deps.engine.onChange(due);
  return () => { dead = true; fns.delete(due); off(); };
}
/** The chosen layer, or null for the Background (or a layer that went: Undo took it back). */
export function chosen() { const l = layers().find((x) => x.id === sel) || null; if (!l && sel !== 'bg') sel = 'bg'; return l; }
export const chosenId = () => (chosen() ? sel : 'bg');
/** @param {string} id a layer's, or 'bg' */
export function choose(id) { if (sel === id) return; sel = id; item = ''; tell(); }
/** The chosen layer's chosen item (its first, until another is picked). */
export function chosenItem() { const l = chosen(); return l ? l.mask.items.find((m) => m.id === item) || l.mask.items[0] || null : null; }
/** @param {string} id */
export function chooseItem(id) { item = id; tell(); }

// ---- the changes the tabs make, each a step ----
/** The step's name for a layer: "Layer · Radial gradient …". @param {Layer | null | undefined} l @param {string} what */
export const named = (l, what) => `Layer · ${l?.name || ''} ${what}`.replace(/\s+/g, ' ').trim();
const find = (/** @type {string} */ id) => layers().find((x) => x.id === id) || null;
/** Reads a layer adjustment key, supporting dotted paths like 'grade.h'. @param {any} a @param {string} k */
export const getAdjust = (a, k) => { if (!a) return 0; const p = k.split('.'); return Number(p.length === 2 ? a[p[0]]?.[p[1]] : a[k]) || 0; };
/** Says why something could not be added (the document's limits, or the engine's). @param {string} why */
let refused = (/** @type {string} */ why) => { void why; };
/** Where a refusal is said (the tab's toast). @param {(why: string) => void} fn */
export const onRefusal = (fn) => { refused = fn; };
/** Adds a layer of `kind`, chosen (on top). Returns its id, or '' at a limit (said). @param {string} kind @param {Partial<MaskItem>} [o] */
export function addLayer(kind, o = {}) {
  const ls = layers(), c = deps.caps(), d = deps.doc();
  if (ls.length >= c.layers) { refused(`${c.layers} layers is the most for now`); return ''; }
  if (kind === 'brush' && ls.filter((l) => l.mask.items[0]?.kind === 'brush').length >= c.brushes) { refused(`${c.brushes} brush layers is the most for now`); return ''; }
  if (d) { const r = d.layers.add(kind, o); if (!r.id) { refused(r.why); return ''; } choose(r.id); return r.id; }
  const l = M.newLayer(ls, kind, o);
  commit(M.add(ls, l), named(l, 'added'));
  choose(l.id);
  return l.id;
}
/** A layer from the clipboard, as copied from this or another photo. @param {Layer} l */
export function addCopied(l) {
  const ls = layers(), d = deps.doc();
  if (ls.length >= deps.caps().layers) { refused(`${deps.caps().layers} layers is the most for now`); return ''; }
  if (d) d.open.apply({ k: 'layer.add', layer: l, at: ls.length }, { label: `${l.name} pasted` }); else commit(M.add(ls, l), named(l, 'pasted'));
  choose(l.id); return l.id;
}
/** @param {string} id */
export function removeLayer(id) { const l = find(id), d = deps.doc(); if (!l) return; if (d) d.layers.remove(id); else commit(M.remove(layers(), id), named(l, 'deleted')); if (sel === id) choose('bg'); }
/** @param {string} id */
export function duplicate(id) {
  const ls = layers(), l = find(id), d = deps.doc(); if (!l || ls.length >= deps.caps().layers) return;
  if (d) { const op = d.layers.duplicate(id); if (op?.layer) choose(op.layer.id); return; }
  const next = M.duplicate(ls, id); commit(next, named(l, 'duplicated')); choose(next[ls.indexOf(l) + 1].id);
}
/** Moves a layer to place `to` (0 the bottom). @param {string} id @param {number} to */
export function moveLayer(id, to) { const ls = layers(), l = find(id), d = deps.doc(); if (!l || ls.indexOf(l) === to) return; if (d) d.layers.move(id, to); else commit(M.move(ls, id, to), named(l, 'moved')); }
/** A layer's own setting through the document, or the whole list without it. @param {string} id @param {string} key @param {any} v @param {Partial<Layer>} patch @param {string} label @param {string} g @param {string} [text] */
function setLayer(id, key, v, patch, label, g, text = '') {
  const d = deps.doc();
  if (d) d.layers.setLayer(id, key, v, { gesture: g || deps.act() });
  else commit(M.patch(layers(), id, patch), label, g, text);
}
/** @param {string} id @param {string} name */
export function rename(id, name) { const l = find(id), n = name.trim().slice(0, 40); if (!l || !n || n === l.name) return; setLayer(id, 'name', n, { name: n }, `Layer renamed ${n}`, ''); }
/** @param {string} id */
export function toggle(id) { const l = find(id); if (!l) return; setLayer(id, 'on', !l.on, { on: !l.on }, named(l, l.on ? 'hidden' : 'shown'), ''); }
/** @param {string} id @param {number} v 0..100 @param {string} [g] a drag's gesture */
export function opacity(id, v, g = '') { const l = find(id), o = Math.round(Math.max(0, Math.min(100, v))); if (!l || o === l.opacity) return; setLayer(id, 'opacity', o, { opacity: o }, named(l, 'opacity'), g, `${o}%`); }
/** Whole-layer mask refine setting ('feather' 0..100, 'density' 0..100, 'invert' boolean). @param {string} id @param {'feather' | 'density' | 'invert'} key @param {number | boolean} v @param {string} [g] */
export function setMask(id, key, v, g = '') {
  const l = find(id); if (!l) return;
  const val = key === 'invert' ? !!v : Math.round(Math.max(0, Math.min(100, Number(v) || 0)));
  if (l.mask[key] === val) return;
  const label = key === 'invert' ? (val ? 'mask inverted' : 'mask not inverted') : `· Mask ${key}`;
  setLayer(id, `mask.${key}`, val, { mask: { ...l.mask, [key]: val } }, named(l, label), g, key === 'invert' ? '' : String(val));
}
/** A layer's adjustment (supports dotted keys like 'grade.h'). @param {string} id @param {string} key @param {number} v @param {string} [g] @param {string} [text] */
export function adjust(id, key, v, g = '', text = '') {
  const l = find(id), d = deps.doc(); if (!l || getAdjust(l.adjust, key) === v) return;
  if (d) d.layers.setLayer(id, `adjust.${key}`, v, { gesture: g || deps.act() });
  else commit(M.setAdjust(layers(), id, key, v), named(l, `· ${key[0].toUpperCase()}${key.slice(1)}`), g, text);
}
/** Its adjustments back to none. @param {string} id @param {string[]} [keys] only these */
export function resetAdjust(id, keys) {
  const l = find(id), d = deps.doc(); if (!l) return;
  const ks = (keys || Object.keys(l.adjust)).filter((k) => getAdjust(l.adjust, k) !== 0);
  if (!ks.length) return;
  if (d) { d.open.batch(ks.map((k) => [`layers.${id}.adjust.${k}`, 0]), named(l, 'reset')); return; }
  const a = /** @type {Record<string, any>} */ ({ ...l.adjust }); for (const k of ks) delete a[k];
  commit(M.patch(layers(), id, { adjust: a }), named(l, 'reset'));
}
/** An item's settings (where it lies, its feather, range, pick, invert, strokes…). @param {string} id @param {string} iid @param {Partial<MaskItem>} p @param {string} what @param {string} [g] @param {string} [text] */
export function setItem(id, iid, p, what, g = '', text = '') {
  const l = find(id), d = deps.doc(); if (!l) return;
  if (!d) { commit(M.patchItem(layers(), id, iid, p), named(l, what), g, text); return; }
  const m = l.mask.items.find((x) => x.id === iid) || {}, keys = Object.keys(p).filter((k) => JSON.stringify(/** @type {any} */ (m)[k]) !== JSON.stringify(/** @type {any} */ (p)[k]));
  if (keys.length === 1 || (g && keys.length)) for (const k of keys) d.layers.setItem(id, iid, k, /** @type {any} */ (p)[k], { gesture: g || deps.act() });
  else if (keys.length) d.open.batch(keys.map((k) => [`layers.${id}.mask.items.${iid}.${k}`, /** @type {any} */ (p)[k]]), named(l, what));
}
/** A brush stroke laid or grown: one step a stroke (its id is the gesture), drawn as it grows. @param {string} id @param {string} iid @param {any} s */
export function stroke(id, iid, s) {
  const l = find(id), d = deps.doc(); if (!l) return;
  if (!d) { commit(M.stroke(layers(), id, iid, s), named(l, s.erase ? 'erased' : 'painted'), `stroke:${s.id}`); return; }
  const m = l.mask.items.find((x) => x.id === iid), list = m?.strokes || [], last = list[list.length - 1];
  d.layers.setItem(id, iid, 'strokes', last && last.id === s.id ? [...list.slice(0, -1), s] : [...list, s], { gesture: `stroke:${s.id}` });
}
/** Another item added to the chosen layer's mask (offered only where the engine combines items). Returns its id or ''. @param {string} id @param {MaskItem} m */
export function addItem(id, m) {
  const l = find(id), d = deps.doc(); if (!l) return '';
  if (d) { const { id: _i, kind, ...o } = m; const r = d.layers.addItem(id, kind, o); if (r.id) { chooseItem(r.id); return r.id; } refused(r.why); return ''; }
  const next = M.addItem(layers(), id, m); commit(next, named(l, `+ ${M.NAMES[m.kind]}`)); const n = next.find((x) => x.id === id); const nid = n?.mask.items[n.mask.items.length - 1]?.id || ''; if (nid) chooseItem(nid); return nid;
}
/** @param {string} id @param {string} iid */
export function removeItem(id, iid) { const l = find(id), d = deps.doc(); if (!l || l.mask.items.length < 2) return; if (d) d.layers.removeItem(id, iid); else commit(M.removeItem(layers(), id, iid), named(l, 'mask item removed')); chooseItem(''); }
/** The layer drawn without its adjustments while a finger holds its before/after; false: as it is. @param {string} id @param {boolean} on */
export function beforeAfter(id, on) {
  if (!on) { deps.engine.previewLayers(null); return; }
  deps.engine.previewLayers(M.patch(layers(), id, { on: false }));
}
/** Undo and redo: the document's while it has steps, else the photo's own history. */
export function undo() { const d = deps.doc(); if (d?.open.canUndo()) d.open.undo(); else deps.engine.undo(); }
export function redo() { const d = deps.doc(); if (d?.open.canRedo()) d.open.redo(); else deps.engine.redo(); }
export const canUndo = () => !!deps.doc()?.open.canUndo() || deps.engine.canUndo();
export const canRedo = () => !!deps.doc()?.open.canRedo() || deps.engine.canRedo();
