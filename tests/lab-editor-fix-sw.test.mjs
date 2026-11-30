// The editor's files from the service worker (frontend/sw.js `lab`) on a signal that connects but carries nothing: the
// network has a few seconds, then the release kept on the phone serves, and the rest of that load comes from it too
// (never two releases' files in one page); the next load tries the network again. A vm harness, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker } from './fixtures/sw-harness.mjs';

const ORIGIN = 'https://site.example.test';
const entry = (text, type = 'text/plain') => ({ bytes: new TextEncoder().encode(text), status: 200, type });
/** A worker of release 2 with release 1's editor kept whole; `alive()` says whether the network answers. */
function world(alive) {
  const w = loadWorker(async (url) => {
    if (!alive()) return new Promise(() => {});   // connected, and nothing comes
    const path = new URL(url, ORIGIN).pathname;
    if (path === '/lab/offline.json') return new Response(JSON.stringify({ build: 2, files: [{ path: 'lab/editor/index.html', hash: 'c', size: 16 }, { path: 'lab/editor/app/a.js', hash: 'd', size: 22 }] }), { status: 200 });
    return new Response(`new ${path}`, { status: 200 });
  }, { build: 2 });
  w.stores.set('th-lab-1', new Map([
    ['/lab/offline.json', entry(JSON.stringify({ build: 1, files: [{ path: 'lab/editor/index.html', hash: 'a', size: 9 }, { path: 'lab/editor/app/a.js', hash: 'b', size: 5 }] }), 'application/json')],
    ['/lab/editor/index.html', entry('old index', 'text/html')],
    ['/lab/editor/app/a.js', entry('old a')],
  ]));
  return w;
}
/** One fetch through the worker's handler: its body, and how long it took. */
async function get(w, path, navigate = false) {
  let answer;
  const t = Date.now();
  w.listeners.get('fetch')({ request: { url: `${ORIGIN}${path}`, method: 'GET', mode: navigate ? 'navigate' : 'cors', destination: navigate ? 'document' : 'script' }, respondWith: (p) => { answer = p; } });
  const res = await answer;
  return { body: await res.text(), ms: Date.now() - t };
}

test('a dead signal: the kept release opens after a few seconds, and the whole load comes from it', { timeout: 30_000 }, async () => {
  let alive = false;
  const w = world(() => alive);
  const page = await get(w, '/lab/editor/', true);
  assert.equal(page.body, 'old index', 'the kept release, not a page that never comes');
  assert.ok(page.ms >= 2500 && page.ms < 8000, `the network had its few seconds, no more (${page.ms} ms)`);
  // The network comes back mid-load: the rest of this load is still release 1's, at once.
  alive = true;
  const asked = w.fetched.length;
  const a = await get(w, '/lab/editor/app/a.js');
  assert.equal(a.body, 'old a', 'no file of another release in this load');
  assert.ok(a.ms < 1000, `at once (${a.ms} ms)`);
  assert.equal(w.fetched.length, asked, 'the network was not asked');
  // The next load tries the network again.
  const next = await get(w, '/lab/editor/', true);
  assert.equal(next.body, 'new /lab/editor/');
});

test('a file the kept release lacks still goes to the network, in time or not at all', { timeout: 30_000 }, async () => {
  const w = world(() => false);
  await get(w, '/lab/editor/', true);
  let failed = '';
  const t = Date.now();
  await get(w, '/lab/editor/app/new.js').catch((e) => { failed = String(e?.message || e); });
  assert.match(failed, /did not answer in time/);
  assert.ok(Date.now() - t < 8000);
});

test('with no release kept, a slow network is waited for: nothing else could open the editor', { timeout: 30_000 }, async () => {
  const w = loadWorker(async (url) => { await new Promise((r) => setTimeout(r, 4000)); return new Response(`new ${new URL(url, ORIGIN).pathname}`, { status: 200 }); }, { build: 2 });
  const page = await get(w, '/lab/editor/', true);
  assert.equal(page.body, 'new /lab/editor/', 'the page came, late, rather than an error');
  assert.ok(page.ms >= 3500, `it took the network's own time (${page.ms} ms)`);
});
