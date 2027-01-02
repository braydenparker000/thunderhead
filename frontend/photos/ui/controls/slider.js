// @ts-check
// The slider (docs/design/EDITOR-ARCHITECTURE.md §4.3): the control the owner touches thousands of times, so every
// gesture on it is decided here, once. Two faces, one control (the finished look the owner said yes to, 2027-01-02): in a list a
// line (its sign, its name, its value, and under them a hair with a mark on it); in the strip (tools/board.js) the wide open tile, its
// value large and light over a fine ruler. On either a red line runs from where the control rests to where it stands, a
// taller tick says where it rests and another where the photo was shot (Temp, Tint), and where colour explains the
// control the hair is drawn in it.
//
//   drag sideways anywhere on the row   the value moves with the finger's TRAVEL, never jumps to where it touched
//                                       (Settings: absolute puts it under the finger); taken as a drag after 3 px
//                                       across (7 px on the label, the value and the keys, so a tap stays a tap), and
//                                       counted from there, so nothing is added at once; a full track = the whole range
//                                       × the slider speed × the gain: a slow finger moves it at 0.3, a quick one at 1
//                                       (`glide`); for ± controls a drag that crosses the start stops on it exactly
//                                       and the next 10 px are swallowed, then it goes on: no dead zone
//   drag away vertically while dragging slower the further the finger is from the row (×0.5, ×0.25, ×0.1), shown
//   let go while it runs (`fling`)      it runs on and slows, stops on its start if it meets it, and a finger put down
//                                       again catches it: one change in all
//   two taps on the tile, its number too  it glides back to where it starts (the photo's start, else the control's)
//   hold the tile still                 before/after of this one control while held (`onCompare`); moved then, it drags
//   tap the value                       type it (the number keyboard), Enter applies, out-of-range clamps
//   − / + keys                          one step; held, they repeat (shown under a mouse, in a list)
//   keyboard on the focused track       ← → step, Shift ×10, Alt fine, PageUp/PageDown ×10, Home/End, Delete resets
//
// While a finger is down the slider only sets the value (`onInput`, at most once a display frame) and redraws itself
// by transforms; the history op and the whole frame come once, as it lifts (`onCommit`, one per gesture, with its id).
// No layout is read in pointermove: the track's size is read at pointerdown.
import { h, env, onStep, parseTyped, gestureId, places } from './h.js';
import { icon } from './icons.js';
import { sign, signOf } from './signs.js';
import { spring } from './spring.js';

/** The part of a control the slider reads (doc/controls.js ControlDef). @typedef {{ id: string, label: string, min: number, max: number,
 *   step: number, def: any, fine?: number, unit?: string, format?: (v: number) => string }} Control */
/** @typedef {{ gesture: string, reset?: boolean, typed?: boolean }} How */
/** @typedef {{ control: Control, value: number, onInput?: (v: number, how: How) => void, onCommit?: (v: number, how: How) => void,
 *   start?: number, marks?: { v: number, kind: 'def' | 'shot' }[], art?: string, label?: string, scale?: 'linear' | 'log',
 *   onCompare?: (on: boolean) => void, onActivate?: () => void, readOnly?: boolean, sign?: string, swatch?: string, travel?: () => number, ruler?: boolean, fling?: boolean, onPlace?: (p: number) => void, runs?: boolean }} SliderOptions `onPlace`: hears where it is drawn (0..1), as it glides too; `runs`: its scale runs under a needle that stays, so it goes the other way from the finger; `travel`: the px a finger
 *   goes for the whole range (the track's own width otherwise); `ruler`: a fine scale for a track (the strip); `fling`: runs on after a quick finger; `sign`: its sign's
 *   name (signs.js; its control's id says it otherwise); `swatch`: a colour in the sign's place */
/** @typedef {{ el: HTMLElement, track: HTMLElement, set: (v: number) => void, value: () => number, setStart: (v: number) => void,
 *   setMarks: (m: { v: number, kind: 'def' | 'shot' }[]) => void, active: (on: boolean) => void, dragging: () => boolean, destroy: () => void,
 *   grab: (e: PointerEvent) => void, nod: () => void }} Slider `grab`: takes a finger that came down beside it (the strip's other tiles) */

