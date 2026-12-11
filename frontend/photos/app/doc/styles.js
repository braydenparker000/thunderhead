// @ts-check
// Styles (presets, docs/design/EDITOR-ARCHITECTURE.md §2.7): a named part of an Edit, by group, laid on a photo whole or
// in part (the owner unticks groups first), and at an amount (Capture One's style opacity: each number moved that share
// of the way from the photo's own value to the style's). Applying one is one `replace` op and leaves its name in the
// Edit's `styles` (provenance only). They replace "Mine" looks; `.xmp` presets (xmp-map.js) and the owner's own become
// styles; Fuji recipes stay recipe-map.js's maths, laid through the same path. Kept in IndexedDB `th-editor-doc` `styles`.
import { DEFAULT_GROUPS, group, held, known, lay, leaves, pick } from './groups.js';
import { getAt, setAt } from './paths.js';
import { emptyEdit } from './schema.js';
import { fromState } from './legacy.js';
import { LATEST, known as knownProcess, older, toLatest } from './process.js';
import * as doc from './open.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').Style} Style */

/** A style's part of an Edit in today's numbers. A style says the process its numbers are of (`p`); one kept before
 * styles said so is of the process before this one (4), and is moved up as an edit is (process.js `toLatest`: Highlights,
 * Shadows, Sharpening and Noise changed scale at 5). @param {Style} style @returns {any} */
export function partOf(style) {
  const p = /** @type {any} */ (style).p, from = knownProcess(p) ? 0 : older(p) ? p : 4;
  if (!from) return style.edit;
  const { process: _p, ...rest } = /** @type {any} */ (toLatest(/** @type {any} */ ({ ...style.edit, process: { v: from } })));
  return rest;
}
/** The Edit wearing a style: the style's groups (those of `groups` it holds, all it holds by default) laid leaf by
 * leaf, so what the style does not hold stays the photo's; at `amount` % (when the style allows scaling) each number
 * moves that share of the way, and a value that is not a number (a profile, a curve, a choice) comes over whole from
 * 50 % up. The style's name is added to `styles` (at `now`). @param {Edit} edit @param {Style} style
 * @param {{ groups?: Iterable<string>, amount?: number, now?: number }} [o] @returns {Edit} */
export function styled(edit, style, o = {}) {
  const own = new Set(style.groups.length ? style.groups : held(style.edit)), groups = known([...(o.groups ?? own)].filter((g) => own.has(g)));
  const a = style.amount === false ? 100 : Math.max(0, Math.min(100, o.amount ?? 100));
  if (!groups.length || a === 0) return edit;
  const src = partOf(style);
  /** @type {any} */
  let part = src;
  if (a < 100) {
    part = {};
    for (const p of leaves(src, groups)) {
      const to = getAt(src, p), from = getAt(edit, p);
      if (typeof to === 'number' && typeof from === 'number') part = setAt(part, p, Math.round((from + (to - from) * (a / 100)) * 1e4) / 1e4);
      else if (a >= 50) part = setAt(part, p, to);
    }
  }
  const out = lay(edit, part, groups);
  return { ...out, styles: [...edit.styles, { id: style.id, name: style.name, at: o.now ?? Date.now() }] };
}
/** The History's words for a style applied: "Style · Warm film 60 % (Light, Color)". @param {Style} style @param {{ groups?: Iterable<string>, amount?: number }} o */
export function labelOf(style, o = {}) {
  const own = style.groups.length ? style.groups : held(style.edit), chosen = o.groups ? known([...o.groups].filter((g) => own.includes(g))) : own;
  const a = o.amount ?? 100, names = chosen.length < own.length ? ` (${chosen.map((g) => group(g)?.label || g).join(', ')})` : '';
  return `Style · ${style.name}${a < 100 && style.amount !== false ? ` ${Math.round(a)} %` : ''}${names}`;
}
/** Applies a style to the open photo: one op, so Undo takes it off (§7.2 `applyStyle(style, { groups, amount })`).
 * False when it changes nothing. @param {Style} style @param {{ groups?: Iterable<string>, amount?: number }} [o] */
export function applyStyle(style, o = {}) {
  const c = doc.current();
  return !!c && doc.replace(styled(c.edit, style, o), labelOf(style, o), 'paste');
}

/** A style made from an Edit: the chosen groups' part of it (Exposure is left out of Light, and the white balance is
 * not in by default: they are each photo's own, as a look's always were). @param {Edit} edit @param {string} name
 * @param {{ groups?: string[], from?: Style['from'], group?: string, id?: string, now?: number, keepExposure?: boolean }} [o] @returns {Style} */
export function fromEdit(edit, name, o = {}) {
  const groups = known(o.groups || DEFAULT_GROUPS.filter((g) => g !== 'wb'));
  /** @type {any} */
  const part = pick(edit, groups);
  if (part.light && !o.keepExposure) { delete part.light.exposure; }
  return { id: o.id || newId(), name, ...(o.group ? { group: o.group } : {}), created: o.now ?? Date.now(), from: o.from || 'mine', groups, edit: part, amount: true, .../** @type {any} */ ({ p: LATEST }) };
}
/** A "Mine" look kept by looks.js (its whole State) as a style: what a look held, as `session.js worn` laid it — all
 * but the photo's own Exposure, white balance, lens corrections, crop, masks and spots. @param {{ id: string, name: string, added: number, group?: string, st?: any }} look */
export function fromMine(look) {
  const e = fromState({ values: {}, wb: 'As shot', profile: '', ...look.st, masks: [], spots: [], geo: null }, emptyEdit());
  /** @type {any} */
  const s = fromEdit(e, look.name, { groups: ['light', 'presence', 'color', 'sharpen', 'noise', 'effects', 'look'], from: 'mine', id: look.id, now: look.added, ...(look.group ? { group: look.group } : {}) });
  if (!look.st?.profile) delete s.edit.look.profile;   // a look with no profile of its own (an imported preset) keeps the photo's
  if (look.st?.values && Object.keys(look.st.values).length) delete s.p;   // (its numbers are as the look was kept, before process 5: `partOf` moves them up)
  return /** @type {Style} */ (s);
}
const newId = () => `st-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

// Kept on this phone (store `styles`, keyPath id).
const store = () => import('./store.js');
/** Every style, oldest first. @returns {Promise<Style[]>} */
export async function listStyles() {
  const { tx } = await store();
  return (await tx(['styles'], 'readonly', (t) => { const r = t.objectStore('styles').getAll(); return () => /** @type {Style[]} */ (r.result); })).sort((a, b) => a.created - b.created);
}
/** @param {Style} style */
export async function saveStyle(style) { const { tx } = await store(); await tx(['styles'], 'readwrite', (t) => { t.objectStore('styles').put(style); return () => undefined; }); return style; }
/** Keeps the open photo's edit as a style of the owner's own. @param {string} name @param {string[]} [groups] */
export async function saveCurrent(name, groups) { const c = doc.current(); if (!c) return null; return saveStyle(fromEdit(c.edit, name, { groups })); }
/** @param {string} id */
export async function deleteStyle(id) { const { tx } = await store(); await tx(['styles'], 'readwrite', (t) => { t.objectStore('styles').delete(id); return () => undefined; }); }
/** @param {string} id @param {string} name */
export async function renameStyle(id, name) {
  const { tx } = await store();
  await tx(['styles'], 'readwrite', (t) => { const s = t.objectStore('styles'), r = s.get(id); r.onsuccess = () => { if (r.result) s.put({ ...r.result, name }); }; return () => undefined; });
}
