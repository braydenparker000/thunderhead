// The chapel's files as the phone keeps them (frontend/chapel/assets.js), without a browser: Cache Storage and the
// Worker are stood in for. A release of the renders is a new name, so a new one used to fetch every file again
// (about 69 MB) for the one or two that changed. Now a file an older release kept on the phone holds unchanged (the
// same size and the bucket's same etag in both releases' lists) is moved under the new release's name with no
// network, the rest come down as before, and the older release's other files go once each older release was
// weighed; when the lists cannot be had, every file comes down as before and nothing older goes. A file that fails for
// want of a connection or of a Worker able to answer is asked for twice more, and only then given up. Every release,
// path and byte here is invented.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createAssets } from '../frontend/chapel/assets.js';

const SITE = 'https://site.test/';
const CACHE = 'th-chapel';

/** What the bucket holds: release → path → bytes. */
const R1 = { 'scene.json': '{"v":1}', 'room/px.jpg': 'east wall', 'room/pz.jpg': 'north wall', 'still/R.jpg': 'page' };
/** The next release: the north wall healed, a new sprite; the rest the same bytes. */
const R2 = { ...R1, 'room/pz.jpg': 'north wall, healed', 'sprites/moon_03.webp': 'a moon' };

/** A failure as the page's `get` and `list` throw them (th/api.js): the Worker's answer, or the network's. */
const answer = (status, code) => Object.assign(new Error(code), { status, code });
const offline = () => new TypeError('Failed to fetch');
const typeOf = (/** @type {string} */ p) => (p.endsWith('.json') ? 'application/json' : 'image/jpeg');
const etag = (/** @type {string} */ s) => createHash('md5').update(s).digest('hex');

/** Cache Storage as a phone keeps it, in memory: named caches of bodies by their request's URL. `full` refuses every
 * put as a full phone does; `unreadable` names kept copies whose bytes cannot be read; `meanwhile(url)`, if set, runs
 * as a match of that URL begins (another visit's work landing just then); `puts` lists every put asked for, and
 * `putting(url)`, if set, runs as one begins (a slow write). */
