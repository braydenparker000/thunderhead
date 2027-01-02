// The slider's drag (frontend/photos/ui/controls/slider.js): taken as a drag after 3 px across and counted from there
// (no jump on the first frame), a gain from the finger's speed (0.3 slow, 1 quick), and a stop on the start for ±
// controls with no dead zone: a crossing ends on the start exactly, the next 10 px are swallowed, and every step
// beside the start can be set. Pure numbers through `glide`, and the real row on a small stand-in for the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glide, gainFor, followFor, slider } from '../frontend/photos/ui/controls/slider.js';

// ---- a stand-in for the few page things the row uses --------------------------------------------------------------
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.kids = []; this.attrs = {}; this.style = {}; this.dataset = {}; this.on = {}; this.up = null; this.text = '';
    const cl = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cl.add(x)), remove: (...c) => c.forEach((x) => cl.delete(x)), contains: (c) => cl.has(c),
      toggle: (c, on = !cl.has(c)) => { if (on) cl.add(c); else cl.delete(c); return on; } };
  }
  set textContent(t) { this.text = String(t); } get textContent() { return this.text; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  get childNodes() { return this.kids; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...k) { for (const c of k) { if (typeof c === 'string') { this.text += c; continue; } c.up = this; this.kids.push(c); } }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  closest(sel) { const cs = sel.split(',').map((s) => s.trim().slice(1)); for (let e = this; e; e = e.up) if (cs.some((c) => e.classList.contains(c))) return e; return null; }
  getBoundingClientRect() { return this.rect || { left: 0, top: 0, width: 300, height: 56 }; }
  setPointerCapture() {} releasePointerCapture() {} remove() {} focus() {} select() {}
  fire(t, e) { for (const f of this.on[t] || []) f(e); }
}
let frames = [];
function page() {
  globalThis.document = { createElement: (t) => new El(t), createElementNS: (_n, t) => new El(t) };
  globalThis.window = globalThis;
  frames = [];
  globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
  globalThis.cancelAnimationFrame = () => { frames = []; };
}
const flush = () => { const f = frames; frames = []; for (const x of f) x(); };
const find = (el, cls) => { if (el.classList.contains(cls)) return el; for (const k of el.kids) { const f = find(k, cls); if (f) return f; } return null; };

