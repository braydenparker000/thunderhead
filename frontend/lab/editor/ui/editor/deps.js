// @ts-check
// The editor tools' one door to the other packages (WP7; docs/design/EDITOR-ARCHITECTURE.md §7.2): every import from
// outside ui/editor, ui/controls, ui/tools and ui/looks is here, each with a fallback that works today, so the tools
// can be built and used while the packages they stand on are built beside them.
//
//   the document   WP5's doc/open.js when the session draws from documents (wave 2); until then today's session
//                  (app/session.js), read and written by the edit document's own paths through doc/legacy.js's
//                  mapping (legacy-doc.js). Either way the tools DRIVE THE REAL ENGINE: one draft frame a display
//                  frame while a finger is down (app/pace.js counts fingers; session.js draws), one op as it lifts.
//   the viewer     WP10's ui/viewer/viewer.js when it is there; until then the photo slot today's boards use
//                  (`data-keep="photo"` filled by session.js, zoomed by app/zoom.js).
//   settings       WP6's app/settings.js (`ui.input`, `ui.sliderSensitivity`, `ui.sheetStart`, `ui.haptics`); until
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
/** @type {any} */ let B = null;           // app/doc/bridge.js
/** @type {DocLike | null} */ let fallback = null;

/** Loads what the tools need. Resolves once the session (or the document) can be read; never rejects for a package
 * that is not there yet. */
export const ready = (async () => {
  [S, legacy, schema] = await Promise.all([load('../../app/session.js'), load('../../app/doc/legacy.js'), load('../../app/doc/schema.js')]);
  const opt = (/** @type {string} */ p) => load(p).catch(() => null);
  [O, haptic, told, settingsMod, routerMod, tilesMod, looksMod, storeMod, scopeMod] = await Promise.all([opt('../../app/doc/open.js'), opt('../../app/haptic.js'), opt('../../app/told.js'),
    opt('../../app/settings.js'), opt('../../app/router.js'), opt('../../app/tiles.js'), opt('../../app/looks.js'), opt('../../app/store.js'), opt('../../app/scope.js')]);
  B = O ? await opt('../../app/doc/bridge.js') : null;
  fallback = sessionDoc(S, legacy, schema, { pick, lay, held, controlAt, control });
  env.tick = (kind) => { try { haptic?.tick(kind); } catch { /* no buzz */ } };
  env.sensitivity = () => Number(setting('ui.sliderSensitivity', 1)) || 1;
  env.draft = (on) => { try { S?.setDraft?.(on); } catch { /* none */ } };
  env.absolute = () => setting('ui.sliderAbsolute', false) === true;
  S.events.addEventListener('change', () => { void follow(); });
  void follow();
})();

/** The photo whose document is open in memory (wave 1: made from its legacy record, never written: bridge.js). */
let adopted = '', stopMirror = /** @type {null | (() => void)} */ (null), syncing = false;

/** Whether the tools read and write the edit document (doc/open.js): it is there, and the open photo's document was
 * made from its legacy record (orchestrator's ruling for wave 1: the record session.js writes stays the truth; the
 * document lives in memory and each change is put on the session by bridge.js `mirror`). Until then, the session. */
export const onDocs = () => !!(O && B && S?.current() && adopted === S.current().id && O.current()?.photo === adopted);
/** The document the tools read and write. @returns {DocLike} */
export function doc() {
  if (onDocs()) return docOfOpen();
  return /** @type {DocLike} */ (fallback);
}
/** Follows the session: a photo opened makes its document (adoptLegacy from its record, in memory); a change the
 * session made itself (Auto, the white eyedropper, a preset, its own Undo, a version) is laid on the document as one op
 * marked 'open', which the mirror does not send back. */
async function follow() {
  const c = S?.current();
  if (!O || !B || !c) return;
  if (adopted !== c.id) {
    const id = c.id;
    adopted = '';
    let record = null;
    try { record = await storeMod?.loadEdit?.(id); } catch { record = null; }
    if (S.current()?.id !== id) return;
    B.adoptLegacy(id, record || null, c.plain ? 'jpeg' : 'raf');
    stopMirror ||= B.mirror({ state: () => S.state(), lay: (/** @type {any} */ st, /** @type {string} */ n) => S.lay(st, n), setValues: (/** @type {any} */ p, /** @type {string} */ k, /** @type {string} */ n, /** @type {string} */ v) => { S.setValues(p, k, n, v); if ('Temp' in p || 'Tint' in p) S.white(); } });
    adopted = id;
  }
  syncBack('Opened');
}
/** The session's state laid on the document when the two differ (a change the session made itself). @param {string} [label] */
function syncBack(label) {
  if (!onDocs() || syncing || S.drafting?.() || fallback?.comparing?.()) return;
  const e = O.current().edit, mine = legacy.toState(e), theirs = S.state();
  const norm = (/** @type {any} */ st) => JSON.stringify({ ...st, cube: st.cube || '', curve: st.curve || null, geo: st.geo || null, masks: st.masks || [], spots: st.spots || [] });
  if (norm(mine) === norm(theirs)) return;
  syncing = true;
  try { const h = S.history(), step = h.steps[h.at]; O.replace(legacy.fromState(theirs, e), label || (step ? `${step.name}${step.val ? ` ${step.val}` : ''}` : 'Edit'), 'open'); } finally { syncing = false; }
}

