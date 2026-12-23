// @ts-check
// Walking: how one gets going, keeps a walker's pace, runs while a finger is held, slows round a bend and comes to a stop;
// how the head follows the way one goes, turning as a head does and never at once; and the rise and fall of one's steps.
// Pure arithmetic, a moment at a time (space.js draws what is seen from it).
import { clamp, DEG, ease, lerp } from './math.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {import('./places.js').Aim} Aim */
/** A place, and which of its views. @typedef {{ id: string, view: string }} At */
/** A walk: from where to where; how far along it one is (metres) and how fast one goes (metres a second, under nought on
 * the way back); the way one faces at its two ends; the steps taken; `back`: the place one had left, if one changed one's
 * mind on the way, and `carry` what is left of the way one was going then.
 * @typedef {{ from: At, to: At, way: import('./path.js').Route, s: number, v: number, dir: number, ends: number[],
 *   feet: number, back: At | null, carry: { v: number[], t: number } | null }} Trip */
/** The head: how it is held, and how fast each part of that is changing. @typedef {{ at: Aim, v: Aim }} Head */

/** On foot, metres a second: a walk, a run while a finger is held, and the most one runs on a stair. */
export const PACE = { walk: 1.45, run: 4.6, stair: 1.9 };
const PARTS = /** @type {const} */ (['yaw', 'pitch', 'tan', 'cx', 'cy']);
/** An angle the other way round if that is nearer to this one. @param {number} a @param {number} to degrees */
export const turned = (a, to) => a + 360 * Math.round((to - a) / 360);
/** @param {Aim} at @returns {Head} a head at rest */
export const rest = (at) => ({ at, v: { yaw: 0, pitch: 0, tan: 0, cx: 0, cy: 0 } });
/** Between two ways of holding it, the way round their numbers say. @param {Aim} a @param {Aim} b @param {number} t
 * @returns {Aim} */
export const blend = (a, b, t) => {
  const c = { ...a };
  for (const n of PARTS) c[n] = lerp(a[n], b[n], t);
  return c;
};

/**
 * The head after what it would look at: quick at first, then gently, never past it (a spring that does not swing).
 * @param {Head} h @param {Aim} to @param {number} dt seconds @param {number} w how briskly
 * @returns {boolean} whether it is there, and still
 */
export function follow(h, to, dt, w) {
  const e = Math.exp(-w * dt);
  h.at = { ...h.at, yaw: turned(h.at.yaw, to.yaw) };
  let off = 0;
  for (const n of PARTS) {
    const x = h.at[n] - to[n];
    const c = h.v[n] + w * x;
    h.at[n] = to[n] + (x + c * dt) * e;
    h.v[n] = (h.v[n] - w * c * dt) * e;
    off = Math.max(off, Math.abs(h.at[n] - to[n]) * (n === 'yaw' || n === 'pitch' ? 0.02 : 1));
  }
  return off < 3e-4;
}

/**
 * Sets off along a way. @param {At} from @param {At} to @param {import('./path.js').Route} way
 * @param {(Aim | null)[]} aims how the head is held at its two ends @returns {Trip}
 */
export function setOff(from, to, way, aims) {
  // which way round one faces at the end of it, and at its start if one turns back
  const ends = aims.map((a, k) => {
    const last = way.faces(k * way.length, !k).yaw;
    return a ? turned(a.yaw, last) : last;
  });
  return { from, to, way, s: 0, v: 0, dir: 1, ends, feet: 0, back: null, carry: null };
}

/**
 * A moment on foot. @param {Trip} k @param {Head} h both are moved on @param {Aim} end how the head is held where one is
 * going @param {number} open how much one takes in on the way (the tangent of half of it) @param {number} dt seconds
 * @param {boolean} running @returns {{ p: Vec3, left: number }} where the eye is, and how far there is still to go
 */
export function stride(k, h, end, open, dt, running) {
  const { way } = k;
  const L = way.length;
  const on = k.dir > 0;
  let left = on ? L - k.s : k.s;
  const faces = way.faces(k.s, !on);
  // a step or two is taken without turning; on a longer way one looks where one goes, and the last few steps at the place
  const far = ease(clamp((L - 2.2) / 2, 0, 1));
  const last = { ...end, yaw: k.ends[on ? 1 : 0] };
  const come = Math.max(1 - far, ease(clamp(1 - (left - 0.5) / (1.3 + Math.abs(last.yaw - faces.yaw) / 80), 0, 1)));
  const goal = blend({ ...faces, tan: open, cx: 0, cy: 0 }, last, come);
  const off = Math.abs(faces.yaw - turned(h.at.yaw, faces.yaw)) * far * (1 - come);
  const stair = way.stair(k.s);
  const pace = way.pace(k.s);
  const most = running ? Math.min(PACE.run * pace, lerp(9, PACE.stair, stair)) : PACE.walk * pace;
  // slow until one faces the way, and coming to a stop as one comes to the end
  const stop = left < 1.7 ? Math.sqrt(2.3 * left) : Math.sqrt(3.9 + 7 * (left - 1.7));
  const want = k.dir * Math.min(most * clamp(1.35 - off / 95, 0.1, 1), stop + 0.02);
  const hard = (Math.abs(want) < Math.abs(k.v) ? 7 : running ? 5 : 2.6) * dt;
  k.v += clamp(want - k.v, -hard, hard);
  k.s = clamp(k.s + k.v * dt, 0, L);
  left = on ? L - k.s : k.s;
  follow(h, goal, dt, running ? 5.6 : 4 - 0.8 * far);
  // one's steps: the head rises and falls with each, and leans a little over the foot one stands on
  const fast = Math.abs(k.v);
  k.feet += dt * lerp(Math.min(3.1, 0.9 + 0.66 * fast), fast / 0.28, stair);
  const g = ease(clamp(fast / 1.3, 0, 1)) * (0.011 + 0.0035 * Math.min(3, fast));
  const lean = Math.sin(Math.PI * k.feet) * g * 0.7;
  const a = h.at.yaw * DEG;
  const p = way.at(k.s);
  p[0] += Math.cos(a) * lean;
  p[1] -= Math.cos(2 * Math.PI * k.feet) * g;
  p[2] += Math.sin(a) * lean;
  if (k.carry) {
    // a change of mind keeps the way it was going for a moment
    k.carry.t += dt;
    const w = k.carry.t * Math.exp(-k.carry.t / 0.22);
    k.carry.v.forEach((v, i) => {
      p[i] += v * w;
    });
  }
  return { p, left };
}
