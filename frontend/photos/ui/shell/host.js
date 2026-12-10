// @ts-check
// The shell's frame and screen host (docs/design/EDITOR-ARCHITECTURE.md §3.1, §4.1, §4.5): one element per screen,
// mounted the first time it is shown and kept alive where its registration says (the Library and the editor: the
// Library keeps its scroll, the editor its viewer), each screen's UI state saved as it is left and given back on its
// return, also after a reload (router.js `uiState`). Every change of screen goes through ui/motion (`route`), so no
// change of place jumps. A name nobody has registered yet shows a stub that says whose it is, so the whole ladder can be
// walked today; a package replaces it by registering its screen under the same name.
import { h, icon } from './dom.js';
import { topbar } from './topbar.js';
import { registerScreen, screenOf, onShow, hostHooks, back, keepUiState, uiState, place } from '../../app/router.js';
import { route as moveTo, fly } from '../motion/motion.js';
import { edgeDrag } from '../motion/edge.js';

/** @typedef {import('../../app/router.js').Route} Route */
/** @typedef {import('../../app/router.js').Screen} Screen */
/** @typedef {{ src: string, from: any, to: any, aspect?: number, until?: Promise<any> }} Shared */

const els = /** @type {Map<string, HTMLElement>} */ (new Map());
const mounted = /** @type {Map<string, Screen>} */ (new Map());
const mounting = /** @type {Map<string, { id: number, screen: Screen, promise: Promise<boolean> }>} */ (new Map());
let mountSeq = 0;
let root = /** @type {HTMLElement | null} */ (null), shown = '', shownRoute = /** @type {Route | null} */ (null);
/** One-shot: the photo to fly on the next change of screen (the Library's tile, the editor's photo). */
let sharedNext = /** @type {null | ((from: Route | null, to: Route, dir: string) => Shared | null)} */ (null);
/** @param {typeof sharedNext} fn */
export const shareNext = (fn) => { sharedNext = fn; };

/** A photo named to fly into the screen being shown (ui/motion/route.js, by screen names): flown at once when that
 * change of screen has just begun, else on the next one. Lands where the screen says its photo is (`target`).
 * @param {string} from @param {string} to @param {Element} el */
export function shareFrom(from, to, el) {
  const img = /** @type {HTMLImageElement | null} */ (el instanceof HTMLImageElement ? el : el.querySelector('img'));
  const src = img?.currentSrc || img?.src || '', rect = el.getBoundingClientRect(), aspect = img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : rect.width / (rect.height || 1);
  if (!src) return;
  const spec = (/** @type {Route} */ r) => ({ src, from: rect, aspect, to: Promise.resolve(screenOf(r.screen)?.target?.(r) || rect) });
  if (shown === to && shownRoute && performance.now() - changedAt < 400) { void fly(spec(shownRoute)); return; }
  sharedNext = (f, t) => (t.screen === to && (!from || f?.screen === from) ? spec(t) : null);
}
let changedAt = -1e9;

/** The key a screen's UI state is kept under (§3.4: the editor's per photo). @param {Route} r */
export const stateKey = (r) => (r.screen === 'editor' ? `editor.${r.photo}` : r.screen);

/** Builds the frame: the screen host, the layer root for sheets (`#ed-layers`) and the ghost layer, under `parent`.
 * @param {HTMLElement} parent */
