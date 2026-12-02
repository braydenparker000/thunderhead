// @ts-check
// The Library's one door to the packages built beside it (EDITOR-ARCHITECTURE.md §7.2): WP6's router, screens, motion
// and settings, WP5's edit document (clipboard, groups, styles), WP10's viewer, WP4's export screen. Each is imported
// here, dynamically, behind a small function with a working fallback to today's editor (the old open path through
// app/session.js and `editor:open`, app/clip.js-style pastes, app/save.js `saveMany`, localStorage for settings), so the
// Library runs now and moves onto the real modules when they land, with no edit anywhere else. Nothing outside this
// file imports those modules for the Library.
import { emit } from '../../app/bus.js';
import { at, SHELL } from '../../app/where.js';

/** A module, or null when it is not there (yet) or fails to load. @param {string} path in the editor's folder */
const maybe = async (path) => { try { return await import(at(path)); } catch { return null; } };
/** @template T @param {() => Promise<T>} f @returns {() => Promise<T>} */
const once = (f) => { let p = /** @type {Promise<T> | null} */ (null); return () => (p ||= f()); };

/** The new shell is on (the default since the switch-over; `?shell=1` the old layout for one release): the Library is then a screen of its router. */
export const shellOn = () => document.documentElement.dataset.shell === '2' || new URLSearchParams(location.search).get('shell') === '2';
const router = once(async () => (shellOn() ? maybe('app/router.js') : null));
const motion = once(async () => (shellOn() ? maybe('ui/motion/route.js') : null));
const settingsMod = once(async () => maybe('app/settings.js').then((m) => (m && typeof m.setting === 'function' ? m : null)));
/** The edit document's batch paths (doc/clipboard.js, doc/styles.js, doc/store.js): on since the switch-over (the
 * document is the photo's edit): paste, sync and styles on many photos are pure data (`clipboard.sync`, `store.updateDoc`),
 * no photo opened and nothing decoded; each photo is marked edited and its tile made again when it is next opened. */
