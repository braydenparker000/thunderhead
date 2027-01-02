// @ts-check
// The editor tools' one door to the other packages (WP7; docs/design/EDITOR-ARCHITECTURE.md §7.2): every import from
// outside ui/editor, ui/controls, ui/tools and ui/looks is here, each with a fallback that works today, so the tools
// can be built and used while the packages they stand on are built beside them.
//
//   the document   WP5's doc/open.js: since the switch-over (2026-12-02) the session opens every photo's document and
//                  draws from it, so the tools read and write it directly (set/batch/replace, its own Undo, History,
//                  variants and snapshots). legacy-doc.js remains only as what answers while no photo is open.
//                  The tools DRIVE THE REAL ENGINE: one draft frame a display frame while a finger is down (app/pace.js
//                  counts fingers; session.js draws), one op a gesture.
//   the viewer     WP10's ui/viewer/viewer.js when it is there; until then the photo slot today's boards use
//                  (`data-keep="photo"` filled by session.js, zoomed by app/zoom.js).
//   settings       WP6's app/settings.js (`ui.sliderSensitivity`, `ui.sheetStart`, `ui.haptics`); until
//                  it answers, defaults, kept for this browser.
//   the shell      WP6's router (`registerScreen`, `back`); haptics (app/haptic.js); the undo line (app/told.js).
// Modules are imported by a path held in a variable where they belong to another package, so the type check of this
// package does not follow into theirs (tsconfig.json lists our files only).
import { CONTROLS, COLOURS, WB_MODES, WB_NAMES, control, controlAt } from '../../app/doc/controls.js';
import { GROUPS, DEFAULT_GROUPS, pick, lay, held } from '../../app/doc/groups.js';
import { env } from '../controls/h.js';
import { sessionDoc } from './legacy-doc.js';

export { CONTROLS, COLOURS, WB_MODES, WB_NAMES, control, controlAt, GROUPS, DEFAULT_GROUPS };

const at = (/** @type {string} */ p) => new URL(p, import.meta.url).href;
/** @param {string} p */
const load = (p) => import(/* @vite-ignore */ at(p));

/** @typedef {import('./legacy-doc.js').DocLike} DocLike */
/** @type {any} */ let S = null;            // app/session.js
/** @type {any} */ let O = null;            // app/doc/open.js
/** @type {any} */ let legacy = null;       // app/doc/legacy.js
/** @type {any} */ let schema = null;       // app/doc/schema.js
/** @type {any} */ let haptic = null;
/** @type {any} */ let told = null;
/** @type {any} */ let settingsMod = null;
/** @type {any} */ let routerMod = null;
/** @type {any} */ let tilesMod = null;
/** @type {any} */ let looksMod = null;
/** @type {any} */ let storeMod = null;
/** @type {any} */ let scopeMod = null;
/** @type {any} */ let clipMod = null;
/** @type {any} */ let stylesMod = null;
/** @type {any} */ let xmpMapMod = null;
/** @type {any} */ let startsMod = null;
/** @type {any} */ let fujiMod = null;
/** @type {DocLike | null} */ let fallback = null;

/** Loads what the tools need. Resolves once the session (or the document) can be read; never rejects for a package
 * that is not there yet. */
export const ready = (async () => {
  [S, legacy, schema] = await Promise.all([load('../../app/session.js'), load('../../app/doc/legacy.js'), load('../../app/doc/schema.js')]);
  const opt = (/** @type {string} */ p) => load(p).catch(() => null);
  [O, haptic, told, settingsMod, routerMod, tilesMod, looksMod, storeMod, scopeMod, clipMod, stylesMod, xmpMapMod, startsMod, fujiMod] = await Promise.all([
    opt('../../app/doc/open.js'), opt('../../app/haptic.js'), opt('../../app/told.js'),
    opt('../../app/settings.js'), opt('../../app/router.js'), opt('../../app/tiles.js'), opt('../../app/looks.js'), opt('../../app/store.js'), opt('../../app/scope.js'),
    opt('../../app/doc/clipboard.js'), opt('../../app/doc/styles.js'), opt('../../app/doc/xmp-map.js'), opt('../../app/starts.js'), opt('../../../lab/engine/fuji-makernote.js'),
    lookNet(),
  ]);
  fallback = sessionDoc(S, legacy, schema, { pick, lay, held, controlAt, control });
  env.tick = (kind) => { try { haptic?.tick(kind); } catch { /* no buzz */ } };
  env.sensitivity = () => Number(setting('ui.sliderSensitivity', 1)) || 1;
  env.draft = (on) => { try { S?.setDraft?.(on); } catch { /* none */ } };
  env.absolute = () => setting('ui.sliderAbsolute', false) === true;
  // (changed on the Settings screen with a photo open: heard here too, or "Adjust with" waited for the next photo)
  settingsMod?.events?.addEventListener?.('change', (/** @type {any} */ e) => settingEvents.dispatchEvent(new CustomEvent('change', { detail: e.detail || {} })));
})();

