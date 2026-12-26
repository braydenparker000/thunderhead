// @ts-check
// Export from the editor (docs/design/EDITOR.md): the open photo, as edited, developed from the sensor's own
// pixels and saved to the phone's Downloads: one file for each preset that is on, all from one development.
import { OUTPUT, develop } from '/lab/engine/export.js';
import { carry, taken } from '/lab/engine/exif.js';
import { buildMetaXmp, iptcMetaFor } from '/lab/engine/xmp-meta.js';
import { isNone } from '/lab/engine/crop.js';
import * as photo from './session.js';
import { BASELINE_EV, NOISE_PLAIN, STILL, ZERO, noiseStart } from './session/values.js';
import { outSize } from './shown.js';
import { begin, note } from './timings.js';
import * as store from './store.js';
import { pref, prefOn } from '/th/pref.js';
import { CONFIG } from '/config.js';
import { tick } from './haptic.js';
import { noteLine } from './export-note.js';
import { keyOf, rowsKept, sweep } from './export-kept.js';
import { releaseViews } from './zoom.js';
import { setting as settingOf, isReady } from './settings.js';
import { fromState, startToNames, startToPaths, toState } from './doc/legacy.js';
import { markOfEdit } from './doc/paths.js';
import { startFor } from './starts.js';

/** @typedef {{ fmt: string, long: number, q: number, meta: 'All' | 'Copyright only' | 'None', gps: boolean, file: string, sharpen?: string, amt?: string, space?: string, ultra?: boolean, hdr?: boolean, watermark?: import('/lab/engine/watermark.js').WatermarkSpec | null }} Preset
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
    return { fmt: x.fmt, long: x.size === 'Full' ? full : Math.min(full, x.long), q: x.q, meta: /** @type {Preset['meta']} */ (x.meta), gps: x.gps, sharpen: x.sharpen, amt: x.amt, space: x.space, ultra: !!x.ultra, file: `${stem}${x.name === 'Small' ? '_small' : ''}.${x.fmt === 'JPEG' ? 'jpg' : x.fmt.startsWith('PNG') ? 'png' : 'tif'}` };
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
const OPS = 'th.editor.nettune';
const widePick = () => presets().some((x) => x.on && x.space === 'Display P3');
const ultraPick = () => presets().some((x) => x.on && x.ultra);
export function netWhy() { return 'on'; }   // (Anvil makes every export: no setting turns it off)
const netOn = () => netWhy() === 'on';
const BANDS = 'v2-';
const GRAPH_KEPT = 'th.editor.export.graph';
/** @typedef {{ dir: string, photoId: string, space: string, tier: string, tta: number, height: number, editHash: string, net?: string }} GraphBandMeta */
let graphKeptMem = /** @type {Record<string, GraphBandMeta>} */ ({});
function readGraphKept() {
  try {
    const raw = JSON.parse(localStorage.getItem(GRAPH_KEPT) || 'null');
    if (raw && typeof raw === 'object') graphKeptMem = { ...raw, ...graphKeptMem };
  } catch { /* no localStorage */ }
  return graphKeptMem;
}
/** @param {Record<string, GraphBandMeta>} map */
function writeGraphKept(map) {
  graphKeptMem = map;
  try {
    if (Object.keys(map).length) localStorage.setItem(GRAPH_KEPT, JSON.stringify(map));
    else localStorage.removeItem(GRAPH_KEPT);
  } catch { /* full or private */ }
}
/** Directory name in OPFS `export/` for a graph export key and optional group scope. @param {string} key @param {string} [scope] */
export const graphBandDir = (key, scope = '') => `${BANDS}g${String(key).replace(/\W/g, '').slice(0, 24)}${scope ? `_${String(scope).replace(/\W/g, '').slice(0, 12)}` : ''}`;
/** Scoped OPFS kept-band store for one export job/group: opening or clearing one group never wipes another group's bands.
 * @param {string} dirName @returns {Promise<import('/lab/engine/export.js').Keep>} */
