// @ts-check
// The viewer's one door to the other packages (WP10; docs/design/EDITOR-ARCHITECTURE.md §7.2). Everything the viewer,
// compare, survey, the scopes and verify need from outside ui/viewer comes through here, each with a fallback that
// works today. Above all the DRAWING, one adapter with two implementations behind `render.pipeline` (§9.1): the render
// graph's (graph-draw.js: `openPhoto(source)` → `viewport(canvas)` → `show(edit, view, tierCap)`, and `render(req)` for
// another edit), the default, and the classic one (classic-draw.js: app/session.js, app/zoom.js's detail, engine/full.js
// `region`), the escape hatch and the only one with real stages today. The badge, compare, survey, the scopes, the aids
// and verify ask `drawer()` and never know which draws.
//
//   the photo      app/session.js (WP5's): the photo open, its fitted canvas, `alone`/`settle`;
//   the zoom       app/zoom.js and its stage (zoom-note.js), ours, hosted in the viewer's element: it moves the photo
//                  for both drawers, and makes the detail itself only for the classic one;
//   the document   app/doc/open.js (variants, snapshots, history steps) and doc/legacy.js (`toState`: an Edit as the
//                  State the classic session draws; `fromState` the other way, for the graph), clipboard for "copy";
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
/** @type {any} */ let tiles = null;
/** @type {any} */ let store = null;
/** @type {any} */ let settingsMod = null;
/** @type {any} */ let routerMod = null;
/** @type {any} */ let bus = null;
/** @type {any} */ let O = null;
/** @type {any} */ let legacy = null;
/** @type {any} */ let clip = null;
/** @type {any} */ let work = null;
/** @type {any} */ let mem = null;
/** @type {any} */ let fine = null;
/** @type {any} */ let hostMod = null;
/** @type {any} */ let pace = null;
/** @type {any} */ let timings = null;

/** Resolves once the photo, the zoom and the shell can be read; never rejects for a package not there yet. */
export const ready = (async () => {
  [S, Z, N, store] = await Promise.all([load('../../app/session.js'), load('../../app/zoom.js'), load('../../app/zoom-note.js'), load('../../app/store.js')]);
  [settingsMod, routerMod, bus, O, legacy, clip, work, mem, fine, hostMod, pace] = await Promise.all([opt('../../app/settings.js'), opt('../../app/router.js'), opt('../../app/bus.js'),
    opt('../../app/doc/open.js'), opt('../../app/doc/legacy.js'), opt('../../app/doc/clipboard.js'), opt('/lab/engine/work.js'), opt('/lab/engine/gpu-memory.js'), opt('../../app/zoom-fine.js'),
    opt('../shell/host.js'), opt('../../app/pace.js')]);
  [tiles, timings] = await Promise.all([opt('../../app/tiles.js'), opt('../../app/timings.js')]);
  if (settingsMod?.ready) await settingsMod.ready.catch(() => {});
})();

// ---- the shell ------------------------------------------------------------------------------------------------------
/** Whether the router runs this page (it is not there when it failed to load). */
export const shellOn = () => !!routerMod?.current;
/** The route shown (the router's), or null without it. */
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
/** Hears individual tile completions without re-rendering the entire editor. @param {(key: string, url: string) => void} fn */
export function onTile(fn) {
  const ev = tiles?.tileEvents;
  if (!ev) return () => {};
  const f = (/** @type {Event} */ e) => { const d = /** @type {CustomEvent} */ (e).detail; if (d?.key) fn(d.key, d.url); };
  ev.addEventListener('tile', f);
  return () => ev.removeEventListener('tile', f);
}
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
export function photo() { const c = S?.current(); return c ? { id: c.id, name: c.name, plain: !!c.plain, whole: !!(S.whole() || (S.ready && S.graphNow?.())), ready: !!S.ready } : null; }
/** The edit as it stands (the session's State). */
export const stateNow = () => S.state();
/** The engine's making line (engine/work.js `making`: "Loading full detail", "Loading Starfish"…). */
/** Keeps one timing (app/timings.js `note`: the phone's reports). @param {string} kind @param {number} ms @param {Record<string, number | string>} more */
export const timing = (kind, ms, more) => { try { timings?.note?.(kind, ms, more); } catch (e) { console.error(e); } };
/** An error the viewer went on from, for the phone's reports (app/timings.js `fault`). @param {string} where @param {unknown} err @param {Record<string, number | string>} [more] */
export const fault = (where, err, more) => { try { timings?.fault?.(where, err, more); } catch (e) { console.error(e); } };
export const making = () => work?.making?.() || '';
/** @param {() => void} fn */ export const onMaking = (fn) => work?.onMaking?.(fn);
/** Whether `bytes` of GPU memory may be asked now (engine/gpu-memory.js). @param {number} bytes */
export const room = (bytes) => (mem?.room ? mem.room(bytes) : true);
/** The GPU memory a screen view of w × h asks (zoom-fine.js). @param {number} w @param {number} h */
export const viewMem = (w, h) => (fine?.viewMem ? fine.viewMem(w, h) : w * h * 50);

