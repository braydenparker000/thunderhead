// @ts-check
// The viewer's one door to the other packages (WP10; docs/design/EDITOR-ARCHITECTURE.md §7.2). Everything the viewer,
// compare, survey, the scopes and verify need from outside ui/viewer comes through here, each with a fallback that
// works today, so the package runs on the classic engine (the default pipeline, §9.1) and nothing in it depends on
// which pipeline draws:
//
//   the photo      app/session.js (WP5's): the fitted canvas, the full-size pixels (`whole()`), `alone`/`settle`;
//   the zoom       app/zoom.js and its stage (zoom-note.js), ours, hosted in the viewer's element;
//   an alternate   `withEdit(st, job)`: the open photo drawn with another edit (compare's other side, before/after,
//   edit           the loupe) through the very paths the screen uses, then put back before anything else draws. The
//                  session has no call for this yet (its `unseen` is not exported and its `picture` gives a JPEG), so
//                  the edit is laid on its `cur` and the frame's settings written by `settle`, all inside `alone`. A
//                  different camera profile or .cube look cannot be laid this way (`applyProfile` is the session's
//                  own): such a side is drawn with the photo's look and says so (`lookDiffers`). The hook asked of
//                  WP5/WP1: `session.render(st, { region | fit })`, or the graph's request with its own edit (§1.3);
//   the document   app/doc/open.js (variants, snapshots, history steps) and doc/legacy.js `toState` (an Edit as the
//                  State the session draws), doc/clipboard.js for "copy settings";
//   the Library    app/store.js (records, ratings, flags, labels, the kept pictures);
//   the shell      the router (overlays, modes, Back), settings, the bus.
// Modules of other packages are imported by a path held in a variable, so this package's type check stays its own.

const at = (/** @type {string} */ p) => new URL(p, import.meta.url).href;
/** @param {string} p */
const load = (p) => import(/* @vite-ignore */ at(p));
const opt = (/** @type {string} */ p) => load(p).catch(() => null);

/** @type {any} */ export let S = null;      // app/session.js
/** @type {any} */ export let Z = null;      // app/zoom.js
/** @type {any} */ export let N = null;      // app/zoom-note.js
/** @type {any} */ let tiles = null, store = null, settingsMod = null, routerMod = null, bus = null, O = null, legacy = null, clip = null, work = null, mem = null, fine = null, hostMod = null, pace = null;

/** Resolves once the photo, the zoom and the shell can be read; never rejects for a package not there yet. */
export const ready = (async () => {
  [S, Z, N, store] = await Promise.all([load('../../app/session.js'), load('../../app/zoom.js'), load('../../app/zoom-note.js'), load('../../app/store.js')]);
  [settingsMod, routerMod, bus, O, legacy, clip, work, mem, fine, hostMod, pace] = await Promise.all([opt('../../app/settings.js'), opt('../../app/router.js'), opt('../../app/bus.js'),
    opt('../../app/doc/open.js'), opt('../../app/doc/legacy.js'), opt('../../app/doc/clipboard.js'), opt('/lab/engine/work.js'), opt('/lab/engine/gpu-memory.js'), opt('../../app/zoom-fine.js'),
    opt('../shell/host.js'), opt('../../app/pace.js')]);
  tiles = await opt('../../app/tiles.js');
  if (settingsMod?.ready) await settingsMod.ready.catch(() => {});
})();

// ---- the shell ------------------------------------------------------------------------------------------------------
/** Whether the new frame's router runs this page (?shell=2). */
export const shellOn = () => document.documentElement.dataset.shell === '2' && !!routerMod?.current;
/** The route shown (the router's), or null without the new frame. */
export const route = () => (shellOn() ? routerMod.current() : null);
/** @param {any} r */ export const go = (r) => { if (shellOn()) routerMod.go(r); };
/** @param {any} patch */ export const replace = (patch) => { if (shellOn()) routerMod.replace(patch); };
export const back = () => { if (shellOn()) routerMod.back(); else history.back(); };
/** A layer of the back ladder (§3.3: zoom, compare's pickers); null without the router. Its function closes it as a tap does.
 * @param {'sheet' | 'sub' | 'zoom'} kind @param {string} id @param {(why: string) => void} onClose */
