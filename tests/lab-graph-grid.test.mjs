// The render graph's grids (frontend/lab/engine/graph/grid.js, docs/design/EDITOR-ARCHITECTURE.md §0.2, §1.5): levels, the
// sensor grid on the X-Trans pattern, the picture grid, regions ↔ tiles, halos, reads beyond the frame, the Starfish block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../frontend/lab/engine/graph/grid.js';

const LAYOUT = '101121212010101121121101010212121101';   // demosaic.js's X-Trans layout
const colour = (x, y, [px, py]) => +LAYOUT[(((y + py) % 6) + 6) % 6 * 6 + (((x + px) % 6) + 6) % 6];

test('the constants: 240/48 sensor tiles on the pattern, 256/8 picture tiles, a Starfish block of 4 × 4 tiles is exactly one 1056 window', () => {
  assert.deepEqual([G.SENSOR_TILE, G.SENSOR_HALO, G.PICTURE_TILE, G.PICTURE_HALO, G.STARFISH_BLOCK], [240, 48, 256, 8, 4]);
  assert.equal(G.SENSOR_TILE % 6, 0); assert.equal(G.SENSOR_HALO % 6, 0);
  assert.equal(G.STARFISH_CORE, 960);
  assert.equal(G.STARFISH_WINDOW, 1056, '960 + 2 × 48');
  // the network's own context (nets' graph.txt: halo 36, window 1056) fits inside the 48 halo with the 6-pixel pattern snap neural.js may make
  assert.ok(G.SENSOR_HALO - 6 >= 36);
});

test('levels: L0 1, L1 1/3, L2 1/6, L3 1/12, L4 1/24; the X-E5 sensor is 7725, 2575, 1288, 644, 322 wide', () => {
  assert.deepEqual([...G.SCALE], [1, 3, 6, 12, 24]);
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => G.levelSize(7725, 5151, k)[0]), [7725, 2575, 1288, 644, 322]);
  assert.deepEqual(G.levelSize(7725, 5151, 1), [2575, 1717]);
  assert.deepEqual(G.toLevel({ x: 4, y: 5, w: 10, h: 1 }, 1), { x: 1, y: 1, w: 4, h: 1 }, 'rounded outward');
  assert.deepEqual(G.fromLevel({ x: 1, y: 2, w: 3, h: 4 }, 2), { x: 6, y: 12, w: 18, h: 24 });
});

test('levelFor: the coarsest level still at least as fine as the screen (A15 portrait L2, landscape or ≥ 1300 px L1, 34–99 % L0)', () => {
  assert.equal(G.levelFor(1), 0); assert.equal(G.levelFor(2), 0);
  assert.equal(G.levelFor(0.34), 0); assert.equal(G.levelFor(0.99), 0);
  assert.equal(G.levelFor(1 / 3), 1); assert.equal(G.levelFor(0.2), 1);
  assert.equal(G.levelFor(1080, 7725), 2, 'portrait: 1080 device px across a 7725 picture');
  assert.equal(G.levelFor(1300, 7725), 1, 'landscape: 1300 px');
  assert.equal(G.levelFor(500, 7725), 3); assert.equal(G.levelFor(100, 7725), 4); assert.equal(G.levelFor(0.001), 4);
});

test('sensor tiles start on the pattern\'s period for every phase; tiles cover a rectangle exactly, beyond the frame too', () => {
  for (let px = 0; px < 6; px++) for (let py = 0; py < 6; py++) {
    const [ox, oy] = G.sensorOrigin([px, py]);
    assert.equal((ox + px) % 6, 0); assert.equal((oy + py) % 6, 0);
    assert.ok(ox >= 0 && ox < 6 && oy >= 0 && oy < 6);
    const ts = G.sensorTiles({ x: 0, y: 0, w: 7725, h: 5151 }, [px, py]);
    for (const t of ts) { assert.equal(t.w, 240); assert.equal((((t.x + px) % 6) + 6) % 6, 0); assert.equal(colour(t.x, t.y, [px, py]), colour(ox, oy, [px, py])); }
    assert.equal(ts[0].i, ox > 0 ? -1 : 0, 'a tile before the origin where the frame starts before it');
    const cols = new Set(ts.map((t) => t.i)).size, rows = new Set(ts.map((t) => t.j)).size;
    assert.equal(cols, Math.ceil((7725 - ox) / 240) + (ox > 0 ? 1 : 0)); assert.equal(rows, Math.ceil((5151 - oy) / 240) + (oy > 0 ? 1 : 0));
  }
  const r = { x: 100, y: 300, w: 500, h: 17 }, ts = G.sensorTiles(r, [1, 2]);
  // every pixel of r is in exactly one tile; no tile misses r
  for (let y = r.y; y < r.y + r.h; y += 4) for (let x = r.x; x < r.x + r.w; x += 3) assert.equal(ts.filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h).length, 1);
  for (const t of ts) assert.ok(G.intersect(t, r));
  assert.deepEqual(G.tilesOf({ x: 0, y: 0, w: 0, h: 5 }, { size: 256, ox: 0, oy: 0 }), []);
  assert.deepEqual(G.pictureTiles({ x: -10, y: 250, w: 20, h: 10 }).map((t) => [t.i, t.j]), [[-1, 0], [0, 0], [-1, 1], [0, 1]], 'beyond the frame: negative tiles');
});

