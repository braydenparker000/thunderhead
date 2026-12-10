// @ts-check
// The editor's one router (docs/design/EDITOR-ARCHITECTURE.md §3): one document, places as History API entries, so
// system Back, Escape, the header's back arrow and the Library's Home arrow all walk one ladder (§3.3) and nothing ever
// reloads. Each entry this router owns carries `history.state.ph` (§3.2): the page load's `run`, its `depth` (the
// Library at the root is 0), the `route` and, for a sheet, sub-panel or zoom, the `overlay` on top of it.
//
// Rules it keeps (GESTURES.md §7):
// - An entry is pushed only inside a user activation (Chrome skips entries pushed without one). A place asked for
//   without one is shown at once with its address replaced, and the entries owed under it are put in at the next tap
//   (`owed`): that is how a cold start and a deep link get the Library and the guard beneath them (§3.6, §3.7).
// - Closing a layer by a tap calls history.back() once, so the stack never drifts.
// - Back closes every layer above where it lands, top first. An overlay entry with no layer (a reload on a sheet, an
//   older page load's) is stepped over, so one Back always does one visible thing.
// - Tool tabs, filters, sheet heights and the like are not places: `replace` rewrites the entry, and the live route
//   wins over an entry's copy of it when Back lands on the same place.
import { HOME, SHELL } from './where.js';
import { emit } from './bus.js';

/** @typedef {'light' | 'color' | 'detail' | 'effects' | 'optics' | 'crop' | 'layers' | 'retouch' | 'looks'} TabId */
/** @typedef {{ kind: 'original' | 'variant' | 'snapshot' | 'step' | 'photo', id: string, photo?: string }} Source */
/** @typedef {{ screen: 'library', filter?: any, collection?: string }
 *   | { screen: 'editor', photo: string, variant?: string, tool: TabId, mode: 'edit' | 'compare' | 'survey',
 *       compare?: { a: Source, b: Source, layout: 'split-v' | 'split-h' | 'side' | 'flip' }, survey?: string[] }
 *   | { screen: 'export', photos: string[] | 'open', recipes?: string[], from?: 'editor' | 'library', resume?: boolean }
 *   | { screen: 'settings', page?: string, from?: string }} Route */
/** @typedef {{ kind: 'sheet' | 'sub' | 'zoom', id: string }} Overlay */
/** @typedef {{ v: 1, run: string, depth: number, route: Route, overlay?: Overlay, root?: { from: 'home' | 'cold' } }} Entry */
/** @typedef {{ mount: (el: HTMLElement, route: Route) => void | Promise<void>, unmount?: (el: HTMLElement) => void,
 *   restore?: (state: any, route: Route) => void, save?: () => any, route?: (route: Route, how: { dir: 'forward' | 'back' | 'replace' }) => void,
 *   keep?: boolean, kind?: import('../ui/motion/motion.js').RouteKind,
 *   shared?: (from: Route | null, to: Route, dir: string) => Parameters<typeof import('../ui/motion/motion.js').fly>[0] | null,
 *   target?: (route: Route) => import('../ui/motion/motion.js').Box | Promise<import('../ui/motion/motion.js').Box | null> | null }} Screen */

export const TABS = /** @type {TabId[]} */ (['light', 'color', 'detail', 'effects', 'optics', 'crop', 'layers', 'retouch', 'looks']);
export const run = Math.random().toString(36).slice(2, 10);
const listeners = /** @type {Set<(e: { route: Route, overlay: Overlay | null, dir: string }) => void>} */ (new Set());

/** Where things stand: the entry shown, the live route (it may be ahead of the entry's copy: `replace`), the
 * entries owed under it, the layers open (each at the depth of its entry). */
