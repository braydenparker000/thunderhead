// @ts-check
// The ground one walks on, and the way from one place to another over it. The ground is a few named points that lie open
// to each other, all that stands on the floor (measured from the room's own model), its raised parts, its stairs, its
// doors, what draws the eye up in passing, and its zones; another piece of ground (a bridge, a street) is one more such
// record, `join`ed to this one. A way is the shortest walk over it: pulled tight past the corners as a person cuts them,
// kept a shoulder's breadth and a little more from whatever stands there, and rounded, so its bends have no kinks. It
// knows how high the floor is at every step of it, where a stair, a step or a door comes, and how it bends.
// Pure arithmetic on [x, y, z] in metres (y up, -z north); how one walks it is in stride.js.

/** @typedef {import('./math.js').Vec3} Vec3 */
/** Something that stands on the floor: its middle, half its width and depth, and its turn (cos, sin); a round one has its
 * radius for a width and no depth (-1). `low`: one sees over it. `y`: how high the ground is that it stands on.
 * @typedef {{ x: number, z: number, w: number, d: number, c: number, s: number, r: number, low: boolean,
 *   y: number }} Solid */
/**
 * A piece of ground.
 * @typedef {object} Land
 * @property {Record<string, number[]>} points x, z, and how high the ground is there
 * @property {[string, string, number?][]} links which points lie open to each other, by name; between two at different
 *   heights the ground slopes, or, with a number, climbs by so many steps
 * @property {[string, string, number, number[][]?][]} stairs from where, to which place, and by how many treads; the line
 *   one climbs comes with the release (look.json `ways`), and so does the one from its head to the place, unless it is
 *   given here (x and z)
 * @property {Record<string, number[]>} stands where one's feet are at a place one only leans over to (x and z)
 * @property {number[][]} levels raised floors: x from and to, z from and to, how high (the last that holds a point counts)
 * @property {Solid[]} solids
 * @property {Door[]} doors
 * @property {{ at: Vec3, near: number[], most: number }[]} looks what the eye is drawn up to: where it is, from where on
 *   the floor (x, z, radius), and how far the head goes with it, degrees
 * @property {{ id: string, box: number[] }[]} zones the first that holds a point is its zone: x from and to, z from and to
 */
/** Two leaves that swing away from one who walks along `to`: the sill's middle, the way through it, half its width, and
 * how far a leaf swings (degrees). @typedef {{ id: string, at: number[], to: number[], half: number, swing: number }} Door */
/** A point of a walk: the floor there; its name, if it has one; on a stair's line, which stair's (`way`), whether it is a
 * tread (1), and how many are below it; `free`: how far the line may pass from it, if that is settled; `base`: how high
 * the ground is there without what is raised on it, if that is known.
 * @typedef {{ p: Vec3, n: string, way?: string, stair?: 0 | 1, tread?: number, free?: number, base?: number }} Step */

/** The eye's height over what one treads on. */
export const TALL = 1.66;
/** How far one keeps from what stands about when there is room (Fruin's shy distance from a wall is 0.45), and the least,
 * a shoulder and a hand's breadth. */
export const ROOM = { wide: 0.52, least: 0.3 };

// --- the ground of the room and the hall ----------------------------------------------------------------------------
/** @param {number} x @param {number} z @param {number} w @param {number} d @param {number} [turn] degrees, clockwise
 * @param {boolean} [low] @param {number} [y] @returns {Solid} */
export const block = (x, z, w, d, turn = 0, low = false, y = 0) => {
  const a = (turn * Math.PI) / 180;
  return { x, z, w, d, c: Math.cos(a), s: Math.sin(a), r: Math.hypot(w, d), low, y };
};
/** @param {number} x @param {number} z @param {number} r @param {boolean} [low] @param {number} [y] @returns {Solid} */
export const drum = (x, z, r, low = false, y = 0) => ({ x, z, w: r, d: -1, c: 1, s: 0, r, low, y });

/** All that stands on the floor of the room and the hall, from the model (spaces repo, worlds/py). */
const SOLIDS = [
  block(0, 6.35, 1.14, 0.45, 0, true), // the desk
  block(0, -10.36, 1.75, 0.72), // the altar, and the wall of icons to either side of its door
  block(2.35, -10.36, 0.56, 0.14),
  block(-2.79, -10.36, 0.1, 0.14),
  drum(-7.3, 0, 1.68), // the gallery's stair
  drum(-2.86, -12.33, 0.86),
  block(-2.18, 13.27, 0.14, 0.14), // the shafts of the doorway
  block(-1.8, 13.32, 0.3, 0.12),
  block(2.18, 13.27, 0.14, 0.14),
  block(1.8, 13.32, 0.3, 0.12),
  block(-2.9, 13.9, 1.27, 0.5), // the wall it goes through
  block(2.9, 13.9, 1.27, 0.5),
  block(-2.5, 18.85, 0.21, 4.6), // the hall
  block(2.5, 18.85, 0.21, 4.6),
  block(0, 23.4, 2.4, 0.18),
  block(0, 22.72, 0.56, 0.08), // the banner, and what stands beside it
  block(-0.86, 22.48, 0.28, 0.3, 0, true),
  block(0.86, 22.48, 0.28, 0.3, 0, true),
  drum(9, -11.29, 0.44, true), // the library: its globe, its long table, its folding chair
  block(9.65, -9.65, 1.07, 0.42, 45, true),
  block(11.07, -9.61, 0.27, 0.17, 45, true),
  block(-11.56, 6.78, 0.9, 0.3, -45, true), // the parlour: chest, commode, table, chair, and two small stands
  block(-11.12, 8.7, 0.27, 0.45, -31, true),
  drum(-10.27, 9.53, 0.26, true),
  block(-9.3, 10.2, 0.28, 0.28, 0, true),
  drum(-10.44, 6.5, 0.08, true),
  drum(-11.92, 7.86, 0.08, true),
];
for (const x of [-1, 1]) {
  SOLIDS.push(block(x * 4.16, -0.57, 0.92, 4.18, 0, true)); // the stalls, with the desks before them
  // the candle stands
  SOLIDS.push(drum(x * 8.55, -3.54, 0.33, true), drum(x * 8.55, 3.54, 0.33, true), drum(x * 3.54, 8.54, 0.33, true));
  SOLIDS.push(drum(x * 2.62, 12.15, 0.33, true), drum(x * 1.62, 22.25, 0.33, true), drum(x * 3.38, -8.62, 0.42, true));
}
for (const [x, z] of [
  [8.2, -11.88],
  [11.88, -8.2],
  [-8.21, -10.67],
  [-10.67, -8.21],
])
  SOLIDS.push(drum(x, z, 0.33, true));
