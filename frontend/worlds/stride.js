// @ts-check
// Walking, as a camera is carried rather than as a body bounces: the eyes turn first, then the body, and only then does one
// go; the pace comes on and goes off softly; the way there is one level line, a stair a slope. (The first walks had the rise,
// sway and jolt of a real step, measured ones; on a phone in the hand that is "really bouncy": the owner, 2026-12-25.) One looks
// where one goes, and at what one goes to once it can be seen. Held, one runs. A door opens as one comes to it. Pure
// arithmetic, a moment at a time (space.js draws what is seen from it).
//
// Pace: Bohannon and Andrews 2011, Fujiyama and Tyler 2010 (stairs too); bends: Hicheur 2005; slopes: Tobler 1993.
import { clamp, DEG, ease, lerp } from './math.js';
import { hidden, TALL } from './path.js';
import { PLACES, regards } from './places.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {import('./places.js').Aim} Aim */
/** @typedef {import('./path.js').Route} Route */
/** A place, and which of its views. @typedef {{ id: string, view: string }} At */
/** The body: steps taken, which way it faces and how fast that changes, how much of its gait is a run, and how far it is from
 * rest (0 to 1). @typedef {{ feet: number, yaw: number, turn: number, run: number, loose: number }} Body */
/** A walk: from where to where; how far along it one is (metres), how fast one goes (metres a second, under nought on the
 * way back) and how fast that grows; the way one faces at its two ends; `back`: the place one had left, if one changed
 * one's mind on the way; `off`: what is left of where one was and how one moved then; `door`: how far the doors stand open.
 * @typedef {{ from: At, to: At, way: Route, s: number, v: number, a: number, dir: number, ends: number[], back: At | null,
 *   body: Body, off: { p: number[], v: number[], t: number } | null, t: number, door: number, swing: number,
 *   sight: (number[] | null)[] }} Trip */
/** The head: how it is held, how fast each part of that is changing; how long one has stood since a walk.
 * @typedef {{ at: Aim, v: Aim, t?: number }} Head */

/** On foot, metres a second, and on a stair treads a second, up and down. A run up a stair takes two at a time. */
export const PACE = { walk: 1.4, run: 4.6, up: 2.1, down: 2.55, upRun: 5.2, downRun: 5 };
/** How long the legs take to follow the will, seconds. */
const SOON = 0.07;
/** What one's gaze is up to: how far ahead it is (seconds, and at least so many metres). */
const AHEAD = { secs: 1.7, run: 1.15, least: 1.3, stair: 0.95 };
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
/** From 0 to 1 as x goes from a to b, or back if b is the less; slow at both ends. */
const from = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) =>
  ease(clamp((x - a) / (b - a), 0, 1));

/** A head turns and nods no faster than this (degrees a second), nor gets going faster (degrees a second, a second): what
 * goes by quicker is only a blur on a small screen. */
const NECK = { most: 130, nod: 60, quick: 480 };
/**
 * The head after what it would look at: quick at first, then gently, never past it (a spring that does not swing).
 * @param {Head} h @param {Aim} to @param {number} dt seconds @param {number} w how briskly
 * @returns {boolean} whether it is there, and still
 */
export function follow(h, to, dt, w) {
  h.at = { ...h.at, yaw: turned(h.at.yaw, to.yaw) };
  let off = 0;
  for (const n of PARTS) {
    const angle = n === 'yaw' || n === 'pitch';
    let [x, v] = [h.at[n] - to[n], h.v[n]];
    for (let left = dt; left > 1e-9; ) {
      const d = Math.min(left, 1 / 120);
      left -= d;
      if (angle) {
        const pull = clamp(-w * w * x - 2 * w * v, -NECK.quick, NECK.quick);
        const most = n === 'yaw' ? NECK.most : NECK.nod;
        v = clamp(v + pull * d, -most, most);
        x += v * d;
      } else {
        const e = Math.exp(-w * d);
        const c = v + w * x;
        x = (x + c * d) * e;
        v = (v - w * c * d) * e;
      }
    }
    h.at[n] = to[n] + x;
    h.v[n] = v;
    off = Math.max(off, Math.abs(x) * (angle ? 0.02 : 1), Math.abs(v) * (angle ? 0.004 : 0.1));
  }
  return off < 3e-4;
}

/** How far a step lifts the eye, metres: 3 mm from least to most on a walk, 7 at a run, so that one still goes and does not
 * roll on wheels. @param {number} feet steps taken @param {number} v metres a second */
export const gait = (feet, v) => -Math.cos(2 * Math.PI * feet) * 0.0015 * (from(v, 0, 1.2) + 1.35 * from(v, 1.8, 4));

