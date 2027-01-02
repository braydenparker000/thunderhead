// @ts-check
// A plain range (Settings, an export recipe, the Library's photo size) under a finger: it goes by the finger's travel, as the
// editor's sliders do, so a finger that lands on it to scroll the page changes nothing. A tap sets it there. The range itself
// stays what a keyboard and a screen reader use; `input` and `change` come from it as always.
import { env } from './h.js';
import { followFor } from './slider.js';

/** @param {HTMLInputElement} r @returns {HTMLElement} the range in its touch area */
export function slide(r) {
  const el = document.createElement('span'); el.className = 'ed-slide'; el.append(r);
  const min = Number(r.min || 0), max = Number(r.max || 100), step = Number(r.step || 1), few = (max - min) / step <= 12;
  /** @type {null | { id: number, x: number, lx: number, lt: number, p: number, v: number, was: string, moved: boolean }} */
  let d = null;
  const put = (/** @type {number} */ p) => {
    const was = r.value; r.value = String(min + p * (max - min));   // (held to its steps by the range)
    if (r.value === was) return;
    if (few || Number(r.value) === min || Number(r.value) === max) env.tick('detent');
    r.dispatchEvent(new Event('input', { bubbles: true }));
  };
  el.addEventListener('pointerdown', (e) => {
    if (d || r.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    d = { id: e.pointerId, x: e.clientX, lx: e.clientX, lt: e.timeStamp, p: (Number(r.value) - min) / (max - min || 1), v: 0, was: r.value, moved: false };
  });
  el.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 4) return;
      d.moved = true; d.lx = e.clientX; d.lt = e.timeStamp; el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch { /* still moved */ }
      return;
    }
    const dx = e.clientX - d.lx, dt = Math.max(1, e.timeStamp - d.lt); d.lx = e.clientX; d.lt = e.timeStamp;
    d.v += (Math.abs(dx) / dt - d.v) * 0.4;
    d.p = Math.max(0, Math.min(1, d.p + (dx / (el.clientWidth || 1)) * followFor(d.v) * env.sensitivity()));
    put(d.p);
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; el.classList.remove('dragging');
    if (!g.moved) { if (e.type !== 'pointerup') return; const b = el.getBoundingClientRect(); put(Math.max(0, Math.min(1, (e.clientX - b.left) / (b.width || 1)))); }
    if (r.value !== g.was) r.dispatchEvent(new Event('change', { bubbles: true }));
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return el;
}