// eight arches in a ring, each with its bay behind: from how deep into it one cannot go on, and what takes up its end
for (const [k, deep] of [12.95, 15.05, 15.3, 13.75, 13.55, 15.3, 15.3, 14.5].entries()) {
  const a = (k * Math.PI) / 4;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const at = (/** @type {number} */ u, /** @type {number} */ d, /** @type {number} */ w, /** @type {number} */ e) =>
    block(u * c + d * s, u * s - d * c, w, e, k * 45);
  for (const u of [-1, 1]) SOLIDS.push(at(u * 3.38, 10.48, 0.55, 1.2), at(u * 3.86, 13, 0.18, 2.6)); // pier and wall
  if (k !== 4) SOLIDS.push(at(0, deep + 0.4, 3.7, 0.4)); // (the south one is the doorway)
  if (k === 7) SOLIDS.push(at(0, 14.2, 1.02, 0.45), at(0, 13.46, 0.74, 0.2)); // the organ's keys, and its bench
  const b = a + Math.PI / 8;
  SOLIDS.push(block(10.5 * Math.sin(b), -10.5 * Math.cos(b), 0.72, 0.68, k * 45 + 22.5)); // between it and the next
}

/** From the head of the stair round to the gallery's front. Between the shafts of its arches and the rail there is hardly a
 * foot's breadth, so one goes close by the rail; the line is drawn tight between these, and so runs a hand within them. */
const ROUND = [
  [-8.66, 0.45],
  [-9.26, 0.5],
  [-9.62, 1.1],
  [-9.05, 2.09],
  [-8.82, 3.21],
  [-8.35, 4.44],
  [-7.65, 5.56],
  [-6.8, 6.57],
];

/** @type {Land} */
export const HOME = {
  points: {
    hub: [0, -1.2],
    north: [0, -5.6],
    south: [0, 4.2],
    westside: [-1.72, 7.6],
    eastside: [1.72, 7.6],
    deskwest: [-2.95, 5.1],
    deskeast: [2.95, 5.1],
    behind: [0, 10.6], // between the desk and the great doors
    doorway: [0, 13.9],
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
  },
  links: [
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
  ],
  stairs: [
    ['bywest', 'gallery', 80, ROUND],
    ['west', 'gallery', 80, ROUND],
    ['screen', 'window', 17],
  ],
  stands: { book: [0, 7.5] }, // before the desk, bent over the open book
  levels: [
    [-2.32, 2.32, 5.01, 8.72, 0.15], // the two steps the desk stands on
    [-2.05, 2.05, 5.29, 8.72, 0.3],
  ],
  solids: SOLIDS,
  doors: [{ id: 'great', at: [0, 13.48], to: [0, 1], half: 1.5, swing: 84 }],
  looks: [{ at: [0, 27, 0], near: [0, 0, 4.4], most: 17 }], // the dome
  zones: [
    { id: 'hall', box: [-3, 3, 13.48, 24] },
    { id: 'room', box: [-16, 16, -16, 13.48] },
  ],
};
/** Several pieces of ground as one; `links` are the ones between them. @param {Land[]} lands @param {Land['links']} links
 * @returns {Land} */
export const join = (lands, links = []) => ({
  points: Object.assign({}, ...lands.map((l) => l.points)),
  links: [...lands.flatMap((l) => l.links), ...links],
  stairs: lands.flatMap((l) => l.stairs),
  stands: Object.assign({}, ...lands.map((l) => l.stands)),
  levels: lands.flatMap((l) => l.levels),
  solids: lands.flatMap((l) => l.solids),
  doors: lands.flatMap((l) => l.doors),
  looks: lands.flatMap((l) => l.looks),
  zones: lands.flatMap((l) => l.zones),
});

// --- what is where --------------------------------------------------------------------------------------------------
const within = (/** @type {number[]} */ b, /** @type {number} */ x, /** @type {number} */ z, more = 0) =>
  x > b[0] - more && x < b[1] + more && z > b[2] - more && z < b[3] + more;
