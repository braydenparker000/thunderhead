// @ts-check
// Black & white's Auto mix (docs/design/EDITOR-ARCHITECTURE.md §9.2, 2026-12-02): from the photo in colour, the eight
// sliders that keep its colour contrast as tonal contrast. Colours of different hue but the same lightness turn into the
// same grey under a plain conversion (a red flower on green leaves); Auto spreads the colours the photo holds apart.
//
// The maths: each pixel (a sample of the fitted frame) in Oklab is shared between the two hue bands either side of it
// exactly as the engine's B&W mix reads its sliders (graph/wgsl/extras.js `mono`: the mixer's hue centres, smoothstep
// between them, in full from chroma 0.1), giving each band its coverage and its mean lightness L. A band that holds at
// least 1 % of the photo takes part. Ranked by their L, the bands that take part are given targets spaced evenly over at
// least 0.35 of Oklab lightness about the photo's mean lightness (their own spread when that is wider), and each moves
// halfway from its own L to its target; its slider is the move in the engine's units (log2 of the lightness ratio, over
// how colourful the band's pixels are, a muted band counted as at least 0.35 so a dull photo is not pushed hard), held to ±60. With fewer than two bands in the photo every slider is 0 (the plain
// conversion). Pure: Node tests run it.

export const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
/** The bands' hue centres in Oklab, radians (grade.js HUES). */
const HUES = [0.510, 1.012, 1.917, 2.487, 3.400, 4.609, 5.236, 5.731];
const TAU = Math.PI * 2;
const lin = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const smooth = (/** @type {number} */ t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };

/** The two bands a hue (radians) lies between and how far towards the second. @param {number} h */
export function between(h) {
  let x = h; if (x < HUES[0]) x += TAU;
  let i = 7; for (let k = 0; k < 7; k++) if (x < HUES[k + 1]) { i = k; break; }
  const j = (i + 1) % 8, span = i === 7 ? HUES[0] + TAU - HUES[7] : HUES[j] - HUES[i];
  return { i, j, f: smooth((x - HUES[i]) / span) };
}

/** The Auto mix of a picture (display sRGB, RGBA bytes), as slider values by band (−60..60, whole numbers).
 * @param {ArrayLike<number>} data @param {number} [most] pixels looked at, at most @returns {Record<string, number>} */
export function autoMix(data, most = 40_000) {
  const n = Math.floor(data.length / 4), step = Math.max(1, Math.floor(n / most));
  const W = new Float64Array(8), S = new Float64Array(8), C = new Float64Array(8);
  let sumL = 0, count = 0;
  for (let p = 0; p < n; p += step) {
    const r = lin(data[p * 4] / 255), g = lin(data[p * 4 + 1] / 255), b = lin(data[p * 4 + 2] / 255);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    sumL += L; count++;
    const ch = Math.hypot(A, B);
    if (ch < 0.02) continue;
    const t = Math.min(1, ch / 0.1), { i, j, f } = between(Math.atan2(B, A));
    W[i] += (1 - f) * t; S[i] += (1 - f) * t * L; C[i] += 1 - f;
    W[j] += f * t; S[j] += f * t * L; C[j] += f;
  }
  const out = /** @type {Record<string, number>} */ (Object.fromEntries(BANDS.map((b) => [b, 0])));
  if (!count) return out;
  const mean = sumL / count;
  const live = [...W.keys()].filter((k) => C[k] / count >= 0.01 && W[k] > 0).map((k) => ({ k, L: S[k] / W[k], ramp: W[k] / C[k] }));
  if (live.length < 2) return out;
  live.sort((a, b) => a.L - b.L || a.k - b.k);
  const span = Math.max(0.35, live[live.length - 1].L - live[0].L);
  live.forEach((x, rank) => {
    const even = mean - span / 2 + (span * rank) / (live.length - 1), goal = Math.max(0.02, 0.5 * x.L + 0.5 * even);
    out[BANDS[x.k]] = Math.max(-60, Math.min(60, Math.round((100 * Math.log2(goal / Math.max(x.L, 0.02))) / Math.max(0.35, x.ramp))));
  });
  return out;
}
