// @ts-check
// This package's own host for the Crop, Layers and Retouch tabs (`?layers=2`): until WP7's sheet and WP10's viewer host
// them in the new frame, the old boards' places (Crop, Masks, Heal) show this instead. A traditional layout (§4.1):
// a top bar (back to Edit, the photo's name, Undo, Redo), the photo, a row of the three tabs, and a sheet of the tab's
// sections at peek, half or full height (its grabber is dragged or tapped); in landscape the sections dock in a 360 px
// panel on the right (§4.5). It lives inside the old 412-wide design frame (so zoom.js hears its fingers) but is laid
// out in the screen's own pixels: the frame's scale is undone on it.
import * as deps from './deps.js';
import * as store from './store.js';
import { h } from './dom.js';
import { icon } from './icons.js';

const TABS = /** @type {const} */ ([['crop', 'Crop', 'crop'], ['layers', 'Layers', 'stack'], ['retouch', 'Retouch', 'bandaids']]);
const MODULES = /** @type {Record<string, () => Promise<unknown>>} */ ({ crop: () => import('../tools/crop.js'), layers: () => import('../tools/layers.js'), retouch: () => import('../tools/retouch.js') });
const HEIGHTS = /** @type {const} */ (['peek', 'half', 'full']);
const kept = (/** @type {string} */ k, /** @type {any} */ d) => { try { return JSON.parse(localStorage.getItem(`th.layers.host.${k}`) ?? 'null') ?? d; } catch { return d; } };
const keep = (/** @type {string} */ k, /** @type {any} */ v) => { try { localStorage.setItem(`th.layers.host.${k}`, JSON.stringify(v)); } catch { /* nothing kept */ } };

