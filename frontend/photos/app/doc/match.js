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
/** @typedef {{ time?: number, iso?: number, f?: number, temp?: number, tint?: number } | undefined} Shot */
/** @typedef {{ id: string, name: string, kind?: string, shot?: Shot, shotWb?: [number, number] }} PhotoRec */

const FUJI_LIGHT = /** @type {Record<string, [number, number]>} */ ({
  daylight: [5300, 10], shade: [7000, 10], 'fluorescent 1': [6500, 10], 'fluorescent 2': [5000, 10],
  'fluorescent 3': [4200, 10], incandescent: [3000, 2], flash: [5500, 10],
});
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));

/** The light a shot gathered, as the camera set it; 0 when its Exif does not say. @param {Shot} s */
export const gathered = (s) => (s?.time && s?.iso && s?.f ? (s.time * s.iso) / (s.f * s.f) : 0);

/** Resolves the source photo's real white balance when its edit is still "As shot": explicit shot metadata, open session
 * calibration, saved non-default doc WB, OPFS kept decoder metadata, or EXIF/Fujifilm MakerNote — falling back to 5500 K
 * only when unknown. @param {PhotoRec | null | undefined} ref @param {Edit} base @returns {Promise<{ temp: number, tint: number }>} */
export async function shotWbOf(ref, base) {
  const valid = (/** @type {unknown} */ k) => typeof k === 'number' && Number.isFinite(k) && k >= 2000 && k <= 50000;
  const tintOf = (/** @type {unknown} */ t) => (typeof t === 'number' && Number.isFinite(t) ? Math.round(clamp(t, -150, 150)) : 0);
  if (base.wb.mode !== 'shot' && valid(base.wb.temp)) return { temp: base.wb.temp, tint: tintOf(base.wb.tint) };
  if (Array.isArray(ref?.shotWb) && valid(ref.shotWb[0])) return { temp: Math.round(ref.shotWb[0]), tint: tintOf(ref.shotWb[1]) };
  if (valid(ref?.shot?.temp)) return { temp: Math.round(/** @type {number} */ (ref?.shot?.temp)), tint: tintOf(ref?.shot?.tint) };
  // Already recorded on the doc from camera calibration when the photo was opened (non-placeholder)
  if (valid(base.wb.temp) && (base.wb.temp !== 5500 || tintOf(base.wb.tint) !== 0)) return { temp: base.wb.temp, tint: tintOf(base.wb.tint) };
  const id = ref?.id;
  if (id) {
    // 1. Live open session calibration (only when this photo is actually open, avoiding loading session/GPU in Library)
    try {
      const O = await import('./open.js');
      if (O.current()?.photo === id) {
        const S = await import('../session.js');
        if (S.current()?.id === id && S.ready) { const [k, t] = S.shotWb(); if (valid(k)) return { temp: k, tint: tintOf(t) }; }
      }
    } catch { /* headless / session unavailable */ }
    // 2. OPFS kept decoder metadata (exact camera WB multipliers + color matrix)
    try {
      const { metaName } = await import('../copy-kept.js');
      const root = await navigator.storage?.getDirectory?.();
      const copyDir = await root?.getDirectoryHandle('copy');
      const f = await (await copyDir?.getFileHandle(metaName(id)))?.getFile();
      const said = f ? JSON.parse(await f.text()) : null;
      if (said?.meta?.wb && said.meta.xyzToCamD65) {
        const [{ whiteOf }, { fallbackOf, asShotOf }] = await Promise.all([import('../../../lab/engine/dcp.js'), import('../../../lab/engine/graph/colour.js')]);
        const w = whiteOf(fallbackOf(said.meta), asShotOf(said.meta));
        if (valid(w.kelvin)) return { temp: clamp(Math.round(w.kelvin / 50) * 50, 2000, 15000), tint: tintOf(w.tint) };
      }
    } catch { /* no kept metadata */ }
    // 3. Embedded JPEG EXIF / Fujifilm MakerNote (Kelvin / preset light + R/B shift)
    try {
      const [appStore, { parseFujiJpeg }] = await Promise.all([import('../store.js'), import('../../../lab/engine/fuji-makernote.js')]);
      const head = await appStore.jpegHead(id);
      if (head?.byteLength > 18) {
        const { fuji } = parseFujiJpeg(new DataView(head.buffer, head.byteOffset, head.byteLength));
        const w = fuji?.whiteBalance;
        if (w) {
          const mode = String(w.mode || '').toLowerCase();
          const basePair = w.kelvin && valid(w.kelvin)
            ? /** @type {[number, number]} */ ([w.kelvin, w.kelvin >= 4000 ? 10 : Math.max(0, (10 * (w.kelvin - 2850)) / 1150)])
            : FUJI_LIGHT[mode] || null;
          if (basePair) {
            const red = Number.isFinite(w.red) ? w.red : 0, blue = Number.isFinite(w.blue) ? w.blue : 0;
            const temp = clamp(Math.round((1e6 / (1e6 / basePair[0] - 6 * (red - blue))) / 50) * 50, 2000, 15000);
            const tint = tintOf(basePair[1] + 3.5 * (red + blue));
            return { temp, tint };
          }
        }
      }
    } catch { /* no readable EXIF */ }
  }
  return { temp: valid(base.wb.temp) ? base.wb.temp : 5500, tint: tintOf(base.wb.tint) };
}

