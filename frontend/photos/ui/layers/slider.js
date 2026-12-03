// @ts-check
// This package's slider, used until WP7's ui/controls/slider.js lands (deps.js `sliderFn` prefers that one): the same
// call, `slider({ control, value, onInput, onCommit })`, and the gestures of EDITOR-ARCHITECTURE.md §4.3. A horizontal
// drag anywhere on the row moves the value relatively (never jumps to the finger); a vertical one scrolls the sheet;
// held still 350 ms first, the drag is fine (a tenth the speed, "Fine" on the label); a double tap on the label resets;
// a tap on the value types it; holding the label shows the photo without this control; the keyboard steps it.
import { h } from './dom.js';

/** @typedef {{ id: string, label: string, min: number, max: number, step: number, def: number, fine?: number, unit?: string, format?: (v: number) => string }} Control */
const HOLD = 350, SLOP = 6;

/** @param {{ control: Control, value: number, onInput?: (v: number) => void, onCommit?: (v: number) => void, start?: number,
 *   onHold?: (on: boolean) => void, sensitivity?: number }} o @returns {HTMLElement & { set: (v: number) => void }} */
export function slider(o) {
  const d = o.control, start = o.start ?? d.def, span = d.max - d.min, centred = d.min < 0 && d.max > 0;
  const fmt = d.format || ((/** @type {number} */ x) => String(Math.round(x)));
  let v = o.value;
  const dot = h('span', { class: 'ly-sl-dot', 'aria-hidden': 'true' });
  const label = h('span', { class: 'ly-sl-label' }, dot, h('span', { class: 'ly-sl-name' }, d.label));
  const val = h('button', { type: 'button', class: 'ly-sl-value', 'aria-label': `${d.label} value, tap to type` });
  const fill = h('span', { class: 'ly-sl-fill' }), thumb = h('span', { class: 'ly-sl-thumb' });
  const track = h('span', { class: `ly-sl-track${centred ? ' centred' : ''}`, 'aria-hidden': 'true' }, fill, thumb);
  const row = /** @type {HTMLElement & { set: (v: number) => void }} */ (/** @type {unknown} */ (h('div', { class: 'ly-slider', role: 'slider', tabindex: '0', 'aria-label': d.label,
    'aria-valuemin': d.min, 'aria-valuemax': d.max, dataset: { control: d.id } }, h('span', { class: 'ly-sl-head' }, label, val), track)));
  const snap = (/** @type {number} */ x, /** @type {number} */ step) => { const s = Math.max(1e-6, step); return Math.max(d.min, Math.min(d.max, Math.round((x - d.min) / s) * s + d.min)); };
  const clean = (/** @type {number} */ x) => +x.toFixed(4);
  const draw = () => {
    const t = (v - d.min) / span, z = centred ? (0 - d.min) / span : 0;
    fill.style.left = `${Math.min(t, z) * 100}%`; fill.style.width = `${Math.abs(t - z) * 100}%`; thumb.style.left = `${t * 100}%`;
    val.textContent = fmt(v); row.setAttribute('aria-valuenow', String(v)); row.setAttribute('aria-valuetext', fmt(v));
    row.classList.toggle('edited', Math.abs(v - start) > 1e-9);
  };
  row.set = (x) => { if (!row.classList.contains('dragging')) { v = x; draw(); } };
  const put = (/** @type {number} */ x, commit = false) => { const n = clean(x); if (n !== v) { v = n; draw(); o.onInput?.(v); } if (commit) o.onCommit?.(v); };

  // a finger: decided on its first few pixels — across: the value's; along: the sheet's scroll
  let g = /** @type {null | { id: number, x: number, y: number, v: number, fine: boolean, drag: boolean, timer: number, onLabel: boolean, onValue: boolean, held: boolean, w: number }} */ (null);
  let lastTap = 0;
  row.addEventListener('pointerdown', (e) => {
    if (g || e.button > 0) return;
    const t = /** @type {Element} */ (e.target), onLabel = !!t.closest('.ly-sl-label'), onValue = !!t.closest('.ly-sl-value');
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, v, fine: false, drag: false, timer: 0, onLabel, onValue, held: false, w: track.getBoundingClientRect().width || 300 };
    const me = g;
    me.timer = window.setTimeout(() => {
      if (g !== me || me.drag) return;
      if (me.onLabel && o.onHold) { me.held = true; o.onHold(true); return; }   // the photo without this control while held
      me.fine = true; row.classList.add('fine'); /** @type {any} */ (navigator).vibrate?.(8);
    }, HOLD);
  });
  row.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id || g.held) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.drag) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx) && !g.fine) { clearTimeout(g.timer); g = null; return; }   // a scroll
      if (Math.abs(dx) <= SLOP && !g.fine) return;
      g.drag = true; clearTimeout(g.timer); row.classList.add('dragging'); row.setPointerCapture?.(e.pointerId);
      g.x = e.clientX;
    }
    const k = (g.fine ? 0.1 : 1) / (o.sensitivity || 1);
    put(snap(g.v + ((e.clientX - g.x) / g.w) * span * k, g.fine ? d.fine ?? d.step / 10 : d.step));
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const was = g; g = null; clearTimeout(was.timer); row.classList.remove('dragging', 'fine');
    if (was.held) { o.onHold?.(false); return; }
    if (was.drag) { o.onCommit?.(v); return; }
    if (e.type !== 'pointerup') return;
    if (was.onValue) { edit(); return; }
    if (was.onLabel) { const now = performance.now(); if (now - lastTap < 320) { lastTap = 0; put(start, true); } else lastTap = now; }
  };
  row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
  row.addEventListener('keydown', (e) => {
    const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') put(snap(v + d.step * k, d.step * Math.min(1, k)), true);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') put(snap(v - d.step * k, d.step * Math.min(1, k)), true);
    else if (e.key === 'Delete' || e.key === 'Backspace') put(start, true);
    else if (e.key === 'Enter' && e.target === row) edit();
    else return;
    e.preventDefault();
  });
  /** The value typed: the phone's number keyboard; Enter applies, out of range is held to it. */
  function edit() {
    const f = h('input', { class: 'ly-sl-input', type: 'text', inputmode: 'decimal', 'aria-label': `${d.label}, type a value`, value: String(v) });
    val.replaceWith(f); f.focus(); f.select();
    let gone = false;
    const done = (/** @type {boolean} */ keep) => {
      if (gone) return; gone = true; f.replaceWith(val);
      const n = Number(String(f.value).replace('−', '-').replace(',', '.'));
      if (keep && Number.isFinite(n)) put(Math.max(d.min, Math.min(d.max, n)), true);
      row.focus();
    };
    f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
    f.addEventListener('blur', () => done(true));
  }
  draw();
  return row;
}
