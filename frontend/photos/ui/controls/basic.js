// @ts-check
// The small controls beside the slider (docs/design/EDITOR-ARCHITECTURE.md §4.12): a toggle (a switch row) and a segmented
// choice (a few options side by side, one on). Each is 44 px or more to touch, has its role and name for a screen reader,
// works from a keyboard, and draws only what it is given: the caller binds it.
import { h } from './h.js';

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
