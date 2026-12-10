// @ts-check
// Small DOM helpers for the Layers, Retouch and Crop tabs: elements built by function, listeners attached here (the
// page's CSP refuses inline handlers; EDITOR-ARCHITECTURE.md §4.12), styles by class from layers.css. Positions that
// follow a finger are set as properties (style.transform), which the CSP allows.

/** An element: `h('button', { class: 'x', onclick: fn, 'aria-label': 'Close' }, 'text', child)`. An attribute that is
 * false, null or undefined is left off; `on<event>` attaches a listener; `dataset` as properties.
 * @template {keyof HTMLElementTagNameMap} K @param {K} tag @param {Record<string, any>} [attrs] @param {...(Node | string | null | undefined | false)} kids
 * @returns {HTMLElementTagNameMap[K]} */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c);
  return el;
}

const NS = 'http://www.w3.org/2000/svg';
/** An SVG element with attributes. @param {string} tag @param {Record<string, any>} [attrs] @returns {SVGElement} */
export function s(tag, attrs = {}) {
  const el = /** @type {SVGElement} */ (document.createElementNS(NS, tag));
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v != null) el.setAttribute(k, String(v));
  return el;
}

/** A short line at the foot of the screen for a moment, read by a screen reader, with one action (Undo). The last one
 * replaces any still showing. @param {string} text @param {{ label: string, run: () => void }} [act] @param {number} [ms] */
export function toast(text, act, ms = act ? 6000 : 4000) {
  document.querySelector('.ly-toast')?.remove();
  const t = h('div', { class: 'ly-toast', role: 'status', 'aria-live': 'polite' }, h('span', {}, text),
    act ? h('button', { type: 'button', class: 'ly-toast-act', onclick: () => { act.run(); t.remove(); } }, act.label) : null);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
  return t;
}

/** Whether a pointer event's target is a control the finger meant (a button, a field), not the photo under it. @param {Event} e */
export const onControl = (e) => !!(/** @type {Element} */ (e.target)).closest?.('button, input, select, [role=slider], [role=button]');
