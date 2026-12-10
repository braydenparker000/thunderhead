// @ts-check
// An export as it runs (docs/design/EDITOR-ARCHITECTURE.md §3.1 Export, §7.2): the photos one after another, each
// photo's files from one development (deps.js `exportOne`), each file saved where the owner chose as soon as it is made,
// so nothing made is lost to a reload. A file that fails says why and the rest carry on. Pause keeps what the engine had
// made of the photo in hand (app/export-kept.js bands) and Resume carries on from there, also after the page was
// reloaded or the phone took the tab back: the plan is kept in localStorage until the export ends. The screen is kept
// awake while it runs (`export.keepScreenOn`), asked again when the page is shown again. It lives at module level, so
// leaving the screen does not stop it; the screen draws it on each `change`.
import * as deps from './deps.js';
import { allJobs, count } from './recipes.js';
import * as left from '../../app/export-left.js';

/** @typedef {import('./recipes.js').Job} Job */
/** @typedef {import('./recipes.js').Recipe} Recipe */
/** @typedef {'waiting' | 'making' | 'done' | 'error' | 'stopped'} FileState */
/** @typedef {{ job: Job, state: FileState, why?: string, made?: import('./deps.js').Made, where?: string }} Row */
/** @typedef {{ kind: 'downloads' } | { kind: 'folder', handle: any, name: string }} Dest */
/** @typedef {{ photos: string[], recipes: string[], best: boolean, tta: 1 | 4, done: string[], at: number, total: number }} Kept */

const KEY = left.KEY;
export const events = new EventTarget();
/** @type {{ status: 'idle' | 'running' | 'paused' | 'done' | 'cancelled', rows: Row[], photos: string[], recipes: string[], best: boolean, tta: 1 | 4, dest: Dest, part: number, eta: number | null, began: number, ms: number, note: string, resumed: number }} */
export const run = { status: 'idle', rows: [], photos: [], recipes: [], best: true, tta: 1, dest: { kind: 'downloads' }, part: 0, eta: null, began: 0, ms: 0, note: '', resumed: 0 };
let stop = /** @type {AbortController | null} */ (null), pausing = false, lock = /** @type {any} */ (null);
const tell = () => events.dispatchEvent(new Event('change'));

/** What an export that stopped left (the page closed, the tab taken back), if its photos are still here. @returns {Kept | null} */
export function leftOff() { return run.status === 'running' || run.status === 'paused' ? null : left.leftOff(); }
/** Clears the saved resume plan and all kept OPFS export scratch bands. */
export function forget() { left.forget(); return deps.clearKept().catch(() => {}); }
const keepPlan = () => { try { localStorage.setItem(KEY, JSON.stringify({ photos: run.photos, recipes: run.recipes, best: run.best, tta: run.tta, done: run.rows.filter((r) => r.state === 'done').map((r) => r.job.key), at: Date.now(), total: run.rows.length })); } catch { /* full or private */ } };

/** The files done and of how many, the fraction of the whole export, and the ms left. */
export function figures() {
  const of = run.rows.length, done = run.rows.filter((r) => r.state === 'done' || r.state === 'error').length;
  const making = run.rows.filter((r) => r.state === 'making').length;
  return { of, done, frac: of ? Math.min(1, (done + making * run.part) / of) : 0, errors: run.rows.filter((r) => r.state === 'error').length, eta: run.eta };
}

export const MAX_RETAIN = 128 << 20;
/** Drops oldest retained blobs when total exceeds `limit`, always retaining at least the newest/protected file
 * (so a single >128 MB 40 MP 16-bit TIFF/PNG is never deleted right after encoding).
 * @param {Row[]} [rows] @param {Row | null} [keep] @param {number} [limit] */
export function trimRetained(rows = run.rows, keep = null, limit = MAX_RETAIN) {
  const held = rows.filter((r) => r.made?.blob);
  let total = 0;
  for (const row of held) total += /** @type {import('./deps.js').Made} */ (row.made).blob.size;
  const protect = keep?.made?.blob ? keep : held.at(-1) || null;
  for (const row of held) {
    if (total <= limit || row === protect) continue;
    total -= /** @type {import('./deps.js').Made} */ (row.made).blob.size;
    delete row.made;
  }
}

