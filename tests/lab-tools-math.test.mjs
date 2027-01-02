// The editor tools' maths (frontend/photos/ui/controls, ui/tools; docs/design/EDITOR-ARCHITECTURE.md §4.3, §6): the
// colour editor's range membership (hue span, smoothness, greys belong to no range), the curve editor's cubic (the same
// as the engine's, so the drawn curve is the rendered one) and its point edits, and the slider's numbers (log kelvin,
// steps, typed values, the fine factor away from the row). Pure: no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toOklab, hueOf, hueDistance, spanOf, rangeWeight, rangeFor, GREY } from '../frontend/photos/ui/tools/color-math.js';
import { tangents, through, addPoint, movePoint, removePoint, isLinear, PRESETS } from '../frontend/photos/ui/controls/curve.js';
import { tangents as engineTangents, through as engineThrough } from '../frontend/lab/engine/grade.js';
import { mapping, awayFactor, followFor } from '../frontend/photos/ui/controls/slider.js';
import { onStep, parseTyped, places } from '../frontend/photos/ui/controls/h.js';
import { tintAt, placeOf } from '../frontend/photos/ui/controls/wheel.js';

test('hue distance wraps and a range opens with its width', () => {
  assert.equal(hueDistance(350, 10), 20);
  assert.equal(hueDistance(10, 190), 180);
  assert.equal(spanOf(0), 6); assert.equal(spanOf(100), 96); assert.equal(spanOf(150), 96);
});

test('a picked colour is fully in its own range; far hues and greys are out', () => {
  const r = rangeFor([0.85, 0.35, 0.2], 'R1');   // an orange
  const [, a, b] = toOklab([0.85, 0.35, 0.2]);
  assert.ok(Math.abs(rangeWeight(r, a, b) - 1) < 1e-9);
  const [, ba, bb] = toOklab([0.2, 0.35, 0.85]);   // blue: opposite
  assert.equal(rangeWeight(r, ba, bb), 0);
  assert.equal(rangeWeight(r, 0, 0), 0, 'grey belongs to no range');
  assert.equal(rangeWeight(r, GREY * 0.5 * Math.cos(Math.atan2(r.center[1], r.center[0])), GREY * 0.5 * Math.sin(Math.atan2(r.center[1], r.center[0]))), 0);
});

test('smoothness turns the cut into a fade, and width moves where the fade ends', () => {
  const center = [Math.cos(0.5) * 0.1, Math.sin(0.5) * 0.1], h0 = hueOf(center[0], center[1]);
  const at = (/** @type {number} */ deg, /** @type {any} */ r) => { const t = ((h0 + deg) * Math.PI) / 180; return rangeWeight(r, Math.cos(t) * 0.1, Math.sin(t) * 0.1); };
  const hard = { center, width: 30, smooth: 0 }, soft = { center, width: 30, smooth: 100 }, span = spanOf(30);
  assert.equal(at(span - 1, hard), 1, 'no smoothness: in up to the edge');
  assert.equal(at(span + 1, hard), 0);
  assert.ok(at(span / 2, soft) > 0 && at(span / 2, soft) < 1, 'full smoothness: fading inside the span');
  let last = 1;
  for (let d = 0; d <= span; d += 2) { const w = at(d, soft); assert.ok(w <= last + 1e-12, 'never rises away from the centre'); last = w; }
  assert.ok(at(40, { center, width: 60, smooth: 50 }) > at(40, { center, width: 20, smooth: 50 }), 'a wider range takes more');
});

test('the curve is the engine’s monotone cubic', () => {
  for (const pts of Object.values(PRESETS)) {
    assert.deepEqual(tangents(pts), engineTangents(pts));
    for (let x = 0; x <= 1; x += 0.05) assert.equal(through(pts, x), engineThrough(pts, x));
  }
});

test('points are added on the curve, kept apart and in order; an end moves in as on a camera’s curve, and stays', () => {
  const [p1, i] = addPoint([[0, 0], [1, 1]], 0.5);
  assert.equal(i, 1); assert.deepEqual(p1[1], [0.5, 0.5]);
  assert.equal(addPoint(p1, 0.505)[1], -1, 'too near another');
  const moved = movePoint(p1, 1, 2, 0.7);
  assert.ok(moved[1][0] < 1 && moved[1][0] > 0.5 && moved[1][1] === 0.7, 'held between its neighbours');
  assert.deepEqual(movePoint(p1, 0, 0.2, 0.1)[0], [0.2, 0.1], 'the dark end goes in: what is darker is black');
  const in2 = movePoint(p1, 0, 0.9, 0)[0][0]; assert.ok(in2 > 0.4 && in2 < 0.5, 'not past its neighbour');
  assert.equal(movePoint(p1, 2, 1.4, 1)[2][0], 1, 'nor off the square');
  assert.ok(!isLinear([[0.1, 0.1], [1, 1]]) && !isLinear([[0, 0], [0.9, 0.9]]), 'an end that moved in cuts tones, though it stands on the line');
  assert.deepEqual(removePoint(p1, 0), p1); assert.deepEqual(removePoint(p1, 1), [[0, 0], [1, 1]]);
  assert.ok(isLinear(null) && isLinear([[0, 0], [1, 1]]) && !isLinear(PRESETS.Film));
});

test('the slider’s numbers: kelvin on a log scale, steps, typed values, slowing away from the row', () => {
  const k = mapping({ id: 'wb.temp', label: 'Temp', min: 1000, max: 50000, step: 50, def: 5500, unit: 'K' }, 'log');
  assert.ok(Math.abs(k.pos(5500) - Math.log(5.5) / Math.log(50)) < 1e-12);
  assert.ok(Math.abs(k.val(k.pos(7300)) - 7300) < 1e-6);
  const lin = mapping({ id: 'x', label: 'x', min: -100, max: 100, step: 1, def: 0 }, 'linear');
  assert.equal(lin.pos(0), 0.5); assert.equal(lin.val(1), 100);
  assert.equal(onStep(0.30000000000000004, 0.01), 0.3); assert.equal(onStep(5510, 50, 1000), 5500); assert.equal(places(0.01), 2);
  assert.equal(parseTyped('+0.35'), 0.35); assert.equal(parseTyped('−12'), -12); assert.equal(parseTyped('5,500 K'), 5500); assert.equal(parseTyped('0,5'), 0.5);
  assert.equal(parseTyped('42%'), 42); assert.ok(Number.isNaN(parseTyped('abc')));
  assert.deepEqual([awayFactor(0), awayFactor(80), awayFactor(150), awayFactor(400)], [1, 0.5, 0.25, 0.1]);
});

test('the wheel: a place is a hue and a saturation, and back', () => {
  const p = placeOf(120, 50, 80), t = tintAt(p.x, p.y, 80);
  assert.deepEqual(t, { h: 120, s: 50 });
  assert.deepEqual(tintAt(500, 0, 80), { h: 0, s: 100 });
});
