// Walking in Worlds Without Number (frontend/worlds/path.js, stride.js): from every place to every other there is a way
// that keeps clear of what stands about; along it nothing jumps, not where one is, nor how fast one goes, nor the way one
// looks, nor when one changes one's mind on the way; it takes as long as it takes a person; and the ground may be any.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, block, clear, drum, HOME, join, reroute, ROOM, route, TALL, walk, zoneOf } from '../frontend/worlds/path.js';
import { PLACES } from '../frontend/worlds/places.js';
import { comeTo, gait, gate, PACE, rest, setOff, stride, turned } from '../frontend/worlds/stride.js';

/** A winding stair, as a release's `ways` have it: its middle, how wide its line is, how far round and how high, from and to
 * where (degrees, clockwise from north), and what comes before its first tread and after its last. */
const winding = ([x, z, r], [from, turns], [treads, top], before, after) => [
  ...before.map(([a, b]) => [a, 0, b]),
  ...Array.from({ length: treads }, (_, i) => {
    const a = ((from - (turns * 360 * i) / (treads - 1)) * Math.PI) / 180;
    return [x + r * Math.sin(a), 0.07 + ((top - 0.07) * i) / (treads - 1), z - r * Math.cos(a)];
  }),
  ...after.map(([a, b]) => [a, top, b]),
];
/** Where each place's eye is, and the two stairs, to a hand's breadth. */
const EYES = {
  desk: [0, 1.8, 8.15], book: [0, 1.7, 6.63], hall: [0, 1.8, 20.65], organ: [-9.1, 1.46, -9.1], parlour: [-9.5, 1.62, 8.2],
  window: [0, 4.7, -10.62], media: [5.05, 1.65, 5.05], books: [8, 1.85, -8], icons: [0, 1.66, -3.3], dome: [0, 1.6, 0.6],
  clock: [0, 1.8, 3.2], gallery: [-5.7, 16.35, 7.43],
};
const WAYS = {
  window: winding([-2.86, -12.33, 0.515], [80, 0.75], [18, 3.06], [[-2.32, -8.9], [-2.32, -10.7], [-2.34, -11.6]], [[-2.45, -11.78], [-1.75, -11.55], [-0.85, -11.05]]),
  gallery: winding([-7.3, 0, 1.01], [175, 2.75], [81, 14.58], [[-8.55, 1.35]], [[-8.62, 0.55]]),
};
const FACING = { hall: 180, organ: -45, parlour: -118, media: 135, books: 45, gallery: 45 };
const PAIRS = Object.keys(PLACES).flatMap((a) => Object.keys(PLACES).filter((b) => b !== a).map((b) => [a, b]));
const OPEN = 0.75;
const at = (id) => ({ id, view: '' });
const face = (id) => ({ yaw: FACING[id] ?? 0, pitch: { dome: 70, gallery: -25, organ: -7 }[id] ?? 2, tan: 0.7, cx: 0, cy: 0 });
const need = (id) => (id === 'hall' ? 1 : 0);
const start = (way, a, b, grain = 7) => {
  const k = setOff(at(a), at(b), way, [face(a), face(b)]);
  k.body.grain = grain;
  return k;
};
/** One walk, moment by moment: each with where the eye is, how it looks, how fast one goes and how the doors stand.
 * `on(t, trip)` may change the course (a new trip), or turn it round. */
function go(k, { hz = 60, running = false, on = () => null } = {}) {
  const seen = [];
  const head = rest({ ...(k.from.id ? face(k.from.id) : k.start) });
  let door = need(k.from.id);
  for (let t = 1 / hz; t < 300; t += 1 / hz) {
    const run = typeof running === 'function' ? running(t) : running;
    const to = k.dir > 0 ? k.to : k.from;
    const { p, a, left } = stride(k, head, face(to.id), OPEN, 1 / hz, run);
    door = gate(k, door, 1 / hz, need);
    seen.push({ t, p, a, left, door, s: k.s, v: k.v, feet: k.body.feet, body: k.body.yaw, trip: k });
    if (!left) return seen;
    k = on(t, k) ?? k;
  }
  throw new Error(`${k.from.id} to ${k.to.id}: never there`);
}
/** How far what is seen changes from one moment to the next, at the most: the eye's own speed (m/s) and how fast that
 * changes, over the floor and up and down (m/s²), and how fast the head turns, nods and tips (degrees a second). */
