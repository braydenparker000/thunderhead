// How the look Worlds Without Number is drawn and kept, without a browser (frontend/worlds/pace.js, assets.js, places.js):
// never more pictures than 60 a second, evenly on any screen; a walk at one pace, settled before it from how the ones before
// it went, and only as sharp as the phone keeps smooth; a wall stands between a finger and what is behind it; every world's files are its own.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createAssets, forgetWorld, worldsKept } from '../frontend/worlds/assets.js';
import { under, unpack } from '../frontend/worlds/gl.js';
import { mat4, multiply } from '../frontend/worlds/math.js';
import { BEAT, createPace, goes, REST, told } from '../frontend/worlds/pace.js';
import { choose, chosen, cut as cutUp, none, open, sides } from '../frontend/worlds/pieces.js';
import { thingAt } from '../frontend/worlds/places.js';

/** The pictures a screen of `hz` shows in 4 seconds, when each is `ms` after the last at the soonest (space.js `frame`). */
const shown = (/** @type {number} */ hz, /** @type {number} */ ms) => {
  const out = [];
  let drawn = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < hz * 4; i++) {
    const t = (i * 1000) / hz;
    if (ms - 2 - (t - drawn) <= 0) out.push((drawn = t));
  }
  return out;
};
test('never more than 60 pictures a second, and all as long, on any screen, moving or at rest', () => {
  for (const hz of [60, 90, 120, 144])
    for (const ms of [...BEAT, REST.lively]) {
      const t = shown(hz, ms);
      const gaps = t.slice(1).map((v, i) => v - t[i]);
      assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1e-6, `${hz} Hz, every ${ms.toFixed(1)} ms: ${[...new Set(gaps.map((g) => g.toFixed(1)))]}`);
      assert.ok(gaps[0] >= 1000 / 61, `${hz} Hz: ${gaps[0]} ms`);
    }
  assert.equal(shown(60, REST.lively).length, 48, '12 a second at rest on a screen of 60');
  assert.equal(shown(120, REST.lively).length, 48, 'and on one of 120');
});

const DOTS = { first: 1.5, least: 1, most: 1.75 };
/** One walk of so many seconds on a phone that takes `cost` ms to draw a picture of so many dots, on a screen of `hz`: when each
 * picture came, and how far the walk went on for it. */
const walk = (/** @type {any} */ pace, /** @type {number} */ secs, /** @type {(dots: number, t: number) => number} */ cost, hz = 120) => {
  const seen = [];
  const tick = 1000 / hz;
  const beat = pace.beat;
  for (let t = 0; t < secs * 1000; ) {
    const ms = Math.ceil(Math.max(BEAT[beat] - 2, cost(pace.dots, t)) / tick) * tick;
    const on = pace.took(ms, tick);
    assert.equal(pace.beat, beat, 'the beat is never changed on the way');
    t += ms;
    seen.push({ t, ms, on, dots: pace.dots });
  }
  pace.rest();
  return seen;
};
test('a room left alone comes to rest, whenever a star falls: none is left hanging, and drawn for ever', () => {
  for (let at = REST.stillAfter / 1000 - 5; at < REST.stillAfter / 1000 + 5; at += 0.05) {
    // a star that falls for a second, `at` seconds of the room's own clock after the last touch
    const falls = (/** @type {number} */ clock) => clock > at && clock < at + 1;
    let clock = 0;
    for (let ms = 0; ms < 70_000; ms += 1000 / 60) clock += goes(ms, falls(clock)) / 60;
    assert.ok(!falls(clock), `a star at ${at.toFixed(2)} s still hangs there`);
    const was = clock;
    clock += goes(70_000, falls(clock)) / 60;
    assert.equal(clock, was, 'and the clock stands');
  }
});

