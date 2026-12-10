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
import { BASELINE_EV } from '../../app/session/values.js';
import { hashOf } from '../../app/doc/paths.js';
import { frame, isNone } from '/lab/engine/crop.js';
import { find as findExif } from '/lab/engine/exif.js';
import { topbar } from '../shell/topbar.js';
import { confirmSheet } from '../shell/sheet.js';
import { edgeDrag } from '../motion/edge.js';
import { recipePage } from '../settings/recipes.js';
import { toggle, segmented } from '../settings/rows.js';
import { extraFor, groups, sizeMode, sizeOf, toPreset } from './recipes.js';

export { setting, set, watch, ready, go, back, overlay, registerScreen, current, topbar, confirmSheet, edgeDrag, recipePage, toggle, segmented, about, left, countdown, tick };
/** @typedef {import('./recipes.js').Job} Job */
/** @typedef {import('./recipes.js').PhotoInfo} PhotoInfo */
/** A file made: its job, its bytes and its real size (plus optional snapshotted edit/metaCtx and HDR status/note).
 * @typedef {{ job: Job, blob: Blob, width: number, height: number, edit?: any, metaCtx?: any, hdr?: boolean, note?: string }} Made */
/** @typedef {{ signal?: AbortSignal, onProgress?: (done: number) => void, onPart?: (made: Made[]) => void | Promise<void>, best?: boolean, tta?: 1 | 4, keepAwake?: boolean, keepOnAbort?: boolean, photoId?: string, head?: Uint8Array | null, metaCtx?: any }} How */

const session = () => import('../../app/session.js');   // (the open photo; never mutated by background export)
const NODES = ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output'];
const CELL = 3;
let scopeIds = /** @type {string[] | null} */ (null);
let keepingBlocks = false;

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
/** The open photo on the graph and its edit document, waited for a little, or null where there is none. */
async function graphTarget() {
  const s = /** @type {any} */ (await session()), E = /** @type {any} */ (await import('../../app/session/edit.js').catch(() => null));
  if (typeof s.photo !== 'function' || typeof E?.edit !== 'function' || s.pipeline?.() === 'classic') return null;
  for (let i = 0; i < 300; i++) { const p = s.photo(), e = E.edit(); if (p && e) return { photo: p, edit: e }; await new Promise((r) => setTimeout(r, 100)); }
  return null;
}
/** Which way the next export runs, for the fine print: 'graph' or 'today'. */
export async function way() {
  if (!(await graphExport())) return 'today';
  if (scopeIds?.length) {
    const GP = await import('../../app/session/graph.js').catch(() => null);
    const all = store.photos();
    if (scopeIds.some((id) => { const k = all.find((x) => x.id === id)?.kind || 'raf'; return GP?.pipelineFor(id, k) !== 'classic'; })) return 'graph';
    return 'today';
  }
  return (await graphTarget()) ? 'graph' : 'today';
}

/** Output dimensions of a photo of upright size `w × h` after its saved crop & rotation `geo`
 * (same rounding as app/shown.js `outSize` and engine/warp.js `geometry`).
 * @param {number} w @param {number} h @param {import('/lab/engine/crop.js').Crop | null | undefined} geo @returns {[number, number]} */
export function croppedSize(w, h, geo) {
  if (!geo || isNone(geo)) return [w, h];
  const c = frame(geo, w, h), whole = (/** @type {number} */ v) => Math.max(8 * CELL, Math.round(v / CELL) * CELL);
  return [whole(c.ow), whole(c.oh)];
}

/** Reads JPEG SOF dimensions and EXIF Orientation (5..8 = 90°/270° rotated) from a JPEG head buffer.
 * @param {Uint8Array | null | undefined} head @returns {{ w: number, h: number, rotated: boolean }} */