export const overlay = (kind, id, onClose) => (shellOn() ? routerMod.overlay(kind, id, { onClose }) : null);
/** Hears every change of place; returns what stops it. @param {(e: { route: any, overlay: any, dir: string }) => void} fn */
export const onRoute = (fn) => (routerMod?.on ? routerMod.on('route', fn) : () => {});
/** @param {string} type @param {any} detail */ export const emit = (type, detail) => { try { bus?.emit(type, detail); } catch (e) { console.error(e); } };
/** @param {string} type @param {(d: any) => void} fn */ export const on = (type, fn) => (bus ? bus.on(type, fn) : () => {});
/** The element a screen is drawn in (the shell's host), for a mode drawn over the whole editor (survey). @param {string} name */
export const screenEl = (name) => hostMod?.screenEl?.(name) || null;
/** A small picture of the photo as edited (app/tiles.js), '' until made. @param {string} key @param {number} w */
export const tile = (key, w) => { try { return S?.current() && tiles ? tiles.tile(key, null, w, {}, true) || '' : ''; } catch { return ''; } };
/** The fingers on the page now (app/pace.js counts them before anyone hears them). */
export const fingers = () => pace?.fingers?.() || 0;
/** Calls `fn` when the last finger lifts. @param {() => void} fn */
export const onLift = (fn) => pace?.onLift?.(fn);

// ---- settings -------------------------------------------------------------------------------------------------------
const LOCAL = 'th.viewer.';
/** A setting (the editor's own, §5), else this browser's copy, else `def`. @param {string} key @param {any} def */
export function setting(key, def) {
  try { const v = settingsMod?.setting?.(key); if (v !== undefined && v !== null) return v; } catch { /* a key it does not know */ }
  try { const s = localStorage.getItem(LOCAL + key); if (s !== null) return JSON.parse(s); } catch { /* none kept */ }
  return def;
}
/** @param {string} key @param {any} v */
export function setSetting(key, v) {
  try { void settingsMod?.set?.(key, v)?.catch?.(() => {}); } catch { /* not a key it knows: kept here */ }
  try { localStorage.setItem(LOCAL + key, JSON.stringify(v)); } catch { /* not kept */ }
  settingEvents.dispatchEvent(new CustomEvent('change', { detail: { key } }));
}
export const settingEvents = new EventTarget();
void ready.then(() => settingsMod?.events?.addEventListener?.('change', (/** @type {any} */ e) => settingEvents.dispatchEvent(new CustomEvent('change', { detail: e.detail || {} }))));

// ---- the photo ------------------------------------------------------------------------------------------------------
/** The open photo: id, kind, and whether its full-size pixels are on the GPU; null with none. */
export function photo() { const c = S?.current(); return c ? { id: c.id, name: c.name, plain: !!c.plain, whole: !!S.whole(), ready: !!S.ready } : null; }
/** The edit as it stands (the session's State). */
export const stateNow = () => S.state();
/** The engine's making line (engine/work.js `making`: "Loading full detail", "Loading Starfish"…). */
export const making = () => work?.making?.() || '';
/** @param {() => void} fn */ export const onMaking = (fn) => work?.onMaking?.(fn);
/** Whether `bytes` of GPU memory may be asked now (engine/gpu-memory.js). @param {number} bytes */
export const room = (bytes) => (mem?.room ? mem.room(bytes) : true);
/** The GPU memory a screen view of w × h asks (zoom-fine.js). @param {number} w @param {number} h */
export const viewMem = (w, h) => (fine?.viewMem ? fine.viewMem(w, h) : w * h * 50);

/** Whether a State's look (camera profile, .cube) differs from the photo's own now: `withEdit` cannot lay it. @param {any} st */
export const lookDiffers = (st) => { const c = S?.current(); return !!c && ((st.profile || '') !== (c.profile || '') || (st.cube || '') !== (c.cube || '')); };

/** Runs `job` with the open photo drawn as the edit `st` (see the top), the engine to itself; then the photo's own edit
 * is put back and its frame's settings written again before anything else draws. Resolves with what `job` gave, or
 * null when the photo closed. @template T @param {any} st @param {() => Promise<T>} job @returns {Promise<T | null>} */
export async function withEdit(st, job) {
  let out = /** @type {T | null} */ (null);
  await S.alone(async () => {
    const c = S.current();
    if (!c || !S.eng) return;
    const keep = { values: c.values, wb: c.wb, geo: c.geo, curve: c.curve, masks: c.masks, spots: c.spots };
    Object.assign(c, { values: { ...S.ZERO, ...st.values }, wb: st.wb, geo: st.geo || null, curve: st.curve || null, masks: st.masks || [], spots: st.spots || [] });
    S.white();
    try { out = await job(); } finally { Object.assign(c, keep); S.white(); await S.settle(); }
  });
  return out;
}
/** The photo as the edit `st` at the editing copy's size, exactly as the fitted photo is drawn (the screen's colours).
 * @param {any} st @returns {Promise<ImageData | null>} */