test('grids: sensor at L0 only (levels above are resident), picture at every level from (0, 0)', () => {
  assert.deepEqual(G.gridOf('sensor', 0, [1, 2]), { size: 240, ox: 5, oy: 4 });
  assert.equal(G.gridOf('sensor', 1, [1, 2]), null);
  assert.deepEqual(G.gridOf('picture', 3), { size: 256, ox: 0, oy: 0 });
  assert.equal(G.gridOf('whole', 0), null); assert.equal(G.gridOf('mask', 0), null);
  assert.equal(G.edgeOf('sensor', 0), 'pattern'); assert.equal(G.edgeOf('sensor', 1), 'clamp'); assert.equal(G.edgeOf('picture', 0), 'clamp');
});

test('beyond the sensor the mosaic is mirrored on its pattern: every folded read lands inside on the same colour, nearest the edge the pattern allows', () => {
  for (let px = 0; px < 6; px++) for (let py = 0; py < 6; py++) {
    const r = G.foldResidue([px, py]), W = 61, H = 47;
    for (let y = -60; y < H + 60; y++) for (let x = -60; x < W + 60; x++) {
      const fx = G.fold1(x, W, r[0]), fy = G.fold1(y, H, r[1]);
      assert.ok(fx >= 0 && fx < W && fy >= 0 && fy < H);
      assert.equal(colour(fx, fy, [px, py]), colour(x, y, [px, py]), `phase ${px},${py} at ${x},${y}`);
      if (x >= 0 && x < W) assert.equal(fx, x);
    }
    // a mirror about the edge pixel or one or two in: -1 lands within 0..5 of the edge, never beyond
    assert.ok(G.fold1(-1, W, r[0]) <= 5); assert.ok(G.fold1(W, W, r[0]) >= W - 6);
  }
  // clamp elsewhere
  assert.equal(G.fold1(-5, 10, -1), 0); assert.equal(G.fold1(12, 10, -1), 9); assert.equal(G.fold1(4, 10, -1), 4);
  // a frame smaller than the reach: the edge's 6 repeated, still on the pattern
  const r = G.foldResidue([3, 1]);
  for (let x = -40; x < 50; x++) { const f = G.fold1(x, 7, r[0]); assert.ok(f >= 0 && f < 7); assert.equal(colour(f, 0, [3, 1]), colour(x, 0, [3, 1])); }
});

test('foldedBounds: the in-frame rectangle every read of a rectangle lands on', () => {
  assert.deepEqual(G.foldedBounds({ x: 10, y: 10, w: 20, h: 20 }, 100, 100, [-1, -1]), { x: 10, y: 10, w: 20, h: 20 });
  assert.deepEqual(G.foldedBounds({ x: -8, y: 95, w: 20, h: 20 }, 100, 100, [-1, -1]), { x: 0, y: 95, w: 12, h: 5 });
  const r = G.foldResidue([0, 0]), b = G.foldedBounds({ x: -48, y: -48, w: 336, h: 336 }, 7725, 5151, r);
  assert.equal(b.x, 0); assert.ok(b.w >= 288 && b.w <= 336);
});

test('Starfish blocks: anchored on the grid\'s multiples of 4 tiles, never on what was asked; the X-E5 sensor is 9 × 6 blocks', () => {
  const g = G.gridOf('sensor', 0, [0, 0]);
  assert.deepEqual(G.blockOf({ i: 5, j: 3 }, 4), { bi: 1, bj: 0 });
  assert.deepEqual(G.blockOf({ i: -1, j: -1 }, 4), { bi: -1, bj: -1 });
  const { core, window } = G.blockRect(1, 0, 4, g, G.SENSOR_HALO);
  assert.deepEqual(core, { x: 960, y: 0, w: 960, h: 960 }); assert.equal(window.w, 1056); assert.equal(window.x, 912);
  const ts = G.tilesInFrame(7725, 5151, g), blocks = new Set(ts.map((t) => { const b = G.blockOf(t, 4); return `${b.bi},${b.bj}`; }));
  assert.equal(ts.length, 33 * 22); assert.equal(blocks.size, 9 * 6);
});

test('centre-out: what the eye lands on first; ties in reading order', () => {
  const ts = G.pictureTiles({ x: 0, y: 0, w: 768, h: 768 });
  const order = G.centreOut(ts, { x: 0, y: 0, w: 768, h: 768 }).map((t) => `${t.i},${t.j}`);
  assert.equal(order[0], '1,1'); assert.deepEqual(order.slice(1, 5).sort(), ['0,1', '1,0', '1,2', '2,1']);
});
