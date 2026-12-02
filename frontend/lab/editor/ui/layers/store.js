// @ts-check
// The open photo's layers and which one is chosen: read from the engine's flat mask list (model.js `decode`), changed
// as whole lists (model.js's functions), written back as one step of the photo's history each (model.js `encode`,
// deps.js `engine.putMasks`). A drag passes a gesture key so it stays one step however long it lasts; every other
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

/** The photo's layers, bottom first (the same list until the photo's masks change). */
export function layers() {
  const masks = deps.engine.masks();
  if (masks !== cache.masks) cache = { masks, layers: M.decode(masks) };
  return cache.layers;
}
/** The engine's index of a layer (its mask's place: the red overlay names it so), −1 when it has none. @param {string} id */
export const engineIndex = (id) => { const i = layers().findIndex((l) => l.id === id); return i < deps.caps().layers ? i : -1; };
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
  let raf = 0;
  const due = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; fn(); }); };
  fns.add(due);
  const off = deps.engine.onChange(due);
  return () => { fns.delete(due); off(); cancelAnimationFrame(raf); };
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
/** Adds a layer of `kind` above the chosen one (on top with the Background chosen), chosen. Returns it, or null at the
 * engine's limit. @param {string} kind @param {Partial<MaskItem>} [o] */
export function addLayer(kind, o = {}) {
  const ls = layers(), c = deps.caps();
  if (ls.length >= c.layers || (kind === 'brush' && ls.filter((l) => l.mask.items[0]?.kind === 'brush').length >= c.brushes)) return null;
  const l = M.newLayer(ls, kind, o), at = chosen() ? ls.indexOf(/** @type {Layer} */ (chosen())) + 1 : ls.length;
  commit(M.add(ls, l, at), named(l, 'added'));
  choose(l.id);
  return l;
}
/** A layer from the clipboard, as copied from this or another photo. @param {Layer} l */
export function addCopied(l) { const ls = layers(); if (ls.length >= deps.caps().layers) return null; commit(M.add(ls, l), named(l, 'pasted')); choose(l.id); return l; }
/** @param {string} id */
export function removeLayer(id) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; commit(M.remove(ls, id), named(l, 'deleted')); if (sel === id) choose('bg'); }
/** @param {string} id */
export function duplicate(id) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l || ls.length >= deps.caps().layers) return; const next = M.duplicate(ls, id); commit(next, named(l, 'duplicated')); choose(next[ls.indexOf(l) + 1].id); }
/** Moves a layer to place `to` (0 the bottom). @param {string} id @param {number} to */
export function moveLayer(id, to) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l || ls.indexOf(l) === to) return; commit(M.move(ls, id, to), named(l, 'moved')); }
/** @param {string} id @param {string} name */
export function rename(id, name) { const ls = layers(), l = ls.find((x) => x.id === id), n = name.trim().slice(0, 40); if (!l || !n || n === l.name) return; commit(M.patch(ls, id, { name: n }), `Layer renamed ${n}`); }
/** @param {string} id */
export function toggle(id) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; commit(M.patch(ls, id, { on: !l.on }), named(l, l.on ? 'hidden' : 'shown')); }
/** @param {string} id @param {number} v 0..100 @param {string} [g] a drag's gesture */
export function opacity(id, v, g = '') { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; const o = Math.round(Math.max(0, Math.min(100, v))); if (o === l.opacity) return; commit(M.patch(ls, id, { opacity: o }), named(l, 'opacity'), g, `${o}%`); }
/** A layer's adjustment. @param {string} id @param {string} key @param {number} v @param {string} [g] @param {string} [text] */
export function adjust(id, key, v, g = '', text = '') { const ls = layers(), l = ls.find((x) => x.id === id); if (!l || (/** @type {any} */ (l.adjust)[key] ?? 0) === v) return; commit(M.setAdjust(ls, id, key, v), named(l, `· ${key[0].toUpperCase()}${key.slice(1)}`), g, text); }
/** Its adjustments back to none. @param {string} id @param {string[]} [keys] only these */
export function resetAdjust(id, keys) {
  const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return;
  const a = /** @type {Record<string, number>} */ ({ ...l.adjust }); for (const k of keys || Object.keys(a)) delete a[k];
  if (Object.keys(a).length === Object.keys(l.adjust).length) return;
  commit(M.patch(ls, id, { adjust: a }), named(l, 'reset'));
}
/** One of an item's settings (where it lies, its feather, range, pick, invert…). @param {string} id @param {string} iid @param {Partial<MaskItem>} p @param {string} what @param {string} [g] @param {string} [text] */
export function setItem(id, iid, p, what, g = '', text = '') { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; commit(M.patchItem(ls, id, iid, p), named(l, what), g, text); }
/** A brush stroke laid or grown (one step a stroke: its id is the gesture). @param {string} id @param {string} iid @param {any} s */
export function stroke(id, iid, s) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; commit(M.stroke(ls, id, iid, s), named(l, s.erase ? 'erased' : 'painted'), `stroke:${s.id}`); }
/** Another item added to the chosen layer's mask (shown only where the engine combines items). @param {string} id @param {MaskItem} m */
export function addItem(id, m) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l) return; const next = M.addItem(ls, id, m); commit(next, named(l, `+ ${M.NAMES[m.kind]}`)); const n = next.find((x) => x.id === id); if (n) chooseItem(n.mask.items[n.mask.items.length - 1].id); }
/** @param {string} id @param {string} iid */
export function removeItem(id, iid) { const ls = layers(), l = ls.find((x) => x.id === id); if (!l || l.mask.items.length < 2) return; commit(M.removeItem(ls, id, iid), named(l, 'mask item removed')); chooseItem(''); }
/** The layer drawn without its adjustments while a finger holds its before/after; false: as it is. @param {string} id @param {boolean} on */
export function beforeAfter(id, on) {
  if (!on) { deps.engine.previewMasks(null); return; }
  const ls = layers();
  deps.engine.previewMasks(M.encode(M.patch(ls, id, { on: false }), deps.caps(), undefined, segOn));
}