export async function altFit(st) {
  const im = await withEdit(st, async () => { await S.settle({ fit: true, screen: false, wide: S.wideScreen }); return /** @type {ImageData} */ (await S.eng.snapshot()); });
  // the engine's last fitted frame is now the other edit's, and the histogram reads that one: drawn again as the photo's own
  await S.alone(async () => { if (S.eng && S.current()) await S.settle({ fit: true, screen: false, wide: S.wideScreen }); });
  return im;
}

/** One extra full-size view for the screen (compare's other side, the loupe): one at most, made when asked, let go on
 * leave. @type {{ v: any, w: number, h: number, of: any } | null} */
let extra = null;
/** The extra view, at least w × h. Null where the photo has no full-size pixels or the memory is not there.
 * @param {number} w @param {number} h */
export async function extraView(w, h) {
  const big = S.whole();
  if (!big) return null;
  if (extra && extra.of === big && extra.w >= w && extra.h >= h) return extra.v;
  releaseExtra();
  if (!room(viewMem(w, h))) { Z.dropFine?.(); if (!room(viewMem(w, h))) return null; }
  const v = await big.view(w, h, null, false);
  if (S.whole() !== big) { v.dispose(); return null; }
  extra = { v, w, h, of: big };
  return v;
}
/** Lets the extra view go (compare left, the loupe closed). */
export function releaseExtra() { if (extra) { try { if (extra.of === S?.whole()) extra.v.dispose(); } catch { /* gone with its photo */ } extra = null; } }

/** The sensor rectangle (X, Y, w × h) of the photo as the edit `st` (null: as it is), through the screen's full-size
 * path (engine/full.js `region`, as the 100 % view makes it): pixels and where they lie. @param {any} st
 * @param {number} X @param {number} Y @param {number} w @param {number} h @param {() => boolean} [stop]
 * @returns {Promise<{ im: ImageData, X: number, Y: number, w: number, h: number } | null>} */
export async function altRegion(st, X, Y, w, h, stop = () => false) {
  const v = await extraView(Math.ceil(w), Math.ceil(h));
  if (!v) return null;
  const job = async () => {
    await S.settle();
    const r = await v.region(X, Y, w, h, null, { stop, note: () => {} });
    if (!r) return null;
    const im = await v.read(); v.rest();
    return { im, X: r.X, Y: r.Y, w: r.cw, h: r.ch };
  };
  return st ? withEdit(st, job) : (async () => { let o = null; await S.alone(async () => { if (S.current()) o = await job(); }); return o; })();
}
/** The sensor rectangle as an export makes it (a deep view, 32-bit, the exact colour maths; engine/export.js's path),
 * as 8-bit sRGB numbers, as the self-test reads it (frontend/lab/selftest/run.js). @param {number} X @param {number} Y @param {number} w @param {number} h */
export async function exportRegion(X, Y, w, h) {
  const big = S.whole(), m = 12;
  if (!big) return null;
  let out = /** @type {ImageData | null} */ (null);
  await S.alone(async () => {
    await S.settle();
    const v = await big.view(w + 2 * m, h + 2 * m, null, false, true, false);
    try {
      const r = await v.region(X - m, Y - m, w + 2 * m, h + 2 * m, {});
      if (!r) return;
      const half = await v.halves(), d = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((Y - r.Y + y) * r.cw + X - r.X + x) * 4, k = (y * w + x) * 4; for (let j = 0; j < 3; j++) d[k + j] = Math.round(half[i + j] / 257); d[k + 3] = 255; }
      out = new ImageData(d, w, h);
    } finally { v.dispose(); }
  });
  await S.settle().catch(() => {});
  return out;
}
/** The fitted photo's pixels as on screen (the session's own canvas). @returns {ImageData | null} */
export function fittedPixels() {
  const c = /** @type {HTMLCanvasElement} */ (S.canvas);
  if (!c?.width) return null;
  const g = c.getContext('2d');
  if (g) return g.getImageData(0, 0, c.width, c.height);
  const o = new OffscreenCanvas(c.width, c.height), og = /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d'));
  og.drawImage(c, 0, 0); return og.getImageData(0, 0, c.width, c.height);
}
/** The engine's histogram of the photo as shown (gpu-aux.js, a 3 KB readback), or null. */
export async function histogram() { try { return await S.histogram(); } catch { return null; } }

