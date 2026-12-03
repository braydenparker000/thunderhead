// Geometry (WP3, docs/design/EDITOR-ARCHITECTURE.md §2.2 geometry, §6 Keystone aspect): the keystone's Aspect is one more
// factor of the crop's homography (crop.js `back`), composed with straighten, quarter turns, flips, Vertical, Horizontal,
// Scale and the lens (warp.js). Everything that maps coordinates stays exact: mask units ↔ the picture as shown (local.js
// toMask/fromMask: masks, brush strokes and heal spots stay glued to the picture), and mask units agree with where the
// warp takes a pixel from (warp.js toSensor, before the lens). The crop always covers its frame (no empty corners), and
// `inscribed` gives the Crop tab the largest frame of a ratio that needs no enlargement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frame, inscribed, NONE } from '../frontend/lab/engine/crop.js';
import { geometry, toSensor } from '../frontend/lab/engine/warp.js';
import { fromMask, through, toMask } from '../frontend/lab/engine/local.js';

const META = { fullWidth: 7725, fullHeight: 5151, width: 2575, height: 1717, orientation: 'Horizontal', lens: null };
const CROPS = [
  { ...NONE, keystoneAspect: 40 },
  { ...NONE, keystoneAspect: -60, vertical: 25, horizontal: -10 },
  { quarter: 1, flipH: true, flipV: false, angle: 6.5, vertical: -20, horizontal: 15, scale: 12, rect: { x: 0.1, y: 0.05, w: 0.8, h: 0.85 }, aspect: 'Free', portrait: false, keystoneAspect: 75 },
  { quarter: 3, flipH: false, flipV: true, angle: -11, vertical: 40, horizontal: 0, scale: -30, rect: null, aspect: 'Original', portrait: false, keystoneAspect: -100 },
];
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);

test('Aspect at 0 is no change at all; at ± it stretches, and the crop still covers its frame', () => {
  const a = frame({ ...NONE, vertical: 20 }, 7725, 5151), b = frame({ ...NONE, vertical: 20, keystoneAspect: 0 }, 7725, 5151);
  assert.deepEqual(a, b);
  const s = frame({ ...NONE, keystoneAspect: 50 }, 7725, 5151);
  assert.ok(s.mag > 1.05, `stretching across needs an enlargement to cover: ${s.mag}`);
  for (const c of CROPS) {
    const f = frame(c, 7725, 5151), b2 = f.h;
    for (const [x, y] of [[f.rect.x, f.rect.y], [f.rect.x + f.rect.w, f.rect.y], [f.rect.x, f.rect.y + f.rect.h], [f.rect.x + f.rect.w, f.rect.y + f.rect.h]]) {
      const q = b2[6] * x + b2[7] * y + b2[8], px = (b2[0] * x + b2[1] * y + b2[2]) / q, py = (b2[3] * x + b2[4] * y + b2[5]) / q;
      assert.ok(px >= -0.6 && px <= 7725.6 && py >= -0.6 && py <= 5151.6, `corner covered: ${px}, ${py}`);
    }
  }
});

test('mask units round-trip and agree with the warp, through every crop with Aspect', () => {
  for (const c of CROPS) {
    const g = geometry(META, { crop: c }), to = toMask(g), from = fromMask(g), uw = g.rot % 2 ? g.H : g.W;
    for (const [u, v] of [[0.1, 0.1], [0.5, 0.5], [0.9, 0.3], [0.25, 0.8]]) {
      const m = through(to, u, v), back = through(from, ...m);
      near(back[0], u, 1e-9, 'u back'); near(back[1], v, 1e-9, 'v back');
      const s = toSensor(g, u * g.ow, v * g.oh);   // the lens is none here: the sensor point is the upright point
      near(m[0] * uw, s[0], 1e-6, 'x by the warp'); near(m[1] * uw, s[1], 1e-6, 'y by the warp');
    }
  }
});

test('inscribed: the largest frame of a ratio with no empty corner', () => {
  for (const c of CROPS) for (const ratio of [undefined, 1, 3 / 2]) {
    const r = inscribed(c, 7725, 5151, ratio), f = frame({ ...c, rect: r, scale: Math.max(0, c.scale) }, 7725, 5151);
    assert.ok(r.w > 0.2 && r.h > 0.2, JSON.stringify(r));
    const allowed = Math.max(1, 1 + c.scale / 200) + 1e-6;   // Scale's own enlargement is the owner's
    assert.ok(f.cover <= allowed, `no enlargement needed beyond Scale: ${f.cover}`);
    const bigger = frame({ ...c, rect: { x: r.x - r.w * 0.02, y: r.y - r.h * 0.02, w: r.w * 1.04, h: r.h * 1.04 }, scale: Math.max(0, c.scale) }, 7725, 5151);
    assert.ok(bigger.cover > allowed || r.w > 0.999 || r.h > 0.999, 'and it is the largest (or the whole box one way)');
  }
});
