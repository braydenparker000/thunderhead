// Places in Music opened inside home, and home keeping what plays (HOME.md §12.1, §12.2), in Chromium at 390×844
// against the mocked Worker (tests/fixtures/mock-api.mjs): a playlist chip (`app.open` with `/music/#pl=…`), search's
// Go to and a Briefing tile open Music's layer, never its own page, and Back comes back to where the owner was with
// Music in the island; the frame hears the playlist's hash without a step of its own; a frame brought back from the
// back/forward cache is ready at once; a notification's route opens its page in place (apps/home/boot.js, sw.js
// `openAt`); home keeps its flight recorder from boot without the look for controls drawn over each other.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { outlast, resting, until } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)', timeout: 120_000 };
let server, browser, base;
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

const TODAY = '0192f0c4-0000-7000-8000-0000000000bb';
const owner = {
  seq: 1, id: 'm1', thread_id: TODAY, author: 'owner', origin: 'owner_device', kind: 'text', body: 'A quiet morning',
  meta: null, attachments: [], reply_to: null, created_at: Date.now() - 300_000, delivered_at: null, acked_at: null,
  answered_at: null,
};

/** Home, signed in, its conversation shown. */
async function open() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', timezoneId: 'UTC',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockApi(page, { chat: { messages: [owner] } });
  await page.goto(`${base}/no-such-page`);
  await page.evaluate((token) => new Promise((resolve, reject) => {
    const req = indexedDB.open('th-auth', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      const session = { session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' };
      tx.objectStore('kv').put(session, 'session');
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), TOKEN);
  errors.length = 0;
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.waitForSelector('#talk .you');
  return { page, context, errors };
}

const music = 'iframe.th-app[data-app=music]';
/** The island's module on the page: `fn` called with `args`. */
const island = (page, fn, ...args) =>
  page.evaluate(([f, a]) => import('/th/island/island.js').then((m) => m[f](...a)), [fn, args]);
/** Music's layer in front, its frame ready. */
async function inFront(page) {
  const ready = (sel) => document.querySelector(sel)?.dataset.ready === 'true';
  await page.waitForFunction(ready, music, { timeout: 60_000 });
  await page.waitForSelector('.th-app-shell:not(.parked)');
  await island(page, 'whenResting');
}
/** Back, and Music shrinks into the island. */
async function intoIsland(page) {
  await page.goBack();
  await page.waitForSelector('.th-island:not([hidden])');
  await island(page, 'whenResting');
  assert.equal(await page.evaluate(() => document.body.dataset.island), 'music', 'Music is the island');
  assert.equal(new URL(page.url()).pathname, '/', 'home is still the page');
}
const frameHash = (page) => page.$eval(music, (f) => /** @type {any} */ (f).contentWindow.location.hash);
/** What Music's app heard of its hash (`listen` first). */
const heard = (page) => page.$eval(music, (f) => /** @type {any} */ (f).contentWindow.__heard ?? []);
const listen = (page) => page.$eval(music, (f) => {
  const w = /** @type {any} */ (f).contentWindow;
  w.__heard = [];
  w.addEventListener('hashchange', () => w.__heard.push(w.location.hash));
});
/** Home's `shell` events this visit, where the recorder knows them (th/report/fields.js), else null. */
async function shellActs(page) {
  return page.evaluate(async () => {
    const j = await import('/th/report/journal.js');
    if (!globalThis.thReportFields.KINDS.includes('shell')) return null;
    const d = await j.db();
    const all = await new Promise((r) => {
      const q = d.transaction('events').objectStore('events').getAll();
      q.onsuccess = () => r(q.result);
    });
    return all.filter((e) => e.s === j.visit() && e.kind === 'shell');
  });
}
/** Whether one of `acts` has every field of `want`. */
const has = (acts, want) => acts.some((e) => Object.entries(want).every(([k, v]) => e[k] === v));
/** A drag on the open home (home.js), as a finger: from x0 to x1. */
async function drag(page, x0, x1, y = 300) {
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move(x0 + (x1 - x0) * 0.3, y, { steps: 4 });
  await page.mouse.move(x1, y, { steps: 8 });
  await page.mouse.up();
  await resting(page);
}

test('a playlist chip opens Music\'s layer at the playlist; Back makes it the island at once', opts, async () => {
  const { page, context, errors } = await open();
  const steps = await page.evaluate(() => history.length);
  const args = { app: 'music', path: '/music/#pl=example-list' };
  const chip = () => page.evaluate((a) => import('/th/registry/verbs.js')
    .then((m) => m.run({ verb: 'app.open', schema: 1, args: a })), args);
  assert.equal((await chip()).ok, true);
  await inFront(page);
  await until(async () => (await frameHash(page)) === '#pl=example-list', { message: 'the frame has the hash' });
  assert.equal(new URL(page.url()).pathname, '/', 'home stays: Music never loaded as its own page');
  assert.equal(await page.evaluate(() => history.length), steps + 1, 'one step, the layer\'s: the hash added none');
  await intoIsland(page);
  // The same chip again: the frame hears the hash again, though it already had it.
  await listen(page);
  assert.equal((await chip()).ok, true);
  await until(async () => (await heard(page)).length > 0, { message: 'the app heard the hash' });
  assert.deepEqual(await heard(page), ['#pl=example-list']);
  // A deeper place, or one with a query, is not opened in the layer: its caller loads the page.
  for (const to of ['/music/library/', '/music/?q=example']) {
    assert.equal(await island(page, 'openLink', 'music', to), false, to);
  }
  const acts = await shellActs(page);
  if (acts) {
    assert.ok(has(acts, { act: 'open-app', reason: 'layer', by: 'chat', app: 'music' }), JSON.stringify(acts));
    assert.ok(has(acts, { act: 'deep-link', reason: 'layer', by: 'chat' }), 'the deep link, as a layer');
    assert.ok(has(acts, { act: 'deep-link', reason: 'page' }), 'the deeper place, as a page');
    assert.ok(has(acts, { act: 'back', app: 'music' }), 'Back');
    assert.ok(!JSON.stringify(acts).includes('example-list'), 'never the place itself');
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('search\'s Go to opens Music over search; Back comes back to search, Music in the island', opts, async () => {
  const { page, context, errors } = await open();
  await drag(page, 330, 60);
  await page.waitForSelector('#convos .row.thr');
  await page.click('#search');
  await page.waitForSelector('#side.searching input.field');
  await page.fill('#side.searching input.field', 'Music');
  await page.click('.sres [data-ref="go:Music"]');
  await inFront(page);
  assert.equal(await page.evaluate(() => history.state?.th), 'app');
  assert.equal(await page.evaluate(() => document.activeElement?.localName), 'body', 'the field let its keyboard go');
  await intoIsland(page);
  const searching = await page.$eval('#side', (s) => s.classList.contains('open') && s.classList.contains('searching'));
  assert.ok(searching, 'search is where it was');
  assert.equal(await page.inputValue('#side.searching input.field'), 'Music');
  const acts = await shellActs(page);
  if (acts) assert.ok(has(acts, { act: 'open-app', reason: 'layer', by: 'search' }), JSON.stringify(acts));
  assert.deepEqual(errors, []);
  await context.close();
});

test('a Briefing tile for a place in Music opens its layer over the Briefing; Back comes back', opts, async () => {
  const { page, context, errors } = await open();
  const left = () => page.$eval('#brief', (e) => Math.round(e.getBoundingClientRect().left));
  await drag(page, 60, 330);
  assert.equal(await left(), 0, 'the Briefing is in view');
  // A night-shift tile (page.js draws them with data-go="open" and the place's path).
  await page.evaluate(() => {
    const t = document.createElement('button');
    Object.assign(t, { type: 'button', className: 'tile t-example', textContent: 'A list for tonight' });
    t.dataset.go = 'open';
    t.dataset.path = '/music/#pl=example-night';
    document.querySelector('#brief').prepend(t);
  });
  await page.click('#brief .t-example');
  await inFront(page);
  await until(async () => (await frameHash(page)) === '#pl=example-night', { message: 'the frame has the place' });
  await intoIsland(page);
  assert.equal(await left(), 0, 'still the Briefing');
  assert.ok((await page.evaluate(() => import('/th/layers.js').then((m) => m.names()))).includes('brief'));
  const acts = await shellActs(page);
  if (acts) assert.ok(has(acts, { act: 'deep-link', reason: 'layer', by: 'briefing' }), JSON.stringify(acts));
  assert.deepEqual(errors, []);
  await context.close();
});

test('a frame back from the back/forward cache is ready at once and watched for its next going', opts, async () => {
  const { page, context, errors } = await open();
  assert.equal(await island(page, 'openApp', 'music'), true);
  await inFront(page);
  const put = (type) => page.$eval(music, (f, t) => {
    const w = /** @type {any} */ (f).contentWindow;
    w.dispatchEvent(new w.PageTransitionEvent(t, { persisted: true }));
  }, type);
  const ready = () => page.$eval(music, (f) => {
    const cover = /** @type {HTMLElement} */ (f.nextElementSibling);
    return /** @type {HTMLElement} */ (f).dataset.ready === 'true' && cover.hidden;
  });
  for (const round of [1, 2]) {
    await put('pagehide');
    assert.equal(await ready(), false, `round ${round}: put away, the cover waits`);
    await put('pageshow');
    await until(ready, { message: `round ${round}: ready again with no load, the cover gone` });
  }
  assert.equal(await page.locator('.th-app-wait button').count(), 0, 'no Retry');
  const acts = await shellActs(page);
  if (acts) {
    assert.equal(acts.filter((e) => e.act === 'frame-reset' && e.persisted === 1).length, 2, JSON.stringify(acts));
    assert.equal(acts.filter((e) => e.act === 'frame-restore' && e.app === 'music').length, 2);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('a notification\'s route opens its page in place, Music in the island, and is answered', opts, async () => {
  const { page, context, errors } = await open();
  assert.equal(await island(page, 'openApp', 'music'), true);
  await inFront(page);
  // What the worker says (sw.js `openAt`), and home's answer on its port. A tap on a notification gives home no
  // activation: `quiet` says it once the test's own (each page.evaluate gives one, for 5 s) has run out.
  const said = (message, { quiet = false, wait = 5000 } = {}) => page.evaluate(({ message, quiet, wait }) => {
    return new Promise((resolve) => {
      const say = () => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = (e) => resolve(e.data);
        navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: message, ports: [port2] }));
        setTimeout(() => resolve('no answer'), wait);
      };
      if (!quiet) return say();
      setTimeout(() => (navigator.userActivation.isActive ? resolve('still active') : say()), 5200);
    });
  }, { message, quiet, wait });
  const inIsland = () => page.evaluate(() => document.body.dataset.island);
  assert.deepEqual(await said({ type: 'th-route', path: '/settings/devices/' }, { quiet: true }), { ok: true });
  await page.waitForSelector('.spage[aria-label="Devices"]');
  await page.waitForSelector('.th-island:not([hidden])');
  assert.equal(await inIsland(), 'music', 'Music plays on in the island');
  assert.equal(new URL(page.url()).pathname, '/settings/devices/', 'the page\'s own address');
  await page.goBack();
  await page.waitForSelector('.spage[aria-label="Devices"]', { state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/', 'Back closed it, in one step');
  assert.equal(await inIsland(), 'music');
  // Just after a touch on home the page takes a step of its own (th/layers.js): the address goes on it.
  await resting(page);
  assert.deepEqual(await said({ type: 'th-route', path: '/settings/agents/' }), { ok: true });
  await page.waitForSelector('.spage[aria-label="Agents"]');
  assert.equal(new URL(page.url()).pathname, '/settings/agents/');
  await page.goBack();
  await page.waitForSelector('.spage[aria-label="Agents"]', { state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/', 'Back closed it, in one step');
  // Home itself is there already: an app in front goes down into the island. Anything else is not home's to open.
  assert.equal(await island(page, 'openApp', 'music'), true);
  await inFront(page);
  assert.deepEqual(await said({ type: 'th-route', path: '/' }), { ok: true });
  await page.waitForSelector('.th-island:not([hidden])');
  assert.equal(await inIsland(), 'music', 'Music down into the island');
  assert.equal(new URL(page.url()).pathname, '/');
  assert.equal(await said({ type: 'th-route', path: '/study/' }, { wait: 1000 }), 'no answer');
  assert.deepEqual(await said({ type: 'th-notify', how: 'navigate' }), { ok: true });
  const acts = await shellActs(page);
  if (acts) {
    assert.ok(has(acts, { act: 'route-open', reason: 'devices', by: 'notify' }), JSON.stringify(acts));
    assert.ok(has(acts, { act: 'notify-open', reason: 'route' }));
    assert.ok(has(acts, { act: 'notify-open', reason: 'navigate' }));
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('home keeps its flight recorder from boot, without the look for controls over each other', opts, async () => {
  const { page, context, errors } = await open();
  const began = () => page.evaluate(() => import('/th/report/journal.js').then((j) => j.visit()));
  const visit = await until(began, { message: 'home began its visit' });
  const kept = () => page.evaluate(async (id) => {
    const d = await (await import('/th/report/journal.js')).db();
    const all = (store) => new Promise((r) => {
      const q = d.transaction(store).objectStore(store).getAll();
      q.onsuccess = () => r(q.result);
    });
    const sessions = (await all('sessions')).filter((s) => s.id === id);
    return { sessions, events: (await all('events')).filter((e) => e.s === id) };
  }, visit);
  await until(async () => (await kept()).sessions.length === 1, { message: 'the visit is written' });
  // Two controls over each other (as the editor's page tells them), and the window resized.
  await page.evaluate(() => {
    const mk = (cls, left) => {
      const b = document.body.appendChild(document.createElement('button'));
      const style = `position: fixed; left: ${left}px; top: 500px; width: 60px; height: 40px; z-index: 99999`;
      Object.assign(b, { className: cls, textContent: 'x', style });
    };
    mk('t-over-a', 200);
    mk('t-over-b', 220);
    dispatchEvent(new Event('resize'));
  });
  await outlast(page, 4500);
  await page.evaluate(() => new Promise((r) => requestIdleCallback(() => r(), { timeout: 3000 })));
  const pairs = await page.evaluate(() => import('/th/report/watch.js').then((w) => w.overlaps().map((o) => o.el1)));
  assert.ok(pairs.includes('button.t-over-a'), 'the pair is there to be told');
  assert.ok(!(await kept()).events.some((e) => e.kind === 'layout'), 'home never looks for it');
  assert.deepEqual(errors, []);
  await context.close();
});
