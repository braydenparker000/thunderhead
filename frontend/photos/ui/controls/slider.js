// @ts-check
// The slider (docs/design/EDITOR-ARCHITECTURE.md §4.3): the control the owner touches thousands of times, so every
// gesture on it is decided here, once. A row: an edited dot, the label, the value with − and + keys beside it, and a
// full-width scale under them, as the distance scale of a lens: fine engraved lines that rise about the needle (and
// higher under the finger), red from the centre (± controls) or from the left (0-up) as far as it has been moved, a
// point where the control starts and one where the photo was shot (Temp, Tint), and the lines in colour where colour
// explains the control. `big`: the one scale of the peek row, its value large over its middle.
//
//   drag sideways anywhere on the row   the value moves with the finger's TRAVEL, never jumps to where it touched
//                                       (Settings: absolute puts it under the finger); taken as a drag after 3 px
//                                       across (7 px on the label, the value and the keys, so a tap stays a tap), and
//                                       counted from there, so nothing is added at once; a full track = the whole range
//                                       × the slider speed × the gain: a slow finger moves it at 0.3, a quick one at 1
//                                       (`glide`); for ± controls a drag that crosses the start stops on it exactly
//                                       and the next 10 px are swallowed, then it goes on: no dead zone
//   drag away vertically while dragging slower the further the finger is from the row (×0.5, ×0.25, ×0.1), shown
//   two taps on the label               back to where it starts (the photo's start, else the control's)
//   hold the label                      before/after of this one control while held (`onCompare`)
//   tap the value                       type it (the number keyboard), Enter applies, out-of-range clamps
//   − / + keys                          one step; held, they repeat
//   keyboard on the focused track       ← → step, Shift ×10, Alt fine, PageUp/PageDown ×10, Home/End, Delete resets
//
// While a finger is down the slider only sets the value (`onInput`, at most once a display frame) and redraws itself
// (two transforms and the lines' clip path); the history op and the whole frame come once, as it lifts (`onCommit`, one per gesture, with its id).
// No layout is read in pointermove: the track's size is read at pointerdown.
import { h, env, onStep, parseTyped, gestureId, places } from './h.js';
import { icon } from './icons.js';

/** The part of a control the slider reads (doc/controls.js ControlDef). @typedef {{ id: string, label: string, min: number, max: number,
 *   step: number, def: any, fine?: number, unit?: string, format?: (v: number) => string }} Control */
/** @typedef {{ gesture: string, reset?: boolean, typed?: boolean }} How */
/** @typedef {{ control: Control, value: number, onInput?: (v: number, how: How) => void, onCommit?: (v: number, how: How) => void,
 *   start?: number, marks?: { v: number, kind: 'def' | 'shot' }[], art?: string, label?: string, scale?: 'linear' | 'log',
 *   onCompare?: (on: boolean) => void, onActivate?: () => void, readOnly?: boolean, big?: boolean }} SliderOptions */
/** @typedef {{ el: HTMLElement, track: HTMLElement, set: (v: number) => void, value: () => number, setStart: (v: number) => void,
 *   setMarks: (m: { v: number, kind: 'def' | 'shot' }[]) => void, active: (on: boolean) => void, dragging: () => boolean, destroy: () => void }} Slider */

const HOLD = 350, SLOP = 3, TAP_SLOP = 7, SCROLL = 8, DOUBLE = 320, STOP_PX = 10;
/** The slow-down for a finger this far (px) from the row while it drags. @param {number} dy */
export const awayFactor = (dy) => (dy < 56 ? 1 : dy < 120 ? 0.5 : dy < 190 ? 0.25 : 0.1);

/** The gain for a finger's smoothed speed (px/ms): 0.3 when slow, 1 when quick, eased between. @param {number} speed */
export function gainFor(speed) {
  const k = Math.max(0, Math.min(1, (speed - 0.05) / 0.75));
  return 0.3 + 0.7 * k * k * (3 - 2 * k);
}
/** @typedef {{ p: number, speed: number, hold: number, dir: number }} Glide */
/** One step of a drag (pure, so it is tested without a page): `px` across in `dt` ms on a track `w` px wide moves the
 * place `g.p` (0..1) by px / w × the gain for the finger's speed × `sens` × `away`. With `stop` (the start's place) a
 * step that would cross it ends on it exactly and the next STOP_PX of travel the same way are swallowed; travel back
 * leaves at once. @param {Glide} g @param {number} px @param {number} dt
 * @param {{ w: number, sens?: number, away?: number, stop?: number | null }} o @returns {Glide} */