/** Whether the tools read and write the edit document: the open photo's document is open (the session opens it). */
export const onDocs = () => !!(O && S?.current() && O.current()?.photo === S.current().id);
/** The document the tools read and write. @returns {DocLike} */
export function doc() {
  if (onDocs()) return docOfOpen();
  return /** @type {DocLike} */ (fallback);
}
/** Paths the engine does not draw yet (EDITOR-ARCHITECTURE §9.1; graph/params.js `frameArgs` draws the rest). */
const UNDRAWN = new Set(/** @type {string[]} */ ([]));
/** Paths drawn from a RAF's sensor data only: Starfish, XD Detail, Enhance and the Method (graph/nodes/sensor-photo.js `sceneProducer`), hot
 * pixels (the raw node), and Noise's Detail and Contrast and Sharpening's Masking (the sensor's denoise n2 and deconvolution rl2:
 * full.js, graph/nodes/detail.js). A JPEG has none of these passes, so on one they would be dead controls (§6). */
const SENSOR_ONLY = new Set(['detail.noise.starfish', 'detail.noise.xd', 'detail.noise.enhance', 'detail.noise.method', 'detail.noise.hot', 'detail.noise.detail', 'detail.noise.contrast', 'detail.sharpen.masking']);

/** The two settings only one network has: XD Detail is Anvil's, and Enhance (docs/product/apps/PHOTOS.md) the strength of the
 * layer Supercell's second end draws, likely fine texture the sensor did not record. Each is a path of its own, so an edit made
 * with one network never switches on what the other draws. */
const net = { supercell: false, enhance: false };
const offered = (/** @type {string} */ p) => (p === 'detail.noise.enhance' ? net.enhance : p === 'detail.noise.xd' ? !net.supercell : true);
/** 'change' when the network that runs here is found to be another than was thought (compiled: engine/net-super-store.js). */
export const networkEvents = new EventTarget();
async function lookNet() {
  const m = await load('../../../lab/engine/net-super-store.js').catch(() => null), supercell = !!(await m?.superNow().catch(() => '')), enhance = !!(await m?.enhances().catch(() => false));
  if (supercell === net.supercell && enhance === net.enhance) return;
  Object.assign(net, { supercell, enhance }); networkEvents.dispatchEvent(new Event('change'));
}
globalThis.addEventListener?.('th-model', () => void lookNet());

let openHeld = false;
/** The gesture under way and what its control was before it: a drag that ends where it began leaves no step behind. */
let began = { g: '', p: '', v: /** @type {any} */ (null) };
const alike = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** doc/open.js seen through the tools' face. The white's numbers under "As shot" are the shot's (the session knows
 * them); where a value starts is the document's (`startOf`: its camera start, its ISO noise, a JPEG's own); before/after
 * draws an edit for a moment through the session (`preview`), nothing saved. @returns {DocLike} */
