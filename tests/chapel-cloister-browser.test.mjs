// The cloister's board (frontend/chapel/cloister.js), in Chromium at a Galaxy A-series screen, on the invented room of
// tests/fixtures/chapel-stand-in.mjs with an invented board before the eye (0.49 by 1.2 m, 0.75 m away), taken for the
// cloister's still (its camera the eye's own). The owner, 2026-12-15: "make the cloiste or menu a stylized live
// element like the book is that you walk up to when you open the doors, which has all the same options and the
// normal menu and settings"; 2026-12-16: "A is the most usable and 3 has the best design". So: the board's ink is in
// sight only at the cloister's still and late on the walk to it (never from the room, where the doors are shut); its
// rows do what the menu's do (Now, Every conversation, Search everything; its foot: the chapel and the plain menu);
// each of Settings' headings opens its leaf with that heading's pages, which open as Settings' pages; Look's leaf
// sets the text size and the still background as Settings does; a finger on a row washes it; while something is
// over the board it takes no taps; and once the eye has been away from it a while, its paper and picture are let go
// and painted afresh on the next walk up.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';
import { outlast, until } from './fixtures/waits.mjs';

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

// The invented board: its quad 0.49 by 1.2 m, its middle at the eye's height, 0.75 m before it; uv (0, 0) its lower
// left corner, so the canvas's top left is at uv (0, 1), as the scene's.
const BW = 0.49;
const BH = 1.2;
const Z = -0.75;
const QUAD = {
  pos: [
    [-BW / 2, 1.5 - BH / 2, Z],
    [BW / 2, 1.5 - BH / 2, Z],
    [BW / 2, 1.5 + BH / 2, Z],
    [-BW / 2, 1.5 + BH / 2, Z],
  ],
  uv: [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
  idx: [0, 1, 2, 0, 2, 3],
  canvas: [980, 2400],
};

test('the cloister board: in sight at its still, its rows and leaves do what the menu and Settings do', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  assert.equal((await page.evaluate(inventedRoom, { cloister: QUAD })).mode, 'room');
  const drawn = await page.evaluate(() => /** @type {any} */ (window).__drawn);
  await page.waitForFunction((n) => /** @type {any} */ (window).__drawn > n, drawn);

  await page.evaluate(async ({ BW, BH, Z }) => {
    const w = /** @type {any} */ (window);
    const chapel = w.__chapel;
    // the board's surface, kept to be read
    const surfaces = Object.create(chapel.surfaces);
    surfaces.add = (/** @type {any[]} */ ...a) => {
      const s = chapel.surfaces.add(...a);
      w.__board = s;
      return s;
    };
    // the cloister's still is the eye's own view; the test says where the eye is (the room, the walk, the still)
    w.__scene.moves = { cloister: { still: 'cloister', frames: 90 } };
    w.__mode = 'room';
    w.__film = null;
    w.__here = true;
    // the textures let go, and the last picture the board sent up (and how many it has)
    const deleted = new Set();
    w.__deleted = deleted;
    const gl = new Proxy(chapel.gl, {
      get(t, k) {
        const v = t[k];
        if (k === 'deleteTexture') return (/** @type {any} */ x) => (deleted.add(x), v.call(t, x));
        if (k === 'texSubImage2D' || k === 'texImage2D')
          return (/** @type {any[]} */ ...a) => {
            const c = a[a.length - 1];
            if (c instanceof HTMLCanvasElement) {
              w.__paper = c;
              w.__boardFills = (w.__boardFills ?? 0) + 1;
            }
            return v.apply(t, a);
          };
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    // the wait before the paper is let go, held here to be run at once (the test waits for no clock)
    const { KEEP_MS } = await import('/chapel/cloister.js');
    /** @type {Map<number, () => void>} */ const keep = new Map();
    const later = window.setTimeout;
    const cancel = window.clearTimeout;
    let n = 1e9;
    window.setTimeout = /** @type {any} */ ((/** @type {() => void} */ f, /** @type {number} */ ms, /** @type {any[]} */ ...a) => {
      if (ms !== KEEP_MS) return later(f, ms, ...a);
      keep.set(++n, f);
      return n;
    });
    window.clearTimeout = (/** @type {number | undefined} */ id) => {
      if (!keep.delete(/** @type {number} */ (id))) cancel(id);
    };
    w.__keep = keep;
    const eye = {
      gl,
      surfaces,
      toScreen: chapel.toScreen,
      changed: () => chapel.changed(),
      get mode() {
        return w.__mode;
      },
      get still() {
        return w.__mode === 'still' ? 'cloister' : null;
      },
      get film() {
        return w.__film;
      },
    };
    // the roundels' sheet: nine cells, each a disc of its own red
    const c = new OffscreenCanvas(9 * 16, 16);
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 9 * 16, 16);
    for (let i = 0; i < 9; i++) {
      g.fillStyle = `rgb(${200 - i * 10},40,30)`;
      g.beginPath();
      g.arc(i * 16 + 8, 8, 7, 0, Math.PI * 2);
      g.fill();
    }
    const sheet = await c.convertToBlob({ type: 'image/png' });
    /** @type {string[]} */ const asked = [];
    /** @type {any[]} */ const acts = [];
    w.__acts = acts;
    w.__asked = asked;
    w.__drawnCount = 0;
    const { createCloister } = await import('/chapel/cloister.js');
    const board = createCloister({
      chapel: eye,
      scene: w.__scene,
      canvas: /** @type {HTMLCanvasElement} */ (document.querySelector('canvas')),
      blob: async (/** @type {string} */ p) => (asked.push(p), sheet),
      here: () => w.__here,
      // as home: "‹ Settings" is Back, which shows the rest
      act: (/** @type {any} */ go) => {
        acts.push(go);
        if (go.kind === 'rest') board?.show(null);
      },
      drawn: () => w.__drawnCount++,
    });
    w.__cloister = board;
    // a point of the board (its units: 980 by 2400 from the top left) on the screen
    w.__at = (/** @type {number} */ x, /** @type {number} */ y) => {
      const p = chapel.toScreen([-BW / 2 + (x / 980) * BW, 1.5 + BH / 2 - (y / 2400) * BH, Z]);
      const r = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas')).getBoundingClientRect();
      return [r.left + p.x, r.top + p.y];
    };
  }, { BW, BH, Z });

  const board = () =>
    page.evaluate(() => {
      const w = /** @type {any} */ (window);
      return { show: w.__board.show, opacity: w.__board.opacity, leaf: w.__cloister.leaf, places: w.__cloister.places.map((/** @type {any} */ p) => p.label) };
    });
  const acts = () => page.evaluate(() => /** @type {any} */ (window).__acts.map((/** @type {any} */ a) => JSON.stringify(a)));
  /** Taps a point of the board. @param {number} x @param {number} y */
  const tap = async (x, y) => {
    const [sx, sy] = await page.evaluate(([x, y]) => /** @type {any} */ (window).__at(x, y), [x, y]);
    await page.touchscreen.tap(sx, sy);
  };
  /** Ink on the board's picture in a part of it (board units): how many pixels are darker than `under` (of 765, the
   * paper's white; a wash under a finger is faint). */
  const ink = (/** @type {number[]} */ r, under = 600) =>
    page.evaluate(([r, under]) => {
      const c = /** @type {HTMLCanvasElement} */ (/** @type {any} */ (window).__paper);
      const k = c.width / 980;
      const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
      const d = g.getImageData(Math.round(r[0] * k), Math.round(r[1] * k), Math.round((r[2] - r[0]) * k), Math.round((r[3] - r[1]) * k)).data;
      let n = 0;
      for (let p = 0; p < d.length; p += 4) if (d[p] + d[p + 1] + d[p + 2] < under) n++;
      return n;
    }, /** @type {[number[], number]} */ ([r, under]));
  /** The eye goes (the room, the walk at a frame, the still): the renderer is asked for a frame, as a move does.
   * @param {string} mode @param {number | null} [frame] */
  const eyeAt = (mode, frame = null) =>
    page.evaluate(([mode, frame]) => {
      const w = /** @type {any} */ (window);
      w.__mode = mode;
      w.__film = frame === null ? null : { name: 'cloister', frame, frames: 90 };
      w.__chapel.changed();
    }, /** @type {[string, number | null]} */ ([mode, frame]));

  // from the room the board is out of sight (the doors are shut), and nothing is drawn for it
  await outlast(page, 300);
  assert.equal((await board()).show, false, 'not in sight from the room');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__boardFills ?? 0), 0, 'nothing drawn for it yet');
  // on the walk none while it looks aside (to frame 62 of 90); late on it the ink comes
  await eyeAt('move', 55);
  await outlast(page, 200);
  assert.equal((await board()).show, false, 'not yet, while the walk looks aside');
  await eyeAt('move', 72);
  await until(async () => (await board()).show, { message: 'the ink comes late on the walk' });
  const mid = (await board()).opacity;
  assert.ok(mid > 0.2 && mid < 0.95, `part way in at frame 72 (${mid})`);
  // at the still it is whole, its roundels from the release
  await eyeAt('still');
  await until(async () => (await board()).opacity === 1, { message: 'whole at the still' });
  assert.deepEqual(await page.evaluate(() => /** @type {any} */ (window).__asked), ['sprites/roundels.webp']);
  await until(async () => (await board()).places.includes('Search everything'), { message: 'its places drawn' });
  assert.deepEqual((await board()).places, [
    'Now',
    'Every conversation',
    'Search everything',
    'Look',
    'Home and gestures',
    'Apps',
    'The mind',
    'Account and data',
    'About',
    'The chapel',
    'Plain menu',
  ]);
  assert.ok((await ink([150, 70, 830, 190])) > 2000, 'the rubric "Conversations" is written');
  assert.ok((await ink([90, 1290, 190, 1390])) > 2000, "a heading's roundel is painted");

  // a finger on a row washes it, and lifting it does what the row does: the menu's search
  const [sx, sy] = await page.evaluate(() => /** @type {any} */ (window).__at(600, 690));
  const empty = await ink([560, 650, 900, 700], 750);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await until(async () => (await ink([560, 650, 900, 700], 750)) > empty + 1000, { message: 'the row washed under the finger' });
  await page.mouse.up();
  await until(async () => (await acts()).length === 1, { message: 'the tap did what the row does' });
  assert.deepEqual(await acts(), ['{"kind":"search"}']);
  await until(async () => (await ink([560, 650, 900, 700], 750)) <= empty, { message: 'the wash goes with the finger' });
  // Now, and Every conversation
  await tap(500, 328);
  await tap(500, 532);
  await until(async () => (await acts()).length === 3);
  assert.deepEqual((await acts()).slice(1), ['{"kind":"now"}', '{"kind":"every"}']);

  // Look opens its leaf: its controls, as Settings › Look has them in this look
  await tap(500, 1134);
  await until(async () => (await board()).places.includes('More appearance'), { message: "Look's leaf drawn" });
  assert.equal((await board()).leaf, 'look');
  assert.deepEqual((await acts()).at(-1), '{"kind":"leaf","leaf":"look"}');
  await until(async () => (await board()).opacity === 1, { message: 'its ink whole again' });
  assert.deepEqual((await board()).places, [
    'Back to Settings',
    'Text size: Smaller',
    'Text size: Default',
    'Text size: Larger',
    'Still background: off',
    'More appearance',
    'The chapel',
    'Plain menu',
  ]);
  // the text size: Larger, then Default again, kept on this phone as Settings keeps it
  await tap(770, 580);
  await until(() => page.evaluate(() => document.documentElement.dataset.text === 'l'), { message: 'Larger chosen' });
  assert.equal(await page.evaluate(() => localStorage.getItem('th-text')), 'l');
  await until(async () => (await board()).places.includes('Text size: Larger'));
  await tap(498, 580);
  await until(() => page.evaluate(() => document.documentElement.dataset.text === undefined), { message: 'Default chosen' });
  assert.equal(await page.evaluate(() => localStorage.getItem('th-text')), null);
  // the still background, on and off
  await tap(500, 730);
  await until(() => page.evaluate(() => 'still' in document.documentElement.dataset), { message: 'the switch on' });
  assert.equal(await page.evaluate(() => localStorage.getItem('th-still')), '1');
  await until(async () => (await board()).places.includes('Still background: on'), { message: 'drawn on' });
  await tap(500, 730);
  await until(() => page.evaluate(() => !('still' in document.documentElement.dataset)), { message: 'the switch off' });
  assert.equal(await page.evaluate(() => localStorage.getItem('th-still')), null);
  // the rest of Appearance opens as Settings' page; "‹ Settings" goes back to the rest
  await tap(500, 934);
  await until(async () => (await acts()).at(-1) === '{"kind":"page","page":"appearance"}', { message: 'More appearance' });
  await tap(200, 110);
  await until(async () => (await board()).places.includes('Search everything'), { message: 'back at the rest' });
  assert.equal((await board()).leaf, null);

  // Account and data: its pages, each a page of Settings; About has Settings' own Check for update
  await until(async () => (await board()).opacity === 1);
  await tap(500, 1950);
  await until(async () => (await board()).places.includes('Recently deleted'), { message: "Account and data's leaf" });
  await until(async () => (await board()).opacity === 1);
  const rows = (await board()).places;
  assert.deepEqual(rows.slice(1, -2), ['Password', 'Devices', 'Agents', 'Privacy and data', 'Data use', 'On this phone', 'Export', 'Recently deleted', 'Files for the workshop']);
  // the eighth row of nine, from 424 to 2250
  const row = (2250 - 424) / 9;
  await tap(400, 424 + row * 7.5);
  await until(async () => (await acts()).at(-1) === '{"kind":"page","page":"deleted"}', { message: 'Recently deleted opens' });
  await tap(200, 110);
  await until(async () => (await board()).leaf === null);
  await until(async () => (await board()).opacity === 1 && (await board()).places.includes('About'));
  await tap(500, 2154);
  await until(async () => (await board()).places.includes('Check for update'), { message: "About's leaf" });
  await until(async () => (await board()).opacity === 1);
  await tap(400, 424 + 204 * 2.5);
  await until(async () => (await acts()).at(-1) === '{"kind":"page","page":"settings","focus":"update"}', { message: 'Check for update' });

  // the foot: the chapel, and the plain menu; each takes a finger on the rail under the vellum too
  await tap(200, 2320);
  await tap(820, 2320);
  await until(async () => (await acts()).length >= 2 && (await acts()).slice(-2).join() === '{"kind":"chapel"},{"kind":"plain"}', { message: 'the foot' });
  await tap(200, 2470);
  await tap(820, 2470);
  await until(async () => (await acts()).length >= 4 && (await acts()).slice(-2).join() === '{"kind":"chapel"},{"kind":"plain"}', { message: 'the foot, from the rail' });

  // with something over it the board takes no taps; leaving, its ink goes
  const n = (await acts()).length;
  await page.evaluate(() => {
    /** @type {any} */ (window).__here = false;
  });
  await tap(200, 2320);
  await outlast(page, 400);
  assert.equal((await acts()).length, n, 'no taps while something is over it');
  await eyeAt('leaving');
  await until(async () => !(await board()).show, { message: 'it goes as the eye leaves' });

  // away a while (the wait run at once), its paper and its picture on the panel are let go; walking up again, the
  // board is painted afresh as it was (the same page, the same ink), with the roundels it kept
  await until(() => page.evaluate(() => /** @type {any} */ (window).__keep.size === 1), { message: 'a wait to let the paper go' });
  const fills = await page.evaluate(() => /** @type {any} */ (window).__boardFills);
  const was = { places: (await board()).places, ink: await ink([0, 0, 980, 2400]) };
  assert.deepEqual(
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__was = w.__board.tex;
      for (const [id, f] of w.__keep) {
        w.__keep.delete(id);
        f();
      }
      return [w.__paper.width, w.__paper.height, w.__deleted.has(w.__was), w.__board.tex !== w.__was, w.__board.show];
    }),
    [0, 0, true, true, false],
    'the paper and its picture let go',
  );
  await page.evaluate(() => {
    /** @type {any} */ (window).__here = true;
  });
  await eyeAt('room');
  await outlast(page, 200);
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__boardFills), fills, 'nothing painted from the room');
  await eyeAt('move', 72);
  await until(async () => (await board()).show, { message: 'the ink comes again late on the walk' });
  await eyeAt('still');
  await until(async () => (await board()).opacity === 1, { message: 'whole at the still again' });
  assert.ok((await page.evaluate(() => /** @type {any} */ (window).__boardFills)) > fills, 'painted afresh');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__paper.width), 980);
  assert.deepEqual({ places: (await board()).places, ink: await ink([0, 0, 980, 2400]) }, was, 'the same page, the same ink');
  assert.deepEqual(await page.evaluate(() => /** @type {any} */ (window).__asked), ['sprites/roundels.webp'], 'the roundels not asked for again');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__keep.size), 0, 'in sight, nothing waits to let it go');
  assert.deepEqual(errors, []);
  await context.close();
});