function worst(seen, hz = 60) {
  const w = { speed: 0, jolt: 0, drop: 0, turn: 0, nod: 0, tip: 0 };
  for (let i = 2; i < seen.length; i++) {
    const [a, b, c] = [seen[i - 2], seen[i - 1], seen[i]];
    const d = (x, y) => [0, 1, 2].map((n) => (y.p[n] - x.p[n]) * hz);
    const [u, v] = [d(a, b), d(b, c)];
    w.speed = Math.max(w.speed, Math.hypot(v[0], v[2]));
    w.jolt = Math.max(w.jolt, Math.hypot(v[0] - u[0], v[2] - u[2]) * hz);
    w.drop = Math.max(w.drop, Math.abs(v[1] - u[1]) * hz);
    w.turn = Math.max(w.turn, Math.abs(turned(c.a.yaw, b.a.yaw) - b.a.yaw) * hz);
    w.nod = Math.max(w.nod, Math.abs(c.a.pitch - b.a.pitch) * hz);
    w.tip = Math.max(w.tip, Math.abs(c.a.roll - b.a.roll) * hz);
  }
  return w;
}
const say = (w) => Object.entries(w).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ');
/** The least room there was, on the floor. */
const room = (seen, land = HOME) => Math.min(...seen.filter((m) => m.p[1] < 2.15).map((m) => clear(m.p[0], m.p[2], land)));

test('there is a way from every place to every other, clear of all that stands about, and it has no corners', () => {
  assert.deepEqual(Object.keys(EYES).sort(), Object.keys(PLACES).sort());
  for (const [a, b] of HOME.links) for (const n of [a, b]) assert.ok(HOME.points[n] || PLACES[n], `${n} is somewhere`);
  for (const [n, [x, z]] of Object.entries(HOME.points)) assert.ok(clear(x, z) > ROOM.least, `${n} lies open`);
  for (const [from, to] of PAIRS) {
    const way = between(from, to, EYES, WAYS);
    const tag = `${from} to ${to}`;
    assert.equal(way.steps.at(-1)?.n, to);
    for (const [s, id] of [[0, from], [way.length, to]]) {
      const off = Math.hypot(...way.at(s).map((v, i) => v - EYES[id][i]));
      assert.ok(off < 1e-6, `${tag}: ${off} m from the eye of ${id}`);
    }
    let was = way.at(0);
    for (let s = 0.05; s < way.length; s += 0.05) {
      const p = way.at(s);
      const [x, y, z] = way.floor(s);
      assert.ok(Math.hypot(p[0] - was[0], p[2] - was[2]) < 0.06, `${tag}: no jump at ${s.toFixed(2)}`);
      assert.ok(Math.abs(p[1] - was[1]) < 0.08, `${tag}: no jump up or down at ${s.toFixed(2)}`);
      assert.ok(Math.abs(way.heading(s) - way.heading(s - 0.05)) < 20, `${tag}: a corner at ${x.toFixed(2)}, ${z.toFixed(2)}`);
      assert.ok(p[1] - y > 1.2 && p[1] - y < 1.95, `${tag}: eyes at the height of eyes`);
      was = p;
      // (over the open book one bends across the desk; a stair is what one walks up on)
      const ends = [[s, from], [way.length - s, to]].some(([d, id]) => d < 1.2 && (id === 'book' || clear(EYES[id][0], EYES[id][2]) < 0.45));
      if (y > 0.5 || ends || way.climbs(s - 1) || way.climbs(s) || way.climbs(s + 1)) continue;
      assert.ok(clear(x, z) > ROOM.least, `${tag}: ${clear(x, z).toFixed(2)} m of room at ${x.toFixed(2)}, ${z.toFixed(2)}`);
    }
    assert.equal(way.doors.length, from === 'hall' || to === 'hall' ? 1 : 0, `${tag}: through the great doors, or not`);
    assert.equal(zoneOf(way.at(0)[0], way.at(0)[2]), from === 'hall' ? 'hall' : 'room');
  }
});