function phoneStore() {
  /** @type {Map<string, Map<string, Blob>>} */
  const named = new Map();
  const st = {
    full: false,
    /** @type {Set<string>} */ unreadable: new Set(),
    /** @type {((url: string) => Promise<void>) | null} */ meanwhile: null,
    /** @type {string[]} */ puts: [],
    /** @type {((url: string) => Promise<void>) | null} */ putting: null,
  };
  const url = (/** @type {Request | string} */ r) => (typeof r === 'string' ? r : r.url);
  const caches = {
    async open(/** @type {string} */ name) {
      if (!named.has(name)) named.set(name, new Map());
      const m = /** @type {Map<string, Blob>} */ (named.get(name));
      return {
        async match(/** @type {Request} */ r) {
          await st.meanwhile?.(url(r));
          const b = m.get(url(r));
          if (!b) return undefined;
          if (st.unreadable.has(url(r))) return { blob: () => Promise.reject(new TypeError('Failed to read')) };
          return new Response(b, { headers: { 'Content-Type': b.type } });
        },
        async put(/** @type {Request} */ r, /** @type {Response} */ res) {
          st.puts.push(url(r));
          await st.putting?.(url(r));
          if (st.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
          m.set(url(r), await res.blob());
          st.unreadable.delete(url(r));
        },
        delete: async (/** @type {Request} */ r) => m.delete(url(r)),
        keys: async () => [...m.keys()].map((u) => new Request(u)),
      };
    },
  };
  /** What the phone keeps: release → path → bytes. */
  const held = () => {
    /** @type {Record<string, Record<string, string>>} */
    const out = {};
    return Promise.all(
      [...(named.get(CACHE) ?? new Map())].map(async ([u, b]) => {
        const [, , release, ...rest] = new URL(u).pathname.split('/');
        (out[release] ??= {})[rest.join('/')] = await b.text();
      }),
    ).then(() => out);
  };
  /** Keeps these files under a release, as an earlier visit did. @param {string} release @param {Record<string, string>} files */
  const keep = async (release, files) => {
    const store = await caches.open(CACHE);
    for (const [p, s] of Object.entries(files))
      await store.put(new Request(new URL(`/chapel-kept/${release}/${p}`, SITE).href), new Response(new Blob([s], { type: typeOf(p) })));
  };
  return { caches, st, held, keep };
}

/** The Worker as the phone asks it: the bucket's releases, each file's etag the hash of its bytes, every ask counted.
 * `failing['get <path>']` or `failing['list <release>']` gives the failure an ask meets, if any. */
function workerOf(/** @type {Record<string, Record<string, string>>} */ bucket) {
  const calls = { get: /** @type {string[]} */ ([]), list: /** @type {string[]} */ ([]) };
  /** @type {Record<string, () => Error | undefined>} */
  const failing = {};
  return {
    calls,
    failing,
    /** The page's `get` for this release. @param {string} release */
    get: (release) => async (/** @type {string} */ path) => {
      calls.get.push(path);
      const e = failing[`get ${path}`]?.();
      if (e) throw e;
      const s = bucket[release]?.[path];
      if (s === undefined) throw answer(404, 'not_found');
      return new Blob([s], { type: typeOf(path) });
    },
    list: async (/** @type {string} */ release) => {
      calls.list.push(release);
      const e = failing[`list ${release}`]?.();
      if (e) throw e;
      const files = bucket[release];
      if (!files) throw answer(404, 'not_found');
      return { release, files: Object.entries(files).map(([path, s]) => ({ path, size: Buffer.byteLength(s), etag: etag(s) })) };
    },
  };
}

/** A visit of home on release `version`: its asset layer over the phone and the Worker. */
const visit = (/** @type {string} */ version, /** @type {ReturnType<typeof workerOf>} */ w, list = true) =>
  createAssets({ version, get: w.get(version), ...(list ? { list: w.list } : {}) });
const text = async (/** @type {Promise<Blob>} */ b) => (await b).text();

/** @type {ReturnType<typeof phoneStore>} */ let phone;
beforeEach(() => {
  phone = phoneStore();
  Object.assign(globalThis, {
    caches: phone.caches,
    location: new URL(SITE),
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    requestIdleCallback: (/** @type {() => void} */ cb) => setImmediate(cb),
  });
});
afterEach(() => mock.timers.reset());

/** Awaits `p` while the code waits on the clock: the fake clock moves on whenever all else has settled. */
async function onTheClock(/** @type {Promise<any>} */ p) {
  let done = false;
  p.then(
    () => (done = true),
    () => (done = true),
  );
  while (!done) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(250);
  }
  return p;
}

test('nothing older on the phone: no list is asked for; a file comes once and is read from the phone after', async () => {
  const w = workerOf({ r2: R2 });
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.equal(await (await a.blob('scene.json')).type, 'application/json');
  assert.deepEqual(await a.json('scene.json'), { v: 1 });
  assert.equal(await a.carry(), true);
  assert.deepEqual(w.calls, { get: ['room/px.jpg', 'scene.json'], list: [] });
  // a later visit reads both from the phone
  const b = visit('r2', w);
  assert.equal(await text(b.blob('room/px.jpg')), 'east wall');
  assert.equal(w.calls.get.length, 2);
});

test('a new release: what it did not change is moved across with no network, the changed file comes down', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  // the room's first files at once, as home asks for them: one plan for all, both lists asked for once
  const [scene, east, north] = await Promise.all([a.json('scene.json'), text(a.blob('room/px.jpg')), text(a.blob('room/pz.jpg'))]);
  assert.deepEqual([scene, east, north], [{ v: 1 }, 'east wall', 'north wall, healed']);
  assert.deepEqual(w.calls.get, ['room/pz.jpg']);
  assert.deepEqual([...w.calls.list].sort(), ['r1', 'r2']);
  let kept = await phone.held();
  assert.deepEqual(Object.keys(kept.r1).sort(), ['room/pz.jpg', 'still/R.jpg'], 'what was moved is gone from r1');
  assert.deepEqual(kept.r2, { 'scene.json': '{"v":1}', 'room/px.jpg': 'east wall', 'room/pz.jpg': 'north wall, healed' });
  // the background pass moves the rest, and the older release's other files go
  assert.equal(await a.carry(), true);
  kept = await phone.held();
  assert.deepEqual(kept, { r2: { 'scene.json': '{"v":1}', 'room/px.jpg': 'east wall', 'room/pz.jpg': 'north wall, healed', 'still/R.jpg': 'page' } });
  // a moved file keeps its type; the new sprite comes when asked for; no list is asked for again this visit
  assert.equal((await a.blob('still/R.jpg')).type, 'image/jpeg');
  assert.equal(await text(a.blob('sprites/moon_03.webp')), 'a moon');
  assert.deepEqual(w.calls, { get: ['room/pz.jpg', 'sprites/moon_03.webp'], list: ['r2', 'r1'] });
});

