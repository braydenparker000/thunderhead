// @ts-check
// The way from one place to another: a few waypoints through the room (between the desk and the doors, round the
// pillars, under the dome), the shortest walk between any two places, every corner rounded off as a person would
// walk it, and slower round the bends. Pure arithmetic on [x, y, z] in metres (y up, -z north).

/** @typedef {import('./math.js').Vec3} Vec3 */

/** The waypoints. @type {Record<string, Vec3>} */
export const POINTS = {
  hub: [0, 1.8, -1.2],
  north: [0, 1.9, -5.6],
  south: [0, 1.85, 3.4],
  over: [0, 2.25, 6.4], // over the desk
  deskwest: [-3.5, 1.75, 7.5],
  deskeast: [3.5, 1.75, 7.5],
  behind: [0, 1.76, 10.6], // between the desk and the great doors
  doorway: [0, 1.76, 13.6],
  bridge: [0, 1.78, 17.2],
  southwest: [-6.7, 1.7, 6.9],
  inwest: [-4.7, 1.95, 4.4],
  ineast: [4.7, 1.95, 4.4],
  northeast: [4.2, 1.75, -6.1],
  northwest: [-4.2, 1.75, -6.1],
  organpit: [-7.1, 1.7, -7.3],
  altar: [0, 1.8, -8.4],
  steps: [0, 3.5, -9.3],
  stair: [0, 3.9, -8.6],
  stairfoot: [0, 2.4, -6.2],
  high: [-4.6, 13.2, 4.6],
  higher: [-4.3, 8, 3.6],
  low: [-1.4, 3.2, 1.6],
};
/** Which points lie in the open to each other, by their names (places by theirs). @type {[string, string][]} */
export const LINKS = [
  ['hub', 'north'],
  ['hub', 'south'],
  ['hub', 'northeast'],
  ['hub', 'northwest'],
  ['hub', 'inwest'],
  ['hub', 'ineast'],
  ['hub', 'low'],
  ['south', 'over'],
  ['south', 'inwest'],
  ['south', 'ineast'],
  ['north', 'altar'],
  ['north', 'northeast'],
  ['north', 'northwest'],
  ['north', 'stairfoot'],
  ['stairfoot', 'stair'],
  ['altar', 'icons'],
  ['stair', 'window'],
  ['icons', 'steps'],
  ['steps', 'window'],
  ['over', 'desk'],
  ['over', 'book'],
  ['desk', 'book'],
  ['desk', 'behind'],
  ['desk', 'deskwest'],
  ['desk', 'deskeast'],
  ['book', 'deskwest'],
  ['book', 'deskeast'],
  ['behind', 'deskwest'],
  ['behind', 'deskeast'],
  ['behind', 'doorway'],
  ['doorway', 'bridge'],
  ['bridge', 'hall'],
  ['deskwest', 'southwest'],
  ['deskwest', 'inwest'],
  ['deskeast', 'ineast'],
  ['inwest', 'southwest'],
  ['southwest', 'parlour'],
  ['deskeast', 'media'],
  ['ineast', 'media'],
  ['northeast', 'books'],
  ['northwest', 'organpit'],
  ['organpit', 'organ'],
  ['hub', 'dome'],
  ['dome', 'south'],
  ['dome', 'north'],
  ['hub', 'clock'],
  ['south', 'clock'],
  ['low', 'higher'],
  ['higher', 'high'],
  ['high', 'gallery'],
];

