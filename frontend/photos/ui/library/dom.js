// @ts-check
// The Library's small DOM kit: elements made with their classes and listeners bound here (the page's CSP refuses
// inline handlers; no innerHTML of anything the owner typed), its icons (ui/controls/glyphs.js),
// and the three overlays every part uses: a sheet from the bottom, a confirm that names the thing and the consequence
// (its safe answer focused, COPY.md §2 rule 4) and a snackbar with one action (Undo). Sheets are rungs of the back
// ladder when the router is there (deps.js `overlay`); Escape and the scrim close them always.
import { glyph, starRow } from '../controls/glyphs.js';
import * as deps from './deps.js';

/** An element: `h('button.key.wide', { onclick, 'aria-label': 'x' }, 'text', child)`. Keys starting with `on` bind
 * listeners; `class`, `style` (an object) and `dataset` as named; false/null attributes are left off.
 * @param {string} sel tag and .classes @param {Record<string, any> | null} [attrs] @param {...(Node | string | null | false | undefined)} kids */
export function h(sel, attrs = null, ...kids) {
  const [tag, ...cls] = sel.split('.'), el = tag === 'svg' || tag === 'path' || tag === 'circle' || tag === 'rect' || tag === 'polyline' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag || 'div');
  if (cls.length) el.setAttribute('class', cls.join(' '));
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(/** @type {HTMLElement} */ (el).style, v);
    else if (k === 'dataset') Object.assign(/** @type {HTMLElement} */ (el).dataset, v);
    else if (k === 'class') el.setAttribute('class', [el.getAttribute('class'), v].filter(Boolean).join(' '));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids) if (k != null && k !== false) el.append(k);
  return /** @type {any} */ (el);
}

/** An icon of Photos' own family (ui/controls/glyphs.js). @param {string} name @param {number} [size] */
export const icon = (name, size = 24) => glyph(name, size, 'ic');
export { starRow };

/** The Library's overlay layer (set by screen.js; sheets, confirms and snackbars go in it). */
export const layer = { el: /** @type {HTMLElement | null} */ (null) };
/** Every sheet open, topmost last (Escape closes the top one). */
const open = /** @type {{ close: () => void }[]} */ ([]);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && open.length) { e.preventDefault(); e.stopImmediatePropagation(); open[open.length - 1].close(); } }, true);
/** Whether a sheet is open (keys meant for the grid or the cull view wait). */
export const sheetOpen = () => open.length > 0;

/** A sheet from the bottom with a title, a close key and `body`; `wide` takes the whole screen (the import screen).
 * @param {{ title: string, body: Node, foot?: Node | null, wide?: boolean, label?: string, onClose?: () => void }} o */
export function sheet(o) {
  const host = layer.el || document.body;
  let closed = false, closeRoute = /** @type {null | (() => void)} */ (null);
  const close = () => {
    if (closed) return; closed = true;
    const i = open.indexOf(me); if (i >= 0) open.splice(i, 1);
    wrap.classList.add('out'); setTimeout(() => wrap.remove(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200);
    try { closeRoute?.(); } catch { /* the router's own */ }
    o.onClose?.();
  };
  const me = { close };
  const panel = h(`div.lib-sheet${o.wide ? '.wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.label || o.title, tabindex: '-1' },
    h('div.lib-sheet-head', null, h('h2.lib-sheet-title', null, o.title), h('button.lib-icon-btn', { 'aria-label': 'Close', onclick: close }, icon('x'))),
    h('div.lib-sheet-body', null, o.body), o.foot ? h('div.lib-sheet-foot', null, o.foot) : null);
  const wrap = h('div.lib-sheet-wrap', null, h('div.lib-scrim', { onclick: close }), panel);
  host.append(wrap); open.push(me);
  deps.overlay('sheet', `library-${o.title}`, () => { closeRoute = null; close(); }).then((c) => { if (typeof c === 'function') { if (closed) c(); else closeRoute = c; } }, () => {});
  const first = () => /** @type {HTMLElement} */ (panel.querySelector('[autofocus]') || panel).focus({ preventScroll: true });   // (the sheet itself, unless it names a key: a ring round the first field asked for typing)
  first(); requestAnimationFrame(first);   // (at once, and again once drawn: a tap's own focus lands between)
  return { el: panel, body: /** @type {HTMLElement} */ (panel.querySelector('.lib-sheet-body')), close };
}

/** Asks before something that cannot be taken back easily. Resolves true for `ok`. The safe answer ("Keep") is focused.
 * @param {{ title: string, text: string, ok: string, safe?: string, danger?: boolean }} o @returns {Promise<boolean>} */
export function confirm(o) {
  return new Promise((res) => {
    let said = false;
    const say = (/** @type {boolean} */ yes) => { said = true; s.close(); res(yes); };
    const keep = h('button.lib-btn', { onclick: () => say(false), autofocus: true }, o.safe || 'Keep');
    const s = sheet({ title: o.title, label: o.title, body: h('p.lib-confirm-text', null, o.text), foot: h('div.lib-row-end', null, keep, h(`button.lib-btn${o.danger ? '.danger' : '.primary'}`, { onclick: () => say(true) }, o.ok)), onClose: () => { if (!said) res(false); } });
    s.el.classList.add('confirm');
  });
}

let snackEl = /** @type {HTMLElement | null} */ (null), snackT = 0;
/** A line at the bottom for a while (≤ 40 characters, COPY.md §2), with one action. @param {string} text @param {{ action?: string, run?: () => void, ms?: number }} [o] */
export function snack(text, o = {}) {
  snackEl?.remove(); clearTimeout(snackT);
  const el = h('div.lib-snack', { role: 'status' }, h('span', null, text), o.action ? h('button.lib-snack-act', { onclick: () => { el.remove(); o.run?.(); } }, o.action) : null);
  (layer.el || document.body).append(el); snackEl = el;
  snackT = /** @type {any} */ (setTimeout(() => el.remove(), o.ms ?? (o.action ? 8000 : 3200)));
  return el;
}

/** A number with its noun: 1 photo, 3 photos. @param {number} n @param {string} w */
export const count = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
/** Bytes as people read them: 820 MB, 3.4 GB. @param {number} b */
export const bytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
