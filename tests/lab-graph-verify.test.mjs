// The graph end to end on synthetic nodes shaped like the real ones (graph/nodes/_test-nodes.js), on the CPU backend:
// every node is the same pixels whole or cut any way, on its own grid or at odd sizes and offsets, at every level, with
// the chain above it from the caches or made again for each piece (I2, seamCheck); the deliberate mistakes are caught
// and located (a pattern anchored on the rectangle asked for, a halo one pixel short, Starfish-like cells anchored on
// the rectangle); the 100 % view equals the export of the region (I1) and a develop that takes a shortcut for views is
// caught; thumbnail ≈ fitted ≈ export (I3); a request made again from nothing is identical (I5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { seamCheck, viewEqualsExport, levelsAgree, twice, deltaE, de2000 } from '../frontend/lab/engine/graph/verify.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20;
async function photoWith(nodes = {}, size = { w: 700, h: 500 }, phase = [1, 2]) {
  registerTestNodes(nodes);
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 1024 * MB, caps: { scratch: 96 * MB } }) });
  return openPhoto({ id: `v${Math.random()}`, kind: 'raf', ...size, phase }, { engine, sink: 't.output' });
}
const failed = (r) => r.cuts.filter((c) => !c.ok).map((c) => c.cut);

test('I2: every node of a correct chain is the same whole or cut any way (own grid, odd sizes and offsets), at the frame\'s edges too', async () => {
  const photo = await photoWith();
  for (const node of ['t.raw', 't.cfa', 't.blur', 't.block', 't.warp', 't.develop', 't.finish', 't.output']) {
    for (const rect of [{ x: 3, y: 5, w: 400, h: 300 }, { x: 0, y: 0, w: 700, h: 500 }]) {
      const r = await seamCheck(photo, node, rect, { edit: { gain: 3, sharp: 2 } });
      assert.ok(r.ok, `${node} ${JSON.stringify(rect)}: ${failed(r)}`);
      assert.equal(r.cuts.length, 6);
    }
  }
});

test('I2 deep: the whole chain made again for each piece agrees too (every halo in the chain is enough), at L0 and coarser levels', async () => {
  const photo = await photoWith();
  const r = await seamCheck(photo, 't.output', { x: 37, y: 11, w: 300, h: 260 }, { edit: { gain: 1 }, deep: true, cuts: [{ size: 97, ox: 5, oy: 29 }, { size: 256, ox: 0, oy: 0 }] });
  assert.ok(r.ok, String(failed(r)));
  for (const level of [1, 2]) {
    const s = await seamCheck(photo, 't.output', { x: 0, y: 0, w: level === 1 ? 234 : 117, h: level === 1 ? 167 : 84 }, { level, tier: 'preview', cuts: [{ size: 50, ox: 7, oy: 3 }] });
    assert.ok(s.ok, `level ${level}: ${failed(s)}`);
  }
});

test('I2 for the block-wise node (Starfish\'s shape): cells of 960 on the sensor grid, made 4 × 4 tiles at once, agree with any cut', async () => {
  const photo = await photoWith({}, { w: 2000, h: 1100 });
  const rect = { x: 800, y: 800, w: 400, h: 300 };   // across a cell's corner (cells start at 5 + 960 i, 4 + 960 j)
  const r = await seamCheck(photo, 't.block', rect, { tier: 'best', cuts: [{ size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }] });
  assert.ok(r.ok, String(failed(r)));
  const out = await seamCheck(photo, 't.output', rect, { tier: 'best', cuts: [{ size: 150, ox: 77, oy: 101 }] });
  assert.ok(out.ok, String(failed(out)));
});

test('caught: a pattern anchored on the rectangle asked for, not the sensor\'s phase; located to a piece and a pixel', async () => {
  const photo = await photoWith({ wrong: { anchor: true } });
  const r = await seamCheck(photo, 't.cfa', { x: 3, y: 5, w: 400, h: 300 });
  assert.equal(r.ok, false);
  const bad = r.cuts.find((c) => !c.ok);
  assert.ok(bad.first && bad.first.cell && bad.max > 0, 'the first piece that differs, where, and by how much');
  assert.ok(bad.first.x >= bad.first.cell.x && bad.first.x < bad.first.cell.x + bad.first.cell.w);
  const deep = await seamCheck(photo, 't.output', { x: 3, y: 5, w: 300, h: 200 }, { deep: true, cuts: [{ size: 97, ox: 5, oy: 29 }] });
  assert.equal(deep.ok, false, 'and seen through the whole chain');
});

test('caught: a halo one pixel short (the blur reads radius 2, declares 1)', async () => {
  const photo = await photoWith({ wrong: { halo: true } });
  const r = await seamCheck(photo, 't.blur', { x: 3, y: 5, w: 400, h: 300 });
  assert.equal(r.ok, false); assert.ok(failed(r).length >= 4, String(failed(r)));
  const deep = await seamCheck(photo, 't.output', { x: 3, y: 5, w: 300, h: 200 }, { deep: true, cuts: [{ size: 97, ox: 5, oy: 29 }] });
  assert.equal(deep.ok, false);
});

test('caught: Starfish-like cells anchored on the rectangle', async () => {
  const photo = await photoWith({ wrong: { block: true } }, { w: 2000, h: 1100 });
  const r = await seamCheck(photo, 't.block', { x: 800, y: 800, w: 400, h: 300 }, { tier: 'best', cuts: [{ size: 97, ox: 5, oy: 29 }] });
  assert.equal(r.ok, false);
});

test('I1: the 100 % view\'s develop output is the export\'s bit for bit; the 8-bit view within one level of the 16-bit export; a view shortcut is caught', async () => {
  const good = await photoWith();
  for (const tier of ['full', 'best']) {
    const r = await viewEqualsExport(good, { gain: 4, sharp: 2 }, { x: 10, y: 20, w: 300, h: 200 }, tier, { develop: 't.finish' });
    assert.ok(r.ok, JSON.stringify(r)); assert.ok(r.encoded.max <= 1);
  }
  const cheat = await photoWith({ cheat: true });
  const bad = await viewEqualsExport(cheat, { gain: 4 }, { x: 10, y: 20, w: 300, h: 200 }, 'full', { develop: 't.finish' });
  assert.equal(bad.ok, false); assert.equal(bad.develop.same, false); assert.ok(bad.develop.first);
});

test('I3: thumbnail ≈ fitted ≈ the export downsampled (mean ΔE2000 ≤ 1)', async () => {
  const photo = await photoWith();
  const r = await levelsAgree(photo, { gain: 2 }, { fitted: 1 });
  assert.ok(r.ok, JSON.stringify(r));
  for (const k of ['thumbFitted', 'thumbExport', 'fittedExport']) assert.ok(r[k].mean <= 1, k);
});

test('I5: a request made again from nothing is identical (dither hashed, nothing in order of arrival)', async () => {
  const photo = await photoWith();
  for (const tier of ['preview', 'full', 'best']) {
    const r = await twice(photo, { edit: { gain: 1 }, region: { x: 50, y: 40, w: 333, h: 222 }, level: 0, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    assert.ok(r.ok, tier);
  }
});

test('ΔE2000: the published test pairs (Sharma, Wu and Dalal 2005)', () => {
  const pairs = [[[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425], [[50, -1, 2], [50, 0, 0], 2.3669], [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373], [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441]];
  for (const [a, b, d] of pairs) assert.ok(Math.abs(de2000(a, b) - d) < 1e-4, `${a} ${b}`);
  assert.deepEqual(deltaE([10, 20, 30, 255], [10, 20, 30, 255]), { mean: 0, max: 0 });
});