// --- how fast one takes each part of a way -------------------------------------------------------------------------------
/** @type {WeakMap<Route, Record<string, Float64Array>>} */
const known = new WeakMap();
/** The treads one is among: how much one is on a stair there (0 to 1: stepping on to it, or off), how many of them to a
 * metre, and how high each. @param {Route} way @param {number} s */
function treads(way, s) {
  const [a, b] = [Math.max(0, s - 0.15), Math.min(way.length, s + 0.15)];
  const n = Math.abs(way.tread(b) - way.tread(a));
  const each = n / (b - a);
  const on = clamp(way.stair(s), 0, 1) * from(each, 0.8, 2.6);
  return { on, each, rise: n && Math.abs(way.floor(b)[1] - way.floor(a)[1]) / n };
}
const FLAT = { on: 0, each: 0, rise: 0 };
/** What one goes at along a way, at each of its points: at one's own pace on the flat, slower round a bend, on a slope, at a step;
 * by the tread on a stair; and in time for what comes next. @param {Route} way @param {number} dir @param {boolean} run */
export function brisk(way, dir, run) {
  const all = known.get(way) ?? {};
  known.set(way, all);
  const key = `${dir}${run}`;
  if (all[key]) return all[key];
  const { h, bends, slope, grade, stairs } = way;
  const most = run ? PACE.run : PACE.walk;
  const n = bends.length;
  const V = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(bends[i]) + 1e-6;
    // walking slows by about the third root of how sharply the way bends; and no one leans into a bend past 0.4 g
    let v = Math.min(most * Math.min(1, (0.3 / k) ** (1 / 3)), Math.sqrt((run ? 3.9 : 1.6) / k));
    const g = grade[i] * dir;
    const uneven = g ? Math.min(1.06, Math.exp(-3.5 * (Math.abs(g + 0.05) - 0.05))) : 1;
    const climb = slope[i] * dir > 0 ? (run ? PACE.upRun : PACE.up) : run ? PACE.downRun : PACE.down;
    v = Math.min(v, most) * uneven;
    const { on, each } = stairs[i] > 0 ? treads(way, i * h) : FLAT;
    V[i] = on ? lerp(v, Math.min(v, climb / Math.max(1.5, each)), on) : v;
  }
  // a shut door is pushed: the last pace to it, and the first through it
  for (const d of way.doors)
    for (let i = 0; i < n && d.dir * dir > 0; i++) {
      const far = Math.abs(i * h - d.s + dir * 0.25) / 1.1;
      if (far < 1) V[i] = Math.min(V[i], lerp(run ? 2.3 : 0.85, most, far ** 3));
    }
  const a2 = 2 * h * (run ? 4.2 : 1.5);
  for (let i = 1; i < n; i++) V[i] = Math.min(V[i], Math.sqrt(V[i - 1] ** 2 + a2));
  for (let i = n - 2; i >= 0; i--) V[i] = Math.min(V[i], Math.sqrt(V[i + 1] ** 2 + a2));
  all[key] = V;
  return V;
}
/** The fastest one may go so far from where one stops. From a run one is down to a walk a stride before it; the last
 * step takes up all the rest, and a little longer where one sits down or bends to something. @param {number} left metres
 * @param {number} soft metres a second, half a metre from there */
const halt = (left, soft) => {
  const last = (PACE.walk / soft) ** (1 / 0.7) * 0.5;
  return left < last ? soft * (left / 0.5) ** 0.7 : Math.sqrt(PACE.walk ** 2 + 8 * (left - last));
};
/** How one comes to a place: how softly one stops there (as `halt` has it), and how the head is held till then.
 * @param {string} id */
const manner = (id) => {
  const come = PLACES[id]?.come ?? 'stand';
  return { come, soft: come === 'sit' ? 0.88 : come === 'lean' ? 0.95 : 1.12 };
};

/**
 * Sets off along a way. @param {At} from_ @param {At} to @param {Route} way
 * @param {(Aim | null)[]} aims how the head is held at its two ends @param {Trip | null} [was] the walk one was on
 * @returns {Trip}
 */
