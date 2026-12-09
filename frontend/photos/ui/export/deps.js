// @ts-check
// The Export screen's one door to the rest of the editor (docs/design/EDITOR-ARCHITECTURE.md §7.2): settings, the
// router and shell, the Library's store, the open photo, and the export itself. `exportPhoto(photo, edit, jobs, how)`
// is written against §7.2: where the render graph's export exists (`/lab/engine/graph/export.js`) and
// `render.pipeline` is not 'classic', it is that; otherwise today's path (app/save.js `save`, one development per
// colour space and way, the files given back rather than downloaded). Nothing else in ui/export knows which ran.
import { setting, set, watch, ready } from '../../app/settings.js';
import { go, back, overlay, registerScreen, current } from '../../app/router.js';
import { emit } from '../../app/bus.js';
import * as store from '../../app/store.js';
import * as save from '../../app/save.js';
import { jpegBand } from '../../app/decoder.js';
import { estimate, countdown, about, left } from '../../app/eta.js';
import { kept, note } from '../../app/timings.js';
import { tick } from '../../app/haptic.js';
import { outSize } from '../../app/shown.js';
import { topbar } from '../shell/topbar.js';
import { confirmSheet } from '../shell/sheet.js';
import { edgeDrag } from '../motion/edge.js';
import { recipePage } from '../settings/recipes.js';
import { toggle, segmented } from '../settings/rows.js';
import { groups, toPreset } from './recipes.js';

export { setting, set, watch, ready, go, back, overlay, registerScreen, current, topbar, confirmSheet, edgeDrag, recipePage, toggle, segmented, about, left, countdown, tick };
/** @typedef {import('./recipes.js').Job} Job */
/** @typedef {import('./recipes.js').PhotoInfo} PhotoInfo */
/** A file made: its job, its bytes and its real size. @typedef {{ job: Job, blob: Blob, width: number, height: number }} Made */
/** @typedef {{ signal?: AbortSignal, onProgress?: (done: number) => void, best?: boolean, tta?: 1 | 4, keepAwake?: boolean, keepOnAbort?: boolean }} How */

const session = () => import('../../app/session.js');   // (the open photo; another package is moving it onto documents)

/** A private value of the screen's (`export.*`), or `d`. @param {string} key @param {any} d */
export const mine = (key, d) => { try { return setting(key) ?? d; } catch { return d; } };
/** The old extras (recipes.js `Extra`), by recipe id: read only, for recipes saved before they were kept on the recipe. @returns {Record<string, any>} */
export const extras = () => mine('export.extra', {});

/** Which pipeline draws (§9.1: the graph unless the owner chose the classic paths). */
export const pipeline = () => { try { return setting('render.pipeline') === 'classic' ? 'classic' : 'graph'; } catch { return 'graph'; } };
let graphMod = /** @type {Promise<any> | null} */ (null);
/** The render graph's export where it exists and the pipeline is the graph's, else null. */
export async function graphExport() {
  if (pipeline() === 'classic') return null;
  graphMod ||= import(['/lab/engine/graph', 'export.js'].join('/')).catch(() => null);
  const m = await graphMod;
  return m && typeof m.exportPhoto === 'function' ? m : null;
}
/** The open photo on the graph and its edit document, waited for a little (the graph makes it when first asked), or
 * null where there is none (a JPEG or a stack has none yet; the session not yet on documents). */
async function graphTarget() {
  const s = /** @type {any} */ (await session()), E = /** @type {any} */ (await import('../../app/session/edit.js').catch(() => null));
  if (typeof s.photo !== 'function' || typeof E?.edit !== 'function' || s.current()?.plain || s.pipeline?.() === 'classic') return null;   // (a photo the graph could not draw is exported the classic way too)
  for (let i = 0; i < 300; i++) { const p = s.photo(), e = E.edit(); if (p && e) return { photo: p, edit: e }; await new Promise((r) => setTimeout(r, 100)); }
  return null;
}
/** Which way the next export of the open photo runs, for the fine print: 'graph' or 'today'. */
export const way = async () => ((await graphExport()) && (await graphTarget()) ? 'graph' : 'today');

/** Exports one photo (§7.2): every job's file, given back (not yet saved anywhere). `photo` and `edit` are the graph's
 * PhotoGraph and edit document; with either missing (or the classic pipeline, or no graph export in this build) today's
 * path develops the open photo, as on screen. Jobs one development cannot make together (another colour space, method
 * or Ultra) are made in turn. Starfish where it cannot run rejects with NoBest: nothing is made another way.
 * @param {any} photo @param {any} edit @param {Job[]} jobs @param {How} [how] @returns {Promise<Made[]>} */
