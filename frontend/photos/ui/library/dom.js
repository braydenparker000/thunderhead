// @ts-check
// The Library's small DOM kit: elements made with their classes and listeners bound here (the page's CSP refuses
// inline handlers; no innerHTML of anything the owner typed), its icons (Phosphor-style strokes drawn on a 24 grid),
// and the three overlays every part uses: a sheet from the bottom, a confirm that names the thing and the consequence
// (its safe answer focused, COPY.md §2 rule 4) and a snackbar with one action (Undo). Sheets are rungs of the back
// ladder when the router is there (deps.js `overlay`); Escape and the scrim close them always.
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

const P = /** @type {Record<string, string>} */ ({
  back: 'M15 5l-7 7 7 7', search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20', filter: 'M4 6h16M7 12h10M10 18h4', more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'M5 12.5l4.5 4.5L19 7', x: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', star: 'M12 3.5l2.6 5.6 6 .6-4.5 4.1 1.3 5.9L12 16.8 6.6 19.7l1.3-5.9L3.4 9.7l6-.6z',
  flag: 'M6 21V4M6 4h11l-2.5 4L17 12H6', reject: 'M6 6l12 12M18 6L6 18', tag: 'M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  copy: 'M8 8h11v11H8zM5 16V5h11', paste: 'M9 4h6v3H9zM7 5H5v15h14V5h-2', sync: 'M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4', style: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1-1.7-.6-1 .1-2.3 1.3-2.3H17a4 4 0 0 0 4-4c0-5-4-10-9-10zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01',
  export: 'M12 15V3M7 8l5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', stack: 'M4 9l8-4 8 4-8 4zM4 13l8 4 8-4M4 17l8 4 8-4',
  compare: 'M4 5h7v14H4zM13 5h7v14h-7', info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4', import: 'M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4', cull: 'M4 4h16v11H4zM4 19h3M10.5 19h3M17 19h3', caret: 'M7 10l5 5 5-5', circle: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  disk: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3', album: 'M5 4h14v16H5zM9 4v6l2-1.5L13 10V4',
  zoom: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20M8 10.5h5M10.5 8v5', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  card: 'M7 3h8l4 4v14H7zM10 7v3M13 7v3M16 9v1', match: 'M3 6h8v12H3zM13 6h8v12h-8zM6 10.5h2M6 13.5h2M16 10.5h2M16 13.5h2', warn: 'M12 3l10 18H2zM12 10v5M12 18h.01', select: 'M5 12a7 7 0 1 0 14 0 7 7 0 0 0-14 0zM9 12l2 2 4-4',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
});
/** An icon, 24 × 24 drawn at `size`. @param {string} name @param {number} [size] */
export function icon(name, size = 22) {
  return h('svg.ic', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, h('path', { d: P[name] || '' }));
}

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
  const panel = h(`div.lib-sheet${o.wide ? '.wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.label || o.title },
    h('div.lib-sheet-head', null, h('h2.lib-sheet-title', null, o.title), h('button.lib-icon-btn', { 'aria-label': 'Close', onclick: close }, icon('x'))),
    h('div.lib-sheet-body', null, o.body), o.foot ? h('div.lib-sheet-foot', null, o.foot) : null);
  const wrap = h('div.lib-sheet-wrap', null, h('div.lib-scrim', { onclick: close }), panel);
  host.append(wrap); open.push(me);
  deps.overlay('sheet', `library-${o.title}`, () => { closeRoute = null; close(); }).then((c) => { if (typeof c === 'function') { if (closed) c(); else closeRoute = c; } }, () => {});
  const first = () => (/** @type {HTMLElement | null} */ (panel.querySelector('[autofocus]') || panel.querySelector('.lib-sheet-body button, .lib-sheet-body input') || panel.querySelector('button')))?.focus({ preventScroll: true });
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