function docOfOpen() {
  const fb = /** @type {DocLike} */ (fallback);
  const shot = (/** @type {string} */ p) => (p === 'wb.temp' ? S.shotWb()[0] : p === 'wb.tint' ? S.shotWb()[1] : undefined);
  const get = (/** @type {string} */ p) => (O.get('wb.mode') === 'shot' && shot(p) !== undefined ? shot(p) : O.get(p));
  /** @param {string} p @param {any} v @param {string} g @param {string} [label] @param {boolean} [done] */
  const put = (p, v, g, label, done) => {
    if (g && (began.g !== g || began.p !== p)) began = { g, p, v: get(p) };
    if (typeof v === 'number' || !alike(v, O.get(p))) O.set(p, v, { gesture: g || undefined, label });
    if (done && g) { if (alike(get(p), began.v)) O.drop(g); began = { g: '', p: '', v: null }; }
  };
  const startOf = (/** @type {string} */ p) => shot(p) ?? O.startOf(p);
  return {
    ...fb,
    mode: 'doc', ready: () => true,
    get, startOf, shotOf: shot,
    renders: (p) => offered(p) && !UNDRAWN.has(p) && !(SENSOR_ONLY.has(p) && !!S?.current()?.plain),   // (a layer's Noise draws from 2026-12-02: finish.js, at 100 % and in the export)
    edited: (p) => { const a = get(p), b = startOf(p); return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-6 : JSON.stringify(a ?? null) !== JSON.stringify(b ?? null) && !(p.startsWith('curves') && !a); },
    input: (p, v, g) => put(p, v, g), commit: (p, v, g, label) => put(p, v, g, label, true),
    batch: (pairs, label, g) => O.batch(pairs, label, 'ui', g ? { gesture: g } : {}), drop: (g) => O.drop(g),
    reset: (paths, label) => {
      const pairs = /** @type {[string, any][]} */ (paths.filter((p) => p !== 'wb.temp' && p !== 'wb.tint').map((p) => [p, O.startOf(p)]));
      if (paths.some((p) => p === 'wb.temp' || p === 'wb.tint')) pairs.push(['wb', { ...O.get('wb'), mode: 'shot', temp: S.shotWb()[0], tint: S.shotWb()[1] }]);
      return O.batch(pairs, label);
    },
    compare: (paths, on) => {
      if (on) { openHeld = true; const e = O.current()?.edit; if (!e) return; if (paths === '*') { S.hold(true); S.preview(O.editAtStep(0)); } else S.preview((/** @type {any} */ x) => paths.reduce((y, p) => (p === 'wb.temp' || p === 'wb.tint' ? { ...y, wb: { ...y.wb, mode: 'shot' } } : setPath(y, p, O.startOf(p))), x)); void S.draw(); }
      else if (openHeld) { openHeld = false; if (paths === '*') S.hold(false); S.preview(null); void S.draw(); }
    },
    comparing: () => openHeld,
    replace: (e, label, g) => O.replace(e, label, 'ui', g ? { gesture: g } : {}), edit: () => O.current()?.edit || null,
    undo: () => { const h = O.history(), it = h.items[h.at - 1]; return O.undo() ? it?.label || 'a change' : ''; },
    redo: () => { const h = O.history(), it = h.items[h.at]; return O.redo() ? it?.label || 'a change' : ''; },
    canUndo: () => O.canUndo(), canRedo: () => O.canRedo(),
    history: () => { const x = O.history(); return { items: x.items.map((/** @type {any} */ i) => ({ label: i.label, t: i.t })), at: x.at, base: x.base }; }, goto: (i) => O.goto(i),
    // variants and snapshots: the document's own (written with it)
    variants: () => O.variants(), newVariant: (fromId, name) => O.newVariant(fromId, name), switchVariant: (id) => { O.switchVariant(id); }, renameVariant: (id, name) => O.renameVariant(id, name), deleteVariant: (id) => { O.deleteVariant(id); },
    snapshots: () => O.snapshots(), snapshot: (name) => O.snapshot(name), applySnapshot: (id) => { O.applySnapshot(id); }, editSnapshot: (id, name) => O.editSnapshot(id, name),
    onChange: (fn) => { const f = () => fn(); O.events.addEventListener('change', f); const off = fb.onChange(fn); return () => { O.events.removeEventListener('change', f); off(); }; },
  };
}
/** @param {any} e @param {string} p @param {any} v */
const setPath = (e, p, v) => { const k = p.split('.'), out = { ...e }; let at = out; for (let i = 0; i < k.length - 1; i++) { at[k[i]] = { ...(at[k[i]] || {}) }; at = at[k[i]]; } at[k[k.length - 1]] = v; return out; };