export async function keepScoped(dirName) {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('export', { create: true });
  const d = await root.getDirectoryHandle(dirName, { create: true }).catch(() => null);
  const name = (/** @type {number} */ y, /** @type {number} */ n, /** @type {number} */ w) => `${y}-${n}-${w}`;
  return {
    get: async (y, n, w) => {
      try {
        const f = await (await /** @type {FileSystemDirectoryHandle} */ (d).getFileHandle(name(y, n, w))).getFile();
        return f.size === n * w * 8 ? new Uint16Array(await f.arrayBuffer()) : null;
      } catch { return null; }
    },
    put: async (y, n, w, band) => {
      try {
        const out = await (await /** @type {FileSystemDirectoryHandle} */ (d).getFileHandle(name(y, n, w), { create: true })).createWritable();
        await out.write(/** @type {any} */ (band)); await out.close();
      } catch { await d?.removeEntry(name(y, n, w)).catch(() => {}); }
    },
    clear: async () => {
      const m = { ...readGraphKept() };
      let changed = false;
      for (const [k, v] of Object.entries(m)) if (v.dir === dirName) { delete m[k]; changed = true; }
      if (changed) writeGraphKept(m);
      await root.removeEntry(dirName, { recursive: true }).catch(() => {});
    },
  };
}
/** Clears all kept OPFS export scratch bands and tracked graph band state (used on cancel, discard, or completion). */
export async function clearKept() {
  writeGraphKept({});
  await sweep();
}
/** What an export of the open photo is made from, as a short name (export-kept.js). @param {boolean} best @param {boolean} [wide] @param {boolean} [ultra] */
const keyNow = async (best, wide = widePick(), ultra = ultraPick()) => { const p = photo.current(), big = photo.whole(); return BANDS + await keyOf({ bands: BANDS, id: p?.id, edit: photo.state(), size: [big?.width, big?.height], best, wide, ultra, set: Object.keys(localStorage).filter((k) => k.startsWith('th.s.photos.')).sort().map((k) => [k, localStorage.getItem(k)]), build: CONFIG.commit }); };
async function staleBands() {
  try {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('export'), old = [];
    for await (const name of /** @type {any} */ (root).keys()) if (!name.startsWith(BANDS)) old.push(name);
    await Promise.all(old.map((name) => root.removeEntry(name, { recursive: true }).catch(() => {})));
  } catch { /* no file system here, or nothing kept */ }
}
/** The Supercell that runs on this phone, '' for Anvil (engine/net-super-store.js). */
const superHere = () => import(['/lab/engine', 'net-super-store.js'].join('/')).then((/** @type {any} */ m) => /** @type {Promise<string>} */ (m.superNow())).catch(() => '');
/** How much of a photo's export is made already and kept (0 to 1), supporting both the render graph and classic paths.
 * @param {{ wide?: boolean, ultra?: boolean, best?: boolean, photoId?: string, edit?: any, graphPhoto?: any }} [o] */
export async function madeAlready(o = {}) {
  try {
    await staleBands();
    const curP = photo.current(), pId = o.photoId || curP?.id || '', isOpen = !!pId && curP?.id === pId;
    const rec = pId ? store.photos().find((x) => x.id === pId) : null;
    const isPlain = rec ? rec.kind === 'jpeg' : !!curP?.plain;
    if (!pId || isPlain) return 0;
    const space = o.wide ? 'display-p3' : 'srgb';
    const wantBest = o.best !== undefined ? o.best : netOn();
    const tier = wantBest ? 'best' : 'full';
    const tta = o.ultra && wantBest ? 4 : 1;
    const useGraph = !!o.graphPhoto || (isOpen ? photo.pipeline() === 'graph' || !photo.whole() : true);
    if (useGraph) {
      const edit = o.edit
        || (isOpen ? (await import('./session/edit.js').catch(() => null))?.edit?.() : null)
        || (await (await import('./doc/match.js').catch(() => null))?.editOf?.(pId).catch(() => null));
      const editHash = edit ? markOfEdit(edit) : '';
      const net = wantBest ? await superHere() : '';
      const tracked = Object.fromEntries(Object.entries(readGraphKept()).filter(([, x]) => (x.net || '') === net));   // (what another network made is not carried on from)
      const slot = tracked[`${pId}|${space}|${tier}|${tta}`]
        || Object.values(tracked).find((x) => x.photoId === pId && x.space === space && x.tta === tta && (!editHash || !x.editHash || x.editHash === editHash));
      if (slot && slot.height > 0 && (!editHash || !slot.editHash || slot.editHash === editHash)) {
        const rows = await rowsKept(slot.dir);
        if (rows > 0) return Math.min(1, rows / slot.height);
      }
      const gp = o.graphPhoto || (isOpen ? photo.photo() : null);
      if (gp && edit) {
        const g = await import(['/lab/engine/graph', 'export.js'].join('/')).catch(() => null);
        if (g && typeof g.exportKey === 'function') {
          const k = await g.exportKey(gp, edit, { tier, tta, space });
          const [, sh] = gp.size(edit, 0);
          if (sh > 0) {
            const rows = await rowsKept(graphBandDir(k));
            if (rows > 0) return Math.min(1, rows / sh);
          }
        }
      }
    }
    const big = isOpen ? photo.whole() : null;
    return big && netOn() ? Math.min(1, (await rowsKept(await keyNow(true, o.wide, o.ultra))) / big.height) : 0;
  } catch { return 0; }
}
/** What an export says of how it was made, written into each file that carries metadata. Uses `snap.edit` when given so
 * background exports never read the active editor photo's state.
 * @param {'network' | 'classic' | 'faster'} way @param {number} q the board's quality
 * @param {Record<string, any>} [snap] */
