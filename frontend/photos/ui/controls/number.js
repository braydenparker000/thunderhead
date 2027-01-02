// @ts-check
// A number that stands as plain lettering and is typed into when it is tapped (a curve point's in and out, the levels' three
// values, the grading wheel's hue and strength). Enter or leaving it keeps what was typed, Escape does not; ↑ ↓ step it.
import { h, onStep, parseTyped } from './h.js';

/** @param {{ label: string, value: number, min: number, max: number, step: number, format?: (v: number) => string, onChange: (v: number) => void, cls?: string }} o */
export function number(o) {
  let value = o.value, undo = false;
  const fmt = o.format || String;
  const el = h('input', { class: `t2-num${o.cls ? ` ${o.cls}` : ''}`, type: 'text', inputmode: o.min < 0 ? 'text' : 'decimal', enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false', 'aria-label': `${o.label}, ${o.min} to ${o.max}` });
  const show = () => { el.value = fmt(value); el.style.width = `${Math.max(1, el.value.length)}ch`; };
  const put = (/** @type {number} */ v) => { const c = Math.max(o.min, Math.min(o.max, onStep(v, o.step, o.min))); const moved = c !== value; value = c; show(); if (moved) o.onChange(c); };
  el.addEventListener('focus', () => { undo = false; el.value = fmt(value).replace(/[^\d.+\-−]/g, ''); requestAnimationFrame(() => el.select()); });
  el.addEventListener('blur', () => { const v = parseTyped(el.value); if (!undo && Number.isFinite(v)) put(v); else show(); });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();   // (the editor's own letters are not for a field)
    if (e.key === 'Enter') el.blur();
    else if (e.key === 'Escape') { undo = true; el.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = parseTyped(el.value); put((Number.isFinite(v) ? v : value) + (e.key === 'ArrowUp' ? 1 : -1) * o.step * (e.shiftKey ? 10 : 1)); }
  });
  show();
  return { el, set: (/** @type {number} */ v) => { if (v === value && el.value) return; value = v; if (document.activeElement !== el) show(); } };
}