export function setOff(from_, to, way, aims, was = null) {
  // which way round one faces at the end of it, and at its start if one turns back
  const ends = aims.map((a, k) => {
    const last = way.heading(k * way.length) + (k ? 0 : 180);
    return a ? turned(a.yaw, last) : last;
  });
  const body = was?.body ?? { feet: 0, yaw: aims[0]?.yaw ?? 0, turn: 0, run: 0, loose: 1 };
  /** @type {Trip} */
  const k = {
    ...{ from: from_, to, way, s: way.back, v: way.v, a: 0, dir: 1, ends, back: null, body, off: null, t: 0 },
    ...{ door: was?.door ?? -1, swing: was?.swing ?? 0, sight: [null, null] },
  };
  if (was) {
    // whatever the two ways do not agree on goes over a moment, from just where one was and as one moved
    const [p, q] = [stands(was), stands(k)];
    const [u, w] = [moves(was), moves(k)];
    k.off = { p: p.map((x, i) => x - q[i]), v: u.map((x, i) => x - w[i]), t: 0 };
    k.a = was.v * k.v < 0 ? -was.a : was.a;
    k.t = 9;
  }
  return k;
}
const FORGET = 6;
/** Where the walk has one, but for the gait. @param {Trip} k @returns {Vec3} */
function stands(k) {
  const p = k.way.at(k.s);
  if (k.off) {
    const { t, v } = k.off;
    const e = Math.exp(-FORGET * t);
    k.off.p.forEach((x, i) => {
      p[i] += (x + (v[i] + FORGET * x) * t) * e;
    });
  }
  return p;
}
/** And how fast that goes, metres a second. @param {Trip} k */
function moves(k) {
  const [a, b] = [k.way.at(k.s - 0.01), k.way.at(k.s + 0.01)];
  const far = Math.min(k.way.length, k.s + 0.01) - Math.max(0, k.s - 0.01);
  return a.map((x, i) => {
    let v = ((b[i] - x) / far) * k.v;
    if (k.off) {
      const c = k.off.v[i] + FORGET * k.off.p[i];
      v += (c - FORGET * (k.off.p[i] + c * k.off.t)) * Math.exp(-FORGET * k.off.t);
    }
    return v;
  });
}

/** How much of the way ahead lets one see what one goes to: 0 or 1 for each metre of it. @param {Trip} k @param {number} e
 * the end one goes to @param {Vec3} at what is there */
function sights(k, e, at) {
  const row = k.sight[e];
  if (row) return row;
  const list = Array.from({ length: Math.ceil(k.way.length) + 2 }, (_, i) => {
    const [x, , z] = k.way.floor(i);
    return hidden(x, z, at[0], at[2], k.way.land) ? 0 : 1;
  });
  k.sight[e] = list;
  return list;
}

/**
 * What one looks at on the way, and how much one takes in. @param {Trip} k @param {Aim} end how the head is held where one is
 * going @param {number} open the tangent of half of what one takes in on the way @returns {{ goal: Aim, way: number, near: number }}
 * `way`: the way one goes, degrees; `near`: how far one has turned to the place already, 0 to 1
 */
