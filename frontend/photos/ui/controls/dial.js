// @ts-check
// The dial as an input mode (docs/design/EDITOR-ARCHITECTURE.md §4.3 "The dial", §4.11: boards/DialPlate.js kept,
// moved; Settings › Interface › Adjust with: The dial). A knurled wheel under a window with the active control's name
// and value: dragged, it turns one for one with the finger (relative, as the slider); let go while moving, it runs on,
// slowing, until it stops or is touched (frames stay drafts meanwhile); two taps put the value back where it starts;
// passing the start or reaching an end ticks. It drives whatever control is active (the label last tapped).
import { h, env, onStep } from './h.js';
import { mapping } from './slider.js';

/** @typedef {import('./slider.js').Control} Control */
/** @param {{ onInput: (v: number, g: string) => void, onCommit: (v: number, g: string) => void }} o */
export function dial(o) {
  const name = h('span', { class: 't2-dial-name' }), val = h('span', { class: 't2-dial-val' });
  const knurl = h('div', { class: 't2-dial-knurl' });
  const wheel = h('div', { class: 't2-dial-wheel', role: 'slider', tabindex: '0', 'aria-label': 'Dial' }, knurl);
  const el = h('div', { class: 't2-dial' }, h('div', { class: 't2-dial-window' }, name, val), wheel);
  /** @type {Control | null} */ let c = null;
  let value = 0, start = 0, p = 0, angle = 0, spin = 0, lastTap = -1e9, g = '';
  let m = mapping({ id: '', label: '', min: 0, max: 1, step: 1, def: 0 }, 'linear');
  const draw = () => {
    knurl.style.transform = `translateX(${(((angle % 24) + 24) % 24) - 24}px)`;
    val.textContent = c ? (c.format ? c.format(value) : String(value)) : '';
    wheel.setAttribute('aria-valuetext', val.textContent || '');
  };
  /** @param {number} np */
  const to = (np) => {
    if (!c) return;
    const cc = c;
    p = Math.max(0, Math.min(1, np));
    const v = Math.max(cc.min, Math.min(cc.max, onStep(m.val(p), cc.step, cc.min)));
    if (v !== value) { if ((value - start) * (v - start) < 0 || (v === start && value !== start)) env.tick('detent'); else if (v === cc.min || v === cc.max) env.tick('end'); value = v; o.onInput(v, g); }
    draw();
  };
  const PX = 520;   // px of drag for the whole range: a little finer than the slider (it is the precise way)
  /** @type {null | { x: number, lx: number, lt: number, v: number, id: number }} */
  let d = null;
  const stop = () => { cancelAnimationFrame(spin); spin = 0; };
  wheel.addEventListener('pointerdown', (e) => {
    stop(); env.draft(true); g = `d${Date.now()}`;
    d = { x: e.clientX, lx: e.clientX, lt: e.timeStamp, v: 0, id: e.pointerId };
    try { wheel.setPointerCapture(e.pointerId); } catch { /* still turns */ }
  });
  wheel.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.lx, dt = e.timeStamp - d.lt;
    if (dt > 0) d.v = d.v * 0.5 + (dx / dt) * 0.5;
    d.lx = e.clientX; d.lt = e.timeStamp; angle += dx; to(p + dx / PX);
  });
  const up = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const moved = Math.abs(e.clientX - d.x) > 4, v0 = d.v; d = null;
    if (!moved) { env.draft(false); if (e.timeStamp - lastTap < 320 && c) { value = start; p = m.pos(start); draw(); o.onCommit(start, g); lastTap = -1e9; } else lastTap = e.timeStamp; return; }
    if (Math.abs(v0) < 0.08 || env.reduced()) { env.draft(false); o.onCommit(value, g); return; }
    let vel = v0, last = performance.now();
    const run = (/** @type {number} */ now) => {
      const dt = Math.min(40, now - last); last = now;
      angle += vel * dt; to(p + (vel * dt) / PX); vel *= Math.exp(-dt / 320);
      if (Math.abs(vel) < 0.02 || p <= 0 || p >= 1) { spin = 0; env.draft(false); o.onCommit(value, g); return; }
      spin = requestAnimationFrame(run);
    };
    spin = requestAnimationFrame(run);
  };
  wheel.addEventListener('pointerup', up);
  wheel.addEventListener('pointercancel', up);
  wheel.addEventListener('lostpointercapture', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const moved = Math.abs(e.clientX - d.x) > 4;
    d = null; stop(); env.draft(false);
    if (moved) o.onCommit(value, g);
  });
  wheel.addEventListener('keydown', (e) => {
    if (!c) return;
    const s = e.shiftKey ? c.step * 10 : c.step;
    const v = e.key === 'ArrowRight' ? value + s : e.key === 'ArrowLeft' ? value - s : NaN;
    if (!Number.isFinite(v)) return;
    e.preventDefault(); g = `k${Date.now()}`; to(m.pos(v)); o.onCommit(value, g);
  });
  draw();
  return {
    el,
    /** The control it drives now. @param {Control | null} control @param {number} v @param {number} st */
    drive(control, v, st) {
      if (d || spin) { if (control === c) return; stop(); d = null; env.draft(false); }
      c = control; value = v; start = st;
      if (c) { m = mapping(c, c.unit === 'K' ? 'log' : 'linear'); p = m.pos(v); name.textContent = c.label; } else name.textContent = 'Tap a control';
      draw();
    },
    /** Stops any active drag or coasting animation and releases drafting state on unmount. */
    destroy() {
      if (d || spin) { d = null; stop(); env.draft(false); }
      c = null;
    },
  };
}
