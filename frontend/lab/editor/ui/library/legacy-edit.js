// @ts-check
// Copy, paste, sync and styles on today's editor, until the edit document lands (WP5, doc/clipboard.js and
// doc/styles.js; ui/library/deps.js switches to those when they are there). The groups are §2.7's, mapped onto
// today's edit (app/past.js State: `values` by name, `wb`, `profile`, `curve`, `cube`, `geo`, `masks`, `spots`): a
// paste lays only the chosen groups' parts over each photo's own edit, a step of its history ("Pasted from DSCF0412
// (Light, Color)"), the way app/clip.js `pasteOn` does for the whole look. Each photo is opened in turn (quick: no
// full-size pixels) and saved with its tile; the photo that was open is opened again at the end. Only ui/library/deps.js
// imports this file (dynamically), so nothing here loads unless the fallback is used.
import * as photo from '../../app/session.js';
import * as hist from '../../app/past.js';
import * as looks from '../../app/looks.js';

/** §2.7's groups, with what each takes of today's edit. `on`: in "Copy all" by default. */
export const GROUPS = [
  { id: 'wb', name: 'White balance', on: true, values: ['Temp', 'Tint'], parts: ['wb'] },
  { id: 'light', name: 'Light', on: true, values: ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks'], parts: ['curve'] },
  { id: 'presence', name: 'Presence', on: true, values: ['Texture', 'Clarity', 'Dehaze', 'Vibrance', 'Saturation'], parts: [] },
  { id: 'color', name: 'Color', on: true, values: ['Chrome', 'Chrome Blue', 'Blending', 'Balance'], match: /^(Mix|Grade) /, parts: [] },
  { id: 'sharpen', name: 'Detail: sharpening', on: true, values: ['Sharpening', 'Radius', 'Detail'], parts: [] },
  { id: 'noise', name: 'Detail: noise', on: true, values: ['Noise', 'Color noise'], parts: [] },
  { id: 'optics', name: 'Optics', on: true, values: ['Distortion', 'Vignetting', 'Defringe'], parts: [] },
  { id: 'geometry', name: 'Geometry', on: false, values: [], parts: ['geo'] },
  { id: 'effects', name: 'Effects', on: true, values: ['Vignette', 'Grain', 'Grain size'], parts: [] },
  { id: 'look', name: 'Look', on: true, values: ['Amount', 'Cube'], parts: ['profile', 'cube'] },
  { id: 'layers', name: 'Layers', on: false, values: [], parts: ['masks'] },
  { id: 'retouch', name: 'Retouch', on: false, values: [], parts: ['spots'] },
];
const KEY = 'th.library.clip', LEGACY = 'th.editor.clip';

/** The edit `now` with the chosen groups of `from` laid on it. @param {hist.State} now @param {hist.State} from @param {string[]} groups */
export function laid(now, from, groups) {
  const next = /** @type {any} */ (hist.copy(now)), src = /** @type {any} */ (from);
  for (const g of GROUPS.filter((x) => groups.includes(x.id))) {
    for (const [k, v] of Object.entries(src.values || {})) if (g.values.includes(k) || g.match?.test(k)) next.values[k] = v;
    for (const part of g.parts) next[part] = src[part] ?? (part === 'cube' ? '' : null);
  }
  return /** @type {hist.State} */ (next);
}
const names = (/** @type {string[]} */ groups) => GROUPS.filter((g) => groups.includes(g.id)).map((g) => g.name).join(', ');
const reopen = async (/** @type {string | undefined} */ was) => { if (was && was !== photo.current()?.id) await photo.open(was); };

/** The copied edit, if any: the photo it came from, its edit, the groups chosen. @returns {{ name: string, st: hist.State, groups: string[] } | null} */
export function held() { try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); return c?.st?.values ? c : null; } catch { return null; } }
/** Copies a photo's edit (the chosen groups go with each paste). Also kept as the editor's own copied edit
 * (app/clip.js), so its Paste works on it. @param {string} id @param {string[]} groups */
