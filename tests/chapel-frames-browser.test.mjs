// The chapel's frame loop in Chromium at a Galaxy A-series screen (412×915 CSS pixels, density 2.625): an invented
// room (six blank faces, no flames, nothing to tap) drawn through a WebGL2 stand-in that draws nothing and counts
// the frames it is asked for. The loop never has more than one of its animation frames asked for at once: still,
// through a drag and its glide, and while a held phone trembles. Until 2026-12-15 each frame that moved asked for
// two (one from busy() while stepping, one at its end), so the frames doubled every frame while the phone was held,
// until the page did nothing but draw (tens of thousands of frames a second on this stand-in; on the phone, a
// page that hardly answered). The canvas is at most twice the CSS pixels, whatever the phone's own density.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';
import { outlast, timing } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (an invented room)' };
/** @type {any} */ let server;
/** @type {import('playwright').Browser} */ let browser;
let base = '';
before(async () => {
  if (live) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** The frames drawn so far, and the most of the loop's frames ever asked for at once. @param {import('playwright').Page} page */
const counts = (page) => page.evaluate(() => ({ drawn: /** @type {any} */ (window).__drawn, most: /** @type {any} */ (window).__most }));

test('one animation frame asked for at a time, still, through a drag and its glide, and while the phone is held', opts, async () => {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  const room = await page.evaluate(inventedRoom, {});
  assert.equal(room.mode, 'room');
  // the phone's 2.625 drawn at 2: 824 × 1830, not 1082 × 2402
  assert.deepEqual([room.width, room.height], [Math.round(room.css[0] * 2), Math.round(room.css[1] * 2)]);

  // still: the half second of motion after the start, then a second of the candles alone, on the page's own timers
  await outlast(page, 600);
  const s0 = await counts(page);
  await outlast(page, 1000);
  const s1 = await counts(page);
  assert.ok(s1.drawn > s0.drawn, 'a still room still draws its candles');
  timing(s1.drawn - s0.drawn <= 30, `still: ${s1.drawn - s0.drawn} frames drawn in a second (the candles' 24)`);

  // held, the room at rest: a second and a half of a hand's tremor (about 0.3° around 50° of pitch, 60 readings a
  // second); the readings' own pace is the input
  const h0 = await counts(page);
  await page.evaluate(
    (ms) =>
      new Promise((done) => {
        const t0 = performance.now();
        const id = setInterval(() => {
          const s = (performance.now() - t0) / 1000;
          const beta = 50 + 0.3 * Math.sin(s * 9.1) + 0.1 * Math.sin(s * 23);
          const gamma = 0.3 * Math.sin(s * 7.3);
          window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }));
          if (performance.now() - t0 < ms) return;
          clearInterval(id);
          done(undefined);
        }, 16);
      }),
    1500,
  );
  const h1 = await counts(page);
  timing(h1.drawn - h0.drawn <= 45, `held: ${h1.drawn - h0.drawn} frames drawn in 1.5 s (the candles' 24 a second)`);

  // a drag across the room and let go: the view glides on and slows (for about two seconds), drawn as it moves
  await page.mouse.move(120, 450);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(120 + i * 25, 450);
  await page.mouse.up();
  const g0 = await counts(page);
  await outlast(page, 1500);
  const g1 = await counts(page);
  assert.ok(g1.drawn > g0.drawn, 'the glide is drawn');
  timing(g1.drawn - g0.drawn <= 100, `drag and glide: ${g1.drawn - g0.drawn} frames drawn in 1.5 s (60 a second at most)`);

  assert.equal(g1.most, 1, 'never more than one of the frame loop’s animation frames asked for at once');
  assert.deepEqual(errors, []);
  await context.close();
});
