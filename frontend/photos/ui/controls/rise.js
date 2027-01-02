// @ts-check
// A control standing up (the grading's Light, a mask's strength beside the photo): a hair with a mark on it, its value over it and its name under
// it, moved by the finger's travel with the slider's own touch (slider.js `glide`: slow is fine, a stop where it starts);
// two taps put it back, held still it shows the photo without it.
import { h, env, gestureId, onStep } from './h.js';
import { glide, mapping } from './slider.js';
import { spring } from './spring.js';

/** @typedef {{ id: string, label: string, control: import('./slider.js').Control, value: number, start: number, color?: string }} Rise */
/** @param {Rise & { onInput: (v: number, g: string) => void, onCommit: (v: number, g: string) => void, onCompare?: (on: boolean) => void }} o */
export function rise(o) {
  const c = o.control, m = mapping(c, 'linear'), fmt = c.format || String, both = c.min < 0 && c.max > 0;
  const num = h('b', { class: 't2-rs-v' }), fill = h('i', { class: 't2-rs-fill' }), mark = h('i', { class: 't2-rs-mark' }), line = h('span', { class: 't2-rs-line' }, fill, h('span', { class: 't2-rs-ride' }, mark));
  const el = h('div', { class: `t2-rs${o.color ? ' art' : ''}`, role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': o.label, 'aria-valuemin': String(c.min), 'aria-valuemax': String(c.max), dataset: { id: o.id } }, num, line, h('span', { class: 't2-rs-l' }, o.label));
  if (o.color) el.style.setProperty('--c', o.color);
  const ride = /** @type {HTMLElement} */ (line.lastChild);
  let value = o.value, start = o.start;
  const at = spring(0, (p) => { const z = both ? m.pos(0) : 0; ride.style.transform = `translateY(${((1 - p) * 100).toFixed(2)}%)`; fill.style.transform = `translateY(${((1 - Math.max(p, z)) * 100).toFixed(2)}%) scaleY(${Math.abs(p - z).toFixed(4)})`; }, { k: 260, end: 0.0006 });
  const draw = (/** @type {boolean} */ glided) => {
    const p = Math.max(0, Math.min(1, m.pos(value)));
    if (glided && el.isConnected) at.to(p); else at.set(p);
    num.textContent = fmt(value); el.classList.toggle('edited', Math.abs(value - start) > 1e-6);
    el.setAttribute('aria-valuenow', String(value)); el.setAttribute('aria-valuetext', fmt(value));
  };
  const put = (/** @type {number} */ v, /** @type {string} */ g, /** @type {boolean} */ done, glided = false) => {
    const was = value; value = Math.max(c.min, Math.min(c.max, v)); draw(glided);
    if (was !== value && ((was - start) * (value - start) < 0 || value === start)) env.tick('detent'); else if (was !== value && (value === c.min || value === c.max)) env.tick('end');
    (done ? o.onCommit : o.onInput)(value, g);
  };
  /** @type {null | { id: number, y: number, ly: number, lt: number, t0: number, g: string, gl: import('./slider.js').Glide, h: number, mode: '' | 'drag' | 'compare', t: number, raf: number, v: number }} */
  let d = null, last = -1e9;
  el.addEventListener('pointerdown', (e) => {
    if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
    d = { id: e.pointerId, y: e.clientY, ly: e.clientY, lt: e.timeStamp, t0: e.timeStamp, g: gestureId(), gl: { p: m.pos(value), speed: 0, hold: 0, dir: 0 }, h: Math.max(150, line.getBoundingClientRect().height), mode: '', raf: 0, v: value,
      t: window.setTimeout(() => { if (d && !d.mode && o.onCompare && value !== start) { d.mode = 'compare'; el.classList.add('comparing'); o.onCompare(true); } }, 380) };
    at.set(m.pos(value));
    try { el.setPointerCapture(e.pointerId); } catch { /* still moved */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (d.mode === 'compare') { if (Math.abs(e.clientY - d.y) < 7) return; o.onCompare?.(false); el.classList.remove('comparing'); d.mode = ''; }   // (a finger that rested before it moved still moves it)
    if (!d.mode) { if (Math.abs(e.clientY - d.y) < 3) return; clearTimeout(d.t); d.mode = 'drag'; el.classList.add('dragging'); d.ly = e.clientY; d.lt = e.timeStamp; return; }
    const px = d.ly - e.clientY, dt = e.timeStamp - d.lt; d.ly = e.clientY; d.lt = e.timeStamp;
    const stop = start > c.min && start < c.max ? m.pos(start) : null;
    glide(d.gl, px, dt, { w: d.h, sens: env.sensitivity(), stop, follow: true });
    d.v = stop != null && d.gl.p === stop ? start : onStep(m.val(d.gl.p), c.step, c.min);
    if (!d.raf) d.raf = requestAnimationFrame(() => { if (!d) return; d.raf = 0; if (d.v !== value) put(d.v, d.g, false); });
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; clearTimeout(g.t); cancelAnimationFrame(g.raf); el.classList.remove('dragging', 'comparing');
    if (g.mode === 'compare') { o.onCompare?.(false); if (e.type !== 'pointerup' || e.timeStamp - g.t0 >= 380) return; }   // (a tap that a busy moment made look like a hold is still a tap)
    if (g.mode === 'drag') { put(g.v, g.g, true); return; }
    if (e.type !== 'pointerup') return;
    if (e.timeStamp - last < 340 && value !== start) { last = -1e9; put(start, gestureId(), true, true); } else last = e.timeStamp;
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('keydown', (e) => {
    const k = e.key, s = c.step * (e.shiftKey ? 10 : 1);
    const v = k === 'ArrowUp' || k === 'ArrowRight' ? value + s : k === 'ArrowDown' || k === 'ArrowLeft' ? value - s : k === 'Home' ? c.min : k === 'End' ? c.max : k === 'Delete' || k === 'Backspace' ? start : NaN;
    if (!Number.isFinite(v)) return;
    e.preventDefault(); e.stopPropagation(); put(onStep(v, c.step, c.min), gestureId(), true);
  });
  draw(false);
  return { el, id: o.id, /** From outside (Undo, a filter glass, a drag on the photo): it glides there. */ set(/** @type {number} */ v, /** @type {number | undefined} */ st = undefined) { if (st !== undefined) start = st; if (d?.mode === 'drag' || v === value) return; value = v; draw(true); } };
}
