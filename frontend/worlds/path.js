// @ts-check
// The way from one place to another, as one would walk it: a few points of the floor, always round the furniture and
// never over it; the two winding stairs, whose every tread comes with the release (look.json `ways`); the shortest walk
// between any two places, its corners rounded off; how briskly one takes each part of it, and the way one faces.
// Pure arithmetic on [x, y, z] in metres (y up, -z north).

/** @typedef {import('./math.js').Vec3} Vec3 */
/** A point of a walk: where the eye is there, whether it is on a stair (1: held to the treads; 0: a corner to round
 * off), and its name if it has one. @typedef {{ p: Vec3, stair: 0 | 1, n: string }} Step */
/** The points of a whole walk; one begun on the way knows the ways from there to the named points beside it.
 * @typedef {Step[] & { ends?: [string, Step[]][] }} Walk */

/** The eye's height over what one treads on. */
export const TALL = 1.66;
/** Points of the floor: x, z, and how much higher the eye is there (the desk stands on a step).
 * @type {Record<string, number[]>} */
export const POINTS = {
  hub: [0, -1.2],
  north: [0, -5.6],
  south: [0, 4],
  westside: [-1.7, 7.6, 0.16],
  eastside: [1.7, 7.6, 0.16],
  deskwest: [-2.95, 5.1],
  deskeast: [2.95, 5.1],
  behind: [0, 10.6], // between the desk and the great doors
  doorway: [0, 13.6],
  bridge: [0, 17.2],
  southwest: [-6.4, 6.4],
  northwest: [-4.2, -6.2],
  northeast: [4.2, -6.2],
  bywest: [-7, 3.4], // the aisles, the west one round the foot of its stair
  west: [-10.3, 0],
  bynorth: [-7, -3.4],
  east: [7.2, 0],
  bookside: [6.8, -5.8],
  screen: [-2.32, -7.7], // before the door of the icon wall
};
/** Which points lie in the open to each other, by their names (places by theirs). @type {[string, string][]} */
export const LINKS = [
  ['desk', 'book'],
  ['desk', 'behind'],
  ['desk', 'westside'],
  ['desk', 'eastside'],
  ['book', 'westside'],
  ['book', 'eastside'],
  ['westside', 'behind'],
  ['eastside', 'behind'],
  ['westside', 'deskwest'],
  ['eastside', 'deskeast'],
  ['eastside', 'media'],
  ['behind', 'doorway'],
  ['doorway', 'bridge'],
  ['bridge', 'hall'],
  ['deskwest', 'south'],
  ['deskeast', 'south'],
  ['deskwest', 'southwest'],
  ['deskwest', 'bywest'],
  ['deskeast', 'media'],
  ['south', 'clock'],
  ['south', 'hub'],
  ['clock', 'dome'],
  ['dome', 'hub'],
  ['hub', 'icons'],
  ['hub', 'north'],
  ['icons', 'north'],
  ['north', 'northwest'],
  ['north', 'northeast'],
  ['north', 'screen'],
  ['northwest', 'screen'],
  ['northwest', 'organ'],
  ['northwest', 'bynorth'],
  ['northeast', 'books'],
  ['northeast', 'bookside'],
  ['southwest', 'parlour'],
  ['southwest', 'bywest'],
  ['bywest', 'west'],
  ['west', 'bynorth'],
  ['bynorth', 'organ'],
  ['media', 'east'],
  ['east', 'bookside'],
  ['bookside', 'books'],
];
/** Where one comes from to the stair that leads to a place. @type {[string, string][]} */
export const STAIRS = [
  ['bywest', 'gallery'],
  ['west', 'gallery'],
  ['screen', 'window'],
];

const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** @template {number[]} T @param {T} a @param {T} b @param {number} t @returns {T} */
export const mix = (a, b, t) => /** @type {T} */ (a.map((v, i) => v + (b[i] - v) * t));

/**
 * The shortest walk between two places, as the points it passes (both ends in it).
 * @param {string} from @param {string} to @param {Record<string, Vec3>} eyes each place's eye
 * @param {Record<string, Vec3[]>} [ways] the treads of the stairs @param {{ steps: Walk, i: number, p: Vec3 }} [on] one is
 *   on the way already, between two points of another walk: from there, on or back @returns {Walk}
 */
