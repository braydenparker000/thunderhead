// The organ in Evening Chapel (frontend/chapel/organ.js), in Chromium at a Galaxy A-series screen, on the invented
// room of tests/fixtures/chapel-stand-in.mjs with the organ's glass and gilt band laid in front of the eye, and a
// stand-in for the island's player. The owner, 2026-12-15: the keys "need to actually work, right now they don't
// because even just tapping twice in the organ can open music", "the seek bar on the top screen of the organ should
// work by tapping too", and "album art and podcast art isn't showing up". So: a tap anywhere on the glass (or just
// off it) works the player by the nearest key's column, the cover plays or pauses, and none opens Music; a tap on
// the band's line moves the song there; the cover is fetched in its app and drawn on the glass; with nothing
// playing, the glass opens Music and the band is the organ's. Then the screen grew into three panes, each a key
// (the one before, the cover's play or pause, the next), so a tap on a pane works its key.
import assert from 'node:assert/strict';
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

// The glass (three panes of 0.44 × 0.41 m with 3 cm between them) and the band (2.4 × 0.3 m, high up) face the eye;
// uv (0, 0) is each one's lower left corner, as the scene's surfaces are, and each pane holds a third of the screen's.
const quad = (/** @type {number} */ x0, /** @type {number} */ x1, /** @type {number} */ y0, /** @type {number} */ y1, /** @type {number} */ z) => ({
  pos: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]],
  uv: [[0, 0], [1, 0], [1, 1], [0, 1]],
  idx: [0, 1, 2, 0, 2, 3],
});
/** Three panes side by side, a third of the uv each. */
const panes = (/** @type {number} */ x0, /** @type {number} */ x1, /** @type {number} */ y0, /** @type {number} */ y1, /** @type {number} */ z, /** @type {number} */ gap) => {
  const w = (x1 - x0 - 2 * gap) / 3;
  const ps = [0, 1, 2].map((k) => quad(x0 + k * (w + gap), x0 + k * (w + gap) + w, y0, y1, z));
  return {
    pos: ps.flatMap((p) => p.pos),
    uv: ps.flatMap((p, k) => p.uv.map(([u, v]) => [(k + u) / 3, v])),
    idx: ps.flatMap((p, k) => p.idx.map((i) => i + 4 * k)),
  };
};
const LIVE = { oled: panes(-0.69, 0.69, 1.2, 1.61, -2, 0.03), organBand: quad(-1.2, 1.2, 2, 2.3, -3) };