const st = {
  entry: /** @type {Entry | null} */ (null),
  live: /** @type {Route} */ ({ screen: 'library' }),
  owed: /** @type {any[]} */ ([]),   // states to put under the current entry at the next activation, bottom first
  layers: /** @type {{ depth: number, overlay: Overlay, entry: boolean, late?: boolean, close: (why: string) => void }[]} */ ([]),
  backs: 0,   // a layer's close went Back (history.back()) and its popstate has not come yet
  pendingGo: /** @type {{ route: Route, o: { replace?: boolean } } | null} */ (null),
};

/** Whether the page is inside a user activation now (a tap or key within the last few seconds). */
export const active = () => { const u = /** @type {any} */ (navigator).userActivation; return u ? u.isActive : true; };
const clone = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v));
/** The place a route is, without what is not a place (tab, filter, sheet height): two routes at one place are one rung. @param {Route} r */
export function place(r) {
  if (r.screen === 'editor') return `editor:${r.photo}:${r.variant || ''}:${r.mode || 'edit'}`;
  if (r.screen === 'export') return `export:${Array.isArray(r.photos) ? r.photos.join(',') : r.photos}`;
  if (r.screen === 'settings') return `settings:${r.page || ''}`;
  return r.screen;
}

// ---- the address (§3.2): the route mirrored in the URL; the page's own switches (?readback) are kept ----
const ROUTE_KEYS = ['open', 'v', 'tool', 'mode', 'compare', 'a', 'b', 'layout', 'export', 'settings', 'survey'];
/** The address of a route. @param {Route} r */
export function urlOf(r) {
  const q = new URLSearchParams(location.search);
  for (const k of ROUTE_KEYS) q.delete(k);
  if (r.screen === 'editor') {
    if (r.mode === 'compare') { q.set('compare', r.photo); if (r.compare) { q.set('a', r.compare.a.kind === 'variant' ? r.compare.a.id : r.compare.a.kind); q.set('b', r.compare.b.kind === 'variant' ? r.compare.b.id : r.compare.b.kind); } }
    else { q.set('open', r.photo); if (r.mode === 'survey' && r.survey) q.set('survey', r.survey.join(',')); }
    if (r.variant) q.set('v', r.variant);
    if (r.tool && r.tool !== 'light') q.set('tool', r.tool);
  } else if (r.screen === 'export') q.set('export', Array.isArray(r.photos) ? r.photos.join(',') : 'open');
  else if (r.screen === 'settings') q.set('settings', r.page || '');
  const s = q.toString().replace(/=(?=&|$)/g, '');
  return `${HOME}${s ? `?${s}` : ''}`;
}
/** The route an address asks for (a deep link, §3.6). @param {string} [search] @returns {Route} */
export function routeOf(search = location.search) {
  const q = new URLSearchParams(search), tool = /** @type {TabId} */ (TABS.includes(/** @type {TabId} */ (q.get('tool'))) ? q.get('tool') : 'light');
  const src = (/** @type {string | null} */ v, /** @type {Source['kind']} */ d) => /** @type {Source} */ (!v || v === d ? { kind: d, id: d } : ['original', 'snapshot', 'step'].includes(v) ? { kind: v, id: v } : { kind: 'variant', id: v });
  if (q.get('compare')) return { screen: 'editor', photo: /** @type {string} */ (q.get('compare')), tool, mode: 'compare', ...(q.get('v') ? { variant: /** @type {string} */ (q.get('v')) } : {}), compare: { a: src(q.get('a'), 'original'), b: src(q.get('b'), 'variant'), layout: 'split-v' } };
  if (q.get('open')) return { screen: 'editor', photo: /** @type {string} */ (q.get('open')), tool, mode: q.get('survey') ? 'survey' : 'edit', ...(q.get('v') ? { variant: /** @type {string} */ (q.get('v')) } : {}), ...(q.get('survey') ? { survey: /** @type {string} */ (q.get('survey')).split(',') } : {}) };
  if (q.has('export')) { const e = q.get('export'); return { screen: 'export', photos: !e || e === 'open' ? 'open' : e.split(',') }; }
  if (q.has('settings')) return { screen: 'settings', ...(q.get('settings') ? { page: /** @type {string} */ (q.get('settings')) } : {}) };
  return { screen: 'library' };
}