let current = /** @type {null | { el: HTMLElement, tab: string, tool: any }} */ (null);
/** Mounts the host into `into` (the board's kept element), on `tab`. @param {HTMLElement} into @param {string} tab */
export async function mountHost(into, tab) {
  current?.tool?.unmount?.(); current = null;   // a host left without its tab being unmounted (its board went)
  const win = h('div', { class: 'ly-window', 'data-keep': 'photo', 'data-zoom': 'tool', 'data-masks': '' });
  const undo = h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': 'Undo', onclick: () => store.undo() }, icon('arrow-u-up-left', 22));
  const redo = h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': 'Redo', onclick: () => store.redo() }, icon('arrow-u-up-right', 22));
  const title = h('div', { class: 'ly-title' }, h('span', { class: 'ly-title-name' }, ''), h('span', { class: 'ly-title-sub' }, ''));
  const bar = h('header', { class: 'ly-bar' }, h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': 'Back to the editor', onclick: () => deps.leave() }, icon('caret-left', 22)), title, undo, redo);
  const tabs = h('div', { class: 'ly-tabs', role: 'tablist', 'aria-label': 'Tools' });
  const grab = h('div', { class: 'ly-grab', role: 'separator', 'aria-label': 'Sheet height', tabindex: '0' }, h('span', { class: 'ly-grab-bar' }));
  const body = h('div', { class: 'ly-sheet-body' });
  const sheet = h('section', { class: 'ly-sheet' }, grab, tabs, body);
  const el = h('div', { class: 'ly-host', dataset: { tab } }, bar, win, sheet);
  into.replaceChildren(el);
  const dial = /** @type {HTMLElement | null} */ (document.getElementById('tooldial'));
  if (dial) dial.hidden = true;   // the old corner dial: this host has its own tabs
  deps.viewer.setWindow(win);
  document.dispatchEvent(new CustomEvent('dc:keep', { detail: win }));   // the photo comes into the window (session.js, zoom.js)
  await deps.docReady();

  // undo the design frame's scale: the host is laid out in the screen's pixels, over the whole screen
  const fit = () => {
    if (!el.isConnected) { removeEventListener('resize', fit); if (dial) dial.hidden = false; return; }
    const fr = /** @type {HTMLElement} */ (document.getElementById('frame') || document.body), r = fr.getBoundingClientRect(), s = r.width / (fr.offsetWidth || 412) || 1;
    const vw = window.visualViewport?.width || innerWidth, vh = window.visualViewport?.height || innerHeight;
    Object.assign(el.style, { width: `${vw}px`, height: `${vh}px`, transform: `translate(${-r.left / s}px, ${-r.top / s}px) scale(${1 / s})` });
    el.classList.toggle('docked', vw >= 840 || (vw > vh && vh >= 360));
  };
  addEventListener('resize', fit); fit();

  // the sheet's height: dragged or tapped on its grabber (portrait only)
  let height = kept(`h.${tab}`, tab === 'crop' ? 'peek' : 'half');
  const setHeight = (/** @type {string} */ hh) => { height = hh; el.dataset.height = hh; keep(`h.${current?.tab || tab}`, hh); };
  setHeight(height);
  let gy = /** @type {null | { y: number, id: number, moved: boolean }} */ (null);
  grab.addEventListener('pointerdown', (e) => { gy = { y: e.clientY, id: e.pointerId, moved: false }; grab.setPointerCapture?.(e.pointerId); });
  grab.addEventListener('pointermove', (e) => { if (gy && Math.abs(e.clientY - gy.y) > 24) { const up = e.clientY < gy.y, i = HEIGHTS.indexOf(/** @type {any} */ (height)); setHeight(HEIGHTS[Math.max(0, Math.min(2, i + (up ? 1 : -1)))]); gy.y = e.clientY; gy.moved = true; } });
  grab.addEventListener('pointerup', () => { if (gy && !gy.moved) setHeight(height === 'peek' ? 'half' : height === 'half' ? 'full' : 'peek'); gy = null; });
  grab.addEventListener('keydown', (e) => { const i = HEIGHTS.indexOf(/** @type {any} */ (height)); if (e.key === 'ArrowUp') setHeight(HEIGHTS[Math.min(2, i + 1)]); else if (e.key === 'ArrowDown') setHeight(HEIGHTS[Math.max(0, i - 1)]); });

  const show = async (/** @type {string} */ to) => {
    if (current?.tab === to) { setHeight(height === 'peek' ? 'half' : 'peek'); return; }   // the active tab tapped: peek ↔ half
    current?.tool?.unmount?.();
    await MODULES[to]();
    const tool = deps.tool(to);
    current = { el, tab: to, tool };
    el.dataset.tab = to;
    if (to !== 'crop') deps.viewer.reclaim();
    for (const b of tabs.children) { const on = /** @type {HTMLElement} */ (b).dataset.tab === to; b.setAttribute('aria-selected', String(on)); b.classList.toggle('on', on); }
    setHeight(kept(`h.${to}`, to === 'crop' ? 'peek' : 'half'));
    body.replaceChildren(...(tool?.sections || []).map((s) => sectionEl(to, s)));
    tool?.mount?.(body);
    refresh();
  };
  tabs.replaceChildren(...TABS.map(([id, words, ic]) => h('button', { type: 'button', role: 'tab', class: 'ly-tab', dataset: { tab: id }, 'aria-selected': 'false', onclick: () => void show(id) }, icon(ic, 22), h('span', {}, words))));
  /** The heads' edited counts, the sections' hidden state, the title and Undo/Redo. */
  const refresh = () => {
    title.children[0].textContent = (deps.engine.name() || '').replace(/\.(RAF|JPE?G)$/i, '');
    title.children[1].textContent = deps.engine.open() ? (current?.tab === 'layers' ? `${store.layers().length} layer${store.layers().length === 1 ? '' : 's'}` : current?.tab === 'retouch' ? 'Retouch' : 'Crop and geometry') : 'Opening…';
    undo.disabled = !store.canUndo(); redo.disabled = !store.canRedo();
    for (const sec of /** @type {HTMLElement[]} */ ([...body.querySelectorAll('.ly-sec')])) {
      const s = /** @type {any} */ (sec)._s, n = s.edited();
      sec.hidden = !!s.hidden?.();
      sec.classList.toggle('edited', n > 0);
      /** @type {HTMLElement} */ (sec.querySelector('.ly-sec-count')).textContent = n ? String(n) : '';
    }
  };
  store.listen(() => { if (el.isConnected) refresh(); });
  await show(tab);
}

/** A section: its head (open/close, title, edited count, hold-to-compare eye, reset) and its body, drawn when first open.
 * @param {string} tab @param {import('./deps.js').Section} s */
function sectionEl(tab, s) {
  const open = kept(`open.${tab}.${s.id}`, true), bodyEl = h('div', { class: 'ly-sec-body', hidden: !open });
  const toggle = h('button', { type: 'button', class: 'ly-sec-toggle', 'aria-expanded': String(open) }, h('span', { class: 'ly-sec-title' }, s.title), h('span', { class: 'ly-sec-count', 'aria-label': 'edited' }));
  const eye = h('button', { type: 'button', class: 'ly-iconkey small', 'aria-label': `Hold to see the photo without ${s.title}` }, icon('eye', 18));
  const reset = h('button', { type: 'button', class: 'ly-iconkey small', 'aria-label': `Reset ${s.title}`, onclick: () => s.reset() }, icon('arrow-counter-clockwise', 18));
  const sec = h('section', { class: `ly-sec${open ? ' open' : ''}`, dataset: { section: s.id } }, h('div', { class: 'ly-sec-head' }, toggle, eye, reset), bodyEl);
  /** @type {any} */ (sec)._s = s;
  let built = false;
  const build = () => { if (!built) { built = true; s.render(bodyEl); } };
  toggle.addEventListener('click', () => { const now = bodyEl.hidden; bodyEl.hidden = !now; sec.classList.toggle('open', now); toggle.setAttribute('aria-expanded', String(now)); keep(`open.${tab}.${s.id}`, now); if (now) build(); });
  const hold = (/** @type {boolean} */ on) => { s.beforeAfter(on); eye.classList.toggle('on', on); };
  eye.addEventListener('pointerdown', () => hold(true));
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) eye.addEventListener(t, () => { if (eye.classList.contains('on')) hold(false); });
  if (open) build();
  return sec;
}