export async function copy(id, groups) {
  const was = photo.current()?.id;
  if (was !== id) await photo.open(id, true);
  const c = photo.current();
  if (c?.id !== id) { await reopen(was); return null; }
  const st = photo.state(), clip = { name: c.name, st, groups };
  try { localStorage.setItem(KEY, JSON.stringify(clip)); localStorage.setItem(LEGACY, JSON.stringify({ name: c.name, st: { values: st.values, wb: st.wb, profile: st.profile, curve: st.curve || null, cube: st.cube || '' } })); } catch { /* a private window keeps nothing */ }
  await reopen(was);
  return clip;
}
/** Pastes the copied edit's groups on each photo. @param {string[]} ids @param {string[] | null} groups those of the copy when null @param {(k: number, n: number) => void} step */
export async function pasteOn(ids, groups, step) {
  const clip = held();
  if (!clip) return { done: 0, bad: ids.length };
  return lay(ids, (now) => laid(now, clip.st, groups || clip.groups), `Pasted from ${photo.stem(clip.name)} (${names(groups || clip.groups)})`, step);
}
/** The first photo's edit's groups onto the rest. @param {string} from @param {string[]} ids @param {string[]} groups @param {(k: number, n: number) => void} step */
export async function sync(from, ids, groups, step) {
  const clip = await copy(from, groups);
  if (!clip) return { done: 0, bad: ids.length };
  return lay(ids.filter((x) => x !== from), (now) => laid(now, clip.st, groups), `Synced from ${photo.stem(clip.name)} (${names(groups)})`, step);
}
/** Today's styles: the owner's own looks ("Mine", app/looks.js). */
export async function styles() { await looks.ready; return looks.list('mine').map((l) => ({ id: l.id, name: l.name })); }
/** A style (a Mine look) on each photo, as the Looks board wears one. @param {string[]} ids @param {string} styleId @param {(k: number, n: number) => void} step */
export async function applyStyle(ids, styleId, step) {
  await looks.ready;
  const l = looks.get(styleId);
  if (!l?.st) return { done: 0, bad: ids.length };
  return lay(ids, () => photo.worn(/** @type {any} */ (l.st)), `Look · ${l.name}`, step);
}
/** What a photo's saved edit changed, in a few words ("Exposure +0.7, Contrast +12, Classic Chrome") and its steps. @param {Record<string, any> | undefined} edit */
export function summary(edit) {
  if (!edit) return { lines: [], steps: 0 };
  const zero = /** @type {Record<string, number>} */ (photo.ZERO), lines = /** @type {string[]} */ ([]);
  for (const [k, v] of Object.entries(edit)) if (typeof v === 'number' && k in zero && Math.abs(v - zero[k]) > 1e-6) lines.push(`${k} ${v > zero[k] && k !== 'Temp' ? '+' : ''}${Math.round(v * 100) / 100}`);
  if (edit.curve) lines.push('Curve');
  if (edit.geo) lines.push('Crop');
  if (Array.isArray(edit.masks) && edit.masks.length) lines.push(`${edit.masks.length} mask${edit.masks.length === 1 ? '' : 's'}`);
  if (Array.isArray(edit.spots) && edit.spots.length) lines.push(`${edit.spots.length} spot${edit.spots.length === 1 ? '' : 's'}`);
  if (edit.wb && edit.wb !== 'As shot') lines.push(`White balance ${edit.wb}`);
  return { lines, steps: Array.isArray(edit.steps) ? edit.steps.length - 1 : 0 };
}

/** Each photo opened, changed by `make`, saved; the open one opened again. @param {string[]} ids
 * @param {(now: hist.State) => hist.State} make @param {string} label @param {(k: number, n: number) => void} step */
async function lay(ids, make, label, step) {
  const was = photo.current()?.id;
  let done = 0, bad = 0;
  for (const [k, id] of ids.entries()) {
    await photo.open(id, true);
    if (photo.current()?.id === id && photo.ready) { const now = photo.state(), next = make(now); if (!hist.same(now, next)) photo.lay(next, label); await photo.saveNow(); done++; } else bad++;
    step(k + 1, ids.length);
  }
  await reopen(was);
  return { done, bad };
}