/** The zone a point lies in. @param {number} x @param {number} z @param {Land} [land] */
export const zoneOf = (x, z, land = HOME) => land.zones.find((q) => within(q.box, x, z))?.id ?? '';
/** How much higher than the ground round it the floor is. @param {Land} land @param {number} x @param {number} z */
const raised = (land, x, z) => land.levels.reduce((h, b) => (within(b, x, z) ? b[4] : h), 0);

/** The way out of the thing asked about last, x and z. */
const out = [0, 0];
/** How far a point is from a thing; under nought, within it. @param {Solid} o @param {number} x @param {number} z */
function from(o, x, z) {
  const [dx, dz] = [x - o.x, z - o.z];
  if (o.d < 0) {
    const n = Math.hypot(dx, dz) || 1e-6;
    out[0] = dx / n;
    out[1] = dz / n;
    return n - o.w;
  }
  const u = dx * o.c + dz * o.s;
  const v = dx * o.s - dz * o.c;
  let [a, b] = [Math.abs(u) - o.w, Math.abs(v) - o.d];
  const far = a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b);
  if (a > 0 && b > 0) [a, b] = [a / far, b / far];
  else [a, b] = a > b ? [1, 0] : [0, 1];
  if (u < 0) a = -a;
  if (v < 0) b = -b;
  out[0] = a * o.c + b * o.s;
  out[1] = a * o.s - b * o.c;
  return far;
}
/** Whether a thing is in the way of one who walks at that height. @param {Solid} o @param {number} y */
const stands = (o, y) => Math.abs(y - o.y) < 2.2;
/** How much room there is round a point of the floor. @param {number} x @param {number} z @param {Land} [land]
 * @param {number} [y] how high that floor is */
export const clear = (x, z, land = HOME, y = 0) =>
  land.solids.reduce((m, o) => (stands(o, y) ? Math.min(m, from(o, x, z)) : m), 9);

/** Whether one could walk straight from one point to the other: nothing within `least` of the line, and no step up on to a
 * raised floor only to go down from it again. @param {Vec3} p @param {Vec3} q the floor there @param {Land} land */
function open(p, q, land, least = ROOM.least + 0.06) {
  const [a, b] = [p, q].map((v) => [v[0], v[2]]);
  const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const near = Math.min(least, clear(a[0], a[1], land, p[1]), clear(b[0], b[1], land, q[1])) - 0.01;
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const about = land.solids.filter(
    (o) => stands(o, p[1]) && Math.hypot(o.x - mid[0], o.z - mid[1]) < o.r + far / 2 + least,
  );
  const up = raised(land, a[0], a[1]) + raised(land, b[0], b[1]) > 0;
  for (let n = Math.ceil(far / 0.12), i = 1; i < n; i++) {
    const [x, z] = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    if (!up && raised(land, x, z)) return false;
    for (const o of about) if (from(o, x, z) < near) return false;
  }
  return true;
}
/** Whether something high stands between two points. @param {number} x @param {number} z @param {number} X @param {number} Z
 * @param {Land} land */