// ---- screens: mounted once, kept alive or not, told their route; the shell (ui/shell/host.js) draws them ----
const screens = /** @type {Map<string, Screen>} */ (new Map());
/** @typedef {(route: Route, how: { dir: 'forward' | 'back' | 'replace', from: Route | null, overlay: Overlay | null }) => void} ShowFn */
let showFn = /** @type {null | ShowFn} */ (null);
/** Registers a screen by name (`library`, `editor`, `export`, `settings`): mount(el, route) once, then restore(state)
 * on each return with what save() gave when it was left (also across a reload: sessionStorage `ph.ui.<name>`),
 * route(route) when its route changes while it shows, unmount(el) when it is left and not kept. Registering a name
 * again replaces it (a package's real screen over the shell's stub); a mounted one is unmounted first.
 * @param {string} name @param {Screen} screen */
export function registerScreen(name, screen) {
  const was = screens.get(name);
  screens.set(name, screen);
  hostHooks.replaced?.(name, was || null);
}
/** The registered screen. @param {string} name */
export const screenOf = (name) => screens.get(name) || null;
/** For the shell's host: how routes are drawn (ui/shell/host.js). @type {{ replaced?: (name: string, was: Screen | null) => void }} */
export const hostHooks = {};
/** The shell sets how a route is shown. @param {ShowFn} fn */
export function onShow(fn) { showFn = fn; }

/** A screen's kept UI state (§3.4): sessionStorage, so a reload or a crash finds it. @param {string} key */
export function uiState(key) { try { return JSON.parse(sessionStorage.getItem(`ph.ui.${key}`) || 'null'); } catch { return null; } }
/** @param {string} key @param {any} value */
export function keepUiState(key, value) { try { if (value == null) sessionStorage.removeItem(`ph.ui.${key}`); else sessionStorage.setItem(`ph.ui.${key}`, JSON.stringify(value)); } catch { /* full or private: the state is not kept */ } }

// ---- the entries ----
/** @param {Route} route @param {number} depth @param {Overlay} [overlay] @returns {Entry} */
const entryOf = (route, depth, overlay) => ({ v: 1, run, depth, route: clone(route), ...(overlay ? { overlay: { ...overlay } } : {}), ...(depth === 0 && !overlay ? { root: { from: rootFrom } } : {}) });
const write = (/** @type {Entry} */ e, /** @type {boolean} */ push) => {
  const url = urlOf(e.route);
  if (push) history.pushState({ ph: e }, '', url); else history.replaceState({ ph: e }, '', url);
  st.entry = e;
};
/** Puts the owed entries under the current one, now that the owner has tapped (§3.6, §3.7). */
function settle() {
  if (!st.owed.length || !active() || !st.entry) return;
  const top = st.entry, owed = st.owed;
  st.owed = [];
  history.replaceState(owed[0], '', owed[0].ph?.route ? urlOf(owed[0].ph.route) : location.href);
  for (const s of owed.slice(1)) history.pushState(s, '', s.ph?.route ? urlOf(s.ph.route) : location.href);
  history.pushState({ ph: top }, '', urlOf(top.route));
}

/** @param {Route} route @param {'forward' | 'back' | 'replace'} dir @param {Route | null} from */
function tell(route, dir, from) {
  const top = st.layers.length ? st.layers[st.layers.length - 1].overlay : null;
  showFn?.(route, { dir, from, overlay: top });
  const e = { route: clone(route), overlay: top, dir };
  for (const fn of listeners) { try { fn(e); } catch (err) { console.error('router listener', err); } }
  emit('route', { route: e.route, overlay: top });
}

/** Goes to a place: a new rung on the ladder (pushed in an activation; else shown now and owed: see the top). The
 * Library is the root: going there walks back to it rather than stacking a second one. Going where one already is
 * changes nothing; a route at the same place (another tab) replaces.
 * @param {Route} route @param {{ replace?: boolean }} [o] */