function made(way, q, snap) {
  if (snap?.edit) {
    const e = snap.edit, st = toState(e), starts = startToNames(e.start?.values || {}), noise0 = e.start?.noise || 0;
    const values = /** @type {Record<string, number>} */ ({});
    for (const [k, v] of Object.entries(st.values)) {
      if (typeof v !== 'number') continue;
      if ((k === 'Temp' || k === 'Tint') && e.wb?.mode === 'shot') continue;
      const d0 = k === 'Noise' ? noise0 : k in starts ? starts[k] : snap.plain && k in STILL ? STILL[k] : ZERO[k] ?? 0;
      if (v !== d0) values[k] = v;
    }
    return noteLine({ build: `${CONFIG.build}.${String(CONFIG.commit).slice(0, 7)}`, way, values, wb: st.wb, profile: snap.profileLabel || st.profile || '',
      crop: !!st.geo, masks: e.layers?.length || st.masks?.length || 0, spots: e.retouch?.length || st.spots?.length || 0, q });
  }
  const st = photo.state(), values = /** @type {Record<string, number>} */ ({});
  for (const [k, v] of Object.entries(st.values)) if (typeof v === 'number' && photo.edited(k)) values[k] = v;
  return noteLine({ build: `${CONFIG.build}.${String(CONFIG.commit).slice(0, 7)}`, way, values, wb: st.wb, profile: photo.looks().find((l) => l.id === photo.look())?.label || '',
    crop: !!photo.geo(), masks: st.masks?.length || 0, spots: st.spots?.length || 0, q });
}
export const helped = { cpu: 0, parts: 0 };
export const spent = (/** @type {Record<string, any>} */ c) => ({ gpu: Math.round(c.gpu || 0), read: Math.round(c.read || 0), write: Math.round(c.write || 0), wait: Math.round(c.wait || 0), off: c.off || 0, net: c.net || 0, fell: c.fell || 0, again: c.again || 0, held: c.held || 0, cpu: c.cpu || 0, cores: c.helpers || 0,
  ...Object.fromEntries(Object.entries(c.split || {}).map(([k, v]) => [k, Math.round(Number(v) / Math.max(1, c.splitPx || 1) * 1e6)])),
  ...Object.fromEntries((c.ops || []).map((/** @type {number} */ v, /** @type {number} */ i) => [`op${i}`, Math.round(v)])) });
export function cutOff() {
  try {
    const m = JSON.parse(localStorage.getItem(MARK) || 'null');
    localStorage.removeItem(MARK);
    if (m?.net) note('save', 0, { net: 1, fell: 2 });
    sweep('', 3 * 864e5); staleBands();
    return m && store.photos().some((p) => p.id === m.id) ? /** @type {{ id: string, name: string }} */ (m) : null;
  } catch { return null; }
}
/** Default IPTC author/copyright from Settings › Export, plus the photo's Library record for XMP embedding.
 * @param {string} [photoId] */
export function metaContext(photoId) {
  const id = photoId || photo.current()?.id || '';
  const rec = id ? store.photos().find((x) => x.id === id) || null : null;
  const author = (() => { try { return isReady() ? String(settingOf('export.author') || '') : ''; } catch { return ''; } })();
  const copyright = (() => { try { return isReady() ? String(settingOf('export.copyright') || '') : ''; } catch { return ''; } })();
  return { photo: rec, defaults: { author, copyright } };
}

