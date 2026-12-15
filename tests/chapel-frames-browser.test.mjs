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

/** Before anything in the page runs: a WebGL2 context that draws nothing (each frame drawn sets the viewport once),
 * and the frame loop's own animation frames (the renderer's `frame`) counted while asked for and not yet run. The
 * hold ring's and a playing move's frames are their own, and nothing here starts them. */
function standIn() {
  const w = /** @type {any} */ (window);
  w.__drawn = 0;
  w.__most = 0;
  /** @type {Map<string, number>} */ const enums = new Map();
  const enumOf = (/** @type {string} */ k) => {
    if (!enums.has(k)) enums.set(k, 0x9000 + enums.size);
    return enums.get(k);
  };
  const context = (/** @type {HTMLCanvasElement} */ canvas) =>
    new Proxy(
      {},
      {
        get(_, k) {
          if (typeof k !== 'string') return undefined;
          if (k === 'canvas') return canvas;
          if (/^[A-Z0-9_]+$/.test(k)) return enumOf(k);
          if (k === 'viewport') return () => void w.__drawn++;
          if (k === 'getShaderParameter' || k === 'getProgramParameter') return () => true;
          if (k === 'getShaderInfoLog' || k === 'getProgramInfoLog') return () => '';
          if (k === 'isContextLost') return () => false;
          if (k === 'getParameter') return () => 8192;
          if (k === 'getAttribLocation') return () => 0;
          if (k === 'checkFramebufferStatus') return () => enumOf('FRAMEBUFFER_COMPLETE');
          if (k === 'getExtension') return () => ({ loseContext() {} });
          return () => ({});
        },
      },
    );
  const getContext = HTMLCanvasElement.prototype.getContext;
  /** @this {any} @param {string} type @param {any} [o] */
  function standInContext(type, o) {
    if (type !== 'webgl2') return getContext.call(this, /** @type {any} */ (type), o);
    this.__gl ||= context(this);
    return this.__gl;
  }
  HTMLCanvasElement.prototype.getContext = /** @type {any} */ (standInContext);
  const ask = window.requestAnimationFrame.bind(window);
  const drop = window.cancelAnimationFrame.bind(window);
  /** @type {Set<number>} */ const open = new Set();
  window.requestAnimationFrame = (cb) => {
    if (cb.name !== 'frame') return ask(cb);
    const id = ask((ts) => {
      open.delete(id);
      cb(ts);
    });
    open.add(id);
    w.__most = Math.max(w.__most, open.size);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    open.delete(id);
    drop(id);
  };
}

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
  // a blank page of the site's own (the renderer's modules come from the site as they are published)
  await page.route(`${base}/chapel-frames`, (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"></body>',
    }),
  );
  await page.goto(`${base}/chapel-frames`, { waitUntil: 'load' });
  const room = await page.evaluate(async () => {
    const { createChapel } = await import('/chapel/chapel.js');
    /** @param {number[]} fwd @param {number[]} right @param {number[]} up */
    const face = (fwd, right, up) => ({ fwd, right, up });
    const scene = {
      home: [0, 1.5, 0],
      vfov: 84,
      clipSize: [1080, 2340],
      fps: 30,
      cube: {
        res: 8,
        inner: 8,
        faces: {
          px: face([1, 0, 0], [0, 0, 1], [0, 1, 0]),
          nx: face([-1, 0, 0], [0, 0, -1], [0, 1, 0]),
          py: face([0, 1, 0], [1, 0, 0], [0, 0, 1]),
          ny: face([0, -1, 0], [1, 0, 0], [0, 0, -1]),
          pz: face([0, 0, 1], [-1, 0, 0], [0, 1, 0]),
          nz: face([0, 0, -1], [1, 0, 0], [0, 1, 0]),
        },
      },
      moves: {},
      stills: {},
      hotspots: {},
      flames: [],
    };
    const grid = 3;
    const liveSpec = { groups: [], grid, room: { res: 8, inner: 8, maps: 4, maps_inner: 4 } };
    const blank = new OffscreenCanvas(2, 2);
    blank.getContext('2d')?.fillRect(0, 0, 2, 2);
    const picture = await blank.convertToBlob({ type: 'image/png' });
    const depth = new Blob([new Uint16Array(6 * grid * grid).fill(2500)]); // every wall 2.5 m away
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100vw;height:100vh';
    document.body.append(canvas);
    const chapel = await createChapel({
      canvas,
      scene: /** @type {any} */ (scene),
      live: liveSpec,
      blob: async (/** @type {string} */ path) => (path === 'room/depth.bin' ? depth : picture),
    });
    const r = canvas.getBoundingClientRect();
    return { mode: chapel.mode, width: canvas.width, height: canvas.height, css: [r.width, r.height] };
  });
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