// ---- the engine's extras (the fallback's: WP5/WP10 move these behind doc and viewer in wave 2) ------------------------
export const engine = {
  /** Auto for the Light controls (engine/auto.js), one op. */ auto: () => S?.auto(),
  /** Auto white balance. */ autoWb: () => S?.autoWb(),
  /** A white balance preset by mode ('daylight'…). @param {string} mode */ setWb: (mode) => S?.setWb(WB_NAMES[mode] || 'As shot'),
  /** The kelvin a preset stands for (Auto: read from the photo). @param {string} mode */ wbKelvin: (mode) => { try { return S?.wbKelvin(WB_NAMES[mode]) || 0; } catch { return 0; } },
  /** The eyedropper: the next tap on the photo makes what is under it neutral. @param {boolean} [on] */ pickWhite: (on) => S?.pickWhite(on),
  armed: () => !!S?.armed?.(),
  /** The white eyedropper's tap, as shares of the shown picture. @param {number} u @param {number} v */ whiteAt: (u, v) => S?.pickAt(u, v),
  /** The camera profiles and film simulations for this photo. @returns {{ id: string, label: string, mono: boolean, asShot: boolean }[]} */ looks: () => (S?.current() ? S.looks() : []),
  look: () => S?.look() || '', pickLook: (/** @type {string} */ id) => S?.pickLook(id),
  cubeOn: () => S?.cubeOn() || '', pickCube: (/** @type {string} */ id) => S?.pickCube(id),
  /** Kept looks: '.cube' tables and the owner's own (styles). @param {'cube' | 'mine'} kind @returns {any[]} */ kept: (kind) => looksMod?.list(kind) || [],
  keptGet: (/** @type {string} */ id) => looksMod?.get(id) || null,
  addMine: (/** @type {string} */ name, /** @type {any} */ st) => looksMod?.addMine(name, st),
  removeKept: (/** @type {string} */ id) => looksMod?.remove(id),
  keptReady: () => looksMod?.ready || Promise.resolve(),
  /** The legacy whole state (for a style saved today: app/looks.js keeps States). */ state: () => S?.state(),
  /** A small picture of the photo wearing a look (app/tiles.js): '' until made. @param {string} key @param {any} st @param {number} w @param {any} [more] */
  tile: (key, st, w, more) => (tilesMod && S?.current() ? tilesMod.tile(key, st, w, more) : ''),
  jpeg: () => S?.jpeg() || '',
  /** The photo's histogram: 256 bins of R, G and B (null until made). */ histogram: async () => { try { return await S?.histogram(); } catch { return null; } },
  /** The fitted photo's pixels (the colour picker and the range view read them). @returns {Promise<ImageData | null>} */ pixels: async () => { try { return await S?.pixels(); } catch { return null; } },
  /** What is on the screen now, maybe not at its full quality yet: there at once, where `pixels` may have to wait for a whole frame. Zoomed in, it is the part of the photo that shows (pick.js `seenAt` reads a place of it); null with a mask over it. @returns {Promise<null | import('./pick.js').Seen>} */ near: async () => { try { return await S?.hooks?.near?.() || null; } catch { return null; } },
  /** Shows a ColorRange reach mask on the GPU (−1: off). @param {number} i */ showRange: (i) => S?.showRange?.(i),
  /** Whether a frame is being drawn (tests wait on it). */ busy: () => !!S?.busy(),
  stamp: () => S?.stamp?.() || 0,
};

