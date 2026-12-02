// @ts-check
// The Library package's face (EDITOR-ARCHITECTURE.md §7.2, WP9 → WP6/WP10): the screen registered with the router as
// `library` (§3.1) when the new shell is on, `selection()` for the export screen and survey, `sharedElement(id)` for the
// shared-element move into the editor (§3.5), and the events it emits on app/bus.js (`library:open { id }`,
// `library:survey { ids }`). On today's editor the same screen is reachable at `?library=2`: boards/LibraryPlate.js
// hands it the page (`standalone`), so it can be used and tested before the shell exists.
import * as screen from './screen.js';
import * as deps from './deps.js';

/** The photos selected, in the grid's order (empty out of select mode). */
export const selection = () => (screen.S.selecting ? screen.selection() : []);
/** The tile a photo flies from into the editor and back (§3.5): on screen, or null. @param {string} id */
export const sharedElement = (id) => screen.ui.grid?.tile(id) || (deps.shared.id === id ? deps.shared.el : null);
/** What to put back on return (§3.4), for the router to keep in its entry. */
export const state = () => ({ filter: screen.S.filter, sort: screen.S.sort, selecting: screen.S.selecting, sel: [...screen.S.sel], anchor: screen.ui.grid?.anchor() || screen.S.anchor });

/** The screen for WP6's router (app/router.js `Screen`): mounted once and kept alive while the editor shows (its
 * scroll and decoded tiles stay), `save()` / `restore(state)` round a reload, `target()` the tile a photo flies back to. */
export const LIBRARY = {
  keep: true, kind: /** @type {const} */ ('fade'),
  /** @param {HTMLElement} el @param {any} route */
  mount: (el, route) => screen.mount(el, route).catch((e) => console.warn('library:', e)),
  unmount: () => screen.unmount(),
  save: () => state(),
  /** @param {any} st */
  restore: (st) => {
    if (st && !screen.ui.grid) Object.assign(screen.S, { filter: st.filter || screen.S.filter, sort: st.sort || screen.S.sort, selecting: !!st.selecting, sel: new Set(st.sel || []), anchor: st.anchor || null });
    const g = screen.ui.grid, left = screen.S.left;
    if (g && left) requestAnimationFrame(() => requestAnimationFrame(() => { if (g.scrollTo(left.id, left.offset)) screen.S.left = null; }));   // back from the editor: its tile where it was
  },
  /** @param {any} route */
  route: (route) => { if (route?.filter || route?.collection) screen.setFilter({ ...(route.filter || {}), ...(route.collection ? { collection: route.collection } : {}) }); },
  target: () => { const t = deps.shared.id ? screen.ui.grid?.tile(deps.shared.id) : null; return t ? t.getBoundingClientRect() : null; },
};
deps.registerScreen('library', LIBRARY).catch(() => false);

/** The Library on today's editor (`?library=2`): a layer of its own over the old frame (outside its scaling, at the
 * screen's own pixels), gone when another board shows and back with the Library board, as it was left. */
export function standalone() {
  if (screen.ui.root) screen.unmount();
  document.querySelector('.lib-host')?.remove();
  const host = document.createElement('div');
  host.className = 'lib-host';
  document.body.append(host);
  const frame = document.getElementById('frame');
  frame?.setAttribute('inert', ''); frame?.setAttribute('aria-hidden', 'true');   // the old board under it: not reached by a tap, a key or a screen reader
  const leave = (/** @type {Event} */ e) => { if (/** @type {CustomEvent} */ (e).detail === 'Library') return; document.removeEventListener('editor:board', leave); screen.unmount(); host.remove(); frame?.removeAttribute('inert'); frame?.removeAttribute('aria-hidden'); };
  document.addEventListener('editor:board', leave);
  screen.mount(host).catch((e) => console.warn('library:', e));
}
