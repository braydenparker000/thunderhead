// @ts-check
// The slider (docs/design/EDITOR-ARCHITECTURE.md §4.3): the control the owner touches thousands of times, so every
// gesture on it is decided here, once. A row: an edited dot, the label, the value with − and + keys beside it, and a
// full-width track under them with a fill from the centre (± controls) or from the left (0-up), a tick where the
// control starts and one where the photo was shot (Temp, Tint), and track art where colour explains the control.
//
//   drag sideways anywhere on the row   the value moves with the finger's TRAVEL, never jumps to where it touched
//                                       (Settings: absolute puts it under the finger); a full track = the whole range
//                                       × the slider speed; sticky for a moment at the start for ± controls
//   hold 350 ms still, then drag        fine mode: a tenth of the speed, on the fine step, "Fine ×0.1" on the row
//   drag away vertically while dragging slower the further the finger is from the row (×0.5, ×0.25, ×0.1), shown
//   two taps on the label               back to where it starts (the photo's start, else the control's)
//   hold the label                      before/after of this one control while held (`onCompare`)
//   tap the value                       type it (the number keyboard), Enter applies, out-of-range clamps
//   − / + keys                          one step; held, they repeat
//   keyboard on the focused track       ← → step, Shift ×10, Alt fine, PageUp/PageDown ×10, Home/End, Delete resets
//
// While a finger is down the slider only sets the value (`onInput`, at most once a display frame) and redraws itself
// by transforms; the history op and the whole frame come once, as it lifts (`onCommit`, one per gesture, with its id).
// No layout is read in pointermove: the track's size is read at pointerdown.
import { h, env, onStep, parseTyped, gestureId, places } from './h.js';
import { icon } from './icons.js';

/** The part of a control the slider reads (doc/controls.js ControlDef). @typedef {{ id: string, label: string, min: number, max: number,
 *   step: number, def: any, fine?: number, unit?: string, format?: (v: number) => string }} Control */
/** @typedef {{ gesture: string, reset?: boolean, typed?: boolean }} How */
/** @typedef {{ control: Control, value: number, onInput?: (v: number, how: How) => void, onCommit?: (v: number, how: How) => void,
 *   start?: number, marks?: { v: number, kind: 'def' | 'shot' }[], art?: string, label?: string, scale?: 'linear' | 'log',
 *   onCompare?: (on: boolean) => void, onActivate?: () => void, readOnly?: boolean }} SliderOptions */
/** @typedef {{ el: HTMLElement, track: HTMLElement, set: (v: number) => void, value: () => number, setStart: (v: number) => void,
 *   setMarks: (m: { v: number, kind: 'def' | 'shot' }[]) => void, active: (on: boolean) => void, dragging: () => boolean, destroy: () => void }} Slider */

const HOLD = 350, SLOP = 7, DOUBLE = 320, STICK = 0.012;
/** The slow-down for a finger this far (px) from the row while it drags. @param {number} dy */
export const awayFactor = (dy) => (dy < 56 ? 1 : dy < 120 ? 0.5 : dy < 190 ? 0.25 : 0.1);

/** Value ↔ place on the track (0..1): kelvin on a log scale (5,500 K at the middle of 2,000..15,000: √(2000 × 15000) = 5,477 K), all else linear.
 * @param {Control} c @param {'linear' | 'log'} scale */
export function mapping(c, scale) {
  if (scale === 'log' && c.min > 0) {
    const a = Math.log(c.min), b = Math.log(c.max);
    return { pos: (/** @type {number} */ v) => (Math.log(Math.max(c.min, v)) - a) / (b - a), val: (/** @type {number} */ p) => Math.exp(a + p * (b - a)) };
  }
  const span = c.max - c.min || 1;
  return { pos: (/** @type {number} */ v) => (v - c.min) / span, val: (/** @type {number} */ p) => c.min + p * span };
}
const clamp01 = (/** @type {number} */ p) => Math.max(0, Math.min(1, p));