export const DOCS = true;
const doc = once(async () => {
  if (!DOCS) return { clipboard: null, groups: null, styles: null, store: null };
  const [C, groups, St, store, schema] = await Promise.all(['clipboard', 'groups', 'styles', 'store', 'schema'].map((n) => maybe(`app/doc/${n}.js`)));
  if (!C || !St || !store) return { clipboard: null, groups, styles: null, store: null };
  const edited = async (/** @type {string[]} */ ids, /** @type {string[]} */ bad = []) => { const s = await today('store'); await s.updateMany(ids.filter((id) => !bad.includes(id)).map((id) => [id, { edited: true }])).catch(() => {}); };
  const name = async (/** @type {string} */ id) => (await today('store')).photos().find((/** @type {any} */ p) => p.id === id)?.name || id;
  const many = async (/** @type {string[]} */ ids, /** @type {any} */ clip, /** @type {string[] | null} */ groups, /** @type {(k: number, n: number) => void} */ step) => {
    const r = await C.sync(ids, clip, { groups: groups || undefined, step }); await edited(ids, r.bad); return { done: r.done + r.same, bad: r.bad.length };
  };
  const clipboard = {
    held: () => { const h = C.held(); return h ? { name: h.from.name, groups: h.groups } : null; },
    /** @param {string} id @param {string[]} groups */
    copyFrom: async (id, groups) => { const d = await store.loadDoc(id), v = d.variants.find((/** @type {any} */ x) => x.id === d.current) || d.variants[0]; const clip = C.clipOf(v.edit, { photo: id, name: await name(id) }, groups); C.remember(groups); localStorage.setItem('th.editor.clip2', JSON.stringify(clip)); return { name: clip.from.name, groups: clip.groups }; },
    /** @param {string[]} ids @param {{ groups: string[] | null }} o @param {(k: number, n: number) => void} step */
    pasteOn: async (ids, o, step) => { const clip = C.held(); return clip ? many(ids, clip, o.groups, step) : { done: 0, bad: ids.length }; },
    /** @param {string} from @param {string[]} ids @param {{ groups: string[] }} o @param {(k: number, n: number) => void} step */
    sync: async (from, ids, o, step) => { const d = await store.loadDoc(from), v = d.variants.find((/** @type {any} */ x) => x.id === d.current) || d.variants[0]; return many(ids.filter((x) => x !== from), C.clipOf(v.edit, { photo: from, name: await name(from) }, o.groups), o.groups, step); },
  };
  const styles = {
    list: async () => { const [own, looks] = await Promise.all([St.listStyles(), today('looks')]); await looks.ready; return [...own, ...looks.list('mine').filter((/** @type {any} */ l) => l.st).map((/** @type {any} */ l) => St.fromMine(l))]; },
    /** @param {string[]} ids @param {string} styleId @param {any} o @param {(k: number, n: number) => void} step */
    applyOn: async (ids, styleId, o, step) => {
      const style = (await styles.list()).find((/** @type {any} */ x) => x.id === styleId);
      if (!style) return { done: 0, bad: ids.length };
      const H = await import(at('app/doc/history.js')), P = await import(at('app/doc/paths.js')), O = await import(at('app/doc/open.js'));
      let done = 0; const bad = /** @type {string[]} */ ([]);
      for (const [k, id] of ids.entries()) {
        try {
          if (O.current()?.photo === id) { St.applyStyle(style, o); done++; }
          else if (await store.updateDoc(id, (/** @type {any} */ d, /** @type {any} */ h) => { const v = d.variants.find((/** @type {any} */ x) => x.id === d.current) || d.variants[0], after = schema.freeze(St.styled(v.edit, style, o)); if (!P.changed(v.edit, after).length) return null; const now = Date.now(); return { doc: { ...d, modified: now, variants: d.variants.map((/** @type {any} */ x) => (x === v ? { ...x, edit: after, modified: now } : x)) }, history: H.record(h || H.newHistory(v.edit), { k: 'replace', edit: after, was: v.edit, t: now, label: St.labelOf(style, o) }, after).history }; })) done++;
          else done++;
        } catch { bad.push(id); }
        step(k + 1, ids.length);
      }
      await edited(ids, bad);
      return { done, bad: bad.length };
    },
  };
  const summary = async (/** @type {string} */ id) => {
    const d = await store.loadDoc(id), v = d.variants.find((/** @type {any} */ x) => x.id === d.current) || d.variants[0], h = await store.loadHistory(id, v.id), L = await import(at('app/doc/legacy.js'));
    const st = L.toState(v.edit), r = await (await legacy()).summary({ ...st.values, wb: st.wb, curve: st.curve, geo: st.geo, masks: st.masks, spots: st.spots });
    return { lines: [...r.lines, ...(v.edit.layers.length > st.masks.length ? [`${v.edit.layers.length} layers`] : [])], steps: h?.at || 0 };
  };
  return { clipboard, groups, styles, store: { summary } };
});
const legacy = once(() => /** @type {Promise<typeof import('./legacy-edit.js')>} */ (import('./legacy-edit.js')));
/** Today's editor's modules, for the fallbacks (by a computed path: the type check stays out of them, they are not this package's). @param {string} name */
const today = async (name) => /** @type {Promise<any>} */ (import(at(`app/${name}.js`)));

/** Registers the Library with WP6's router (`registerScreen(name, { mount, unmount, restore })`, §7.2) where it is. True when it was.
 * @param {string} name @param {{ mount: (el: HTMLElement, route: any) => void, unmount: () => void, restore: (state: any) => void }} def */
export async function registerScreen(name, def) {
  for (const m of [await router(), shellOn() ? await maybe('ui/shell/screens.js') : null]) if (m && typeof m.registerScreen === 'function') { m.registerScreen(name, def); return true; }
  return false;
}

// ---- settings (WP6 app/settings.js; else this phone's localStorage) ----
const local = (/** @type {string} */ k) => `th.library.${k}`;
let S = /** @type {any} */ (null);
/** Loads what settings need before the first draw. */
export async function ready() { S = await settingsMod(); if (S?.ready) await S.ready.catch(() => {}); }
/** @template T @param {string} key @param {T} def @returns {T} */
export function setting(key, def) {
  try { const v = S ? S.setting(`library.${key}`) : JSON.parse(localStorage.getItem(local(key)) ?? 'null'); return v ?? def; } catch { return def; }
}
/** @param {string} key @param {unknown} v */
export function setSetting(key, v) {
  try { if (S) S.set(`library.${key}`, v); else localStorage.setItem(local(key), JSON.stringify(v)); } catch { /* a private window keeps nothing */ }
}
/** The style the owner chose in Settings › Defaults to put on every import, or ''. */
export const importStyle = () => { try { const v = S && S.setting('defaults.styleOnImport'); return String((v && v !== 'none' ? v : '') || setting('importStyle', '')); } catch { return ''; } };