/** Starts an export of `recipes` over `photos` (ids, in order), saved to `dest`. `skip`: job keys made before (a resume).
 * @param {{ photos: import('./recipes.js').PhotoInfo[], recipes: Recipe[], dest: Dest, best: boolean, tta: 1 | 4, guess: number | null, skip?: string[] }} plan */
export async function start(plan) {
  if (run.status === 'running') return;
  const jobs = allJobs(plan.recipes, plan.photos, deps.extras()), skip = new Set(plan.skip || []), before = new Map(run.rows.map((r) => [r.job.key, r]));
  Object.assign(run, { status: 'running', photos: plan.photos.map((p) => p.id), recipes: plan.recipes.map((r) => r.id), best: plan.best, tta: plan.tta, dest: plan.dest,
    rows: jobs.map((job) => /** @type {Row} */ (skip.has(job.key) ? { where: 'before', ...before.get(job.key), job, state: 'done' } : { job, state: 'waiting' })), part: 0, eta: plan.guess, began: performance.now(), ms: 0, note: '', resumed: skip.size });
  keepPlan(); tell();
  await awake(true);
  const count0 = deps.countdown(plan.guess), leftOver = () => run.rows.filter((r) => r.state === 'waiting');
  for (const id of run.photos) {
    const mine = run.rows.filter((r) => r.job.photo === id && r.state === 'waiting');
    if (!mine.length) continue;
    stop = new AbortController(); pausing = false;
    for (const r of mine) r.state = 'making';
    run.part = 0; tell();
    const n0 = run.rows.filter((r) => r.state === 'done' || r.state === 'error').length;
    const delivered = new Set();
    /** @param {import('./deps.js').Made[]} list */
    const accept = async (list) => {
      for (const m of list) {
        if (delivered.has(m.job.key)) continue;
        delivered.add(m.job.key);
        const r = /** @type {Row | undefined} */ (mine.find((x) => x.job.key === m.job.key));
        if (!r) continue;
        try {
          r.where = await deliver(m);
          r.made = m;
          r.state = 'done';
          if (m.note) { r.why = m.note; run.note = m.note; }
          trimRetained(run.rows, r);
        } catch (err) {
          r.state = 'error';
          r.why = `Made but not saved: ${reason(err)}`;
          globalThis.dispatchEvent?.(new CustomEvent('th-fault', { detail: { where: 'save', err } }));
        }
      }
      keepPlan(); tell();
    };
    try {
      const made = await deps.exportOne(id, mine.map((r) => r.job), {
        signal: stop.signal, best: run.best, tta: run.tta, keepAwake: false, get keepOnAbort() { return pausing; },
        onPart: accept,
        onProgress: (d) => {
          const mineDone = mine.filter((r) => r.state === 'done' || r.state === 'error').length, makingNow = mine.length - mineDone;
          run.part = makingNow > 0 ? Math.max(0, Math.min(1, (d * mine.length - mineDone) / makingNow)) : 1;
          const f = figures();
          run.eta = count0((n0 + d * mine.length) / f.of, performance.now() - run.began);
          deps.progress(Math.round((n0 + d * mine.length) * 100) / 100, f.of, run.eta);
          tell();
        },
      });
      await accept(made);
      for (const r of mine) if (r.state === 'making') { r.state = 'error'; r.why = 'The engine gave no file for it.'; }
    } catch (err) {
      if (!deps.cancelled(err)) globalThis.dispatchEvent?.(new CustomEvent('th-fault', { detail: { where: 'export', err } }));   // (the phone's reports: th/report/watch.js)
      if (deps.cancelled(err)) { for (const r of mine) if (r.state === 'making') r.state = pausing ? 'waiting' : 'stopped'; break; }
      deps.noteRefusal(err);
      for (const r of mine) if (r.state === 'making') { r.state = 'error'; r.why = reason(err); }
    }
    keepPlan(); tell();
  }
  stop = null;
  run.ms = performance.now() - run.began;
  if (pausing) { run.status = 'paused'; await awake(false); tell(); return; }
  for (const r of leftOver()) r.state = 'stopped';
  const cancelledNow = run.rows.some((r) => r.state === 'stopped');
  const exported = run.photos.filter((id) => run.rows.some((r) => r.job.photo === id && r.state === 'done' && r.where !== 'before' || r.made && r.job.photo === id));
  await deps.markExported(exported);
  run.status = cancelledNow ? 'cancelled' : 'done';
  await forget(); await awake(false);
  if (!cancelledNow) deps.tick('done');
  const f = figures(); deps.progress(f.done, f.of, 0);
  tell();
}
/** Pause: the photo in hand stops, what the engine made of it is kept; Resume carries on. */
export function pause() { if (run.status !== 'running' || !stop) return; pausing = true; stop.abort(); }
/** Cancel: nothing more is made; files already saved stay, and all allocated OPFS band scratch files are cleaned up. */
export function cancel() {
  if (run.status === 'paused') {
    for (const r of run.rows) if (r.state === 'waiting') r.state = 'stopped';
    run.status = 'cancelled';
    const done = forget();
    tell();
    return done;
  }
  if (run.status !== 'running' || !stop) return;
  pausing = false; stop.abort();
}
/** Back to the recipes (a finished export's figures go; a paused export's kept bands are cleared). */
export function reset() {
  if (run.status === 'running') return;
  if (run.status === 'paused') void forget();
  Object.assign(run, { status: 'idle', rows: [], part: 0, eta: null, note: '' });
  tell();
}