test('an older copy cut short is not carried: it comes down, and the short copy goes', async () => {
  await phone.keep('r1', { ...R1, 'room/px.jpg': 'east' });
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
  assert.equal(await a.carry(), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, ['room/px.jpg'], 'the rest were carried');
});

test('without the new release’s list (no network, a Worker without lists) it is as it was: all fetched, none dropped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  w.failing['list r2'] = offline;
  const a = visit('r2', w);
  assert.equal(await onTheClock(text(a.blob('room/px.jpg'))), 'east wall');
  assert.equal(await text(a.blob('scene.json')), '{"v":1}');
  assert.deepEqual(w.calls.get, ['room/px.jpg', 'scene.json']);
  assert.equal(w.calls.list.filter((r) => r === 'r2').length, 3, 'the list was asked for three times, then given up');
  // the background pass asks once more (three times), and with no list still carries and drops nothing
  assert.equal(await onTheClock(a.carry()), false);
  assert.equal(w.calls.list.filter((r) => r === 'r2').length, 6);
  assert.equal(Object.keys((await phone.held()).r1).length, 4, 'r1 is kept for a later visit');
  // a Worker without the route: its 404 is not asked again, and it is the same
  const v = workerOf({ r1: R1 });
  const b = visit('r2', { ...v, get: () => w.get('r2') });
  assert.equal(await text(b.blob('room/px.jpg')), 'east wall');
  assert.equal(await b.carry(), false);
  assert.deepEqual([...v.calls.list].sort(), ['r1', 'r2']);
  // and a page without lists at all
  const c = visit('r2', w, false);
  assert.equal(await text(c.blob('still/R.jpg')), 'page');
  assert.equal(await c.carry(), false);
  assert.equal(Object.keys((await phone.held()).r1).length, 4);
});

test('an older release gone from the bucket: nothing is carried from it, and its files go', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r2: R2 });
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
  assert.equal(await a.carry(), true);
  assert.deepEqual(await phone.held(), { r2: { 'room/px.jpg': 'east wall' } });
});

test('an older release’s list not had now: nothing of it is carried or dropped, so a later visit can', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  w.failing['list r1'] = () => answer(503, 'unavailable');
  const a = visit('r2', w);
  assert.equal(await onTheClock(text(a.blob('room/px.jpg'))), 'east wall');
  assert.equal(await onTheClock(a.carry()), false);
  assert.equal(Object.keys((await phone.held()).r1).length, 4);
  // the next visit, with the Worker answering again
  delete w.failing['list r1'];
  const b = visit('r2', w);
  assert.equal(await b.carry(), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
});

test('a pass cut short drops nothing; the next visit finishes it', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  let moves = 0;
  // home left after the first file moved
  assert.equal(await a.carry(() => moves++ < 1), false);
  const kept = await phone.held();
  assert.equal(Object.keys(kept.r2).length, 1);
  assert.equal(Object.keys(kept.r1).length, 3);
  const b = visit('r2', w);
  assert.equal(await b.carry(), true);
  assert.deepEqual(Object.keys((await phone.held()).r2).sort(), ['room/px.jpg', 'scene.json', 'still/R.jpg']);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, [], 'nothing came down');
});