/** The engine's jobs for presets (engine/export.js `Job`): each file's long edge, output sharpening, Exif, IPTC/XMP
 * metadata packet, optional text watermark, and colour profile.
 * @param {Preset[]} presets @param {boolean} wide @param {any} head @param {() => 'network' | 'classic' | 'faster'} way
 * @param {{ photo?: any, defaults?: { author?: string, copyright?: string }, edit?: any, plain?: boolean, profileLabel?: string }} [metaCtx] */
export function engineJobs(presets, wide, head, way, metaCtx) {
  const ctx = metaCtx || metaContext();
  return presets.map((x) => {
    const xmp = buildMetaXmp(iptcMetaFor(ctx.photo, x.meta, ctx.defaults));
    return { long: x.long, sharpen: OUTPUT[x.sharpen || '']?.[x.amt || 'Standard'] || 0,
      file: (/** @type {number} */ w, /** @type {number} */ h) => ({
        fmt: x.fmt, q: x.q, wide, kept: carry(head, x.meta, x.gps, w, h, wide),
        ...(x.meta === 'None' ? {} : { note: made(way(), x.q, ctx) }),
        ...(xmp ? { xmp } : {}),
        ...(x.watermark?.text?.trim() ? { watermark: x.watermark } : {}),
      }) };
  });
}
/** Camera JPEG head (Exif) for `photoId` (or the open photo when omitted), for `engineJobs`. @param {string} [photoId] */
export const headNow = async (photoId = '') => { const id = photoId || photo.current()?.id || ''; return id ? store.jpegHead(id) : null; };
/** The render graph's kept bands for an export named by `key` (scoped to this job/group; other groups' bands stay intact).
 * @param {string} key @param {{ photoId?: string, space?: string, tier?: string, tta?: number, height?: number, editHash?: string, scope?: string }} [info] */
export async function keepGraph(key, info) {
  const dirName = graphBandDir(key, info?.scope || '');
  if (info?.photoId) {
    const space = info.space || 'srgb', tier = info.tier || 'full', tta = info.tta || 1, net = tier === 'best' ? await superHere() : '';
    const m = { ...readGraphKept(), [`${info.photoId}|${space}|${tier}|${tta}`]: { dir: dirName, photoId: info.photoId, space, tier, tta, height: info.height || 0, editHash: info.editHash || '', ...(net ? { net } : {}) } };
    writeGraphKept(m);
  }
  return keepScoped(dirName);
}

/** An export given up by the owner (Cancel), told apart from one that failed. @param {any} err */
export const cancelled = (err) => err?.name === 'AbortError';

const profCache = /** @type {Map<string, Promise<any[]>>} */ (new Map());
/** Loads camera profiles for `model` independently of session.js, cached by zip size and model. @param {string} model */
export async function profilesFor(model) {
  const { catalogue, storedSet, unzip } = await import('/lab/engine/profiles.js');
  const z = await storedSet().catch(() => undefined);
  if (!z) return [];
  const k = `${z.byteLength}|${model}`;
  if (!profCache.has(k)) profCache.set(k, unzip(z).then((files) => catalogue(files, model), () => []));
  return /** @type {Promise<any[]>} */ (profCache.get(k));
}
/** Clones `edit` and pre-loads any AI mask rasters and Remove patches for `id` directly from OPFS so rendering never depends on the Editor's active photo. @param {string} id @param {any} edit */
export async function hydrateEdit(id, edit) {
  const snap = structuredClone(edit);
  if (Array.isArray(snap?.layers) && snap.layers.some((/** @type {any} */ l) => l?.mask?.items?.some((/** @type {any} */ m) => m?.raster?.blob && !m.raster.data))) {
    const rasters = await import(['/lab/engine/seg', 'rasters.js'].join('/')).catch(() => null);
    if (rasters?.load) {
      for (const l of snap.layers) {
        for (const m of l?.mask?.items || []) {
          if (m?.raster?.blob && !m.raster.data) {
            const r = await rasters.load(id, m.raster.blob).catch(() => null);
            if (r) m.raster = { ...m.raster, w: r.width, h: r.height, data: r.data };
          }
        }
      }
    }
  }
  if (Array.isArray(snap?.retouch) && snap.retouch.some((/** @type {any} */ s) => s?.tool === 'Remove' && s.patch?.blob)) {
    const patch = await import(['/lab/engine', 'patch.js'].join('/')).catch(() => null);
    if (patch?.load && patch?.hold) {
      for (const s of snap.retouch) {
        if (s?.tool === 'Remove' && s.patch?.blob) {
          const p = await patch.load(id, s.patch.blob).catch(() => null);
          if (p) patch.hold(s.patch.blob, p);
        }
      }
    }
  }
  return snap;
}
/** Applies default start values (ISO noise, default profile, optics, camera start) in-memory to an unopened photo's edit snapshot.
 * @param {any} edit @param {{ fresh: boolean, kind: string, iso: number, shot: any, looks: { id: string, label: string }[] }} o */
