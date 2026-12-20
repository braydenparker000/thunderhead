// The reading stills (the open Book of Hours, the Cloister board) in Chromium at a Galaxy A-series screen (412×915
// CSS pixels, density 2.625), on a stand-in for a mid-range phone's GPU (a Mali-G57, which the renderer draws at 1.5
// pixels to a CSS pixel): an invented room drawn through a WebGL2 stand-in that draws nothing and counts what it is
// asked for, and one filmed move (a short video) into the book's still R. At a reading still the relit picture is kept
// and relit only when due (every 100 ms, as its idle frames; at once when what it shows changes), while the frames
// between only copy it (a typed key, a scroll): so the still is drawn at 2 pixels to a CSS pixel there, crisper, for
// less than the 1.5 frame it replaces. The canvas is given its new pixels only just before a frame is drawn into them
// (never shown cleared: a black frame), and the kept picture is let go back in the room. If the GPU cannot keep it,
// the still is drawn directly, as before, at 1.5. And the filmed move itself is drawn as its frames come (a frame of
// film shown twice is drawn once), while the still it ends on goes up a picture a frame as it plays. The phone's tilt
// (which moves the eye in the room only) is listened to only in the room, in sight, uncovered, with tilt on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';
import { outlast, timing, until } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (an invented room)' };
// any short video the browser decodes stands in for the move's film (VP9: every browser the tests run in decodes it)
const film = readFileSync(new URL('./fixtures/astra/open.webm', import.meta.url));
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

/** The room on a Mali-G57 stand-in, with the move `R` (into the book's still R) ready to play.
 * @param {{ incomplete?: boolean, frames?: number }} [o] the still's framebuffer is never complete; the move's
 *   frames (at the scene's 30 a second; the film has 12) */
async function phone(o = {}) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  await context.addInitScript(standIn);
  await context.addInitScript((incomplete) => {
    const w = /** @type {any} */ (window);
    w.__renderer = 'Mali-G57 MC2';
    w.__incomplete = incomplete;
  }, Boolean(o.incomplete));
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(`${base}/stand-in/film.webm`, (r) => r.fulfill({ body: film, contentType: 'video/webm' }));
  await blankPage(page, base);
  await page.evaluate(async () => {
    /** @type {any} */ (window).__blobs = { 'video/film.mp4': await (await fetch('/stand-in/film.webm')).blob() };
  });
  const room = await page.evaluate(inventedRoom, {});
  await page.evaluate((frames) => {
    const w = /** @type {any} */ (window);
    /** @type {number[]} */ const cam = [0, 1.5, 0, 0, 0, 0, 1, 60];
    w.__scene.moves.R = { frames, cams: Array.from({ length: frames }, () => cam), file: 'film', still: 'R' };
  }, o.frames ?? 6);
  return { context, page, room, errors };
}

/** What the stand-in counted, and the canvas's pixels. @param {import('playwright').Page} page */
const read = (page) =>
  page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const c = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas'));
    return {
      drawn: w.__drawn,
      relit: w.__relit,
      fbos: w.__fbos,
      blank: w.__blank,
      size: [c.width, c.height],
      mode: w.__chapel.mode,
      at: performance.now(),
    };
  });

/** Plays the move into the book's still R and waits for the still. @param {import('playwright').Page} page */
async function intoTheBook(page) {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__watchBlank = true;
    w.__entered = w.__chapel.enter('R');
  });
  await until(() => page.evaluate(() => /** @type {any} */ (window).__entered.then((/** @type {boolean} */ ok) => ok)), {
    message: 'the move into the book never reached its still',
  });
}