test('a phone that keeps up is given more, slowly and only between walks; one that does not gets less', () => {
  const quick = createPace(DOTS);
  for (let i = 0; i < 2; i++) assert.ok(walk(quick, 10, () => 5).every((s) => s.dots === 1.5), 'nothing changes on a good walk');
  assert.ok(quick.dots > 1.5 && quick.dots < 1.65, `a little more for the next: ${quick.dots}`);
  for (let i = 0; i < 20; i++) walk(quick, 10, () => 5);
  assert.deepEqual([quick.dots, quick.beat], [1.75, 0]);
  // one that keeps up at 1.3 dots and no more settles there: hardly a late picture, and hardly ever a try at more
  const p = createPace(DOTS);
  const cost = (/** @type {number} */ d) => 16 * (d / 1.3) ** 2;
  for (let i = 0; i < 8; i++) walk(p, 10, cost);
  let late = 0;
  for (let i = 0; i < 30; i++) late += walk(p, 10, cost).filter((s) => s.ms > 17).length;
  assert.ok(p.dots > 1.05 && p.dots <= 1.45, `${p.dots}`);
  assert.ok(late < 0.02 * 30 * 600, `${late} late`);
});
test('one that never keeps up walks at an even 30, and goes on so the next time the app is opened', () => {
  let kept = null;
  const poor = createPace({ ...DOTS, keep: (/** @type {any} */ v) => (kept = v) });
  for (let i = 0; i < 6; i++) walk(poor, 10, () => 22);
  assert.equal(poor.beat, 1);
  assert.ok(walk(poor, 10, () => 22).every((s) => Math.abs(s.ms - BEAT[1]) < 1e-6), 'every picture as long as the last');
  const next = createPace({ ...DOTS, kept: JSON.parse(JSON.stringify(kept)) });
  assert.deepEqual([next.beat, next.dots], [poor.beat, poor.dots]);
  assert.equal(next.walks.length, 5, 'with the last walks, for the owner to read');
  assert.equal(createPace({ ...DOTS, kept: { dots: 'x', beat: null, walks: 3 } }).dots, 1.5, 'and nonsense is let be');
});
test('a phone that grows hot gets less on the way, once, and not less and less', () => {
  const p = createPace(DOTS);
  const seen = walk(p, 60, (d, t) => (t > 20_000 ? 14 * (d / 1.25) ** 2 : 8));
  assert.ok(seen.filter((s) => s.t < 20_000).every((s) => s.dots === 1.5));
  assert.ok(seen.at(-1).dots > 1.1 && seen.at(-1).dots < 1.35, `${seen.at(-1).dots}`);
  assert.ok(seen.filter((s) => s.t > 23_000).every((s) => s.ms < 17), 'and is even again');
});
test('a late picture is a pause and never a jump; and a screen of 90 is not taken for a slow phone', () => {
  const p = createPace(DOTS);
  const seen = walk(p, 10, (_, t) => (Math.abs(t - 5000) < 9 ? 90 : 5));
  const at = seen.findIndex((s) => s.ms > 80);
  assert.ok(at > 0 && seen[at].on < 18.1, `after ${seen[at].ms.toFixed(0)} ms it goes on by ${seen[at].on.toFixed(1)}`);
  assert.ok(seen.every((s, i) => !i || Math.abs(s.on - seen[i - 1].on) < 1.5), 'and as evenly after');
  // (what comes later altogether is walked at its own rate, or a slow phone would walk slowly)
  assert.ok(Math.abs(walk(createPace(DOTS), 10, () => 24).at(-1).on - 25) < 0.5);
  assert.ok(walk(createPace(DOTS), 10, () => 95).at(-1).on > 90);
  const q = createPace(DOTS);
  for (let i = 0; i < 5; i++) walk(q, 10, () => 5, 90);
  assert.equal(q.beat, 0);
  assert.ok(q.dots > 1.5);
  assert.match(told(q.walks)[0], /^10 s: 45 of 60 a second, 0 % late, longest wait 22 ms, sharpness 1\.\d\d$/);
});