export function hidden(x, z, X, Z, land = HOME) {
  return land.solids.some((o) => {
    if (o.low) return false;
    // the line in the thing's own axes: where along it one is within its width, and within its depth
    const p = [(x - o.x) * o.c + (z - o.z) * o.s, (x - o.x) * o.s - (z - o.z) * o.c];
    const q = [(X - o.x) * o.c + (Z - o.z) * o.s, (X - o.x) * o.s - (Z - o.z) * o.c];
    const half = o.d < 0 ? [o.w * 0.85, o.w * 0.85] : [o.w, o.d];
    let [t0, t1] = [0, 1];
    for (let k = 0; k < 2; k++) {
      const d = q[k] - p[k] || 1e-9;
      const [a, b] = [(-half[k] - p[k]) / d, (half[k] - p[k]) / d];
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    return t0 < t1;
  });
}

const apart = (/** @type {number[]} */ a, /** @type {number[]} */ b) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** @template {number[]} T @param {T} a @param {T} b @param {number} t @returns {T} */
export const mix = (a, b, t) => /** @type {T} */ (a.map((v, i) => v + (b[i] - v) * t));

// --- from place to place --------------------------------------------------------------------------------------------
/** The floor under a place's eye: a stair's last tread, or the ground's own height there.
 * @param {string} id @param {Vec3} eye @param {Record<string, Vec3[]>} ways @param {Land} land @returns {Vec3} */
function footing(id, eye, ways, land) {
  const line = ways[id];
  const up = line ? line[line.length - 1][1] : eye[1] > 3 ? eye[1] - TALL : raised(land, eye[0], eye[2]);
  return [eye[0], up, eye[2]];
}

/** How high the eye is over the floor at a place. @param {string} id @param {Record<string, Vec3>} eyes
 * @param {Record<string, Vec3[]>} ways @param {Land} land */
const rises = (id, eyes, ways, land) => (eyes[id] ? eyes[id][1] - footing(id, eyes[id], ways, land)[1] : TALL);

/** The way from a place to another. @param {string} a @param {string} b @param {Record<string, Vec3>} eyes each place's eye
 * @param {Record<string, Vec3[]>} [ways] the treads of the stairs @param {Land} [land] */
export const between = (a, b, eyes, ways = {}, land = HOME) =>
  route(walk(a, b, eyes, ways, null, land), { land, tall: [a, b].map((id) => rises(id, eyes, ways, land)) });

/**
 * The shortest walk between two places, as the points it passes (both ends in it).
 * @param {string} from_ @param {string} to @param {Record<string, Vec3>} eyes each place's eye
 * @param {Record<string, Vec3[]>} [ways] the treads of the stairs @param {{ way: Route, s: number } | null} [on] one is on
 *   the way already, so far along another: from there @param {Land} [land] @returns {Step[]}
 */
export function walk(from_, to, eyes, ways = {}, on = null, land = HOME) {
  /** @type {Record<string, Vec3>} */
  const at = Object.fromEntries(Object.entries(eyes).map(([n, e]) => [n, footing(n, e, ways, land)]));
  for (const [n, [x, z, y = 0]] of Object.entries(land.points)) at[n] = [x, y + raised(land, x, z), z];
  /** the ways between two names, and what lies between them @type {[string, string, Step[]][]} */
  const links = [];
  /** @returns {Step[]} */
  const stand = (/** @type {string} */ n) => {
    const q = land.stands[n];
    return q ? [{ p: [q[0], raised(land, q[0], q[1]), q[1]], n: '', free: 0.4 }] : [];
  };
  for (const [a, b, steps] of land.links) {
    const line = [...stand(a), ...stand(b)];
    // a straight stair between two points: from tread to tread
    if (steps && at[a] && at[b])
      for (let i = 0; i <= steps; i++)
        line.push({ p: mix(at[a], at[b], (i + 0.02) / (steps + 0.04)), n: '', way: `${a}-${b}`, stair: 1, tread: i });
    links.push([a, b, line]);
  }
  /** @type {Record<string, Step[]>} */
  const climbs = {};
  for (const [foot, place, treads, round] of land.stairs) {
    const line = ways[place] ?? [];
    const top = line.length ? line[line.length - 1][1] : 1;
    const up = round ? line.slice(0, line.findIndex((p) => p[1] > top - 0.04) + 1) : line;
    climbs[place] ??= [
      ...up.map((p) => {
        const stair = /** @type {0 | 1} */ (p[1] > 0.04 && p[1] < top - 0.04 ? 1 : 0);
        return { p, n: '', way: place, stair, tread: (p[1] / top) * treads };
      }),
      ...(line.length ? (round ?? []) : []).map(([x, z]) => {
        return /** @type {Step} */ ({ p: [x, top, z], n: '', way: place, stair: 0, tread: treads, free: 0.12 });
      }),
    ];
    links.push([foot, place, climbs[place]]);
  }
  let start = from_;
  /** @type {Step | null} */
  let begin = null;
  if (on) {
    start = '';
    const { way, s } = on;
    const p = way.floor(s);
    at[start] = p;
    begin = way.step(s);
    /** between which two points of a stair's line one is; before it (0), or past it */
    const among = (/** @type {Step[]} */ line) => {
      let [best, j] = [0.4, 0];
      for (let i = 1; i < line.length; i++) {
        const d = apart(line[i - 1].p, p) + apart(line[i].p, p) - apart(line[i].p, line[i - 1].p);
        if (d < best) [best, j] = [d, i];
      }
      return j || (apart(line[0].p, p) < apart(line[line.length - 1].p, p) ? 0 : line.length);
    };
    const stair = climbs[way.climbs(s)];
    if (stair && way.tread(s) > 0.5) {
      // on a stair there is only up and down
      const j = among(stair);
      for (const [foot, place] of land.stairs) {
        if (climbs[place] !== stair) continue;
        links.push([start, place, stair.slice(j)], [start, foot, stair.slice(0, j).reverse()]);
      }
    } else {
      // to whatever lies open from there, and, whatever else, on along the way one is on
      for (const [n, q] of Object.entries(at))
        if (n && Math.abs(q[1] - p[1]) < 0.6 && apart(p, q) < 9 && open(p, q, land)) links.push([start, n, stand(n)]);
      for (const [n, end] of /** @type {[string, number][]} */ ([
        [way.steps[way.steps.length - 1].n, way.length],
        [way.steps[0].n, 0],
      ])) {
        /** @type {Step[]} */
        const line = [];
        let climb = null;
        for (let k = 1; !climb && k < Math.abs(end - s) / 0.5; k++) {
          const u = s + Math.sign(end - s) * k * 0.5;
          climb = climbs[way.climbs(u)];
          if (!climb) line.push(way.step(u));
          else if (apart(climb[0].p, way.floor(u)) < apart(climb[climb.length - 1].p, way.floor(u)))
            links.push([start, climb[0].way ?? '', [...line, ...climb.slice(among(climb))]]);
          else
            for (const [foot, place] of land.stairs)
              if (climbs[place] === climb)
                links.push([start, foot, [...line, ...climb.slice(0, among(climb)).reverse()]]);
        }
        if (!climb && n) links.push([start, n, line]);
      }
    }
  }
  const step = (/** @type {string} */ n) => /** @type {Step} */ ({ p: at[n], n });
  /** @type {Record<string, number>} */
  const far = { [start]: 0 };
  /** @type {Record<string, Step[]>} */
  const by = { [start]: [begin ?? step(start)] };
  const next_ = new Set([start]);
  while (next_.size) {
    const here = [...next_].sort((a, b) => far[a] - far[b])[0];
    if (here === to) return by[to];
    next_.delete(here);
    for (const [a, b, line] of links) {
      const next = a === here ? b : b === here ? a : null;
      if (next === null || !at[next]) continue;
      const on_ = [...(a === here ? line : [...line].reverse()), step(next)];
      // rather up the middle of the church than round behind the stalls
      const by_ = line.length < 2 && [here, next].some((n) => n === 'west' || n === 'east') ? 1.4 : 1;
      const d = far[here] + by_ * on_.reduce((s, q, i) => s + apart(q.p, i ? on_[i - 1].p : at[here]), 0);
      if (d >= (far[next] ?? 1e9)) continue;
      far[next] = d;
      by[next] = [...by[here], ...on_];
      next_.add(next);
    }
  }
  return [begin ?? step(start), step(to)];
}

// --- the line one walks ---------------------------------------------------------------------------------------------
/** Each number of a row drawn level with its neighbours, `r` to either side, the two ends as they are.
 * @param {Float64Array} A @param {number} r */
function level(A, r) {
  const n = A.length;
  const S = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) S[i + 1] = S[i] + A[i];
  return A.map((_, i) => {
    const k = Math.min(r, i, n - 1 - i);
    return (S[i + k + 1] - S[i - k]) / (2 * k + 1);
  });
}
/**
 * The line one walks through these points.
 * @param {Step[]} steps
 * @param {{ land?: Land, tall?: number[], before?: Step[],
 *   lead?: { at: (m: number) => Step, to: number[], far: number }, back?: number, v?: number }} [o] `tall`: how high the eye is over
 *   the floor at either end, a walker's height unless given; `before`: what one is already committed to, on the way one was
 *   on, as far as the first of the steps; `lead`: the way one was on, so far on from there, which way it goes, and over how many
 *   metres one leaves it; `back`: how far along the line one is to begin with; `v`: how fast one goes there
 */
