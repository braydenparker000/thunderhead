// Hot pixels at high ISO (impulse.js, Detail › Hot pixels: Auto) on a made-up X-Trans mosaic at ISO 6400's noise: defects of
// one site, and two or three raised sites of one colour side by side (what survived the old rule on an X-T4 at ISO 6400), go;
// stars (a Gaussian spot of 1.5 to 3 pixels across at half height, laid over every colour round it) and pure noise stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { impulses, impulseK } = await import('../frontend/lab/engine/impulse.js');

const CFA = '121101010212121101101121212010101121', W = 240, H = 240, BLACK = 1022, WHITE = 16383, RANGE = WHITE - BLACK;
const NOISE = { a: 0.00145, b: 3.28e-6 }, K = impulseK('auto', 6400), BG = 0.05;
const col = (/** @type {number} */ x, /** @type {number} */ y) => +CFA[(y % 6) * 6 + (x % 6)];
const sigma = (/** @type {number} */ x) => Math.sqrt(NOISE.a * x + NOISE.b);   // in shares of the range

/** A seeded normal deviate (mulberry32 and Box-Muller). @param {number} seed */
function normals(seed) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

/** The scene (shares of the range, before noise) and the mosaic recorded from it. */
function frame(seed = 1) {
  const scene = new Float64Array(W * H).fill(BG), stars = /** @type {{ x: number, y: number }[]} */ ([]), defects = /** @type {number[]} */ ([]);
  const lit = /** @type {Set<number>} */ (new Set());   // the sites a star lifts by more than twice the noise
  // stars: a spot whose share falls as exp(-4 ln2 r² / fwhm²), slightly coloured (each colour still lit), peaks 20 to 300 noise spreads
  const tint = [0.8, 1, 0.6];
  let n = 0;
  for (const fwhm of [1.5, 2, 3]) for (const peak of [20, 60, 300]) {
    const cx = 20 + (n % 5) * 44 + 0.3 * (n % 3), cy = 20 + Math.floor(n / 5) * 44 + 0.4 * (n % 2); n++;
    stars.push({ x: Math.round(cx), y: Math.round(cy) });
    for (let y = Math.floor(cy) - 6; y <= Math.ceil(cy) + 6; y++) for (let x = Math.floor(cx) - 6; x <= Math.ceil(cx) + 6; x++) {
      const r2 = (x - cx) ** 2 + (y - cy) ** 2, add = tint[col(x, y)] * peak * sigma(BG) * Math.exp((-4 * Math.LN2 * r2) / (fwhm * fwhm));
      scene[y * W + x] += add; if (add > 2 * sigma(BG)) lit.add(y * W + x);
    }
  }
  const rnd = normals(seed), m = new Uint16Array(W * H);
  for (let i = 0; i < W * H; i++) m[i] = Math.max(0, Math.min(65535, Math.round(BLACK + RANGE * (scene[i] + sigma(scene[i]) * rnd()))));
  // defects, in rows 120-220 (away from the stars): a lone site 8 spreads up; two greens side by side (8 and 6 up); three (8, 7, 6)
  const s = sigma(BG) * RANGE, lift = (/** @type {number} */ i, /** @type {number} */ by) => { m[i] = Math.round(BLACK + RANGE * BG + by * s); defects.push(i); };
  const greenPair = (/** @type {number} */ x0, /** @type {number} */ y0) => {   // the first green with a green to its right
    for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 6; x++) if (col(x, y) === 1 && col(x + 1, y) === 1) return [x, y];
    throw new Error('no green pair');
  };
  for (let q = 0; q < 6; q++) {
    const y = 130 + 15 * Math.floor(q / 3), x = 30 + 60 * (q % 3);
    lift(y * W + x, 8);   // a lone site, whatever its colour
    const [gx, gy] = greenPair(x + 20, y); lift(gy * W + gx, 8); lift(gy * W + gx + 1, 6);
    const [tx, ty] = greenPair(x + 35, y); lift(ty * W + tx, 8); lift(ty * W + tx + 1, 7);
    if (col(tx, ty + 1) === 1) lift((ty + 1) * W + tx, 6); else if (col(tx + 1, ty + 1) === 1) lift((ty + 1) * W + tx + 1, 6);
  }
  return { m, stars, defects, lit };
}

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
  assert.equal(hits(impulseK('auto', 6400)), defects.length);
  assert.ok(hits(impulseK('strong', 6400)) >= defects.length - 1);   // (Strong takes more noise too: a raised neighbour by chance can hide one)
});
