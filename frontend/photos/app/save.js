// @ts-check
// Export from the editor (docs/design/EDITOR.md): the open photo, as edited, developed from the sensor's own
// pixels and saved to the phone's Downloads: one file for each preset that is on, all from one development.
import { OUTPUT, develop } from '/lab/engine/export.js';
import { carry, taken } from '/lab/engine/exif.js';
import * as photo from './session.js';
import { outSize } from './shown.js';
import { begin, note } from './timings.js';
import * as store from './store.js';
import { pref, prefOn } from '/th/pref.js';
import { CONFIG } from '/config.js';
import { tick } from './haptic.js';
import { noteLine } from './export-note.js';
import { keep, keyOf, rowsKept, sweep } from './export-kept.js';
import { releaseViews } from './zoom.js';

/** @typedef {{ fmt: string, long: number, q: number, meta: 'All' | 'Copyright only' | 'None', gps: boolean, file: string, sharpen?: string, amt?: string, space?: string, ultra?: boolean }} Preset
 * `sharpen`: output sharpening for Screen or Print (anything else: none), `amt` how much (Low, Standard, High) */

const base = { fmt: 'JPEG', space: 'sRGB', sharpen: 'Off', amt: 'Standard', ultra: false, mark: false, meta: 'All', gps: false, naming: 'Camera name' }, KEPT = 'th.editor.export.presets';
/** The two files an export saves as the Export board first has them: the whole photo, and a small one for a screen. */
export const START = [{ ...base, name: 'Full', on: true, size: 'Full', long: 7725, q: 95 }, { ...base, name: 'Small', on: true, size: '2048', long: 2048, q: 85, sharpen: 'Screen', mark: true }];
/** The export's two files as the owner last set them on this phone (the Export board keeps them here), or as they start. */
export function presets() {
  try { const p = JSON.parse(localStorage.getItem(KEPT) || 'null'); if (Array.isArray(p) && p.length === 2 && p.every((x) => x && typeof x.fmt === 'string' && x.long > 0 && x.q > 0)) return p.map((x, i) => ({ ...START[i], ...x, sharpen: x.sharpen === 'No sharpen' ? 'Off' : x.sharpen })); } catch { /* nothing kept */ }
  return START.map((x) => ({ ...x }));
}
/** @param {typeof START} list */
export function keepPresets(list) { try { localStorage.setItem(KEPT, JSON.stringify(list)); } catch { /* a private window */ } }
/** What to save of a photo for the files that are on: each at its size (no larger than the photo), under its name.
 * @param {typeof START} list @param {string} name the photo's file name @param {number[]} shape its size @param {string} date the day it was taken, '' if unknown @returns {Preset[]} */
export function jobs(list, name, shape, date) {
  const full = Math.max(shape[0], shape[1]), stem0 = name.replace(/\.\w+$/, '');
  return list.filter((x) => x.on).map((x) => {
    const stem = x.naming === 'Date + number' ? `${date || 'photo'}_${(stem0.match(/\d+$/) || [stem0])[0]}` : stem0;
    return { fmt: x.fmt, long: x.size === 'Full' ? full : Math.min(full, x.long), q: x.q, meta: /** @type {Preset['meta']} */ (x.meta), gps: x.gps, sharpen: x.sharpen, amt: x.amt, space: x.space, ultra: !!x.ultra, file: `${stem}${x.name === 'Small' ? '_small' : ''}.${x.fmt === 'JPEG' ? 'jpg' : x.fmt === 'PNG' ? 'png' : 'tif'}` };
  });
}

/** The day the open photo was taken (2026-11-09), for file names; '' when its Exif doesn't say. */
export async function day() { const p = photo.current(); return p ? taken(await store.jpegHead(p.id)) : ''; }

/** @param {Blob} blob @param {string} name */
function download(blob, name) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