/** Whether a State's look (camera profile, .cube) differs from the photo's own now: `withEdit` cannot lay it. @param {any} st */
export const lookDiffers = (st) => { const c = S?.current(); return !!c && drawer().kind === 'classic' && ((st.profile || '') !== (c.profile || '') || (st.cube || '') !== (c.cube || '')); };

// ---- the drawing: one adapter, two implementations (§9.1: the render graph by default, classic the escape hatch) -------
/** @typedef {{ stage: string, progress: number, why: string }} Stage   stage: 'draft' | 'preview' | 'full' | 'starfish'
 * @typedef {{ im: ImageData, X: number, Y: number, w: number, h: number }} Region
 * @typedef {{ kind: 'classic' | 'graph', why: string, stage: () => Stage, onStage: (fn: () => void) => () => void,
 *   attach: (o: { root: HTMLElement, view: () => any }) => () => void, moved: (resting: boolean) => void, cap: (tier: 'full' | 'best') => void,
 *   altFit: (st: any, o?: { light?: boolean }) => Promise<ImageData | null>, altRegion: (st: any, X: number, Y: number, w: number, h: number, stop?: () => boolean, o?: { light?: boolean }) => Promise<Region | null>,
 *   exportRegion: (X: number, Y: number, w: number, h: number) => Promise<ImageData | null>, shown: () => Promise<(Region & { stage: string }) | null>,
 *   pixels: () => Promise<ImageData | null>, release: () => void, pause?: (on: boolean) => void }} Drawer */
let graphMod = /** @type {any} */ (null), classicMod = /** @type {any} */ (null), injected = /** @type {any} */ (null), graphWhy = '';
const drawers = /** @type {Promise<void>} */ (ready.then(async () => { [classicMod, graphMod] = await Promise.all([load('./classic-draw.js'), opt('./graph-draw.js')]); }));
/** Resolves once both drawers are loaded. */ export const drawReady = drawers;
/** The pipeline asked for (Settings › Rendering › Advanced, `render.pipeline`; the graph by default, §9.1). */
export const pipeline = () => (injected ? 'graph' : typeof S?.pipeline === 'function' ? S.pipeline() : String(setting('render.pipeline', 'graph')) === 'classic' ? 'classic' : 'graph');   // (the session's: Settings', or classic for a photo the graph failed, or for the session after three)
/** The badge's line when the graph could not draw the open photo ("Standard pipeline: …"), else ''. */
export const pipelineNote = () => { try { return S?.pipelineNote?.() || ''; } catch { return ''; } };
/** The drawer in use: the graph's where it is asked for and has a photo to draw (WP5's session hands one over as
 * `photo()`, or a test stands one up: `useGraph`); else classic, and `graphWhy` says why. @returns {Drawer} */
export function drawer() {
  if (pipeline() === 'graph' && graphMod) {
    const g = graphMod.graphDrawer(injected);
    if (g) { graphWhy = ''; return g; }
    graphWhy = graphMod.why() || 'The render graph has no photo to draw yet';
  }
  return classicMod.classic;
}
/** Why the graph is not drawing though it is asked for ('' when it is, or classic is asked for). */
export const whyNotGraph = () => (pipeline() === 'graph' && drawer().kind === 'classic' ? graphWhy : '');
/** A test, or WP5's session before it hands one over itself: the graph photo to draw (a PhotoGraph) and the edit it shows
 * (a document Edit, or a function giving it). null goes back to the session's. @param {{ photo: any, edit: any } | null} g */
