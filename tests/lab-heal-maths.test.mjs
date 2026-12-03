// Retouching's maths (frontend/lab/engine/heal.js), with no browser, on synthetic patches: the membrane reproduces a
// harmonic field from its ring exactly and ignores a sample that sits on something else; a healed spot takes its
// surroundings' tone and colour and the source's texture (what mend.js's rule does, evaluated here as the shader
// does); a brush stroke becomes discs that share one source and fit on the ring off the stroke; the passes' 32 places
// are never exceeded; the source is chosen off edges and off other spots' sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { membrane, spotRows, discs, layout, onStroke, placesOf, findSource, MOST, ROWS } from '../frontend/lab/engine/heal.js';
import { N } from '../frontend/lab/engine/lens.js';

const OUT = 1.2, basis = (t) => [1, OUT * Math.cos(t), OUT * Math.sin(t), OUT ** 2 * Math.cos(2 * t), OUT ** 2 * Math.sin(2 * t), OUT ** 3 * Math.cos(3 * t), OUT ** 3 * Math.sin(3 * t)];
const ring = Array.from({ length: 32 }, (_, k) => (k / 32) * 2 * Math.PI);

test('the membrane: a harmonic field up to the third order comes back from its ring; a stray sample is outvoted', () => {
  const f = [0.4, -0.3, 0.2, 0.15, -0.1, 0.05, -0.08], L = ring.map((t) => basis(t).reduce((s, v, i) => s + v * f[i], 0));
  const got = membrane(L, ring, ring.map(() => 1));
  got.forEach((v, i) => assert.ok(Math.abs(v - f[i]) < 2e-3, `coefficient ${i}: ${v} vs ${f[i]}`));
  // a level alone, half the ring left out (a stroke): the level still comes back, and nothing wild in the bends
  const half = membrane(ring.map(() => 0.7), ring, ring.map((_, k) => (k < 16 ? 1 : 0)));
  assert.ok(Math.abs(half[0] - 0.7) < 0.05 && half.slice(1).every((v) => Math.abs(v) < 0.2), String(half.map((v) => v.toFixed(3))));
  assert.deepEqual(membrane(L, ring, ring.map(() => 0)), [0, 0, 0, 0, 0, 0, 0], 'no samples: no change');
});

// a synthetic editing copy (RGBA16) and an identity geometry: mask units × W are sensor pixels, the copy a third of them
const W = 1200, H = 800, cw = 400, ch = 267, geo = { W, H, rot: 0, lens: new Float32Array(N * 4).fill(1) };
function copyOf(fn) { const p = new Uint16Array(cw * ch * 4); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const v = fn(x * 3 + 1, y * 3 + 1); p.set([...v, 0], (y * cw + x) * 4); } return { proxy: p, width: cw, height: ch }; }
/** What mend.js's `spot` does at sensor point (x, y) for colour c, from the rows: [weight, multiplier]. */
function mend(rows, i, x, y, c) {
  const b = 4 + i * ROWS * 4, cx = rows[b], cy = rows[b + 1], r = rows[b + 2], fe = rows[b + 3], ex = (x - cx) / r, ey = (y - cy) / r, t = Math.hypot(ex, ey);
  if (t >= 1) return [0, 1];
  const f = rows.subarray(b + 8 + c * 8, b + 12 + c * 8), h = rows.subarray(b + 12 + c * 8, b + 16 + c * 8), xx = ex * ex, yy = ey * ey;
  const stops = f[0] + f[1] * ex + f[2] * ey + f[3] * (xx - yy) + h[0] * 2 * ex * ey + h[1] * ex * (xx - 3 * yy) + h[2] * ey * (3 * xx - yy);
  const s = Math.min(1, Math.max(0, (t - (1 - fe)) / (1.0001 - (1 - fe)))), smooth = s * s * (3 - 2 * s);
  return [(1 - smooth) * rows[b + 6], 2 ** stops];
}

