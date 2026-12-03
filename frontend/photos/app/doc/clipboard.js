// @ts-check
// Copy, paste and sync (docs/design/EDITOR-ARCHITECTURE.md §2.7). Copy takes the open photo's Edit by groups (the sheet's
// checkboxes, remembered on this phone); Paste lays those groups on the open photo whole, one `replace` op labelled
// "Pasted from DSCF0412 (Light, Color)"; Sync lays them on many photos as data alone: each photo's document is read
// (its legacy record migrated if need be), changed and written back with the op in its history, in one transaction a
// photo, with no photo opened and nothing decoded. Replaces app/clip.js's paste (which opened each photo).
import { DEFAULT_GROUPS, group, known, lay, pick } from './groups.js';
import { changed } from './paths.js';
import { freeze } from './schema.js';
import { newHistory, record } from './history.js';
import * as doc from './open.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').Clip} Clip @typedef {import('./types.js').History} History */
const KEY = 'th.editor.clip2', CHOICE = 'th.editor.clipGroups';
const local = () => { try { return globalThis.localStorage || null; } catch { return null; } };   // (a private window may refuse it)
let mem = /** @type {Clip | null} */ (null);

/** The groups the owner last chose to copy (the defaults until then). */
export function remembered() {
  try { const g = JSON.parse(local()?.getItem(CHOICE) || 'null'); if (Array.isArray(g)) return known(g); } catch { /* none kept */ }
  return [...DEFAULT_GROUPS];
}
/** @param {string[]} groups */
export function remember(groups) { try { local()?.setItem(CHOICE, JSON.stringify(known(groups))); } catch { /* kept for this page only */ } }
/** Copies an Edit's groups. @param {Edit} edit @param {{ photo: string, name: string }} from @param {Iterable<string>} groups @param {number} [now] @returns {Clip} */
export const clipOf = (edit, from, groups, now = Date.now()) => ({ from, groups: known(groups), edit: pick(edit, groups), at: now });
/** Copies the open photo's edit (`groups`: the chosen ones, remembered). @param {{ name?: string, groups?: string[] }} [o] */
export function copy(o = {}) {
  const c = doc.current();
  if (!c) return null;
  const groups = o.groups ? known(o.groups) : remembered();
  if (o.groups) remember(groups);
  mem = clipOf(c.edit, { photo: c.photo, name: o.name || c.photo }, groups);
  try { local()?.setItem(KEY, JSON.stringify(mem)); } catch { /* kept in this page only */ }
  return mem;
}
/** What Copy holds, if anything (this page's, else the phone's). @returns {Clip | null} */
export function held() {
  if (mem) return mem;
  try { const c = JSON.parse(local()?.getItem(KEY) || 'null'); if (c && Array.isArray(c.groups) && c.edit && typeof c.edit === 'object' && c.from) return (mem = c); } catch { /* none */ }
  return null;
}
/** The Edit with the clip's groups laid on it whole (those of `groups` the clip holds; all it holds by default).
 * @param {Edit} edit @param {Clip} clip @param {Iterable<string>} [groups] @returns {Edit} */
export function pasted(edit, clip, groups) {
  const chosen = known([...(groups ?? clip.groups)].filter((g) => clip.groups.includes(g)));
  return lay(edit, clip.edit, chosen, { whole: true });
}
/** "Pasted from DSCF0412 (Light, Color)" ("Synced from …" for the Library's Sync): the clip's photo name without its
 * ending, the groups laid. @param {Clip} clip @param {Iterable<string>} [groups] @param {string} [verb] */
export function labelOf(clip, groups, verb = 'Pasted') {
  const chosen = known([...(groups ?? clip.groups)].filter((g) => clip.groups.includes(g)));
  return `${verb} from ${clip.from.name.replace(/\.(RAF|JPE?G)$/i, '')} (${chosen.map((g) => group(g)?.label || g).join(', ')})`;
}
/** Pastes on the open photo: one op. False when nothing is held or it changes nothing. @param {Iterable<string>} [groups] @param {Clip | null} [clip] @param {string} [verb] */
export function paste(groups, clip = held(), verb = 'Pasted') {
  const c = doc.current();
  return !!c && !!clip && doc.replace(pasted(c.edit, clip, groups), labelOf(clip, groups, verb), 'paste');
}
/** One photo's document with the clip pasted on its current variant, its history with the op; null when it changes
 * nothing. Pure (sync's step, tested alone). @param {import('./types.js').PhotoDoc} d @param {History | null} h
 * @param {Clip} clip @param {Iterable<string> | undefined} groups @param {number} now @param {string} [verb] */
export function pasteInto(d, h, clip, groups, now, verb = 'Pasted') {
  const v = d.variants.find((x) => x.id === d.current) || d.variants[0], after = freeze(pasted(v.edit, clip, groups));
  if (!changed(v.edit, after).length) return null;
  const r = record(h || newHistory(v.edit), { k: 'replace', edit: after, was: v.edit, t: now, label: labelOf(clip, groups, verb) }, after);
  return { doc: { ...d, modified: now, variants: d.variants.map((x) => (x === v ? { ...x, edit: after, modified: now } : x)) }, history: r.history };
}
/** Pastes on many photos without opening them (the Library's selection): `step(k, n)` after each. The open photo, if
 * among them, is pasted through open.js so its screen follows. Returns how many took it, how many it would not change,
 * and the ids that failed (their reason in `why`). @param {string[]} ids @param {Clip} clip
 * @param {{ groups?: Iterable<string>, step?: (k: number, n: number) => void, now?: () => number, verb?: string }} [o] */
export async function sync(ids, clip, o = {}) {
  const { updateDoc } = await import('./store.js'), now = o.now || Date.now, open = doc.current()?.photo;
  let done = 0, same = 0;
  const bad = /** @type {string[]} */ ([]), why = /** @type {Record<string, string>} */ ({});
  for (const [k, id] of ids.entries()) {
    try {
      if (id === open) { if (paste(o.groups, clip, o.verb)) done++; else same++; }
      else if (await updateDoc(id, (d, h) => pasteInto(d, h, clip, o.groups, now(), o.verb))) done++; else same++;
    } catch (err) { bad.push(id); why[id] = String(/** @type {any} */ (err)?.message || err); }
    o.step?.(k + 1, ids.length);
  }
  return { done, same, bad, why };
}
