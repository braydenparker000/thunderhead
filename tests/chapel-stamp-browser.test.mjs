// The wax-seal stamp by the open Book of Hours (frontend/chapel/stamp.js, hours.js, book.js), in Chromium at a Galaxy
// A-series screen, on the invented room of tests/fixtures/chapel-stand-in.mjs with an open book before the eye, taken
// for the book's reading still (its camera the eye's own), and an invented press: a sheet of two cells, the stamp at
// rest and the stamp pressing. The owner, 2026-12-15: "the send button should be a detailed stamp that you click on
// and wax stamps the page sending off your message". So: the stamp lies in sight only over the reading still, coming
// in softly; with nothing written a tap on it gives the writing line the keys; with words written it presses, and
// on the frame its die meets the page (not before) the words go, the phone gives a tap, and the seal is on the page
// where the line ends; the seal stays until other words are begun; the line's end presses it too; and with the book
// closed, or another view up, the stamp takes no taps.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { BOOK, blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';
import { outlast, until } from './fixtures/waits.mjs';

const { W, H, Y0, Z, SPREAD, STUBS } = BOOK;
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

// The invented press: the reading still's part it covers, where the stamp lies at rest (both in the still's pixels,
// 1080 × 2340), and its 36 frames: at rest, pressing (a larger part of the clip), lying back (another part).
const REST = [600, 1900, 1000, 2100];
const PRESS = {
  src: 'sprites/press.webp',
  size: [64, 32],
  fps: 30,
  decal: 19,
  rect: [500, 1600, 1060, 2300],
  rest: REST,
  frames: [...Array(6).fill(0), ...Array(24).fill(1), ...Array(6).fill(2)],
  cells: [
    [0, 0, 32, 32, ...REST.slice(0, 2), REST[2] - REST[0], REST[3] - REST[1]],
    [32, 0, 32, 32, 550, 1700, 500, 450],
    [0, 0, 32, 32, 560, 1880, 420, 240],
  ],
  seal: 'sprites/seal.webp',
};

