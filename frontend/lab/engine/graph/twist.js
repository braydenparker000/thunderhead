// @ts-check
// The camera matrix's own hue and saturation fix (docs/design/EDITOR-ARCHITECTURE.md §9.2): a photo with no profile is
// coloured by Adobe's ColorMatrix alone (graph/colour.js fallbackOf), a fit made for finding the white, not for
// rendering. Against the camera's JPEG (Provia/Standard, saturation 0) it turns bright blues and bluish near-whites
// towards purple and makes them too strong, and leaves warm colours a little weak; Adobe's and the camera makers' own
// profiles correct this with a HueSatMap. This is one: a hue shift and a saturation scale over linear ProPhoto's HSV
// hue, each a two-term Fourier series (smooth in hue, no band of its own), the shift held within ±12° and the scale
// within 0.8–1.25, the same at every saturation and brightness. One per calibration, keyed by the D65 matrix it was
// fitted for; a camera with none here gets the matrix alone.
//
// X-Trans V (X-E5, X-T5, X-H2, X-T50, X100VI, … share one Adobe matrix): fitted on the camera JPEGs of Provia files
// (one X-E5, one X-T5, one X100VI), checked on Provia files held out (two X-T5, one X-T50); measurements in
// docs/engineering/ENGINE-STATUS.md.

/** @type {Record<string, { hue: number[], sat: number[], ramp: boolean }>} the D65 ColorMatrix (4 places, joined) → the two
 * series' coefficients [a0, a1, b1, a2, b2, …] (hue in degrees, saturation as a log), and whether the scale fades to 1 at grey */
const FITS = {
};
const N = 90;   // hue points (DCP HueSatMaps use 90 too)
const LN = Math.log(1.25);

/** The table for a camera's D65 matrix, as a profile's `hsm` (hue × 2 saturations × 1 value), or null.
 * @param {ArrayLike<number> | null | undefined} d65 */
export function twistFor(d65) {
  if (!d65 || d65.length !== 9) return null;
  const p = FITS[Array.from(d65, (x) => Math.round(x * 1e4) / 1e4).join()];
  if (!p) return null;
  const series = (/** @type {number[]} */ q, /** @type {number} */ t) => q.reduce((v, c, j) => v + (j === 0 ? c : c * (j % 2 ? Math.cos : Math.sin)(((j + 1) >> 1) * t)), 0);
  const d = new Float32Array(N * 2 * 3);
  for (let i = 0; i < N; i++) {
    const t = (i / N) * 2 * Math.PI, dh = 12 * Math.tanh(series(p.hue, t) / 12), sc = Math.exp(LN * Math.tanh(series(p.sat, t) / LN));
    d.set([dh, p.ramp ? 1 : sc, 1, dh, sc, 1], i * 6);   // (saturation 0, then 1)
  }
  return { dims: [N, 2, 1], d1: d, d2: null, srgb: false };
}