test('walking or running from any place to any other nothing jumps, and it takes as long as it takes a person', () => {
  const took = {};
  for (const [i, [from, to]] of PAIRS.entries()) {
    const way = between(from, to, EYES, WAYS);
    // (each pair one of the two ways; each place is left and come to both walking and running)
    const running = (i + Math.floor(i / 11)) % 2 === 1;
    const seen = go(start(way, from, to, i * 3.7), { running });
    const w = worst(seen);
    const tag = `${from} to ${to}${running ? ' at a run' : ''}: ${say(w)}`;
    const end = seen.at(-1);
    assert.ok(Math.hypot(...end.p.map((v, n) => v - EYES[to][n])) < 0.003, `${tag}: just at the place`);
    assert.ok(w.speed < (running ? 5.3 : 1.85) && w.jolt < (running ? 24 : 11) && w.drop < (running ? 40 : 17), tag);
    assert.ok(w.turn < 180 && w.nod < 125 && w.tip < 25, tag);
    assert.ok(Math.max(...seen.map((m) => Math.abs(m.a.roll))) < 3.2, `${tag}: the head keeps level`);
    if (![from, to].includes('book') && !WAYS[from] && !WAYS[to])
      assert.ok(room(seen) > 0.24, `${tag}: ${room(seen).toFixed(2)} m of room`);
    // the flat at a walker's pace; a stair by its treads
    const treads = Math.abs(way.tread(way.length) - way.tread(0));
    const flat = way.length - treads * 0.22;
    const least = running ? flat / 4.9 + treads / 5.4 : flat / 1.5 + treads / 2.7;
    const most = running ? flat / 1.7 + treads / 4.2 + 3 : flat / 1.05 + treads / 1.9 + 4;
    assert.ok(end.t > least && end.t < most, `${tag}: ${end.t.toFixed(1)} s for ${way.length.toFixed(1)} m and ${treads.toFixed(0)} treads`);
    if (!running) took[`${from} ${to}`] = end.t;
  }
  const slow = go(start(between('desk', 'hall', EYES, WAYS), 'desk', 'hall')).at(-1).t;
  const quick = go(start(between('desk', 'hall', EYES, WAYS), 'desk', 'hall'), { running: true }).at(-1).t;
  const some = go(start(between('desk', 'hall', EYES, WAYS), 'desk', 'hall'), { running: (t) => t > 2 && t < 4 }).at(-1).t;
  assert.ok(slow > 10 && slow < 13.5, `from the desk to the hall: ${slow.toFixed(1)} s`);
  assert.ok(quick < slow * 0.65 && some > quick && some < slow, 'held, one runs; let go, one walks again');
});

test('the eyes go first, the body after them, and the feet last; and one is at one’s pace, or stands, within a step or two', () => {
  const way = between('desk', 'hall', EYES, WAYS);
  const seen = go(start(way, 'desk', 'hall'));
  const half = (/** @type {(m: any) => number} */ of) => seen.find((m) => Math.abs(turned(of(m), 0)) > 90)?.t;
  const [eyes, body] = [half((m) => m.a.yaw), half((m) => m.body)];
  assert.ok(eyes + 0.05 < body && body < eyes + 0.5, `the head half round at ${eyes.toFixed(2)} s, the body at ${body.toFixed(2)} s`);
  const off = seen.find((m) => m.s > 0.15);
  assert.ok(off.t > body && off.t < 1.8, `the first step at ${off.t.toFixed(2)} s`);
  // where the way is straight and open: from the icon wall to the clock
  const open = go(start(between('icons', 'dome', EYES, WAYS), 'icons', 'dome'));
  const from = open.find((m) => m.v > 0.2);
  const full = open.find((m) => m.v > PACE.walk * 0.9);
  assert.ok(full.t - from.t < 0.9 && full.s - from.s < 0.9, `at a walk after ${(full.t - from.t).toFixed(2)} s`);
  const last = open.findLast((m) => m.v > PACE.walk * 0.9);
  assert.ok(open.at(-1).s - last.s < 0.95, `to a stand within ${(open.at(-1).s - last.s).toFixed(2)} m`);

  // round a bend one looks to where it leads before one is there
  const turn = { ...HOME, points: { mid: [0, 0] }, links: [['icons', 'mid'], ['mid', 'media']], stairs: [], levels: [], doors: [], looks: [], solids: [block(4, -4, 3, 3)] };
  const eyesAt = { icons: [0, TALL, -9], media: [9, TALL, 0] };
  const round = go(start(between('icons', 'media', eyesAt, {}, turn), 'icons', 'media'));
  const into = round.find((m) => m.s > 2 && turned(m.a.yaw, 90) < 135);
  const there = round.find((m) => m.s > 2 && turned(m.trip.way.heading(m.s), 90) < 135);
  assert.ok(there.t - into.t > 0.2 && there.t - into.t < 1.2, `the eyes ${(there.t - into.t).toFixed(2)} s before the feet`);
});