export function go(route, o = {}) {
  settle();
  if (st.backs > 0) { st.pendingGo = { route: clone(route), o: { ...o } }; return; }
  const cur = st.live, depth = st.entry?.depth ?? 0;
  if (JSON.stringify(route) === JSON.stringify(cur)) return;
  if (place(route) === place(cur) || o.replace) {
    if (place(route) !== place(cur)) closeLayers(-1, 'navigate');
    replace(route);
    return;
  }
  closeLayers(-1, 'navigate');   // a new place: every layer of this one goes (an entry left with none is stepped over)
  if (route.screen === 'library') {
    const at = st.entry ? depth : 0;
    if (at > 0 && !st.owed.length) { history.go(-at); return; }   // popstate shows it (the live route of the root entry)
    const from = st.live; st.live = clone(route); write(entryOf(route, 0), false); tell(route, 'back', from); return;
  }
  const from = st.live, next = entryOf(route, depth + 1);
  if (active()) write(next, true);
  else { if (st.entry) st.owed.push({ ph: st.entry }); write(next, false); }
  st.live = clone(route);
  tell(route, 'forward', from);
}

/** Changes what is not a place (a tab, a filter, compare's sources) on the shown entry, without a new rung. With a
 * full route (carrying `screen`), replaces the live route whole so no keys from an earlier screen leak across; with
 * only a patch (no `screen`), merges it into the live route. @param {Partial<Route> | Route} patch */
export function replace(patch) {
  const from = st.live, next = clone(patch);
  const route = /** @type {Route} */ ('screen' in next && next.screen ? next : { ...st.live, ...next });
  st.live = route;
  if (st.entry) {
    // the entries above the screen's own (its layers) carry the route too: the top one is rewritten here, the
    // ones under it take the live route when Back lands on them (`landed`)
    const samePlace = place(route) === place(from);
    write({ ...st.entry, route: clone(route), ...(samePlace ? {} : { overlay: undefined }) }, false);
  }
  tell(route, 'replace', from);
}

/** Back: closes the thing on top (§3.3). At the Library's root it is Home (`home`). */
export function back() {
  settle();
  if (st.owed.length) {
    // the entries under this one are not there yet (no tap so far): the place under it is shown in their stead
    const s = st.owed.pop();
    if (s.ph?.guard || !s.ph) { home(); return; }
    const from = st.live; st.live = clone(s.ph.route); write(s.ph, false); tell(st.live, 'back', from); return;
  }
  if ((st.entry?.depth ?? 0) === 0 && !st.layers.length && st.live.screen === 'library') { home(); return; }
  history.back();
}

/** To Thunderhead home (§3.7): back through the shell's own entry when Photos was opened from it (the browser keeps
 * home whole, so it is instant), else home replaces this page (a cold start: there is nothing of ours to go back to). */
export function home() {
  const from = st.entry?.root?.from || rootFrom;
  if (from === 'home' && !st.owed.length) history.go(-((st.entry?.depth ?? 0) + 1));
  else location.replace(SHELL);
}

/** Opens a layer over the current place (§3.1): a sheet, a tool's sub-panel or the zoom. Its entry is pushed in an
 * activation, so Back closes it; opened without one it has none and Back goes past it. `close()` closes it as a tap
 * does (history.back() when its entry is on top); `onClose(why)` hears it closed, whichever way ('back', 'closed',
 * 'navigate'). @param {Overlay['kind']} kind @param {string} id @param {{ onClose?: (why: string) => void }} [o] */