/** A slider for one control. @param {SliderOptions} o @returns {Slider} */
export function slider(o) {
  const c = o.control, label = o.label || c.label, scale = o.scale || (c.unit === 'K' ? 'log' : 'linear'), m = mapping(c, scale);
  const fmt = c.format || ((/** @type {number} */ v) => v.toFixed(places(c.step)));
  const bipolar = c.min < 0 && c.max > 0;
  let value = Number(o.value), start = o.start ?? c.def, shown = NaN, editing = false;

  const dot = h('span', { class: 't2-sl-dot', 'aria-hidden': 'true' });
  const name = h('button', { type: 'button', class: 't2-sl-label', tabindex: '-1', 'aria-label': `${label}: two taps to reset, hold to compare` }, label);
  const fine = h('span', { class: 't2-sl-fine', 'aria-live': 'polite', hidden: true });
  const minus = h('button', { type: 'button', class: 't2-sl-step', tabindex: '-1', 'aria-label': `${label} down a step`, dataset: { by: '-1' } }, icon('minus', 16));
  const plus = h('button', { type: 'button', class: 't2-sl-step', tabindex: '-1', 'aria-label': `${label} up a step`, dataset: { by: '1' } }, icon('plus', 16));
  const num = h('button', { type: 'button', class: 't2-sl-value', 'aria-label': `Type ${label}` });
  const rail = h('div', { class: 't2-sl-rail' }), fill = h('div', { class: 't2-sl-fill' }), ticks = h('div', { class: 't2-sl-ticks' });
  const thumb = h('div', { class: 't2-sl-thumb' }), thumbBox = h('div', { class: 't2-sl-thumbbox' }, thumb);
  const track = h('div', { class: 't2-sl-track', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': String(c.min), 'aria-valuemax': String(c.max) }, rail, fill, ticks, thumbBox);
  const el = h('div', { class: `t2-sl${bipolar ? ' bipolar' : ''}${o.art ? ' art' : ''}`, dataset: { control: c.id } },
    h('div', { class: 't2-sl-head' }, dot, name, fine, h('div', { class: 't2-sl-num' }, minus, num, plus)), track);
  if (o.art) rail.style.background = o.art;
  if (o.readOnly) el.classList.add('readonly');

  /** Places the thumb, the fill and the number for `v` (transforms and text only). @param {number} v */
  function draw(v) {
    const p = clamp01(m.pos(v));
    thumbBox.style.transform = `translateX(${(p * 100).toFixed(3)}%)`;
    const from = bipolar ? clamp01(m.pos(0)) : 0, a = Math.min(from, p), b = Math.max(from, p);
    fill.style.transform = `translateX(${(a * 100).toFixed(3)}%) scaleX(${(b - a).toFixed(5)})`;
    if (v !== shown) {
      shown = v;
      const t = fmt(v);
      if (!editing) num.textContent = t;
      track.setAttribute('aria-valuenow', String(v));
      track.setAttribute('aria-valuetext', `${t}${c.unit === 'EV' ? ' EV' : c.unit === 'px' ? ' pixels' : ''}`);
      el.classList.toggle('edited', !same(v, start));
    }
  }
  const same = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < (c.fine || c.step) / 2;
  function setMarks(/** @type {{ v: number, kind: 'def' | 'shot' }[]} */ marks) {
    ticks.replaceChildren(...marks.filter((k) => Number.isFinite(k.v) && k.v >= c.min && k.v <= c.max).map((k) => {
      const t = h('i', { class: `t2-sl-tick ${k.kind}` }); t.style.left = `${(clamp01(m.pos(k.v)) * 100).toFixed(3)}%`; return t;
    }));
  }
  setMarks(o.marks || [{ v: start, kind: 'def' }]);
  draw(value);

  /** The value for a place on the track, on the step (or the fine step), held to the range. @param {number} p @param {boolean} fineStep */
  const quantize = (p, fineStep) => Math.max(c.min, Math.min(c.max, onStep(m.val(clamp01(p)), fineStep ? (c.fine || c.step / 10) : c.step, scale === 'log' ? 0 : c.min)));
  /** Felt as the value crosses where it starts or reaches an end. @param {number} was @param {number} now */
  function felt(was, now) {
    if (was === now) return;
    if ((was - start) * (now - start) < 0 || (now === start && was !== start)) env.tick('detent');
    else if ((now === c.min || now === c.max) && was !== now) env.tick('end');
  }
  /** A discrete change (a key, a step, a typed value, a reset): one op. @param {number} v @param {Partial<How>} [how] */
  function commit(v, how = {}) {
    const to = Math.max(c.min, Math.min(c.max, v)), was = value;
    value = to; draw(to); felt(was, to);
    o.onCommit?.(to, { gesture: gestureId(), ...how });
  }

  // ---- the finger -----------------------------------------------------------------------------------------------
  /** @type {null | { id: number, x: number, y: number, cy: number, t: number, w: number, left: number, p: number, mode: 'wait' | 'drag' | 'fine' | 'compare' | 'repeat',
   *   on: Element, lx: number, factor: number, g: string, timer: number, moved: boolean, pending: number | null }} */
  let d = null;
  let raf = 0, lastTap = { on: /** @type {Element | null} */ (null), t: -1e9 }, rep = 0;
  const showFine = (/** @type {number} */ f) => { fine.hidden = f >= 1; fine.textContent = f < 1 ? `Fine ×${f}` : ''; el.classList.toggle('fine', f < 1); };
  function frame() {
    raf = 0;
    if (!d || d.pending == null) return;
    const v = d.pending; d.pending = null;
    if (v === value) return;
    felt(value, v); value = v; draw(v);
    o.onInput?.(v, { gesture: d.g });
  }
  function down(/** @type {PointerEvent} */ e) {
    if (o.readOnly || editing || (e.pointerType === 'mouse' && e.button !== 0) || d) return;
    const r = track.getBoundingClientRect(), row = el.getBoundingClientRect();   // (read once, here: never in a move)
    const on = /** @type {Element} */ (e.target).closest('.t2-sl-label, .t2-sl-value, .t2-sl-step') || track;
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, cy: row.top + row.height / 2, t: e.timeStamp, w: Math.max(40, r.width), left: r.left, p: m.pos(value), mode: 'wait', on, lx: e.clientX, factor: 1, g: gestureId(), timer: 0, moved: false, pending: null };
    try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be held still works the row */ }
    if (env.absolute() && on === track) { d.mode = 'drag'; d.p = clamp01((e.clientX - r.left) / d.w); d.pending = quantize(d.p, false); el.classList.add('dragging'); frame(); }
    d.timer = window.setTimeout(held, HOLD);
  }
  function held() {
    if (!d || d.mode !== 'wait') return;
    if (d.on === name && o.onCompare) { d.mode = 'compare'; el.classList.add('comparing'); o.onCompare(true); return; }
    if (d.on.classList.contains('t2-sl-step')) { d.mode = 'repeat'; const by = Number(/** @type {HTMLElement} */ (d.on).dataset.by); rep = window.setInterval(() => step(by), 70); step(by); return; }
    d.mode = 'fine'; d.factor = 0.1; showFine(0.1); el.classList.add('dragging'); env.tick('detent');
  }
  function move(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.mode === 'wait') {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      clearTimeout(d.timer);
      if (Math.abs(dy) > Math.abs(dx)) { release(); return; }   // a vertical start is the sheet's scroll (touch-action: pan-y)
      d.mode = 'drag'; el.classList.add('dragging'); d.lx = d.x;   // (the travel counts from where it touched: the slop is not lost)
    }
    if (d.mode !== 'drag' && d.mode !== 'fine') return;
    d.moved = true;
    const f = d.mode === 'fine' ? Math.min(0.1, awayFactor(Math.abs(e.clientY - d.cy))) : awayFactor(Math.abs(e.clientY - d.cy));
    if (f !== d.factor) { d.factor = f; showFine(f); }
    const step = ((e.clientX - d.lx) / d.w) * env.sensitivity() * f; d.lx = e.clientX;
    d.p = clamp01(d.p + step);
    let p = d.p;
    if (bipolar && f >= 1 && Math.abs(p - m.pos(start)) < STICK) p = m.pos(start);   // the centre holds a moment: the detent
    d.pending = quantize(p, f < 1);
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function up(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const g = d, cancelled = e.type === 'pointercancel';
    release();
    if (g.mode === 'compare') { o.onCompare?.(false); return; }
    if (g.mode === 'repeat') { o.onCommit?.(value, { gesture: g.g }); return; }
    if (g.mode === 'drag' || g.mode === 'fine') {
      if (raf) { cancelAnimationFrame(raf); frame(); }
      if (g.moved || g.mode === 'drag') o.onCommit?.(value, { gesture: g.g });
      return;
    }
    if (cancelled) return;
    // a tap
    if (g.on === name) {
      if (lastTap.on === name && e.timeStamp - lastTap.t < DOUBLE) { lastTap = { on: null, t: -1e9 }; commit(start, { reset: true }); return; }
      lastTap = { on: name, t: e.timeStamp };
      o.onActivate?.();
    } else if (g.on === num) type();
    else if (g.on.classList.contains('t2-sl-step')) step(Number(/** @type {HTMLElement} */ (g.on).dataset.by));
    else o.onActivate?.();
  }
  function release() {
    if (!d) return;
    const id = d.id;
    clearTimeout(d.timer); clearInterval(rep); rep = 0; d = null;
    try { el.releasePointerCapture(id); } catch { /* already let go */ }
    showFine(1); el.classList.remove('dragging', 'comparing');
  }
  /** One step down or up (a − / + key, or held). @param {number} by */
  function step(by) {
    const s = c.step, next = scale === 'log' ? quantize(m.pos(value) + by * 0.01, false) : onStep(value + by * s, s, c.min);
    if (next === value || next < c.min || next > c.max) { if (next !== value) env.tick('end'); return; }
    if (rep) { felt(value, next); value = next; draw(next); o.onInput?.(next, { gesture: d?.g || gestureId() }); }
    else commit(next);
  }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', (e) => { if (d && e.pointerId === d.id) up(/** @type {PointerEvent} */ (e)); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // (a click from a key's own activation, Enter or Space on it, steps or types as a tap does)
  for (const k of [minus, plus]) k.addEventListener('click', (e) => { if (e.detail === 0) step(Number(k.dataset.by)); });
  num.addEventListener('click', (e) => { if (e.detail === 0) type(); });

  // ---- typing a value -------------------------------------------------------------------------------------------
  function type() {
    if (editing || o.readOnly) return;
    editing = true;
    const input = h('input', { class: 't2-sl-input', type: 'text', inputmode: c.min < 0 ? 'text' : 'decimal', enterkeyhint: 'done', 'aria-label': `${label}, ${c.min} to ${c.max}`, autocomplete: 'off', value: fmt(value).replace(/[^\d.+\-−]/g, '') });
    num.replaceChildren(input); num.classList.add('typing');
    input.focus(); input.select();
    let done = false;
    const end = (/** @type {boolean} */ keep) => {
      if (done) return; done = true; editing = false; num.classList.remove('typing');
      const v = parseTyped(input.value);
      num.textContent = fmt(value);
      if (keep && Number.isFinite(v)) commit(onStep(v, c.fine || c.step, scale === 'log' ? 0 : c.min), { typed: true });
      track.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } });
    input.addEventListener('blur', () => end(true));
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  // ---- the keyboard ---------------------------------------------------------------------------------------------
  track.addEventListener('keydown', (e) => {
    const k = e.key, s = e.altKey ? (c.fine || c.step / 10) : c.step, big = e.shiftKey ? 10 : 1;
    let v = NaN;
    if (k === 'ArrowRight' || k === 'ArrowUp') v = value + s * big;
    else if (k === 'ArrowLeft' || k === 'ArrowDown') v = value - s * big;
    else if (k === 'PageUp') v = value + s * 10;
    else if (k === 'PageDown') v = value - s * 10;
    else if (k === 'Home') v = c.min;
    else if (k === 'End') v = c.max;
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); e.stopPropagation(); commit(start, { reset: true }); return; }
    else if (k === 'Enter') { e.preventDefault(); type(); return; }
    if (!Number.isFinite(v)) return;
    e.preventDefault(); e.stopPropagation();
    commit(onStep(v, s, c.min));
  });
  track.addEventListener('focus', () => o.onActivate?.());

  return {
    el, track,
    set: (v) => { if (d && d.mode !== 'wait') return; value = Number(v); draw(value); },   // (never under the finger: the finger's value wins)
    value: () => value,
    setStart: (v) => { if (v === start) return; start = v; shown = NaN; draw(value); },
    setMarks,
    active: (on) => el.classList.toggle('active', on),
    dragging: () => !!d && d.mode !== 'wait',
    destroy: () => { release(); cancelAnimationFrame(raf); el.remove(); },
  };
}