const MARK = 'th.editor.export';
const OPS = 'th.editor.nettune';   // when the network's passes were last timed apart on this phone (engine/net-tune.js)
/** Whether an export is made by the network (engine/neural.js): 'on', or 'off-setting', the owner's setting
 * (Settings > Photos > Editor). Nothing else turns it off: an export it cannot make is refused, never made another way.
 * @returns {'on' | 'off-setting'} */
/** Whether the files that are on are to be Display P3 (the Export board's Color space: one for all of an export's files, since they are cut from the same pieces). */
const widePick = () => presets().some((x) => x.on && x.space === 'Display P3');
const ultraPick = () => presets().some((x) => x.on && x.ultra);
export function netWhy() { try { return prefOn('photos.neural', true) ? 'on' : 'off-setting'; } catch { return 'off-setting'; } }
const netOn = () => netWhy() === 'on';
/** What a kept band holds, named at the front of every export's key: 2 since the engine reads a band back as 16-bit
 * codes (full.js `halves`; before, half-float bits) from a decoder whose rows start elsewhere (fullWidth 7725). A
 * band of another format is never read as one of this, even by a build whose commit (in the key) did not move, as a
 * test server's or a reverted one's, and the prefix finds such bands to clear without knowing their key. */
const BANDS = 'v2-';
/** What an export of the open photo is made from, as a short name (export-kept.js): the format of its bands, the photo,
 * its edit, its size, the method, the editor's settings and the build. @param {boolean} best @param {boolean} [wide] @param {boolean} [ultra] */
const keyNow = async (best, wide = widePick(), ultra = ultraPick()) => { const p = photo.current(), big = photo.whole(); return BANDS + await keyOf({ bands: BANDS, id: p?.id, edit: photo.state(), size: [big?.width, big?.height], best, wide, ultra, set: Object.keys(localStorage).filter((k) => k.startsWith('th.s.photos.')).sort().map((k) => [k, localStorage.getItem(k)]), build: CONFIG.commit }); };
/** Kept bands of another format than `BANDS` removed (export-kept.js keeps them under `export/<key>/`): an older build's
 * are no use to this one, and would otherwise sit there until the next export or three days had passed. */
async function staleBands() {
  try {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('export'), old = [];
    for await (const name of /** @type {any} */ (root).keys()) if (!name.startsWith(BANDS)) old.push(name);
    await Promise.all(old.map((name) => root.removeEntry(name, { recursive: true }).catch(() => {})));
  } catch { /* no file system here, or nothing kept */ }
}
/** How much of the open photo's export is made already and kept (0 to 1): one that stopped carries on from there. */
/** (`o.wide`, `o.ultra`: of the export asked, as the Export screen sets it; else as the Export board's files are.) @param {{ wide?: boolean, ultra?: boolean }} [o] */
export async function madeAlready(o = {}) { try { await staleBands(); const big = photo.whole(); return big && netOn() && !photo.current()?.plain ? Math.min(1, (await rowsKept(await keyNow(true, o.wide, o.ultra))) / big.height) : 0; } catch { return 0; } }
/** What an export of the open photo says of how it was made, written into each file that carries metadata
 * (export-note.js): the way, the controls moved, the white balance, the look, the crop, masks, spots, the quality.
 * @param {'network' | 'classic' | 'faster'} way @param {number} q the board's quality */
function made(way, q) {
  const st = photo.state(), values = /** @type {Record<string, number>} */ ({});
  for (const [k, v] of Object.entries(st.values)) if (typeof v === 'number' && photo.edited(k)) values[k] = v;
  return noteLine({ build: `${CONFIG.build}.${String(CONFIG.commit).slice(0, 7)}`, way, values, wb: st.wb, profile: photo.looks().find((l) => l.id === photo.look())?.label || '',
    crop: !!photo.geo(), masks: st.masks?.length || 0, spots: st.spots?.length || 0, q });
}
/** Where an export's time went (engine/export.js `develop`), as whole numbers for the timings: developing, reading
 * back, writing, and each step of the first pieces in ms a megapixel. @param {Record<string, any>} c */
