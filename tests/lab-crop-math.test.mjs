// The Crop tab's maths (frontend/lab/editor/ui/layers/cropmath.js): aspect presets and typed ratios, the frame's handles
// with the ratio locked (it holds exactly and stays in the box), the output size as the export makes it (app/shown.js
// `outSize`), a drawn horizon as a straighten angle, and the guided keystone finding the Vertical that set two lines
// upright again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve(spec, ctx, next) { return /^\/(lab|th)\//.test(spec) ? next(pathToFileURL(new URL(`.${spec}`, FRONTEND).pathname).href, ctx) : next(spec, ctx); } });
const K = await import('../frontend/lab/editor/ui/layers/cropmath.js');
const { frame, NONE } = await import('../frontend/lab/engine/crop.js');
const { inverse, through } = await import('../frontend/lab/editor/ui/layers/coords.js');

test('ratios: presets, typed, swapped, Original as turned', () => {
  assert.deepEqual(K.parseRatio('7:5'), [7, 5]); assert.deepEqual(K.parseRatio(' 65 x 24 '), [65, 24]); assert.equal(K.parseRatio('0:3'), null); assert.equal(K.parseRatio('abc'), null);
  assert.equal(K.ratioOf('Free', false, 3, 2), null);
  assert.equal(K.ratioOf('3:2', false, 3, 2), 1.5); assert.equal(K.ratioOf('3:2', true, 3, 2), 2 / 3);
  assert.equal(K.ratioOf('Original', false, 5151, 7725), 5151 / 7725); assert.equal(K.ratioOf('Original', true, 7725, 5151), 5151 / 7725);
  assert.equal(K.ratioOf('9:16', false, 1, 1), 9 / 16);
});
test('a locked handle keeps the ratio exactly and the frame inside the box; free handles move only their sides', () => {
  const bw = 7725, bh = 5151, r0 = K.fit(4 / 5, bw, bh);
  assert.ok(Math.abs(r0.w / r0.h - 0.8) < 1e-12);
  for (const [fx, fy, dx, dy] of [[1, 1, 400, -50], [0, 0, -900, -300], [0.5, 0, 0, -2000], [1, 0.5, 5000, 0], [0, 1, 300, 800]]) {
    const r = K.resize(r0, fx, fy, dx, dy, 0.8, bw, bh);
    assert.ok(Math.abs(r.w / r.h - 0.8) < 1e-9, `ratio after ${fx},${fy}`);
    assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= bw + 1e-6 && r.y + r.h <= bh + 1e-6, `inside after ${fx},${fy}`);
  }
  const f = K.resize(r0, 1, 0.5, 100, 0, null, bw, bh);
  assert.equal(f.x, r0.x); assert.equal(f.y, r0.y); assert.equal(f.h, r0.h); assert.ok(Math.abs(f.w - (r0.w + 100)) < 1e-9);
  const m = K.move(r0, 1e5, -1e5, bw, bh); assert.equal(m.x, bw - r0.w); assert.equal(m.y, 0);
});
test('shares, the output size and its whole editing-copy pixels', () => {
  assert.equal(K.shares({ x: 0, y: 0, w: 300, h: 200 }, 300, 200), null);
  const c = { ...NONE, rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, [w, h] = K.outSize(c, 7725, 5151);
  assert.equal(w % 3, 0); assert.equal(h % 3, 0); assert.ok(Math.abs(w - 7725 * 0.5) <= 3 && Math.abs(h - 5151 * 0.5) <= 3);
  assert.deepEqual(K.outSize(null, 7725, 5151), [7725, 5151]);
  const q = { ...NONE, quarter: 1 }, [w2, h2] = K.outSize(q, 7725, 5151); assert.ok(h2 > w2, 'a quarter turn stands it up');
});
test('a horizon drawn on the photo levels it; near upright it stands it up', () => {
  assert.equal(K.horizon([0, 100], [400, 107], 0), -1);
  assert.ok(Math.abs(K.horizon([0, 100], [400, 107], 2) - 1) < 0.01);
  assert.ok(Math.abs(K.horizon([100, 0], [93, 400], 0) - -1) < 0.01, 'a near-vertical line');
  assert.equal(K.horizon([0, 0], [100, 100], 30), -15, 'held within ±45');
});
test('guided keystone finds the Vertical that sets two converging lines upright again', () => {
  const uw = 6000, uh = 4000, truth = { ...NONE, vertical: 22, angle: 0 };
  // two lines that stand upright in the box under `truth`, as they were in the picture (box → picture)
  const h = frame(truth, uw, uh).h, line = (x) => [through(h, x, 600), through(h, x, 3400)];
  const r = K.guided([line(1500), line(4500)], { ...NONE }, uw, uh);
  assert.ok(Math.abs(r.crop.vertical - 22) < 1, `vertical ${r.crop.vertical}`); assert.ok(Math.abs(r.crop.angle) < 0.5, `angle ${r.crop.angle}`); assert.ok(r.off < 0.3, `off ${r.off}`);
  void inverse;
});