test('no two steps are alike, they are smaller the slower one goes, and a stair is climbed a tread at a time', () => {
  const rise = (v) => {
    const y = Array.from({ length: 40 }, (_, i) => gait(100 + i / 40, v, 0, 3).up);
    return Math.max(...y) - Math.min(...y);
  };
  assert.ok(rise(1.4) > 0.02 && rise(1.4) < 0.045, `${(rise(1.4) * 100).toFixed(1)} cm up and down`);
  assert.ok(rise(0.5) < rise(1.4) * 0.6 && rise(0) < 1e-9, 'less when slow, none when still');
  const steps = Array.from({ length: 60 }, (_, n) => Math.max(...Array.from({ length: 20 }, (_, i) => gait(n + i / 20, 1.4, 0, 3).up)));
  assert.equal(new Set(steps.map((v) => v.toFixed(9))).size, 60, 'sixty steps, sixty heights');
  // not a plain wave: it falls quicker than it rises
  const one = Array.from({ length: 200 }, (_, i) => gait(100 + i / 200, 1.4, 0, 3).up);
  const [low, high] = [one.indexOf(Math.min(...one)), one.indexOf(Math.max(...one))];
  assert.ok(Math.abs((((high - low) % 200) + 200) % 200 - 100) > 6, `lowest at ${low / 200}, highest at ${high / 200}`);

  const way = between('desk', 'gallery', EYES, WAYS);
  const on = (seen, a, b) => {
    const of = (t) => seen.find((m) => way.tread(m.s) > t);
    return [of(b).feet - of(a).feet, of(b).t - of(a).t];
  };
  const [walked, secs] = on(go(start(way, 'desk', 'gallery')), 10, 70);
  assert.ok(Math.abs(walked - 60) < 1.5, `sixty treads in ${walked.toFixed(1)} steps`);
  assert.ok(secs > 60 / 2.4 && secs < 60 / 1.8, `in ${secs.toFixed(1)} s`);
  const [ran] = on(go(start(way, 'desk', 'gallery'), { running: true }), 10, 70);
  assert.ok(Math.abs(ran - 30) < 1.5, `at a run two at a time: ${ran.toFixed(1)}`);
});

test('a step or two back is taken without turning round, with the weight shifted', () => {
  const seen = go(start(between('book', 'desk', EYES, WAYS), 'book', 'desk'));
  const most = Math.max(...seen.map((m) => Math.abs(turned(m.a.yaw, 0))));
  assert.ok(most < 60, `turned ${most.toFixed(0)} degrees`);
  assert.ok(seen.at(-1).t > 1.6 && seen.at(-1).t < 3.2 && seen.at(-1).feet > 1.5, `${seen.at(-1).t.toFixed(1)} s, ${seen.at(-1).feet.toFixed(1)} steps`);
  const aside = Math.max(...seen.map((m) => Math.abs(m.p[0])));
  assert.ok(aside > 0.004 && aside < 0.2, `the weight goes ${(aside * 100).toFixed(1)} cm to the side`);
});

test('the great doors are shut until one comes to them, never walked through, and fall to behind one', () => {
  for (const running of [false, true]) {
    for (const [from, to] of [['desk', 'hall'], ['hall', 'desk'], ['parlour', 'hall'], ['hall', 'organ']]) {
      const seen = go(start(between(from, to, EYES, WAYS), from, to), { running });
      const tag = `${from} to ${to}${running ? ' at a run' : ''}`;
      for (const { p, door, t } of seen) {
        if (from !== 'hall' && door > 0) assert.ok(p[2] > 13.48 - (running ? 2.4 : 1.4), `${tag}: they open as one arrives, not at ${t.toFixed(1)} s`);
        const a = (door * 84 * Math.PI) / 180;
        for (const x of [-1.5, 1.5])
          for (let r = 0.1; r <= 1.5; r += 0.1) {
            const near = Math.hypot(p[0] - (x - Math.sign(x) * r * Math.cos(a)), p[2] - (13.48 + r * Math.sin(a)));
            assert.ok(near > 0.22, `${tag}: ${near.toFixed(2)} m from a leaf at ${t.toFixed(2)} s`);
          }
      }
      assert.equal(seen.at(-1).door, need(to), `${tag}: how they stand once one is there`);
    }
  }
});

