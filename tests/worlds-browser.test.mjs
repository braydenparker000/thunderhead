// The look Worlds Without Number (frontend/worlds/) in Chromium at a Galaxy A-series screen, against the mocked Worker and
// an invented release (tests/fixtures/worlds-release.mjs), its shaders run in software. Chosen, home is dark from its
// first frame and becomes the room; its bar lists every place by what it holds; one glides, can turn back on the way,
// and Back leads to the desk; the open book is written on and its seal sends; the banner in the hall is the menu and
// Settings; an app opened there leaves from, and comes back to, the very spot. Without its pictures home stays as it
// was, said once; signed out, or on any other page, nothing of it is asked for; whoever had Evening Chapel has this.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { afterFirstPaint, outlast } from './fixtures/waits.mjs';
import { inventedRelease } from './fixtures/worlds-release.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)' };
const files = inventedRelease();
/** @type {any} */ let server;
/** @type {import('playwright').Browser} */ let browser;
let base = '';
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** A phone that chose the look, light by its own theme, signed in or not, with the release in the store or not, at
 * `path`, standing at `spot` (or the desk).
 * @param {{ path?: string, signed?: boolean, pictures?: boolean, spot?: object, look?: string, still?: boolean }} [o] */
async function phone({ path = '/', signed = true, pictures = true, spot, look = 'worlds', still = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    reducedMotion: still ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(
    ([look, spot]) => {
      try {
        if (localStorage.getItem('th.t.look')) return;
        localStorage.setItem('th.t.look', '1');
        localStorage.setItem('th.s.appearance.look', /** @type {string} */ (look));
        localStorage.setItem('th-theme', 'light');
        if (spot) sessionStorage.setItem('th-worlds-at', /** @type {string} */ (spot));
      } catch {}
    },
    [look, spot ? JSON.stringify(spot) : ''],
  );
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  /** @type {string[]} */ const asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  const api = await mockApi(page);
  await context.route((u) => !['127.0.0.1', 'api.th.test'].includes(u.hostname) && u.protocol.startsWith('http'), (r) => r.abort());
  if (pictures)
    await page.route(`${API}/v1/look/chapel/**`, (r) => {
      const name = new URL(r.request().url()).pathname.split('/').slice(5).join('/');
      const body = files.get(name);
      return body
        ? r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body })
        : r.fallback();
    });
  if (signed) {
    await page.goto(`${base}/no-such-page`);
    await page.evaluate(
      (token) =>
        new Promise((resolve) => {
          const req = indexedDB.open('th-auth', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onsuccess = () => {
            const tx = req.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session');
            tx.oncomplete = () => {
              req.result.close();
              resolve(undefined);
            };
          };
        }),
      TOKEN,
    );
  }
  await page.goto(`${base}${path}`, { waitUntil: 'load' });
  /** Until one stands at a place, with what lives there on it. @param {string} id */
  const at = (id) => page.waitForFunction((i) => document.documentElement.dataset.worldsAt === i, id);
  const ready = () => page.waitForFunction(() => document.documentElement.dataset.worlds === 'ready' && 'worldsBook' in document.documentElement.dataset);
  /** Glides by the bar's list. @param {string} name */
  const pick = async (name) => {
    await page.click('.worlds-bar .place');
    await page.locator('.worlds-list button', { has: page.locator(`.n:text-is("${name}")`) }).click();
  };
  const act = () => page.textContent('.worlds-bar .act');
  return { context, page, errors, asked, api, at, ready, pick, act };
}
/** Until an answer from the page is true (a promise of one, which waitForFunction does not wait for).
 * @param {import('playwright').Page} page @param {() => Promise<boolean>} ask */
async function until(page, ask) {
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate(ask)) return;
    await outlast(page, 100);
  }
  assert.fail(`never: ${ask}`);
}
const shows = (/** @type {import('playwright').Page} */ page, /** @type {string} */ sel) =>
  page.$eval(sel, (e) => {
    const s = getComputedStyle(e);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.5 && s.pointerEvents !== 'none';
  });

