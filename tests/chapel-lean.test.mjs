// The eye leaning to a still's foot in Evening Chapel (frontend/chapel/screen.js, chapel.js), without a browser. The
// owner writes on the book's page (2026-12-15: "the chat box be on the actual paper"); the keyboard then takes the
// screen's foot, where the writing line is, and the screen is wider than the filmed picture, which is cover-fitted:
// so the part of the picture on screen moves down to its foot, and the projection moves with it, so the ink on the
// page stays on the page. Checked: what the screen shader shows at each point of the screen is the picture's own
// point there, at every lean, and at the full lean the screen's foot is the picture's foot.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mat4, multiply, perspective, project, view } from '../frontend/chapel/math.js';
import { cover, lensShift } from '../frontend/chapel/screen.js';
import { SCREEN_VERT } from '../frontend/chapel/shaders.js';

const DEG = Math.PI / 180;
/** An invented still's camera: a little down and to the side, as the book's is. */
const EYE = [-2.6, 1.29, -0.04];
const Q = [-0.3766, 0.5985, 0.3766, 0.5985];
const VFOV = 39;
const ASPECT = 1080 / 2340;

/** Where a point is on the picture as filmed (t from its top, 0 to 1). @param {number[]} p */
function filmed(p) {
  const V = mat4();
  const P = mat4();
  const VP = mat4();
  view(V, EYE, Q);
  perspective(P, Math.tan((VFOV * DEG) / 2), ASPECT, 0.05, 60);
  multiply(VP, P, V);
  return { s: project(VP, p).x * 0.5 + 0.5, t: -project(VP, p).y * 0.5 + 0.5 };
}

/** Where the same point is drawn on a screen of the given size with the eye leaning by `lean` (as chapel.js draws a
 * still), and which point of the picture the screen shader shows there. @param {number[]} p @param {number} w
 * @param {number} h @param {number} lean */
function drawn(p, w, h, lean) {
  const [sx, sy] = cover(ASPECT, w / h);
  const shift = (lean * (1 - sy)) / 2;
  const V = mat4();
  const P = mat4();
  const VP = mat4();
  view(V, EYE, Q);
  perspective(P, Math.tan((VFOV * DEG) / 2) * Math.min(1, ASPECT / (w / h)), w / h, 0.05, 60);
  if (shift) lensShift(P, shift, sy);
  multiply(VP, P, V);
  const q = project(VP, p);
  // SCREEN_VERT: vUv = vec2(aPos.x, -aPos.y) * 0.5 * uScale + 0.5 + uShift
  return { y: (-q.y * 0.5 + 0.5) * h, shows: { s: q.x * 0.5 * sx + 0.5, t: -q.y * 0.5 * sy + 0.5 + shift } };
}

test('the screen shader moves the picture by the same shift the projection is moved by', () => {
  assert.match(SCREEN_VERT, /vUv = vec2\(aPos\.x, -aPos\.y\) \* 0\.5 \* uScale \+ 0\.5 \+ uShift;/);
});

test('leaning, the picture and what is drawn over it stay together, and the screen shows the picture\'s foot', () => {
  // the book's still on a phone (412 × 915) and with the keyboard up (412 × 520): the picture is cut top and foot
  const points = [
    [-2.9, 0.8, 0.0],
    [-2.7, 0.78, 0.02],
    [-3.02, 0.85, -0.04],
    [-2.8, 0.79, 0.2],
  ];
  for (const [w, h] of [
    [412, 915],
    [412, 520],
    [360, 460],
  ]) {
    for (const lean of [0, 0.4, 1]) {
      for (const p of points) {
        const want = filmed(p);
        const got = drawn(p, w, h, lean).shows;
        assert.ok(Math.abs(got.s - want.s) < 1e-4 && Math.abs(got.t - want.t) < 1e-4, `${w}x${h} lean ${lean}`);
      }
    }
  }
  // fully leaned with the keyboard up, the screen's foot is the picture's foot; with room to spare (no keyboard),
  // the lean does nothing
  const [, sy] = cover(ASPECT, 412 / 520);
  const footShown = -(-1) * 0.5 * sy + 0.5 + (1 - sy) / 2;
  assert.ok(Math.abs(footShown - 1) < 1e-9);
  const p = points[0];
  assert.equal(drawn(p, 412, 915, 1).y, drawn(p, 412, 915, 0).y);
  // and a point low on the picture (where the book's writing line is), out of sight under the keyboard without the
  // lean, is in sight with it
  const line = [-2.7, 0.78, 0.02];
  const low = filmed(line).t;
  assert.ok(low > 0.8, `the invented point is low on the picture (${low})`);
  assert.ok(drawn(line, 412, 520, 0).y > 520);
  const leaned = drawn(line, 412, 520, 1).y;
  assert.ok(leaned > 0 && leaned < 520, `in sight (${leaned})`);
});