/** The open photo: id, file name, the shot line, kind; null when none is open. */
export function photo() {
  const c = S?.current();
  if (!c) return null;
  const rec = storeMod?.photos?.().find((/** @type {any} */ p) => p.id === c.id);
  return { id: c.id, name: c.name || rec?.name || '', kind: c.plain ? 'jpeg' : (rec?.kind || 'raf'), shot: rec?.shot || null, record: rec || null, line: (() => { try { return S.kindLine(); } catch { return ''; } })(),
    /** How it was shot, as a camera's top line says it (23mm f/5.6 1/250 ISO 160). */ how: (() => { try { return S.shotLine(rec?.shot).replace(/ mm/, 'mm').replaceAll(' · ', ' '); } catch { return ''; } })(), status: c.status || '' };
}
/** The session's own changes (a photo opened, a frame, a status line): `fn` hears each. @param {() => void} fn */
export function onSession(fn) { const f = () => fn(); S?.events.addEventListener('change', f); return () => S?.events.removeEventListener('change', f); }
/** Hears individual look/recipe tile completions without global editor re-renders. @param {(key: string, url: string) => void} fn */
export function onTile(fn) {
  const ev = tilesMod?.tileEvents;
  if (!ev) return () => {};
  const f = (/** @type {Event} */ e) => { const d = /** @type {CustomEvent} */ (e).detail; if (d?.key) fn(d.key, d.url); };
  ev.addEventListener('tile', f);
  return () => ev.removeEventListener('tile', f);
}
/** Pauses/resumes background tile generation while a look or recipe strip is actively scrolling. @param {boolean} on */
export function tilesScrolling(on) { tilesMod?.scrolling?.(on); }

// ---- the viewer (WP10) ------------------------------------------------------------------------------------------------
/** @type {any} */ let viewerMod = null;
/** The viewer module once `mountViewer` has loaded it (its `holdBefore`, `compareKey`), else null. */
export const viewer = () => viewerMod;
/** Hosts the photo in `el`: WP10's viewer when it is there, else today's slot (session.js fills it, zoom.js zooms it).
 * Returns what puts it away. @param {HTMLElement} el */
export async function mountViewer(el) {
  const v = await load('../viewer/viewer.js').catch(() => null);
  viewerMod = v && typeof v.mount === 'function' ? v : null;
  if (v && typeof v.mount === 'function') { const r = await v.mount(el); return () => (typeof r === 'function' ? r() : v.unmount?.(el)); }
  const slot = document.createElement('div');
  slot.className = 't2-photo-slot'; slot.dataset.keep = 'photo';
  // (no data-zoom: app/zoom.js lays its layer in the old 412-wide design frame, which this screen does not use; the
  // photo is shown fitted until WP10's viewer brings zoom and 100 % here: a hook asked of WP10)
  el.append(slot);
  document.dispatchEvent(new CustomEvent('dc:keep', { detail: slot }));   // session.js puts the photo in it (as dc.js does for a board's slot)
  return () => slot.remove();
}

// ---- settings (WP6) ---------------------------------------------------------------------------------------------------
const LOCAL = 'th.tools2.';
/** A setting: WP6's when it knows the key, else this browser's copy, else `def`. @param {string} key @param {any} def */
export function setting(key, def) {
  try { if (settingsMod?.setting) { const v = settingsMod.setting(key); if (v !== undefined && v !== null) return v; } } catch { /* not a key it knows */ }
  try { const s = localStorage.getItem(LOCAL + key); if (s !== null) return JSON.parse(s); } catch { /* none kept */ }
  return def;
}
/** @param {string} key @param {any} v */
export function setSetting(key, v) {
  try { if (settingsMod?.set) { settingsMod.set(key, v); } } catch { /* not a key it knows: kept here */ }
  try { localStorage.setItem(LOCAL + key, JSON.stringify(v)); } catch { /* not kept */ }
  settingEvents.dispatchEvent(new CustomEvent('change', { detail: { key } }));
}
export const settingEvents = new EventTarget();