test('one may change one’s mind at any moment, and again, walking, running or on a stair, without a jump', () => {
  let n = 11;
  const dice = () => {
    n = (n * 48271) % 2147483647;
    return n / 2147483647;
  };
  const ids = Object.keys(PLACES);
  const other = (...not) => ids.filter((id) => !not.includes(id))[Math.floor(dice() * (ids.length - new Set(not.filter(Boolean)).size))];
  for (let round = 0; round < 45; round++) {
    const from = other();
    const to = other(from);
    const running = round % 3 === 1;
    const when = [0, 1, 2].map(() => 0.1 + dice() * (running ? 6 : 13)).sort((a, b) => a - b);
    const told = [`${from} to ${to}${running ? ' at a run' : ''}`];
    const seen = go(start(between(from, to, EYES, WAYS), from, to, round), {
      running,
      on: (t, k) => {
        if (!when.length || t < when[0]) return null;
        when.shift();
        if (!k.back && dice() < 0.25) {
          k.dir = -k.dir;
          told.push(`back at ${t.toFixed(2)}`);
          return null;
        }
        const next = other(k.to.id, k.from.id);
        told.push(`${next} at ${t.toFixed(2)}`);
        const q = setOff(at(''), at(next), reroute(k.way, k.s, k.v, next, EYES, WAYS), [null, face(next)], k);
        q.back = k.back ?? k.from;
        return q;
      },
    });
    const w = worst(seen);
    const tag = `${told.join(', ')}: ${say(w)}`;
    const { trip, p } = seen.at(-1);
    const end = (trip.dir > 0 ? trip.to : trip.from).id;
    assert.ok(Math.hypot(...p.map((v, i) => v - EYES[end][i])) < 0.004, `${tag}: at ${end}`);
    assert.ok(w.speed < (running ? 5.4 : 1.9) && w.jolt < (running ? 50 : 20) && w.drop < (running ? 45 : 25), tag);
    assert.ok(w.turn < 182 && w.nod < 125, tag);
    if (!/book|window|gallery/.test(tag)) assert.ok(room(seen) > 0.2, `${tag}: ${room(seen).toFixed(2)} m of room`);
  }
});

test('one who changes their mind on a stair goes straight back up it, not down and round', () => {
  const down = between('gallery', 'desk', EYES, WAYS);
  const aside = reroute(down, 14, 0.45, 'organ', EYES, WAYS);
  assert.ok(aside.length < down.length - 14 + 12, `on to the organ: ${aside.length.toFixed(1)} m`);
  const back = reroute(aside, 2, 0.45, 'gallery', EYES, WAYS);
  assert.ok(back.length > 15 && back.length < 18, `back up: ${back.length.toFixed(1)} m`);
  assert.equal(reroute(down, down.length - 0.004, 0.01, 'organ', EYES, WAYS).steps.at(-1)?.n, 'organ');
});

test('it is the same walk however often a second it is drawn', () => {
  const ends = [30, 60, 120, 4].map((hz) => go(start(between('desk', 'organ', EYES, WAYS), 'desk', 'organ'), { hz }));
  const [a, b, c, d] = ends.map((s) => s.at(-1).t);
  assert.ok(Math.abs(a - b) < 0.25 && Math.abs(c - b) < 0.25 && Math.abs(d - b) < 0.6, `${[a, b, c, d].map((t) => t.toFixed(2))} s`);
  const on = (s, t) => s.find((m) => m.t >= t - 1e-6).p;
  for (const t of [2, 5, 9]) assert.ok(Math.hypot(...on(ends[0], t).map((v, i) => v - on(ends[2], t)[i])) < 0.15, `the same place after ${t} s`);
});

