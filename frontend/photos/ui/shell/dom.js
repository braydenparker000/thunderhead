// @ts-check
// Small DOM helpers for the shell and its pages: elements built by function (no inline handlers, no inline styles:
// the page's CSP and EDITOR-ARCHITECTURE.md §4.12), and Photos' own icons (ui/controls/glyphs.js; the label is on the
// control).
import { glyph } from '../controls/glyphs.js';

/** An element: `h('button', { class: 'x', onclick: fn, 'aria-label': 'Close' }, 'text', child)`. An attribute that is
 * false, null or undefined is left off; `on<event>` attaches a listener; `dataset` and `hidden` as properties.
 * @template {keyof HTMLElementTagNameMap} K @param {K} tag @param {Record<string, any>} [attrs] @param {...(Node | string | null | undefined | false)} kids
 * @returns {HTMLElementTagNameMap[K]} */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'hidden' || k === 'inert' || k === 'value' || k === 'checked' || k === 'disabled') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c);
  return el;
}

/** An icon of Photos' own family (ui/controls/glyphs.js). @param {string} name @param {number} [size] */
export const icon = (name, size = 22) => glyph(name, size, 'ed-i');

/** A short line at the foot of the screen for a moment (COPY.md: ≤ 40 characters), read by a screen reader.
 * @param {string} text @param {number} [ms] */
export function toast(text, ms = 2600) {
  let host = document.getElementById('ed-toasts');
  if (!host) { host = h('div', { id: 'ed-toasts', class: 'ed-toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(host); }
  const t = h('div', { class: 'ed-toast' }, text);
  host.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

/** Formats bytes as the owner reads them: "512 MB", "1.4 GB". @param {number} n */
export function bytes(n) {
  if (!Number.isFinite(n) || n < 0) return '–';
  if (n < 1e6) return `${Math.max(0, Math.round(n / 1e3))} KB`;
  if (n < 1e9) return `${Math.round(n / 1e6)} MB`;
  return `${(n / 1e9).toFixed(1)} GB`;
}
