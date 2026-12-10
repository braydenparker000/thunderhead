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
let mem = /** @type {Clip | null} */ (null), memRaw = /** @type {string | null} */ (null), localBlocked = false;

/** The groups the owner last chose to copy (the defaults until then). */
export function remembered() {
  try { const g = JSON.parse(local()?.getItem(CHOICE) || 'null'); if (Array.isArray(g)) return known(g); } catch { /* none kept */ }
  return [...DEFAULT_GROUPS];
}
/** @param {string[]} groups */
export function remember(groups) { try { local()?.setItem(CHOICE, JSON.stringify(known(groups))); } catch { /* kept for this page only */ } }
/** Copies an Edit's groups. @param {Edit} edit @param {{ photo: string, name: string }} from @param {Iterable<string>} groups @param {number} [now] @returns {Clip} */
export const clipOf = (edit, from, groups, now = Date.now()) => ({ from, groups: known(groups), edit: pick(edit, groups), at: now });
/** Stores `clip` as the held clipboard, updating both the in-memory cache and localStorage so Library and Editor stay in sync.
 * @param {Clip | null} clip @returns {Clip | null} */
export function hold(clip) {
  mem = clip;
  const s = local(), raw = clip ? JSON.stringify(clip) : null;
  if (s) {
    try { if (raw) s.setItem(KEY, raw); else s.removeItem(KEY); memRaw = raw; localBlocked = false; } catch { localBlocked = true; }
  }
  return mem;
}
/** Copies the open photo's edit (`groups`: the chosen ones, remembered). @param {{ name?: string, groups?: string[] }} [o] */
export function copy(o = {}) {
  const c = doc.current();
  if (!c) return null;
  const groups = o.groups ? known(o.groups) : remembered();
  if (o.groups) remember(groups);
  return hold(clipOf(c.edit, { photo: c.photo, name: o.name || c.photo }, groups));
}
/** What Copy holds, if anything (keeps in-memory cache in sync with any external localStorage write). @returns {Clip | null} */
export function held() {
  const s = local();
  if (s && !localBlocked) {
    try {
      const raw = s.getItem(KEY);
      if (raw !== memRaw) {
        memRaw = raw;
        const c = raw ? JSON.parse(raw) : null;
        mem = c && Array.isArray(c.groups) && c.edit && typeof c.edit === 'object' && c.from ? c : null;
      }
    } catch { /* none */ }
  }
  return mem;
}
/** Strips photo-specific OPFS AI mask raster items on cross-photo paste while keeping non-AI mask items intact.
 * Layers whose mask consisted only of AI raster items are dropped so empty/inverted masks never misfire on another photo.
 * @param {import('./types.js').Layer[]} layers */
function detachAiMasks(layers) {
  const out = /** @type {import('./types.js').Layer[]} */ ([]);
  for (const l of layers) {
    const items = l?.mask?.items;
    if (!Array.isArray(items) || !items.some((m) => m?.raster || m?.kind === 'subject' || m?.kind === 'sky')) {
      out.push(l);
      continue;
    }
    const kept = items.filter((m) => !m?.raster && m?.kind !== 'subject' && m?.kind !== 'sky');
    if (kept.length) out.push({ ...l, mask: { ...l.mask, items: kept } });
  }
  return out;
}
/** The Edit with the clip's groups laid on it whole (those of `groups` the clip holds; all it holds by default).
 * Cross-photo pastes (`o.photo !== clip.from.photo`) detach photo-specific AI mask raster items.
 * @param {Edit} edit @param {Clip} clip @param {Iterable<string>} [groups] @param {{ photo?: string }} [o] @returns {Edit} */
export function pasted(edit, clip, groups, o = {}) {
  const chosen = known([...(groups ?? clip.groups)].filter((g) => clip.groups.includes(g)));
  const out = lay(edit, clip.edit, chosen, { whole: true });
  const crossPhoto = !o.photo || !clip.from?.photo || o.photo !== clip.from.photo;
  if (!crossPhoto || !chosen.includes('layers') || !Array.isArray(out.layers)) return out;
  return { ...out, layers: detachAiMasks(out.layers) };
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
  return !!c && !!clip && doc.replace(pasted(c.edit, clip, groups, { photo: c.photo }), labelOf(clip, groups, verb), 'paste');
}
/** One photo's document with the clip pasted on its current variant, its history with the op; null when it changes
 * nothing. Pure (sync's step, tested alone). @param {import('./types.js').PhotoDoc} d @param {History | null} h
 * @param {Clip} clip @param {Iterable<string> | undefined} groups @param {number} now @param {string} [verb] */
export function pasteInto(d, h, clip, groups, now, verb = 'Pasted') {
  const v = d.variants.find((x) => x.id === d.current) || d.variants[0], after = freeze(pasted(v.edit, clip, groups, { photo: d.photo }));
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
  const bad = /** @type {string[]} */ ([]), why = /** @type {Record<string, string>} */ ({}), touched = /** @type {string[]} */ ([]);
  for (const [k, id] of ids.entries()) {
    try {
      if (id === open) { if (paste(o.groups, clip, o.verb)) { done++; touched.push(id); } else same++; }
      else if (await updateDoc(id, (d, h) => pasteInto(d, h, clip, o.groups, now(), o.verb))) { done++; touched.push(id); } else same++;
    } catch (err) { bad.push(id); why[id] = String(/** @type {any} */ (err)?.message || err); }
    o.step?.(k + 1, ids.length);
  }
  if (touched.length) {
    try { await (await import('../store.js')).invalidateTiles?.(touched, { edited: true }); } catch { /* headless / store not loaded */ }
  }
  return { done, same, bad, why };
}
