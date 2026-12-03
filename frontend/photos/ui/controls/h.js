// @ts-check
// What every control of the editor's tools shares (docs/design/EDITOR-ARCHITECTURE.md §4.3, §4.12): elements built by
// function (no inline handlers, no template strings of markup: the page's CSP), and `env`, the few things a control
// needs from outside its package (a haptic tick, the slider settings, less motion). The controls import nothing of
// another package: ui/editor/deps.js fills `env` once with the real ones, and a test or a mock page can fill it with its
// own, so every control works and is tested on its own.

/** An element: `h('button', { class: 'x', onclick: fn, 'aria-label': 'Close' }, 'text', child)`. An attribute that is
 * false, null or undefined is left off; `on<event>` attaches a listener; `dataset`, `hidden`, `value` as properties.
 * @template {keyof HTMLElementTagNameMap} K @param {K} tag @param {Record<string, any>} [attrs]
 * @param {...(Node | string | null | undefined | false)} kids @returns {HTMLElementTagNameMap[K]} */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'hidden' || k === 'value' || k === 'checked' || k === 'disabled') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c);
  return el;
}

/** What the controls ask of the world. deps.js replaces these with the editor's own (app/haptic.js, the settings).
 * `sensitivity`: a drag across the whole track moves the whole range times this (Settings › Interface › Slider speed);
 * `absolute`: a touch on the track sets the value there (off: the value moves with the finger's travel only). */
export const env = {
  /** @type {(kind: 'detent' | 'end' | 'done') => void} */
  tick: () => {},
  sensitivity: () => 1,
  absolute: () => false,
  /** The dial runs on after the finger: frames stay drafts meanwhile (session.js setDraft). @type {(on: boolean) => void} */
  draft: () => {},
  reduced: () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
};

/** Decimal places a step needs (0.01 → 2, 0.1 → 1, 50 → 0). @param {number} step */
export const places = (step) => (step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)));
/** `v` on the grid of `step` from `min`, without float dust. @param {number} v @param {number} step @param {number} [min] */
export function onStep(v, step, min = 0) {
  if (!(step > 0)) return v;
  return +(min + Math.round((v - min) / step) * step).toFixed(places(step));
}
/** A typed value as a number: units, a leading plus, the typographic minus and a comma as the decimal point are all
 * read; NaN when it is not a number. @param {string} s */
export function parseTyped(s) {
  const t = String(s).trim().replace(/[−–]/g, '-').replace(/,(?=\d{1,2}$)/, '.').replace(/[,\s]/g, '').replace(/(ev|k|%|px|°)$/i, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}
/** A one-shot id for a gesture (history coalesces a drag's ops by it). */
let n = 0;
export const gestureId = () => `g${Date.now().toString(36)}${(++n).toString(36)}`;
