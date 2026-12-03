// A made-up X-Trans frame at ISO 6400's noise for the hot-pixel tests (impulse.js): stars and defects on a flat background.
export const CFA = '121101010212121101101121212010101121', W = 240, H = 240, BLACK = 1022, WHITE = 16383, RANGE = WHITE - BLACK;
export const NOISE = { a: 0.00145, b: 3.28e-6 }, BG = 0.05;
export const col = (/** @type {number} */ x, /** @type {number} */ y) => +CFA[(y % 6) * 6 + (x % 6)];
export const sigma = (/** @type {number} */ x) => Math.sqrt(NOISE.a * x + NOISE.b);   // in shares of the range

/** A seeded normal deviate (mulberry32 and Box-Muller). @param {number} seed */
function normals(seed) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

/** The scene (shares of the range, before noise) and the mosaic recorded from it. */
export function frame(seed = 1) {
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