export function walk(from, to, eyes, ways = {}, on) {
  /** @type {Record<string, Vec3>} */
  const at = { ...eyes };
  for (const [n, [x, z, up = 0]] of Object.entries(POINTS)) at[n] = [x, TALL + up, z];
  /** what lies next to where one is, on the way @type {[string, Step[]][] | undefined} */
  let ends;
  /** @type {Step['stair']} */
  let stair = 0;
  const step = (/** @type {string} */ n) => /** @type {Step} */ ({ p: at[n], stair: n ? 0 : stair, n });
  /** the ways between two names, and what lies between them @type {[string, string, Step[]][]} */
  const links = LINKS.map(([a, b]) => [a, b, []]);
  for (const [foot, place] of STAIRS)
    links.push([
      foot,
      place,
      (ways[place] ?? []).map((p, i, all) => ({
        p: [p[0], p[1] + TALL, p[2]],
        stair: p[1] > 0.04 && p[1] < all[all.length - 1][1] - 0.04 ? 1 : 0,
        n: '',
      })),
    ]);
  if (on) {
    from = '';
    at[from] = on.p;
    const { steps, i } = on;
    let [a, b] = [i, i + 1];
    while (!steps[a].n && a > 0) a--;
    while (!steps[b].n && b < steps.length - 1) b++;
    ends = [[steps[b].n, steps.slice(i + 1, b)]];
    if (steps[a].n) ends.push([steps[a].n, steps.slice(a + 1, i + 1).reverse()]);
    // a walk that itself began on the way: back to there, and on to what lay to either side of it
    else for (const [n, line] of steps.ends ?? []) ends.push([n, [...steps.slice(0, i + 1).reverse(), ...line]]);
    for (const [n, line] of ends) links.push([from, n, line]);
    stair = steps[i].stair && steps[i + 1].stair;
  }
  /** @type {Record<string, number>} */
  const far = { [from]: 0 };
  /** @type {Record<string, Step[]>} */
  const by = { [from]: [step(from)] };
  const open = new Set([from]);
  while (open.size) {
    const here = [...open].sort((a, b) => far[a] - far[b])[0];
    if (here === to) return Object.assign(by[to], { ends });
    open.delete(here);
    for (const [a, b, line] of links) {
      const next = a === here ? b : b === here ? a : null;
      if (next === null || !at[next]) continue;
      const on_ = [...(a === here ? line : [...line].reverse()), step(next)];
      // rather up the middle of the church than round behind the stalls
      const by_ = !line.length && [here, next].some((n) => n === 'west' || n === 'east') ? 1.4 : 1;
      const d = far[here] + by_ * on_.reduce((s, q, i) => s + sub(q.p, i ? on_[i - 1].p : at[here]), 0);
      if (d >= (far[next] ?? 1e9)) continue;
      far[next] = d;
      by[next] = [...by[here], ...on_];
      open.add(next);
    }
  }
  return [step(from), step(to)];
}

/** Points along the smooth curve through these (a centripetal Catmull-Rom spline), about `step` apart.
 * @param {number[][]} pts @param {number} step */
function through(pts, step) {
  const out = [];
  const n = pts.length;
  /** the ends carried on past themselves */
  const p = (/** @type {number} */ i) =>
    i < 0 ? mix(pts[1], pts[0], 2) : i >= n ? mix(pts[n - 2], pts[n - 1], 2) : pts[i];
  for (let i = 0; i < n - 1; i++) {
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    const t1 = Math.max(1e-4, sub(a, b)) ** 0.5;
    const t2 = t1 + Math.max(1e-4, sub(b, c)) ** 0.5;
    const t3 = t2 + Math.max(1e-4, sub(c, d)) ** 0.5;
    const k = Math.max(2, Math.ceil((sub(b, c) * 1.1) / step));
    for (let j = 0; j < k; j++) {
      const t = t1 + ((t2 - t1) * j) / k;
      const m = mix(b, c, (t - t1) / (t2 - t1));
      const u = mix(mix(a, b, t / t1), m, t / t2);
      const v = mix(m, mix(c, d, (t - t2) / (t3 - t2)), (t - t1) / (t3 - t1));
      out.push(mix(u, v, (t - t1) / (t2 - t1)));
    }
  }
  out.push(pts[n - 1]);
  return out;
}
/** The same line as `n` + 1 points, evenly apart. @param {number[][]} P @param {number} n */
function even(P, n) {
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + sub(P[i], P[i - 1]));
  let g = 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    const w = (L[L.length - 1] * i) / n;
    while (g < P.length - 2 && L[g + 1] < w) g++;
    return mix(P[g], P[g + 1], Math.min(1, Math.max(0, (w - L[g]) / Math.max(1e-6, L[g + 1] - L[g]))));
  });
}
const lengthOf = (/** @type {number[][]} */ P) => P.reduce((s, p, i) => (i ? s + sub(p, P[i - 1]) : 0), 0);
/** Each number of a row drawn level with its neighbours, `r` to either side. @param {number[]} A @param {number} r */
function level(A, r) {
  const S = [0];
  for (const a of A) S.push(S[S.length - 1] + a);
  return A.map((_, i) => {
    const [a, b] = [Math.max(0, i - r), Math.min(A.length, i + r + 1)];
    return (S[b] - S[a]) / (b - a);
  });
}