export function headDims(head) {
  let w = 0, h = 0, rotated = false;
  if (!head || head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return { w, h, rotated };
  try {
    const t = findExif(head);
    if (t && t.length >= 14) {
      const v = new DataView(t.buffer, t.byteOffset, t.byteLength), le = v.getUint16(0) === 0x4949, at = v.getUint32(4, le);
      if (at + 2 <= v.byteLength) {
        for (let k = 0, n = Math.min(v.getUint16(at, le), 128); k < n; k++) {
          const p = at + 2 + k * 12;
          if (p + 12 > v.byteLength) break;
          if (v.getUint16(p, le) === 0x0112) { const ori = v.getUint16(p + 8, le); rotated = ori >= 5 && ori <= 8; break; }
        }
      }
    }
  } catch { /* broken Exif */ }
  for (let i = 2; i + 8 < head.length && head[i] === 0xff;) {
    while (i + 1 < head.length && head[i + 1] === 0xff) i++;
    const m = head[i + 1];
    if (m === 0xda || m === 0xd9) break;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    const len = (head[i + 2] << 8) | head[i + 3];
    if (len < 2 || i + 2 + len > head.length) break;
    if (m >= 0xc0 && m <= 0xc3 && i + 9 <= head.length) { h = (head[i + 5] << 8) | head[i + 6]; w = (head[i + 7] << 8) | head[i + 8]; break; }
    i += 2 + len;
  }
  return { w, h, rotated };
}

/** Gates Ultra HDR JPEG generation cleanly: only applies on non-plain render-graph exports, and attaches plain
 * fallback notes (never silently mislabeling or corrupting output) when requested on classic or JPEG photos.
 * @param {import('../../app/save.js').Preset[]} presets @param {{ isGraph: boolean, isPlain: boolean, hdrDef: boolean }} o */
export function ultraHdrGate(presets, o) {
  const can = o.isGraph && !o.isPlain;
  const notes = /** @type {(string | undefined)[]} */ ([]);
  let wantAny = false;
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i], want = /^JPEG/.test(p.fmt) && (typeof p.hdr === 'boolean' ? p.hdr : o.hdrDef);
    if (want) wantAny = true;
    notes[i] = want && !can
      ? (o.isPlain ? 'Saved as standard JPEG (Ultra HDR requires RAW).' : 'Saved as standard JPEG (Ultra HDR requires the render graph).')
      : undefined;
  }
  return { applyHdr: can && wantAny, wantAny, notes };
}

/** Reconciles `pct`/`short`/`mp`/`fit` preset long edges against the actual developed `[sw, sh]` dimensions.
 * @param {Job[]} jobs @param {import('../../app/save.js').Preset[]} presets @param {number} sw @param {number} sh */
function reconcilePresets(jobs, presets, sw, sh) {
  if (!(sw > 0 && sh > 0)) return presets;
  const allRec = /** @type {import('./recipes.js').Recipe[] | null} */ (mine('export.recipes', null));
  if (!Array.isArray(allRec) || !allRec.length) return presets;
  const xs = extras();
  return presets.map((p, i) => {
    const r = allRec.find((x) => x.id === jobs[i]?.recipe);
    if (!r) return p;
    const x = extraFor(r, xs[r.id]), m = sizeMode(r, x);
    if (m === 'pct' || m === 'short' || m === 'mp' || m === 'fit') return { ...p, long: sizeOf(r, x, sw, sh).long };
    return p;
  });
}

/** Exports one photo (§7.2): every job's file, given back (not yet saved anywhere). `photo` is a PhotoGraph, an
 * isolated classic target (`openClassicExport`), or null (direct legacy fallback). Jobs one development cannot make
 * together (another colour space, method or Ultra) are made in turn; each group uses its own scoped OPFS band folder
 * and streams finished files via `how.onPart` so a later pause/fail never drops earlier groups' blobs.
 * @param {any} photo @param {any} edit @param {Job[]} jobs @param {How} [how] @returns {Promise<Made[]>} */