export function glide(g, px, dt, o) {
  g.speed = g.speed * 0.6 + (Math.abs(px) / Math.max(1, dt)) * 0.4;
  if (!px) return g;
  const dir = Math.sign(px);
  let left = Math.abs(px);
  if (g.hold > 0) {
    if (dir === g.dir) { const used = Math.min(g.hold, left); g.hold -= used; left -= used; } else g.hold = 0;
    if (!left) return g;
  }
  const next = g.p + ((dir * left) / o.w) * gainFor(g.speed) * (o.sens ?? 1) * (o.away ?? 1);
  if (o.stop != null && g.p !== o.stop && (g.p - o.stop) * (next - o.stop) <= 0) { g.p = o.stop; g.hold = STOP_PX; g.dir = dir; return g; }
  g.p = clamp01(next);
  return g;
}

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
function clamp01(/** @type {number} */ p) { return Math.max(0, Math.min(1, p)); }

/** The scale's lines as one clip path: about 60 over its width (more on a wide screen, always ten long ones a span), the
 * long ones every sixth, each standing higher the nearer it is to `p`, the needle's place (pure: no layout is read).
 * @param {number} w px @param {number} p 0..1 @param {number} lift 0..1 @param {boolean} big */
export function scalePath(w, p, lift, big) {
  const n = 60 * Math.max(1, Math.round(w / 380)), foot = big ? 40 : 22, x = p * w, near = big ? 26 : 22, rise = (big ? 20 : 11) * lift;
  let d = '';
  for (let i = 0; i <= n; i++) {
    const at = (i / n) * (w - 1.5), t = (at + 0.75 - x) / near, tall = (i % 6 ? (big ? 7 : 4.5) : big ? 12 : 8) + (t > -3 && t < 3 ? rise * Math.exp(-t * t) : 0);
    d += `M${at.toFixed(2)} ${foot}V${(foot - tall).toFixed(1)}h1.5V${foot}z`;
  }
  return d;
}
const REST = 0.7;   // how high the lines stand about the needle with no finger down
/** Every scale's width, told as it changes: none is ever read. @type {WeakMap<Element, (w: number) => void>} */
const widths = new WeakMap();
const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((es) => { for (const e of es) widths.get(e.target)?.(e.contentRect.width); });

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
  const rail = h('div', { class: 't2-sl-rail' }), fill = h('div', { class: 't2-sl-fill' }), ticks = h('div', { class: 't2-sl-ticks' }), lines = h('div', { class: 't2-sl-lines' }, rail, fill);
  const back = o.big ? h('button', { type: 'button', class: 't2-sl-reset', 'aria-label': `Reset ${label}` }, icon('arrow-counter-clockwise', 20)) : null;
  const thumb = h('div', { class: 't2-sl-thumb' }), thumbBox = h('div', { class: 't2-sl-thumbbox' }, thumb);
  const track = h('div', { class: 't2-sl-track', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': String(c.min), 'aria-valuemax': String(c.max) }, lines, ticks, thumbBox);
  const el = h('div', { class: `t2-sl${bipolar ? ' bipolar' : ''}${o.art ? ' art' : ''}${o.big ? ' big' : ''}`, dataset: { control: c.id } },
    h('div', { class: 't2-sl-head' }, back, dot, name, fine, h('div', { class: 't2-sl-num' }, minus, num, plus)), track);
  if (o.art) rail.style.background = o.art;
  if (o.readOnly) el.classList.add('readonly');

  /** @type {null | { id: number, x: number, y: number, cy: number, t: number, w: number, left: number, gl: Glide, mode: 'wait' | 'drag' | 'compare' | 'repeat',
   *   on: Element, lx: number, lt: number, factor: number, g: string, timer: number, moved: boolean, sent: boolean, v0: number, pending: number | null }} */
  let d = null;
  // what the scale shows: the needle's place and how high the lines stand, both eased to where they should be (a reset,
  // Undo or a − / + key glides the needle there; under the finger it is always the finger's)
  let width = 0, at = NaN, aim = 0, lift = REST, lifted = REST, moving = 0;
  function paint() {
    thumbBox.style.transform = `translateX(${(at * 100).toFixed(3)}%)`;
    const from = bipolar ? clamp01(m.pos(0)) : 0, a = Math.min(from, at), b = Math.max(from, at);
    fill.style.transform = `translateX(${(a * 100).toFixed(3)}%) scaleX(${(b - a).toFixed(5)})`;
    if (width) lines.style.clipPath = `path("${scalePath(width, at, lift, !!o.big)}")`;
  }
  function ease() {
    at += (aim - at) * 0.34; lift += (lifted - lift) * 0.3;
    if (Math.abs(aim - at) < 0.0008) at = aim;
    if (Math.abs(lifted - lift) < 0.01) lift = lifted;
    moving = at === aim && lift === lifted ? 0 : requestAnimationFrame(ease);
    paint();
  }
  /** @param {boolean} now */
  function settle(now) {
    if (now || !width || Number.isNaN(at) || env.reduced()) { at = aim; if (!width || env.reduced()) lift = lifted; }
    if (!moving && width && (at !== aim || lift !== lifted)) moving = requestAnimationFrame(ease);
    paint();
  }
  widths.set(track, (w) => { if (w !== width) { width = w; paint(); } });
  sizes?.observe(track);
  /** The finger takes the scale or lets it go. @param {boolean} on */
  const raise = (on) => { el.classList.toggle('dragging', on); lifted = on ? 1 : REST; settle(on); };

  /** Places the needle and the number for `v`. @param {number} v */
  function draw(v) {
    aim = clamp01(m.pos(v));
    settle(!!d && d.mode === 'drag');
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
  let raf = 0, lastTap = { on: /** @type {Element | null} */ (null), t: -1e9 }, rep = 0;
  const showFine = (/** @type {number} */ f) => { fine.hidden = f >= 1; fine.textContent = f < 1 ? `Fine ×${f}` : ''; el.classList.toggle('fine', f < 1); };
  function frame() {
    raf = 0;
    if (!d || d.pending == null) return;
    const v = d.pending; d.pending = null;
    if (v === value) return;
    felt(value, v); value = v; draw(v);
    d.sent = true;
    o.onInput?.(v, { gesture: d.g });
  }
  function down(/** @type {PointerEvent} */ e) {
    if (o.readOnly || editing || (e.pointerType === 'mouse' && e.button !== 0) || d) return;
    if (back?.contains(/** @type {Node} */ (e.target))) return;
    const r = track.getBoundingClientRect(), row = el.getBoundingClientRect();   // (read once, here: never in a move)
    const on = /** @type {Element} */ (e.target).closest('.t2-sl-label, .t2-sl-value, .t2-sl-step') || track;
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, cy: row.top + row.height / 2, t: e.timeStamp, w: Math.max(40, r.width), left: r.left, gl: { p: m.pos(value), speed: 0, hold: 0, dir: 0 },
      mode: 'wait', on, lx: e.clientX, lt: e.timeStamp, factor: 1, g: gestureId(), timer: 0, moved: false, sent: false, v0: value, pending: null };
    try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be held still works the row */ }
    if (env.absolute() && on === track) { d.mode = 'drag'; d.gl.p = clamp01((e.clientX - r.left) / d.w); d.pending = quantize(d.gl.p, false); raise(true); frame(); }
    d.timer = window.setTimeout(held, HOLD);
  }
  function held() {
    if (!d || d.mode !== 'wait') return;
    if ((d.on === name || (o.big && d.on === num)) && o.onCompare) { d.mode = 'compare'; el.classList.add('comparing'); o.onCompare(true); return; }
    if (d.on.classList.contains('t2-sl-step')) { d.mode = 'repeat'; const by = Number(/** @type {HTMLElement} */ (d.on).dataset.by); rep = window.setInterval(() => step(by), 70); step(by); }
    // (held still on the track is nothing: a slow finger is the fine control now)
  }
  function move(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.mode === 'wait') {
      const across = Math.abs(dx), along = Math.abs(dy), slop = d.on === track ? SLOP : TAP_SLOP;
      if (across >= slop && across >= along) {
        clearTimeout(d.timer);
        d.mode = 'drag'; raise(true); d.lx = e.clientX; d.lt = e.timeStamp;   // (counted from here: nothing is added at once)
        return;
      }
      if (along >= SCROLL) { release(); return; }   // a vertical start is the sheet's scroll (touch-action: pan-y)
      return;
    }
    if (d.mode !== 'drag') return;
    const f = awayFactor(Math.abs(e.clientY - d.cy));
    if (f !== d.factor) { d.factor = f; showFine(f); }
    const px = e.clientX - d.lx, dt = e.timeStamp - d.lt; d.lx = e.clientX; d.lt = e.timeStamp;
    if (px) d.moved = true;
    const stop = bipolar && start > c.min && start < c.max ? m.pos(start) : null;
    glide(d.gl, px, dt, { w: d.w, sens: env.sensitivity(), away: f, stop });
    d.pending = stop != null && d.gl.p === stop ? start : quantize(d.gl.p, f < 1);   // (on the stop: the start itself, exactly)
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function up(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const g = d, cancelled = e.type === 'pointercancel';
    release();
    if (g.mode === 'compare') { o.onCompare?.(false); return; }
    if (g.mode === 'repeat') { o.onCommit?.(value, { gesture: g.g }); return; }
    if (g.mode === 'drag') {
      if (raf) { cancelAnimationFrame(raf); d = g; frame(); d = null; }
      if (g.sent || value !== g.v0) o.onCommit?.(value, { gesture: g.g });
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
    showFine(1); el.classList.remove('comparing'); raise(false);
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
  back?.addEventListener('click', () => commit(start, { reset: true }));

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
    destroy: () => { release(); cancelAnimationFrame(raf); cancelAnimationFrame(moving); sizes?.unobserve(track); widths.delete(track); el.remove(); },
  };
}