export async function exportPhoto(photo, edit, jobs, how = {}) {
  const g = photo && edit ? await graphExport() : null, parts = groups(jobs, { best: how.best !== false, tta: how.tta || 1 }), out = /** @type {Made[]} */ ([]);
  const head = g ? await save.headNow() : null;
  let doneBefore = 0;
  for (const part of parts) {
    const share = part.jobs.length / jobs.length, step = (/** @type {number} */ d) => how.onProgress?.(doneBefore + d * share), presets = part.jobs.map(toPreset);
    let files;
    if (g) {
      const gh = { tier: part.best ? 'best' : 'full', tta: part.tta, space: part.space, signal: how.signal, progress: step }, clock = /** @type {Record<string, any>} */ ({}), began = performance.now();
      const held = await g.exportKey(photo, edit, gh).then(save.keepGraph).catch(() => null);
      // as today's export (app/save.js `save`): JPEGs by the decoder thread's encoder, the timings kept (the Export board's estimate reads them)
      const metaCtx = save.metaContext(part.jobs[0]?.photo);
      try { files = await g.exportPhoto(photo, edit, save.engineJobs(presets, part.space === 'display-p3', head, () => (part.best ? 'network' : 'classic'), metaCtx), { ...gh, keep: held, encode: jpegBand, clock }); }
      catch (err) { if (!(save.cancelled(err) && how.keepOnAbort)) await held?.clear(); throw err; }
      await held?.clear();
      // Ultra HDR JPEG: enabled globally via Settings › Export › HDR or per-recipe `hdr: true`
      const hdrDef = setting('export.hdr') === true;
      if (hdrDef || presets.some((p) => p.hdr === true)) files = await (await import('../../app/hdr.js')).ultraFiles(photo, edit, files, presets, part.space, hdrDef);
      const px = files.reduce((/** @type {number} */ n, /** @type {any} */ f) => n + f.width * f.height, 0), [pw, ph] = photo.size(edit, 0);
      note('save', performance.now() - began, { files: files.length, px: part.best ? Math.max(px, pw * ph) : px, bytes: files.reduce((/** @type {number} */ n, /** @type {any} */ f) => n + f.blob.size, 0),
        kinds: presets.map((x) => x.fmt.split(' ')[0]).join(' '), graph: 1, ...save.spent(clock), ...(part.best ? { net: 1, tta: part.tta } : {}) });
    } else {
      files = await save.save(presets, step, { signal: how.signal, deliver: false, best: part.best, tta: part.tta, keepAwake: how.keepAwake, get keepOnAbort() { return !!how.keepOnAbort; } });
    }
    files.forEach((/** @type {any} */ f, /** @type {number} */ i) => out.push({ job: part.jobs[i], blob: f.blob, width: f.width, height: f.height }));
    doneBefore += share;
  }
  return out;
}
/** Opens the photo `id` (when it is not the open one) and exports its jobs, by the graph where it can. @param {string} id @param {Job[]} jobs @param {How} how */
export async function exportOne(id, jobs, how) {
  await save.openFor(id, how.signal);
  const t = (await graphExport()) ? await graphTarget() : null;
  return exportPhoto(t?.photo || null, t?.edit || null, jobs, how);
}
/** Opens a photo again (the one that was open before a batch). @param {string} id */
export const reopen = (id) => save.openFor(id).then(() => {}, () => {});
/** How much of the open photo's export is made already (0 to 1): an export that stopped carries on from there. @param {{ wide?: boolean, ultra?: boolean }} o */
export const madeAlready = (o) => save.madeAlready(o).catch(() => 0);
/** An export given up (Cancel or Pause). @param {any} e */
export const cancelled = (e) => save.cancelled(e);

const day = (/** @type {number | undefined} */ t) => (t ? new Date(t).toISOString().slice(0, 10) : '');
/** What the export starts from for each photo: 'open' is the editor's (its cropped size); ids are the Library's.
 * @param {string[] | 'open'} photos @returns {Promise<PhotoInfo[]>} */
export async function photoInfos(photos) {
  const s = await session(), open = s.current(), all = store.photos();
  const ids = photos === 'open' ? (open ? [open.id] : []) : photos;
  return ids.map((id) => {
    const p = /** @type {any} */ (all.find((x) => x.id === id)), here = open?.id === id;
    const [w, h] = here ? (outSize() || s.shape()) : p?.meta?.w ? [p.meta.w, p.meta.h] : [7725, 5151];
    return { id, name: p?.name || (here ? open.name : 'photo'), w, h, rating: p?.rating || 0, taken: day(p?.taken) };
  }).filter((p) => p.name);
}
/** The open photo, if any, and whether it is a plain JPEG. */
export const openPhoto = async () => { const c = (await session()).current(); return c ? { id: c.id, name: c.name, plain: !!c.plain } : null; };
/** A photo's tile for the progress list. @param {string} id */
export const thumb = (id) => store.urlNow(id);
/** The Library's `exported` mark on each photo (app/store.js `exported`: when it was last exported). @param {string[]} ids */
export const markExported = (ids) => (ids.length ? store.updateMany(ids.map((id) => [id, { exported: Date.now() }])).catch(() => {}) : Promise.resolve());