export function overlay(kind, id, o = {}) {
  settle();
  const depth = (st.entry?.depth ?? 0) + 1, ov = { kind, id }, entry = active();
  // opened while a layer's Back is still on its way (a sheet's row that opens another sheet: Delete from More): its
  // entry waits for that popstate, which would otherwise close it (`popped`, `promote`)
  const late = st.backs > 0;
  const layer = { depth: entry ? depth : depth - 0.5, overlay: ov, entry, late, close: (/** @type {string} */ why) => o.onClose?.(why) };
  if (entry && !late) write(entryOf(st.live, depth, ov), true);
  st.layers.push(layer);
  tell(st.live, 'forward', st.live);
  let done = false;
  return () => {
    if (done || !st.layers.includes(layer)) return;
    done = true;
    if (layer.entry && !layer.late && st.entry?.depth === layer.depth && st.entry.overlay?.id === id) { layer.close = (why) => o.onClose?.(why === 'back' ? 'closed' : why); st.backs++; history.back(); return; }
    st.layers.splice(st.layers.indexOf(layer), 1);
    o.onClose?.('closed');
    tell(st.live, 'back', st.live);
  };
}
/** The layers open, bottom first. */
export const layers = () => st.layers.map((l) => ({ ...l.overlay }));
/** Closes every layer above `depth`, top first; a Back leaves a layer opened after it began (`late`).
 * @param {number} depth @param {string} why */
function closeLayers(depth, why) {
  for (let i = st.layers.length - 1; i >= 0; i--) {
    const l = st.layers[i];
    if (l.depth <= depth || (l.late && why === 'back')) continue;
    st.layers.splice(i, 1);
    try { l.close(why); } catch (e) { console.error('a layer did not close', e); }
  }
}
/** The layers opened while a Back was on its way get their entries, over the one it landed on. */
function promote() {
  let depth = st.entry?.depth ?? 0;
  for (const l of st.layers) {
    if (!l.late) { depth = Math.max(depth, Math.ceil(l.depth)); continue; }
    l.late = false; depth += 1;
    if (l.entry && active()) { l.depth = depth; write(entryOf(st.live, depth, l.overlay), true); }
    else { l.entry = false; l.depth = depth - 0.5; depth -= 1; }
  }
}

/** The shown route, a copy. */
export const current = () => clone(st.live);
/** The shown entry (its depth and root), a copy. */
export const entry = () => (st.entry ? clone(st.entry) : null);
/** Listens to every change of place, layer or tab; returns the function that stops listening.
 * @param {'route'} type @param {(e: { route: Route, overlay: Overlay | null, dir: string }) => void} fn */
export function on(type, fn) { if (type !== 'route') throw new RangeError(type); listeners.add(fn); return () => listeners.delete(fn); }

// ---- Back from the browser: popstate ----
let rootFrom = /** @type {'home' | 'cold'} */ ('cold');
/** @param {PopStateEvent} e */
function popped(e) {
  const ours = st.backs > 0;
  if (ours) st.backs--;
  landBack(e);
  if (ours && !st.backs) {
    if (st.pendingGo) { const next = st.pendingGo; st.pendingGo = null; go(next.route, next.o); return; }
    if (st.layers.some((l) => l.late)) promote();
  }
}
/** @param {PopStateEvent} e */
function landBack(e) {
  const s = e.state;
  if (s?.ph?.guard) { location.replace(SHELL); return; }   // below the Library on a cold start: home (§3.7)
  const ph = /** @type {Entry | undefined} */ (s?.ph);
  const was = st.entry?.depth ?? 0;
  if (!ph) {   // not ours (an entry of the old layout's, or the page's first before it was taken): the Library
    closeLayers(-1, 'back');
    const from = st.live; st.live = { screen: 'library' }; write(entryOf(st.live, 0), false); tell(st.live, 'back', from); return;
  }
  const dir = ph.depth < was ? 'back' : 'forward';
  closeLayers(ph.depth, 'back');
  st.entry = ph;
  if (ph.overlay && !st.layers.some((l) => l.depth === ph.depth && l.overlay.id === ph.overlay?.id)) {
    // an overlay entry with nothing open on it (a reload on it, an older page load's): stepped over, the same way
    if (dir === 'back') history.back(); else history.forward();
    return;
  }
  landed(ph, dir);
}
/** @param {Entry} ph @param {'forward' | 'back'} dir */
function landed(ph, dir) {
  const from = st.live;
  if (place(ph.route) === place(st.live)) {
    // the same place (Back from a layer, or an entry whose tab is older than the live one): the live route stands
    if (JSON.stringify(ph.route) !== JSON.stringify(st.live)) write({ ...ph, route: clone(st.live) }, false);
    tell(st.live, dir, from);
    return;
  }
  // an older page load's entry: ours now
  if (ph.run !== run) write({ ...ph, run }, false);
  st.live = clone(ph.route);
  tell(st.live, dir, from);
}