/** How much of the last export the phone's CPU made beside its GPU (engine/export.js): the Export board says it when the file is saved. */
export const helped = { cpu: 0, parts: 0 };
export const spent = (/** @type {Record<string, any>} */ c) => ({ gpu: Math.round(c.gpu || 0), read: Math.round(c.read || 0), write: Math.round(c.write || 0), wait: Math.round(c.wait || 0), off: c.off || 0, net: c.net || 0, fell: c.fell || 0, again: c.again || 0, held: c.held || 0, cpu: c.cpu || 0, cores: c.helpers || 0,
  ...Object.fromEntries(Object.entries(c.split || {}).map(([k, v]) => [k, Math.round(Number(v) / Math.max(1, c.splitPx || 1) * 1e6)])),
  ...Object.fromEntries((c.ops || []).map((/** @type {number} */ v, /** @type {number} */ i) => [`op${i}`, Math.round(v)])) });   // the network's passes timed apart, as this phone runs them (engine/net-tune.js `timed`)
/** An export the page did not live to finish (it was closed, or the phone took the tab back): the photo's id and
 * name, once, if that photo is still here. A finished or refused export leaves no mark. */   // (`net`: the network was making it)
export function cutOff() {
  try {
    const m = JSON.parse(localStorage.getItem(MARK) || 'null');
    localStorage.removeItem(MARK);
    // cut off while the network was making it (the phone may have taken the tab back for the work it is): the
    // timings say so. What it had made is kept (export-kept.js), and the next export of it carries on from there.
    if (m?.net) note('save', 0, { net: 1, fell: 2 });
    sweep('', 3 * 864e5); staleBands();   // bands an export left behind days ago, and any of another format
    return m && store.photos().some((p) => p.id === m.id) ? /** @type {{ id: string, name: string }} */ (m) : null;
  } catch { return null; }
}

/** The engine's jobs for presets (engine/export.js `Job`): each file's long edge, output sharpening, and what its writer
 * is to be (files.js `Spec`: format, quality, colour space, the metadata carried from the camera's JPEG `head`, and
 * where it carries metadata, the line on how it was made by `way`). Today's export and the render graph's take the same.
 * @param {Preset[]} presets @param {boolean} wide @param {any} head @param {() => 'network' | 'classic' | 'faster'} way */
export function engineJobs(presets, wide, head, way) {
  return presets.map((x) => ({ long: x.long, sharpen: OUTPUT[x.sharpen || '']?.[x.amt || 'Standard'] || 0,
    file: (/** @type {number} */ w, /** @type {number} */ h) => ({ fmt: x.fmt, q: x.q, wide, kept: carry(head, x.meta, x.gps, w, h, wide), ...(x.meta === 'None' ? {} : { note: made(way(), x.q) }) }) }));
}
/** The open photo's camera JPEG head (its Exif, carried into the files), for `engineJobs`. */
export const headNow = async () => { const p = photo.current(); return p ? store.jpegHead(p.id) : null; };
/** The render graph's kept bands for an export it names by `key` (export-kept.js; every other export's cleared). @param {string} key */
export const keepGraph = (/** @type {string} */ key) => keep(`${BANDS}g${String(key).replace(/\W/g, '').slice(0, 24)}`);

/** An export given up by the owner (Cancel), told apart from one that failed. @param {any} err */
export const cancelled = (err) => err?.name === 'AbortError';

/** Saves the open photo for each preset: developed once, each file taking its own size from it. `progress` hears how
 * far along it is (0 to 1). `how.signal` gives it up: nothing is saved, and it rejects with an AbortError
 * (`cancelled`); `how.worker: false` does all its work on the page (engine/export.js `develop`).
 * The Export screen (ui/export) also says: `deliver: false` (the files are given back, not put in Downloads), `best:
 * false` (never by the network: Settings › Export › Classic), `tta` (1 or 4, in place of the presets' `ultra`),
 * `keepAwake: false` (no wake lock: `export.keepScreenOn` off) and `keepOnAbort` (a Pause: what was made is kept, so
 * the next export of it carries on from there).
 * @param {Preset[]} presets @param {(done: number) => void} progress
 * @param {{ signal?: AbortSignal, worker?: boolean, deliver?: boolean, best?: boolean, tta?: 1 | 4, keepAwake?: boolean, keepOnAbort?: boolean }} [how] */
