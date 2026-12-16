// The Book of Hours open in Evening Chapel (frontend/chapel/hours.js, book.js, bookview.js), in Chromium at a Galaxy
// A-series screen, on the invented room of tests/fixtures/chapel-stand-in.mjs with an open book laid before the eye,
// and home's conversation, the Briefing and the Table stood in for. The owner, 2026-12-15: "it should have the chat
// box be on the actual paper not hovering above it", and "the weird navbar should go away". So: a tap on the
// writing line takes the keys and the eye leans to the line; what is typed is written on the page with the pen where
// the owner writes (and no pen once they stop); the seal sends; a tap elsewhere on the page lets the keys go; the red
// note in the page's corner shows the plain page; the catchword at the foot of the Briefing and of the Table goes
// back to this day; a closed book takes no taps. And 2026-12-16, "add a button to leave the book view and also get
// rid of the glass thinking card that comes up over the book": the note at the top of every page, a hand drawn
// pointing back, leads to the room; the mind's working card is hidden while the book is open.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';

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

// The open book: two pages side by side (the left one u 0 to 0.5 of the spread, the right one 0.5 to 1), 0.25 by
// 0.35 m each, 0.72 m before the eye and a little below it; uv (0, 0) is a page's lower outer corner, as the scene's.
const W = 0.25;
const H = 0.35;
const Y0 = 1.3;
const Z = -0.75;
const SPREAD = {
  pos: [
    [-W, Y0, Z],
    [0, Y0, Z],
    [0, Y0 + H, Z],
    [-W, Y0 + H, Z],
    [W, Y0, Z],
    [W, Y0 + H, Z],
  ],
  uv: [
    [0, 0],
    [0.5, 0],
    [0.5, 1],
    [0, 1],
    [1, 0],
    [1, 1],
  ],
  idx: [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2],
};

// What hours.js asks of home, stood in: an empty conversation, no Briefing kept and none to be had, no Table.
const STUBS = {
  '/th/chat/index.js': 'export const current = { shown: [] };',
  '/th/chat/model.js': 'export const waitingFor = () => null;',
  '/th/pref.js': "export const pref = () => '24';",
  '/th/idb.js': 'export const kv = () => ({ get: async () => null });',
  '/th/client.js':
    "export const api = { call: async () => { throw new Error('offline'); } };\nexport const signedIn = async (f) => f('t');",
  '/th/convos/data.js':
    'export const list = { threads: new Map(), at: Date.now() };\nexport const fromCache = async () => false;\nexport const refresh = async () => {};',
  '/th/convos/model.js': "export const titleOf = (t) => t.title ?? '';",
};

