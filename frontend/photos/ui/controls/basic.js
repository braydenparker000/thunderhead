// @ts-check
// The small controls beside the slider (docs/design/EDITOR-ARCHITECTURE.md §4.12): a toggle (a switch row), a segmented
// choice (a few options side by side, one on), a select (a row that opens a menu of options: the white balance modes)
// and a stepper with a typed number (a value with − and + keys, for a curve point). Each is 44 px or more to touch, has its
// role and name for a screen reader, works from a keyboard, and draws only what it is given: the caller binds it.
import { h, onStep, parseTyped, places } from './h.js';
import { icon } from './icons.js';

/** A switch row. @param {{ label: string, on: boolean, onChange: (on: boolean) => void, hint?: string }} o */
export function toggle(o) {
  let on = o.on;
  const sw = h('span', { class: 't2-switch', 'aria-hidden': 'true' }, h('span', { class: 't2-switch-knob' }));
  const el = h('button', { type: 'button', class: 't2-toggle', role: 'switch', 'aria-checked': String(on) }, h('span', { class: 't2-toggle-l' }, o.label, o.hint ? h('small', {}, o.hint) : null), sw);
  el.addEventListener('click', () => { on = !on; el.setAttribute('aria-checked', String(on)); o.onChange(on); });
  return { el, set: (/** @type {boolean} */ v) => { on = v; el.setAttribute('aria-checked', String(v)); } };
}

/** One of a few, side by side. @template T @param {{ label: string, options: [T, string][], value: T, onChange: (v: T) => void, small?: boolean }} o */
export function segmented(o) {
  let value = o.value;
  const el = h('div', { class: `t2-seg${o.small ? ' small' : ''}`, role: 'radiogroup', 'aria-label': o.label });
  const keys = o.options.map(([v, text]) => {
    const b = h('button', { type: 'button', role: 'radio', class: 't2-seg-b', 'aria-checked': String(v === value), tabindex: v === value ? '0' : '-1' }, text);
    b.addEventListener('click', () => { if (v !== value) { set(v); o.onChange(v); } });
    return /** @type {[T, HTMLButtonElement]} */ ([v, b]);
  });
  el.append(...keys.map(([, b]) => b));
  el.addEventListener('keydown', (e) => {
    const i = keys.findIndex(([v]) => v === value), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -9;
    if (j < -1 || !keys[j]) return;
    e.preventDefault(); set(keys[j][0]); keys[j][1].focus(); o.onChange(keys[j][0]);
  });
  const set = (/** @type {T} */ v) => { value = v; for (const [k, b] of keys) { b.setAttribute('aria-checked', String(k === v)); b.tabIndex = k === v ? 0 : -1; } };
  return { el, set };
}

/** A row that opens a menu of options (a list under it, in the sheet: no layer over the photo). Each option can carry a
 * line on its right (a preset's kelvin). @param {{ label: string, options: [string, string][], value: string, onChange: (v: string) => void, side?: (v: string) => string, bare?: boolean }} o `bare`: the header over it has said the label */
export function select(o) {
  let value = o.value, open = false;
  const now = h('span', { class: 't2-sel-v' });
  const row = h('button', { type: 'button', class: 't2-sel', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': o.bare ? o.label : null }, o.bare ? null : h('span', { class: 't2-sel-l' }, o.label), now, icon('caret-down', 16));
  if (o.bare) row.classList.add('bare');
  const list = h('div', { class: 't2-sel-list', role: 'listbox', 'aria-label': o.label, hidden: true });
  const el = h('div', { class: 't2-sel-wrap' }, row, list);
  const draw = () => {
    now.textContent = o.options.find(([v]) => v === value)?.[1] || value;
    if (o.bare) row.setAttribute('aria-label', `${o.label}: ${now.textContent}`);
    list.replaceChildren(...o.options.map(([v, text]) => {
      const b = h('button', { type: 'button', role: 'option', class: 't2-sel-o', 'aria-selected': String(v === value) }, h('span', {}, text), h('span', { class: 't2-sel-side' }, o.side?.(v) || ''));
      b.addEventListener('click', () => { value = v; show(false); draw(); o.onChange(v); row.focus(); });
      return b;
    }));
  };
  const show = (/** @type {boolean} */ on) => { open = on; list.hidden = !on; row.setAttribute('aria-expanded', String(on)); if (on) draw(); };
  row.addEventListener('click', () => show(!open));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); show(false); row.focus(); } });
  draw();
  return { el, set: (/** @type {string} */ v) => { value = v; draw(); }, close: () => show(false) };
}

/** A number with − and + keys and typing (a curve point's input and output). @param {{ label: string, value: number, min: number, max: number,
 *   step: number, onChange: (v: number) => void }} o */
export function stepper(o) {
  let value = o.value;
  const field = h('input', { class: 't2-step-in', type: 'text', inputmode: 'decimal', enterkeyhint: 'done', 'aria-label': o.label, autocomplete: 'off' });
  const minus = h('button', { type: 'button', class: 't2-step-k', 'aria-label': `${o.label} down` }, icon('minus', 16));
  const plus = h('button', { type: 'button', class: 't2-step-k', 'aria-label': `${o.label} up` }, icon('plus', 16));
  const el = h('div', { class: 't2-stepper' }, h('span', { class: 't2-step-l' }, o.label), minus, field, plus);
  const show = () => { field.value = value.toFixed(places(o.step)); };
  const put = (/** @type {number} */ v) => { const c = Math.max(o.min, Math.min(o.max, onStep(v, o.step, o.min))); if (c !== value) { value = c; o.onChange(c); } show(); };
  minus.addEventListener('click', () => put(value - o.step));
  plus.addEventListener('click', () => put(value + o.step));
  field.addEventListener('change', () => { const v = parseTyped(field.value); if (Number.isFinite(v)) put(v); else show(); });
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') field.blur(); else if (e.key === 'ArrowUp') { e.preventDefault(); put(value + o.step); } else if (e.key === 'ArrowDown') { e.preventDefault(); put(value - o.step); } });
  show();
  return { el, set: (/** @type {number} */ v) => { value = v; if (document.activeElement !== field) show(); } };
}