export function route(steps, { land = HOME, tall = [], before = [], lead, back = 0, v = 0 } = {}) {
  // pulled tight: from each point on to the last one that lies open from it, where the ground between is even
  /** @type {Step[]} */
  const line = [];
  for (let i = 0; i < steps.length; ) {
    line.push(steps[i]);
    let j = i + 1;
    if (!steps[i].way)
      for (let k = i + 2; k < Math.min(steps.length, i + 9) && !steps[k - 1].way && !steps[k - 1].free; k++) {
        const [a, b] = [steps[i].p, steps[k].p];
        if (steps[k].stair) break;
        const even = steps.slice(i + 1, k).every((q) => {
          const t = apart(q.p, a) / (apart(q.p, a) + apart(q.p, b));
          const lie = (/** @type {Vec3} */ p) => p[1] - raised(land, p[0], p[2]);
          return Math.abs(lie(q.p) - (lie(a) + (lie(b) - lie(a)) * t)) < 0.05;
        });
        if (even && open(a, b, land)) j = k;
      }
    i = j;
  }

  // nodes a hand and a half apart, to be moved about: x, z, the ground's height without its steps, treads, on a stair
  /** @type {number[][]} */
  const laid = [];
  /** how far each may move: a stair's treads are kept to, a landing nearly, the floor is free @type {number[]} */
  const free = [];
  const lay = (/** @type {Step} */ s) => {
    const [x, y, z] = s.p;
    return [x, z, s.base ?? (s.way ? y : y - raised(land, x, z)), s.tread ?? Number.NaN, s.stair ?? 0];
  };
  const loose = (/** @type {Step} */ t) => (t.stair ? 0.03 : (t.free ?? (!t.way ? 9 : t.p[1] > 1 ? 0.16 : 0.5)));
  for (const p of before) {
    laid.push(lay(p));
    free.push(0);
  }
  for (const [i, s] of line.entries()) {
    const b = lay(s);
    const last = line[i - 1];
    if (last) {
      const a = lay(last);
      if (Number.isNaN(a[3])) a[3] = b[3];
      if (Number.isNaN(b[3])) b[3] = a[3];
      const [f, g] = [loose(last), loose(s)];
      const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.ceil(far / 0.15);
      for (let k = 1; k < n; k++) {
        laid.push(mix(a, b, k / n));
        // off a stair's line, or a stand, one is free again within a step or two
        const more = (last.way || s.way ? 0.45 : 6) * far;
        const loose_ = Math.min(f + (more * k) / n, g + (more * (n - k)) / n);
        free.push(loose_ < 1 ? loose_ : 9);
      }
    }
    if (i || !before.length) {
      laid.push(b);
      free.push(i && i < line.length - 1 ? loose(s) : 0);
    }
  }
  while (laid.length < 4) {
    laid.splice(1, 0, mix(laid[0], laid[1], 0.5));
    free.splice(1, 0, 9);
  }
  const M = laid.length - 1;
  // before the first tread there is none, and after the last no more
  for (let i = 1; i <= M; i++) if (Number.isNaN(laid[i][3])) laid[i][3] = laid[i - 1][3];
  for (let i = M - 1; i >= 0; i--) if (Number.isNaN(laid[i][3])) laid[i][3] = laid[i + 1][3];
  const [Qx, Qz, Qy, Qt, Qk] = [0, 1, 2, 3, 4].map((c) => Float64Array.from(laid, (q) => q[c] || 0));
  const ends = [0, M].map((i) => Math.max(0.05, clear(Qx[i], Qz[i], land, Qy[i])));
  // what each of them might have to give way to: things that stand near, and raised floors, unless one stood on one
  /** @type {Solid[][]} */
  const near = [];
  /** @type {number[][][]} */
  const edges = [];
  for (const [i, [x, z, y]] of laid.entries()) {
    const wide = free[i] > 1;
    near.push(wide ? land.solids.filter((o) => Math.hypot(x - o.x, z - o.z) < o.r + 1.3 && stands(o, y)) : []);
    edges.push(wide && !raised(land, x, z) ? land.levels.filter((b) => within(b, x, z, 1.5)) : []);
  }
  /** Draws each node toward the middle of its neighbours, and out of what is nearer than one likes; one that may move less
   * than `hold` is kept to that. */
  const settle = (/** @type {number} */ times, /** @type {number} */ wide, hold = 1) => {
    for (let k = 0; k < times; k++)
      for (let j = 1; j < M; j++) {
        const i = k % 2 ? M - j : j;
        if (!free[i]) continue;
        let x = Qx[i] + ((Qx[i - 1] + Qx[i + 1]) / 2 - Qx[i]) * 0.8;
        let z = Qz[i] + ((Qz[i - 1] + Qz[i + 1]) / 2 - Qz[i]) * 0.8;
        if (free[i] < hold) {
          const [X, Z] = [laid[i][0], laid[i][1]];
          const far = Math.hypot(x - X, z - Z) / free[i];
          if (far > 1) {
            x = X + (x - X) / far;
            z = Z + (z - Z) / far;
          }
        } else if (wide && free[i] > 1) {
          const most = Math.min(wide, ends[0] + i * 0.1, ends[1] + (M - i) * 0.1);
          for (const o of near[i]) {
            const d = most - from(o, x, z);
            if (d > 0) {
              x += out[0] * d;
              z += out[1] * d;
            }
          }
          // round a raised floor, not over a corner of it
          for (const b of edges[i]) {
            if (!within(b, x, z, 0.2)) continue;
            const least = Math.min(x - b[0], b[1] - x, z - b[2], b[3] - z);
            if (least === x - b[0]) x = b[0] - 0.2;
            else if (least === b[1] - x) x = b[1] + 0.2;
            else if (least === z - b[2]) z = b[2] - 0.2;
            else z = b[3] + 0.2;
          }
        }
        Qx[i] = x;
        Qz[i] = z;
      }
  };
  settle(70, ROOM.wide);
  settle(10, ROOM.least + 0.1);
  // and what corners are left are rounded, as one's own weight rounds them
  settle(14, 0, 0.1);
  settle(4, ROOM.least + 0.08, 0.1);
  let behind = false;
  if (lead) {
    let k = 1;
    while (k < M && Math.hypot(Qx[k] - Qx[0], Qz[k] - Qz[0]) < 0.6) k++;
    const [dx, dz] = [Qx[k] - Qx[0], Qz[k] - Qz[0]];
    behind = dx * lead.to[0] + dz * lead.to[1] < -0.15 * Math.hypot(dx, dz);
  }
  if (lead && !behind) {
    // off the way one was on, over a few paces; fewer if something stands between the two
    const [ox, oz, oy] = [Qx, Qz, Qy].map((Q) => Q.slice());
    for (let { far } = lead; far > 0.1; far *= 0.6) {
      let room = true;
      for (let i = 0, m = 0; i < M && m < far; m += Math.hypot(ox[i + 1] - ox[i], oz[i + 1] - oz[i]), i++) {
        const { p, base = p[1] } = lead.at(m);
        const t = m / far;
        const by = t ** 3 * (10 - 15 * t + 6 * t * t);
        Qx[i] = p[0] + (ox[i] - p[0]) * by;
        Qz[i] = p[2] + (oz[i] - p[2]) * by;
        Qy[i] = base + (oy[i] - base) * by;
        const least = Math.min(ROOM.least, clear(ox[i], oz[i], land, base), clear(p[0], p[2], land, base)) - 0.02;
        if (clear(Qx[i], Qz[i], land, base) < least) room = false;
      }
      if (room) break;
      Qx.set(ox);
      Qz.set(oz);
      Qy.set(oy);
    }
  }

  // a curve through them whose bends come on and go off evenly (a cubic B-spline), then points evenly apart on it
  const w = [0, 0, 0, 0];
  let at = 0;
  const go = (/** @type {number} */ t) => {
    at = Math.min(M - 1, Math.floor(t));
    const f = t - at;
    w[0] = (1 - f) ** 3 / 6;
    w[1] = (3 * f ** 3 - 6 * f * f + 4) / 6;
    w[2] = (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6;
    w[3] = f ** 3 / 6;
  };
  const get = (/** @type {Float64Array} */ Q) =>
    w[0] * (at ? Q[at - 1] : 2 * Q[0] - Q[1]) +
    w[1] * Q[at] +
    w[2] * Q[at + 1] +
    w[3] * (at < M - 1 ? Q[at + 2] : 2 * Q[M] - Q[M - 1]);
  const FINE = 3;
  const run = new Float64Array(M * FINE + 1);
  go(0);
  for (let i = 1, [x, z] = [get(Qx), get(Qz)]; i <= M * FINE; i++) {
    go(i / FINE);
    const [a, c] = [get(Qx), get(Qz)];
    run[i] = run[i - 1] + Math.hypot(a - x, c - z);
    [x, z] = [a, c];
  }
  const length = run[M * FINE];
  const N = Math.max(8, Math.ceil(length / 0.07));
  const h = length / N;
  const [X, Z, Y, T, K] = [Qx, Qz, Qy, Qt, Qk].map(() => new Float64Array(N + 1));
  for (let i = 0, g = 0; i <= N; i++) {
    while (g < run.length - 2 && run[g + 1] < i * h) g++;
    go(Math.min(M, (g + Math.min(1, (i * h - run[g]) / Math.max(1e-9, run[g + 1] - run[g]))) / FINE));
    X[i] = get(Qx);
    Z[i] = get(Qz);
    Y[i] = get(Qy);
    T[i] = get(Qt);
    K[i] = get(Qk);
  }
  const span = (/** @type {number} */ m) => Math.max(1, Math.round(m / h));

  // the floor under it: the body rises to a step as one treads on it, over the length of the stride
  /** where the floor steps up or down, how far along and by how much; a stair's first tread and its last
   * @type {{ s: number, rise: number }[]} */
  const sills = [];
  const lift = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    lift[i] = raised(land, X[i], Z[i]);
    const rise = i ? lift[i] - lift[i - 1] : 0;
    const last = sills[sills.length - 1];
    if (Math.abs(rise) > 0.04) {
      if (last && i * h - last.s < 0.2) last.rise += rise;
      else sills.push({ s: i * h, rise });
    }
    if (i && K[i] > 0.5 !== K[i - 1] > 0.5) sills.push({ s: i * h, rise: 0.18 });
  }
  const soft = level(level(lift, span(0.2)), span(0.14));
  const base = Y.slice();
  for (let i = 0; i <= N; i++) Y[i] += soft[i];
  Y.set(level(Y, span(0.25)));

  // how it bends, and how it climbs
  const way = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const [a, b] = [Math.max(0, i - 1), Math.min(N, i + 1)];
    const to = Math.atan2(X[b] - X[a], Z[a] - Z[b]);
    way[i] = i ? way[i - 1] + Math.atan2(Math.sin(to - way[i - 1]), Math.cos(to - way[i - 1])) : to;
  }
  const bends = level(
    way.map((_, i) => (way[Math.min(N, i + 1)] - way[Math.max(0, i - 1)]) / (2 * h)),
    span(0.18),
  );
  // (a ramp's slope tells on one's pace; a stair's treads do that themselves, and a single step)
  const steep = level(K, span(0.8));
  const slope = level(
    Y.map((_, i) => (Y[Math.min(N, i + 1)] - Y[Math.max(0, i - 1)]) / (2 * h)),
    span(0.5),
  );
  const grade = slope.map((v, i) => (steep[i] > 0.001 || Math.abs(v) < 0.02 ? 0 : v));

  // the eye's height over the floor: a walker's, but at a place its own (one sits, leans or stands tall there)
  const own = [tall[0] ?? TALL, tall[1] ?? TALL];
  const mid = TALL + ((own[0] + own[1]) / 2 + 0.02 - TALL) * (1 - Math.min(1, Math.max(0, (length - 1.2) / 2)));
  // to stand taller takes a few paces; down one goes in the last
  const reach = own.map((t) => Math.min(length * 0.48, t < TALL - 0.08 ? 0.55 : 3));
  const H = Y.map((_, i) => {
    let up = mid;
    for (const k of [0, 1]) {
      const t = Math.min(1, ((k ? N - i : i) * h) / reach[k]);
      up += (own[k] - mid) * (1 - t * t * (3 - 2 * t));
    }
    return up;
  });

  const read = (/** @type {Float64Array} */ A, /** @type {number} */ s) => {
    const x = Math.min(N - 1e-6, Math.max(0, s / h));
    const i = Math.floor(x);
    return A[i] + (A[i + 1] - A[i]) * (x - i);
  };
  /** between two points, on the curve they lie on @param {Float64Array} A @param {number} s */
  const on = (A, s) => {
    const x = Math.min(N - 1e-6, Math.max(0, s / h));
    const i = Math.floor(x);
    const f = x - i;
    const [b, c] = [A[i], A[i + 1]];
    const [a, d] = [i ? A[i - 1] : 2 * b - c, i < N - 1 ? A[i + 2] : 2 * c - b];
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  };
  /** the stairs it takes, each from where to where @type {{ way: string, from: number, to: number }[]} */
  const climbs = [];
  /** the doors it goes through, and which way @type {{ door: Door, s: number, dir: number }[]} */
  const doors = [];
  /** the zones it comes to @type {{ id: string, s: number }[]} */
  const zones = [];
  for (let i = 0; i <= N; i++) {
    const id = zoneOf(X[i], Z[i], land);
    if (id !== zones[zones.length - 1]?.id) zones.push({ id, s: i * h });
    if (i)
      for (const door of land.doors) {
        const off = (/** @type {number} */ j) => (X[j] - door.at[0]) * door.to[0] + (Z[j] - door.at[1]) * door.to[1];
        if (off(i) > 0 === off(i - 1) > 0) continue;
        if (Math.hypot(X[i] - door.at[0], Z[i] - door.at[1]) < door.half + 0.2)
          doors.push({ door, s: i * h, dir: off(i) > 0 ? 1 : -1 });
      }
  }
  for (const s of [...before, ...steps]) {
    if (!s.way) continue;
    let [best, i] = [1e9, 0];
    for (let j = 0; j <= N; j++) {
      const d = (X[j] - s.p[0]) ** 2 + (Z[j] - s.p[2]) ** 2 + (Y[j] - s.p[1]) ** 2;
      if (d < best) [best, i] = [d, j];
    }
    const last = climbs[climbs.length - 1];
    if (last?.way === s.way) [last.from, last.to] = [Math.min(last.from, i * h), Math.max(last.to, i * h)];
    else climbs.push({ way: s.way, from: i * h, to: i * h });
  }
  return {
    steps,
    land,
    /** in metres, over the ground, as on a map */
    length,
    /** how far apart the points of the rows below are */
    h,
    /** each point of it: how sharply it bends (radians a metre), how it climbs, whether on a stair (0 to 1), and by which
     * tread */
    bends,
    slope,
    grade,
    treads: T,
    stairs: K,
    sills,
    doors,
    zones,
    back,
    v,
    /** whether the way there lies behind one who goes along `lead`: that is no way to leave it then */
    behind,
    /** Where the eye is, for one who stands there. @param {number} s how far one has come, metres @returns {Vec3} */
    at: (s) => [on(X, s), on(Y, s) + on(H, s), on(Z, s)],
    /** What one treads on there. @param {number} s @returns {Vec3} */
    floor: (s) => [on(X, s), on(Y, s), on(Z, s)],
    /** That, as a point of another way. @param {number} s @returns {Step} */
    step(s) {
      const stair = read(K, s) > 0.5 ? 1 : 0;
      const tread = stair ? read(T, s) : undefined;
      return { p: this.floor(s), n: '', way: this.climbs(s) || undefined, stair, tread, base: on(base, s) };
    },
    /** The way it goes there, degrees; the numbers run on, so a turn is never the long way round. @param {number} s */
    heading: (s) => (read(way, s) * 180) / Math.PI,
    /** How sharply it bends there. @param {number} s */
    bend: (s) => read(bends, s),
    /** Whether that is a stair (between the two: stepping on or off it). @param {number} s */
    stair: (s) => read(K, s),
    /** How many treads one has climbed. @param {number} s */
    tread: (s) => read(T, s),
    /** Which stair that is, if one is on one. @param {number} s */
    climbs: (s) => climbs.find((c) => s >= c.from - 0.05 && s <= c.to + 0.05)?.way ?? '',
  };
}
/** @typedef {ReturnType<typeof route>} Route */

