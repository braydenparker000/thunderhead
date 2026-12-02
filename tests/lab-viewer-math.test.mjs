// The viewer's geometry (frontend/lab/editor/ui/viewer/view-math.js; EDITOR-ARCHITECTURE.md §7.2): the transform other
// packages lay their overlays by, and `toPicture`, both ways exact at any zoom and shift; the zoom stops; a zoom about a
// point keeps that point still (anchor stability); synced panes (compare, survey) share centre and per cent; the
// minimap's box; the sensor rectangle the window shows; the double-tap rule; the wheel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../frontend/lab/editor/ui/viewer/view-math.js';

const near = (a, b, e = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} ≈ ${b}`);
/** A 40 MP picture fitted in a 412 × 600 window at dpr 2.625 (100 % = one sensor pixel a device pixel). */
const fitted = () => { const f = M.fit(412, 600, 7728, 5152), k = 2.625; return { f, full: f.fw / (f.w * k), k }; };

test('fit: a picture contained and centred', () => {
  const f = M.fit(412, 600, 7728, 5152);
  near(f.w, 412); near(f.h, 412 * 5152 / 7728); near(f.ox, 0); near(f.oy, (600 - f.h) / 2);
  const g = M.fit(412, 300, 5152, 7728);
  near(g.h, 300); near(g.ox, (412 - g.w) / 2);
});

test('toPicture and back: exact both ways at fit, zoomed, shifted, under an ancestor scale', () => {
  const { f, full } = fitted();
  for (const [z, tx, ty, s, left, top] of [[1, 0, 0, 1, 0, 52], [full, -900, -400, 1, 0, 52], [3.7, -123.4, -77.7, 0.85, 13, 40.5], [full * 4, -5000, -3000, 1.2, -7, 0]]) {
    const v = { z, tx, ty, f, full }, r = M.pictureRect(v, { left, top, s });
    for (const [u, w] of [[0, 0], [1, 1], [0.25, 0.75], [0.5, 0.5], [0.123456, 0.987654]]) {
      const c = M.toClient(r, u, w), back = M.toShown(r, c.x, c.y);
      near(back.u, u, 1e-12, 'u'); near(back.v, w, 1e-12, 'v');
    }
    // and the other way: a page point to shares and back
    for (const [x, y] of [[10, 90], [205.5, 333.25], [400, 640]]) { const p = M.toShown(r, x, y), c = M.toClient(r, p.u, p.v); near(c.x, x, 1e-9); near(c.y, y, 1e-9); }
    // the rectangle is the zoom's: the fitted photo's size times z, times the ancestor scale
    near(r.width, f.w * z * s, 1e-9); near(r.left, left + (f.ox + tx) * s, 1e-9);
  }
});

test('zoom stops: fit, fill, 50, 100, 200, 400 %, only those reachable; next and previous', () => {
  const { f, full } = fitted(), v = { z: 1, tx: 0, ty: 0, f, full, most: 4 * full };
  const s = M.stops(v).map((x) => x.id);
  assert.deepEqual(s, ['fit', 'fill', '50', '100', '200', '400']);
  near(M.stops(v).find((x) => x.id === '100').z, full);
  assert.equal(M.nextStop(v, 1).id, 'fill');
  assert.equal(M.nextStop({ ...v, z: full }, 1).id, '200');
  assert.equal(M.nextStop({ ...v, z: full }, -1).id, '50');
  assert.equal(M.nextStop({ ...v, z: 4 * full }, 1).id, '400');
  // a small picture: 100 % is below fit, so only fit (and fill) and what is above fit show
  const small = M.fit(412, 600, 600, 400), sf = small.fw / (small.w * 2.625);
  assert.deepEqual(M.stops({ z: 1, tx: 0, ty: 0, f: small, full: sf, most: 4 * sf }).map((x) => x.id).filter((x) => x === '50'), []);
  assert.equal(M.label({ z: 1, tx: 0, ty: 0, f, full }), 'Fit');
  assert.equal(M.label({ z: full, tx: 0, ty: 0, f, full }), '100 %');
  assert.equal(M.label({ z: full * 0.15, tx: 0, ty: 0, f, full }), '15 %');
});

test('a zoom about a point keeps that point of the picture under it (anchor stability)', () => {
  const { f, full } = fitted(), at = { x: 300, y: 210 };
  let v = { z: 1, tx: 0, ty: 0, f, full };
  for (const to of [1.7, full, full * 2, 2.2, full * 4]) {
    const before = { u: (at.x - f.ox - v.tx) / (f.w * v.z), v: (at.y - f.oy - v.ty) / (f.h * v.z) };
    const tx = at.x - f.ox - before.u * f.w * to, ty = at.y - f.oy - before.v * f.h * to;   // app/zoom.js zoomAt, unclamped
    v = { ...v, z: to, tx, ty };
    const after = { u: (at.x - f.ox - v.tx) / (f.w * v.z), v: (at.y - f.oy - v.ty) / (f.h * v.z) };
    near(after.u, before.u, 1e-12); near(after.v, before.v, 1e-12);
  }
});

test('centre, centred and inside: a view centred on a point says that point is its centre, and stays on the picture', () => {
  const { f, full } = fitted();
  for (const [u, w] of [[0.5, 0.5], [0.3, 0.7], [0.62, 0.41]]) {
    const c = M.centred(f, full, u, w), v = { ...c, f, full };
    const got = M.centre(v); near(got.u, u, 1e-12); near(got.v, w, 1e-12);
  }
  // past the edge, inside brings it back so the picture still covers the window
  const [tx, ty] = M.inside(f, full, 100, 100);
  assert.ok(tx <= -f.ox + 1e-9 && ty <= -f.oy + 1e-9);
  near(M.rubber(130, 100), 110);
});

test('synced panes: the same centre in shares and the same per cent of each picture', () => {
  const { f, full, k } = fitted();
  const v = { ...M.centred(f, full, 0.4, 0.6), f, full };
  // another photo of another size and shape, in a window of another size (side by side)
  const g = M.fit(206, 600, 6000, 4000), gfull = g.fw / (g.w * k), s = M.synced(v, g, gfull);
  near(s.z / gfull, M.percent(v), 1e-12, 'per cent');
  const c = M.centre({ ...s, f: g, full: gfull }); near(c.u, 0.4, 1e-9); near(c.v, 0.6, 1e-9);
  // the same picture in the same window: the very same transform (compare split: the panes line up pixel for pixel)
  const same = M.synced(v, f, full); near(same.z, v.z, 1e-12); near(same.tx, v.tx, 1e-9); near(same.ty, v.ty, 1e-9);
});

test('seen and region: the minimap box and the sensor rectangle the window shows', () => {
  const { f, full } = fitted();
  const fitV = { z: 1, tx: 0, ty: 0, f, full };
  assert.deepEqual(M.seen(fitV), { x: 0, y: 0, w: 1, h: 1 });
  const v = { ...M.centred(f, full, 0.5, 0.5), f, full }, s = M.seen(v), r = M.region(v);
  near(s.x + s.w / 2, 0.5, 1e-9); near(s.w, 412 / (f.w * full), 1e-9);
  // at 100 % the region is the window's device pixels in sensor pixels (412 × 2.625 across)
  assert.ok(Math.abs(r.w - 412 * 2.625) <= 2, `region ${r.w}`);
  assert.ok(r.X >= 0 && r.X + r.w <= f.fw && r.Y + r.h <= f.fh);
  assert.match(M.placed(f, 100, 50, 10, 20, 100, 50), /^translate\(.+px, .+px\) scale\(.+, .+\)$/);
});

test('double tap per ui.doubleTap: fit ⇄ 100 %, fit ⇄ 200 %, fit ⇄ where it was', () => {
  const { f, full } = fitted(), at = { z: 1, tx: 0, ty: 0, f, full, most: 4 * full };
  near(M.doubleTap(at, '100'), full); near(M.doubleTap(at, '200'), 2 * full);
  near(M.doubleTap(at, 'fit-toggle', 3.3), 3.3); near(M.doubleTap(at, 'fit-toggle', 0), full);
  near(M.doubleTap({ ...at, z: full }, '100'), 1);
  assert.ok(M.wheelFactor(-100, 0, false) > 1 && M.wheelFactor(100, 0, false) < 1 && M.wheelFactor(-10, 0, true) > M.wheelFactor(-10, 0, false));
});
