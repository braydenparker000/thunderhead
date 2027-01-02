// @ts-check
// A bottom sheet as a layer of the back ladder (docs/design/EDITOR-ARCHITECTURE.md §3.1, §3.3, §4.1): menus, pickers,
// confirms (`sheet:<id>`) and a tool's sub-panel (`sub:<id>`). Back, Escape, a tap on the dim or a drag down closes it;
// a confirm's Back is its Cancel. A sheet with heights stands at peek (176 px), half (46 %) or full (88 %) and its
// grabber or title drags it between them; its height moves by transform only (motion.js), and the scroller below is
// padded by what is off screen so its last row can always be reached. Flat glass, no blur (DESIGN-SYSTEM rule 9).
import { h, icon } from './dom.js';
import { pull } from '../controls/pull.js';
import { overlay, uiState, keepUiState } from '../../app/router.js';
import { play, scrim as fadeScrim, sheet as slide, reduced } from '../motion/motion.js';

/** @typedef {'peek' | 'half' | 'full'} Height */
/** @typedef {{ label: string, icon?: string, hint?: string, danger?: boolean, run: () => void }} Item */
/** @typedef {{ id: string, kind?: 'sheet' | 'sub', title?: string, height?: Height | 'auto', heights?: Height[],
 *   items?: Item[], body?: (el: HTMLElement, api: SheetApi) => void, onClose?: (why: string) => void, label?: string }} SheetOptions */
/** @typedef {{ el: HTMLElement, close: () => void, height: (h: Height) => void, at: () => Height | 'auto' }} SheetApi */

const PEEK = 176;
/** The px a height stands at on this screen. @param {Height} hgt */
export const px = (hgt) => (hgt === 'peek' ? PEEK : hgt === 'half' ? Math.round(innerHeight * 0.46) : Math.round(innerHeight * 0.88));