test('one comes to rest at a place in the way of that place, and lets a hand take over', () => {
  const end = (id, held = false) => {
    const head = { ...rest({ ...face(id), pitch: 3 }), t: 0 };
    const pitch = [];
    for (let i = 1; i < 400; i++) {
      const there = comeTo(head, face(id), 1 / 60, id, held);
      pitch.push(head.at.pitch);
      if (there) return { t: i / 60, pitch, head };
    }
    throw new Error(`${id}: never still`);
  };
  for (const id of Object.keys(PLACES)) {
    const { t, head } = end(id);
    assert.ok(t < 4.2, `${id}: still after ${t.toFixed(1)} s`);
    assert.ok(Math.abs(head.at.pitch - face(id).pitch) < 0.1 && !head.at.roll, `${id}: as it is held there`);
  }
  assert.ok(Math.max(...end('window').pitch) > face('window').pitch + 2, 'up past what one settles on, at the great window');
  assert.ok(Math.min(...end('desk').pitch) < face('desk').pitch - 0.3, 'down with the body, at the desk');
  assert.ok(end('window', true).t < end('window').t, 'a hand on the glass ends it');
});

test('the ground may go on outside: a gate, a bridge, a street that climbs, steps, two hundred metres and more', () => {
  /** An invented town. @type {any} */
  const town = {
    points: {
      gate: [0, 30], bridge: [0, 60, 2.4], bank: [1.2, 94], well: [18, 118, 0.6], corner: [44, 126, 3.4], foot: [62, 150, 5.2], head: [70, 170, 11.2], lane: [92, 186, 12],
    },
    links: [['yard', 'gate'], ['gate', 'bridge'], ['bridge', 'bank'], ['bank', 'well'], ['well', 'corner'], ['corner', 'foot'], ['foot', 'head', 40], ['head', 'lane'], ['lane', 'tower']],
    stairs: [],
    stands: {},
    levels: [],
    solids: [block(-2.2, 60, 0.3, 30), block(2.2, 60, 0.3, 30), drum(18, 121, 1.2, true, 0.6), block(34, 116, 7, 4, 15, false, 2), block(64, 138, 5, 3, 50, false, 5)],
    doors: [{ id: 'gate', at: [0, 32], to: [0, 1], half: 1.6, swing: 80 }],
    looks: [],
    zones: [{ id: 'yard', box: [-20, 20, 0, 32] }, { id: 'bridge', box: [-3, 3, 32, 90] }, { id: 'town', box: [-90, 190, 32, 290] }],
  };
  const land = join([HOME, town]);
  const eyes = { yard: [0, TALL, 27], tower: [140, 13 + TALL, 200] };
  const heights = { ...eyes, tower: [140, TALL + 12, 200] };
  const way = route(walk('yard', 'tower', { ...eyes, tower: heights.tower }, {}, null, land), { land });
  assert.ok(way.length > 230 && way.length < 270, `${way.length.toFixed(0)} m`);
  assert.deepEqual(way.zones.map((z) => z.id), ['yard', 'bridge', 'town'], 'from zone to zone');
  assert.ok(way.doors.length === 1 && way.doors[0].door.id === 'gate');
  assert.ok(Math.abs(way.tread(way.length) - 40) < 0.5, 'forty steps');
  const up = Math.max(...Array.from({ length: 600 }, (_, i) => way.floor(i / 10)[1]));
  assert.ok(up > 2 && up < 2.5, `over the crown of the bridge: ${up.toFixed(2)} m`);
  const seen = go(start(way, 'yard', 'tower'), { hz: 30 });
  const w = worst(seen, 30);
  assert.ok(w.speed < 1.85 && w.jolt < 10 && w.drop < 14 && w.turn < 180, say(w));
  for (const m of seen) {
    const [x, y, z] = way.floor(m.s);
    assert.ok(clear(x, z, land, y) > ROOM.least - 0.02, `${clear(x, z, land, y).toFixed(2)} m of room at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  }
  assert.ok(seen.at(-1).t > 165 && seen.at(-1).t < 230, `${seen.at(-1).t.toFixed(0)} s`);
  const pace = (a, b) => (b - a) / (seen.find((m) => m.s > b).t - seen.find((m) => m.s > a).t);
  assert.ok(pace(10, 28) < pace(70, 85) * 0.97, 'slower up the bridge than on the flat');
  // and one may turn off, or back, out there too
  const k = start(way, 'yard', 'tower');
  let n = 0;
  const back = go(k, { hz: 30, on: (t, q) => {
    if (t < 60 || n++) return null;
    return setOff(at(''), at('yard'), reroute(q.way, q.s, q.v, 'yard', eyes, {}), [null, face('yard')], q);
  } });
  assert.ok(worst(back, 30).jolt < 18 && back.at(-1).t < 135, say(worst(back, 30)));
});
