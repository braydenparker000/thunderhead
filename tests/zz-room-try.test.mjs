// The look Worlds Without Number (frontend/worlds/) in Chromium at a Galaxy A-series screen, against the mocked Worker and
// an invented release (tests/fixtures/worlds-release.mjs), its shaders run in software. Chosen, home is dark from its
// first frame and becomes the room; its brass plate opens the floor plan, which names every place by what it holds; a tap
// on a thing goes there, a finger held opens it; one can turn back on the way, and Back leads to the desk; all of the
// chat is in the open book: it is written on, its seal sends, and a keyboard moves the page and never the room; the
// banner in the hall is the menu and Settings; an app leaves from, and comes back to, the very spot. Without its pictures home stays as it
// was, said once; signed out, or on any other page, nothing of it is asked for; whoever had Evening Chapel has this.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { proposal } from './fixtures/mock-proposals.mjs';
import { afterFirstPaint, outlast } from './fixtures/waits.mjs';
import { inventedRelease } from './fixtures/worlds-release.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)', timeout: 150_000 }; // (a page that never answers names its test)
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
  /** Until the live room is there to walk through: before that one place dissolves into the next. */
  const walks = () => page.waitForFunction(() => 'worldsLive' in document.documentElement.dataset);
  /** Unrolls the floor plan by the plate. */
  const plan = async () => {
    await page.click('.worlds-bar .place');
    await page.waitForSelector('.worlds-plan.in');
  };
  /** The button a keyboard and a screen reader have beside the plate: what stands here, opened. */
  const act = () => page.textContent('.worlds-bar .act');
  const press = () => page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.worlds-bar .act')).click());
  const cdp = await context.newCDPSession(page);
  /** A finger put down and kept there. @param {number} x @param {number} y @param {number} ms */
  const hold = async (x, y, ms) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await outlast(page, ms).catch(() => {}); // what it opens may have come by then
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  return { context, page, errors, asked, api, at, ready, walks, plan, act, press, hold };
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


for (let n = 1; n <= 5; n++) test(`round ${n}`, opts, async () => {
  const { context, page, at, ready, walks } = await phone();
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('@')) console.log(`R${n} ${t}`); });
  await ready(); await at('desk'); await walks();
  await page.evaluate(() => {
    const say = (...a) => console.log('@', performance.now().toFixed(0), ...a);
    say('watching; at', document.documentElement.dataset.worldsAt, document.visibilityState);
    for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click'])
      for (const c of [true, false]) addEventListener(k, (e) => say(k, c ? 'going in' : 'coming out', e.target?.className ?? e.target?.nodeName, `x ${Math.round(e.clientX ?? 0)} y ${Math.round(e.clientY ?? 0)}`, `made at ${e.timeStamp.toFixed(0)}`, e.defaultPrevented ? 'prevented' : ''), c);
    new MutationObserver((l) => say('at was', l.map((r) => r.oldValue).join(','), 'now', document.documentElement.dataset.worldsAt, '|', document.querySelector('.worlds-bar .place')?.textContent)).observe(document.documentElement, { attributes: true, attributeOldValue: true, attributeFilter: ['data-worlds-at'] });
    let n = 0; const f = () => { n++; requestAnimationFrame(f); }; f(); setInterval(() => { say(`${n} frames in half a second`); n = 0; }, 500);
  });
  await page.touchscreen.tap(206, 330);
  await outlast(page, 4000);
  await context.close();
});
