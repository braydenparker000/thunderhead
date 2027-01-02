// @ts-check
// A bank of faders (docs/design/EDITOR-ARCHITECTURE.md §4.3): a few controls of one kind side by side, each a slot standing up
// with a cap in its own colour (the colour mixer's eight bands, the black & white mix). A cap is moved by the finger's travel
// with the slider's own touch (slider.js `glide`: slow is fine, a stop where it starts); two taps on a slot put it back; held
// still it shows the photo without it. The value stands over the slot in hand, and over each that has been moved.
import { h, env, gestureId, onStep } from './h.js';
import { glide, mapping } from './slider.js';

/** @typedef {{ id: string, label: string, color: string, control: import('./slider.js').Control, value: number, start: number }} Fader */
/** @param {{ label: string, list: Fader[], onInput: (id: string, v: number, g: string) => void, onCommit: (id: string, v: number, g: string) => void,
 *   onCompare?: (id: string, on: boolean) => void, onActivate?: (id: string) => void }} o */
export function faders(o) {
  const el = h('div', { class: 't2-fd', role: 'group', 'aria-label': o.label });
  const DOUBLE = 320, HOLD = 350;
  const parts = o.list.map((f) => {
    const c = f.control, m = mapping(c, 'linear'), zero = c.min < 0 && c.max > 0 ? m.pos(0) : 0, fmt = c.format || ((/** @type {number} */ v) => String(v));
    const num = h('span', { class: 't2-fd-v' }), fill = h('i', { class: 't2-fd-fill' }), cap = h('i', { class: 't2-fd-cap' }), ride = h('span', { class: 't2-fd-ride' }, cap);
    const slot = h('div', { class: 't2-fd-s', role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': f.label, 'aria-valuemin': String(c.min), 'aria-valuemax': String(c.max), dataset: { id: f.id } },
      num, h('span', { class: 't2-fd-slot' }, h('i', { class: 't2-fd-zero' }), fill, ride), h('span', { class: 't2-fd-l' }, f.label));
    slot.style.setProperty('--c', f.color);
    let value = f.value, start = f.start;
    const draw = () => {
      const p = Math.max(0, Math.min(1, m.pos(value)));
      ride.style.transform = `translateY(${((1 - p) * 100).toFixed(2)}%)`;
      fill.style.transform = `translateY(${((1 - Math.max(p, zero)) * 100).toFixed(2)}%) scaleY(${Math.abs(p - zero).toFixed(4)})`;
      num.textContent = fmt(value);
      slot.classList.toggle('edited', Math.abs(value - start) > 1e-6);
      slot.setAttribute('aria-valuenow', String(value)); slot.setAttribute('aria-valuetext', fmt(value));
    };
    const put = (/** @type {number} */ v, /** @type {string} */ g, /** @type {boolean} */ done) => {
      const was = value; value = Math.max(c.min, Math.min(c.max, v)); draw();
      if (was !== value && ((was - start) * (value - start) < 0 || (value === start))) env.tick('detent'); else if (was !== value && (value === c.min || value === c.max)) env.tick('end');
      (done ? o.onCommit : o.onInput)(f.id, value, g);
    };
    /** @type {null | { id: number, y: number, x: number, ly: number, lt: number, g: string, gl: import('./slider.js').Glide, h: number, mode: '' | 'drag' | 'compare', t: number, raf: number, v: number }} */
    let d = null; let last = -1e9;
    const hand = () => { for (const q of parts) q.slot.classList.toggle('on', q.slot === slot); o.onActivate?.(f.id); };
    slot.addEventListener('pointerdown', (e) => {
      if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
      hand();
      d = { id: e.pointerId, y: e.clientY, x: e.clientX, ly: e.clientY, lt: e.timeStamp, g: gestureId(), gl: { p: m.pos(value), speed: 0, hold: 0, dir: 0 }, h: Math.max(60, ride.getBoundingClientRect().height), mode: '', raf: 0, v: value,
        t: window.setTimeout(() => { if (d && !d.mode && o.onCompare && value !== start) { d.mode = 'compare'; slot.classList.add('comparing'); o.onCompare(f.id, true); } }, HOLD) };
      try { slot.setPointerCapture(e.pointerId); } catch { /* still moved */ }
    });
    slot.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id || d.mode === 'compare') return;
      if (!d.mode) { if (Math.abs(e.clientY - d.y) < 3) return; clearTimeout(d.t); d.mode = 'drag'; slot.classList.add('dragging'); d.ly = e.clientY; d.lt = e.timeStamp; return; }
      const px = d.ly - e.clientY, dt = e.timeStamp - d.lt; d.ly = e.clientY; d.lt = e.timeStamp;
      const stop = start > c.min && start < c.max ? m.pos(start) : null;
      glide(d.gl, px, dt, { w: d.h, sens: env.sensitivity(), stop });
      d.v = stop != null && d.gl.p === stop ? start : onStep(m.val(d.gl.p), c.step, c.min);
      if (!d.raf) d.raf = requestAnimationFrame(() => { if (!d) return; d.raf = 0; if (d.v !== value) put(d.v, d.g, false); });
    });
    const end = (/** @type {PointerEvent} */ e) => {
      if (!d || e.pointerId !== d.id) return;
      const g = d; d = null; clearTimeout(g.t); cancelAnimationFrame(g.raf); slot.classList.remove('dragging', 'comparing');
      if (g.mode === 'compare') { o.onCompare?.(f.id, false); return; }
      if (g.mode === 'drag') { put(g.v, g.g, true); return; }
      if (e.type === 'pointerup') { if (e.timeStamp - last < DOUBLE && value !== start) { last = -1e9; put(start, gestureId(), true); } else last = e.timeStamp; }
    };
    for (const ev of ['pointerup', 'pointercancel']) slot.addEventListener(ev, (e) => end(/** @type {PointerEvent} */ (e)));
    slot.addEventListener('contextmenu', (e) => e.preventDefault());
    slot.addEventListener('focus', hand);
    slot.addEventListener('keydown', (e) => {
      const k = e.key, s = c.step * (e.shiftKey ? 10 : 1);
      const v = k === 'ArrowUp' || k === 'ArrowRight' ? value + s : k === 'ArrowDown' || k === 'ArrowLeft' ? value - s : k === 'Home' ? c.min : k === 'End' ? c.max : k === 'Delete' || k === 'Backspace' ? start : NaN;
      if (!Number.isFinite(v)) return;
      e.preventDefault(); e.stopPropagation(); put(v, gestureId(), true);
    });
    el.append(slot); draw();
    return { id: f.id, slot, set: (/** @type {number} */ v) => { if (d?.mode === 'drag' || v === value) return; value = v; draw(); } };
  });
  return {
    el,
    /** The values from outside (Undo, a drag on the photo). @param {(id: string) => number} get */
    sync(get) { for (const p of parts) p.set(get(p.id)); },
    /** Lights the faders a colour belongs to. @param {string[]} ids */
    light(ids) { for (const p of parts) p.slot.classList.toggle('on', ids.includes(p.id)); },
  };
}