/**
 * The line one walks through these points: every corner on the floor rounded over about `round` metres, the stairs kept
 * to. @param {Walk} steps @param {number} [round]
 */
export function route(steps, round = 1) {
  const raw = through(steps.map((s) => [...s.p, s.stair]), 0.1);
  const n = Math.max(8, Math.ceil(lengthOf(raw) / 0.16));
  let P = even(raw, n).map(([x, y, z, stair]) => [x, y, z, Math.min(1, Math.max(0, stair))]);
  const h0 = lengthOf(raw) / n;
  // each point drawn toward its neighbours' middle, over and over: corners open out, the ends and the treads stay
  for (let k = Math.min(400, Math.round((round / h0) ** 2 * 0.9)); k > 0; k--)
    P = P.map((p, i) => (i && i < n ? mix(p, mix(P[i - 1], P[i + 1], 0.5), 0.05 + 0.55 * (1 - p[3])) : p));
  const N = n * 3;
  const D = even(through(P, h0 / 3), N).map(([x, y, z, stair]) => [x, y, z, Math.min(1, Math.max(0, stair))]);
  const h = lengthOf(D) / N;
  /** @param {number} m */ const near = (m) => Math.max(1, Math.round(m / h));
  const bends = level(
    D.map((p, i) => (i && i < N ? Math.min(3, (sub(mix(D[i - 1], D[i + 1], 0.5), p) * 2) / (h * h)) : 0)),
    near(0.4),
  );
  // slower round a bend, and at a stair's own pace on it
  const pace = level(D.map((p, i) => (1 - 0.48 * p[3]) / (1 + 0.32 * bends[i] * (1 - p[3]))), near(0.5));
  // one looks a few paces on, past the next bend; on a winding stair no further than its next steps
  let was = Number.NaN;
  const yaws = D.map((q, i) => {
    const on = near(3.6 - 2.7 * q[3]);
    const a = D[Math.min(i, N - Math.min(N, on))];
    const b = D[Math.min(N, i + on)];
    const to = Math.hypot(b[0] - a[0], b[2] - a[2]) < 0.05 ? was || 0 : (Math.atan2(b[0] - a[0], a[2] - b[2]) * 180) / Math.PI;
    was = Number.isNaN(was) ? to : was + ((((to - was) % 360) + 540) % 360) - 180;
    return was;
  });
  const facing = level(yaws, near(0.6));
  const climbs = level(
    D.map((p, i) => (Math.asin(Math.max(-1, Math.min(1, (D[Math.min(N, i + 1)][1] - D[Math.max(0, i - 1)][1]) / (2 * h)))) * 180) / Math.PI),
    near(0.8),
  );
  let g = 0;
  /** how far along each point of the walk is */
  const marks = steps.map((s, i) => {
    if (i === steps.length - 1) return N * h;
    let best = g;
    for (let j = g; j <= Math.min(N, g + near(i ? 14 : 1)); j++) if (sub(D[j], s.p) < sub(D[best], s.p)) best = j;
    g = best;
    return best * h;
  });
  const treads = D.map((p) => p[3]);
  const read = (/** @type {number[]} */ A, /** @type {number} */ s) => {
    const x = Math.min(N - 1e-6, Math.max(0, s / h));
    const i = Math.floor(x);
    return A[i] + (A[i + 1] - A[i]) * (x - i);
  };
  return {
    steps,
    marks,
    points: D,
    /** in metres */
    length: h * N,
    /** @param {number} s how far one has come, metres @returns {Vec3} between two points, on the curve they lie on */
    at(s) {
      const x = Math.min(N - 1e-6, Math.max(0, s / h));
      const i = Math.floor(x);
      const f = x - i;
      const [a, b, c, d] = [D[Math.max(0, i - 1)], D[i], D[i + 1], D[Math.min(N, i + 2)]];
      const on = (/** @type {number} */ k) =>
        b[k] + 0.5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + f * (3 * (b[k] - c[k]) + d[k] - a[k])));
      return [on(0), on(1), on(2)];
    },
    /** How briskly one goes there, of one's full pace. @param {number} s */
    pace: (s) => read(pace, s),
    /** Whether that is a stair (between the two: stepping on or off it). @param {number} s */
    stair: (s) => read(treads, s),
    /** The way one faces who looks where they go; `back`: walking it the other way.
     * @param {number} s @param {boolean} [back] @returns {{ yaw: number, pitch: number }} */
    faces(s, back = false) {
      const up = read(climbs, s) * (back ? -1 : 1);
      return { yaw: read(facing, s) + (back ? 180 : 0), pitch: Math.max(-17, Math.min(9, up * 0.45)) - 2.5 };
    },
  };
}
/** @typedef {ReturnType<typeof route>} Route */