/** The row last in hand (touched or focused): the one that shows its − and + keys in a list. */
let inHand = /** @type {HTMLElement | null} */ (null);
const HOLD = 350, SLOP = 3, TAP_SLOP = 7, SCROLL = 8, DOUBLE = 320, TYPE = 270, STOP_PX = 10;
/** A finger lifted within this (ms) of its last move, at this speed (px/ms) or more, lets the value run on; its speed, FLING_TOP at most,
 * fades by 1/e in FADE ms: a quick flick goes about a quarter of the range further, never to its far end. */
const FLING_MS = 45, FLING_V = 0.45, FLING_TOP = 1.1, FADE = 80;
/** What is still moving by itself (a run, a glide back): each ends at once where it was going, as one change. */
const moving = /** @type {Set<() => void>} */ (new Set());
/** Ends whatever still moves by itself (before Undo, another tool, another photo). */
export const settle = () => { for (const f of [...moving]) f(); };
/** The slow-down for a finger this far (px) from the row while it drags. @param {number} dy */
export const awayFactor = (dy) => (dy < 56 ? 1 : dy < 120 ? 0.5 : dy < 190 ? 0.25 : 0.1);

/** The gain for a finger's smoothed speed (px/ms): 0.3 when slow, 1 when quick, eased between. @param {number} speed */
export function gainFor(speed) {
  const k = Math.max(0, Math.min(1, (speed - 0.05) / 0.75));
  return 0.3 + 0.7 * k * k * (3 - 2 * k);
}
/** The same for a mark that is under the finger itself (a curve's point, a wheel's): it stays with the finger, and only a slow one is halved. @param {number} speed */
export function followFor(speed) {
  const k = Math.max(0, Math.min(1, (speed - 0.02) / 0.2));
  return 0.5 + 0.5 * k * k * (3 - 2 * k);
}
/** @typedef {{ p: number, speed: number, hold: number, dir: number }} Glide */
/** One step of a drag (pure, so it is tested without a page): `px` across in `dt` ms on a track `w` px wide moves the
 * place `g.p` (0..1) by px / w × the gain for the finger's speed × `sens` × `away`. With `stop` (the start's place) a
 * step that would cross it ends on it exactly and the next STOP_PX of travel the same way are swallowed; travel back
 * leaves at once. @param {Glide} g @param {number} px @param {number} dt
 * @param {{ w: number, sens?: number, away?: number, stop?: number | null, follow?: boolean }} o @returns {Glide} */
