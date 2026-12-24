// @ts-check
// The space's arithmetic: +Y up, -Z north, and column-major 4x4 matrices as WebGL takes them.

/** @typedef {[number, number, number]} Vec3 */

export const DEG = Math.PI / 180;
export const clamp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) =>
  Math.min(b, Math.max(a, x));
export const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;
/** Slow, then quick, then slow, from 0 to 1. */
export const ease = (/** @type {number} */ x) => x * x * (3 - 2 * x);

/** @param {Float32Array} [out] */
export const mat4 = (out = new Float32Array(16)) => {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
};

/** out = a * b. @param {Float32Array} out @param {Float32Array} a @param {Float32Array} b */
export function multiply(out, a, b) {
  const r = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
      r[c * 4 + row] = s;
    }
  }
  out.set(r);
  return out;
}

/** The angle to wrap a into (-pi, pi]. @param {number} a */
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