// ---- navigation ----
/** Back to Thunderhead home (§3.7): the router's ladder where there is one (it knows whether home is behind this
 * page), else home itself. */
export async function home() {
  const r = await router();
  if (r && typeof r.back === 'function') { r.back(); return; }
  location.assign(SHELL);
}
/** An overlay as a rung of the back ladder (§3.2: `router.overlay(kind, id) → close()`), or null without the router;
 * `onBack` closes it when the router took it away (Back, or a change of place). @param {'sheet' | 'sub'} kind @param {string} id @param {() => void} [onBack] */
export async function overlay(kind, id, onBack = () => {}) { const r = await router(); return r && typeof r.overlay === 'function' ? r.overlay(kind, id, { onClose: (/** @type {string} */ why) => { if (why !== 'closed') onBack(); } }) : null; }
/** Hears the router's Back for an overlay this file opened (its entry popped): `fn` closes it. @param {(route: any) => void} fn */
export async function onRoute(fn) { const r = await router(); if (r && typeof r.on === 'function') return r.on('route', fn); return () => {}; }
/** The tile the photo flies from (§3.5), for whoever asks (WP6's motion, through `index.js` `sharedElement`). */
export const shared = { el: /** @type {HTMLElement | null} */ (null), id: '' };
/** Opens a photo in the editor: `library:open` for the shell (it routes, and flies `from`, §3.5); on today's editor,
 * the old open path (as LibraryPlate's tile does). @param {string} id @param {HTMLElement | null} [from] */
export async function openPhoto(id, from = null) {
  shared.el = from; shared.id = id;
  emit('library:open', { id });
  if (shellOn() && (await router())) {   // the shell routes on library:open (ui/shell/start.js); the tile is named to fly (§3.5)
    const m = await motion();
    if (m && typeof m.route === 'function' && from) try { m.route('library', 'editor', flyer(from)); } catch { /* the move is a nicety */ }
    return;
  }
  const photo = await today('session');
  photo.open(id).catch((/** @type {unknown} */ e) => console.warn('photo not opened', e));
  document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' }));
}
/** The tile with a picture the shell's flight can read (it flies an <img>; a tile draws on a canvas): a copy of the
 * canvas as a still, laid over it unseen until the tile is drawn again. @param {HTMLElement} tile */
function flyer(tile) {
  const c = tile.querySelector('canvas');
  if (!c || tile.querySelector('img.lib-fly')) return tile;
  try { const img = document.createElement('img'); img.className = 'lib-fly'; img.alt = ''; img.src = c.toDataURL('image/jpeg', 0.85); tile.append(img); setTimeout(() => img.remove(), 1500); } catch { /* a canvas that cannot be read: no flight */ }
  return tile;
}
/** Survey of 2–8 photos (§4.8): `library:survey` for WP10's survey mode; false on today's editor (the Library shows its
 * own simple survey then, as it does until WP10's survey (ui/viewer/survey.js) is there). @param {string[]} ids */
export async function survey(ids) { const m = shellOn() && (await router()) ? await maybe('ui/viewer/survey.js') : null; emit('library:survey', { ids }); return !!m; }   // (the survey module loaded first: it hears the first emit)
/** Export with recipes (§3.1): the export screen, handed the selection; true when it took it. @param {string[]} ids */
export async function exportScreen(ids) {
  const r = await router();
  if (r && typeof r.go === 'function') { r.go({ screen: 'export', photos: ids, from: 'library' }); return true; }
  return false;
}
/** On today's editor: the Export board's two files of each photo, to Downloads (app/save.js `saveMany`).
 * @param {string[]} ids @param {(k: number, n: number, part?: number) => void} step @param {AbortSignal} signal */
export async function exportPhotos(ids, step, signal) { const save = await today('save'); return save.saveMany(ids, step, signal); }
/** The files each export makes today (the Export board's presets on), for the confirm line. */
export async function exportKinds() { if (shellOn() && (await router())) return []; const save = await today('save'); return save.presets().filter((/** @type {any} */ x) => x.on).map((/** @type {any} */ x) => `${x.name} ${x.fmt}`); }
/** Whether an export was cancelled (as app/save.js says). @param {unknown} e */
export const cancelled = (e) => /** @type {any} */ (e)?.name === 'AbortError';