test('a tap and the background pass at once move a file once and both read it', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  const [one, two, whole] = await Promise.all([text(a.blob('still/R.jpg')), text(a.blob('still/R.jpg')), a.carry()]);
  assert.deepEqual([one, two, whole], ['page', 'page', true]);
  assert.equal(await text(a.blob('still/R.jpg')), 'page');
  assert.deepEqual(w.calls.get, []);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
});

test('a file moved by the other path just before this one reached it is read from its new place, not fetched', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  const at = (/** @type {string} */ r, /** @type {string} */ p) => new URL(`/chapel-kept/${r}/${p}`, SITE).href;
  // as this tap's move looks for the older copy, the background pass (here a second visit's) has just moved it
  phone.st.meanwhile = async (u) => {
    if (u !== at('r1', 'still/R.jpg')) return;
    phone.st.meanwhile = null;
    const store = await phone.caches.open(CACHE);
    const old = /** @type {Response} */ (await store.match(new Request(u)));
    await store.put(new Request(at('r2', 'still/R.jpg')), old);
    await store.delete(new Request(u));
  };
  assert.equal(await text(a.blob('still/R.jpg')), 'page');
  assert.deepEqual(w.calls.get, []);
});

test('a full phone: the older copy stays and its bytes still serve', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  phone.st.full = true;
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.deepEqual(w.calls.get, []);
  assert.equal((await phone.held()).r1['room/px.jpg'], 'east wall');
  assert.equal((await phone.held()).r2, undefined);
});

test('a full phone: the background pass moves nothing, drops only what changed, and is not whole', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  phone.st.full = true;
  const a = visit('r2', w);
  assert.equal(await a.carry(), false);
  const unchanged = ['room/px.jpg', 'scene.json', 'still/R.jpg'];
  assert.deepEqual(Object.keys((await phone.held()).r1).sort(), unchanged, 'what is unchanged stays; the rest goes');
  assert.equal(await text(a.blob('still/R.jpg')), 'page');
  // the background fetch cannot keep what it fetches either: not whole, so home drops nothing after it
  assert.equal(await a.prefetch(['sprites/moon_03.webp']), false);
  // and a prune all the same keeps the only copies of the files this release holds unchanged
  assert.equal(await a.prune(), false);
  assert.deepEqual(Object.keys((await phone.held()).r1).sort(), unchanged);
  assert.deepEqual(w.calls.get, ['sprites/moon_03.webp']);
  // room again: the next visit moves them, and only then do they go from r1
  phone.st.full = false;
  assert.equal(await visit('r2', w).carry(), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, ['sprites/moon_03.webp']);
});

test('a move a full phone could not keep is tried afresh once there is room', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  phone.st.full = true;
  const a = visit('r2', w);
  assert.equal(await text(a.blob('still/R.jpg')), 'page');
  phone.st.full = false;
  assert.equal(await a.prefetch(['still/R.jpg']), true);
  assert.equal((await phone.held()).r2?.['still/R.jpg'], 'page');
  assert.equal((await phone.held()).r1['still/R.jpg'], undefined, 'moved, so the older copy went');
  assert.deepEqual(w.calls.get, []);
});

test('a file changed to bytes of the same length is fetched, not carried: the etag tells them apart', async () => {
  const S1 = { ...R1, 'room/py.jpg': 'south wall' };
  const S2 = { ...R2, 'room/py.jpg': 'south hall' };
  await phone.keep('r1', S1);
  const w = workerOf({ r1: S1, r2: S2 });
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/py.jpg')), 'south hall');
  assert.deepEqual(w.calls.get, ['room/py.jpg']);
  assert.equal(await a.carry(), true);
  assert.deepEqual(await phone.held(), {
    r2: { 'room/py.jpg': 'south hall', 'scene.json': '{"v":1}', 'room/px.jpg': 'east wall', 'still/R.jpg': 'page' },
  });
  assert.deepEqual(w.calls.get, ['room/py.jpg']);
});