export function applyFreshDefaults(edit, o) {
  const n = prefOn('photos.new_noise', true) ? noiseStart(o.iso || 0) : NOISE_PLAIN;
  if (!o.fresh) {
    if (!edit?.process?.compat?.noiseByIso) return edit;
    const c = { ...edit.process.compat }; delete c.noiseByIso;
    return { ...edit, start: { values: edit.start?.values || {}, noise: n }, detail: { ...edit.detail, noise: { ...edit.detail.noise, luma: n, starfish: n } }, process: { ...edit.process, compat: c } };
  }
  const sget = (/** @type {string} */ k, /** @type {any} */ d) => { try { const v = isReady() ? settingOf(k) : undefined; return v ?? d; } catch { return d; } };
  const color = pref('photos.new_profile') !== 'shot' ? o.looks.find((x) => x.label === 'Adobe Color') : null;
  let e = { ...edit,
    detail: { ...edit.detail, noise: { ...edit.detail.noise, luma: n, starfish: n } },
    look: color && !edit.look?.profile ? { ...edit.look, profile: color.id } : edit.look,
    optics: { ...edit.optics, ...(sget('defaults.lensProfile', true) === false ? { profile: false } : {}), ...(sget('defaults.ca', true) === false ? { ca: false } : {}) },
  };
  const s = sget('defaults.cameraStarts', true) !== false && o.shot ? startFor(o.shot) : null;
  if (s) {
    const st = toState(e); Object.assign(st.values, s.values);
    if (s.profile) st.profile = s.profile; st.curve = s.curve || null; st.cube = s.cube || '';
    e = fromState(st, e);
  }
  return { ...e, start: { values: startToPaths(s?.values || {}), noise: n } };
}

/** Opens an isolated classic GPU engine + full-res source for photo `id` without touching `session.js`.
 * Caller must invoke `close()` in a `finally` block.
 * @param {string} id @param {any} edit @param {{ signal?: AbortSignal, head?: Uint8Array | null, metaCtx?: any, fresh?: boolean }} [opts] */
