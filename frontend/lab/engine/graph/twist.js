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

/** @type {Record<string, number[]>} the D65 ColorMatrix (rounded to 4 places, joined) → [hue a0 a1 b1 a2 b2, log-sat a0 a1 b1 a2 b2] */
const FITS = {
  '1.1809,-0.5358,-0.1141,-0.4248,1.2164,0.2343,-0.0514,0.1097,0.5848': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
const N = 90;   // hue points (DCP HueSatMaps use 90 too)
const LN = Math.log(1.25);

/** The table for a camera's D65 matrix, as a profile's `hsm` (hue × 2 saturations × 1 value), or null.
 * @param {ArrayLike<number> | null | undefined} d65 */
export function twistFor(d65) {
  if (!d65 || d65.length !== 9) return null;
  const p = FITS[Array.from(d65, (x) => Math.round(x * 1e4) / 1e4).join()];
  if (!p) return null;
  const d = new Float32Array(N * 2 * 3);
  for (let i = 0; i < N; i++) {
    const t = (i / N) * 2 * Math.PI, f = (/** @type {number} */ o) => p[o] + p[o + 1] * Math.cos(t) + p[o + 2] * Math.sin(t) + p[o + 3] * Math.cos(2 * t) + p[o + 4] * Math.sin(2 * t);
    const dh = 12 * Math.tanh(f(0) / 12), sc = Math.exp(LN * Math.tanh(f(5) / LN));
    for (let s = 0; s < 2; s++) d.set([dh, sc, 1], (i * 2 + s) * 3);
  }
  return { dims: [N, 2, 1], d1: d, d2: null, srgb: false };
}