test('a tap and the background pass reaching one file while its move is being written: it is written once', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const a = visit('r2', w);
  const to = new URL('/chapel-kept/r2/still/R.jpg', SITE).href;
  // the tap's copy is slow to write; meanwhile the older copy is still there for the pass to find
  let release = () => {};
  const slow = new Promise((r) => (release = () => r(undefined)));
  phone.st.putting = async (u) => {
    if (u === to) await slow;
  };
  const tap = text(a.blob('still/R.jpg'));
  const pass = a.carry();
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  release();
  assert.deepEqual([await tap, await pass], ['page', true]);
  assert.equal(phone.st.puts.filter((u) => u === to).length, 1);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, []);
});

test('lists that could not be had when the room began are asked for once more by the background pass', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  let down = true;
  w.failing['list r2'] = () => (down ? offline() : undefined);
  const a = visit('r2', w);
  // the room's first file comes down as before: no plan yet
  assert.equal(await onTheClock(text(a.blob('room/px.jpg'))), 'east wall');
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
  down = false;
  assert.equal(await onTheClock(a.carry()), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, ['room/px.jpg'], 'the rest were carried, not fetched');
  // once, not on every pass
  w.failing['list r2'] = offline;
  const lists = w.calls.list.length;
  assert.equal(await a.carry(), true);
  assert.equal(w.calls.list.length, lists);
});

test('an older release’s list not had when the room began is had by the background pass: carried, and it goes', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  let down = true;
  w.failing['list r1'] = () => (down ? answer(503, 'unavailable') : undefined);
  const a = visit('r2', w);
  assert.equal(await onTheClock(text(a.blob('room/pz.jpg'))), 'north wall, healed');
  down = false;
  assert.equal(await onTheClock(a.carry()), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r2']);
  assert.deepEqual(w.calls.get, ['room/pz.jpg'], 'only the changed file came down');
});

test('lists down all visit: asked for once more, not on every pass, and nothing older goes even after a whole fetch', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  w.failing['list r2'] = offline;
  const a = visit('r2', w);
  assert.equal(await onTheClock(text(a.blob('room/px.jpg'))), 'east wall');
  assert.equal(await onTheClock(a.carry()), false);
  const lists = w.calls.list.length;
  assert.equal(await onTheClock(a.carry()), false);
  assert.equal(w.calls.list.length, lists, 'the second pass asks for no list');
  // the background fetch brings every file down; with nothing weighed, home's prune still drops none of r1
  assert.equal(await a.prefetch(Object.keys(R2)), true);
  assert.equal(await a.prune(), false);
  assert.equal(Object.keys((await phone.held()).r1).length, 4, 'r1 is kept for a visit that has the lists');
});