export async function exportPhoto(photo, edit, jobs, how = {}) {
  const isClassicTarget = photo?.kind === 'classic';
  const g = photo && edit && !isClassicTarget ? await graphExport() : null;
  const photoId = how.photoId || jobs[0]?.photo || (typeof photo?.id === 'string' ? photo.id.replace(/^export:/, '') : '');
  const isPlain = isClassicTarget ? !!photo.plain : !!photo?.meta?.picture;
  const parts = groups(jobs, { best: isPlain ? false : how.best !== false, tta: isPlain ? 1 : how.tta || 1 });
  const out = /** @type {Made[]} */ ([]);
  const head = how.head !== undefined ? how.head : (g || isClassicTarget ? await save.headNow(photoId) : null);
  const metaBase = how.metaCtx || { ...save.metaContext(photoId), ...(edit ? { edit, plain: isPlain } : {}) };
  const hdrDef = (() => { try { return setting('export.hdr') === true; } catch { return false; } })();
  const editHash = edit ? hashOf(edit) : '';
  let doneBefore = 0;
  for (const part of parts) {
    const share = part.jobs.length / jobs.length, step = (/** @type {number} */ d) => how.onProgress?.(doneBefore + d * share);
    let presets = part.jobs.map(toPreset);
    const gate = ultraHdrGate(presets, { isGraph: !!g, isPlain, hdrDef });
    let files;
    if (g) {
      const [pw, ph] = photo.size(edit, 0);
      presets = reconcilePresets(part.jobs, presets, pw, ph);
      const gh = { tier: part.best ? 'best' : 'full', tta: part.tta, space: part.space, signal: how.signal, progress: step }, clock = /** @type {Record<string, any>} */ ({}), began = performance.now();
      const held = await g.exportKey(photo, edit, gh)
        .then((/** @type {string} */ k) => save.keepGraph(k, { photoId, space: part.space, tier: gh.tier, tta: gh.tta, height: ph, editHash }))
        .catch(() => null);
      // as today's export (app/save.js `save`): JPEGs by the decoder thread's encoder, the timings kept (the Export board's estimate reads them)
      try { files = await g.exportPhoto(photo, edit, save.engineJobs(presets, part.space === 'display-p3', head, () => (part.best ? 'network' : 'classic'), metaBase), { ...gh, keep: held, encode: jpegBand, clock }); }
      catch (err) { if (!(save.cancelled(err) && how.keepOnAbort)) await held?.clear(); throw err; }
      await held?.clear();
      if (gate.applyHdr) files = await (await import('../../app/hdr.js')).ultraFiles(photo, edit, files, presets, part.space, hdrDef);
      const px = files.reduce((/** @type {number} */ n, /** @type {any} */ f) => n + f.width * f.height, 0);
      note('save', performance.now() - began, { files: files.length, px: part.best ? Math.max(px, pw * ph) : px, bytes: files.reduce((/** @type {number} */ n, /** @type {any} */ f) => n + f.blob.size, 0),
        kinds: presets.map((x) => x.fmt.split(' ')[0]).join(' '), graph: 1, ...save.spent(clock), ...(part.best ? { net: 1, tta: part.tta } : {}) });
    } else if (isClassicTarget) {
      presets = reconcilePresets(part.jobs, presets, photo.width, photo.height).map((p) => (p.hdr ? { ...p, hdr: false } : p));
      files = await photo.runPart(presets, step, { signal: how.signal, best: part.best, tta: part.tta, get keepOnAbort() { return !!how.keepOnAbort; } });
    } else {
      const safePresets = presets.map((p) => (p.hdr ? { ...p, hdr: false } : p));
      files = await save.save(safePresets, step, { signal: how.signal, deliver: false, best: part.best, tta: part.tta, keepAwake: how.keepAwake, get keepOnAbort() { return !!how.keepOnAbort; } });
    }
    const partOut = files.map((/** @type {any} */ f, /** @type {number} */ i) => /** @type {Made} */ ({
      job: part.jobs[i], blob: f.blob, width: f.width, height: f.height,
      ...(edit ? { edit } : {}), ...(metaBase ? { metaCtx: metaBase } : {}),
      ...(gate.applyHdr && /^JPEG/.test(presets[i].fmt) && (typeof presets[i].hdr === 'boolean' ? presets[i].hdr : hdrDef) ? { hdr: true } : {}),
      ...(gate.notes[i] ? { hdr: false, note: gate.notes[i] } : {}),
    }));
    out.push(...partOut);
    await how.onPart?.(partOut);
    doneBefore += share;
  }
  return out;
}

/** Loads an isolated edit snapshot for `id`: the live open edit if `id` is currently open, else its stored document.
 * @param {string} id */
async function snapshotEdit(id) {
  const O = await import('../../app/doc/open.js').catch(() => null), cur = O?.current?.();
  if (cur?.photo === id && cur.edit) return { edit: await save.hydrateEdit(id, cur.edit), fresh: false };
  const { loadDocAndKind } = await import('../../app/doc/store.js');
  const loaded = await loadDocAndKind(id), v = loaded.doc.variants.find((x) => x.id === loaded.doc.current) || loaded.doc.variants[0];
  return { edit: await save.hydrateEdit(id, v.edit), fresh: loaded.fresh };
}

/** Opens an isolated PhotoGraph under `export:${id}` without touching `session.js` or the Editor's active photo.
 * @param {string} id @param {any} rec @param {any} edit @param {boolean} fresh @param {AbortSignal | undefined} signal */
