// @ts-check
// The Library's small DOM kit: elements made with their classes and listeners bound here (the page's CSP refuses
// inline handlers; no innerHTML of anything the owner typed), its icons (ui/controls/glyphs.js),
// and the three overlays every part uses: a sheet from the bottom, a confirm that names the thing and the consequence
// (its safe answer focused, COPY.md §2 rule 4) and a snackbar with one action (Undo). Sheets are rungs of the back
// ladder when the router is there (deps.js `overlay`); Escape and the scrim close them always.
import { glyph, starRow } from '../controls/glyphs.js';
import { pull } from '../controls/pull.js';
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
  const dim = h('div.lib-scrim', { onclick: close }), wrap = h('div.lib-sheet-wrap', null, dim, panel);
  if (!o.wide) pull(panel, { close, dim, head: /** @type {HTMLElement} */ (panel.firstElementChild) });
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

/** @typedef {{ v: any, name: string, short?: string, n?: number, ink?: string }} Word `short` what it shows where its row already says the rest; `n` a count after it; `ink` a colour in the word's place */
const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
/** A row of words to choose from, the one in use on a red line: the row's own name first. `multi` many at once, else one;
 * `any` the word for none of them (left out: one is always on). A row longer than the screen is drawn along.
 * @param {string} label @param {Word[]} opts @param {() => any[]} get @param {(v: any[]) => void} set @param {{ multi?: boolean, any?: string }} [o] */
export function words(label, opts, get, set, { multi = true, any = '' } = {}) {
  const press = (/** @type {Word | null} */ o) => { const now = get(), has = o && now.some((x) => same(x, o.v)); set(!o ? [] : multi ? (has ? now.filter((x) => !same(x, o.v)) : [...now, o.v]) : has && any ? [] : [o.v]); paint(); };
  const none = any ? h('button.lib-tog', { 'aria-label': `${label}: ${any}`, onclick: () => press(null) }, any) : null;
  const keys = opts.map((o) => h('button.lib-tog', { 'aria-label': o.short || o.ink || o.n ? `${o.name}${o.n ? `, ${o.n}` : ''}` : null, onclick: () => press(o) },
    o.ink ? h('i.lib-tog-dot', { style: { background: o.ink } }) : o.short || o.name, o.n ? h('span.lib-tog-n', null, o.n.toLocaleString('en-US')) : null));
  const row = h('div.lib-tog-row', { role: 'group', 'aria-label': label }, none, ...keys);
  const on = (/** @type {HTMLElement | null} */ b, /** @type {boolean} */ y) => { b?.classList.toggle('on', y); b?.setAttribute('aria-pressed', String(y)); };
  const paint = () => { const now = get(); on(none, !now.length); keys.forEach((b, i) => on(b, now.some((x) => same(x, opts[i].v)))); };
  paint();
  requestAnimationFrame(() => { const b = /** @type {HTMLElement | null} */ (row.querySelector('.lib-tog.on')); if (b && b.offsetLeft + b.offsetWidth > row.clientWidth) row.scrollLeft = b.offsetLeft - row.clientWidth / 2; });
  return h('section.lib-fsec', null, h('h3.lib-fsec-title', null, label), row);
}

/** A number with its noun: 1 photo, 3 photos. @param {number} n @param {string} w */
export const count = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
/** Bytes as people read them: 820 MB, 3.4 GB. @param {number} b */
export const bytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