export async function openClassicExport(id, edit, opts = {}) {
  opts.signal?.throwIfAborted();
  const rec = store.photos().find((x) => x.id === id);
  if (!rec) throw new Error('not opened');
  const plain = rec.kind === 'jpeg', stack = rec.kind === 'stack';
  const head = opts.head !== undefined ? opts.head : await store.jpegHead(id);
  const { ask, frame, stackFrame, jpegBand } = await import('./decoder.js');
  const rawData = plain || stack ? await store.rawFile(id) : await store.raw(id);
  opts.signal?.throwIfAborted();
  const d = plain
    ? await new Promise((res, rej) => ask({ picture: rawData }, [], (m) => { if (m.error) rej(new Error(m.error)); else res(m); return true; }, 'export'))
    : stack ? await stackFrame(rawData) : await frame(/** @type {ArrayBuffer} */ (rawData));
  let picToClose = /** @type {ImageBitmap | null} */ (d.picture || null);
  let eng = /** @type {any} */ (null), big = /** @type {any} */ (null);
  try {
    opts.signal?.throwIfAborted();
    const push = edit?.process?.compat?.push === 'dr' ? 0 : 1;
    const shotEv = plain ? 0 : BASELINE_EV + Math.log2(((!push ? d.dr0 ?? d.dr : d.dr) || 100) / 100);
    const film = (d.settings || '').split(' · ')[0] || '';
    d.meta.copyKept = true; d.meta.net = false; d.meta.quick = pref('photos.demosaic') === 'faster';
    const [{ engine }, { full }, { frameArgs }, keptLooks, { profileFor }] = await Promise.all([
      import('/lab/engine/gpu.js'), import('/lab/engine/full.js'), import('/lab/engine/graph/params.js'), import('./looks.js'), import('./recipe-map.js'),
    ]);
    await keptLooks.ready;
    const looks = plain ? [] : await profilesFor(`${d.meta.make || ''} ${d.meta.model || ''}`.trim());
    opts.signal?.throwIfAborted();
    const finalEdit = applyFreshDefaults(edit, { fresh: !!opts.fresh, kind: rec.kind || 'raf', iso: d.meta.iso || rec.shot?.iso || 0, shot: rec.shot || null, looks });
    const asShot = looks[profileFor(film, looks.map((x) => x.label))] || looks.find((x) => x.label === 'Adobe Color') || looks.find((x) => /Adobe Standard/.test(x.label)) || null;
    const picked = looks.find((x) => x.id === finalEdit.look?.profile) || asShot;
    const profileLabel = picked?.label || '';
    const offCanvas = /** @type {any} */ ({ width: 0, height: 0, getContext: () => null });
    eng = await engine(offCanvas, d, false, false);
    eng.setProfile({ ...(picked || {}), cube: keptLooks.get(finalEdit.look?.lut?.id || '')?.cube || null });
    eng.setWhite(finalEdit.wb?.mode === 'shot' ? null : { kelvin: finalEdit.wb.temp, tint: finalEdit.wb.tint });
    const a = frameArgs(finalEdit, { shotEv });
    const crop = isNone(finalEdit.geometry) ? null : finalEdit.geometry;
    eng.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop, spots: finalEdit.retouch, draft: false });
    await eng.render(a.ev, a.contrast, { ...a.more, fit: false, views: false, wide: false });
    big = await full(eng, d, plain ? d.picture : d.mosaic);
    if (d.mosaic instanceof Uint16Array) /** @type {any} */ (d.mosaic.buffer).transfer?.(0);
    if (picToClose) { picToClose.close(); picToClose = null; }
    if (!big) throw new Error('The full-size photo could not be made.');
    const metaCtx = { ...(opts.metaCtx || metaContext(id)), edit: finalEdit, plain, profileLabel };
    const close = () => { try { big?.dispose(); } catch {} try { eng?.dispose(); } catch {} big = null; eng = null; };
    /** @param {Preset[]} presets @param {(done: number) => void} progress @param {{ signal?: AbortSignal, worker?: boolean, best?: boolean, tta?: 1 | 4, keepOnAbort?: boolean }} [partHow] */
    const runPart = async (presets, progress, partHow = {}) => {
      const began = performance.now(), clock = /** @type {Record<string, any>} */ ({});
      const wide = presets.some((x) => x.space === 'Display P3');
      const best = !plain && netOn() && partHow.best !== false;
      const ultra = best && (partHow.tta ? partHow.tta === 4 : presets.some((x) => x.ultra));
      await eng.render(a.ev, a.contrast, { ...a.more, fit: false, views: false, wide });
      const way = () => (clock.net ? 'network' : !plain && pref('photos.demosaic') === 'faster' ? 'faster' : 'classic');
      const sup = best ? await superHere() : '';   // (Anvil's bands are never joined to Supercell's)
      const classicKey = best && !plain ? BANDS + await keyOf({ bands: BANDS, ...(sup ? { net: sup } : {}), id, edit: toState(finalEdit), size: [big.width, big.height], best, wide, ultra, set: Object.keys(localStorage).filter((k) => k.startsWith('th.s.photos.')).sort().map((k) => [k, localStorage.getItem(k)]), build: CONFIG.commit }) : '';
      const held = classicKey ? await keepScoped(classicKey).catch(() => null) : null;
      let files;
      try {
        files = await develop(big, engineJobs(presets, wide, head, way, metaCtx), progress, clock, best, { signal: partHow.signal, worker: partHow.worker, encode: jpegBand, tta: ultra ? 4 : 1, keep: held });
      } catch (err) {
        if (!(cancelled(err) && partHow.keepOnAbort)) await held?.clear();
        throw err;
      }
      await held?.clear();
      const saved = files.map((r, k) => ({ file: presets[k].file, width: r.width, height: r.height, bytes: r.blob.size, blob: r.blob }));
      const savedPx = saved.reduce((n, f) => n + f.width * f.height, 0);
      note('save', performance.now() - began, { files: saved.length, px: clock.net ? Math.max(savedPx, big.width * big.height) : savedPx, bytes: saved.reduce((n, f) => n + f.bytes, 0), kinds: presets.map((x) => x.fmt.split(' ')[0]).join(' '), ...(clock.net ? { tta: ultra ? 4 : 1, wino: 2 } : {}), ...spent(clock), ...(clock.laid ? { laid: Math.round((100 * clock.laid) / (big.width * big.height)) } : {}) });
      return saved;
    };
    return { kind: /** @type {const} */ ('classic'), id, plain, width: big.width, height: big.height, edit: finalEdit, head, metaCtx, runPart, close };
  } catch (err) {
    try { big?.dispose(); } catch {}
    try { eng?.dispose(); } catch {}
    try { picToClose?.close(); } catch {}
    throw err;
  }
}