test('what the phone kept of its walks may be of another version, or nonsense', () => {
  const good = { secs: 9, rate: 59, late: 0, slow: 20, dots: 1.5, beat: 0 };
  for (const walks of [[null, good, {}, { ...good, late: 'x' }, 7], 'none', null]) {
    const p = createPace({ ...DOTS, kept: /** @type {any} */ ({ walks }) });
    assert.equal(told(p.walks).length, Array.isArray(walks) ? 1 : 0);
  }
});

test('a finger reaches only what can be seen: not through a wall', () => {
  const desk = [0, 1.74, 7.95];
  const to = [-10.1, 3.4, -10.1].map((v, i) => v - desk[i]);
  assert.equal(thingAt(desk, to)?.id, 'organ');
  assert.equal(thingAt(desk, to, 40)?.id, 'organ');
  assert.equal(thingAt(desk, to, 13), null, 'a pier stands before it');
});

/** Cache Storage, in memory; `room` bytes of it. */
function fakeCaches(room = Number.POSITIVE_INFINITY) {
  /** @type {Map<string, Map<string, Blob>>} */
  const all = new Map();
  const size = () => [...all.values()].flatMap((m) => [...m.values()]).reduce((n, b) => n + b.size, 0);
  const url = (/** @type {any} */ r) => (typeof r === 'string' ? r : r.url);
  const of = (/** @type {Map<string, Blob>} */ m) => ({
    match: async (/** @type {any} */ r) => (m.has(url(r)) ? new Response(m.get(url(r))) : undefined),
    put: async (/** @type {any} */ r, /** @type {Response} */ res) => {
      const b = await res.blob();
      if (size() + b.size > room) throw new DOMException('full', 'QuotaExceededError');
      m.set(url(r), b);
    },
    keys: async () => [...m.keys()].map((u) => ({ url: u })),
    delete: async (/** @type {any} */ r) => m.delete(url(r)),
  });
  return {
    all,
    open: async (/** @type {string} */ n) => {
      if (!all.has(n)) all.set(n, new Map());
      return of(/** @type {any} */ (all.get(n)));
    },
    keys: async () => [...all.keys()],
    delete: async (/** @type {string} */ n) => all.delete(n),
  };
}
const names = (/** @type {Map<string, any> | undefined} */ m) => [...(m?.keys() ?? [])].map((u) => new URL(u).pathname.split('/').slice(2).join('/')).sort();
beforeEach(() => {
  /** @type {any} */ (globalThis).location = { href: 'https://example.test/' };
  /** @type {any} */ (globalThis).document = { hidden: false };
});
const bytes = (/** @type {number} */ n) => async () => new Blob([new Uint8Array(n)]);