test('two older releases: each file is carried from whichever holds it unchanged, and both go', async () => {
  await phone.keep('r1', { 'room/px.jpg': R1['room/px.jpg'] });
  await phone.keep('r2', { 'room/pz.jpg': R2['room/pz.jpg'], 'sprites/moon_03.webp': 'a moon' });
  const R3 = { ...R2, 'sprites/moon_03.webp': 'a moon, redrawn' };
  const w = workerOf({ r1: R1, r2: R2, r3: R3 });
  const a = visit('r3', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.equal(await text(a.blob('room/pz.jpg')), 'north wall, healed');
  assert.equal(await text(a.blob('sprites/moon_03.webp')), 'a moon, redrawn');
  assert.deepEqual(w.calls.get, ['sprites/moon_03.webp']);
  assert.equal(await a.carry(), true);
  assert.deepEqual(Object.keys(await phone.held()), ['r3']);
});

test('a list without etags carries nothing (the same size is not the same bytes)', async () => {
  await phone.keep('r1', R1);
  const w = workerOf({ r1: R1, r2: R2 });
  const list = async (/** @type {string} */ r) => {
    const l = await w.list(r);
    return { ...l, files: l.files.map(({ path, size }) => ({ path, size, etag: '' })) };
  };
  const a = createAssets({ version: 'r2', get: w.get('r2'), list });
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
});

test('a kept copy that cannot be read is fetched again and replaced', async () => {
  await phone.keep('r2', { 'room/px.jpg': 'east wall' });
  phone.st.unreadable.add(new URL('/chapel-kept/r2/room/px.jpg', SITE).href);
  const w = workerOf({ r2: R2 });
  const a = visit('r2', w);
  assert.equal(await text(a.blob('room/px.jpg')), 'east wall');
  assert.deepEqual(w.calls.get, ['room/px.jpg']);
  assert.equal(await text(visit('r2', w).blob('room/px.jpg')), 'east wall');
  assert.equal(w.calls.get.length, 1);
});

test('a file that fails for want of the network or a Worker able to answer is asked for twice more, then given up', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const w = workerOf({ r2: R2 });
  const asks = (/** @type {string} */ path) => w.calls.get.filter((p) => p === path).length;
  /** Lets everything but the clock settle, then says how often `path` was asked for. */
  const settled = async (/** @type {string} */ path) => {
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    return asks(path);
  };
  // a dropped connection, then the Worker busy, then the file: asked again after half a second, then two seconds
  const errors = [offline(), answer(429, 'rate_limited')];
  w.failing['get room/px.jpg'] = () => errors.shift();
  const a = visit('r2', w);
  const p = a.blob('room/px.jpg');
  assert.equal(await settled('room/px.jpg'), 1);
  mock.timers.tick(499);
  assert.equal(await settled('room/px.jpg'), 1);
  mock.timers.tick(1);
  assert.equal(await settled('room/px.jpg'), 2);
  mock.timers.tick(1999);
  assert.equal(await settled('room/px.jpg'), 2);
  mock.timers.tick(1);
  assert.equal(await text(p), 'east wall');
  assert.equal(asks('room/px.jpg'), 3);
  // the Worker failing throughout: three asks, then its failure
  w.failing['get scene.json'] = () => answer(503, 'unavailable');
  await assert.rejects(onTheClock(a.blob('scene.json')), { code: 'unavailable' });
  assert.equal(asks('scene.json'), 3);
  // an answer that will not change (not found, signed out, refused) is final at once, and so is a timeout, which has
  // waited long enough already
  w.failing['get still/R.jpg'] = () => answer(404, 'not_found');
  await assert.rejects(a.blob('still/R.jpg'), { code: 'not_found' });
  assert.equal(asks('still/R.jpg'), 1);
  w.failing['get video/glide.mp4'] = () => new DOMException('signal timed out', 'TimeoutError');
  await assert.rejects(a.blob('video/glide.mp4'), { name: 'TimeoutError' });
  assert.equal(asks('video/glide.mp4'), 1);
  // a busy Worker that says when to come back is asked again then, not sooner, for a wait of up to ten seconds; one
  // that asks for longer is taken at its word, and the file is given up for now
  const busy = (/** @type {number} */ s) => Object.assign(answer(429, 'rate_limited'), { retryAfter: s });
  const waits = [busy(10), busy(60)];
  w.failing['get still/T.jpg'] = () => waits.shift();
  /** @type {any} */ let given = null;
  a.blob('still/T.jpg').then(
    (b) => (given = b),
    (e) => (given = e),
  );
  assert.equal(await settled('still/T.jpg'), 1);
  mock.timers.tick(9999);
  assert.equal(await settled('still/T.jpg'), 1, 'not before the ten seconds it asked for');
  mock.timers.tick(1);
  assert.equal(await settled('still/T.jpg'), 2);
  assert.equal(given?.code, 'rate_limited', 'a longer wait is final: given up now, not asked again early');
  assert.equal(given?.retryAfter, 60);
});

test('the background fetch (Wi-Fi) takes only what the phone lacks, while it may, and stops at a failure', async () => {
  await phone.keep('r2', { 'room/px.jpg': 'east wall' });
  const w = workerOf({ r2: R2 });
  const a = visit('r2', w);
  assert.equal(await a.prefetch(['room/px.jpg', 'scene.json', 'still/R.jpg']), true);
  assert.deepEqual(w.calls.get, ['scene.json', 'still/R.jpg']);
  let n = 0;
  assert.equal(await a.prefetch(['room/pz.jpg', 'sprites/moon_03.webp'], () => n++ < 1), false);
  assert.deepEqual(w.calls.get, ['scene.json', 'still/R.jpg', 'room/pz.jpg']);
  await assert.rejects(a.prefetch(['still/T.jpg']), { code: 'not_found' });
});