// ---- the shell (WP6) and small things -----------------------------------------------------------------------------------
/** A line over the photo for a moment (the undo line, app/told.js). @param {string} text */
export const say = (text) => { try { told?.tell(text); } catch { /* none */ } };
/** A haptic tick. @param {'detent' | 'end' | 'done'} kind */
export const tick = (kind) => env.tick(kind);
/** Registers the editor screen with WP6's router, when there is one. @param {any} screen */
export function registerScreen(screen) { try { routerMod?.registerScreen?.('editor', screen); return !!routerMod?.registerScreen; } catch { return false; } }
/** Back one place: the router's. */
export function back() {
  if (routerMod?.back) { routerMod.back(); return; }
  history.back();
}
/** The tab the router's place names now, when it is the editor's ('' else): a tab asked for while the editor mounted. */
export function routeTool() { try { const r = routerMod?.current?.(); return r?.screen === 'editor' && typeof r.tool === 'string' ? r.tool : ''; } catch { return ''; } }
/** The router's place patched (the tool in the address). @param {any} patch */
export function setRoute(patch) { try { if (routerMod?.current?.().screen === 'editor') routerMod.replace(patch); } catch { /* not the router's place */ } }
/** Opens Export for the open photo. */
export function openExport() { routerMod?.go?.({ screen: 'export', photos: 'open', from: 'editor' }); }
/** Opens the editor's settings (WP6). */
export function openSettings() {
  if (routerMod?.go) { routerMod.go({ screen: 'settings' }); return; }
  say('Settings › Photos holds the editor settings');
}
/** The histogram as the curve board draws it (app/scope.js), for the curve editor's background. */
export const scope = () => { try { return scopeMod?.scope(!S?.drafting?.()) || null; } catch { return null; } };
/** What reads the photo's histogram for a room that shows it: asked when the photo was drawn anew since, and asked again a few times
 * while there is none yet (a room opened over a photo still being drawn stood without one). @param {() => boolean} on @param {(hg: any) => void} use */
export function histogramFor(on, use) {
  let stamp = -1, late = 0, asked = 0, tries = 0;
  const read = async () => {
    clearTimeout(late);
    const s = engine.stamp(); if (!on() || s === stamp) return;
    const me = ++asked, hg = await engine.histogram(); if (me !== asked || !on()) return;
    if (hg) { stamp = s; tries = 0; use(hg); } else if (++tries < 20) late = window.setTimeout(read, 300);
  };
  return () => { tries = 0; void read(); };
}
/** Whether a finger works a control now (frames are drafts). */
export const drafting = () => !!S?.drafting?.();
/** The photos on this phone (the info sheet's file facts). */
export const photos = () => storeMod?.photos?.() || [];
/** The modules themselves, for the looks importer (app/looks.js, app/xmp.js, app/pack.js keep their own maths). */
export const looksImport = () => Promise.all([looksMod ? Promise.resolve(looksMod) : load('../../app/looks.js'), load('../../app/xmp.js'), load('../../app/pack.js')]);
/** Keeps a zip of camera profiles as this phone's profile set (engine/profiles.js); the next photo opened reads it. @param {ArrayBuffer} buf */
export const keepProfiles = async (buf) => { await (await load('../../../lab/engine/profiles.js')).saveSet(buf); (await load('../../app/session.js')).forgetProfiles(); };
/** The Fuji recipes (app/recipes.js). */
export const recipes = () => load('../../app/recipes.js');
/** The open photo's parsed Fujifilm MakerNote recipe, or null. */
export const fuji = () => S?.fuji?.() || null;
/** Human-readable [label, value] rows for the Info sheet's in-camera recipe section. @param {any} [f] @returns {[string, string][]} */
export const fujiFacts = (f = fuji()) => (fujiMod?.recipeFacts && f ? fujiMod.recipeFacts(f) : []);
/** Applies the photo's in-camera Fujifilm MakerNote recipe onto the open edit in one history step. */
export async function matchCameraRecipe() {
  const f = fuji();
  if (!f) { say('No Fujifilm camera recipe in this file'); return null; }
  const R = await recipes();
  const name = f.filmSimulation || 'Camera recipe';
  const left = R.wear({ id: 'camera', name, sensor: '', camera: '', page: '', set: f });
  say(left.length ? `Matched ${name} · ${left.length} kept from camera` : `Matched ${name} camera recipe`);
  return { film: name, left };
}
/** The ids of controls in a tab, in the table's order. @param {string} tab */
export const controlsOf = (tab) => CONTROLS.filter((d) => d.tab === tab);
/** Whether moving a control changes the picture with the engine as it is now (no dead controls: §6 WP7): since the
 * switch-over the session draws the document (graph/params.js `frameArgs`), so all but `UNDRAWN` do. @param {string} path */