test('a file is in hand as soon as it has come: nobody waits for the phone to put it away', async () => {
  const c = fakeCaches();
  /** @type {any} */ (globalThis).caches = c;
  let let_ = () => {};
  const gate = new Promise((r) => (let_ = () => r(undefined)));
  const open = c.open;
  c.open = async (n) => {
    const s = await open(n);
    return { ...s, put: async (/** @type {any} */ r, /** @type {any} */ b) => gate.then(() => s.put(r, b)) };
  };
  let asked = 0;
  const a = createAssets({ version: 'v1', get: async () => (asked++, new Blob(['x'])) });
  assert.equal((await a.blob('room/look.bin')).size, 1);
  assert.equal(c.all.get('th-worlds')?.size, 0, 'still on its way to the store');
  assert.equal((await a.blob('room/look.bin')).size, 1);
  assert.equal(asked, 1, 'and not fetched again meanwhile');
  const whole = a.prefetch(['room/look.bin']);
  let_();
  assert.equal(await whole, true, 'whole once it is kept');
  assert.equal(c.all.get('th-worlds')?.size, 1);
});
test('every world keeps its own files: a new release takes the place of that world’s old one only', async () => {
  const c = fakeCaches();
  /** @type {any} */ (globalThis).caches = c;
  const make = (/** @type {string} */ version, /** @type {string} */ world) => createAssets({ version, world, get: bytes(10) });
  await make('one', '').prefetch(['a', 'b']);
  await make('abbey-1', 'abbey').prefetch(['a']);
  const next = make('two', '');
  assert.equal(await next.prefetch(['a']), true);
  await next.prune();
  assert.deepEqual(names(c.all.get('th-worlds')), ['two/a']);
  assert.deepEqual(names(c.all.get('th-worlds-abbey')), ['abbey-1/a'], 'the other world is whole');
  assert.deepEqual(await worldsKept(), [{ world: '', bytes: 10 }, { world: 'abbey', bytes: 10 }]);
  assert.equal(await forgetWorld('abbey'), true);
  assert.deepEqual((await worldsKept()).map((w) => w.world), ['']);
});
test('a full phone gives up the older release first; then it says so, and what came is used all the same', async () => {
  const c = fakeCaches(25);
  /** @type {any} */ (globalThis).caches = c;
  await createAssets({ version: 'one', get: bytes(10) }).prefetch(['a', 'b']);
  /** @type {string[]} */
  const said = [];
  const a = createAssets({ version: 'two', get: bytes(10), on: (t) => said.push(t) });
  assert.equal(await a.prefetch(['a', 'b']), true);
  assert.deepEqual(names(c.all.get('th-worlds')), ['two/a', 'two/b']);
  assert.deepEqual(said, []);
  assert.equal(await a.prefetch(['a', 'b', 'c']), false);
  assert.deepEqual(said, ['full']);
  assert.equal((await a.blob('c')).size, 10);
});

test('a pack says what shape its pictures for the graphics card have, and a piece of one is cut from it block by block', async () => {
  // a picture of 5 x 4 blocks of 6 (28 x 24 dots), each block numbered; a piece of 2 x 3 blocks at its right edge
  const blocks = new Uint8Array(20 * 16).map((_, i) => i >> 4);
  const piece = [28 - 18, 18, 6, 1, 18, 6];
  const files = [blocks, new TextEncoder().encode('{}'), new Uint8Array(96)];
  const table = new TextEncoder().encode(JSON.stringify([['N.astc', 320, [28, 24, 6, 1]], ['x.json', 2], ['Nl.astc', 96, piece]]));
  const head = new Uint8Array(new Uint32Array([table.length]).buffer);
  const got = await unpack(new Blob([head, table, ...files]));
  assert.deepEqual(got.get('N.astc')?.shape, [28, 24, 6, 1]);
  assert.equal(got.get('x.json')?.shape, undefined);
  assert.equal(await got.get('x.json')?.text(), '{}');
  const all = new Uint8Array(/** @type {ArrayBuffer} */ (await got.get('N.astc')?.arrayBuffer()));
  const cut = under(all, [28, 24, 6, 1], piece);
  assert.deepEqual([...cut].filter((_, i) => i % 16 === 0), [8, 9, 13, 14, 18, 19]);
});