const sub = (/** @type {Vec3} */ a, /** @type {Vec3} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** @param {Vec3} a @param {Vec3} b @param {number} t @returns {Vec3} */
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * The shortest walk between two places, as the points it passes (both ends in it).
 * @param {string} from @param {string} to @param {Record<string, Vec3>} eyes each place's eye @returns {Vec3[]}
 */
export function walk(from, to, eyes) {
  /** @type {Record<string, Vec3>} */
  const at = { ...POINTS, ...eyes };
  /** @type {Record<string, number>} */
  const far = { [from]: 0 };
  /** @type {Record<string, string>} */
  const by = {};
  const open = new Set([from]);
  const done = new Set();
  while (open.size) {
    const here = [...open].sort((a, b) => far[a] - far[b])[0];
    if (here === to) break;
    open.delete(here);
    done.add(here);
    for (const [a, b] of LINKS) {
      const next = a === here ? b : b === here ? a : '';
      if (!next || done.has(next) || !at[next]) continue;
      // through another place's own eye only if there is no other way
      const d = far[here] + sub(at[here], at[next]) + (next !== to && eyes[next] ? 0.6 : 0);
      if (d < (far[next] ?? Number.POSITIVE_INFINITY)) {
        far[next] = d;
        by[next] = here;
        open.add(next);
      }
    }
  }
  if (!(to in far)) return [at[from], at[to]];
  const names = [to];
  while (names[0] !== from) names.unshift(by[names[0]]);
  return names.map((n) => at[n]);
}

/** Points along the smooth curve through these (a centripetal Catmull-Rom spline), about `step` apart.
 * @param {Vec3[]} pts @param {number} step @returns {Vec3[]} */
function through(pts, step) {
  /** @type {Vec3[]} */
  const out = [];
  const n = pts.length;
  /** @param {number} i @returns {Vec3} the ends carried on past themselves */
  const p = (i) => (i < 0 ? mix(pts[1], pts[0], 2) : i >= n ? mix(pts[n - 2], pts[n - 1], 2) : pts[i]);
  for (let i = 0; i < n - 1; i++) {
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    const t1 = Math.max(1e-4, sub(a, b)) ** 0.5;
    const t2 = t1 + Math.max(1e-4, sub(b, c)) ** 0.5;
    const t3 = t2 + Math.max(1e-4, sub(c, d)) ** 0.5;
    const k = Math.max(2, Math.ceil((sub(b, c) * 1.1) / step));
    for (let j = 0; j < k; j++) {
      const t = t1 + ((t2 - t1) * j) / k;
      const A1 = mix(a, b, t / t1);
      const A2 = mix(b, c, (t - t1) / (t2 - t1));
      const A3 = mix(c, d, (t - t2) / (t3 - t2));
      const B1 = mix(A1, A2, t / t2);
      const B2 = mix(A2, A3, (t - t1) / (t3 - t1));
      out.push(mix(B1, B2, (t - t1) / (t2 - t1)));
    }
  }
  out.push(pts[n - 1]);
  return out;
}

/** The same line as `n` + 1 points, evenly apart. @param {Vec3[]} P @param {number} n @returns {Vec3[]} */
export function even(P, n) {
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + sub(P[i], P[i - 1]));
  const all = L[L.length - 1];
  /** @type {Vec3[]} */
  const out = [];
  let g = 0;
  for (let i = 0; i <= n; i++) {
    const w = (all * i) / n;
    while (g < P.length - 2 && L[g + 1] < w) g++;
    out.push(mix(P[g], P[g + 1], Math.min(1, Math.max(0, (w - L[g]) / Math.max(1e-6, L[g + 1] - L[g])))));
  }
  return out;
}
/** @param {Vec3[]} P */
export const lengthOf = (P) => P.reduce((s, p, i) => (i ? s + sub(p, P[i - 1]) : 0), 0);

/**
 * A path through these points, every corner rounded over about `round` metres, and how far along it one is after a
 * given share of the effort (bends take more of it than straights).
 * @param {Vec3[]} points @param {number} [round]
 */
export function route(points, round = 0.9) {
  const raw = through(points, 0.1);
  const len = Math.max(1e-3, lengthOf(raw));
  const n = Math.max(8, Math.min(140, Math.ceil(len / 0.16)));
  let P = even(raw, n);
  // each point drawn toward its neighbours' middle, over and over: corners open out, the ends stay
  for (let k = Math.round((round / (len / n)) ** 2 * 0.9); k > 0; k--)
    P = P.map((p, i) => (i && i < n ? mix(p, mix(P[i - 1], P[i + 1], 0.5), 0.6) : p));
  const N = 400;
  const D = even(through(P, len / n / 3), N);
  const h = lengthOf(D) / N;
  let K = D.map((p, i) => (i && i < N ? Math.min(3, (sub(mix(D[i - 1], D[i + 1], 0.5), p) * 2) / (h * h || 1)) : 0));
  const r = Math.max(1, Math.round(0.55 / Math.max(h, 1e-4)));
  for (let q = 0; q < 3; q++)
    K = K.map((_, i) => {
      let a = 0;
      let m = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(N, i + r); j++) {
        a += K[j];
        m++;
      }
      return a / m;
    });
  const C = [0];
  for (let i = 1; i <= N; i++) C.push(C[i - 1] + 1 + 0.75 * (K[i] + K[i - 1]));
  const all = C[N];
  return {
    points: D,
    /** its length in metres, and that length with the bends counted for more */
    length: h * N,
    effort: (all / N) * h * N,
    /** @param {number} e the share of the effort, 0 to 1 @returns {Vec3} */
    at(e) {
      const w = Math.min(1, Math.max(0, e)) * all;
      let lo = 0;
      let hi = N - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (C[mid] <= w) lo = mid;
        else hi = mid - 1;
      }
      const f = (w - C[lo]) / (C[lo + 1] - C[lo]);
      // between two points of the line, along the curve they lie on
      const a = D[Math.max(0, lo - 1)];
      const b = D[lo];
      const c = D[lo + 1];
      const d = D[Math.min(N, lo + 2)];
      return /** @type {Vec3} */ (
        b.map(
          (v, i) =>
            v + 0.5 * f * (c[i] - a[i] + f * (2 * a[i] - 5 * v + 4 * c[i] - d[i] + f * (3 * (v - c[i]) + d[i] - a[i]))),
        )
      );
    },
    /** How far along the line (0 to 1 of its length) that effort takes one. @param {number} e */
    far(e) {
      const w = e * all;
      let i = 0;
      while (i < N - 1 && C[i + 1] < w) i++;
      return i / N;
    },
  };
}
/** @typedef {ReturnType<typeof route>} Route */