test('a reading still is kept and relit only when due, drawn at 2 pixels to a CSS pixel, never a black frame', opts, async () => {
  const { context, page, room, errors } = await phone();
  const css = room.css;
  // the room on a Mali-G57: 1.5 pixels to a CSS pixel
  assert.deepEqual([room.width, room.height], [Math.round(css[0] * 1.5), Math.round(css[1] * 1.5)]);
  await intoTheBook(page);
  const a = await read(page);
  assert.equal(a.mode, 'still');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__chapel.still), 'R');
  // the book: 2 pixels to a CSS pixel, the canvas given them as a frame was drawn into them
  assert.deepEqual(a.size, [Math.round(css[0] * 2), Math.round(css[1] * 2)]);
  assert.ok(a.relit > 0, 'the still is relit into its kept picture');
  assert.equal(a.fbos, 1, 'one kept picture');

  // the arrival's half second of motion and the living light's ease back, then a second and a half of typing: a
  // frame asked for every 16 ms (each key's ink), each a copy of the kept still unless 100 ms have passed since it
  // was last relit
  await outlast(page, 2000);
  const t0 = await read(page);
  await page.evaluate(
    (ms) =>
      new Promise((done) => {
        const w = /** @type {any} */ (window);
        const t = performance.now();
        const id = setInterval(() => {
          w.__chapel.changed();
          if (performance.now() - t < ms) return;
          clearInterval(id);
          done(undefined);
        }, 16);
      }),
    1500,
  );
  const t1 = await read(page);
  const drawn = t1.drawn - t0.drawn;
  const relit = t1.relit - t0.relit;
  assert.ok(drawn > 0, 'typing draws');
  assert.ok(relit <= drawn, 'a relight is a drawn frame');
  // never sooner than every STILL_IDLE_MS less 2 (98 ms): 15 at most in 1.5 s, and one at the start
  assert.ok(relit <= Math.ceil((t1.at - t0.at) / 98) + 1, `${relit} relights in ${Math.round(t1.at - t0.at)} ms`);
  timing(relit * 2 <= drawn, `typing: ${drawn} frames drawn, ${relit} of them relit (the rest copies)`);
  assert.deepEqual(t1.size, a.size);

  // idle in the book: its 10 frames a second, each relit
  const i0 = await read(page);
  await outlast(page, 1000);
  const i1 = await read(page);
  assert.ok(i1.relit > i0.relit, 'an idle reading still is still relit (its candles)');
  timing(i1.drawn - i0.drawn <= 14, `idle: ${i1.drawn - i0.drawn} frames drawn in a second (10)`);

  // back in the room: 1.5 again, the kept picture let go, no more relights
  await page.evaluate(() => /** @type {any} */ (window).__chapel.leave());
  await until(async () => (await read(page)).mode === 'room', { message: 'never back in the room' });
  const r0 = await read(page);
  assert.deepEqual(r0.size, [room.width, room.height]);
  assert.equal(r0.fbos, 0, 'the kept still is let go in the room');
  await outlast(page, 500);
  const r1 = await read(page);
  assert.equal(r1.relit, r0.relit, 'nothing is relit in the room');
  assert.ok(r1.drawn > r0.drawn, 'the room still draws');

  assert.equal(r1.blank, 0, 'the canvas was never shown with new pixels and no frame in them');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a GPU that cannot keep the still draws it directly, as before, at 1.5', opts, async () => {
  const { context, page, room, errors } = await phone({ incomplete: true });
  await intoTheBook(page);
  const a = await read(page);
  assert.equal(a.mode, 'still');
  assert.deepEqual(a.size, [room.width, room.height], 'the book at 1.5, as the room');
  assert.equal(a.relit, 0, 'nothing kept, nothing relit');
  assert.equal(a.fbos, 0, 'the framebuffer that was not complete is let go');
  await outlast(page, 500);
  const b = await read(page);
  assert.ok(b.drawn > a.drawn, 'the still is drawn directly');
  assert.equal(b.blank, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a filmed move is drawn as its frames come, and the still it ends on goes up while it plays', opts, async () => {
  // a second and a half of film (45 of the scene's frames): 18 of the film's own, on a 60 a second screen
  const { context, page, errors } = await phone({ frames: 45 });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__film = { drawn: 0, frames: 0, pictures: 0, later: 0 };
    // while the film plays (chapel.film): each frame drawn, each of its frames sent up, each still picture
    w.__onDraw = () => {
      if (w.__chapel.film) w.__film.drawn++;
    };
    w.__onUpload = (/** @type {any} */ src) => {
      if (src instanceof HTMLVideoElement && w.__chapel.film) w.__film.frames++;
      if (src instanceof ImageBitmap) w.__film[w.__chapel.film ? 'pictures' : 'later']++;
    };
  });
  await intoTheBook(page);
  const f = await page.evaluate(() => /** @type {any} */ (window).__film);
  assert.ok(f.frames >= 6, `the film played (${f.frames} of its frames sent up)`);
  assert.ok(f.drawn >= 1, 'the film is drawn');
  // each frame of film drawn once (the last one sent up twice as the film ends), not once a screen frame
  assert.ok(f.drawn <= f.frames + 1, `${f.drawn} frames drawn for ${f.frames} frames of film`);
  assert.ok(f.pictures >= 1, "the still's pictures go up while the film plays");
  assert.equal(f.pictures + f.later, 5, 'its picture and four maps, once each');
  assert.deepEqual(errors, []);
  await context.close();
});