test('heal: the spot takes its surroundings\' tone and colour and the source\'s texture; clone takes the source as it is', () => {
  // warm, brighter on the left; the source region to the right is a cooler, darker place with a fine texture
  const base = (x, y) => [3000 + 4 * (600 - x) + 300 * Math.sin(x / 2.1) * Math.sin(y / 1.7) * (x > 700 ? 1 : 0), 2500 + 2 * (600 - x), 1800 + (x > 700 ? 600 : 0)];
  const img = copyOf((x, y) => base(x, y).map((v) => Math.max(0, v)));
  const spot = { x: 500 / W, y: 400 / W, r: 40 / W, sx: 800 / W, sy: 400 / W, tool: 'Heal', feather: 0.3, opacity: 1 };
  const rows = spotRows([spot], geo, img), off = [rows[8], rows[9]];
  assert.equal(rows[0], 1); assert.ok(Math.abs(off[0] - 300) <= 3 && off[0] % 6 === 0, `the way to the source, in whole patterns: ${off}`);
  let err = 0, tex = 0, n = 0, nt = 0;
  for (let y = 380; y <= 420; y += 2) for (let x = 480; x <= 520; x += 2) {
    const want = base(x, y), src = base(x + off[0], y + off[1]);
    for (let c = 0; c < 3; c++) {
      const [k, m] = mend(rows, 0, x, y, c), v = src[c] * m;
      if (k < 1) continue;
      // tone: the healed value against what surrounds the spot there (the left's gradient), less the texture's own swing
      const smooth = (c === 0 ? 3000 + 4 * (600 - x - off[0]) + 300 * 0 : src[c]) * m;
      err += Math.abs(Math.log2(smooth / want[c])); n++;
      if (c === 0) { tex += Math.abs(v - smooth) / smooth; nt++; }
    }
  }
  assert.ok(err / n < 0.05, `tone and colour within a twentieth of a stop on average: ${(err / n).toFixed(3)}`);
  assert.ok(tex / nt > 0.02, 'the source\'s texture comes across');
  const clone = spotRows([{ ...spot, tool: 'Clone' }], geo, img), [, m] = mend(clone, 0, 500, 400, 0);
  assert.equal(m, 1, 'clone: the source as it is');
});

test('a dark speck on the ring is left out of the fit', () => {
  const flat = (x, y) => [3000, 2600, 2000].map((v) => (Math.hypot(x - 548, y - 400) < 6 ? v * 0.2 : v));
  const img = copyOf(flat), spot = { x: 500 / W, y: 400 / W, r: 40 / W, sx: 700 / W, sy: 400 / W, tool: 'Heal', feather: 0.3, opacity: 1 };
  const rows = spotRows([spot], geo, img);
  for (let c = 0; c < 3; c++) { const [, m] = mend(rows, 0, 535, 400, c); assert.ok(Math.abs(Math.log2(m)) < 0.03, `colour ${c} near the speck: ${Math.log2(m).toFixed(3)} stops`); }
});

test('a brush stroke: discs along its path at most 0.8 radii apart, one source offset, the ring off the stroke; 32 places at most', () => {
  const s = { x: 0.2, y: 0.2, r: 0.01, sx: 0.3, sy: 0.2, tool: 'Heal', feather: 0.4, opacity: 0.5, path: [0.2, 0.2, 0.26, 0.2, 0.26, 0.23] };
  const d = discs(s);
  for (let i = 1; i < d.length; i++) assert.ok(Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1]) <= 0.0081, 'spaced at 0.8 r');
  assert.deepEqual(d[0], [0.2, 0.2]); assert.ok(Math.hypot(d[d.length - 1][0] - 0.26, d[d.length - 1][1] - 0.23) <= 0.25 * s.r + 1e-9, 'ends at its last point');
  assert.ok(onStroke(s, 0.23, 0.2) && !onStroke(s, 0.23, 0.215));
  const img = copyOf(() => [3000, 2600, 2000]), rows = spotRows([s], geo, img), n = rows[0];
  assert.equal(n, d.length); assert.equal(placesOf([s]), d.length);
  for (let k = 1; k < n; k++) assert.deepEqual([rows[4 + k * ROWS * 4 + 4], rows[4 + k * ROWS * 4 + 5]], [rows[8], rows[9]], 'one offset for the whole stroke');
  assert.ok(Math.abs(rows[10] - (1 - 0.5 ** (1 / 3))) < 1e-6, 'each disc\'s opacity so the overlaps read as the stroke\'s');
  const many = Array.from({ length: 12 }, (_, i) => ({ ...s, y: 0.05 + i * 0.02, path: [0.1, 0.05 + i * 0.02, 0.2, 0.05 + i * 0.02] }));
  assert.ok(layout(many).length <= MOST && spotRows(many, geo, img)[0] === MOST, 'never more than the passes carry');
});

test('the source is taken off an edge and off another spot\'s source', () => {
  // flat grey with a hard vertical edge at x = 700 (sensor px): to the right of the spot the edge lies in reach
  const img = copyOf((x) => (x > 700 && x < 760 ? [900, 900, 900] : [3000, 3000, 3000]));
  const s = { x: 620 / W, y: 400 / W, r: 25 / W };
  const [sx, sy] = findSource(s, geo, img), px = sx * W, py = sy * W;
  assert.ok(px + 25 < 700 || px - 25 > 760, `the source clear of the dark band: ${px.toFixed(0)}, ${py.toFixed(0)}`);
  const other = { x: 0.1, y: 0.1, r: s.r, sx, sy, tool: 'Heal', feather: 0.5, opacity: 1 };
  const [sx2, sy2] = findSource(s, geo, img, false, [other]);
  assert.ok(Math.hypot(sx2 - sx, sy2 - sy) > s.r, 'a second spot here takes another source');
});
