// @ts-check
// Camera arithmetic for the chapel, in the viewer's coordinates (+Y up, -Z north, as three.js): column-major
// 4x4 matrices as WebGL takes them, quaternions as [x, y, z, w], a camera looking down its own -Z.

/** @typedef {[number, number, number]} Vec3 */
/** @typedef {[number, number, number, number]} Quat */

export const DEG = Math.PI / 180;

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

/**
 * A perspective projection with depth to [-1, 1] (WebGL's).
 * @param {Float32Array} out @param {number} tanHalfV tan of half the vertical field of view
 * @param {number} aspect width / height @param {number} near @param {number} far
 */
export function perspective(out, tanHalfV, aspect, near, far) {
  const f = 1 / tanHalfV;
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

/** The rotation of a quaternion, as the three columns right, up and back. @param {Quat} q */
export function basis(q) {
  const [x, y, z, w] = q;
  return {
    right: /** @type {Vec3} */ ([1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)]),
    up: /** @type {Vec3} */ ([2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)]),
    back: /** @type {Vec3} */ ([2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]),
  };
}

/** The view matrix of a camera at `pos` turned by `q`. @param {Float32Array} out @param {Vec3} pos @param {Quat} q */
export function view(out, pos, q) {
  const { right: r, up: u, back: b } = basis(q);
  out[0] = r[0];
  out[4] = r[1];
  out[8] = r[2];
  out[1] = u[0];
  out[5] = u[1];
  out[9] = u[2];
  out[2] = b[0];
  out[6] = b[1];
  out[10] = b[2];
  out[3] = out[7] = out[11] = 0;
  out[12] = -(r[0] * pos[0] + r[1] * pos[1] + r[2] * pos[2]);
  out[13] = -(u[0] * pos[0] + u[1] * pos[1] + u[2] * pos[2]);
  out[14] = -(b[0] * pos[0] + b[1] * pos[1] + b[2] * pos[2]);
  out[15] = 1;
  return out;
}

/** The turn of a yaw (about +Y, 0 = north) then a pitch (about the turned +X), as three.js's Euler YXZ.
 * @param {number} yaw @param {number} pitch @returns {Quat} */
export function yawPitch(yaw, pitch) {
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}

/** Turns v by q. @param {Quat} q @param {Vec3} v @returns {Vec3} */
export function rotate(q, v) {
  const { right: r, up: u, back: b } = basis(q);
  return [
    r[0] * v[0] + u[0] * v[1] + b[0] * v[2],
    r[1] * v[0] + u[1] * v[1] + b[1] * v[2],
    r[2] * v[0] + u[2] * v[1] + b[2] * v[2],
  ];
}

/** Spherical interpolation between two quaternions. @param {Quat} a @param {Quat} b @param {number} t @returns {Quat} */
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  if (d > 0.9995) {
    const q = /** @type {Quat} */ (a.map((v, i) => v + (s * b[i] - v) * t));
    const n = Math.hypot(...q);
    return /** @type {Quat} */ (q.map((v) => v / n));
  }
  const th = Math.acos(d);
  const k0 = Math.sin((1 - t) * th) / Math.sin(th);
  const k1 = (s * Math.sin(t * th)) / Math.sin(th);
  return /** @type {Quat} */ (a.map((v, i) => k0 * v + k1 * b[i]));
}

/** Projects a point to the screen: x, y in [-1, 1] (y up) and whether it is in front.
 * @param {Float32Array} m view-projection @param {Vec3} p */
export function project(m, p) {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return { x: x / w, y: y / w, front: w > 0 };
}

/** The angle to wrap a into (-pi, pi]. @param {number} a */
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** @param {number} x */
export const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/** The ray from a camera through a screen point (x, y in [-1, 1], y up).
 * @param {Vec3} pos @param {Quat} q @param {number} tanHalfV @param {number} aspect @param {number} x @param {number} y */
export function ray(pos, q, tanHalfV, aspect, x, y) {
  const d = rotate(q, [x * tanHalfV * aspect, y * tanHalfV, -1]);
  const n = Math.hypot(...d);
  return { o: pos, d: /** @type {Vec3} */ ([d[0] / n, d[1] / n, d[2] / n]) };
}

/** Where a ray enters a box, or null. @param {{ o: Vec3, d: Vec3 }} r @param {Vec3} min @param {Vec3} max */
export function hitBox(r, min, max) {
  let t0 = 0;
  let t1 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const inv = 1 / r.d[i];
    let a = (min[i] - r.o[i]) * inv;
    let b = (max[i] - r.o[i]) * inv;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}