export async function save(presets, progress, how = {}) {
  const p = photo.current(), big = photo.whole();
  if (!p || !big) throw new Error(photo.lost() ? photo.LOST : 'The full-size photo is still loading. Try again in a moment.');   // (lost: it will not come, so waiting is no use)
  const began = performance.now(), exporting = begin('export'), clock = /** @type {Record<string, any>} */ ({}), head = await store.jpegHead(p.id), saved = /** @type {{ file: string, width: number, height: number, bytes: number, blob: Blob }[]} */ ([]);
  const best = netOn() && how.best !== false, lock = how.keepAwake === false ? null : await /** @type {any} */ (navigator).wakeLock?.request('screen').catch(() => null);   // the screen kept awake: a phone that sleeps takes the tab back
  try { localStorage.setItem(MARK, JSON.stringify({ id: p.id, name: p.name, net: best })); } catch { /* a private window */ }
  try { await photo.alone(async () => {   // the engine to itself: no frame of the dial's between the bands
    try { releaseViews(); } catch { /* never drawn here (a batch from the new Library): nothing to let go */ }   // reclaim 100 %/Starfish zoom GPU views + cached tiles (~120-170 MB) before full-size export
    const wide = presets.some((x) => x.space === 'Display P3'), ultra = best && !p.plain && (how.tta ? how.tta === 4 : presets.some((x) => x.ultra));   // Display P3 + optional 4x D4 TTA
    await photo.settle({ wide });
    // each file as plain data (engine/files.js `Spec`), so it can be written on the export's own thread
    // and, where it carries metadata, the line on how it was made (the way known once the GPU's view is: `clock.net`)
    const way = () => (clock.net ? 'network' : !photo.current()?.plain && pref('photos.demosaic') === 'faster' ? 'faster' : 'classic');
    const jobsOf = () => engineJobs(presets, wide, head, way);
    const run = { signal: how.signal, worker: how.worker, encode: photo.jpegBand, tta: ultra ? 4 : 1, ops: best && Date.now() - (Number(localStorage.getItem(OPS)) || 0) > 7 * 86_400_000 };   // the network's passes are timed apart once a week
    const step = (/** @type {number} */ d) => { if (photo.whole() !== big) throw new Error('The photo was closed.'); progress(d); };
    // By the network where it is on (Settings > Photos > Editor), and then by nothing else: where it cannot run the
    // export is refused (engine/export.js `NoBest`). Its bands are kept as they are made, so one that stops (here,
    // or with the tab) carries on from there: at once, once, and after that at the next Save.
    const held = best && !p.plain ? await keyNow(true, wide, ultra).then(keep).catch(() => null) : null;
    let files;
    try { for (let tries = 0; ; tries++) {
      try { files = await develop(big, jobsOf(), step, clock, best, { ...run, keep: held }); break; }
      catch (err) {
        if (cancelled(err)) { if (!how.keepOnAbort) await held?.clear(); throw err; }   // given up by the owner: nothing of it is kept (paused: all of it)
        if (!held || /** @type {any} */ (err)?.name === 'NoBest' || photo.whole() !== big) throw err;
        if (tries >= 1) throw new Error(`The export stopped (${/** @type {any} */ (err)?.message || err}). What was made is kept: Save carries on from there.`);
        for (const k of Object.keys(clock)) delete clock[k];
        clock.again = 1;
      }
    } } finally { await photo.settle().catch(() => {}); }   // the screen's own colours again (a wide one's too, after an sRGB file), whatever became of the export
    await held?.clear();
    for (const [k, r] of files.entries()) { if (how.deliver !== false) download(r.blob, presets[k].file); saved.push({ file: presets[k].file, width: r.width, height: r.height, bytes: r.blob.size, blob: r.blob }); }
  }); } finally { lock?.release?.().catch(() => {}); try { localStorage.removeItem(MARK); } catch { /* nothing was kept */ } }   // it ended, well or not, with the page alive
  if (clock.ops) try { localStorage.setItem(OPS, String(Date.now())); } catch { /* a private window */ }
  Object.assign(helped, { cpu: clock.cpu || 0, parts: clock.parts || 0 });
  const tta = best && !p.plain && (how.tta ? how.tta === 4 : presets.some((x) => x.ultra)) ? 4 : 1, savedPx = saved.reduce((n, f) => n + f.width * f.height, 0);
  exporting(saved.length ? 'done' : 'left'); note('save', performance.now() - began, { files: saved.length, px: clock.net ? Math.max(savedPx, big.width * big.height) : savedPx, bytes: saved.reduce((n, f) => n + f.bytes, 0), kinds: presets.map((x) => x.fmt.split(' ')[0]).join(' '), ...(clock.net ? { tta, wino: 2 } : {}), ...spent(clock), ...(clock.laid ? { laid: Math.round((100 * clock.laid) / (big.width * big.height)) } : {}) });   // laid: what the network was given, of the photo (100: no more than the photo)
  return saved;
}