async function openIsolatedGraph(id, rec, edit, fresh, signal) {
  signal?.throwIfAborted();
  await Promise.all(NODES.map((n) => import(`/lab/engine/graph/nodes/${n}.js`)));
  if (!keepingBlocks && !(/** @type {any} */ (globalThis).thFlip?.noBlocks)) {
    keepingBlocks = true;
    await Promise.all([import(['/lab/engine/graph/nodes', 'scene.js'].join('/')), import(['/lab/engine/graph/nodes', 'block-store.js'].join('/'))])
      .then(([S, B]) => S.keepBlocks(B.blockStore())).catch(() => {});
  }
  const [G, sp, { loadKept }, { frame, stackFrame, pictureFrame }, keptLooks, { profileFor }, sess] = await Promise.all([
    import(['/lab/engine/graph', 'index.js'].join('/')),
    import(['/lab/engine/graph/nodes', 'sensor-photo.js'].join('/')),
    import('../../app/copy-kept.js'),
    import('../../app/decoder.js'),
    import('../../app/looks.js'),
    import('../../app/recipe-map.js'),
    session(),
  ]);
  signal?.throwIfAborted();
  const isStack = rec?.kind === 'stack', isJpeg = rec?.kind === 'jpeg', graphId = `export:${id}`;
  const push = edit?.process?.compat?.push === 'dr' ? 0 : 1;
  let shotEv = isJpeg ? 0 : BASELINE_EV, film = '';
  const applyShot = (/** @type {any} */ prev) => {
    if (!prev || isJpeg) return;
    const dr = (!push ? prev.dr0 ?? prev.dr : prev.dr) || 100;
    shotEv = BASELINE_EV + Math.log2(dr / 100);
    if (prev.settings) film = String(prev.settings).split(' · ')[0] || '';
  };
  let profList = /** @type {any[]} */ ([]);
  const asShot = () => profList[profileFor(film, profList.map((e) => e.label))] || profList.find((e) => e.label === 'Adobe Color') || profList.find((e) => /Adobe Standard/.test(e.label)) || null;
  const pick = (/** @type {any} */ e) => { const l = profList.find((x) => x.id === e?.look?.profile) || asShot(); return { .../** @type {any} */ (l || {}), cube: keptLooks.get(e?.look?.lut?.id || '')?.cube || null }; };
  const rawFn = () => (isStack || isJpeg ? store.rawFile(id) : store.raw(id));
  const decode = async (/** @type {ArrayBuffer | Blob} */ buf) => {
    const d = isJpeg ? await pictureFrame(buf) : isStack ? await stackFrame(buf) : await frame(/** @type {ArrayBuffer} */ (buf));
    applyShot({ dr: d.dr, dr0: /** @type {any} */ (d).dr0, settings: d.settings });
    return d;
  };
  const existing = sp.sideOf(id), hadInjected = !!(existing.source?.decoded || existing.source?.kept);
  if (!hadInjected && sess.current?.()?.id !== id) sp.forgetPhoto(id);
  const keptCopy = !hadInjected && !isStack && !isJpeg ? await loadKept(id) : null;
  if (keptCopy) applyShot(keptCopy.preview);
  else if (hadInjected && sess.current?.()?.id === id) {
    const activeShotEv = sess.photo?.()?.meta?.shotEv;
    if (typeof activeShotEv === 'number') shotEv = activeShotEv;
  }
  /** @type {any} */
  const source = { id: graphId, kind: isJpeg ? 'jpeg' : isStack ? 'stack' : 'raf', raw: rawFn, decode, pick, shotEv: () => shotEv };
  if (existing.source?.decoded) source.decoded = { ...existing.source.decoded, mosaic: existing.source.decoded.mosaic?.slice() || null };
  if (existing.source?.kept && !existing.source?.decoded) source.kept = existing.source.kept;
  else if (keptCopy) source.kept = { l1: keptCopy.proxy, meta: sp.metaOf(/** @type {any} */ (keptCopy)) };
  sp.remember(graphId, source);
  let ph = /** @type {any} */ (null);
  try {
    ph = await G.openPhoto(source);
    signal?.throwIfAborted();
    await keptLooks.ready;
    profList = isJpeg ? [] : await save.profilesFor(`${ph.meta.make || ''} ${ph.meta.model || ''}`.trim());
    signal?.throwIfAborted();
    const finalEdit = save.applyFreshDefaults(edit, { fresh, kind: rec?.kind || 'raf', iso: ph.meta.iso || rec?.shot?.iso || 0, shot: rec?.shot || null, looks: profList });
    const picked = profList.find((x) => x.id === finalEdit.look?.profile) || asShot();
    const close = () => { try { ph?.close?.(); } catch {} sp.forgetPhoto(graphId); };
    return { photo: ph, edit: finalEdit, profileLabel: picked?.label || '', close };
  } catch (err) {
    try { ph?.close?.(); } catch {}
    sp.forgetPhoto(graphId);
    throw err;
  }
}