/** A row for a control, and a finger on it. @param {any} control @param {number} value @param {number} [start] */
function row(control, value, start) {
  page();
  const seen = new Set([value]), commits = [];
  const s = slider({ control, value, start, onInput: (v) => seen.add(v), onCommit: (v) => commits.push(v) });
  const track = find(s.el, 't2-sl-track');
  track.rect = { left: 0, top: 28, width: 300, height: 28 };
  let t = 0, x = 150;
  const ev = (type, target = track, y = 40) => s.el.fire(type, { type, pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y, timeStamp: t, target });
  return {
    s, seen, commits, track,
    down(at = 150, target) { x = at; ev('pointerdown', target); },
    /** Moves `px` across in `n` equal steps of `dt` ms each. */
    move(px, n = 1, dt = 16, y = 40) { for (let i = 0; i < n; i++) { x += px / n; t += dt; ev('pointermove', track, y); flush(); } },
    up() { t += 16; ev('pointerup'); },
  };
}
const AMOUNT = { id: 'amount', label: 'Amount', min: -100, max: 100, step: 1, def: 0 };
const EXPOSURE = { id: 'light.exposure', label: 'Exposure', min: -5, max: 5, step: 0.01, def: 0, unit: 'EV' };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} not within ${tol} of ${b}`);

test('the gain: 0.3 for a slow finger, 1 for a quick one, eased between', () => {
  assert.equal(gainFor(0), 0.3); assert.equal(gainFor(0.05), 0.3);
  assert.equal(gainFor(0.8), 1); assert.equal(gainFor(3), 1);
  near(gainFor(0.425), 0.65, 1e-9, 'the middle');
  for (let s = 0; s < 1; s += 0.05) assert.ok(gainFor(s + 0.05) >= gainFor(s), 'never slower for a quicker finger');
});

test('glide: a slow 60 px moves 30 % of 60 px worth; a quick one the whole of it', () => {
  const slow = { p: 0.2, speed: 0, hold: 0, dir: 0 };
  for (let i = 0; i < 60; i++) glide(slow, 1, 25, { w: 300 });   // 0.04 px/ms
  near(slow.p - 0.2, 0.3 * (60 / 300), 1e-9, 'slow');
  const quick = { p: 0.2, speed: 0, hold: 0, dir: 0 };
  for (let i = 0; i < 6; i++) glide(quick, 10, 4, { w: 300 });   // 2.5 px/ms: full gain from the first step
  near(quick.p - 0.2, 60 / 300, 1e-9, 'quick');
  const away = { p: 0.2, speed: 0, hold: 0, dir: 0 };
  for (let i = 0; i < 6; i++) glide(away, 10, 4, { w: 300, sens: 2, away: 0.25 });
  near(away.p - 0.2, (60 / 300) * 2 * 0.25, 1e-9, 'the slider speed and the slow-down away from the row still apply');
});

test('glide: a crossing stops on the start, swallows 10 px, then goes on; back leaves at once', () => {
  const g = { p: 0.4, speed: 2, hold: 0, dir: 0 };
  glide(g, 40, 4, { w: 300, stop: 0.5 });
  assert.equal(g.p, 0.5, 'on the start exactly');
  glide(g, 6, 4, { w: 300, stop: 0.5 }); assert.equal(g.p, 0.5, '6 px: still held');
  glide(g, 3, 4, { w: 300, stop: 0.5 }); assert.equal(g.p, 0.5, '9 px: still held');
  glide(g, 4, 4, { w: 300, stop: 0.5 });
  near(g.p, 0.5 + 3 / 300, 1e-9, 'the 3 px past the 10 count');
  const b = { p: 0.4, speed: 2, hold: 0, dir: 0 };
  glide(b, 40, 4, { w: 300, stop: 0.5 }); glide(b, -3, 4, { w: 300, stop: 0.5 });
  near(b.p, 0.5 - 3 / 300, 1e-9, 'travel back is not swallowed');
});

test('the row: no jump on the first drag frame, the travel counts from where the drag was taken', () => {
  const r = row(AMOUNT, 20);
  r.down(150);
  r.move(2); assert.equal(r.s.value(), 20, 'under 3 px: nothing yet');
  r.move(5); assert.equal(r.s.value(), 20, 'taken as a drag at 7 px: nothing added at once');
  assert.ok(r.s.dragging(), 'it is a drag');
  r.move(3, 1, 2);   // 1.5 px/ms
  assert.ok(r.s.value() > 20 && r.s.value() <= 22, `then it follows the finger (${r.s.value()})`);
  r.up();
  assert.deepEqual(r.commits, [r.s.value()], 'one commit as it lifts');
});

test('the row: a slow 60 px drag moves about 30 % of 60 px worth, a quick one all of it', () => {
  const slow = row(AMOUNT, 20);
  slow.down(); slow.move(3, 1, 30);
  slow.move(60, 60, 30);   // 1 px every 30 ms
  slow.up();
  near(slow.s.value(), 20 + 0.3 * (60 / 300) * 200, 1, 'slow');
  const quick = row(AMOUNT, 20);
  quick.down(); quick.move(3, 1, 2);
  quick.move(60, 6, 4);   // 10 px every 4 ms
  quick.up();
  near(quick.s.value(), 20 + (60 / 300) * 200, 1, 'quick: the full gain');
});

test('the row: a drag across the start stops on it, then goes on', () => {
  const r = row(AMOUNT, -10);
  r.down(); r.move(3, 1, 2);
  r.move(20, 2, 4);   // quick: 10 px is 6.7 at full gain, so the second step crosses 0
  assert.equal(r.s.value(), 0, 'on the start exactly');
  r.move(9, 3, 4); assert.equal(r.s.value(), 0, 'held for the next 10 px');
  r.move(15, 3, 4);
  assert.ok(r.s.value() > 0, `then on past it (${r.s.value()})`);
  r.up();
});

test('the row: every step beside the start can be set (no dead zone)', () => {
  for (const [c, from, unit] of [[AMOUNT, 0, 1], [AMOUNT, -10, 1], [AMOUNT, 10, 1], [EXPOSURE, 0, 0.01], [EXPOSURE, -0.3, 0.01]]) {
    for (const dir of [1, -1]) {
      const r = row(c, from);
      r.down(); r.move(3 * dir, 1, 40);
      r.move(120 * dir, 240, 40);   // slowly, half a pixel at a time
      for (const want of [1, 2, 5].map((k) => +(dir * k * unit).toFixed(2))) {
        if ((want - from) * dir < 0) continue;   // (behind where it started)
        assert.ok(r.seen.has(want), `${c.label} from ${from}, ${dir > 0 ? 'right' : 'left'}: ${want} reached (${[...r.seen].sort((a, b) => a - b).join(' ')})`);
      }
      r.up();
    }
  }
});

test('the row: a vertical start is the list’s scroll, and two taps on the label still reset', () => {
  const r = row(AMOUNT, 20);
  r.down(); r.move(0, 1, 16, 48);   // 8 px down
  assert.ok(!r.s.dragging(), 'given back to the scroll');
  r.move(40, 4, 4); assert.equal(r.s.value(), 20, 'the row no longer follows that finger');
  const label = find(r.s.el, 't2-sl-label');
  r.down(150, label); r.move(4); r.up();   // a tap that wanders 4 px on the label is still a tap
  r.down(150, label); r.up();
  assert.equal(r.s.value(), 0, 'back to where it starts');
});

test('a mark under the finger itself: with it at any pace but a slow one, which is halved', () => {
  assert.equal(followFor(0), 0.5); assert.equal(followFor(0.02), 0.5); assert.equal(followFor(0.22), 1); assert.equal(followFor(3), 1);
  for (let v = 0, was = 0; v < 0.3; v += 0.01) { const g = followFor(v); assert.ok(g >= was, 'never less for going quicker'); was = g; }
  for (const v of [0.1, 0.3, 0.8]) assert.ok(followFor(v) >= gainFor(v), 'it keeps nearer to the finger than a slider does');
});