/** Opens a sheet over the current place. @param {SheetOptions} o @returns {SheetApi} */
export function openSheet(o) {
  const was = /** @type {HTMLElement | null} */ (document.activeElement);
  const heights = o.heights || (o.height && o.height !== 'auto' ? ['peek', 'half', 'full'] : []);
  let at = /** @type {Height | 'auto'} */ (o.height === 'auto' || !heights.length ? 'auto' : uiState(`sheet.${o.id}`)?.height || o.height || 'half');
  const layer = h('div', { class: 'ed-layer', dataset: { layer: `${o.kind || 'sheet'}:${o.id}` } });
  const dim = h('div', { class: 'ed-scrim' });
  const box = h('section', { class: `ed-sheet${at === 'auto' ? ' auto' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': o.label || o.title || o.id, tabindex: '-1' });
  const grab = h('div', { class: 'ed-grab', 'aria-hidden': 'true' }), head = h('div', { class: 'ed-sheet-head' });
  const scroll = h('div', { class: 'ed-sheet-body' });
  if (o.title) head.append(h('h2', { class: 'ed-sheet-title' }, o.title));
  const x = h('button', { type: 'button', class: 'ed-key ed-key-icon', 'aria-label': 'Close' }, icon('x', 20));
  head.append(x);
  box.append(grab, head, scroll); layer.append(dim, box);
  (document.getElementById('ed-layers') || document.body).append(layer);

  let gone = false;
  const close = overlay(o.kind || 'sheet', o.id, {
    onClose: (why) => {
      if (gone) return;
      gone = true;
      layer.classList.add('closing'); layer.inert = true;
      fadeScrim(dim, true);
      slide(box, true).finished.catch(() => {}).finally(() => layer.remove());
      if (was?.isConnected && why !== 'navigate') was.focus({ preventScroll: true });
      o.onClose?.(why);
    },
  });
  /** where the sheet's top stands, as a translate from its full height */
  const offset = (/** @type {Height | 'auto'} */ a) => (a === 'auto' ? 0 : px('full') - px(a));
  const place = (/** @type {Height | 'auto'} */ a, animate = true) => {
    const was = box.style.transform || `translateY(${offset(at)}px)`;
    at = a;
    if (a !== 'auto') keepUiState(`sheet.${o.id}`, { height: a });
    box.dataset.height = a;
    scroll.style.paddingBottom = a === 'auto' ? '' : `calc(${offset(a)}px + env(safe-area-inset-bottom))`;
    const to = `translateY(${offset(a)}px)`;
    box.style.transform = '';
    if (animate) play(box, [{ transform: was }, { transform: to }], { keep: true }).finished.then(() => { box.style.transform = to; }, () => {});
    else box.style.transform = to;
  };
  /** @type {SheetApi} */
  const api = { el: scroll, close, height: (a) => { if (heights.includes(a)) place(a); }, at: () => at };

  if (o.items) for (const it of o.items) {
    const row = h('button', { type: 'button', class: `ed-row ed-row-key${it.danger ? ' danger' : ''}` },
      it.icon ? icon(it.icon, 20) : null, h('span', { class: 'ed-row-label' }, it.label), it.hint ? h('span', { class: 'ed-row-hint' }, it.hint) : null);
    // an item that goes somewhere closes the sheet itself (the router drops the layer as it navigates); any other
    // closes it as a tap does, after it has run
    row.addEventListener('click', () => { it.run(); close(); });
    scroll.append(row);
  }
  o.body?.(scroll, api);
  dim.addEventListener('click', close);
  x.addEventListener('click', close);

  // the grabber and the title drag it between its heights; down past the lowest closes it
  if (heights.length) {
    /** @type {{ id: number, y0: number, t0: number, base: number, y: number, v: number } | null} */
    let g = null;
    const down = (/** @type {PointerEvent} */ e) => { if ((/** @type {HTMLElement} */ (e.target)).closest('button')) return; g = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp, base: offset(at), y: offset(at), v: 0 }; try { /** @type {HTMLElement} */ (e.currentTarget).setPointerCapture(e.pointerId); } catch {} };
    const move = (/** @type {PointerEvent} */ e) => {
      if (!g || e.pointerId !== g.id) return;
      const y = Math.max(0, g.base + e.clientY - g.y0), dt = Math.max(1, e.timeStamp - g.t0);
      g.v = (y - g.y) / dt; g.y = y; g.t0 = e.timeStamp;
      box.style.transform = `translateY(${y}px)`;
    };
    const up = (/** @type {PointerEvent} */ e) => {
      if (!g || e.pointerId !== g.id) return;
      const end = g.y + g.v * 120; g = null;
      if (end > offset(heights[0]) + 60) { close(); return; }
      const best = heights.reduce((a, b) => (Math.abs(offset(b) - end) < Math.abs(offset(a) - end) ? b : a));
      place(best);
    };
    for (const el of [grab, head]) { el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); }
    box.classList.add('sized');
    // keys: the grabber is a slider for a keyboard (↑ higher, ↓ lower)
    grab.setAttribute('aria-hidden', 'false'); grab.setAttribute('role', 'slider'); grab.tabIndex = 0; grab.setAttribute('aria-label', 'Sheet height');
    grab.setAttribute('aria-valuemin', '0'); grab.setAttribute('aria-valuemax', String(heights.length - 1));
    grab.addEventListener('keydown', (e) => { const i = heights.indexOf(/** @type {Height} */ (at)), d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (!d) return; e.preventDefault(); place(heights[Math.max(0, Math.min(heights.length - 1, i + d))]); grab.setAttribute('aria-valuenow', String(heights.indexOf(/** @type {Height} */ (at)))); });
  }
  else pull(box, { close, dim, head });
  // in: the dim fades, the sheet comes up to its height
  fadeScrim(dim);
  if (at === 'auto') slide(box);
  else { box.dataset.height = at; scroll.style.paddingBottom = `calc(${offset(at)}px + env(safe-area-inset-bottom))`; play(box, [{ transform: 'translateY(100%)' }, { transform: `translateY(${offset(at)}px)` }], { keep: true }).finished.then(() => { box.style.transform = `translateY(${offset(at)}px)`; }, () => {}); if (reduced()) box.style.transform = `translateY(${offset(at)}px)`; }
  requestAnimationFrame(() => { const first = /** @type {HTMLElement | null} */ (scroll.querySelector('button, [href], input, select, [tabindex]')); (first || box).focus({ preventScroll: true }); });
  return api;
}

/** A confirm (COPY.md §2.4): names the thing and what follows; the safe key is "Cancel" and has focus; Back is Cancel.
 * Resolves true for the other key. @param {{ id: string, title: string, line?: string, yes: string, danger?: boolean }} o */
export function confirmSheet(o) {
  return new Promise((done) => {
    let said = false;
    openSheet({
      id: o.id, title: o.title, height: 'auto',
      body: (el, api) => {
        if (o.line) el.append(h('p', { class: 'ed-sheet-line' }, o.line));
        const no = h('button', { type: 'button', class: 'ed-btn' }, 'Cancel'), yes = h('button', { type: 'button', class: `ed-btn ${o.danger ? 'ed-danger' : 'ed-primary'}` }, o.yes);
        no.addEventListener('click', () => api.close());
        yes.addEventListener('click', () => { said = true; api.close(); });
        el.append(h('div', { class: 'ed-btns' }, no, yes));
        requestAnimationFrame(() => no.focus());
      },
      onClose: () => done(said),
    });
  });
}
