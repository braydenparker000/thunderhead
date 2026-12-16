// @ts-check
// How the chapel's candles live: each flame's brightness, height and sway over time, and from them the
// light each group of candles throws on the room (the render split the light into these groups, so the
// phone can turn each one up and down on its own). A flame and the light it gives come from the same
// numbers, so the wall brightens as its candle flares. Pure functions of time and a seed: no state, no
// randomness at run time, the same on every frame rate.

/** A smooth 1-D noise in [-1, 1]: cubic-interpolated random values at whole numbers. @param {number} x @param {number} seed */
export function noise1(x, seed) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (/** @type {number} */ n) => {
    let v = Math.imul((n + seed * 7919) | 0, 0x27d4eb2d) ^ 0x5bd1e995;
    v = Math.imul(v ^ (v >>> 15), 0x2c1b3c6d);
    v = Math.imul(v ^ (v >>> 12), 0x297a2d39);
    return ((v ^ (v >>> 15)) >>> 0) / 4294967295;
  };
  const u = f * f * (3 - 2 * f);
  return (h(i) * (1 - u) + h(i + 1) * u) * 2 - 1;
}

/** Now and then a draught catches a flame: 0 most of the time, rising to 1 for a second or two.
 * @param {number} t seconds @param {number} seed */
export function draught(t, seed) {
  const period = 23 + (seed % 7) * 3.1; // seconds between chances
  const k = Math.floor(t / period);
  const chance = (noise1(k * 1.37 + 0.5, seed + 101) + 1) / 2;
  if (chance < 0.55) return 0; // most chances pass by
  const x = (t - k * period) / 2.2; // a gust lasts about two seconds
  return x > 0 && x < 1 ? (Math.sin(Math.PI * x) ** 2 * (chance - 0.55)) / 0.45 : 0;
}

/**
 * One flame at time t: brightness (about 1, the render's), height (1 = as rendered) and the sway of its tip
 * (fractions of its width). `calm` (0..1) is how still the air is around it: a lantern's glass keeps the draught out.
 * @param {number} t seconds @param {number} seed @param {number} [calm]
 */
export function flame(t, seed, calm = 0) {
  const gust = draught(t, seed) * (1 - calm);
  const slow = noise1(t * 0.9, seed);
  const mid = noise1(t * 3.1, seed + 13);
  const fast = noise1(t * 9.7, seed + 29);
  const still = 1 - 0.6 * calm;
  return {
    bright: 1 + still * (0.035 * slow + 0.03 * mid + 0.018 * fast) + gust * (0.12 * fast - 0.05),
    height: 1 + still * (0.05 * slow + 0.045 * mid + 0.03 * fast) + gust * (0.25 * mid),
    sway: still * (0.1 * noise1(t * 1.7, seed + 41) + 0.05 * fast) + gust * 0.45 * noise1(t * 4.3, seed + 53),
  };
}

/**
 * The light of each group at time t, as a factor on the light the render gave it (1 = as rendered).
 * `groups` lists, per group, its sources: a flame seed and its share of the group's light; a source without
 * a seed is steady (an oil lamp's wick), one with `pulse` glows slowly (the red vigil lamp), and `twinkle`
 * marks the stars, which do not flicker as a whole (the shader twinkles each one).
 * @param {number} t
 * @param {{ sources: { seed?: number, share: number, calm?: number, pulse?: boolean }[], twinkle?: boolean }[]} groups
 * @param {Float32Array} [out]
 */
export function groupGains(t, groups, out = new Float32Array(groups.length)) {
  groups.forEach((g, k) => {
    if (g.twinkle) {
      out[k] = 1;
      return;
    }
    let sum = 0;
    for (const s of g.sources) {
      let v = 1;
      if (s.pulse && s.seed !== undefined) v = 1 + 0.06 * noise1(t * 0.35, s.seed) + 0.02 * noise1(t * 2.3, s.seed + 7);
      else if (s.seed !== undefined) v = flame(t, s.seed, s.calm ?? 0).bright;
      sum += s.share * v;
    }
    out[k] = sum;
  });
  return out;
}

/** The chapel's light groups, in the order the render's maps pack them (three RGB maps: `_a`, `_b`, `_c`), with
 * their sources: each candle a seed, shares by the render's light power (watts). */
export const GROUPS = (() => {
  const candles = (/** @type {number[]} */ seeds, /** @type {number[]} */ watts, calm = 0) => {
    const all = watts.reduce((a, b) => a + b, 0);
    return seeds.map((seed, i) => ({ seed, share: watts[i] / all, calm }));
  };
  return [
    { name: 'horos', sources: candles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], Array(12).fill(9)) },
    { name: 'north_l', sources: candles([13], [34]) },
    { name: 'north_r', sources: candles([14], [34]) },
    { name: 'organ', sources: candles([15, 16], [14, 14]) },
    // the sill candle, and the red vigil lamp beside it
    {
      name: 'sill',
      sources: [
        { seed: 17, share: 15 / 17.2 },
        { seed: 18, share: 2.2 / 17.2, pulse: true },
      ],
    },
    // the two lanterns by the doors and the cloister's beyond them: its lanterns down the walk and in the far walks
    // (all behind glass), and the two candles on prickets before the triptych, in the open air
    {
      name: 'south',
      sources: (() => {
        const lit = [
          ...candles([19, 20, 23, 24, 25, 26, 27, 28, 29, 30], [14, 14, 16, 13, 13, 11, 11, 9, 9, 9], 0.6),
          ...candles([31, 32], [10, 10]),
        ];
        // each list's shares are of its own watts: shared out again over all of them (119 W and 20 W)
        return lit.map((s, i) => ({ ...s, share: (s.share * (i < 10 ? 119 : 20)) / 139 }));
      })(),
    },
    // the desk candle, and the oil lamp's steady wick
    { name: 'desk', sources: [{ seed: 22, share: 10 / 22 }, { share: 12 / 22 }] },
    { name: 'sky', sources: [], twinkle: true },
  ];
})();

/** Each visible flame's seed, by the scene's flame name (the render's object names, less "_Flame"). */
export const FLAME_SEEDS = /** @type {Record<string, number>} */ ({
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Horos_Candle_${String(i).padStart(2, '0')}`, i + 1])),
  North_Candle_L: 13,
  North_Candle_R: 14,
  'Organ_SconceCandle_-1': 15,
  Organ_SconceCandle_1: 16,
  Sill_Candle: 17,
  South_LanternEast_Candle: 19,
  South_LanternWest_Candle: 20,
  West_DeskCandle: 22,
});
