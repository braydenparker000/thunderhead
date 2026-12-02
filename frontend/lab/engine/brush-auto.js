// @ts-check
// A brush's Auto mask (docs/design/EDITOR-ARCHITECTURE.md §9.2, 2026-12-02; Lightroom's and Capture One's Auto Mask): a
// stroke painted with Auto on lays its dabs only where the picture is like the place the stroke began, so a stroke along
// a sky stops at the roofline and one over a face stops at the hair. Pure: brush.js `lay` asks it, Node tests run it.
//
// The guide: the photo's editing copy before any edit (the decoder's copy, camera colour balanced by the shot's white,
// linear), drawn in the masks' own units (the upright, uncropped picture: through the lens's geometry and the quarter
// turns, warp.js `fromUpright`) at GUIDE pixels on the long side, each guide pixel the mean of the copy's pixels under it.
// Kept as Oklab lightness L and colour as a share of it (a/L, b/L: local.js `toneOf`'s), so the same thing in light and
// shade reads as one colour. A stroke's reference is the guide's mean over the middle of its first dab (half its radius).
// A dab's weight at a pixel is multiplied by the gate there: distance d = hypot(DL·ln(L/Lr), Δa', Δb') (lightness as a
// ratio: a stop and a half of shade on the same thing is still near), gate = 1 − smoothstep(NEAR, FAR, d). Read between the guide's pixels, so the edge it draws is as soft as one of them.
// Because the guide is the photo as shot (no edit reaches it), a stroke is laid again the same after any tone or colour edit.

/** The guide's longer side, pixels. */
export const GUIDE = 1024;
/** How much a step of lightness counts against one of colour; where the gate starts to close and where it is shut. */
export const DL = 0.2, NEAR = 0.06, FAR = 0.14;

/** @typedef {{ w: number, h: number, L: Float32Array, a: Float32Array, b: Float32Array }} Guide */

/** linear RGB (balanced camera colour, read as linear sRGB primaries: near enough for "alike") to [L, a/L, b/L]. @param {number} r @param {number} g @param {number} b */
export function tone(r, g, b) {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)), m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)), s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, q = Math.max(L, 1e-3);
  return [L, A / q, B / q];
}

/** The guide from the editing copy. `toCopy(ux, uy)`: a point of the upright picture (its pixels, `uw` × `uh`) to the
 * copy's pixels. @param {{ proxy: Uint16Array, width: number, height: number }} copy RGBA, 0..65535, linear
 * @param {(ux: number, uy: number) => number[]} toCopy @param {number} uw @param {number} uh @param {number[]} [wb] the shot's white (camera multipliers)
 * @returns {Guide} */
export function guideOf(copy, toCopy, uw, uh, wb = [1, 1, 1]) {
  const w = uw >= uh ? GUIDE : Math.max(1, Math.round((GUIDE * uw) / uh)), h = uw >= uh ? Math.max(1, Math.round((GUIDE * uh) / uw)) : GUIDE;
  const L = new Float32Array(w * h), a = new Float32Array(w * h), b = new Float32Array(w * h), { proxy: d, width: cw, height: ch } = copy;
  const g1 = wb[1] || 1, k = [(wb[0] || g1) / g1 / 65535, 1 / 65535, (wb[2] || g1) / g1 / 65535], su = uw / w, sv = uh / h;
  // each guide pixel: the copy's pixels about where its middle lands, as many as one guide pixel covers (2 × 2 at least)
  const [p0, p1] = [toCopy(uw / 2, uh / 2), toCopy(uw / 2 + su, uh / 2)], reach = Math.max(1, Math.round(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [cx, cy] = toCopy((x + 0.5) * su, (y + 0.5) * sv), x0 = Math.max(0, Math.round(cx) - reach), x1 = Math.min(cw, Math.round(cx) + reach), y0 = Math.max(0, Math.round(cy) - reach), y1 = Math.min(ch, Math.round(cy) + reach);
    let r = 0, g = 0, bl = 0, n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * cw + xx) * 4; r += d[i]; g += d[i + 1]; bl += d[i + 2]; n++; }
    const t = n ? tone((r / n) * k[0], (g / n) * k[1], (bl / n) * k[2]) : [0, 0, 0], i = y * w + x;
    L[i] = t[0]; a[i] = t[1]; b[i] = t[2];
  }
  return { w, h, L, a, b };
}

/** The guide read between its pixels at (u, v) in its pixels. @param {Guide} G @param {number} u @param {number} v */
function at(G, u, v) {
  const x = Math.max(0, Math.min(G.w - 1, u - 0.5)), y = Math.max(0, Math.min(G.h - 1, v - 0.5)), x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(G.w - 1, x0 + 1), y1 = Math.min(G.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const mix = (/** @type {Float32Array} */ p) => (p[y0 * G.w + x0] * (1 - fx) + p[y0 * G.w + x1] * fx) * (1 - fy) + (p[y1 * G.w + x0] * (1 - fx) + p[y1 * G.w + x1] * fx) * fy;
  return [mix(G.L), mix(G.a), mix(G.b)];
}

/** A stroke's reference: the guide's mean over a disc at (x, y) of radius r, all in mask units (x, y and r over the upright
 * picture's width). @param {Guide} G @param {number} x @param {number} y @param {number} r */
export function refAt(G, x, y, r) {
  const s = G.w, cx = x * s, cy = y * s, R = Math.max(0.75, r * s), out = [0, 0, 0];
  let n = 0;
  for (let v = Math.floor(cy - R); v <= Math.ceil(cy + R); v++) for (let u = Math.floor(cx - R); u <= Math.ceil(cx + R); u++) {
    if (Math.hypot(u + 0.5 - cx, v + 0.5 - cy) > R || u < 0 || v < 0 || u >= G.w || v >= G.h) continue;
    const i = v * G.w + u; out[0] += G.L[i]; out[1] += G.a[i]; out[2] += G.b[i]; n++;
  }
  return n ? out.map((c) => c / n) : at(G, cx, cy);
}

/** The gate at (x, y), mask units, for a reference. @param {Guide} G @param {number[]} ref @param {number} x @param {number} y */
export function gate(G, ref, x, y) {
  const [L, a, b] = at(G, x * G.w, y * G.w), d = Math.hypot(DL * Math.log(Math.max(L, 0.02) / Math.max(ref[0], 0.02)), a - ref[1], b - ref[2]);
  const t = Math.max(0, Math.min(1, (d - NEAR) / (FAR - NEAR)));
  return 1 - t * t * (3 - 2 * t);
}
