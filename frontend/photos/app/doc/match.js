// @ts-check
// Match (docs/design/EDITOR-ARCHITECTURE.md §2.7 "Match exposure stays", §4.6; the old clip.js `matchOn`, gone with the
// old boards): a series evened out against one photo of it. Each photo gets the reference's white balance (as numbers:
// one white across the series) and its Exposure set so that the two were, in all, exposed alike: the reference's
// Exposure moved by the stops between how the camera shot the two (shutter time × ISO ÷ f-number²). A photo whose Exif
// does not say how it was shot gets the white balance alone; one of another kind (a JPEG beside a RAF, whose numbers
// mean other things) is left as it is. Pure data on the documents (store.js `updateDoc`), one step of each photo's
// history; the photo open in the editor is changed through doc/open.js, so its screen follows at once.
import { loadDoc, updateDoc } from './store.js';
import { record, newHistory } from './history.js';
import { changed } from './paths.js';
import { freeze } from './schema.js';
/** @typedef {import('./types.js').Edit} Edit */
/** @typedef {{ time?: number, iso?: number, f?: number } | undefined} Shot */
/** @typedef {{ id: string, name: string, kind?: string, shot?: Shot }} PhotoRec */

/** The light a shot gathered, as the camera set it; 0 when its Exif does not say. @param {Shot} s */
export const gathered = (s) => (s?.time && s?.iso && s?.f ? (s.time * s.iso) / (s.f * s.f) : 0);

/** `edit` matched to `ref`: the reference's white balance, and its Exposure moved by the stops between the two shots
 * (`full` false when either shot's light is unknown: the white balance alone). @param {Edit} edit @param {Edit} ref
 * @param {Shot} refShot @param {Shot} shot @returns {{ edit: Edit, full: boolean }} */
export function matched(edit, ref, refShot, shot) {
  const a = gathered(refShot), b = gathered(shot), full = a > 0 && b > 0;
  const wb = { ...edit.wb, mode: /** @type {any} */ ('custom'), temp: ref.wb.temp, tint: ref.wb.tint };
  const exposure = full ? Math.max(-5, Math.min(5, Math.round((ref.light.exposure + Math.log2(a / b)) * 100) / 100)) : edit.light.exposure;
  return { edit: { ...edit, wb, light: { ...edit.light, exposure } }, full };
}

/** The current variant's edit of a photo: the open one's as it is now, else its stored document's. @param {string} id */
export async function editOf(id) {
  const O = await import('./open.js'), c = O.current();
  if (c?.photo === id) return c.edit;
  const d = await loadDoc(id), v = d.variants.find((x) => x.id === d.current) || d.variants[0];
  return v.edit;
}
const stem = (/** @type {string} */ n) => n.replace(/\.(raf|jpe?g)$/i, '');

/** Matches `ids` to the photo `ref` (both records from the Library's store). `step(k, n)` after each. Gives how many
 * were matched in full, how many in white balance only, and how many were left as they were (another kind, or not read).
 * @param {PhotoRec} ref @param {PhotoRec[]} photos @param {(k: number, n: number) => void} [step] */
export async function matchOn(ref, photos, step = () => {}) {
  const O = await import('./open.js'), base = await editOf(ref.id), label = `Matched · ${stem(ref.name)}`;
  let done = 0, plain = 0, bad = 0;
  for (const [k, p] of photos.entries()) {
    if (p.id === ref.id) { step(k + 1, photos.length); continue; }
    if ((p.kind || 'raf') !== (ref.kind || 'raf')) { bad++; step(k + 1, photos.length); continue; }
    try {
      let full = false;
      if (O.current()?.photo === p.id) { const m = matched(/** @type {Edit} */ (O.current()?.edit), base, ref.shot, p.shot); full = m.full; O.replace(m.edit, label); }
      else await updateDoc(p.id, (d, h) => {
        const v = d.variants.find((x) => x.id === d.current) || d.variants[0], m = matched(v.edit, base, ref.shot, p.shot), after = freeze(m.edit);
        full = m.full;
        if (!changed(v.edit, after).length) return null;
        const now = Date.now();
        return { doc: { ...d, modified: now, variants: d.variants.map((x) => (x === v ? { ...x, edit: after, modified: now } : x)) }, history: record(h || newHistory(v.edit), { k: 'replace', edit: after, was: v.edit, t: now, label }, after).history };
      });
      if (full) done++; else plain++;
    } catch { bad++; }
    step(k + 1, photos.length);
  }
  return { done, plain, bad };
}