test('the room in pieces: only what is in view, what is far away with fewer triangles, in as few runs as can be', () => {
  // four pieces of two triangles along the way one looks (-z), at 1, 3, 30 and 60 m, and one behind; the far ones have a copy of one triangle
  const at = [-1, -3, -30, -60, 5];
  const pieces = at.map((z, i) => [-0.1, -0.1, z, 0.2, 0.2, 0.1, 6, ...(i === 2 || i === 3 ? [3] : [])]);
  const list = [...Array.from({ length: 30 }, (_, i) => (i * 7919) % 60000), 5, 4, 3, 9, 8, 70];
  const steps = new Uint8Array(list.length * 3);
  for (const [i, v] of list.entries()) {
    const d = v - (list[i - 1] ?? 0);
    const z = d < 0 ? -2 * d - 1 : 2 * d;
    for (let k = 0; k < 3; k++) steps[i + k * list.length] = (z >> (8 * k)) & 255;
  }
  const table = new TextEncoder().encode(JSON.stringify({ errors: [0, 0.01], sections: [{ at: 0, pieces }] }));
  const file = new Uint8Array(4 + table.length + steps.length);
  new DataView(file.buffer).setUint32(0, table.length, true);
  file.set(table, 4);
  file.set(steps, 4 + table.length);
  const room = open(file.buffer, [{ wide: 0 }]);
  assert.equal(room.size, 72);
  assert.deepEqual([...room.fill(0).list], list);
  const [cut] = room.cuts;
  const P = mat4();
  P[0] = P[5] = 1;
  P[10] = P[11] = -1;
  P[14] = -0.1;
  P[15] = 0;
  const from = (/** @type {number} */ z) => {
    const V = mat4();
    V[14] = -z;
    return sides(multiply(mat4(), P, V));
  };
  none();
  // from the middle: two near ones in one run, then the far ones' copies in another; what is behind is left out
  assert.equal(choose(cut, from(0), [0, 0, 0], [0, 10], 2), 2);
  // before the last but one: only the last, at its finest
  assert.equal(choose(cut, from(-40), [0, 0, -40], [0, 1000], 2), 1);
  assert.equal(choose(cut, from(-100), [0, 0, -100], [0, 10], 2), 0, 'nothing is ahead');
});
test('the phone cuts a section itself: every triangle once, each piece in its own box, those near one another together', () => {
  // a strip of 3,000 triangles along x, 30 m long, told in no order
  const n = 3000;
  const order = Array.from({ length: n }, (_, i) => (i * 1297) % n);
  const pos = new Uint16Array((n + 2) * 4);
  for (let i = 0; i < n + 2; i++) pos.set([(i / (n + 1)) * 65535, i % 2 ? 65535 : 0, 0, 0], i * 4);
  const idx = new Uint16Array(order.flatMap((t) => [t, t + 1, t + 2]));
  const all = new Uint8Array(pos.byteLength + idx.byteLength);
  all.set(new Uint8Array(pos.buffer));
  all.set(new Uint8Array(idx.buffer), pos.byteLength);
  const { own, list } = cutUp(all.buffer, { wide: 0, lo: [-15, 0, -5], sz: [30, 1, 0], nv: n + 2, ni: n * 3, pos: 0, idx: pos.byteLength }, 600);
  const key = (/** @type {ArrayLike<number>} */ l) => Array.from({ length: n }, (_, t) => `${l[t * 3]} ${l[t * 3 + 1]} ${l[t * 3 + 2]}`).sort();
  assert.deepEqual(key(list), key(idx));
  assert.ok(own.n >= 6 && own.count.reduce((a, b) => a + b) === n * 3 && own.at[0] === 600);
  for (let i = 0; i < own.n; i++) {
    const [x0, , , x1] = own.box.subarray(i * 6, i * 6 + 6);
    assert.ok(x1 - x0 < 9, `a piece ${(x1 - x0).toFixed(1)} m long`);
    for (let j = 0; j < own.count[i]; j++) {
      const x = -15 + (pos[list[(own.at[i] - 600) / 2 + j] * 4] / 65535) * 30;
      assert.ok(x >= x0 - 1e-3 && x <= x1 + 1e-3);
    }
  }
  // looked at from 6 m, a narrow view takes in a part of it
  const P = mat4();
  P[0] = P[5] = 2;
  P[10] = P[11] = -1;
  P[14] = -0.1;
  P[15] = 0;
  none();
  const runs = choose(own, sides(P), [0, 0, 0], [0], 2);
  assert.ok(runs > 0 && chosen() > 200 && chosen() < n / 2, `${chosen()} triangles`);
});