/** Saves the open photo for each preset: developed once, each file taking its own size from it.
 * @param {Preset[]} presets @param {(done: number) => void} progress
 * @param {{ signal?: AbortSignal, worker?: boolean, deliver?: boolean, best?: boolean, tta?: 1 | 4, keepAwake?: boolean, keepOnAbort?: boolean }} [how] */
export async function save(presets, progress, how = {}) {
  const p = photo.current(), big = photo.whole();
  if (!p || !big) throw new Error(photo.lost() ? photo.LOST : 'The full-size photo is still loading. Try again in a moment.');
  const began = performance.now(), exporting = begin('export'), clock = /** @type {Record<string, any>} */ ({}), head = await store.jpegHead(p.id), saved = /** @type {{ file: string, width: number, height: number, bytes: number, blob: Blob }[]} */ ([]);
  const best = netOn() && how.best !== false, lock = how.keepAwake === false ? null : await /** @type {any} */ (navigator).wakeLock?.request('screen').catch(() => null);
  try { localStorage.setItem(MARK, JSON.stringify({ id: p.id, name: p.name, net: best })); } catch { /* a private window */ }
  try { await photo.alone(async () => {
    try { releaseViews(); } catch { /* never drawn here */ }
    const wide = presets.some((x) => x.space === 'Display P3'), ultra = best && !p.plain && (how.tta ? how.tta === 4 : presets.some((x) => x.ultra));
    await photo.settle({ wide });
    const way = () => (clock.net ? 'network' : !p.plain && pref('photos.demosaic') === 'faster' ? 'faster' : 'classic');
    const jobsOf = () => engineJobs(presets, wide, head, way, metaContext(p.id));
    const run = { signal: how.signal, worker: how.worker, encode: photo.jpegBand, tta: ultra ? 4 : 1, ops: best && Date.now() - (Number(localStorage.getItem(OPS)) || 0) > 7 * 86_400_000 };
    const step = (/** @type {number} */ d) => { if (photo.whole() !== big) throw new Error('The photo was closed.'); progress(d); };
    const held = best && !p.plain ? await keyNow(true, wide, ultra).then(keepScoped).catch(() => null) : null;
    let files;
    try { for (let tries = 0; ; tries++) {
      try { files = await develop(big, jobsOf(), step, clock, best, { ...run, keep: held }); break; }
      catch (err) {
        if (cancelled(err)) { if (!how.keepOnAbort) await held?.clear(); throw err; }
        if (!held || /** @type {any} */ (err)?.name === 'NoBest' || photo.whole() !== big) throw err;
        if (tries >= 1) throw new Error(`The export stopped (${/** @type {any} */ (err)?.message || err}). What was made is kept: Save carries on from there.`);
        for (const k of Object.keys(clock)) delete clock[k];
        clock.again = 1;
      }
    } } finally { await photo.settle().catch(() => {}); }
    await held?.clear();
    for (const [k, r] of files.entries()) { if (how.deliver !== false) download(r.blob, presets[k].file); saved.push({ file: presets[k].file, width: r.width, height: r.height, bytes: r.blob.size, blob: r.blob }); }
  }); } finally { lock?.release?.().catch(() => {}); try { localStorage.removeItem(MARK); } catch { /* nothing was kept */ } }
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