test("the phone's tilt is listened to only while it can move the eye", opts, async () => {
  const { context, page, errors } = await phone();
  // how many listeners the page has for the phone's tilt
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__orient = 0;
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    /** @type {Set<any>} */ const on = new Set();
    window.addEventListener = /** @type {any} */ ((/** @type {string} */ type, /** @type {any} */ fn, /** @type {any} */ o) => {
      if (type === 'deviceorientation' && !on.has(fn)) (on.add(fn), w.__orient++);
      return add(type, fn, o);
    });
    window.removeEventListener = /** @type {any} */ ((/** @type {string} */ type, /** @type {any} */ fn, /** @type {any} */ o) => {
      if (type === 'deviceorientation' && on.delete(fn)) w.__orient--;
      return remove(type, fn, o);
    });
    // the room started before the count did: begin it from the room's own state, by covering and uncovering it
    w.__chapel.cover(true);
    w.__orient = 0;
    w.__chapel.cover(false);
  });
  const listening = () => page.evaluate(() => /** @type {any} */ (window).__orient);
  assert.equal(await listening(), 1, 'in the room');
  await page.evaluate(() => /** @type {any} */ (window).__chapel.cover(true));
  assert.equal(await listening(), 0, 'covered by an app');
  await page.evaluate(() => /** @type {any} */ (window).__chapel.cover(false));
  assert.equal(await listening(), 1);
  await page.evaluate(() => /** @type {any} */ (window).__chapel.tilt(false));
  assert.equal(await listening(), 0, 'tilt off');
  await page.evaluate(() => /** @type {any} */ (window).__chapel.tilt(true));
  assert.equal(await listening(), 1);
  // the page hidden, then shown again
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await listening(), 0, 'hidden');
  await page.evaluate(() => {
    delete (/** @type {any} */ (document).hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await listening(), 1);
  // into the book: not on the way, nor at its still; back in the room, again
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__seen = [];
    w.__entered = w.__chapel.enter('R');
    const look = () => {
      w.__seen.push(w.__orient);
      if (w.__chapel.mode !== 'still') requestAnimationFrame(look);
    };
    look();
  });
  await until(() => page.evaluate(() => /** @type {any} */ (window).__entered), { message: 'the move into the book never reached its still' });
  assert.deepEqual([...new Set(await page.evaluate(() => /** @type {any} */ (window).__seen))], [0], 'never while moving to the book');
  assert.equal(await listening(), 0, 'at the book');
  await page.evaluate(() => /** @type {any} */ (window).__chapel.leave());
  await until(async () => (await page.evaluate(() => /** @type {any} */ (window).__chapel.mode)) === 'room', { message: 'never back in the room' });
  assert.equal(await listening(), 1, 'back in the room');
  assert.deepEqual(errors, []);
  await context.close();
});