export function frame(parent) {
  root = h('div', { id: 'ed-shell', class: 'ed-shell' });
  const layers = h('div', { id: 'ed-layers', class: 'ed-layers' });
  parent.append(root, layers);
  onShow(show);
  hostHooks.replaced = (name, was) => {
    // a package's real screen over the stub: the stub goes; the new one mounts when (or as) it is shown
    if (!was) return;
    const el = els.get(name), wasMounted = mounted.get(name) === was, inFlight = mounting.get(name);
    if (inFlight?.screen === was) mounting.delete(name);
    if (!wasMounted && !inFlight) return;
    if (wasMounted) {
      try { was.unmount?.(/** @type {HTMLElement} */ (el)); } catch (e) { console.error(e); }
      mounted.delete(name);
      el?.replaceChildren();
    }
    if (el && shown === name && shownRoute) {
      const my = ++gen, r = shownRoute;
      void (inFlight ? inFlight.promise.catch(() => {}) : Promise.resolve()).then(async () => {
        if (my !== gen || shown !== name) return;
        const ok = await mountIn(name, el, r, my).catch(() => false);
        if (!ok || my !== gen || shown !== name) return;
        const s = screenOf(name), now = shownRoute || r;
        s?.restore?.(uiState(stateKey(now)), now);
        s?.route?.(now, { dir: 'forward' });
      });
    }
  };
  return root;
}

/** Mounts `name` into `el`, marking it mounted only after `await s.mount()` completes; tears down cleanly if a
 * re-entrant route change or screen replacement superseded it while awaiting.
 * @param {string} name @param {HTMLElement} el @param {Route} r @param {number} showGen @returns {Promise<boolean>} */
async function mountIn(name, el, r, showGen) {
  const prior = mounting.get(name);
  if (prior) await prior.promise.catch(() => {});
  if (showGen !== gen || shown !== name) return false;
  const s = screenOf(name) || stubScreen(name);
  if (!screenOf(name)) registerScreen(name, s);
  if (mounted.get(name) === s) return true;
  const id = ++mountSeq;
  el.replaceChildren();
  const run = (async () => {
    try {
      await s.mount(el, r);
    } catch (err) {
      if (mounting.get(name)?.id === id) mounting.delete(name);
      try { s.unmount?.(el); } catch (e) { console.error(e); }
      el.replaceChildren();
      throw err;
    }
    const active = mounting.get(name)?.id === id;
    if (active) mounting.delete(name);
    const stale = !active || showGen !== gen || shown !== name || screenOf(name) !== s;
    if (stale) {
      if (!s.keep || screenOf(name) !== s) {
        try { s.unmount?.(el); } catch (e) { console.error(e); }
        el.replaceChildren();
      } else {
        mounted.set(name, s);
      }
      el.hidden = true; el.inert = true;
      return false;
    }
    mounted.set(name, s);
    return true;
  })();
  mounting.set(name, { id, screen: s, promise: run });
  return run;
}
/** The element of a screen, made the first time. @param {string} name */
function elOf(name) {
  let el = els.get(name);
  if (!el) { el = h('div', { class: 'ed-screen', dataset: { screen: name }, hidden: true }); els.set(name, el); /** @type {HTMLElement} */ (root).append(el); }
  return el;
}
/** The element a screen is drawn in (for tests and for the packages that draw inside another's). @param {string} name */
export const screenEl = (name) => els.get(name) || null;