/** Saves one file where the owner chose, and its XMP sidecar beside it where its recipe asks for one; says where.
 * @param {import('./deps.js').Made} m */
async function deliver(m) {
  const side = await sidecar(m);
  if (run.dest.kind === 'folder') {
    await deps.toFolder(run.dest.handle, m.job.folder, m.job.file, m.blob);
    if (side) await deps.toFolder(run.dest.handle, m.job.folder, side.name, side.blob);
    return `${run.dest.name}${m.job.folder ? `/${m.job.folder}` : ''}`;
  }
  deps.download(m.blob, m.job.file);
  if (side) deps.download(side.blob, side.name);
  return 'Downloads';
}
/** The photo's edit as an XMP sidecar named after the file (`DSCF0001.jpg` → `DSCF0001.xmp`), when the file's recipe
 * has "XMP sidecar" on (Settings › Export recipes); null otherwise or when the edit cannot be read.
 * @param {import('./deps.js').Made} m @returns {Promise<{ name: string, blob: Blob } | null>} */
export async function sidecar(m) {
  const r = /** @type {any[]} */ (deps.setting('export.recipes') || []).find((x) => x.id === m.job.recipe);
  if (!r?.sidecar) return null;
  try {
    const [{ editOf }, { editToXmp }, { metaContext }, { iptcMetaFor }] = await Promise.all([
      import('../../app/doc/match.js'), import('../../app/doc/xmp-map.js'), import('../../app/save.js'), import('../../../lab/engine/xmp-meta.js'),
    ]);
    const ctx = m.metaCtx || metaContext(m.job.photo), meta = iptcMetaFor(ctx.photo, r.metadata, ctx.defaults);
    return { name: `${m.job.file.replace(/\.[^.]+$/, '')}.xmp`, blob: new Blob([editToXmp(m.edit || await editOf(m.job.photo), { meta })], { type: 'application/rdf+xml' }) };
  } catch (err) { console.warn('xmp sidecar not made', err); return null; }
}
/** Saves every made file again (the done view's Save): to Downloads, or to a folder. @param {Dest} dest */
export async function saveAgain(dest) {
  let n = 0;
  for (const r of run.rows) if (r.made) { if (dest.kind === 'folder') await deps.toFolder(dest.handle, r.job.folder, r.job.file, r.made.blob); else deps.download(r.made.blob, r.job.file); n++; }
  return `${count(n, 'file')} saved to ${dest.kind === 'folder' ? dest.name : 'Downloads'}`;
}
/** @param {any} err */
const reason = (err) => String(err?.message || err || 'unknown').replace(/^Error: /, '').slice(0, 240);

/** The screen kept on while it runs (`export.keepScreenOn`); a lock the browser let go when the page was hidden is
 * asked for again when it is shown. @param {boolean} on */
async function awake(on) {
  if (!on || !deps.setting('export.keepScreenOn')) { const l = lock; lock = null; await l?.release?.().catch(() => {}); return; }
  if (lock && !lock.released) return;
  lock = await /** @type {any} */ (navigator).wakeLock?.request('screen').catch(() => null);
}
globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && run.status === 'running') void awake(true); });
