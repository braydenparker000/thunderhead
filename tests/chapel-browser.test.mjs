// The look Evening Chapel in Chromium at 390×844 against the mocked Worker, without its renders (a test draws no
// WebGL here, and the mocked Worker keeps none): chosen, home's document is dark from its first frame and asks
// for the room's sheet and script, and no other page asks for anything of it; with no room to draw, home stays
// as it was and usable, and says so once a session; signed out, nothing of the room is asked for.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { afterFirstPaint, outlast } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)' };
/** @type {any} */ let server;
/** @type {import('playwright').Browser} */ let browser;
let base = '';
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** A phone that chose the look, light by its own theme, signed in or not, at `path`. */
async function phone({ path = '/', signed = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('th.t.look', '1');
      localStorage.setItem('th.s.appearance.look', 'chapel');
      localStorage.setItem('th-theme', 'light');
    } catch {}
  });
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  /** @type {string[]} */ const asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  const api = await mockApi(page);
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
  return { context, page, errors, asked, api };
}

test('chosen: home is dark at once, asks for the room, and without its renders stays as it was, said once', opts, async () => {
  const { context, page, errors, asked, api } = await phone();
  await page.waitForSelector('html[data-signed-in]');
  // the room's script ran, asked the Worker for the release's scene, found none, and took itself away
  await page.waitForFunction(() => !document.documentElement.dataset.chapel && document.querySelector('link[data-chapel]'));
  const seen = await page.evaluate(() => ({
    look: document.documentElement.dataset.look,
    theme: document.documentElement.dataset.theme,
    stage: Boolean(document.querySelector('.chapel, .chapel-walls, .chapel-list')),
    field: getComputedStyle(/** @type {Element} */ (document.querySelector('.app > .field'))).display,
    taps: getComputedStyle(/** @type {Element} */ (document.querySelector('#home'))).pointerEvents,
  }));
  assert.deepEqual(seen, { look: 'chapel', theme: 'dark', stage: false, field: 'block', taps: 'auto' });
  assert.ok(asked.includes('/chapel/home.css') && asked.includes('/chapel/home.js'), 'the room was asked for');
  assert.ok(api.calls.some((c) => c.call === 'GET /v1/look/chapel/2026-12-18/scene.json' && c.auth === `Bearer ${TOKEN}`), 'signed in');
  await page.waitForSelector('#toast', { state: 'attached' });
  await page.waitForFunction(() => /The chapel couldn’t be drawn here/.test(document.querySelector('#toast')?.textContent ?? ''));
  // the failure is reported (reportError, for ui/errors.js), once, and nothing else went wrong
  assert.deepEqual(errors, ['not_found']);
  // the same look set again (Settings puts the phone's settings back on <html> as it loads) does not try the room
  // again: one ask for its scene, one report; what a second try would do is outlasted on the page's timers
  await page.evaluate(() => document.documentElement.setAttribute('data-look', 'chapel'));
  await outlast(page, 400);
  const scenes = api.calls.filter((c) => c.call === 'GET /v1/look/chapel/2026-12-18/scene.json');
  assert.equal(scenes.length, 1);
  assert.deepEqual(errors, ['not_found']);
  // home still answers: the ask bar takes words
  await page.fill('#q', 'hello');
  assert.equal(await page.inputValue('#q'), 'hello');
  // a second home in the same session says nothing more
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !document.documentElement.dataset.chapel && document.querySelector('link[data-chapel]'));
  // the room has taken itself away again; the line it would say (an import away) is outlasted on the page's timers
  await outlast(page, 300);
  assert.doesNotMatch((await page.textContent('#toast').catch(() => '')) ?? '', /The chapel/);
  await context.close();
});

test('elsewhere (an app\'s page, sign-in) nothing of the room is asked for; signed out, not its renderer', opts, async () => {
  // home's own small part (its sheet, the script that looks for a session, its list of objects) is all
  const homes = ['/chapel/home.css', '/chapel/home.js', '/chapel/objects.js'];
  for (const [path, signed] of /** @type {[string, boolean][]} */ ([
    ['/music/', true],
    ['/signin/', false],
    ['/', false],
  ])) {
    const { context, page, asked } = await phone({ path, signed });
    // the page it ends on (signed out, home goes on to sign-in), its first paint, then its own timers outlast what
    // would load after it
    await page.waitForURL((u) => u.pathname === (path === '/' && !signed ? '/signin/' : path));
    await afterFirstPaint(page);
    await outlast(page, 800);
    const mine = asked.filter((a) => a.startsWith('/chapel/'));
    assert.deepEqual(path === '/' ? mine.filter((a) => !homes.includes(a)) : mine, [], `${path} (signed ${signed ? 'in' : 'out'})`);
    assert.ok(!asked.some((a) => a.startsWith('/v1/look/')), `${path}: no render asked for`);
    await context.close();
  }
});