// ---- compare's sources (§4.7) ------------------------------------------------------------------------------------------
/** @typedef {{ kind: 'original' | 'current' | 'variant' | 'snapshot' | 'step' | 'version' | 'photo', id: string, name: string, photo?: string }} Source */
const docOn = () => !!(O?.current?.() && O.current().photo === S?.current()?.id && legacy?.toState);
/** Every source compare can show for the open photo, in the order a picker lists them. @returns {Source[]} */
export function sources() {
  const c = S?.current();
  if (!c) return [];
  /** @type {Source[]} */
  const out = [{ kind: 'original', id: 'original', name: 'Original' }, { kind: 'current', id: 'current', name: 'Current' }];
  if (docOn()) {
    for (const v of O.variants()) if (!v.current) out.push({ kind: 'variant', id: v.id, name: v.name });
    for (const s of O.snapshots()) out.push({ kind: 'snapshot', id: s.id, name: s.name });
    const h = O.history(); for (let i = Math.max(0, h.at - 12); i < h.at; i++) out.push({ kind: 'step', id: String(i), name: `Step ${i}: ${h.items[i - 1]?.label || h.base}` });
  } else {
    const h = S.history(); for (let i = Math.max(1, h.at - 12); i < h.at; i++) out.push({ kind: 'step', id: String(i), name: `Step ${i}: ${h.steps[i].name}${h.steps[i].val ? ` ${h.steps[i].val}` : ''}` });
  }
  S.versions().slice(1).forEach((/** @type {any} */ v, /** @type {number} */ i) => out.push({ kind: 'version', id: String(i + 1), name: v.name }));
  for (const p of store.photos()) if (p.id !== c.id && out.length < 80) out.push({ kind: 'photo', id: p.id, photo: p.id, name: p.name });
  return out;
}
/** A source's edit as the State the session draws, or for another photo `{ photo }`; null where it is gone.
 * @param {Source} s @returns {any} */
export function stateOf(s) {
  if (!S?.current()) return null;
  if (s.kind === 'current') return S.state();
  if (s.kind === 'original') return S.versions()[0]?.st || null;
  if (s.kind === 'version') return S.versions()[Number(s.id)]?.st || null;
  if (s.kind === 'photo') return { photo: s.photo || s.id };
  if (docOn()) {
    const d = O.doc();
    if (s.kind === 'variant') { const v = d?.variants.find((/** @type {any} */ x) => x.id === s.id); return v ? legacy.toState(v.edit) : null; }
    if (s.kind === 'snapshot') { const v = d?.variants.find((/** @type {any} */ x) => x.id === d.current), x = v?.snapshots.find((/** @type {any} */ y) => y.id === s.id); return x ? legacy.toState(x.edit) : null; }
    if (s.kind === 'step') { const e = O.editAtStep(Number(s.id)); return e ? legacy.toState(e) : null; }
  }
  if (s.kind === 'step') return null;   // (the session's own steps are not exported one by one: the document's are, above)
  return null;
}
/** Puts the settings of a State on the current edit, one step Undo takes back ("copy settings from B"): through the
 * document's clipboard where the document is open, else the session's `lay`. @param {any} st @param {string} name */
export function copySettings(st, name) {
  if (docOn() && clip?.paste && legacy?.fromState) {
    try { const e = legacy.fromState(st, O.current().edit); O.replace(e, `Settings from ${name}`); return true; } catch (err) { console.warn('copy settings', err); }
  }
  S.lay(st, `Settings from ${name}`); return true;
}

// ---- the Library (WP9's store) -----------------------------------------------------------------------------------------
/** Every photo's record. */ export const photos = () => store?.photos?.() || [];
/** @param {string} id */ export const record = (id) => photos().find((/** @type {any} */ p) => p.id === id) || null;
/** Rates, flags or labels a photo (the Library hears it and redraws its tile). @param {string} id @param {any} patch */
export const mark = (id, patch) => store.update(id, patch);
/** The best picture of a photo there is without opening it: its kept view (its edit, about the screen's size), else its
 * camera JPEG, else its tile. @param {string} id @returns {Promise<string>} */
export async function pictureOf(id) {
  const f = await store.viewFile?.(id).catch(() => null);
  if (f && record(id)?.view) return URL.createObjectURL(f);
  return (await store.jpegUrl(id).catch(() => '')) || store.urlNow(id);
}
/** The camera's own JPEG (the loupe's first picture). @param {string} id */
export const jpegOf = (id) => store.jpegUrl(id);
/** Opens a photo in the editor (as the Library does: the shell opens it and goes to the editor). @param {string} id */
export function openInEditor(id) {
  if (shellOn()) { emit('library:open', { id }); return; }
  void S.open(id).then(() => document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' })));
}