/**
 * Which way one faces who walks a path looking where they go: the way to a point a couple of paces on, level but for
 * stairs, turned no further round than from the way faced at the start. @param {Route} way @param {number} yaw degrees
 * @returns {(e: number) => { yaw: number, pitch: number }}
 */
export function ahead(way, yaw) {
  const N = 64;
  /** @type {number[][]} */
  const T = [];
  let was = yaw;
  const on = Math.min(0.5, 1.7 / way.length);
  for (let i = 0; i <= N; i++) {
    const e = i / N;
    const a = way.at(Math.min(e, 1 - on * 0.5));
    const b = way.at(Math.min(1, Math.max(e, 0) + on));
    const flat = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const to = flat < 0.05 ? was : (Math.atan2(b[0] - a[0], -(b[2] - a[2])) * 180) / Math.PI;
    was += ((((to - was) % 360) + 540) % 360) - 180;
    const up = (Math.atan2(b[1] - a[1], Math.max(flat, 0.4)) * 180) / Math.PI;
    T.push([was, Math.max(-24, Math.min(24, up * 0.8)) - 1]);
  }
  return (e) => {
    const x = Math.min(N - 1e-6, Math.max(0, e * N));
    const i = Math.floor(x);
    const [p, q] = [T[i], T[i + 1]];
    return { yaw: p[0] + (q[0] - p[0]) * (x - i), pitch: p[1] + (q[1] - p[1]) * (x - i) };
  };
}

/**
 * A change of mind on the way: on along the old path until it meets the new one, never turning on the spot.
 * @param {Vec3} pos where the eye is @param {Route} old @param {number} e how far along it
 * @param {Vec3[]} fresh the walk to the new place from the nearest waypoint
 */
export function bend(pos, old, e, fresh) {
  const n = 60;
  const A = even(old.points, n);
  const B = even(fresh.length > 1 ? through(fresh, 0.1) : [pos, fresh[0]], 40);
  const L = old.length;
  const LB = lengthOf(B);
  const u = old.far(e) * n;
  let best = Number.POSITIVE_INFINITY;
  let i0 = 0;
  let j0 = 0;
  for (const [i, a] of A.entries())
    for (const [j, b] of B.entries()) {
      const d = sub(a, b) * 3 + (Math.abs(i - u) / n) * L * 0.5 + ((40 - j) / 40) * LB * 0.5;
      if (d < best) {
        best = d;
        i0 = i;
        j0 = j;
      }
    }
  /** @type {Vec3[]} */
  const pts = [pos];
  const step = Math.max(1, Math.round(n / Math.max(L, 1)));
  if (i0 > u) for (let i = Math.ceil(u); i < i0; i += step) pts.push(A[i]);
  else for (let i = Math.floor(u); i > i0; i -= step) pts.push(A[i]);
  const s2 = Math.max(1, Math.round(40 / Math.max(LB, 1)));
  for (let j = j0; j < 40; j += s2) pts.push(B[j]);
  pts.push(B[40]);
  return route(
    pts.filter((p, i) => !i || i === pts.length - 1 || sub(p, pts[i - 1]) > 0.25),
    1.5,
  );
}