/** Exports photo `id`'s jobs in complete isolation from the active Editor session: snapshots its record, edit document,
 * EXIF head, and dedicated render graph/classic target without ever switching or hijacking the open photo.
 * @param {string} id @param {Job[]} jobs @param {How} how */
export async function exportOne(id, jobs, how = {}) {
  how.signal?.throwIfAborted();
  const rec = store.photos().find((x) => x.id === id);
  if (!rec) throw new Error('not opened');
  const kind = rec.kind || 'raf', plain = kind === 'jpeg';
  const [head, { edit, fresh }] = await Promise.all([store.jpegHead(id), snapshotEdit(id)]);
  how.signal?.throwIfAborted();
  const metaCtx = save.metaContext(id);
  const GP = await import('../../app/session/graph.js').catch(() => null);
  const tryGraph = !!(await graphExport()) && GP?.pipelineFor(id, kind) !== 'classic';
  if (tryGraph) {
    let iso = /** @type {Awaited<ReturnType<typeof openIsolatedGraph>> | null} */ (null);
    try { iso = await openIsolatedGraph(id, rec, edit, fresh, how.signal); }
    catch (err) { if (save.cancelled(err)) throw err; iso = null; }
    if (iso) {
      try {
        return await exportPhoto(iso.photo, iso.edit, jobs, { ...how, get keepOnAbort() { return !!how.keepOnAbort; }, best: plain ? false : how.best, tta: plain ? 1 : how.tta, photoId: id, head, metaCtx: { ...metaCtx, edit: iso.edit, plain, profileLabel: iso.profileLabel } });
      } finally { iso.close(); }
    }
  }
  const classic = await save.openClassicExport(id, edit, { signal: how.signal, head, metaCtx, fresh });
  try {
    return await exportPhoto(classic, classic.edit, jobs, { ...how, get keepOnAbort() { return !!how.keepOnAbort; }, best: plain ? false : how.best, tta: plain ? 1 : how.tta, photoId: id, head, metaCtx: classic.metaCtx });
  } finally { classic.close(); }
}
/** Opens a photo again (kept for callers; isolated export never switches the active Editor photo). @param {string} id */
export const reopen = (id) => save.openFor(id).then(() => {}, () => {});
/** How much of the photo's export is made already (0 to 1): an export that stopped carries on from there.
 * @param {{ wide?: boolean, ultra?: boolean, best?: boolean, photoId?: string }} o */
export const madeAlready = (o) => save.madeAlready({ ...o, photoId: o?.photoId || (scopeIds?.length === 1 ? scopeIds[0] : undefined), best: o?.best !== undefined ? o.best : detail() !== 'full' }).catch(() => 0);
/** Clears all kept OPFS export scratch bands (used on cancel/discard/completion). */
export const clearKept = () => save.clearKept();
/** An export given up (Cancel or Pause). @param {any} e */
export const cancelled = (e) => save.cancelled(e);

const day = (/** @type {number | undefined} */ t) => (t ? new Date(t).toISOString().slice(0, 10) : '');
/** What the export starts from for each photo: 'open' is the editor's (its cropped size); ids are the Library's,
 * respecting each photo's saved crop and rotation for `pct`/`short`/`mp`/`fit` sizing and `{w}`/`{h}` filenames.
 * @param {string[] | 'open'} photos @returns {Promise<PhotoInfo[]>} */