export function renders(path) {
  if (!offered(path)) return false;
  if (preview()) return true;
  return onDocs() ? doc().renders(path) : !!fallback?.renders(path);
}
/** `?tools=2&wip=1`: every tool shown, also those the engine does not draw yet (marked), to look at the layout. */
export const preview = () => /[?&]wip=1\b/.test(location.search);
/** For tests: the session module (what the frame hash is read from). */
export const sessionModule = () => S;
export { COLOURS as MIX_COLOURS };
export const zero = () => fallback?.zero?.() || {};
/** A legacy whole state (a style kept by app/looks.js, a recipe's) as a document Edit, over the photo's own. @param {any} st */
export const editOfState = (st) => (legacy && schema ? legacy.fromState(st, doc().edit() || schema.emptyEdit()) : null);
/** Registers an editor sheet on the router's back-ladder when present; returns its close-rung fn or null.
 * @param {'sheet' | 'sub'} kind @param {string} id @param {() => void} onBack */
export function overlay(kind, id, onBack) {
  try { return routerMod?.overlay ? routerMod.overlay(kind, id, { onClose: (/** @type {string} */ why) => { if (why !== 'closed') onBack(); } }) : null; } catch { return null; }
}
/** Updates the open photo's Library marks (rating, flag, label). @param {Record<string, any>} patch */
export function markPhoto(patch) {
  const c = S?.current();
  return c && storeMod?.update ? storeMod.update(c.id, patch) : Promise.resolve();
}
/** Camera + lens starting defaults (app/starts.js). */
export const starts = {
  forWhat: (/** @type {any} */ shot) => (startsMod?.forWhat ? startsMod.forWhat(shot) : ''),
  startFor: (/** @type {any} */ shot) => (startsMod?.startFor ? startsMod.startFor(shot) : null),
  keepStart: (/** @type {any} */ shot, /** @type {any} */ st) => (startsMod?.keepStart ? startsMod.keepStart(shot, st) : false),
  dropStart: (/** @type {any} */ shot) => { startsMod?.dropStart?.(shot); },
};
/** Unified Editor/Library clipboard (app/doc/clipboard.js). */
export const clipboard = {
  held: () => clipMod?.held?.() || null,
  remembered: () => clipMod?.remembered?.() || [...DEFAULT_GROUPS],
  remember: (/** @type {string[]} */ gs) => { clipMod?.remember?.(gs); },
  copy: (/** @type {{ name?: string, groups?: string[] }} */ o) => clipMod?.copy?.(o) || null,
  paste: (/** @type {string[]} */ gs) => !!clipMod?.paste?.(gs),
  pasted: (/** @type {any} */ edit, /** @type {any} */ c, /** @type {string[]} */ gs) => clipMod?.pasted?.(edit, c, gs) || null,
  labelOf: (/** @type {any} */ c, /** @type {string[]} */ gs) => clipMod?.labelOf?.(c, gs) || 'Pasted',
};
/** Modern Edit styles (app/doc/styles.js), merging any legacy "Mine" looks converted via fromMine. */
export const styles = {
  list: async () => {
    const own = stylesMod?.listStyles ? await stylesMod.listStyles().catch(() => []) : [];
    const ids = new Set(own.map((/** @type {any} */ s) => s.id));
    await looksMod?.ready?.catch?.(() => {});
    const mine = (looksMod?.list?.('mine') || []).filter((/** @type {any} */ l) => l.st && !ids.has(l.id));
    const conv = stylesMod?.fromMine ? mine.map((/** @type {any} */ l) => ({ ...stylesMod.fromMine(l), pack: l.pack || '', _legacy: true })) : [];
    return [...own, ...conv];
  },
  saveCurrent: (/** @type {string} */ name, /** @type {string[] | undefined} */ groups = undefined) => (stylesMod?.saveCurrent ? stylesMod.saveCurrent(name, groups) : null),
  saveStyle: (/** @type {any} */ st) => (stylesMod?.saveStyle ? stylesMod.saveStyle(st) : null),
  deleteStyle: async (/** @type {string} */ id) => {
    if (stylesMod?.deleteStyle) await stylesMod.deleteStyle(id).catch(() => {});
    if (looksMod?.remove) await looksMod.remove(id).catch(() => {});
  },
  styled: (/** @type {any} */ e, /** @type {any} */ st, /** @type {{ groups?: string[], amount?: number }} */ o = {}) => (stylesMod?.styled ? stylesMod.styled(e, st, o) : e),
  labelOf: (/** @type {any} */ st, /** @type {{ groups?: string[], amount?: number }} */ o = {}) => (stylesMod?.labelOf ? stylesMod.labelOf(st, o) : `Style · ${st?.name || ''}`),
};
/** Parses a `.xmp` preset into a modern doc Style (preserving Calibration, Curves, Levels, B&W, AgX, Halation). @param {string} xml @param {string} file */
export const xmpStyle = (xml, file) => (xmpMapMod?.styleOfXmp && schema ? xmpMapMod.styleOfXmp(xml, schema.emptyEdit(), file) : null);
/** Legacy State preview for tiles.js showing the open photo wearing `style` at `amount` %. @param {any} style @param {number} [amount] */
export function stylePreviewState(style, amount = 100) {
  const cur = doc().edit();
  if (!cur || !legacy?.toState) return null;
  const e = stylesMod?.styled ? stylesMod.styled(cur, style, { amount }) : cur;
  return legacy.toState(e);
}
/** A clean baseline Edit for atomic Reset All (preserves camera start, ISO noise, shot WB, profile start, and process). @param {any} cur */
export function freshEdit(cur) {
  const kind = S?.current()?.plain ? 'jpeg' : 'raf';
  let base = schema.emptyEdit(kind);
  base.process = cur?.process ? { ...cur.process } : base.process;
  base.start = cur?.start ? { ...cur.start } : base.start;
  const swb = (() => { try { return S.shotWb(); } catch { return [5500, 0]; } })();
  base.wb = { mode: 'shot', temp: swb[0], tint: swb[1] };
  const pStart = doc().startOf('look.profile');
  if (typeof pStart === 'string') base.look = { ...base.look, profile: pStart };
  if (cur?.start?.noise != null) base.detail = { ...base.detail, noise: { ...base.detail.noise, luma: cur.start.noise, starfish: cur.start.noise } };
  for (const [p, v] of Object.entries(cur?.start?.values || {})) base = setPath(base, p, v);
  base.geometry = { ...base.geometry, keystoneAspect: 0 };
  return base;
}
/** The groups a style or paste offers, and laying a part of an Edit over the current one (doc/groups.js). */
export const groups = { pick, lay, held };
/** Zooms the photo to 100 % and back (the viewer's; app/zoom.js until WP10). */
export async function zoomToggle() { const v = await load('../viewer/viewer.js').catch(() => null); if (v?.toggleZoom) v.toggleZoom(); else say('100% comes with the new viewer'); }
/** Shows the photo at 100 % when it is fitted (a Detail control under the finger: sharpening and grain are judged there); a photo already zoomed is left where it is. */
export async function zoomClose() { const v = await load('../viewer/viewer.js').catch(() => null); if (v?.zoomTo && v.zoomed && !v.zoomed().on) v.zoomTo('100'); }
/** Whether the viewer can zoom here (WP10's viewer is there). */
export const canZoom = async () => !!(await load('../viewer/viewer.js').catch(() => null))?.toggleZoom;
/** Asks for a name (app/name-sheet.js's sheet; the browser's prompt where it is missing). @param {string} title @param {string} def @returns {Promise<string | null>} */
export async function askName(title, def) { const m = await load('../../app/name-sheet.js').catch(() => null); return m?.askName ? m.askName(title, def) : prompt(title, def); }
/** WP8's tools (Crop, Layers, Retouch): each registers its tab with ui/editor/sheet.js as it loads. */
export const loadOtherTools = () => Promise.all(['../tools/crop.js', '../tools/layers.js', '../tools/retouch.js'].map((p) => load(p).catch((e) => { console.warn('tool not loaded', p, e); return null; })));