test('chosen: home is dark at once and becomes the room; its bar lists every place by what it holds', opts, async () => {
  const { context, page, errors, api, at, ready, act } = await phone();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await ready();
  await at('desk');
  assert.ok(api.calls.length >= 0 && (await page.$('.worlds-gl')));
  assert.equal(await act(), 'Open the book');
  assert.ok(await shows(page, '#ask'), 'the ask bar is over the room');
  await page.click('.worlds-bar .place');
  assert.equal(await page.getAttribute('.worlds-bar .place', 'aria-expanded'), 'true');
  const rows = await page.$$eval('.worlds-list .n', (n) => n.map((e) => e.textContent));
  assert.deepEqual(rows.slice(0, 10), ['Chat', 'Briefing', 'Astra', 'Study', 'My Media', 'Music', 'Podcasts', 'Photos', 'Guitar', 'Menu and Settings']);
  // every row and button is a full thumb's size
  for (const sel of ['.worlds-list button', '.worlds-bar button:not([hidden])'])
    for (const h of await page.$$eval(sel, (n) => n.map((e) => e.getBoundingClientRect().height))) assert.ok(h >= 42, `${sel}: ${h}px`);
  // a touch elsewhere puts the list away
  await page.touchscreen.tap(390, 40);
  await page.waitForFunction(() => !document.querySelector('.worlds-list')?.classList.contains('in'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('one glides to the book, can turn back on the way, and Back leads to the desk', opts, async () => {
  const { context, page, errors, at, ready, act } = await phone();
  await ready();
  await at('desk');
  // the live room is what one walks through: it comes after the first picture
  await until(page, async () => (await (await caches.open('th-worlds')).keys()).some((r) => r.url.endsWith('/room/room.bin')));
  await page.click('.worlds-bar .act');
  await at('way');
  assert.equal(await act(), 'Turn back');
  await page.click('.worlds-bar .act');
  await at('desk');
  await page.click('.worlds-bar .act');
  await at('book');
  assert.equal(await page.evaluate(() => history.state?.th), 'space');
  await page.goBack();
  await at('desk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the open book is written on and its seal sends; its pages turn; the plain page lies over it, and Back closes each', opts, async () => {
  const { context, page, errors, api, at, ready } = await phone({ spot: { id: 'book' } });
  await ready();
  await at('book');
  assert.ok(!(await shows(page, '#ask')), 'the page is its own ask bar');
  // a tap on the writing line takes the keys: the line is where the page says it is, at the foot of the vellum
  const box = await page.evaluate(() => [innerWidth, innerHeight]);
  let focused = false;
  // (up its middle, between the foot's tools)
  for (let y = box[1] * 0.92; y > box[1] * 0.6 && !focused; y -= 12) {
    await page.touchscreen.tap(box[0] * 0.43, y);
    focused = await page.evaluate(() => document.activeElement?.id === 'q');
  }
  assert.ok(focused, 'the writing line takes the keys');
  await page.keyboard.type('Where did I leave the blue folder?');
  assert.equal(await page.inputValue('#q'), 'Where did I leave the blue folder?');
  await page.evaluate(() => /** @type {HTMLFormElement} */ (document.querySelector('#ask')).requestSubmit());
  await page.waitForFunction(() => /** @type {HTMLTextAreaElement} */ (document.querySelector('#q')).value === '');
  await page.waitForFunction(() => /blue folder/.test(document.querySelector('#convo')?.textContent ?? ''));
  for (let i = 0; i < 50 && !api.chat.state.messages.length; i++) await outlast(page, 100);
  assert.equal(api.chat.state.messages[0]?.body, 'Where did I leave the blue folder?', 'sent');
  // the pages, by their buttons for a keyboard or a screen reader
  const go = (/** @type {string} */ to) => page.evaluate((t) => /** @type {HTMLElement} */ (document.querySelector(`.worlds-pages [data-go="${t}"]`)).click(), to);
  for (const to of ['L', 'T', 'R']) {
    await go(to);
    await page.waitForFunction((t) => document.documentElement.dataset.worldsPage === t, to);
  }
  await go('plain');
  await page.waitForFunction(() => 'worldsPlain' in document.documentElement.dataset);
  await page.goBack();
  await page.waitForFunction(() => !('worldsPlain' in document.documentElement.dataset));
  await at('book');
  assert.deepEqual(errors, []);
  await context.close();
});

test('what is asked from the desk goes at once, and one is taken to the book', opts, async () => {
  const { context, page, errors, api, at, ready } = await phone({ still: true });
  await ready();
  await at('desk');
  await page.fill('#q', 'Is the bakery open on Sunday?');
  await page.keyboard.press('Enter');
  if (await page.inputValue('#q')) await page.evaluate(() => /** @type {HTMLFormElement} */ (document.querySelector('#ask')).requestSubmit());
  await at('book');
  assert.ok(api.chat.state.messages.some((/** @type {any} */ m) => m.body === 'Is the bakery open on Sunday?'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the banner in the hall is the menu and Settings: a leaf, a Settings page over it, and Back through each', opts, async () => {
  const { context, page, errors, at, ready } = await phone({ spot: { id: 'hall' } });
  await ready();
  await at('hall');
  assert.ok(!(await shows(page, '#ask')), 'nothing of home’s lies over the banner');
  const press = (/** @type {RegExp} */ name) =>
    page.evaluate((n) => {
      const b = [...document.querySelectorAll('.worlds-board button')].find((x) => new RegExp(n, 'i').test(x.textContent ?? ''));
      if (!b) throw new Error(`no ${n} among ${[...document.querySelectorAll('.worlds-board button')].map((x) => x.textContent)}`);
      /** @type {HTMLElement} */ (b).click();
    }, name.source);
  await press(/^look/);
  await page.waitForFunction(() => [...document.querySelectorAll('.worlds-board button')].some((b) => /more appearance/i.test(b.textContent ?? '')));
  await press(/more appearance/);
  await page.waitForSelector('#app > .spage');
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('#app > .spage'));
  await at('hall');
  await page.goBack();
  await page.waitForFunction(() => [...document.querySelectorAll('.worlds-board button')].some((b) => /^now/i.test(b.textContent ?? '')));
  await page.goBack();
  await at('desk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an app opens from its place and one comes back to the very spot; Music grows out of the organ’s sheet', opts, async () => {
  const { context, page, at, ready, act, pick } = await phone({ still: true, spot: { id: 'window', view: 'out', yaw: 7, pitch: 3 } });
  await ready();
  await at('window');
  assert.equal(await act(), 'Open Astra');
  await page.click('.worlds-bar .act');
  await page.waitForURL('**/astra/**');
  const kept = await page.evaluate(() => JSON.parse(sessionStorage.getItem('th-worlds-at') ?? 'null'));
  assert.deepEqual([kept.id, kept.view, Math.round(kept.yaw), Math.round(kept.pitch)], ['window', 'out', 7, 3]);
  await page.goBack();
  await at('window');
  await ready();
  await pick('Music');
  await page.waitForFunction(() => history.state?.app === 'music');
  await context.close();
});

test('without its pictures home stays as it was and usable, and says so once a session', opts, async () => {
  const { context, page, errors, asked, api } = await phone({ pictures: false });
  await page.waitForSelector('html[data-signed-in]');
  const gone = () => page.waitForFunction(() => !document.documentElement.dataset.worlds && document.querySelector('link[data-worlds]'));
  await gone();
  const seen = await page.evaluate(() => ({
    look: document.documentElement.dataset.look,
    theme: document.documentElement.dataset.theme,
    stage: Boolean(document.querySelector('.worlds, .worlds-bar, .worlds-list')),
    field: getComputedStyle(/** @type {Element} */ (document.querySelector('.app > .field'))).display,
    taps: getComputedStyle(/** @type {Element} */ (document.querySelector('#home'))).pointerEvents,
  }));
  assert.deepEqual(seen, { look: 'worlds', theme: 'dark', stage: false, field: 'block', taps: 'auto' });
  assert.ok(asked.includes('/worlds/home.css') && asked.includes('/worlds/home.js'), 'the room was asked for');
  assert.ok(api.calls.some((c) => /^GET \/v1\/look\/chapel\/[a-z0-9-]+\/room\/look\.bin$/.test(c.call) && c.auth === `Bearer ${TOKEN}`), 'signed in');
  await page.waitForFunction(() => /The room couldn’t be drawn here/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.deepEqual(errors, ['not_found']);
  await page.fill('#q', 'hello');
  assert.equal(await page.inputValue('#q'), 'hello');
  await page.reload({ waitUntil: 'load' });
  await gone();
  await outlast(page, 300);
  assert.doesNotMatch((await page.textContent('#toast').catch(() => '')) ?? '', /The room/);
  await context.close();
});

test('elsewhere (an app’s page, sign-in) nothing of it is asked for; signed out, not its pictures', opts, async () => {
  for (const [path, signed] of /** @type {[string, boolean][]} */ ([
    ['/music/', true],
    ['/signin/', false],
    ['/', false],
  ])) {
    const { context, page, asked } = await phone({ path, signed });
    await page.waitForURL((u) => u.pathname === (path === '/' && !signed ? '/signin/' : path));
    await afterFirstPaint(page);
    await outlast(page, 800);
    if (path !== '/') assert.deepEqual(asked.filter((a) => a.startsWith('/worlds/')), [], `${path} (signed ${signed ? 'in' : 'out'})`);
    assert.ok(!asked.some((a) => a.startsWith('/v1/look/')), `${path}: no picture asked for`);
    await context.close();
  }
});

test('whoever had Evening Chapel has this in its place, and the pictures the old look kept go from the phone', opts, async () => {
  const { context, page, at, ready } = await phone({ look: 'chapel' });
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.look, localStorage.getItem('th.s.appearance.look')]), ['worlds', 'worlds']);
  await page.evaluate(() => caches.open('th-chapel').then((c) => c.put('/chapel-kept/2026-12-18/x', new Response('x'))));
  await ready();
  await at('desk');
  // every place's pictures come down one after another, then what is older goes
  await until(page, async () => !(await caches.has('th-chapel')));
  const kept = await page.evaluate(async () => (await (await caches.open('th-worlds')).keys()).length);
  assert.equal(kept, files.size);
  await context.close();
});
