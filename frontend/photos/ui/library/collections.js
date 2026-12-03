// @ts-check
// Collections (EDITOR-ARCHITECTURE.md §2.5, §4.6): albums the owner fills by hand (`manual`, the photos' ids) and saved
// filters (`smart`, a `rule` the index runs each time, so new photos join by themselves). Kept in th-editor-doc's
// `collections` store, each write a transaction settled when it commits. A manual collection's `ids` is the one place
// membership is kept (a photo's record does not carry it: two lists would drift), and the Library keeps a reverse map
// in memory for "which collections is this photo in".
import { openDoc as open, request } from '../../app/db.js';   // (th-editor-doc)

/** @typedef {import('./model.js').Filter} Filter */
/** @typedef {{ id: string, name: string, kind: 'manual' | 'smart', ids?: string[], rule?: Filter, created: number }} Collection */

/** @type {Collection[]} */
let all = [];
/** photo id → the manual collections it is in */
let into = /** @type {Map<string, Set<string>>} */ (new Map());
export const events = new EventTarget();   // 'change': the list or a collection's photos changed
const index = () => { into = new Map(); for (const c of all) if (c.kind === 'manual') for (const id of c.ids || []) { let s = into.get(id); if (!s) into.set(id, (s = new Set())); s.add(c.id); } };
const put = async (/** @type {Collection} */ c) => { await request(await open(), 'collections', (s) => s.put(c), 'readwrite'); };
const changed = () => { index(); events.dispatchEvent(new Event('change')); };

/** Reads every collection (once at start; again after another tab may have changed them). */
export async function load() {
  all = /** @type {Collection[]} */ (await request(await open(), 'collections', (s) => s.getAll())).sort((a, b) => a.created - b.created);
  changed();
  return all;
}
/** Every collection, oldest first. */
export const list = () => all;
export const get = (/** @type {string} */ id) => all.find((c) => c.id === id) || null;
/** The manual collections a photo is in. @param {string} photo */
export const of = (photo) => [...(into.get(photo) || [])];
/** Whether a photo is in a collection: by its list (manual) or its rule (smart, `test` from the index). @param {string} photo @param {string} id @param {(rule: Filter) => boolean} [test] */
export function has(photo, id, test) {
  const c = get(id);
  if (!c) return false;
  return c.kind === 'manual' ? !!into.get(photo)?.has(id) : !!(c.rule && test?.(c.rule));
}

/** A new collection. @param {string} name @param {{ kind?: 'manual' | 'smart', ids?: string[], rule?: Filter }} [o] */
export async function create(name, o = {}) {
  const c = /** @type {Collection} */ ({ id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: name.trim() || 'Untitled', kind: o.kind || 'manual', created: Date.now(),
    ...(o.kind === 'smart' ? { rule: o.rule || {} } : { ids: [...new Set(o.ids || [])] }) });
  await put(c);
  all = [...all, c]; changed();
  return c;
}
/** Adds photos to a manual collection (those in it already stay once). @param {string} id @param {string[]} photos */
export async function add(id, photos) {
  const c = get(id);
  if (!c || c.kind !== 'manual') return;
  const next = { ...c, ids: [...new Set([...(c.ids || []), ...photos])] };
  await put(next); all = all.map((x) => (x.id === id ? next : x)); changed();
}
/** Takes photos out of a manual collection (the photos themselves stay). @param {string} id @param {string[]} photos */
export async function take(id, photos) {
  const c = get(id), out = new Set(photos);
  if (!c || c.kind !== 'manual') return;
  const next = { ...c, ids: (c.ids || []).filter((x) => !out.has(x)) };
  await put(next); all = all.map((x) => (x.id === id ? next : x)); changed();
}
/** Renames a collection, or changes a smart one's rule. @param {string} id @param {{ name?: string, rule?: Filter }} patch */
export async function edit(id, patch) {
  const c = get(id);
  if (!c) return;
  const next = { ...c, ...(patch.name != null ? { name: patch.name.trim() || c.name } : {}), ...(patch.rule && c.kind === 'smart' ? { rule: patch.rule } : {}) };
  await put(next); all = all.map((x) => (x.id === id ? next : x)); changed();
}
/** Deletes a collection (never its photos). @param {string} id */
export async function drop(id) {
  await request(await open(), 'collections', (s) => s.delete(id), 'readwrite');
  all = all.filter((c) => c.id !== id); changed();
}