/** doc/open.js seen through the same face as the session's fallback. White balance by hand makes the mode Custom (the
 * session draws Temp and Tint only then); where a value starts is the session's (it knows the shot's white, the ISO's
 * noise, the camera start). @returns {DocLike} */
function docOfOpen() {
  const fb = /** @type {DocLike} */ (fallback);
  /** @param {string} p @param {any} v @param {string} g @param {string} [label] */
  const put = (p, v, g, label) => {
    if ((p === 'wb.temp' || p === 'wb.tint') && O.get('wb.mode') !== 'custom') { O.batch([['wb.mode', 'custom'], [p, v]], label || O.labelFor(p, v)); return; }
    O.set(p, v, { gesture: g || undefined, label });
  };
  const startOf = (/** @type {string} */ p) => (fb.renders(p) ? fb.startOf(p) : O.startOf(p));
  return {
    ...fb,
    mode: 'doc',
    get: (p) => O.get(p), startOf,
    edited: (p) => { const a = O.get(p), b = startOf(p); return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-6 : JSON.stringify(a ?? null) !== JSON.stringify(b ?? null) && !(p.startsWith('curves') && !a); },
    input: (p, v, g) => put(p, v, g), commit: (p, v, g, label) => put(p, v, g, label),
    batch: (pairs, label) => O.batch(pairs, label),
    reset: (paths, label) => {
      const pairs = /** @type {[string, any][]} */ (paths.map((p) => [p, startOf(p)]));
      // Temp and Tint both back where the shot had them: the white is "As shot" again (as session.js `custom` decides)
      const wb = /** @type {string[]} */ (paths.filter((p) => p === 'wb.temp' || p === 'wb.tint'));
      if (wb.length && ['wb.temp', 'wb.tint'].every((p) => wb.includes(p) || O.get(p) === startOf(p))) pairs.push(['wb.mode', 'shot']);
      return O.batch(pairs, label);
    },
    replace: (e, label) => O.replace(e, label), edit: () => O.current()?.edit || null,
    undo: () => { const h = O.history(), it = h.items[h.at - 1]; return O.undo() ? it?.label || 'a change' : ''; },
    redo: () => { const h = O.history(), it = h.items[h.at]; return O.redo() ? it?.label || 'a change' : ''; },
    canUndo: () => O.canUndo(), canRedo: () => O.canRedo(),
    history: () => { const x = O.history(); return { items: x.items.map((/** @type {any} */ i) => ({ label: i.label, t: i.t })), at: x.at, base: x.base }; }, goto: (i) => O.goto(i),
    // variants and snapshots stay the session's versions in wave 1: the document is not written, they would be lost
    onChange: (fn) => { const f = () => fn(); O.events.addEventListener('change', f); const off = fb.onChange(fn); return () => { O.events.removeEventListener('change', f); off(); }; },
  };
}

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
  /** Whether a frame is being drawn (tests wait on it). */ busy: () => !!S?.busy(),
  stamp: () => S?.stamp?.() || 0,
};

/** The open photo: id, file name, the shot line, kind; null when none is open. */
export function photo() {
  const c = S?.current();
  if (!c) return null;
  const rec = storeMod?.photos?.().find((/** @type {any} */ p) => p.id === c.id);
  return { id: c.id, name: c.name || rec?.name || '', kind: c.plain ? 'jpeg' : 'raf', shot: rec?.shot || null, record: rec || null, line: (() => { try { return S.kindLine(); } catch { return ''; } })(), status: c.status || '' };
}
/** The session's own changes (a photo opened, a frame, a status line): `fn` hears each. @param {() => void} fn */
export function onSession(fn) { const f = () => fn(); S?.events.addEventListener('change', f); return () => S?.events.removeEventListener('change', f); }

// ---- the viewer (WP10) ------------------------------------------------------------------------------------------------
/** Hosts the photo in `el`: WP10's viewer when it is there, else today's slot (session.js fills it, zoom.js zooms it).
 * Returns what puts it away. @param {HTMLElement} el */