/** Where Photos was opened from (§3.7): home when the tab's entry before this one is the shell's own page. Home sends
 * no referrer (its meta no-referrer), so the Navigation API's entries say it; the referrer is the fallback. */
function cameFrom() {
  try {
    const nav = /** @type {any} */ (globalThis).navigation;
    if (nav?.currentEntry && nav.entries) {
      // the first entry before ours that is not Photos' own (a reload deep in the ladder has ours under it)
      const list = nav.entries();
      for (let i = nav.currentEntry.index - 1; i >= 0; i--) {
        // home hides its address (meta no-referrer: the API then gives the entry no url); of the pages that do,
        // home is the one that opens Photos, so a hidden same-origin entry is taken as home (wrong, Back still
        // goes to that page, never further)
        if (list[i] && list[i].url === null) return 'home';
        const u = list[i]?.url ? new URL(list[i].url) : null;
        if (!u || u.origin !== location.origin) break;
        if (u.pathname.startsWith(HOME)) continue;
        return u.pathname === SHELL ? 'home' : 'cold';
      }
    }
    if (document.referrer && new URL(document.referrer).origin === location.origin && new URL(document.referrer).pathname === SHELL) return 'home';
  } catch { /* an address that does not parse: not home */ }
  return 'cold';
}

let started = false;
/** Starts the router on this page: takes the entry the page loaded on (a reload keeps its place: the entry is ours
 * from an earlier load), or the address's route (a deep link: the Library is owed under it, and on a cold start the
 * guard under that). Returns the route to show first. */
export function start() {
  if (started) return current();
  started = true;
  const s = history.state;
  if (s?.ph && !s.ph.guard) {
    const ph = /** @type {Entry} */ (s.ph);
    rootFrom = ph.root?.from || cameFrom();
    st.live = clone(ph.route);
    write({ ...ph, run, overlay: undefined }, false);
    if (ph.overlay) history.back();   // a reload on a sheet: the sheet is not there, so its rung goes (popstate shows the place under it)
  } else {
    rootFrom = cameFrom();
    const route = routeOf();
    st.live = clone(route);
    const root = /** @type {Entry} */ ({ v: 1, run, depth: 0, route: { screen: 'library' }, root: { from: rootFrom } });
    if (route.screen === 'library') { write(root, false); if (rootFrom === 'cold') st.owed = [{ ph: { guard: true } }]; }
    else { st.owed = [...(rootFrom === 'cold' ? [{ ph: { guard: true } }] : []), { ph: root }]; st.entry = root; write(entryOf(route, 1), false); }
  }
  addEventListener('popstate', popped);
  // the owed entries go in at the first tap or key (before what it does, so a push it makes lands on top of them)
  for (const t of ['pointerdown', 'pointerup', 'keydown', 'click']) addEventListener(t, () => settle(), { capture: true });
  // Escape walks the ladder (§4.5), unless a field has it or something on top took it first
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea, select')) return;
    e.preventDefault(); back();
  });
  return current();
}
/** Where Photos was opened from, as the root entry has it. */
export const opener = () => st.entry?.root?.from || rootFrom;
/** Whether entries are still owed (no tap yet since a cold start or a deep link). */
export const owing = () => st.owed.length > 0;