function gaze(k, end, open) {
  const { way, dir, body } = k;
  const e = dir > 0 ? 1 : 0;
  const left = e ? way.length - k.s : k.s;
  const fast = Math.max(0, k.v * dir);
  const stair = treads(way, k.s).on;
  const on = lerp(Math.max(AHEAD.least, fast * lerp(AHEAD.secs, AHEAD.run, body.run)), AHEAD.stair, stair);
  // a point of the way ahead, past its end if need be
  const [x, y, z] = way.floor(k.s);
  const q = way.floor(k.s + dir * Math.min(on, left));
  const past = Math.max(0, on - left);
  const back = e ? 0 : 180;
  const last = (way.heading(e * way.length) + back) * DEG;
  const [dx, dz] = [q[0] - x + Math.sin(last) * past, q[2] - z - Math.cos(last) * past];
  const along = way.heading(clamp(k.s + dir * on * 0.5, 0, way.length)) + back;
  const toward = turned(Math.atan2(dx, -dz) / DEG, along);
  let yaw = toward;
  // on the flat a little down; on a stair to where it leads
  const climb = (Math.atan2(q[1] - y, on) / DEG) * 0.3;
  let pitch = lerp(-2, climb > 0 ? -2 : -12, stair);

  const free = 1 - stair;

  // at what one goes to, once there is nothing before it and it is not too far aside
  const goal = regards(e ? k.to : k.from);
  if (goal && free > 0) {
    const m = clamp(k.s, 0, way.length);
    const row = sights(k, e, goal);
    const i = Math.floor(m);
    const seen = lerp(row[i], row[i + 1], ease(m - i));
    const [gx, gz] = [goal[0] - x, goal[2] - z];
    const to = turned(Math.atan2(gx, -gz) / DEG, yaw);
    const off = Math.abs(to - yaw);
    const w =
      0.85 *
      seen *
      from(off, 68, 18) *
      from(k.t, 0.25, 1.1) *
      free *
      (k.door >= 0 && way.doors.some((d) => (d.s - k.s) * dir > 0) ? k.door : 1);
    yaw += (to - yaw) * w;
    pitch = lerp(pitch, clamp(Math.atan2(goal[1] - y - TALL, Math.hypot(gx, gz)) / DEG, -10, 11), w * 0.8);
  }
  // up at what draws the eye in passing
  for (const l of way.land.looks) {
    const r = Math.hypot(x - l.near[0], z - l.near[1]) / l.near[2];
    if (r >= 1) continue;
    const w =
      from(r, 1, 0.25) *
      free *
      (1 - body.run) *
      from(left, 1.4, 3.4) *
      from(k.t, 0.6, 1.8) *
      0.5;
    const [lx, lz] = [l.at[0] - x, l.at[2] - z];
    const over = Math.hypot(lx, lz);
    const aside = turned(Math.atan2(lx, -lz) / DEG, yaw) - yaw;
    if (over > 6 && Math.abs(aside) < 60) yaw += clamp(aside, -l.most, l.most) * w;
    pitch += Math.min(l.most, Math.atan2(l.at[1] - y - TALL, over) / DEG) * w;
  }

  // the last steps at the place itself, the sooner the more there is to turn; what lies far up or down waits till one stands
  const face = k.ends[e];
  const near = from((left - 0.3) / (1.1 + Math.abs(face - toward) / 70), 1, 0);
  const { come } = manner((e ? k.to : k.from).id);
  const held = come === 'up' ? Math.min(end.pitch, 7) : come === 'over' ? Math.max(end.pitch, -9) : end.pitch;
  // a step or two one takes with a glance that way, not turning round for it
  const far = way.length < 3 ? from(way.length, 1.2, 2.8) : 1;
  const glance = far + (1 - far) * 0.35 * from(Math.abs(toward - face), 125, 95);
  const see = {
    yaw: face + (toward - face) * glance,
    pitch: lerp(end.pitch, pitch, far),
    tan: lerp(end.tan, open, far),
  };
  return {
    goal: blend({ ...see, cx: 0, cy: 0 }, { ...end, yaw: face, pitch: held }, near),
    way: toward,
    near: Math.max(near, 1 - glance),
  };
}

/**
 * A moment on foot. @param {Trip} k @param {Head} h both are moved on @param {Aim} end how the head is held where one is
 * going @param {number} open how much one takes in on the way (the tangent of half of it) @param {number} dt seconds
 * @param {boolean} running
 * @returns {{ p: Vec3, a: Aim, left: number }} where the eye is, how it looks, and how far there is still to go
 */
export function stride(k, h, end, open, dt, running) {
  const { way, body } = k;
  const L = way.length;
  const place = () => (k.dir > 0 ? k.to : k.from).id;
  const V = brisk(way, k.dir, running);
  const { soft } = manner(place());
  let left = 0;
  for (let rest_ = dt; rest_ > 1e-9; ) {
    const d = Math.min(rest_, 1 / 58);
    rest_ -= d;
    k.t += d;
    if (k.off) k.off = k.off.t > 2 ? null : { ...k.off, t: k.off.t + d };
    const see = gaze(k, end, open);
    follow(h, see.goal, d, running ? 5 : 4);

    // the body turns after the head, the same way round and never past it, and one goes as it comes to face the way
    const { yaw } = h.at;
    const side = turned(lerp(see.way, turned(k.ends[k.dir > 0 ? 1 : 0], see.way), see.near), yaw);
    body.yaw = clamp(turned(body.yaw, yaw), yaw - 100, yaw + 100);
    const facing = clamp(side, yaw - 25, yaw + 25);
    const pull = clamp(30 * (facing - body.yaw) - 11 * body.turn, -500, 500);
    body.turn = clamp(body.turn + pull * d, -165, 165);
    body.yaw += body.turn * d;
    const here = way.heading(k.s) + (k.dir > 0 ? 0 : 180);
    const off = Math.abs(turned(here, body.yaw) - body.yaw) * (1 - see.near);

    // how fast one would go, a moment from here; and how soon a body gets there
    left = k.dir > 0 ? L - k.s : k.s;
    const u = k.v * k.dir;
    const soon = Math.max(0, u) * SOON;
    const x = clamp((k.s + k.dir * soon) / way.h, 0, V.length - 1.001);
    const i = Math.floor(x);
    const own = lerp(V[i], V[i + 1], x - i);
    const to = Math.min(
      own * lerp(0.05, 1, from(off, 105, 28)),
      halt(Math.max(0, left - soon), soft) + 0.02,
      barred(k),
    );
    const wants = clamp((to - u) / SOON, running || u > 2 ? -7 : -4.2, u < 0 ? 4 : running ? 3.4 : 1.9);
    const a = k.a * k.dir;
    k.a = (a + clamp(wants - a, -40 * d, (u < 0 ? 30 : running ? 14 : 9) * d)) * k.dir;
    k.v += k.a * d;
    k.s = clamp(k.s + k.v * d, 0, L);
    left = k.dir > 0 ? L - k.s : k.s;

    const fast = Math.abs(k.v);
    body.run += (from(fast, 1.8, 2.7) - body.run) * (1 - Math.exp(-d * 7));
    body.feet += (0.3 * fast + 1.5) * from(fast, 0, 0.6) * d;
  }

  // it is all still by the time one stands
  body.loose += clamp(from(left, 0, 0.5) - body.loose, -4 * dt, 3 * dt);
  const p = stands(k);
  p[1] += gait(body.feet, Math.abs(k.v)) * (1 - treads(way, k.s).on) * body.loose;
  if (left < 0.001 && body.loose < 0.01 && !(k.off && k.off.t < 0.6)) {
    left = 0;
    h.t = 0;
  } else left = Math.max(left, 1e-4);
  return { p, a: { ...h.at }, left };
}