/** A photo open in the editor that is being deleted is shut first (as LibraryPlate's delete does). @param {string[]} ids */
export async function shutIfOpen(ids) {
  if (shellOn()) return;   // (the shell's editor hears the store's event itself)
  const photo = await today('session');
  if (ids.includes(photo.current()?.id || '')) photo.shut();
}
/** Frames of one scene merged into a new photo with less noise, or a bracket's range (app/stack.js, today's "Stack"). @param {string[]} ids @param {(k: number, n: number) => void} step */
export async function mergeFrames(ids, step) { const m = await today('stack'); return m.stackOn(ids, step); }

// ---- the edit: groups, copy/paste/sync, styles (WP5 doc/*, else legacy-edit.js on app/session.js) ----
/** §2.7's groups: `{ id, name, on }` (on: in "Copy all"). */
export async function groups() {
  const g = (await doc()).groups?.GROUPS;
  if (Array.isArray(g) && g.length) return g.map((x) => ({ id: String(x.id), name: String(x.name || x.label || x.id), on: x.all ?? x.on ?? x.default ?? true }));
  return (await legacy()).GROUPS.map(({ id, name, on }) => ({ id, name, on }));
}
/** What is copied now (the photo's name and groups), or null. */
export async function held() {
  const c = (await doc()).clipboard;
  if (c && typeof c.held === 'function') { const h = await c.held(); return h ? { name: String(h.name || h.from || ''), groups: h.groups || [] } : null; }
  const l = (await legacy()).held(); return l ? { name: l.name, groups: l.groups } : null;
}
/** Copies a photo's edit, those groups. @param {string} id @param {string[]} groups */
export async function copyEdit(id, groups) {
  const c = (await doc()).clipboard;
  if (c && typeof c.copyFrom === 'function') return c.copyFrom(id, groups);
  return (await legacy()).copy(id, groups);
}
/** The copied edit on each photo (`groups` null: as copied). @param {string[]} ids @param {string[] | null} groups @param {(k: number, n: number) => void} step */
export async function pasteEdit(ids, groups, step) {
  const c = (await doc()).clipboard;
  if (c && typeof c.pasteOn === 'function') return c.pasteOn(ids, { groups }, step);
  return (await legacy()).pasteOn(ids, groups, step);
}
/** The first photo's edit (those groups) onto the others. @param {string} from @param {string[]} ids @param {string[]} groups @param {(k: number, n: number) => void} step */
export async function syncEdit(from, ids, groups, step) {
  const c = (await doc()).clipboard;
  if (c && typeof c.sync === 'function') return c.sync(from, ids, { groups }, step);
  return (await legacy()).sync(from, ids, groups, step);
}
/** The styles to choose from: `{ id, name }`. */
export async function styles() {
  const s = (await doc()).styles;
  if (s && typeof s.list === 'function') return (await s.list()).map((/** @type {any} */ x) => ({ id: String(x.id), name: String(x.name) }));
  return (await legacy()).styles();
}
/** A style on each photo. @param {string[]} ids @param {string} styleId @param {(k: number, n: number) => void} step */
export async function applyStyle(ids, styleId, step) {
  const s = (await doc()).styles;
  if (s && typeof s.applyOn === 'function') return s.applyOn(ids, styleId, {}, step);
  return (await legacy()).applyStyle(ids, styleId, step);
}
/** A photo's edit in a few words, for the info sheet: `{ lines, steps }`. @param {string} id */
export async function editSummary(id) {
  const d = (await doc()).store;
  if (d && typeof d.summary === 'function') return d.summary(id);
  const store = await import('../../app/store.js');
  return (await legacy()).summary(/** @type {any} */ (await store.loadEdit(id).catch(() => undefined)));
}

// ---- the viewer (WP10) ----
/** The viewer at 100 % on a photo, for the cull view (§4.6 Loupe), when WP10's viewer is there: it mounts itself into
 * `host` and gives a close function; null when it is not (the cull view then zooms the camera's JPEG itself).
 * @param {HTMLElement} host @param {string} id */
export async function viewerAt100(host, id) {
  if (!shellOn()) return null;
  const v = await maybe('ui/viewer/viewer.js');
  if (!v || typeof v.loupe !== 'function') return null;
  return v.loupe(host, id, { zoom: 1 });
}