/** Opens a photo to export it, as from the Library, and waits for its own pixels (up to two minutes). Rejects with an
 * AbortError when `signal` gives it up, and with 'not opened' when it did not open. @param {string} id @param {AbortSignal} [signal] */
export async function openFor(id, signal) {
  signal?.throwIfAborted();
  const whole = () => !!photo.whole() || (photo.pipeline() === 'graph' && !!photo.photo());   // (on the render graph: the graph photo, which makes its own full size)
  if (photo.current()?.id !== id || !whole()) await photo.open(id);
  for (let i = 0; i < 1200 && photo.current()?.id === id && photo.ready && !whole() && !photo.lost() && !signal?.aborted; i++) await new Promise((r) => setTimeout(r, 100));   // its own pixels follow the photo on screen
  signal?.throwIfAborted();
  const p = photo.current();
  if (p?.id !== id || !whole()) throw new Error(photo.lost() ? photo.LOST : 'not opened');
  return p;
}

/** Exports many photos, one after another, each as it is edited, with the files the Export board has on: each is
 * opened as from the Library, developed from its own pixels and saved to Downloads. The screen is kept awake
 * while it runs (a phone that sleeps stops the page). `step(k, n, part)` as it goes: photos done, of how many, and
 * how far along the one in hand is. The photo that was open is opened again at the end. Returns how many photos
 * and files were saved, and how many photos could not be. `signal` gives the rest up: the photo in hand saves
 * nothing, the photo that was open is opened again, and it rejects with an AbortError (`cancelled`) that carries
 * `done` and `files`, what was saved before.
 * @param {string[]} ids @param {(k: number, n: number, part: number) => void} step @param {AbortSignal} [signal] */
export async function saveMany(ids, step, signal) {
  const was = photo.current()?.id, list = presets(), lock = await /** @type {any} */ (navigator).wakeLock?.request('screen').catch(() => null);
  let done = 0, files = 0, bad = 0, stopped = /** @type {any} */ (null);
  try {
    for (const [k, id] of ids.entries()) {
      step(k, ids.length, 0);
      try {
        const p = await openFor(id, signal);
        // at the size the Export board says (shown.js)
        files += (await save(jobs(list, p.name, outSize() || photo.shape(), await day()), (d) => step(k, ids.length, d), { signal })).length; done++;
      } catch (err) { if (cancelled(err)) { stopped = err; break; } bad++; }
    }
  } finally { lock?.release?.().catch(() => {}); }
  if (!stopped) { step(ids.length, ids.length, 0); tick('done'); }
  if (was && was !== photo.current()?.id) await photo.open(was);
  if (stopped) throw Object.assign(stopped, { done, files });   // what was saved before it stopped, for the Library to say
  return { done, files, bad };
}