// --- doors -----------------------------------------------------------------------------------------------------------
/** The fastest one may go for a door that is not open yet: one's hand is on the leaf, and one goes as it goes.
 * @param {Trip} k */
function barred(k) {
  let most = 99;
  if (k.door < 0) return most;
  for (const { door, s, dir } of k.way.doors) {
    const far = (s - k.s) * k.dir;
    const a = k.door * door.swing * DEG;
    if (far < -door.half || a > 0.9) continue;
    // the leaf's edge nearest the middle, which swings away from one or towards one
    const gap = far + (dir * k.dir > 0 ? (door.half - 0.3) * Math.tan(Math.min(a, 1.2)) - 0.42 : -door.half - 0.3);
    if (gap > -door.half) most = Math.min(most, Math.sqrt(5 * Math.max(0, gap)) + 0.04);
  }
  return most;
}
/**
 * How far the doors stand open, a moment later: shut until one comes to them, then pushed wide; behind one they fall to
 * again, unless one stays on the far side. @param {Trip} k @param {number} open 0 to 1 @param {number} dt seconds
 * @param {(id: string) => number} need how they stand while one is at a place @returns {number}
 */
export function gate(k, open, dt, need) {
  const { way } = k;
  const wide = need((k.dir > 0 ? k.to : k.from).id) > 0;
  const fast = Math.abs(k.v);
  let to = wide ? 1 : 0;
  for (const { s, dir, door } of way.doors) {
    const far = (s - k.s) * k.dir;
    if (far > 0) {
      // from without they stand open already; from within they are shut, till one is an arm's length and a step from them
      const out = dir * k.dir < 0;
      to = far < 1.15 + 0.3 * Math.max(0, fast - PACE.walk) + (out ? door.half : 0) ? 1 : out && open > 0.9 ? 1 : 0;
      if (far < door.half && open > 0.02) to = 1;
    } else if (!wide) to = far < -1.5 ? 0 : 1;
  }
  if (!way.doors.length && !wide && open > 0) {
    const [x, , z] = way.floor(k.s);
    if (way.land.doors.some((d) => Math.hypot(x - d.at[0], z - d.at[1]) < d.half + 0.3)) to = 1;
  }
  // heavy: slow to start, and slow to come to rest
  const left = to - open;
  const most = Math.min(running(fast), Math.sqrt(2.2 * Math.abs(left)) + 0.03);
  const v = Math.sign(left) * most;
  k.swing += clamp(v - k.swing, -2.4 * dt, 2.4 * dt);
  if (Math.sign(k.swing) !== Math.sign(left) && Math.abs(left) < 0.02) k.swing = 0;
  k.door = clamp(open + k.swing * dt, 0, 1);
  if (Math.abs(to - k.door) < 0.004) k.door = to;
  return k.door;
}
const running = (/** @type {number} */ v) => 0.78 + 0.28 * Math.max(0, v - PACE.walk);

// --- coming to a place -------------------------------------------------------------------------------------------------
/**
 * The head once one stands: it goes on to what is there, slowly, and stops. @param {Head} h @param {Aim} to @param {number} dt
 * @param {boolean} held a hand turns the head itself @returns {boolean} whether it is there, and still
 */
export function comeTo(h, to, dt, held) {
  h.t = (h.t ?? 0) + dt;
  // (as brisk as it was on the way, then softer)
  return follow(h, to, dt, held ? 7 : 3 + Math.exp(-3 * h.t));
}
