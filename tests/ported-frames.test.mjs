// Home's own frames (frontend/th/ported/frames.js, loaded by Music's and Podcasts' workers): home hands the app's
// worker a one-time token, then opens the frame at ?th-frame=<token>; the worker marks that frame's page as home's,
// keeps the marks in Cache Storage `th-frames` (the browser stops idle workers), and asks the app's worker for the
// page at its own address (`thFramesPage`). A read of that cache that fails, as the worker wakes, is not kept: the
// next ask reads again, and while it can't be read the answer is no answer (a network error the app tries again),
// never a "no", which would tell Music the owner signed out. A frame home did not open is still refused. Run in a
// plain VM with fake clients and Cache Storage; no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../frontend/th/ported/frames.js', import.meta.url), 'utf8');
const SITE = 'https://site.example.test';
const KEY = `${SITE}/music/th-frames.json`;
const token = (n) => n.toString(16).padStart(32, '0');

/** A worker with frames.js loaded: `reads` failing reads of the cache to come (`Infinity`: until set to 0). */
function worker({ kept } = {}) {
  const listeners = { message: [], fetch: [] };
  const store = new Map(kept === undefined ? [] : [[KEY, kept]]);
  const io = { reads: 0, pages: [] };
  const clients = new Map([['home', { id: 'home', frameType: 'top-level', url: `${SITE}/` }]]);
  const caches = {
    async open(name) {
      assert.equal(name, 'th-frames');
      return {
        async match(k) {
          if (io.reads > 0) {
            io.reads--;
            throw new DOMException('The storage is not ready.', 'UnknownError');
          }
          const v = store.get(String(k));
          return v === undefined ? undefined : new Response(v);
        },
        async put(k, r) {
          store.set(String(k), await r.text());
        },
      };
    },
  };
  const self = {
    addEventListener: (type, f) => listeners[type]?.push(f),
    clients: { get: async (id) => clients.get(id) },
    registration: { scope: `${SITE}/music/` },
    // The app's worker answers the frame's page at its own address (music/sw.js, podcasts/sw.js).
    thFramesPage: async (e, clean) => {
      io.pages.push({ clean, client: e.resultingClientId });
      return new Response(`the page at ${clean}`);
    },
  };
  const globals = { self, caches, URL, Response, Map, Set, Promise, JSON, Date, Array, Error, DOMException };
  vm.runInNewContext(SOURCE, globals);
  const frames = self.thFrames;
  /** Home's token, given as home gives it (a message from its top-level page at /). */
  const give = (t) =>
    new Promise((ok) => {
      const port = { postMessage: (m) => ok(m.ok) };
      const e = { data: { th: 'frame-token', token: t }, source: clients.get('home'), ports: [port] };
      for (const f of listeners.message) f(e);
    });
  /** The frame's page load at ?th-frame=<t>, which makes client `id`: its answer, once its marking is done. */
  const open = async (t, id) => {
    clients.set(id, { id, frameType: 'nested', url: `${SITE}/music/?th-frame=${t}` });
    const waits = [];
    let answer = null;
    const e = {
      request: { mode: 'navigate', url: `${SITE}/music/?th-frame=${t}` },
      resultingClientId: id,
      waitUntil: (p) => waits.push(p),
      respondWith: (p) => (answer = p),
    };
    for (const f of listeners.fetch) f(e);
    await Promise.all(waits);
    return answer && (await answer).text();
  };
  /** A page another site frames: no token. */
  const stranger = (id) => clients.set(id, { id, frameType: 'nested', url: `${SITE}/music/` });
  return { frames, give, open, stranger, store, io, clients };
}

test('home’s frame is marked by its token, its page comes from the app’s worker at its own address, and only it is trusted', async () => {
  const w = worker();
  assert.equal(await w.give(token(1)), true);
  const page = await w.open(token(1), 'frame-1');
  assert.equal(page, `the page at ${SITE}/music/`, 'the token is never part of the page’s address');
  assert.deepEqual(w.io.pages, [{ clean: `${SITE}/music/`, client: 'frame-1' }], 'with its client, for its release');
  assert.equal(await w.frames.trusted('frame-1'), true);
  assert.deepEqual(JSON.parse(w.store.get(KEY)), ['frame-1'], 'kept for a worker started again');
  w.stranger('other');
  assert.equal(await w.frames.trusted('other'), false, 'a frame home did not open is refused');
  assert.equal(await w.frames.trusted('home'), true, 'a top-level page is trusted');
  assert.equal(await w.open(token(1), 'frame-2'), `the page at ${SITE}/music/`, 'a spent token still opens the page');
  assert.equal(await w.frames.trusted('frame-2'), false, 'but marks nothing');
});

test('a read of the marks that fails as the worker wakes is not kept: read once more at once, and again next time', async () => {
  // Home's frame was marked before the browser stopped the worker.
  const w = worker({ kept: JSON.stringify(['frame-1']) });
  w.clients.set('frame-1', { id: 'frame-1', frameType: 'nested', url: `${SITE}/music/` });
  w.io.reads = 1;
  assert.equal(await w.frames.trusted('frame-1'), true, 'one failed read: read again at once');

  const v = worker({ kept: JSON.stringify(['frame-1']) });
  v.clients.set('frame-1', { id: 'frame-1', frameType: 'nested', url: `${SITE}/music/` });
  v.stranger('other');
  v.io.reads = 2;
  await assert.rejects(v.frames.trusted('frame-1'), 'unreadable: no answer (a network error to the app), never a "no"');
  assert.equal(await v.frames.trusted('frame-1'), true, 'the next ask reads again: trusted, not refused for good');
  assert.equal(await v.frames.trusted('other'), false, 'and another site’s frame is still refused');
});

test('a frame marked while the marks can’t be read is trusted meanwhile, and written with them once they can', async () => {
  const w = worker({ kept: JSON.stringify(['frame-0']) });
  w.clients.set('frame-0', { id: 'frame-0', frameType: 'nested', url: `${SITE}/music/` });
  assert.equal(await w.give(token(2)), true);
  w.io.reads = Infinity;
  await w.open(token(2), 'frame-1');
  assert.equal(await w.frames.trusted('frame-1'), true, 'marked by this worker: trusted without the cache');
  assert.deepEqual(JSON.parse(w.store.get(KEY)), ['frame-0'], 'nothing written over the marks kept');
  await assert.rejects(w.frames.trusted('frame-0'), 'one marked before: not known until the cache can be read');
  w.io.reads = 0;
  assert.equal(await w.frames.trusted('frame-0'), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(JSON.parse(w.store.get(KEY)).sort(), ['frame-0', 'frame-1'], 'both kept now');
});

test('a list that is there but unreadable counts as none, and the next mark writes it again', async () => {
  const w = worker({ kept: '{not json' });
  w.stranger('other');
  assert.equal(await w.frames.trusted('other'), false);
  assert.equal(await w.give(token(3)), true);
  await w.open(token(3), 'frame-1');
  assert.deepEqual(JSON.parse(w.store.get(KEY)), ['frame-1']);
  assert.equal(await w.frames.trusted('frame-1'), true);
});