let gen = 0;
/** Draws a route (the router's onShow). @param {Route} r @param {{ dir: 'forward' | 'back' | 'replace', from: Route | null }} how */
async function show(r, how) {
  const name = r.screen, prevName = shown, prevRoute = shownRoute;
  if (prevName === name && prevRoute) {   // (the same screen, another place on it: the change of screen under way, if any, is not superseded)
    shownRoute = r;
    if (!mounted.has(name)) return;   // still mounting: mountIn's continuation delivers the latest shownRoute once mounted
    const s = screenOf(name);
    if (place(r) !== place(prevRoute) && s?.save) keepUiState(stateKey(prevRoute), s.save());
    if (place(r) !== place(prevRoute) && s?.restore) s.restore(uiState(stateKey(r)), r);
    s?.route?.(r, { dir: how.dir });
    return;
  }
  const my = ++gen, from = prevName ? screenOf(prevName) : null;
  if (prevName && mounted.has(prevName) && from?.save && prevRoute) keepUiState(stateKey(prevRoute), from.save());
  const shared = sharedNext?.(prevRoute, r, how.dir) || from?.shared?.(prevRoute, r, how.dir) || screenOf(name)?.shared?.(prevRoute, r, how.dir) || null;
  sharedNext = null;
  shown = name; shownRoute = r; changedAt = performance.now();
  const el = elOf(name), prevEl = prevName ? els.get(prevName) || null : null;
  el.hidden = false; el.inert = false;
  el.style.zIndex = how.dir === 'back' ? '0' : '1';
  if (prevEl) prevEl.style.zIndex = how.dir === 'back' ? '1' : '0';
  if (!mounted.has(name)) {
    const ok = await mountIn(name, el, r, my).catch((e) => { console.error('screen mount failed', name, e); return false; });
    if (!ok) return;
  }
  if (my !== gen) return;
  // (a change on the same screen while it mounted, a tab, moved `shownRoute` on: the screen is given the latest)
  const s = screenOf(name), now = shownRoute || r;
  s?.restore?.(uiState(stateKey(now)), now);
  s?.route?.(now, { dir: how.dir === 'replace' ? 'forward' : how.dir });
  // the move: a page (Settings, Export) slides from the right and leaves the same way; the editor rises over the Library
  const kind = how.dir === 'back' ? (from?.kind || 'fade') : (s?.kind || 'fade');
  await moveTo(prevEl, el, {
    dir: how.dir === 'back' ? 'back' : 'forward', kind: prevEl ? kind : 'none', shared,
    left: (gone) => { if (gone !== els.get(shown)) hide(prevName, gone); },
  });
  // the move is over (or was taken over): every screen but the top one is hidden and inert, so nothing under the
  // editor is drawn, read out or reached by a tap or Tab (a move interrupted part-way could leave one up)
  if (my === gen) for (const [n, e] of els) if (n !== shown && (!e.hidden || !e.inert)) { e.inert = true; hide(n, e); }
}
/** Draws the first route of this page load (no move: nothing was there before it). @param {Route} r */
export const showFirst = (r) => show(r, { dir: 'replace', from: null });
/** A screen left: hidden and kept, or unmounted (a screen still awaiting mount tears itself down when mount finishes). @param {string} name @param {HTMLElement} el */
function hide(name, el) {
  const s = mounted.get(name) || screenOf(name);
  el.inert = true;
  el.hidden = true;
  if (!mounted.has(name)) return;
  if (s?.keep) return;
  try { s?.unmount?.(el); } catch (e) { console.error(e); }
  mounted.delete(name);
  el.replaceChildren();
}

/** Whose each screen is, for its stub (§7.1). */
const OWNERS = /** @type {Record<string, [string, string]>} */ ({
  library: ['Photos', 'The Library comes with WP9 (ui/library).'],
  editor: ['Editor', 'The editor comes with WP7 and WP10 (ui/editor, ui/viewer).'],
  export: ['Export', 'The Export screen comes with WP4 (ui/export).'],
  settings: ['Settings', 'Settings come with WP6 (ui/settings).'],
});
/** A labelled placeholder that mounts, shows its route and goes back: the ladder works before the screen exists.
 * @param {string} name @returns {Screen} */
export function stubScreen(name) {
  const [title, line] = OWNERS[name] || [name, 'Not built yet.'];
  let bar = /** @type {ReturnType<typeof topbar> | null} */ (null), what = /** @type {HTMLElement | null} */ (null);
  return {
    keep: name === 'library' || name === 'editor',
    kind: name === 'editor' ? 'rise' : name === 'library' ? 'fade' : 'page',
    mount(el, r) {
      bar = topbar({ back: { label: 'Back', run: back }, title });
      what = h('p', { class: 'ed-stub-route' });
      el.append(bar.el, h('div', { class: 'ed-stub' }, icon('info', 28), h('p', { class: 'ed-stub-line' }, line), what));
      if (name === 'settings' || name === 'export') edgeDrag(el, { header: bar.el, leave: back });
      this.route?.(r, { dir: 'forward' });
    },
    route(r) { if (what) what.textContent = JSON.stringify(r); },
    unmount() { bar = null; what = null; },
  };
}