export function glide(g, px, dt, o) {
  g.speed = g.speed * 0.6 + (Math.abs(px) / Math.max(1, dt)) * 0.4;
  if (!px) return g;
  const dir = Math.sign(px);
  let left = Math.abs(px);
  if (g.hold > 0) {
    if (dir === g.dir) { const used = Math.min(g.hold, left); g.hold -= used; left -= used; } else g.hold = 0;
    if (!left) return g;
  }
  const next = g.p + ((dir * left) / o.w) * (o.follow ? followFor : gainFor)(g.speed) * (o.sens ?? 1) * (o.away ?? 1);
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

const NS = 'http://www.w3.org/2000/svg';
/** The strip's fine scale, drawn across whatever width it has. */
function rulerSvg() {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 't2-sl-ruler'); s.setAttribute('viewBox', '0 0 100 9'); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true');
  for (const k of ['small', 'tall']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', k); s.append(p); }
  return s;
}
/** @param {SVGSVGElement} s @param {number} rest where the control rests (0..1) */
function tickRuler(s, rest) {
  const zi = Math.round(rest * 20), out = ['', ''];
  for (let i = 0; i <= 20; i++) { const tall = (i - zi) % 5 === 0; if (i === zi) continue; out[tall ? 1 : 0] += `M${i * 5} 9V${tall ? 0 : 3}`; }
  [...s.children].forEach((p, i) => p.setAttribute('d', out[i]));
}

/** A slider for one control. @param {SliderOptions} o @returns {Slider} */
export function slider(o) {
  const c = o.control, label = o.label || c.label, scale = o.scale || (c.unit === 'K' ? 'log' : 'linear'), m = mapping(c, scale);
  const fmt = c.format || ((/** @type {number} */ v) => v.toFixed(places(c.step)));
  const bipolar = c.min < 0 && c.max > 0;
  let value = Number(o.value), start = o.start ?? c.def, shown = NaN, editing = false;

  const mark = o.swatch ? null : sign(o.sign || signOf(c.id), 24), dot = h('span', { class: `t2-sl-sign${o.swatch ? ' swatch' : ''}`, 'aria-hidden': 'true' }, mark?.el);
  if (o.swatch) dot.style.setProperty('--sw', o.swatch);
  const name = h('button', { type: 'button', class: 't2-sl-label', tabindex: '-1', 'aria-label': `${label}: two taps to reset, hold to compare` }, label);
  const fine = h('span', { class: 't2-sl-fine', 'aria-live': 'polite', hidden: true });
  const minus = h('button', { type: 'button', class: 't2-sl-step', tabindex: '-1', 'aria-label': `${label} down a step`, dataset: { by: '-1' } }, icon('minus', 16));
  const plus = h('button', { type: 'button', class: 't2-sl-step', tabindex: '-1', 'aria-label': `${label} up a step`, dataset: { by: '1' } }, icon('plus', 16));
  const num = h('button', { type: 'button', class: 't2-sl-value', 'aria-label': `Type ${label}` });
  const rail = h('div', { class: 't2-sl-rail' }), fill = h('div', { class: 't2-sl-fill' }), ticks = h('div', { class: 't2-sl-ticks' });
  const thumb = h('div', { class: 't2-sl-thumb' }), thumbBox = h('div', { class: 't2-sl-thumbbox' }, thumb);
  const scaleEl = o.ruler ? rulerSvg() : null;
  const track = h('div', { class: 't2-sl-track', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': String(c.min), 'aria-valuemax': String(c.max) }, scaleEl, rail, fill, ticks, thumbBox);
  const el = h('div', { class: `t2-sl${bipolar ? ' bipolar' : ''}${o.art ? ' art' : ''}${o.ruler ? ' ruled' : ''}`, dataset: { control: c.id } },
    h('div', { class: 't2-sl-head' }, dot, name, fine, h('div', { class: 't2-sl-num' }, minus, num, plus)), track);
  if (o.art) rail.style.background = o.art;
  if (o.readOnly) el.classList.add('readonly');

  const lean = (/** @type {number} */ p, /** @type {number} */ from) => (bipolar ? (p - from) / (p < from ? from : 1 - from || 1) : 2 * p - 1);
  /** Where the needle is drawn: under the finger it is the value's own place; a value set from elsewhere it glides to. */
  const needle = spring(0, (p) => {
    const from = clamp01(m.pos(start)), a = Math.min(from, p), b = Math.max(from, p), zero = bipolar ? clamp01(m.pos(0)) : 0;
    thumbBox.style.transform = `translateX(${(p * 100).toFixed(3)}%)`;
    fill.style.transform = `translateX(${(a * 100).toFixed(3)}%) scaleX(${(b - a).toFixed(5)})`;
    mark?.set(Math.max(-1, Math.min(1, lean(p, zero) + kick.x)));
    o.onPlace?.(p);
  }, { k: 260, end: 0.0006 });
  /** The sign nods as its tile opens. */
  const kick = spring(0, () => { if (!needle.live()) needle.set(needle.x); }, { k: 170, c: 13, end: 0.004 });
  /** Places the needle, the red line, the sign and the number for `v` (transforms, a path and text only). @param {number} v @param {boolean} [glided] */
  function draw(v, glided = false) {
    const p = clamp01(m.pos(v));
    if (glided && Math.abs(p - needle.x) > 0.004 && el.isConnected) needle.to(p); else if (!glided || !needle.live() || needle.t !== p) needle.set(p);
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
  /** The ruler's ticks: one in twenty of the range, every fifth counted from where it rests taller. */
  const rests = () => { if (scaleEl) tickRuler(scaleEl, clamp01(m.pos(start))); };
  setMarks(o.marks || [{ v: start, kind: 'def' }]);
  rests(); draw(value);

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

  // ---- what moves by itself ---------------------------------------------------------------------------------------
  /** A run or a glide on its way: its gesture, how it ends, and how it is dropped where it is. @type {null | { g: string, end: () => void, drop: () => void }} */
  let auto = null;
  /** @param {number} v @param {string} g */
  const goTo = (v, g) => { if (v === value) return; felt(value, v); value = v; draw(v); o.onInput?.(v, { gesture: g }); };
  /** The value runs on at the finger's speed and slows; the start, met on the way, stops it. @param {number} v px/ms, signed @param {{ g: string, w: number, gl: Glide }} f */
  function run(v, f) {
    const gain = gainFor(Math.abs(v)) * env.sensitivity(), st = bipolar && start > c.min && start < c.max ? m.pos(start) : null, near = (c.step / (c.max - c.min || 1)) * 0.12;
    let last = performance.now(), raf2 = 0;
    const drop = () => { if (auto !== me) return; cancelAnimationFrame(raf2); auto = null; moving.delete(end); el.classList.remove('dragging'); env.draft(false); };
    const end = () => { if (auto !== me) return; drop(); o.onCommit?.(value, { gesture: f.g }); };
    const me = { g: f.g, end, drop };
    const step2 = (/** @type {number} */ now) => {
      const dt = Math.min(40, now - last); last = now;
      const was = f.gl.p; let p = was + (v * dt * gain) / f.w; v *= Math.exp(-dt / FADE);
      const caught = st != null && was !== st && (was - st) * (p - st) <= 0;
      if (caught) p = /** @type {number} */ (st);
      f.gl.p = clamp01(p);
      goTo(caught ? start : quantize(f.gl.p, false), f.g);
      if (caught || p <= 0 || p >= 1 || Math.abs((v * 16 * gain) / f.w) < near) { end(); return; }
      raf2 = requestAnimationFrame(step2);
    };
    settle(); auto = me; moving.add(end); env.draft(true); el.classList.add('dragging');
    raf2 = requestAnimationFrame(step2);
  }
  /** The value glides back to where it starts: one change, a reset. */
  function home() {
    if (same(value, start)) return;
    settle();
    if (env.reduced() || !el.isConnected) { commit(start, { reset: true }); return; }
    const g = gestureId(), sp = spring(m.pos(value), (p) => { if (auto === me) goTo(quantize(p, false), g); }, { k: 340, end: 0.0015, rest: () => end() });
    const drop = () => { if (auto !== me) return; auto = null; moving.delete(end); sp.stop(); env.draft(false); };
    const end = () => { if (auto !== me) return; drop(); commit(start, { gesture: g, reset: true }); };
    const me = { g, end, drop };
    auto = me; moving.add(end); env.draft(true); env.tick('detent');
    sp.to(m.pos(start));
  }

  // ---- the finger -----------------------------------------------------------------------------------------------
  /** @type {null | { id: number, x: number, y: number, cy: number, t: number, w: number, left: number, gl: Glide, mode: 'wait' | 'drag' | 'compare' | 'repeat',
   *   on: Element, lx: number, lt: number, factor: number, g: string, timer: number, dir: number, moved: boolean, sent: boolean, v0: number, pending: number | null, caught: boolean }} */
  let d = null;
  let raf = 0, lastTap = -1e9, rep = 0, typing = 0;
  const take = () => { if (inHand === el) return; inHand?.classList.remove('active'); inHand = el; el.classList.add('active'); };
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
  function down(/** @type {PointerEvent} */ e, /** @type {Element | undefined} */ as = undefined) {
    if (o.readOnly || (e.pointerType === 'mouse' && e.button !== 0) || d) return;
    if (editing) typed(true);   // (a finger beside the field is done typing, and works the slider at once)
    // (a finger on a value still running catches it, and what it does next is the same change)
    const was = auto, caught = !!was, g = was?.g || gestureId();
    was?.drop(); settle(); clearTimeout(typing);
    take();
    const r = track.getBoundingClientRect(), row = el.getBoundingClientRect();   // (read once, here: never in a move)
    const on = as || /** @type {Element} */ (e.target).closest('.t2-sl-label, .t2-sl-value, .t2-sl-step') || track;
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, cy: row.top + row.height / 2, t: e.timeStamp, w: o.travel?.() || Math.max(40, r.width), left: r.left, gl: { p: m.pos(value), speed: 0, hold: 0, dir: 0 },
      mode: 'wait', on, lx: e.clientX, lt: e.timeStamp, factor: 1, g, timer: 0, dir: 0, moved: false, sent: caught, v0: value, pending: null, caught };
    try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be held still works the row */ }
    if (env.absolute() && on === track && !as) { d.mode = 'drag'; d.gl.p = clamp01((e.clientX - r.left) / Math.max(40, r.width)); d.pending = quantize(d.gl.p, false); el.classList.add('dragging'); frame(); }
    d.timer = window.setTimeout(held, HOLD);
  }
  /** A finger that came down on another tile, taken as if on this one's track. @param {PointerEvent} e */
  const grab = (e) => { if (!d) down(e, track); };
  function held() {
    if (!d || d.mode !== 'wait') return;
    if (d.on.classList.contains('t2-sl-step')) { d.mode = 'repeat'; const by = Number(/** @type {HTMLElement} */ (d.on).dataset.by); rep = window.setInterval(() => step(by), 70); step(by); return; }
    if (d.caught) { d.caught = false; o.onCommit?.(value, { gesture: d.g }); }   // (what was caught stands; holding on is a look at it)
    if (o.onCompare && !same(value, start)) { d.mode = 'compare'; el.classList.add('comparing'); o.onCompare(true); return; }
  }
  function move(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.mode === 'wait') {
      const across = Math.abs(dx), along = Math.abs(dy), slop = d.on === track ? SLOP : TAP_SLOP;
      if (across >= slop && across >= along) {
        clearTimeout(d.timer);
        d.mode = 'drag'; el.classList.add('dragging'); d.lx = e.clientX; d.lt = e.timeStamp;   // (counted from here: nothing is added at once)
        return;
      }
      if (along >= SCROLL) { const left = d; release(); if (left.caught) o.onCommit?.(value, { gesture: left.g }); return; }   // a vertical start is the sheet's scroll (touch-action: pan-y)
      return;
    }
    if (d.mode === 'compare' && Math.abs(dx) >= TAP_SLOP) {   // (a finger that rested before it moved still moves the value)
      o.onCompare?.(false); el.classList.remove('comparing'); el.classList.add('dragging');
      d.mode = 'drag'; d.lx = e.clientX; d.lt = e.timeStamp; return;
    }
    if (d.mode !== 'drag') return;
    const f = awayFactor(Math.abs(e.clientY - d.cy));
    if (f !== d.factor) { d.factor = f; showFine(f); }
    const px = (e.clientX - d.lx) * (o.runs ? -1 : 1), dt = e.timeStamp - d.lt; d.lx = e.clientX; d.lt = e.timeStamp;
    if (px) { d.moved = true; d.dir = Math.sign(px); }
    const stop = bipolar && start > c.min && start < c.max ? m.pos(start) : null;
    glide(d.gl, px, dt, { w: d.w, sens: env.sensitivity(), away: f, stop });
    d.pending = stop != null && d.gl.p === stop ? start : quantize(d.gl.p, f < 1);   // (on the stop: the start itself, exactly)
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function up(/** @type {PointerEvent} */ e) {
    if (!d || e.pointerId !== d.id) return;
    const g = d, cancelled = e.type === 'pointercancel';
    release();
    if (g.mode === 'compare') { o.onCompare?.(false); if (cancelled || e.timeStamp - g.t >= HOLD) return; }   // (a tap that a busy moment made look like a hold is still a tap)
    if (g.mode === 'repeat') { o.onCommit?.(value, { gesture: g.g }); return; }
    if (g.mode === 'drag') {
      if (raf) { cancelAnimationFrame(raf); d = g; frame(); d = null; }
      const quick = g.gl.speed * g.factor;
      if (o.fling && !cancelled && e.pointerType !== 'mouse' && !env.reduced() && !g.gl.hold && e.timeStamp - g.lt < FLING_MS && quick > FLING_V && g.gl.p > 0 && g.gl.p < 1) { run(Math.min(FLING_TOP, quick) * g.dir, g); return; }
      if (g.sent || value !== g.v0) o.onCommit?.(value, { gesture: g.g });
      return;
    }
    if (g.caught) { o.onCommit?.(value, { gesture: g.g }); if (!cancelled) lastTap = e.timeStamp; return; }
    if (cancelled) return;
    // a tap: a key steps; two of them anywhere else reset; one on the number types (once no second has come, where there is something to reset)
    if (g.on.classList.contains('t2-sl-step')) { step(Number(/** @type {HTMLElement} */ (g.on).dataset.by)); return; }
    const moved = !same(value, start), twice = e.timeStamp - lastTap < DOUBLE;
    lastTap = twice ? -1e9 : e.timeStamp;
    if (twice && moved) home();
    else if (g.on !== num) o.onActivate?.();
    else if (!moved || e.pointerType === 'mouse') type();
    else typing = window.setTimeout(type, TYPE);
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
  el.addEventListener('pointerdown', (e) => down(e));
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', (e) => { if (d && e.pointerId === d.id) up(/** @type {PointerEvent} */ (e)); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // (a click from a key's own activation, Enter or Space on it, steps or types as a tap does)
  for (const k of [minus, plus]) k.addEventListener('click', (e) => { if (e.detail === 0) step(Number(k.dataset.by)); });
  num.addEventListener('click', (e) => { if (e.detail === 0) type(); });
  num.addEventListener('mousedown', (e) => { if (editing && e.target === num) e.preventDefault(); });   // (the one a touch sends after itself would take the field's focus away)

  let typed = (/** @type {boolean} */ _keep) => {};
  // ---- typing a value -------------------------------------------------------------------------------------------
  function type() {
    if (editing || o.readOnly) return;
    editing = true;
    const input = h('input', { class: 't2-sl-input', type: 'text', inputmode: c.min < 0 ? 'text' : 'decimal', enterkeyhint: 'done', 'aria-label': `${label}, ${c.min} to ${c.max}`, autocomplete: 'off', value: fmt(value).replace(/[^\d.+\-−]/g, '') });
    num.replaceChildren(input); num.classList.add('typing');
    input.focus(); input.select();
    let done = false;
    const end = typed = (/** @type {boolean} */ keep) => {
      if (done) return; done = true; editing = false; num.classList.remove('typing');
      const v = parseTyped(input.value);
      num.textContent = fmt(value);
      if (keep && Number.isFinite(v)) commit(onStep(v, c.fine || c.step, scale === 'log' ? 0 : c.min), { typed: true });
      track.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } });
    input.addEventListener('blur', () => end(true));
    input.addEventListener('pointerdown', (e) => e.stopPropagation());   // (its own: the caret, a selection)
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
  track.addEventListener('focus', () => { take(); o.onActivate?.(); });

  return {
    el, track,
    set: (v) => { if (auto || (d && d.mode !== 'wait')) return; value = Number(v); draw(value, true); },   // (never under the finger, nor while it still runs: that value wins)
    value: () => value,
    setStart: (v) => { if (v === start) return; start = v; shown = NaN; draw(value); rests(); },
    /** Its tile just opened. */
    nod: () => { kick.set(needle.x > 0.6 ? -0.85 : 0.85); kick.to(0); },
    setMarks,
    active: (on) => { if (on) take(); else if (inHand === el) { inHand = null; el.classList.remove('active'); } },
    grab,
    dragging: () => !!auto || (!!d && d.mode !== 'wait'),
    destroy: () => { auto?.end(); release(); clearTimeout(typing); cancelAnimationFrame(raf); needle.stop(); kick.stop(); if (inHand === el) inHand = null; el.remove(); },
  };
}