test('the wax-seal stamp: it lies by the reading still, presses at a tap, and sends on the seal', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  // the phone's buzz, heard
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'vibrate', {
      value: (/** @type {number[]} */ p) => ((/** @type {any} */ (window).__buzz ||= []).push(p), true),
    });
  });
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const [path, body] of Object.entries(STUBS))
    await page.route(`${base}${path}`, (r) => r.fulfill({ contentType: 'text/javascript', body }));
  await blankPage(page, base);
  assert.equal((await page.evaluate(inventedRoom, { book: SPREAD })).mode, 'room');
  const drawn = await page.evaluate(() => /** @type {any} */ (window).__drawn);
  await page.waitForFunction((n) => /** @type {any} */ (window).__drawn > n, drawn);

  await page.evaluate(async ({ W, H, Y0, Z, PRESS }) => {
    const w = /** @type {any} */ (window);
    const chapel = w.__chapel;
    /** @type {string[]} */ const calls = [];
    /** @type {any[]} */ const texs = [];
    /** @type {Map<any, HTMLCanvasElement>} */ const fills = new Map();
    const surfaces = Object.create(chapel.surfaces);
    surfaces.canvasTexture = () => {
      const t = chapel.surfaces.canvasTexture();
      texs.push(t);
      return t;
    };
    surfaces.fill = (/** @type {any} */ t, /** @type {HTMLCanvasElement} */ c) => {
      fills.set(t, c);
      return chapel.surfaces.fill(t, c);
    };
    // the stamp's surface, kept to be read
    surfaces.add = (/** @type {any[]} */ ...a) => {
      const s = chapel.surfaces.add(...a);
      if (a[3]?.tick) w.__stamp = s;
      return s;
    };
    // the book's reading still is the eye's own view: its camera stands where the eye does and looks the same way
    w.__scene.stills = { R: [0, 1.5, 0, 0, 0, 0, 1, 84] };
    w.__scene.press = PRESS;
    w.__mode = 'still';
    const eye = {
      gl: chapel.gl,
      surfaces,
      toScreen: chapel.toScreen,
      changed: () => chapel.changed(),
      lean: (/** @type {number} */ v) => chapel.lean(v),
      get mode() {
        return w.__mode;
      },
      get still() {
        return 'R';
      },
    };
    // the press's sheet (its two cells: the stamp at rest, the stamp pressing) and the seal: red wax on nothing
    const picture = async (/** @type {number} */ cw, /** @type {number} */ ch, /** @type {(g: OffscreenCanvasRenderingContext2D) => void} */ paint) => {
      const c = new OffscreenCanvas(cw, ch);
      paint(/** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')));
      return c.convertToBlob({ type: 'image/png' });
    };
    const sheet = await picture(64, 32, (g) => {
      g.fillStyle = 'rgb(90,40,20)';
      g.fillRect(0, 0, 32, 32);
      g.fillStyle = 'rgb(200,160,60)';
      g.fillRect(32, 0, 32, 32);
    });
    const wax = await picture(64, 64, (g) => {
      g.fillStyle = 'rgb(170,30,25)';
      g.beginPath();
      g.arc(32, 32, 28, 0, Math.PI * 2);
      g.fill();
    });
    /** @type {string[]} */ const asked = [];
    const blob = async (/** @type {string} */ path) => (asked.push(path), path === PRESS.seal ? wax : sheet);
    const ask = document.createElement('form');
    ask.style.cssText = 'position:fixed;left:0;right:0;bottom:0;opacity:0;pointer-events:none';
    const q = document.createElement('textarea');
    ask.append(q);
    document.body.append(ask);
    ask.addEventListener('submit', (e) => {
      e.preventDefault();
      calls.push(`send ${q.value}`);
      w.__sentAt = performance.now();
      q.value = ''; // home's conversation takes the words
    });
    // when the last tap on the canvas came
    document.addEventListener('pointerup', () => (w.__tapAt = performance.now()), true);
    w.__open = true;
    const { createHours } = await import('/chapel/hours.js');
    const h = await createHours({
      chapel: eye,
      scene: w.__scene,
      canvas: /** @type {HTMLCanvasElement} */ (document.querySelector('canvas')),
      ask,
      q,
      open: () => w.__open,
      turn: (to) => calls.push(`turn ${to}`),
      thread: (id) => calls.push(`thread ${id}`),
      plain: () => calls.push('plain'),
      room: () => calls.push('room'),
      blob,
    });
    h.opened();
    const { SEAL } = await import('/chapel/book.js');
    Object.assign(w, { __calls: calls, __hours: h, __q: q, __asked: asked, __seal: SEAL, __page: (/** @type {number} */ i) => fills.get(texs[i]) });
    w.__at = (/** @type {number} */ x, /** @type {number} */ y) => {
      const p = chapel.toScreen([(x / 1400) * W, Y0 + (1 - y / 1960) * H, Z]);
      const r = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas')).getBoundingClientRect();
      return [r.left + p.x, r.top + p.y];
    };
  }, { W, H, Y0, Z, PRESS });
  const calls = () => page.evaluate(() => /** @type {any} */ (window).__calls.join(' | '));
  const focused = () => page.evaluate(() => document.activeElement === /** @type {any} */ (window).__q);
  const stamp = () => page.evaluate(() => {
    const s = /** @type {any} */ (window).__stamp;
    return s && { show: s.show, opacity: s.opacity, crop: [...s.crop], cell: [...s.cell] };
  });
  // the stamp at rest, on the screen: where the still's pixels are shown there (the picture cover-fitted: on a phone
  // narrower than the picture its sides are cut)
  const [sx, sy] = [412 / 915 / (1080 / 2340), 1];
  const onScreen = (/** @type {number} */ x, /** @type {number} */ y) => [206 + (x / 1080 - 0.5) * (412 / sx), 457.5 + (y / 2340 - 0.5) * (915 / sy)];
  const [rx, ry] = onScreen((REST[0] + REST[2]) / 2, (REST[1] + REST[3]) / 2);
  /** Red ink on this day's page where the seal goes (page units). */
  const sealInk = () =>
    page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const c = w.__page(1);
      const k = c.width / 1400;
      const { x, y, d } = w.__seal;
      const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
      const data = g.getImageData(Math.round((x - d / 2) * k), Math.round((y - d / 2) * k), Math.round(d * k), Math.round(d * k)).data;
      let n = 0;
      for (let p = 0; p < data.length; p += 4) if (data[p + 3] > 90 && data[p] > data[p + 1] + 50) n++;
      return n;
    });

  // it comes from the release, and lies in sight over the reading still, coming in softly
  await page.waitForFunction(() => /** @type {any} */ (window).__stamp?.opacity === 1);
  assert.deepEqual(await page.evaluate(() => /** @type {any} */ (window).__asked.sort()), ['sprites/press.webp', 'sprites/seal.webp']);
  const rest = await stamp();
  assert.ok(rest?.show);
  assert.deepEqual(rest?.cell, [0, 0, 0.5, 1], 'at rest, its first cell');
  // the line's end has no seal drawn on it now: the stamp makes the seal
  await page.waitForFunction(() => Boolean(/** @type {any} */ (window).__page(1)));
  await until(async () => (await sealInk()) === 0, { message: "the seal drawn at the line's end never went" });

  // nothing written: a tap on the stamp gives the writing line the keys, and nothing goes
  await page.touchscreen.tap(rx, ry);
  await page.waitForFunction(() => document.activeElement === /** @type {any} */ (window).__q);
  assert.equal(await calls(), '');

  // words written: the stamp presses, and the words go on the frame its die meets the page, not before
  await page.keyboard.type('Ring the evening bell');
  await page.waitForFunction(() => /** @type {any} */ (window).__q.value === 'Ring the evening bell');
  await page.touchscreen.tap(rx, ry);
  await page.waitForFunction(() => /** @type {any} */ (window).__stamp.cell[0] === 0.5);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.includes('send Ring the evening bell'));
  const waited = await page.evaluate(() => /** @type {any} */ (window).__sentAt - /** @type {any} */ (window).__tapAt);
  assert.ok(waited >= 600, `the words go as the seal is made (${Math.round(waited)} ms after the tap)`);
  assert.deepEqual(await page.evaluate(() => /** @type {any} */ (window).__buzz), [[10]], 'the phone gives one tap at the seal');
  assert.ok(await focused(), 'the keys stay where they were');
  // the seal is on the page where the line ends; the stamp lies back, and is at rest
  await page.waitForFunction(() => {
    const w = /** @type {any} */ (window);
    return w.__stamp.cell[0] === 0 && w.__stamp.crop[0] === (600 - 500) / 560;
  });
  assert.ok((await sealInk()) > 200, 'the seal is on the page');

  // it stays while the line is empty, and goes once other words are begun
  await page.keyboard.type('Then');
  await page.waitForFunction(async () => {
    const w = /** @type {any} */ (window);
    const c = w.__page(1);
    const k = c.width / 1400;
    const { x, y, d } = w.__seal;
    const data = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(Math.round((x - d / 2) * k), Math.round((y - d / 2) * k), Math.round(d * k), Math.round(d * k)).data;
    for (let p = 0; p < data.length; p += 4) if (data[p + 3] > 90 && data[p] > data[p + 1] + 50) return false;
    return true;
  });

  // the line's end, where the seal goes, presses the stamp too
  const [ex, ey] = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    return w.__at(w.__seal.x, w.__seal.y);
  });
  await page.touchscreen.tap(ex, ey);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.includes('send Then'));
  await page.waitForFunction(() => /** @type {any} */ (window).__stamp.crop[0] === (600 - 500) / 560);

  // the attach button on the page foot remains clickable while the 3D stamp is lying active
  const [ax, ay] = await page.evaluate(() => /** @type {any} */ (window).__at(165, 1785));
  await page.touchscreen.tap(ax, ay);
  await page.waitForSelector('.chapel-attach');
  await page.click('.chapel-attach .ca-close');
  await page.waitForFunction(() => !document.querySelector('.chapel-attach'));

  // another view up (a move, the room): the stamp is out of sight and takes no taps; nor with the book closed
  await page.keyboard.type('Not yet');
  await page.evaluate(() => {
    /** @type {any} */ (window).__mode = 'move';
  });
  await page.waitForFunction(() => /** @type {any} */ (window).__stamp.show === false);
  const before = await calls();
  await page.touchscreen.tap(rx, ry);
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__mode = 'still';
    w.__open = false;
  });
  await page.touchscreen.tap(rx, ry);
  await outlast(page, 900);
  assert.equal(await calls(), before, 'out of sight, or with the book closed, the stamp sends nothing');
  assert.deepEqual(errors, []);
  await context.close();
});
