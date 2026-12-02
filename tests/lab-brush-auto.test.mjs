// A brush's Auto mask (engine/brush-auto.js, brush.js `lay`; docs/design/EDITOR-ARCHITECTURE.md §9.2): a stroke begun
// on one colour and dragged across a border lays its dabs on that colour only, the border as soft as the guide's pixel;
// the same thing in light and shade counts as alike; a stroke without Auto, or with no guide, is laid whole; a stroke
// laid as it grows comes out as laid at once; a stroke begun on the other side keeps to that side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideOf, refAt, gate } from '../frontend/lab/engine/brush-auto.js';
import { lay } from '../frontend/lab/engine/brush.js';

/** A copy (RGBA, 0..65535) w × h: sky blue above the line y = h/2, brick red below, a shadow over the left third. */
const W = 300, H = 200;
const copy = () => {
  const d = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const shade = x < W / 3 ? 0.35 : 1, c = y < H / 2 ? [0.18, 0.32, 0.6] : [0.45, 0.16, 0.1];
    d.set([...c.map((v) => Math.round(v * shade * 65535)), 0], (y * W + x) * 4);
  }
  return { proxy: d, width: W, height: H };
};
const G = guideOf(copy(), (ux, uy) => [ux, uy], W, H);
const LW = 600, LH = 400;
const stroke = (/** @type {number[]} */ pts, auto = true) => ({ id: 1, r: 0.05, feather: 0.3, flow: 1, erase: false, pts, auto });
const mean = (/** @type {Uint16Array} */ d, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += d[y * LW + x] / 65535; n++; } return s / n; };

test('a stroke keeps to the colour it began on, light or shade; without Auto it is laid whole', () => {
  assert.equal(G.w, 1024); assert.equal(G.h, 683);
  // begun in the sky at the right, dragged down across the border and left into the shadow (mask units: x over the width)
  const pts = [0.8, 0.2, 0.8, 0.45, 0.5, 0.45, 0.2, 0.3];
  const d = new Uint16Array(LW * LH); lay(d, LW, LH, stroke(pts), 0, G);
  const sky = mean(d, 470, 110, 490, 130), red = mean(d, 470, 230, 490, 260), shade = mean(d, 110, 170, 130, 190);
  assert.ok(sky > 0.95, `the sky where it began is painted (${sky.toFixed(3)})`);
  assert.ok(red < 0.02, `the red below the border is not (${red.toFixed(3)})`);
  assert.ok(shade > 0.9, `the same sky in shadow is (${shade.toFixed(3)})`);
  const whole = new Uint16Array(LW * LH); lay(whole, LW, LH, stroke(pts, false), 0, G);
  assert.ok(mean(whole, 470, 230, 490, 260) > 0.95, 'without Auto the red is painted too');
  const none = new Uint16Array(LW * LH); lay(none, LW, LH, stroke(pts), 0, null);
  assert.deepEqual(none, whole, 'with no guide yet: laid whole');
  // grown point by point: the same as at once (the reference is the first dab's, whenever it is laid)
  const grown = new Uint16Array(LW * LH); for (let k = 0; k < pts.length / 2; k++) lay(grown, LW, LH, { ...stroke(pts.slice(0, k * 2 + 2)) }, k, G);
  assert.deepEqual(grown, d);
  // begun on the red: keeps to the red
  const r2 = new Uint16Array(LW * LH); lay(r2, LW, LH, stroke([0.8, 0.45, 0.8, 0.2]), 0, G);
  assert.ok(mean(r2, 470, 110, 490, 130) < 0.02 && mean(r2, 470, 270, 490, 280) > 0.95, 'the red, not the sky');
});

test('the gate: one at the reference, shut across the border, soft over about one guide pixel', () => {
  const ref = refAt(G, 0.5, 0.15, 0.02);
  assert.ok(gate(G, ref, 0.5, 0.15) > 0.999);
  assert.ok(gate(G, ref, 0.5, 0.5) < 0.001, 'the red');
  const border = H / 2 / W;   // the border in mask units
  const across = [-3, -1, 0, 1, 3].map((k) => gate(G, ref, 0.6, border + k / G.w));
  assert.ok(across[0] > 0.99 && across[4] < 0.01, `shut within three guide pixels: ${across.map((v) => v.toFixed(2))}`);
});
