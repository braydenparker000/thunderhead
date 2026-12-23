// @ts-check
// The night outside as it is now: the moon where the hour has it and in the phase it really is, lights that travel
// between the worlds, and how late it has grown, by which the candles burn down. It is always night there; the hour is
// the phone's own.

import { DEG } from './math.js';

/** Half the moon's width in that sky, degrees; and where it stands at one in the morning, its highest. */
const MOON = { r: 4.5, az: 0.6, alt: 17.4 };
/** How many lights travel, and how many of them the graphics card is told of at once. */
const LIGHTS = 18;
export const NEAREST = 6;
const MONTH = 29.530588853;

/** A way of the sky (degrees from north, clockwise, and up) as a ray in the room's axes.
 * @param {number} az @param {number} alt */
const ray = (az, alt) => {
  const [a, b] = [az * DEG, alt * DEG];
  return [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)];
};
const noise = (/** @type {number} */ n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const ease = (/** @type {number} */ x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** The moon's age as a part of its month: 0 new, a half full. @param {Date} d */
export const moonAge = (d) => ((((d.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 864e5 / MONTH) % 1) + 1) % 1;

/** How late it is, 0 to 1: from eleven at night the candles go out one after another until one; from five in the
 * morning they are lit again. @param {Date} d */
export function lateness(d) {
  const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  if (h >= 23) return ease((h - 23) / 2);
  if (h < 1) return ease((h + 1) / 2);
  return h < 5 ? 1 : 1 - ease((h - 5) / 1.5);
}

/** Where the moon stands and how it is lit. @param {Date} d */
export function moon(d) {
  const h = ((d.getHours() + d.getMinutes() / 60 - 1) / 24) * 2 * Math.PI;
  const [az, alt] = [MOON.az + 1.7 * Math.sin(h), MOON.alt + 3 * Math.cos(h)];
  const way = ray(az, alt);
  const age = moonAge(d) * 2 * Math.PI;
  // it leans over as it crosses the sky, and the sun is off to its side by its age
  const lean = 0.42 * Math.sin(h) - 0.2;
  const [right, up] = [ray(az + 90, 0), ray(az, alt + 90)];
  const [c, s] = [Math.cos(lean), Math.sin(lean)];
  return {
    way,
    right: right.map((v, i) => v * c + up[i] * s),
    up: up.map((v, i) => v * c - right[i] * s),
    size: Math.tan(MOON.r * DEG),
    sun: [Math.sin(age), 0.12, -Math.cos(age)],
    full: (1 - Math.cos(age)) / 2,
  };
}

/** The travelling lights nearest to where one looks: for each its way and how bright, four numbers.
 * @param {number} t seconds @param {number[]} toward @param {Float32Array} out */
export function lights(t, toward, out) {
  /** @type {{ d: number, v: number[] }[]} */
  const all = [];
  for (let i = 0; i < LIGHTS; i++) {
    const r = (/** @type {number} */ k) => noise(i * 7 + k);
    const long = 80 + 90 * r(1);
    const at = t / long + r(2);
    const turn = Math.floor(at);
    const s = (at - turn) / 0.86;
    if (s >= 1) continue;
    const side = r(3) < 0.5 ? -1 : 1;
    const az = (i / LIGHTS) * 360 + 14 * noise(turn * 13 + i) + side * (s - 0.5) * (16 + 26 * r(4));
    const alt = -3 + 17 * r(5) + Math.sin(Math.PI * s) * (2 + 7 * r(6));
    const v = ray(az, alt);
    all.push({
      d: v[0] * toward[0] + v[1] * toward[1] + v[2] * toward[2],
      v: [...v, Math.min(1, 6 * s, 6 * (1 - s)) * (0.55 + 0.45 * r(8))],
    });
  }
  all.sort((a, b) => b.d - a.d);
  out.fill(0);
  for (const [i, l] of all.slice(0, NEAREST).entries()) out.set(l.v, i * 4);
  return out;
}

/** @typedef {{ late: number, moon: ReturnType<typeof moon>, lights: Float32Array, time: number,
 *   disc: WebGLTexture }} Night everything outside, as a frame needs it */

/** Tells a program of the night. @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program} prog @param {Night} n */
export function tell(gl, { u }, n) {
  gl.uniform3fv(u('uMoonAt'), n.moon.way);
  gl.uniform3fv(u('uMoonX'), n.moon.right);
  gl.uniform3fv(u('uMoonY'), n.moon.up);
  gl.uniform3fv(u('uSun'), n.moon.sun);
  gl.uniform2f(u('uMoonIs'), n.moon.size, n.moon.full);
  gl.uniform4fv(u('uLights'), n.lights);
  gl.uniform1f(u('uTime'), n.time);
  gl.uniform1f(u('uLate'), n.late);
}