/** `edit` matched to `ref`: the reference's white balance, and its Exposure moved by the stops between the two shots
 * (`full` false when either shot's light is unknown: the white balance alone). @param {Edit} edit @param {Edit} ref
 * @param {Shot} refShot @param {Shot} shot @returns {{ edit: Edit, full: boolean }} */
export function matched(edit, ref, refShot, shot) {
  const a = gathered(refShot), b = gathered(shot), full = a > 0 && b > 0;
  const fromShot = ref.wb.mode === 'shot' && typeof refShot?.temp === 'number' && refShot.temp >= 2000;
  const temp = fromShot ? Math.round(/** @type {number} */ (refShot?.temp)) : (ref.wb.temp >= 2000 ? ref.wb.temp : 5500);
  const tint = fromShot ? (Number.isFinite(refShot?.tint) ? /** @type {number} */ (refShot?.tint) : 0) : (Number.isFinite(ref.wb.tint) ? ref.wb.tint : 0);
  const wb = { ...edit.wb, mode: /** @type {any} */ ('custom'), temp, tint };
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
  const O = await import('./open.js'), rawBase = await editOf(ref.id), wb = await shotWbOf(ref, rawBase);
  const base = { ...rawBase, wb: { ...rawBase.wb, temp: wb.temp, tint: wb.tint } };
  const label = `Matched · ${stem(ref.name)}`;
  let done = 0, plain = 0, bad = 0;
  const touched = /** @type {string[]} */ ([]);
  for (const [k, p] of photos.entries()) {
    if (p.id === ref.id) { step(k + 1, photos.length); continue; }
    if ((p.kind || 'raf') !== (ref.kind || 'raf')) { bad++; step(k + 1, photos.length); continue; }
    try {
      let full = false, wrote = false;
      if (O.current()?.photo === p.id) { const m = matched(/** @type {Edit} */ (O.current()?.edit), base, ref.shot, p.shot); full = m.full; wrote = O.replace(m.edit, label); }
      else wrote = await updateDoc(p.id, (d, h) => {
        const v = d.variants.find((x) => x.id === d.current) || d.variants[0], m = matched(v.edit, base, ref.shot, p.shot), after = freeze(m.edit);
        full = m.full;
        if (!changed(v.edit, after).length) return null;
        const now = Date.now();
        return { doc: { ...d, modified: now, variants: d.variants.map((x) => (x === v ? { ...x, edit: after, modified: now } : x)) }, history: record(h || newHistory(v.edit), { k: 'replace', edit: after, was: v.edit, t: now, label }, after).history };
      });
      if (wrote) touched.push(p.id);
      if (full) done++; else plain++;
    } catch { bad++; }
    step(k + 1, photos.length);
  }
  if (touched.length) {
    try { await (await import('../store.js')).invalidateTiles?.(touched, { edited: true }); } catch { /* headless / store not loaded */ }
  }
  return { done, plain, bad };
}