test('the organ: its glass works the player and never opens Music; its band moves the song; its cover shows', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  assert.equal((await page.evaluate(inventedRoom, LIVE)).mode, 'room');
  // the room drawn once the eye is still, so where things are on the screen is known
  const drawn = await page.evaluate(() => /** @type {any} */ (window).__drawn);
  await page.waitForFunction((n) => /** @type {any} */ (window).__drawn > n, drawn);

  await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { createOrgan } = await import('/chapel/organ.js');
    // a cover: a green square, fetched in its app
    const art = new OffscreenCanvas(64, 64);
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (art.getContext('2d'));
    g.fillStyle = 'rgb(0,200,0)';
    g.fillRect(0, 0, 64, 64);
    const cover = await art.convertToBlob({ type: 'image/png' });
    w.__calls = [];
    w.__audio = { currentTime: 30, duration: 200, paused: false, ended: false };
    const app = {
      navigator: {},
      document: { getElementById: () => null },
      fetch: async (/** @type {string} */ src) => (w.__calls.push(`fetch ${src}`), { ok: true, blob: async () => cover }),
    };
    w.__music = {
      kind: 'music',
      p: { track: { title: 'An invented song', artist: 'Nobody in particular', art: { url: '/covers/invented.png' } }, audio: w.__audio, seek: (/** @type {number} */ ms) => w.__calls.push(`seek ${ms}`) },
      w: app,
    };
    w.__media = w.__music;
    const island = {
      media: () => w.__media,
      playing: () => Boolean(w.__media && !w.__audio.paused),
      control: (/** @type {string} */ cmd) => (w.__calls.push(cmd), { ok: true }),
    };
    w.__organ = createOrgan({ chapel: w.__chapel, scene: w.__scene, island });
    w.__organ.update();
    /** A point of a surface by its uv, on the screen (canvas CSS px). @param {string} name @param {number} u @param {number} v */
    w.__at = (name, u, v) => {
      const d = w.__scene.live[name];
      const corner = (/** @type {number} */ cu, /** @type {number} */ cv) => d.pos[d.uv.findIndex((/** @type {number[]} */ q) => q[0] === cu && q[1] === cv)];
      const [A, B, D] = [corner(0, 0), corner(1, 0), corner(0, 1)];
      return w.__chapel.toScreen(A.map((/** @type {number} */ n, /** @type {number} */ i) => n + u * (B[i] - A[i]) + v * (D[i] - A[i])));
    };
    /** Taps a surface at a point of its canvas (`W` × `H` px): what the organ said, and the calls it made.
     * @param {string} name @param {number} cx @param {number} cy @param {number} W @param {number} H */
    w.__tap = (name, cx, cy, W, H) => {
      w.__calls = [];
      const p = w.__at(name, cx / W, 1 - cy / H);
      const took = w.__organ.tap(p.x, p.y, () => w.__calls.push('open Music'));
      return { took, calls: w.__calls, owns: w.__organ.owns(p.x, p.y) };
    };
  });
  const glass = (/** @type {number} */ cx, /** @type {number} */ cy) => page.evaluate(([x, y]) => /** @type {any} */ (window).__tap('oled', x, y, 1440, 448), [cx, cy]);
  const band = (/** @type {number} */ cx, /** @type {number} */ cy) => page.evaluate(([x, y]) => /** @type {any} */ (window).__tap('organBand', x, y, 2400, 300), [cx, cy]);

  // the panes, at their middles (oled.js: a third of 1440 each): the one before, play or pause, the next
  assert.deepEqual(await glass(240, 224), { took: true, calls: ['previous'], owns: true });
  assert.deepEqual(await glass(720, 224), { took: true, calls: ['pause'], owns: true });
  assert.deepEqual(await glass(1200, 224), { took: true, calls: ['next'], owns: true });
  // a whole pane is its key: high on the next, by its glyph
  assert.deepEqual(await glass(1200, 60), { took: true, calls: ['next'], owns: true });
  // the cover plays or pauses
  await page.evaluate(() => (/** @type {any} */ (window).__audio.paused = true));
  assert.deepEqual(await glass(720, 150), { took: true, calls: ['play'], owns: true });
  // just off the glass's right edge still counts; well off it is the organ's own tap
  assert.deepEqual(await glass(1440 * 1.015, 224), { took: true, calls: ['next'], owns: true });
  assert.deepEqual(await glass(1440 * 1.3, 224), { took: false, calls: [], owns: false });

  // the band's line: a quarter of the way along it (770 to 1630) is a quarter of the song, 50 s of 200
  assert.deepEqual(await band(770 + 0.25 * 860, 262), { took: true, calls: ['seek 50000'], owns: true });
  // its ends hold: before the line is the start
  assert.deepEqual(await band(740, 262), { took: true, calls: ['seek 0'], owns: true });
  // the band's title is the organ's (it opens Music, as the rest of the organ does)
  assert.deepEqual(await band(1200, 100), { took: false, calls: [], owns: false });

  // the cover: fetched in its app, then drawn in the middle pane (its square at 602–838 × 30–266)
  await page.waitForFunction(() => {
    const w = /** @type {any} */ (window);
    w.__organ.update();
    const c = w.__fills?.['1440x448'];
    const [r, g, b] = c ? c.getContext('2d').getImageData(700, 120, 1, 1).data : [0, 0, 0];
    return r < 40 && g > 150 && b < 40;
  });

  // a podcast: its keys go back 15 s and on 30 (the island's own), and the band moves the episode itself
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__audio.paused = false;
    w.__media = { kind: 'podcasts', a: w.__audio, w: w.__music.w };
    w.__organ.update();
  });
  assert.deepEqual(await glass(1200, 224), { took: true, calls: ['next'], owns: true });
  assert.deepEqual(await band(770 + 0.5 * 860, 262), { took: true, calls: [], owns: true });
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__audio.currentTime), 100);

  // nothing playing: the glass opens Music; the band is the organ's
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__media = null;
    w.__organ.update();
  });
  assert.deepEqual(await glass(720, 224), { took: true, calls: ['open Music'], owns: true });
  assert.deepEqual(await band(770 + 0.5 * 860, 262), { took: false, calls: [], owns: false });

  // where the apps grow from and go back into: the glass, on the screen
  const rect = await page.evaluate(() => /** @type {any} */ (window).__organ.rect());
  const corner = await page.evaluate(() => /** @type {any} */ (window).__at('oled', 0, 1));
  assert.ok(rect && Math.abs(rect[0] - corner.x) < 1 && Math.abs(rect[1] - corner.y) < 1, `the glass's rectangle: ${rect}`);
  assert.ok(rect[2] > 100 && rect[3] > 40, `the glass's size: ${rect}`);

  assert.deepEqual(errors, []);
  await context.close();
});