/** The detail an export is made with (§5.2 `export.method`, `export.tta`, `render.starfish`): 'full' | 'starfish' | 'ultra'. */
export const detail = () => (setting('export.method') === 'classic' ? 'full' : setting('export.tta') === 4 ? 'ultra' : 'starfish');
/** @param {'full' | 'starfish' | 'ultra'} d */
export async function setDetail(d) { await set('export.method', d === 'full' ? 'classic' : 'best'); await set('export.tta', d === 'ultra' ? 4 : 1); }
/** Whether Starfish can make this export, and if not why, in the engine's words where it gave them (`NoBest`). */
export async function starfish() {
  const p = await openPhoto(), last = mine('export.noBest', null);
  if (setting('render.starfish') === 'off') return { can: false, why: 'Starfish is off in Settings › Rendering.' };
  if (save.netWhy() !== 'on') return { can: false, why: 'Starfish is off in this browser’s Photos settings.' };
  if (p?.plain) return { can: false, why: 'Starfish works on RAW files; this photo is a JPEG, so it is made at full detail.' };
  if (last?.why && Date.now() - last.at < 7 * 864e5) return { can: true, why: `Last time it could not run here: ${last.why}.` };
  return { can: true, why: '' };
}
/** Keeps the engine's reason when Starfish was refused, for the screen to say next time. @param {any} err */
export function noteRefusal(err) {
  if (err?.name !== 'NoBest') return;
  const why = /\(([^)]+)\)/.exec(String(err.message))?.[1] || String(err.message);
  set('export.noBest', { why: why.slice(0, 200), at: Date.now() }).catch(() => {});
}
/** About how many ms an export of `px` output pixels takes on this phone, by the way asked, or null where it has not
 * made one so. `sensorPx`: Starfish develops the whole sensor whatever the file's size. @param {number} px @param {boolean} best @param {1 | 4} tta @param {number} [sensorPx] */
export function etaMs(px, best, tta, sensorPx = 0) { const e = estimate(/** @type {any} */ (kept()), best, best ? Math.max(px, sensorPx) : px); return e === null ? null : e * (best ? tta : 1); }
/** Free room in the browser's storage, in bytes, or null where it does not say. */
export async function room() { try { const e = await navigator.storage.estimate(); return e.quota ? e.quota - (e.usage || 0) : null; } catch { return null; } }

/** The progress every package may hear (§7.2). @param {number} done @param {number} of @param {number | null} eta */
export const progress = (done, of, eta) => emit('export:progress', { done, of, eta });

// ---- where the files go ----
/** @param {Blob} blob @param {string} name */
export function download(blob, name) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Whether this browser lets a page write into a folder the owner picks. */
export const canPickFolder = () => typeof (/** @type {any} */ (window).showDirectoryPicker) === 'function';
const DB = 'th-editor-export';
const kv = (/** @type {'get' | 'put'} */ op, /** @type {any} */ v = null) => new Promise((res) => {
  try {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const t = r.result.transaction('kv', op === 'get' ? 'readonly' : 'readwrite').objectStore('kv'), q = op === 'get' ? t.get('folder') : t.put(v, 'folder'); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); };
    r.onerror = () => res(null);
  } catch { res(null); }
});
/** The folder chosen last time (a handle the browser keeps), or null. @returns {Promise<any>} */
export const savedFolder = () => (canPickFolder() ? kv('get') : Promise.resolve(null));
/** Asks for a folder (inside a tap) and remembers it. @returns {Promise<any>} */
export async function pickFolder() {
  const d = await /** @type {any} */ (window).showDirectoryPicker({ id: 'th-export', mode: 'readwrite', startIn: 'pictures' });
  await kv('put', d);
  return d;
}
/** Whether the folder may be written now; asks (inside a tap) when it must. @param {any} d */
export async function mayWrite(d) {
  try { const o = { mode: 'readwrite' }; return (await d.queryPermission(o)) === 'granted' || (await d.requestPermission(o)) === 'granted'; } catch { return false; }
}
/** Writes a file into the folder, in its subfolder. @param {any} d @param {string} sub @param {string} name @param {Blob} blob */
export async function toFolder(d, sub, name, blob) {
  const dir = sub ? await d.getDirectoryHandle(sub, { create: true }) : d;
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(blob); await w.close();
}
/** Files for the share sheet, where the phone takes them. @param {Made[]} made */
export function shareable(made) {
  const files = made.map((m) => new File([m.blob], m.job.file, { type: m.blob.type || 'application/octet-stream' }));
  try { return files.length && navigator.canShare?.({ files }) ? files : null; } catch { return null; }
}
