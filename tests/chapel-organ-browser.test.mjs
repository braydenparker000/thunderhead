// The organ in Evening Chapel (frontend/chapel/organ.js, oled.js), in Chromium at a Galaxy A-series screen, on the
// invented room of tests/fixtures/chapel-stand-in.mjs with the unified console OLED and the carved walnut frieze
// (which replaced the glowing upper pipe band). Verifies: tapping prev/play/next works the player, tapping or
// dragging the integrated scrub bar moves playback, tapping cover art opens the active player, idle left/right keys
// open Music and Podcasts directly, the cover image draws at the unified left-bay art frame, and tapping the upper
// walnut frieze does not claim organ glass hits. And between the seconds of what plays only the rail's knob and the
// micro-bars move: those parts alone are drawn again and sent up, the glass mipmapped every time (as each second's
// whole picture is), so its filtering never flickers between the two.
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

const quad = (/** @type {number} */ x0, /** @type {number} */ x1, /** @type {number} */ y0, /** @type {number} */ y1, /** @type {number} */ z) => ({
  pos: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]],
  uv: [[0, 0], [1, 0], [1, 1], [0, 1]],
  idx: [0, 1, 2, 0, 2, 3],
});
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

test('the organ: unified OLED controls, integrated scrub rail, cover art, idle buttons, and walnut frieze', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  assert.equal((await page.evaluate(inventedRoom, LIVE)).mode, 'room');
  const drawn = await page.evaluate(() => /** @type {any} */ (window).__drawn);
  await page.waitForFunction((n) => /** @type {any} */ (window).__drawn > n, drawn);

  await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { createOrgan, unifiedQuad } = await import('/chapel/organ.js');
    const { SCRUB } = await import('/chapel/oled.js');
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
    // what the organ sends up of its glass: each part ([x, y, w, h]), each whole picture, each mipmapping, each
    // change of filter
    /** @type {any[]} */ const log = [];
    const gl = new Proxy(w.__chapel.gl, {
      get(t, k) {
        const v = t[k];
        if (typeof v !== 'function') return v;
        return (/** @type {any[]} */ ...a) => {
          if (k === 'texSubImage2D' && a.length === 9) log.push(a.slice(2, 6));
          if (k === 'texSubImage2D' && a.length === 7) log.push(`whole ${a[6].width}x${a[6].height}`);
          if (k === 'texImage2D') log.push('made anew');
          if (k === 'generateMipmap') log.push('mipmapped');
          if (k === 'texParameteri' && a[1] === t.TEXTURE_MIN_FILTER) log.push('filter');
          return v.apply(t, a);
        };
      },
    });
    w.__sent = log;
    w.__organ = createOrgan({ chapel: Object.create(w.__chapel, { gl: { value: gl } }), scene: w.__scene, island });
    w.__organ.update();
    w.__SCRUB = SCRUB;
    const uni = unifiedQuad(w.__scene.live.oled);
    w.__uni = uni;
    /** A point on the unified OLED (`oled`) or upper frieze (`organBand`) in screen px. */
    w.__at = (/** @type {string} */ name, /** @type {number} */ u, /** @type {number} */ v) => {
      const d = name === 'oled' ? uni : w.__scene.live[name];
      const corner = (/** @type {number} */ cu, /** @type {number} */ cv) => d.pos[d.uv.findIndex((/** @type {number[]} */ q) => q[0] === cu && q[1] === cv)];
      const [A, B, D] = [corner(0, 0), corner(1, 0), corner(0, 1)];
      return w.__chapel.toScreen(A.map((/** @type {number} */ n, /** @type {number} */ i) => n + u * (B[i] - A[i]) + v * (D[i] - A[i])));
    };
    w.__tap = (/** @type {string} */ name, /** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ W, /** @type {number} */ H) => {
      w.__calls = [];
      const p = w.__at(name, cx / W, 1 - cy / H);
      const took = w.__organ.tap(p.x, p.y, (/** @type {string} */ which) => w.__calls.push(`open ${which || 'music'}`));
      return { took, calls: w.__calls, owns: w.__organ.owns(p.x, p.y) };
    };
  });
  const glass = (/** @type {number} */ cx, /** @type {number} */ cy) => page.evaluate(([x, y]) => /** @type {any} */ (window).__tap('oled', x, y, 1440, 448), [cx, cy]);
  const band = (/** @type {number} */ cx, /** @type {number} */ cy) => page.evaluate(([x, y]) => /** @type {any} */ (window).__tap('organBand', x, y, 2400, 300), [cx, cy]);

  // Transport buttons on the lower row of the unified display
  assert.deepEqual(await glass(570, 355), { took: true, calls: ['previous'], owns: true });
  assert.deepEqual(await glass(920, 355), { took: true, calls: ['pause'], owns: true });
  assert.deepEqual(await glass(1250, 355), { took: true, calls: ['next'], owns: true });
  await page.evaluate(() => { /** @type {any} */ (window).__audio.paused = true; });
  assert.deepEqual(await glass(920, 355), { took: true, calls: ['play'], owns: true });

  // Tapping cover art opens the active player; well off the glass is ignored
  assert.deepEqual(await glass(220, 224), { took: true, calls: ['open music'], owns: true });
  assert.deepEqual(await glass(1440 * 1.3, 224), { took: false, calls: [], owns: false });

  // Integrated scrub bar on the OLED: tap at 25% seeks to 50 s of 200 s
  const scrub = await page.evaluate(() => /** @type {any} */ (window).__SCRUB);
  assert.deepEqual(await glass(scrub.x0 + 0.25 * (scrub.x1 - scrub.x0), scrub.y), { took: true, calls: ['seek 50000'], owns: true });

  // Dragging along the integrated scrub bar via organ.scrub moves smoothly to 75% (150 s)
  const dragged = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const { x0, x1, y } = w.__SCRUB;
    w.__calls = [];
    const p0 = w.__at('oled', (x0 + 0.2 * (x1 - x0)) / 1440, 1 - y / 448);
    const p1 = w.__at('oled', (x0 + 0.75 * (x1 - x0)) / 1440, 1 - y / 448);
    const grabbed = w.__organ.scrub.down(p0.x, p0.y);
    w.__organ.scrub.move(p1.x, p1.y);
    w.__organ.scrub.up();
    return { grabbed, calls: w.__calls };
  });
  assert.equal(dragged.grabbed, true);
  assert.equal(dragged.calls.length, 1);
  assert.match(dragged.calls[0], /^seek 1500\d\d$/);

  // Upper band is now a static carved walnut frieze (no seek bar, never owned by glass)
  assert.deepEqual(await band(1200, 150), { took: false, calls: [], owns: false });

  // Cover art fetched in app and rendered into the large left-bay square (34..406 x 38..410)
  await page.waitForFunction(() => {
    const w = /** @type {any} */ (window);
    w.__organ.update();
    const c = w.__fills?.['1440x448'];
    const [r, g, b] = c ? c.getContext('2d').getImageData(220, 224, 1, 1).data : [0, 0, 0];
    return r < 40 && g > 150 && b < 40;
  });

  // Podcast: transport works, integrated scrub moves audio.currentTime, cover opens podcasts
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__audio.paused = false;
    w.__media = { kind: 'podcasts', a: w.__audio, w: w.__music.w };
    w.__organ.update();
  });
  assert.deepEqual(await glass(1250, 355), { took: true, calls: ['next'], owns: true });
  assert.deepEqual(await glass(220, 224), { took: true, calls: ['open podcasts'], owns: true });
  assert.deepEqual(await glass(scrub.x0 + 0.5 * (scrub.x1 - scrub.x0), scrub.y), { took: true, calls: [], owns: true });
  assert.ok(Math.abs((await page.evaluate(() => /** @type {any} */ (window).__audio.currentTime)) - 100) < 1);

  // Idle state: left button opens Music, right button opens Podcasts
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__media = null;
    w.__organ.update();
  });
  assert.deepEqual(await glass(680, 330), { took: true, calls: ['open music'], owns: true });
  assert.deepEqual(await glass(1160, 330), { took: true, calls: ['open podcasts'], owns: true });

  // Screen rect for Music/Podcasts morph matches the unified quad
  const rect = await page.evaluate(() => /** @type {any} */ (window).__organ.rect());
  const corner = await page.evaluate(() => /** @type {any} */ (window).__at('oled', 0, 1));
  assert.ok(rect && Math.abs(rect[0] - corner.x) < 1 && Math.abs(rect[1] - corner.y) < 1, `the glass's rectangle: ${rect}`);
  assert.ok(rect[2] > 100 && rect[3] > 40, `the glass's size: ${rect}`);

  // Between the seconds of what plays only the rail's fill and knob, and the micro-bars, move: drawn whole at 42.1 s
  // and again at 42.8 s (the bars' clock 0.3 s on), the pictures differ only within those parts, in each of them; and
  // drawn whole at 42.1 s and then only those parts at 42.8 s, the picture is the one drawn whole at 42.8 s
  const parts = await page.evaluate(async () => {
    const { drawOLED, drawOLEDParts, MOVING, OLED_W, OLED_H } = await import('/chapel/oled.js');
    const track = { title: 'An invented song', sub: 'Nobody in particular', kind: 'MUSIC' };
    /** @param {number} pos @param {number} t @param {any} [base] */
    const glassAt = (pos, t, base) => {
      const c = new OffscreenCanvas(OLED_W, OLED_H);
      const g = /** @type {any} */ (c.getContext('2d'));
      if (base) g.drawImage(base, 0, 0);
      const args = /** @type {any} */ ([g, track, { playing: true, pos, dur: 200 }, t, null, '', null]);
      if (base) drawOLEDParts(g, MOVING, ...args);
      else drawOLED(...args);
      return c;
    };
    const pixels = (/** @type {OffscreenCanvas} */ c) => /** @type {any} */ (c.getContext('2d')).getImageData(0, 0, OLED_W, OLED_H).data;
    const a = glassAt(42.1, 10);
    const b = glassAt(42.8, 10.3);
    const ab = glassAt(42.8, 10.3, a);
    const [pa, pb, pab] = [pixels(a), pixels(b), pixels(ab)];
    let outside = 0;
    let same = 0;
    const within = MOVING.map(() => 0);
    for (let i = 0; i < pa.length; i += 4) {
      if (pab[i] !== pb[i] || pab[i + 1] !== pb[i + 1] || pab[i + 2] !== pb[i + 2] || pab[i + 3] !== pb[i + 3]) same++;
      if (pa[i] === pb[i] && pa[i + 1] === pb[i + 1] && pa[i + 2] === pb[i + 2]) continue;
      const x = (i / 4) % OLED_W;
      const y = Math.floor(i / 4 / OLED_W);
      const k = MOVING.findIndex(([px, py, pw, ph]) => x >= px && x < px + pw && y >= py && y < py + ph);
      if (k < 0) outside++;
      else within[k]++;
    }
    return { outside, within: within.map((n) => n > 20), differs: same };
  });
  assert.deepEqual(parts, { outside: 0, within: [true, true], differs: 0 });
  // live: at a new second the whole glass is sent up; between seconds the moving parts alone; each time mipmapped,
  // its texture never made anew nor its filter changed
  const sent = await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { MOVING } = await import('/chapel/oled.js');
    w.__media = w.__music;
    w.__audio.paused = false;
    w.__audio.currentTime = 42.1;
    w.__sent.length = 0;
    w.__organ.update(10, true);
    const whole = w.__sent.splice(0);
    w.__audio.currentTime = 42.8;
    w.__organ.update(10.3, true);
    return { whole, between: w.__sent.splice(0), MOVING };
  });
  assert.deepEqual(sent.whole, ['whole 1440x448', 'mipmapped']);
  assert.deepEqual(sent.between, [...sent.MOVING, 'mipmapped']);

  assert.deepEqual(errors, []);
  await context.close();
});