test('the open book: it is written on, its seal sends, and its notes lead to the plain page and back to this day', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const [path, body] of Object.entries(STUBS))
    await page.route(`${base}${path}`, (r) => r.fulfill({ contentType: 'text/javascript', body }));
  await blankPage(page, base);
  assert.equal((await page.evaluate(inventedRoom, { book: SPREAD })).mode, 'room');
  const drawn = await page.evaluate(() => /** @type {any} */ (window).__drawn);
  await page.waitForFunction((n) => /** @type {any} */ (window).__drawn > n, drawn);

  await page.evaluate(async ({ W, H, Y0, Z }) => {
    const w = /** @type {any} */ (window);
    const chapel = w.__chapel;
    /** @type {string[]} */ const calls = [];
    // the book's three pages' canvases, as they go up: the left page, this day's, the Table's (their textures in the
    // order they are made)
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
    const eye = {
      surfaces,
      toScreen: chapel.toScreen,
      changed: () => chapel.changed(),
      lean: (/** @type {number} */ v) => {
        if (calls.at(-1) !== `lean ${v}`) calls.push(`lean ${v}`);
        chapel.lean(v);
      },
    };
    // home's ask bar, unseen at the foot of a page that does not scroll, as it rests under the open book
    const ask = document.createElement('form');
    ask.style.cssText = 'position:fixed;left:0;right:0;bottom:0;opacity:0;pointer-events:none';
    const q = document.createElement('textarea');
    ask.append(q);
    document.body.append(ask);
    ask.addEventListener('submit', (e) => {
      e.preventDefault();
      calls.push(`send ${q.value}`);
    });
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
    });
    h.opened();
    Object.assign(w, { __calls: calls, __hours: h, __q: q, __page: (/** @type {number} */ i) => fills.get(texs[i]) });
    // where a point of a page (page units, y down from its head) is on the screen
    w.__at = (/** @type {'verso' | 'recto'} */ side, /** @type {number} */ x, /** @type {number} */ y) => {
      const p = chapel.toScreen([(side === 'verso' ? -W : 0) + (x / 1400) * W, Y0 + (1 - y / 1960) * H, Z]);
      const r = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas')).getBoundingClientRect();
      return [r.left + p.x, r.top + p.y];
    };
  }, { W, H, Y0, Z });
  const calls = () => page.evaluate(() => /** @type {any} */ (window).__calls.join(' | '));
  const tap = async (/** @type {'verso' | 'recto'} */ side, /** @type {number} */ x, /** @type {number} */ y) => {
    const [sx, sy] = await page.evaluate(([s, px, py]) => /** @type {any} */ (window).__at(s, px, py), /** @type {const} */ ([side, x, y]));
    await page.touchscreen.tap(sx, sy);
  };
  const focused = () => page.evaluate(() => document.activeElement === /** @type {any} */ (window).__q);
  /** Ink on a page's canvas inside a box (page units): `red`, or `blue` (the asker's blue-black); the rightmost column
   * (page units) with any. @param {number} i the page @param {'red' | 'blue'} ink @param {number[]} box */
  const ink = (i, ink, box) =>
    page.evaluate(
      ([i, ink, [x0, y0, x1, y1]]) => {
        const c = /** @type {any} */ (window).__page(i);
        const k = c.width / 1400;
        const [X0, Y0, X1, Y1] = [x0, y0, x1, y1].map((v) => Math.round(v * k));
        const d = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(X0, Y0, X1 - X0, Y1 - Y0).data;
        let n = 0;
        let right = -1;
        for (let p = 0; p < d.length; p += 4) {
          const [r, g, b, a] = [d[p], d[p + 1], d[p + 2], d[p + 3]];
          if (a < 90) continue;
          if (ink === 'red' ? r > g + 50 : b >= r + 8 && r < 150) {
            n++;
            right = Math.max(right, ((p / 4) % (X1 - X0)) / k + x0);
          }
        }
        return { n, right };
      },
      /** @type {const} */ ([i, ink, box]),
    );
  const LINE = [130, 1800, 870, 1872]; // the writing line's band, to the seal
  // this day's page as the book's own hand draws it with a draft and the pen (caret -1: no pen), on a canvas of the
  // page's size; and the rightmost blue-black ink of it in a box (page units)
  await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { drawChat } = await import('/chapel/book.js');
    w.__ref = (/** @type {string} */ draft, /** @type {number} */ caret) => {
      const live = w.__page(1);
      const c = document.createElement('canvas');
      c.width = live.width;
      c.height = live.height;
      drawChat(/** @type {CanvasRenderingContext2D} */ (c.getContext('2d')), { date: new Date(), items: [], draft, caret });
      return c;
    };
    w.__box = (/** @type {HTMLCanvasElement} */ c, /** @type {number[]} */ [x0, y0, x1, y1]) => {
      const k = c.width / 1400;
      const [X0, Y0, X1, Y1] = [x0, y0, x1, y1].map((v) => Math.round(v * k));
      return { d: /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(X0, Y0, X1 - X0, Y1 - Y0).data, k, cols: X1 - X0 };
    };
    w.__right = (/** @type {string} */ draft, /** @type {number} */ caret, /** @type {number[]} */ box) => {
      const { d, k, cols } = w.__box(w.__ref(draft, caret), box);
      let r = -1;
      for (let p = 0; p < d.length; p += 4)
        if (d[p + 3] >= 90 && d[p + 2] >= d[p] + 8 && d[p] < 150) r = Math.max(r, ((p / 4) % cols) / k + box[0]);
      return r;
    };
  });
  /** Waits until this day's page shows the writing line as the book's hand draws `draft` with the pen at `caret`.
   * @param {string} draft @param {number} caret */
  const shows = (draft, caret) =>
    page.waitForFunction(
      ([draft, caret, box]) => {
        const w = /** @type {any} */ (window);
        const a = w.__box(w.__page(1), box).d;
        const b = w.__box(w.__ref(draft, caret), box).d;
        return a.length === b.length && a.every((v, i) => v === b[i]);
      },
      /** @type {const} */ ([draft, caret, LINE]),
    );

  // this day's page: the note to the plain page in red in its corner; the line waits ("Write here…", in pencil)
  await page.waitForFunction(() => Boolean(/** @type {any} */ (window).__page(1)));
  assert.ok((await ink(1, 'red', [700, 30, 960, 96])).n > 40, 'the plain page is noted in red in the corner');
  assert.equal((await ink(1, 'blue', LINE)).n, 0, 'nothing written yet');

  // a tap on the writing line takes the keys, and the eye leans to it
  await tap('recto', 400, 1850);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.includes('lean 1'));
  assert.ok(await focused(), 'the line has the keys');
  await page.keyboard.type('Light the lamps');
  await page.waitForFunction(() => /** @type {any} */ (window).__q.value === 'Light the lamps');
  // written on the page as the book's hand writes it, with the pen after the last word
  await shows('Light the lamps', 15);
  const pen = await page.evaluate(([b]) => /** @type {any} */ (window).__right('Light the lamps', 15, b), [LINE]);
  const bare = await page.evaluate(([b]) => /** @type {any} */ (window).__right('Light the lamps', -1, b), [LINE]);
  assert.ok(bare > 400 && pen > bare + 3, `the pen stands after the words (${bare}, ${pen})`);
  // moved to the start, the pen stands there
  await page.evaluate(() => /** @type {any} */ (window).__q.setSelectionRange(0, 0));
  await shows('Light the lamps', 0);

  // the seal sends (the keys stay); a tap elsewhere on the page lets them go and the eye comes back
  await tap('recto', 915, 1836);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.includes('send Light the lamps'));
  assert.ok(await focused(), 'the seal leaves the keys where they are');
  await tap('recto', 500, 900);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'lean 0');
  assert.ok(!(await focused()), 'a tap on the page lets the keys go');
  // the words stay on the line, without the pen
  await shows('Light the lamps', -1);

  // the note in the corner shows the plain page
  await tap('recto', 900, 62);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'plain');
  // the note in the other corner, its hand pointing back, leads to the room
  assert.ok((await ink(1, 'red', [92, 30, 420, 96])).n > 40, 'the way to the room is noted in red at the top');
  await tap('recto', 200, 64);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'room');

  // the Briefing's catchword, at its foot by the gutter, goes back to this day; elsewhere on it, nothing
  await page.evaluate(() => /** @type {any} */ (window).__hours.at('L'));
  await page.waitForFunction(() => Boolean(/** @type {any} */ (window).__page(0)));
  assert.ok((await ink(0, 'red', [990, 1840, 1310, 1920])).n > 40, 'the catchword is written at the foot');
  const before = await calls();
  await tap('verso', 800, 900);
  await tap('verso', 1220, 1890);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'turn R');
  assert.equal(await calls(), `${before} | turn R`, 'only the catchword turns the page');
  // the Briefing has the way to the room at its top too
  await page.evaluate(() => /** @type {any} */ (window).__hours.at('L'));
  assert.ok((await ink(0, 'red', [445, 30, 780, 96])).n > 40, 'the Briefing notes the way to the room');
  await tap('verso', 560, 64);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'room');

  // the Table's, under the leaf, likewise
  await page.evaluate(() => {
    const h = /** @type {any} */ (window).__hours;
    h.view.leaf(0.9);
    h.at('T');
  });
  await page.waitForFunction(() => Boolean(/** @type {any} */ (window).__page(2)));
  assert.ok((await ink(2, 'red', [640, 1840, 960, 1920])).n > 40, 'the Table\'s catchword is written at its foot');
  await tap('recto', 880, 1890);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'turn R');
  assert.ok((await ink(2, 'red', [92, 30, 420, 96])).n > 40, 'the Table notes the way to the room');
  await tap('recto', 200, 64);
  await page.waitForFunction(() => /** @type {any} */ (window).__calls.at(-1) === 'room');

  // a closed book (or the plain page over it) takes no taps
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__hours.view.leaf(-1);
    w.__hours.at('R');
    w.__open = false;
  });
  const closed = await calls();
  await tap('recto', 400, 1850);
  await tap('recto', 900, 62);
  await tap('recto', 915, 1836);
  await tap('recto', 200, 64);
  assert.equal(await calls(), closed);
  assert.ok(!(await focused()));

  // the glass card of the mind at work stays out of the open book; the plain page, and a past conversation, show it
  const rule = readFileSync(new URL('../frontend/chapel/home.css', import.meta.url), 'utf8')
    .split('\n')
    .find((l) => l.includes('#working{'));
  assert.ok(rule, "home.css has the working card's rule");
  const seen = await page.evaluate((css) => {
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    const home = Object.assign(document.createElement('div'), { id: 'home' });
    const card = Object.assign(document.createElement('div'), { id: 'working', className: 'dock' });
    home.append(card);
    document.body.append(home);
    const vis = () => getComputedStyle(card).visibility;
    root.dataset.chapelUi = 'book';
    const book = vis();
    root.dataset.chapelPlain = '';
    const plain = vis();
    delete root.dataset.chapelPlain;
    home.classList.add('pastview');
    const past = vis();
    home.classList.remove('pastview');
    root.dataset.chapelUi = 'room';
    return { book, plain, past, room: vis() };
  }, rule);
  assert.deepEqual(seen, { book: 'hidden', plain: 'visible', past: 'visible', room: 'visible' });
  assert.deepEqual(errors, []);
  await context.close();
});
