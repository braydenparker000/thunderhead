// @ts-check
// Camera Calibration / RGB Primaries (Lightroom / darktable 5.0 primaries): rotates and scales the red, green and blue
// primaries of linear ProPhoto RGB around the neutral white axis while solving column weights so neutral greys
// (1, 1, 1) map identically to (1, 1, 1), plus an ACR-style Shadow Tint shift into deep shadows. Baked directly into
// the 3D colour table (`tabled()`), so runtime per-pixel cost is zero.

const INV_SQRT3 = 1 / Math.sqrt(3);
const MAX_ANGLE = Math.PI / 6;   // ±30° primary hue rotation at ±100

/** Rotates primary vector `v` around neutral axis (1,1,1)/√3 by `theta` radians, then scales purity around (1/3,1/3,1/3).
 * Sign convention matches Lightroom / ACR: +Red -> yellow, +Green -> cyan, +Blue -> magenta.
 * @param {[number, number, number]} v @param {number} hue -100..100 @param {number} sat -100..100
 * @returns {[number, number, number]} */
function shiftPrimary(v, hue, sat) {
  const th = (Math.max(-100, Math.min(100, hue || 0)) / 100) * MAX_ANGLE;
  const co = Math.cos(th), si = Math.sin(th), k = 1 / 3;
  // Rodrigues around unit axis n = (1,1,1)/√3; n·v = (v0+v1+v2)/√3 = 1/√3
  const cx = (v[2] - v[1]) * INV_SQRT3, cy = (v[0] - v[2]) * INV_SQRT3, cz = (v[1] - v[0]) * INV_SQRT3;
  // + (n × v) * sin(th): +Red -> +G/-B (yellow), +Green -> +B/-R (cyan), +Blue -> +R/-G (magenta)
  const rx = v[0] * co + cx * si + k * (1 - co);
  const ry = v[1] * co + cy * si + k * (1 - co);
  const rz = v[2] * co + cz * si + k * (1 - co);
  const p = 1 + 0.5 * (Math.max(-100, Math.min(100, sat || 0)) / 100);
  return [k + p * (rx - k), k + p * (ry - k), k + p * (rz - k)];
}

/** Solves P * w = [1, 1, 1]^T where columns of P are [c0, c1, c2]. Returns [1, 1, 1] if near-singular.
 * @param {[number, number, number]} c0 @param {[number, number, number]} c1 @param {[number, number, number]} c2
 * @returns {[number, number, number]} */
function solveWhite(c0, c1, c2) {
  const [a, d, g] = c0, [b, e, h] = c1, [c, f, i] = c2;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
  const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-7) return [1, 1, 1];
  return [(A + D + G) / det, (B + E + H) / det, (C + F + I) / det];
}

/** Builds the white-preserving 3×3 calibration matrix (row-major, 9 floats) + normalized shadowTint (-1..1),
 * or null when every calibration slider is at neutral 0.
 * @param {{ shadowTint?: number, redHue?: number, redSat?: number, greenHue?: number, greenSat?: number, blueHue?: number, blueSat?: number } | null | undefined} cal */
export function calibrationMatrix(cal) {
  if (!cal) return null;
  const st = Math.max(-100, Math.min(100, cal.shadowTint || 0)) / 100;
  const rh = cal.redHue || 0, rs = cal.redSat || 0, gh = cal.greenHue || 0, gs = cal.greenSat || 0, bh = cal.blueHue || 0, bs = cal.blueSat || 0;
  if (!st && !rh && !rs && !gh && !gs && !bh && !bs) return null;
  const pR = shiftPrimary([1, 0, 0], rh, rs);
  const pG = shiftPrimary([0, 1, 0], gh, gs);
  const pB = shiftPrimary([0, 0, 1], bh, bs);
  const [wR, wG, wB] = solveWhite(pR, pG, pB);
  return {
    r0: [pR[0] * wR, pG[0] * wG, pB[0] * wB, st],
    r1: [pR[1] * wR, pG[1] * wG, pB[1] * wB, 0],
    r2: [pR[2] * wR, pG[2] * wG, pB[2] * wB, 0],
  };
}

/** WGSL `calibrate()` evaluated inside `tabled()` (baked into the 3D LUT when FLAG2.calibration is set).
 * @param {number} calRow XA.cal row index in p.xa[] */
export const primariesWgsl = (calRow) => /* wgsl */ `
fn calibrate(c: vec3f) -> vec3f {
  let r0 = p.xa[${calRow}u]; let r1 = p.xa[${calRow + 1}u]; let r2 = p.xa[${calRow + 2}u];
  var o = max(vec3f(dot(r0.xyz, c), dot(r1.xyz, c), dot(r2.xyz, c)), vec3f(0.0));
  if (r0.w != 0.0) {
    let y = max(dot(o, LUM), 0.0);
    let sw = exp(-y / 0.08);
    let g = exp2(-0.22 * r0.w * sw);
    let rb = exp2(0.11 * r0.w * sw);
    o = o * vec3f(rb, g, rb);
  }
  return o;
}`;