export function useGraph(g) { injected = g; drawerEvents.dispatchEvent(new Event('change')); }
export const drawerEvents = new EventTarget();
/** Hears every change of the main view's stage, whoever draws it ('stage'). */
export const stageEvents = new EventTarget();
void ready.then(() => N.stageEvents.addEventListener('stage', () => { if (drawer().kind === 'classic') stageEvents.dispatchEvent(new Event('stage')); }));
// the session opened the photo on the graph, or put it on classic (a fallback): the viewer swaps drawers
let lastDrawer = /** @type {any} */ (null);
void drawers.then(() => { lastDrawer = drawer(); S.events.addEventListener('change', () => { const d = drawer(); if (d !== lastDrawer) { lastDrawer = d; drawerEvents.dispatchEvent(new Event('change')); } }); });
/** The open document's events (doc/open.js), for the graph drawer to follow the edit. */
export const docEvents = () => O?.events || null;
/** @param {any} st @param {{ light?: boolean }} [o] */ export const altFit = (st, o) => drawer().altFit(st, o);
/** @param {any} st @param {number} X @param {number} Y @param {number} w @param {number} h @param {() => boolean} [stop] @param {{ light?: boolean }} [o] */
export const altRegion = (st, X, Y, w, h, stop, o) => drawer().altRegion(st, X, Y, w, h, stop, o);
/** @param {number} X @param {number} Y @param {number} w @param {number} h */ export const exportRegion = (X, Y, w, h) => drawer().exportRegion(X, Y, w, h);
/** What the main view shows at full size now, readable. */ export const shownRegion = () => drawer().shown();
/** The stage of the main view, whoever draws it. */ export const stage = () => drawer().stage();
/** The fitted picture's pixels as drawn. */ export const pixels = () => drawer().pixels();
/** Lets the extra views go. */ export const releaseExtra = () => { classicMod?.classic.release(); graphMod?.release?.(); };
/** A document Edit for a State (the graph draws Edits): the one it came from, else made over the open document's. @param {any} st */
export function editOf(st) {
  if (!st) return O?.current?.()?.edit || null;
  if (st.__edit) return st.__edit;
  try { if (legacy?.fromState && O?.current?.()) return legacy.fromState(st, O.current().edit); } catch { /* not convertible */ }
  return st;
}
/** A State that remembers the document Edit it was made from (not part of its JSON). @param {any} st @param {any} edit */
const withEditOf = (st, edit) => (st ? Object.defineProperty(st, '__edit', { value: edit, enumerable: false }) : st);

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
    S.versions().slice(1).forEach((/** @type {any} */ v, /** @type {number} */ i) => out.push({ kind: 'version', id: String(i + 1), name: v.name }));
  }
  for (const p of store.photos()) if (p.id !== c.id && out.length < 80) out.push({ kind: 'photo', id: p.id, photo: p.id, name: p.name });
  return out;
}
/** A source's edit as the State the session draws, or for another photo `{ photo }`; null where it is gone.
 * @param {Source} s @returns {any} */
export function stateOf(s) {
  if (!S?.current()) return null;
  if (s.kind === 'current') return S.state();
  if (s.kind === 'original') {
    if (docOn()) { const e0 = O.editAtStep(0); if (e0) return withEditOf(legacy.toState(e0), e0); }
    return S.versions()[0]?.st || null;
  }
  if (s.kind === 'version') return S.versions()[Number(s.id)]?.st || null;
  if (s.kind === 'photo') return { photo: s.photo || s.id };
  if (docOn()) {
    const d = O.doc();
    if (s.kind === 'variant') { const v = d?.variants.find((/** @type {any} */ x) => x.id === s.id); return v ? withEditOf(legacy.toState(v.edit), v.edit) : null; }
    if (s.kind === 'snapshot') { const v = d?.variants.find((/** @type {any} */ x) => x.id === d.current), x = v?.snapshots.find((/** @type {any} */ y) => y.id === s.id); return x ? withEditOf(legacy.toState(x.edit), x.edit) : null; }
    if (s.kind === 'step') { const e = O.editAtStep(Number(s.id)); return e ? withEditOf(legacy.toState(e), e) : null; }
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
  if (f && record(id)?.view) { const u = URL.createObjectURL(f); own.add(u); return u; }
  return (await store.jpegUrl(id).catch(() => '')) || store.urlNow(id);
}
const own = /** @type {Set<string>} */ (new Set());
/** Lets go of a picture `pictureOf` made (the store's own are kept by the store). @param {string} url */
export const dropPicture = (url) => { if (own.delete(url)) URL.revokeObjectURL(url); };
/** The camera's own JPEG (the loupe's first picture). @param {string} id */
export const jpegOf = (id) => store.jpegUrl(id);
/** Opens a photo in the editor (as the Library does: the shell opens it and goes to the editor). @param {string} id */
export function openInEditor(id) {
  emit('library:open', { id });
}