export async function mountViewer(el) {
  const v = await load('../viewer/viewer.js').catch(() => null);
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
/** Back one place: the router's, else the old app's (its boards' "Back to Photos"). */
export function back() {
  if (routerMod?.back && document.documentElement.dataset.shell === '2') { routerMod.back(); return; }
  history.back();
}
/** The router's place patched (the tool in the address), with the new shell. @param {any} patch */
export function setRoute(patch) { try { if (document.documentElement.dataset.shell === '2' && routerMod?.current?.().screen === 'editor') routerMod.replace(patch); } catch { /* not the router's place */ } }
/** Opens Export for the open photo: the router's, else the old app's board. */
export function openExport() {
  const id = S?.current()?.id;
  if (routerMod?.go && document.documentElement.dataset.shell === '2') { routerMod.go({ screen: 'export', photos: 'open', from: 'editor' }); return; }
  document.dispatchEvent(new CustomEvent('editor:open', { detail: id ? 'Export' : 'Library' }));
}
/** Opens the editor's settings (WP6), else says where they are today. */
export function openSettings() {
  if (routerMod?.go && document.documentElement.dataset.shell === '2') { routerMod.go({ screen: 'settings' }); return; }
  say('Settings › Photos holds the editor settings');
}
/** The histogram as the curve board draws it (app/scope.js), for the curve editor's background. */
export const scope = () => { try { return scopeMod?.scope(!S?.drafting?.()) || null; } catch { return null; } };
/** Whether a finger works a control now (frames are drafts). */
export const drafting = () => !!S?.drafting?.();
/** The photos on this phone (the info sheet's file facts). */
export const photos = () => storeMod?.photos?.() || [];
/** The modules themselves, for the looks importer (app/looks.js, app/xmp.js, app/pack.js keep their own maths). */
export const looksImport = () => Promise.all([looksMod ? Promise.resolve(looksMod) : load('../../app/looks.js'), load('../../app/xmp.js'), load('../../app/pack.js')]);
/** The Fuji recipes (app/recipes.js). */
export const recipes = () => load('../../app/recipes.js');
/** The ids of controls in a tab, in the table's order. @param {string} tab */
export const controlsOf = (tab) => CONTROLS.filter((d) => d.tab === tab);
/** Whether moving a control changes the picture with the engine as it is now (no dead controls: §6 WP7). Paths the
 * old engine does not draw wait for WP3's develop kernels; the graph will answer for itself (`renders(path)` from
 * engine/graph/params.js, a hook asked of WP3) once the session draws from it. @param {string} path */
export function renders(path) {
  if (preview()) return true;
  return !!fallback?.renders(path);
}
/** `?tools=2&wip=1`: every tool shown, also those the engine does not draw yet (marked), to look at the layout. */
export const preview = () => /[?&]wip=1\b/.test(location.search);
/** For tests: the session module (what the frame hash is read from). */
export const sessionModule = () => S;
export { COLOURS as MIX_COLOURS };
export const zero = () => fallback?.zero?.() || {};
/** A legacy whole state (a style kept by app/looks.js, a recipe's) as a document Edit, over the photo's own. @param {any} st */
export const editOfState = (st) => (legacy && schema ? legacy.fromState(st, doc().edit() || schema.emptyEdit()) : null);
/** The groups a style or paste offers, and laying a part of an Edit over the current one (doc/groups.js). */
export const groups = { pick, lay, held };
/** Zooms the photo to 100 % and back (the viewer's; app/zoom.js until WP10). */
export async function zoomToggle() { const v = await load('../viewer/viewer.js').catch(() => null); if (v?.toggleZoom) v.toggleZoom(); else say('100 % comes with the new viewer'); }
/** Whether the viewer can zoom here (WP10's viewer is there). */
export const canZoom = async () => !!(await load('../viewer/viewer.js').catch(() => null))?.toggleZoom;
/** Asks for a name (app/name-sheet.js's sheet; the browser's prompt where it is missing). @param {string} title @param {string} def @returns {Promise<string | null>} */
export async function askName(title, def) { const m = await load('../../app/name-sheet.js').catch(() => null); return m?.askName ? m.askName(title, def) : prompt(title, def); }
/** WP8's tools (Crop, Layers, Retouch): each registers its tab with ui/editor/sheet.js as it loads. */
export const loadOtherTools = () => Promise.all(['../tools/crop.js', '../tools/layers.js', '../tools/retouch.js'].map((p) => load(p).catch((e) => { console.warn('tool not loaded', p, e); return null; })));
