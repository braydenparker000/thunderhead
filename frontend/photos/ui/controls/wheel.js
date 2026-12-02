// @ts-check
// A colour wheel (docs/design/EDITOR-ARCHITECTURE.md §4.2 Color › Color grading; from boards/GradeWheel.js): a disc of
// hues, saturation growing to the rim, and a puck for one zone's tint. The puck moves with the finger's TRAVEL (it never
// jumps to the touch), slower after holding still (fine, ÷4); two taps put it back in the middle; the keyboard moves it
// (← → hue, ↑ ↓ saturation). `onInput` at most once a display frame while it moves, `onCommit` once as it lets go.
import { h } from './h.js';

/** Hue (0..360, 0 = red at the right, counter-clockwise as Lightroom's) and saturation (0..100) of a place in a disc of
 * radius r, given from its middle with y up. @param {number} x @param {number} y @param {number} r */
export function tintAt(x, y, r) {
  return { h: Math.round((((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360), s: Math.round(Math.min(100, (Math.hypot(x, y) / r) * 100)) };
}
/** The place of a tint (from the middle, y up). @param {number} hue @param {number} sat @param {number} r */
export const placeOf = (hue, sat, r) => { const a = (hue * Math.PI) / 180, d = (sat / 100) * r; return { x: d * Math.cos(a), y: d * Math.sin(a) }; };

/** @param {{ label: string, hue: number, sat: number, size?: number, onInput: (h: number, s: number) => void, onCommit: (h: number, s: number) => void, onActivate?: () => void }} o */
export function wheel(o) {
  let hue = o.hue, sat = o.sat;
  const size = o.size || 168;
  const puck = h('span', { class: 't2-wh-puck' });
  const disc = h('div', { class: 't2-wh-disc', role: 'slider', tabindex: '0', 'aria-label': `${o.label} tint`, 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { class: 't2-wh-mid' }), puck);
  disc.style.width = disc.style.height = `${size}px`;
  const el = h('div', { class: 't2-wh' }, disc);
  const draw = () => {
    const p = placeOf(hue, sat, size / 2);
    puck.style.transform = `translate(${(size / 2 + p.x).toFixed(1)}px, ${(size / 2 - p.y).toFixed(1)}px)`;
    puck.style.background = sat ? `hsl(${hue} ${Math.min(100, 30 + sat)}% 55%)` : '';
    disc.setAttribute('aria-valuenow', String(sat));
    disc.setAttribute('aria-valuetext', sat ? `hue ${hue}°, saturation ${sat}` : 'none');
  };
  /** @type {null | { id: number, x: number, y: number, p: { x: number, y: number }, fine: boolean, moved: boolean, timer: number, raf: number }} */
  let d = null, last = -1e9;
  disc.addEventListener('pointerdown', (e) => {
    o.onActivate?.();
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, p: placeOf(hue, sat, size / 2), fine: false, moved: false, timer: 0, raf: 0 };
    d.timer = window.setTimeout(() => { if (d && !d.moved) { d.fine = true; disc.classList.add('fine'); } }, 350);
    try { disc.setPointerCapture(e.pointerId); } catch { /* still dragged */ }
  });
  disc.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true; clearTimeout(d.timer);
    const f = d.fine ? 0.25 : 1, t = tintAt(d.p.x + dx * f, d.p.y - dy * f, size / 2);
    hue = t.h; sat = t.s;
    if (!d.raf) d.raf = requestAnimationFrame(() => { if (d) d.raf = 0; draw(); o.onInput(hue, sat); });
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; clearTimeout(g.timer); cancelAnimationFrame(g.raf); disc.classList.remove('fine');
    if (!g.moved) { if (e.timeStamp - last < 320) { hue = 0; sat = 0; draw(); o.onCommit(0, 0); last = -1e9; return; } last = e.timeStamp; return; }
    draw(); o.onCommit(hue, sat);
  };
  disc.addEventListener('pointerup', end); disc.addEventListener('pointercancel', end);
  disc.addEventListener('keydown', (e) => {
    const k = e.key, big = e.shiftKey ? 10 : 1;
    if (k === 'ArrowLeft' || k === 'ArrowRight') hue = (hue + (k === 'ArrowRight' ? -big : big) + 360) % 360;
    else if (k === 'ArrowUp' || k === 'ArrowDown') sat = Math.max(0, Math.min(100, sat + (k === 'ArrowUp' ? big : -big)));
    else if (k === 'Delete' || k === 'Backspace') { hue = 0; sat = 0; }
    else return;
    e.preventDefault(); draw(); o.onCommit(hue, sat);
  });
  draw();
  return { el, set: (/** @type {number} */ hh, /** @type {number} */ ss) => { if (d) return; hue = hh; sat = ss; draw(); } };
}