/**
 * Another way, from where one is on this one, taken without a jump: one goes on along the old line for as long as it
 * takes to turn off it or, if the new way lies behind, to stop.
 * @param {Route} was @param {number} s how far along it one is @param {number} v and how fast one goes, metres a second
 *   (under nought on the way back) @param {string} to @param {Record<string, Vec3>} eyes @param {Record<string, Vec3[]>} [ways]
 */
export function reroute(was, s, v, to, eyes, ways = {}) {
  const { land } = was;
  const go = Math.sign(v) || 1;
  const fast = Math.abs(v);
  const after = go > 0 ? was.length - s : s;
  const steps = walk('', to, eyes, ways, { way: was, s }, land);
  const p = steps[0].p;
  const o = { land, tall: [was.at(s)[1] - p[1], rises(to, eyes, ways, land)] };
  if (fast < 0.15) return route(steps, o);
  // from here, or from a pace back along the old line, whichever way one goes: what one is past already is left out
  const on = (/** @type {Vec3} */ q, /** @type {number} */ u, /** @type {number} */ side) => {
    const b = (was.heading(u) * Math.PI) / 180;
    return steps.slice(
      steps.findIndex((t, i) => {
        const [x, z] = [t.p[0] - q[0], t.p[2] - q[2]];
        const d = Math.hypot(x, z);
        return (
          i === steps.length - 1 ||
          (i > 0 && (d > 0.9 || (d > 0.05 && side * (x * Math.sin(b) - z * Math.cos(b)) > -0.2 * d)))
        );
      }),
    );
  };
  // off the old line in a bend, the wider the faster one goes
  const a = (was.heading(s) * Math.PI) / 180;
  const lead = {
    at: (/** @type {number} */ m) => was.step(s + go * m),
    to: [go * Math.sin(a), -go * Math.cos(a)],
    far: Math.min(after * 0.95, 0.3 + 0.62 * fast),
  };
  const way = route([steps[0], ...on(p, s, go)], { ...o, lead, v: fast });
  if (!way.behind) return way;
  // stop, turn, and back past here; a pace of the old line behind one is kept to, so that one stands on it now
  const far = Math.min(after, 0.12 + fast ** 2 / 5);
  /** @type {Step[]} */
  const before = [];
  for (let n = Math.max(1, Math.round(far / 0.14)), i = n; i >= 0; i--) before.push(was.step(s + (go * far * i) / n));
  let end = s;
  for (let i = 0; i < 3 && (go > 0 ? end > 0.17 : end < was.length - 0.17); i++) {
    end -= go * 0.15;
    before.push(was.step(end));
  }
  const last = before[before.length - 1];
  return route([last, ...on(last.p, end, -go)], { ...o, before, back: far, v: -fast });
}