export async function photoInfos(photos) {
  const s = await session(), open = s.current(), all = store.photos();
  const ids = photos === 'open' ? (open ? [open.id] : []) : photos;
  scopeIds = ids.slice();
  const [{ editOf }, { loadKept }] = await Promise.all([import('../../app/doc/match.js'), import('../../app/copy-kept.js')]);
  const list = await Promise.all(ids.map(async (id) => {
    const p = /** @type {any} */ (all.find((x) => x.id === id)), here = open?.id === id;
    let w = 7725, h = 5151;
    if (here) {
      [w, h] = outSize() || s.shape();
    } else {
      const [head, keptCopy, edit] = await Promise.all([
        store.jpegHead(id).catch(() => new Uint8Array(0)),
        p?.kind !== 'jpeg' && p?.kind !== 'stack' ? loadKept(id).catch(() => null) : Promise.resolve(null),
        editOf(id).catch(() => null),
      ]);
      const hd = headDims(head), km = /** @type {any} */ (keptCopy?.meta);
      let uw = 0, uh = 0;
      if (km?.fullWidth > 0 && km.fullHeight > 0) {
        const rot = /Rotate(90|270)/.test(km.orientation || '');
        [uw, uh] = rot ? [km.fullHeight, km.fullWidth] : [km.fullWidth, km.fullHeight];
      } else if (p?.meta?.w > 0 && p?.meta?.h > 0) {
        [uw, uh] = hd.rotated ? [p.meta.h, p.meta.w] : [p.meta.w, p.meta.h];
      } else if (p?.kind === 'jpeg' && hd.w > 0 && hd.h > 0) {
        [uw, uh] = hd.rotated ? [hd.h, hd.w] : [hd.w, hd.h];
      } else {
        [uw, uh] = [7725, 5151];
      }
      [w, h] = croppedSize(uw, uh, edit?.geometry);
    }
    return { id, name: p?.name || (here ? open.name : 'photo'), w, h, rating: p?.rating || 0, taken: day(p?.taken) };
  }));
  return list.filter((p) => p.name);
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
/** Whether Starfish can make this export (checked against `photos`, the last `photoInfos` batch, or the open photo),
 * so a JPEG last open in the Editor never disables Starfish/Anvil/Ultra for a Library batch containing RAFs.
 * @param {string[] | PhotoInfo[] | 'open' | null} [photos] */
export async function starfish(photos = null) {
  const last = mine('export.noBest', null);
  if (setting('render.starfish') === 'off') return { can: false, why: 'Starfish is off in Settings › Rendering.' };
  if (save.netWhy() !== 'on') return { can: false, why: 'Starfish is off in this browser’s Photos settings.' };
  const all = store.photos();
  const ids = Array.isArray(photos) ? photos.map((x) => (typeof x === 'string' ? x : x.id)) : photos === 'open' ? null : scopeIds;
  let hasRaw = false, hasJpeg = false;
  if (ids?.length) {
    for (const id of ids) {
      if (all.find((x) => x.id === id)?.kind === 'jpeg') hasJpeg = true;
      else hasRaw = true;
    }
  } else {
    const p = await openPhoto();
    if (p?.plain) hasJpeg = true;
    else if (p) hasRaw = true;
  }
  if (hasJpeg && !hasRaw) {
    return { can: false, why: (ids?.length || 0) > 1 ? 'Starfish works on RAW files; these photos are JPEGs, so they are made at full detail.' : 'Starfish works on RAW files; this photo is a JPEG, so it is made at full detail.' };
  }
  if (last?.why && Date.now() - last.at < 7 * 864e5) return { can: true, why: `Last time it could not run here: ${last.why}.` };
  if (hasJpeg && hasRaw) return { can: true, why: 'Starfish runs on RAW files in this batch; JPEGs are made at full detail.' };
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
  /** @type {any} */ (setTimeout(() => URL.revokeObjectURL(url), 60_000))?.unref?.();
}
/** Whether this browser lets a page write into a folder the owner picks. */
export const canPickFolder = () => typeof (/** @type {any} */ (window).showDirectoryPicker) === 'function';
const DB = 'th-editor-export';
const kv = (/** @type {'get' | 'put'} */ op, /** @type {any} */ v = null) => new Promise((res) => {
  try {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
    r.onsuccess = () => {
      const d = r.result;
      let done = false;
      const finish = (/** @type {any} */ out) => { if (done) return; done = true; try { d.close(); } catch { /* closed */ } res(out); };
      try {
        const tx = d.transaction('kv', op === 'get' ? 'readonly' : 'readwrite');
        const s = tx.objectStore('kv'), q = op === 'get' ? s.get('folder') : s.put(v, 'folder');
        tx.oncomplete = () => finish(op === 'get' ? (q.result ?? null) : v);
        tx.onabort = tx.onerror = () => finish(null);
      } catch { finish(null); }
    };
    r.onerror = r.onblocked = () => res(null);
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
