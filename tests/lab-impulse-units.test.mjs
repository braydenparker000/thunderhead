// Hot pixels at high ISO (impulse.js, Detail › Hot pixels: Auto) on a made-up X-Trans mosaic at ISO 6400's noise: defects of
// one site, and two or three raised sites of one colour side by side (what survived the old rule on an X-T4 at ISO 6400), go;
// stars (a Gaussian spot of 1.5 to 3 pixels across at half height, laid over every colour round it) and pure noise stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { impulses, impulseK } = await import('../frontend/lab/engine/impulse.js');

import { CFA, W, H, BLACK, WHITE, RANGE, NOISE, BG, sigma, frame } from './helpers/impulse-frame.mjs';

const K = impulseK('auto', 6400);

test('Auto at ISO 6400: lone and clustered same-colour defects go, held to a neighbour\'s level', () => {
  const { m, defects } = frame(), list = impulses(m, W, H, CFA, BLACK, WHITE, NOISE, K), got = new Map();
  for (let q = 0; q < list.length; q += 2) got.set(list[q], list[q + 1]);
  const s = sigma(BG) * RANGE, bg = BLACK + RANGE * BG;
  for (const i of defects) {
    assert.ok(got.has(i), `defect at ${i % W},${Math.floor(i / W)} left (${m[i]}, background ${bg.toFixed(0)})`);
    assert.ok(Math.abs(/** @type {number} */ (got.get(i)) - bg) < 3.5 * s, `defect at ${i % W},${Math.floor(i / W)} held to ${got.get(i)}`);
  }
});

test('Auto at ISO 6400: stars of 1.5-3 pixels across, 20 to 300 noise spreads bright, keep every site they light; noise only its tails', () => {
  for (const seed of [2, 4, 5]) {
    const { m, defects, lit } = frame(seed), list = impulses(m, W, H, CFA, BLACK, WHITE, NOISE, K), bad = new Set(defects);
    let noise = 0;
    for (let q = 0; q < list.length; q += 2) {
      const x = list[q] % W, y = Math.floor(list[q] / W);
      assert.ok(!lit.has(list[q]), `seed ${seed}: a star's site at ${x},${y} was changed (${m[list[q]]} to ${list[q + 1]})`);
      if (y >= 120 && !bad.has(list[q])) noise++;
    }
    // on pure noise (rows 120 on, the defects aside) the far tails change, each held to a neighbour of its own colour (as
    // before 2026-12-03: 1.4 % at k 1.5)
    const share = noise / ((H - 122) * (W - 4));
    assert.ok(share < 0.02, `seed ${seed}: noise sites changed: ${(share * 100).toFixed(3)} %`);
  }
});

test('the same frame under ISO 1600 (Auto off) changes nothing; Strong takes the defects too (another seed)', () => {
  const { m, defects } = frame(3);
  assert.equal(impulses(m, W, H, CFA, BLACK, WHITE, NOISE, impulseK('auto', 800)).length, 0);
  const hits = (/** @type {number} */ k) => { const l = impulses(m, W, H, CFA, BLACK, WHITE, NOISE, k), got = new Set(); for (let q = 0; q < l.length; q += 2) got.add(l[q]); return defects.filter((i) => got.has(i)).length; };
  // (1.3 % of defects stay on 30 such frames: a defect whose other-colour neighbours the noise happens to lift reads as light)
  assert.ok(hits(impulseK('auto', 6400)) >= defects.length - 1);
  assert.ok(hits(impulseK('strong', 6400)) >= defects.length - 2);
});

test('a band at a time (as the sensor is uploaded: graph/nodes/raw.js) changes exactly the sites the whole mosaic\'s pass does', () => {
  const { m } = frame(3), whole = [...impulses(m, W, H, CFA, BLACK, WHITE, NOISE, K)];
  assert.ok(whole.length > 0, 'the frame has defects');
  for (const band of [64, 2, 50]) {
    const got = [];
    for (let y = 0; y < H; y += band) got.push(...impulses(m, W, H, CFA, BLACK, WHITE, NOISE, K, y, Math.min(H, y + band)));
    assert.deepEqual(got, whole, `bands of ${band} rows`);
  }
});
