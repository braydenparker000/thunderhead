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
import { afterFirstPaint, outlast, until as untilTrue } from './fixtures/waits.mjs';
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

test('chosen: home is dark at once and becomes the room; its plate opens the floor plan, which names every place', opts, async () => {
  const { context, page, errors, at, ready, plan, act } = await phone();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await ready();
  await at('desk');
  assert.ok(await page.$('.worlds-gl'));
  assert.equal(await act(), 'Open the book');
  assert.equal(await page.textContent('.worlds-bar .place .n'), 'Your desk');
  assert.ok(!(await shows(page, '#ask')), 'no chat box over the room: the chat is in the book');
  await plan();
  const names = await page.$$eval('.worlds-plan [data-go] span', (n) => n.map((e) => e.textContent));
  assert.deepEqual(names.slice(0, 10), ['Chat', 'Briefing', 'Astra', 'Study', 'My Media', 'Music', 'Podcasts', 'Photos', 'Guitar', 'Menu and Settings']);
  // each takes a finger, on its name and on its picture, and lies within the screen; no name is written over another
  const boxes = await page.$$eval('.worlds-plan [data-go]', (n) =>
    n.map((e) => {
      const [b, t] = [e.getBoundingClientRect(), /** @type {Element} */ (e.querySelector('span')).getBoundingClientRect()];
      const pic = e.querySelector('i')?.getBoundingClientRect() ?? b;
      const hit = (/** @type {number} */ x, /** @type {number} */ y) => document.elementFromPoint(x, y)?.closest('[data-go]') === e;
      const mid = (b.left + b.right) / 2;
      let h = 0;
      for (let y = b.top - 20; y < b.bottom + 20; y++) if (hit(mid, y)) h++;
      return {
        go: /** @type {HTMLElement} */ (e).dataset.go,
        h,
        name: hit(mid, (b.top + b.bottom) / 2),
        pic: pic === b || hit(pic.left + pic.width / 2, pic.top + pic.height / 2),
        t: [t.left, t.top, t.right, t.bottom],
      };
    }),
  );
  for (const b of boxes) {
    assert.ok(b.h >= 26 && b.name && b.pic, `${b.go}: ${b.h}px, its name: ${b.name}, its picture: ${b.pic}`);
    assert.ok(b.t[0] >= 0 && b.t[2] <= 412 && b.t[1] >= 0 && b.t[3] <= 915, `${b.go} at ${b.t}`);
    for (const c of boxes) {
      const [w, h] = [Math.min(b.t[2], c.t[2]) - Math.max(b.t[0], c.t[0]), Math.min(b.t[3], c.t[3]) - Math.max(b.t[1], c.t[1])];
      assert.ok(b === c || w <= 0 || h <= 0.35 * Math.min(b.t[3] - b.t[1], c.t[3] - c.t[1]), `${b.go} over ${c.go}`);
    }
  }
  // Back puts it away, and so does its cross
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('.worlds-plan')?.classList.contains('in'));
  await plan();
  await page.click('.worlds-plan .shut');
  await page.waitForFunction(() => !document.querySelector('.worlds-plan')?.classList.contains('in') && history.state?.th !== 'plan');
  await at('desk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a tap goes there, the plate turns one back on the way, and Back leads to the desk', opts, async () => {
  const { context, page, errors, at, ready, walks, act, press } = await phone();
  await ready();
  await at('desk');
  // the live room is what one walks through: it comes after the first picture
  await walks();
  // (and the cover one waited behind takes no touch while it fades)
  assert.equal(await page.$eval('.worlds-loader', (e) => getComputedStyle(e).pointerEvents), 'none');
  // the great window is straight before the desk, over the book
  // (the walk is short, so the page itself touches the plate as soon as it is under way)
  const way = page.evaluate(
    () =>
      new Promise((done) => {
        const plate = /** @type {HTMLElement} */ (document.querySelector('.worlds-bar .place'));
        const o = new MutationObserver(() => {
          if (document.documentElement.dataset.worldsAt !== 'way') return;
          o.disconnect();
          setTimeout(() => {
            const to = [plate.querySelector('.n')?.textContent, plate.querySelector('.h')?.textContent];
            plate.click();
            done(to);
          }, 60);
        });
        o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-worlds-at'] });
      }),
  );
  await page.touchscreen.tap(206, 330);
  assert.deepEqual(await way, ['The great window', 'Hold to run · tap here to turn back']);
  await at('desk');
  // Back does the same on the way out from the desk: it never leaves the app
  await page.waitForFunction(() => history.state?.th !== 'space');
  await page.touchscreen.tap(206, 330);
  await at('way');
  await page.goBack();
  await at('desk');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.worlds), 'ready');
  await press();
  await at('book');
  assert.equal(await page.evaluate(() => history.state?.th), 'space');
  await page.goBack();
  await at('desk');
  assert.equal(await act(), 'Open the book');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a finger held opens what stands there: the ring closes round it, and the app comes', opts, async () => {
  const { context, page, at, ready, hold } = await phone({ still: true, spot: { id: 'window' } });
  await ready();
  await at('window');
  assert.match((await page.textContent('.worlds-bar .place .h')) ?? '', /Hold to open Astra/);
  // a touch says so and opens nothing
  await page.touchscreen.tap(206, 400);
  await outlast(page, 700);
  await at('window');
  assert.equal(new URL(page.url()).pathname, '/');
  await hold(206, 400, 900);
  await page.waitForURL('**/astra/**');
  await context.close();
});

test('held on the plan, a place is walked to and what it holds opens', opts, async () => {
  const { context, page, at, ready, plan } = await phone({ still: true });
  await ready();
  await at('desk');
  await plan();
  const b = await page.locator('.worlds-plan [data-go="books/study"] i').boundingBox();
  assert.ok(b);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await outlast(page, 700);
  await page.mouse.up();
  await page.waitForURL('**/study/**');
  await page.goBack();
  await at('books');
  await context.close();
});

test('a stylesheet that comes late does not leave the book in another face', opts, async () => {
  // (the browser says at once that a face is loaded, with none, while nothing has declared it; the book then measured its
  // words in the browser's serif, and kept those widths)
  const { context, page } = await phone({ path: '/no-such-page', signed: false, look: 'chapel' });
  await page.route('**/worlds/home.css', async (r) => {
    await new Promise((done) => setTimeout(done, 1200));
    await r.continue();
  });
  const seen = await page.evaluate(async () => {
    const book = await import(/** @type {string} */ ('/worlds/book.js'));
    const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
    const runs = [{ text: 'The ferry leaves the northern harbour twice a day in winter.', hand: book.HANDS.body }];
    const widths = (/** @type {object} */ o) => book.setPara(ctx, runs, 76, 894, o).words.map((/** @type {any} */ w) => w.w);
    widths({});
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/worlds/home.css' });
    document.head.append(link);
    const t0 = performance.now();
    await book.loadFaces();
    const waited = performance.now() - t0;
    const kept = widths({});
    const all = await Promise.all(book.FACES.map((/** @type {string} */ f) => document.fonts.load(`40px "${f}"`)));
    return { waited, kept, real: widths({ noCache: true }), faces: all.map((l) => l.length) };
  });
  assert.ok(seen.waited > 1000, `it waited for them: ${seen.waited} ms`);
  assert.ok(seen.faces.every((n) => n > 0), JSON.stringify(seen.faces));
  assert.deepEqual(seen.kept, seen.real, 'and set its words again in the faces themselves');
  await context.close();
});

test('the open book is written on and its seal sends; its pages turn; the plain page lies over it, and Back closes each', opts, async () => {
  const { context, page, errors, asked, api, at, ready } = await phone({ spot: { id: 'book' } });
  await ready();
  await at('book');
  assert.ok(!(await shows(page, '#ask')), 'the page is its own ask bar');
  // (the book is made a moment after the room shows)
  await untilTrue(() => asked.some((p) => p.endsWith('/room/hand.webp')), { message: 'what it is painted with comes with the room' });
  // a tap on the writing line takes the keys: the line is where the page says it is, at the foot of the vellum
  const box = await page.evaluate(() => [innerWidth, innerHeight]);
  let focused = false;
  for (let y = box[1] * 0.92; y > box[1] * 0.6 && !focused; y -= 12) {
    await page.touchscreen.tap(box[0] * 0.43, y);
    focused = await page.evaluate(() => document.activeElement?.id === 'q');
  }
  assert.ok(focused, 'the writing line takes the keys');
  await page.keyboard.type('Where did I leave the blue folder?');
  assert.equal(await page.inputValue('#q'), 'Where did I leave the blue folder?');
  await page.evaluate(() => /** @type {HTMLFormElement} */ (document.querySelector('#ask')).requestSubmit());
  await page.waitForFunction(() => /** @type {HTMLTextAreaElement} */ (document.querySelector('#q')).value === '');
  await page.waitForFunction(() => /blue folder/.test(document.querySelector('#convo')?.textContent ?? ''));
  for (let i = 0; i < 50 && !api.chat.state.messages.length; i++) await outlast(page, 100);
  assert.equal(api.chat.state.messages[0]?.body, 'Where did I leave the blue folder?', 'sent');
  // the pages, by their buttons for a keyboard or a screen reader
  const go = (/** @type {string} */ to) => page.evaluate((t) => /** @type {HTMLElement} */ (document.querySelector(`.worlds-pages [data-go="${t}"]`)).click(), to);
  for (const to of ['L', 'T', 'R']) {
    await go(to);
    await page.waitForFunction((t) => document.documentElement.dataset.worldsPage === t, to);
  }
  await go('plain');
  await page.waitForFunction(() => 'worldsPlain' in document.documentElement.dataset);
  await page.goBack();
  await page.waitForFunction(() => !('worldsPlain' in document.documentElement.dataset));
  await at('book');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the book answers after one turns back to it, searches from the Briefing, and two fingers never turn its page', opts, async () => {
  const { context, page, errors, at, ready, walks } = await phone({ spot: { id: 'book' } });
  await ready();
  await walks();
  await at('book');
  const go = (/** @type {string} */ to) => page.evaluate((t) => /** @type {HTMLElement} */ (document.querySelector(`.worlds-pages [data-go="${t}"]`)).click(), to);
  const lies = (/** @type {string} */ to) => page.waitForFunction((t) => document.documentElement.dataset.worldsPage === t, to);
  /** Taps down a strip of the screen until something has come of it. One's head may still be coming to rest over the page
   * (longer where frames are slow), and the page not yet be where it will: then once more. @param {number} x
   * @param {() => boolean} came */
  const feel = async (x, came) => {
    for (let i = 0; i < 4; i++) {
      await outlast(page, 500);
      for (let y = 850; y > 640; y -= 12) {
        await page.touchscreen.tap(x, y);
        if (await page.evaluate(came)) return true;
      }
    }
    return false;
  };
  // left lying open at the past days, and turned back to on the way to the desk: it is today's page again
  await go('T');
  await lies('T');
  await go('desk');
  await at('way');
  await page.click('.worlds-bar .place');
  await at('book');
  assert.ok(await feel(177, () => document.activeElement?.id === 'q'), 'the writing line takes the keys');
  await page.keyboard.type('Half a thought');
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
  // one who leaves while the leaf turns finds the book as usable after
  await go('T');
  await go('desk');
  await at('desk');
  await page.click('.worlds-bar .place');
  await page.waitForSelector('.worlds-plan.in');
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('.worlds-plan.in'));
  await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.worlds-bar .act')).click());
  await at('book');
  await go('L');
  await lies('L');
  await go('R');
  await lies('R');
  // two fingers that move together
  const cdp = await context.newCDPSession(page);
  const touch = (/** @type {string} */ type, /** @type {number[]} */ ...xs) =>
    cdp.send('Input.dispatchTouchEvent', { type: /** @type {any} */ (type), touchPoints: xs.map((x, id) => ({ x, y: 420 + id * 90, id })) });
  await touch('touchStart', 300);
  await touch('touchStart', 300, 320);
  for (let i = 1; i <= 10; i++) await touch('touchMove', 300 - i * 18, 320 - i * 18);
  await touch('touchEnd');
  await outlast(page, 900);
  await lies('R');
  // Back puts away the sheet that lies over the page, and leaves one at the book
  assert.ok(await feel(52, () => Boolean(document.querySelector('.worlds-cloud'))), 'the roundel opens what may be tipped in');
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('.worlds-cloud'));
  await at('book');
  // the search, from the Briefing: across this day to the past ones, with the keys still up; and gone with the book
  await go('L');
  await lies('L');
  await go('S');
  await lies('T');
  const seeks = () => page.evaluate(() => document.activeElement?.matches('.worlds-seek, .worlds-seek *') ?? false);
  assert.ok(await seeks(), 'the search has the keys');
  await go('desk');
  await at('desk');
  assert.ok(!(await seeks()), 'and lets them go');
  // words left on the page do not call one over to them
  await page.reload({ waitUntil: 'load' });
  await ready();
  await outlast(page, 1200);
  await at('desk');
  assert.equal(await page.inputValue('#q'), 'Half a thought', 'they are still there');
  assert.deepEqual(errors, []);
  await context.close();
});

/** The plus's menu, at the open book: how often it was drawn, where the plus is, and its opening by a tap there.
 * @param {import('playwright').Page} page */
async function plusOf(page) {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.cloud = 0;
    const f = WebGL2RenderingContext.prototype.drawArraysInstanced;
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (...a) {
      w.lies = a[3] === 24; // the cross, the mist, fifteen pieces and seven cards
      if (w.lies) w.cloud++;
      return f.apply(this, a);
    };
    for (const name of /** @type {const} */ (['drawArrays', 'drawElements'])) {
      const g = /** @type {any} */ (WebGL2RenderingContext.prototype[name]);
      WebGL2RenderingContext.prototype[name] = function (/** @type {any[]} */ ...a) {
        w.lies = false; // (it is drawn last of all)
        return g.apply(this, a);
      };
    }
  });
  /** @type {number[]} */
  let at = [];
  const open = () => page.evaluate(() => Boolean(document.querySelector('.worlds-cloud')));
  return {
    drawn: () => page.evaluate(() => /** @type {any} */ (window).cloud),
    /** Whether the picture that is up has it. */
    lies: () => page.evaluate(() => /** @type {any} */ (window).lies),
    /** Where it comes out. */
    from: () => page.$eval('.worlds-cloud>div', (e) => [.../** @type {HTMLElement} */ (e).style.transform.matchAll(/-?[\d.]+(?=px)/g)].map(Number)),
    shut: () => page.waitForFunction(() => !document.querySelector('.worlds-cloud')),
    tap: () => page.touchscreen.tap(at[0], at[1]),
    async press() {
      for (let i = 0; i < 40; i++) {
        const [x, y] = at.length ? at : [40, 850 - (i % 18) * 12]; // (it is looked for once, up the page's foot)
        if (i % 18 === 0) await outlast(page, 500);
        await page.touchscreen.tap(x, y);
        await outlast(page, 60);
        if (await open()) {
          at = [x, y];
          return;
        }
      }
      assert.fail('the plus opens it');
    },
  };
}

test('the plus sends out a cloud with seven choices; a tap beside it, Escape or Back puts it away, and closed nothing of it is drawn', opts, async () => {
  const { context, page, errors, at, ready, walks } = await phone({ spot: { id: 'book' } });
  await ready();
  await walks();
  await at('book');
  const plus = await plusOf(page);
  await plus.press();
  await page.waitForFunction(() => /** @type {any} */ (window).cloud > 0 && !document.querySelector('.worlds-cloud.plain'));
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.worlds-cloud button')].map((b) => {
      const r = b.getBoundingClientRect();
      return { name: b.textContent, box: [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom], size: [r.width, r.height] };
    }),
  );
  assert.deepEqual(cards.map((c) => c.name), ['Camera', 'Photos', 'Files', 'Voice memo', 'Remind me', 'Off the record', 'Plain page']);
  for (const { name, box, size } of cards) {
    assert.ok(Math.min(...box) >= 14, `${name} lies whole on the screen: ${box}`);
    assert.ok(Math.min(...size) >= 64, `${name} is a finger wide: ${size}`);
  }
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Camera', 'a keyboard and a screen reader begin at the first');
  // beside it, where the Briefing's ribbon hangs: the cloud goes, and the ribbon does not hear of it
  await page.touchscreen.tap(200, 90);
  await plus.shut();
  await outlast(page, 900);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.worldsPage), 'R', 'the page does not turn');
  assert.ok(!(await page.evaluate(() => document.querySelector('.worlds-attach-wrap') || document.activeElement?.id === 'q')), 'nor does anything else come of it');
  const drawn = await plus.drawn();
  await page.touchscreen.tap(200, 90);
  await page.waitForFunction(() => document.documentElement.dataset.worldsPage === 'L');
  await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.worlds-pages [data-go="R"]')).click());
  await page.waitForFunction(() => document.documentElement.dataset.worldsPage === 'R');
  await outlast(page, 1200);
  assert.equal(await plus.drawn(), drawn, 'closed, nothing of it is drawn while the pages turn');
  await plus.press();
  await page.keyboard.press('Escape');
  await plus.shut();
  await outlast(page, 700);
  await plus.press();
  await page.goBack();
  await plus.shut();
  await at('book');
  await outlast(page, 700);
  // a card does what it says, and it goes
  await plus.press();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Photos', exact: true }).click()]);
  assert.ok(chooser.isMultiple());
  await plus.shut();
  // the plain page lies over a book the cloud has gone back into, not over a picture of it
  await outlast(page, 700);
  await plus.press();
  await outlast(page, 900);
  assert.ok(await plus.lies());
  const from = await plus.from();
  await page.locator('.worlds-cloud button', { hasText: 'Plain page' }).click();
  await page.waitForFunction(() => 'worldsPlain' in document.documentElement.dataset);
  await outlast(page, 300);
  assert.equal(await plus.lies(), false, 'nothing of the cloud is left behind the plain page');
  await page.goBack();
  await page.waitForFunction(() => !('worldsPlain' in document.documentElement.dataset));
  await at('book');
  await outlast(page, 700);
  // with a keyboard up the plus stands higher: the cloud waits until both are down, and comes out where the plus is then
  await page.focus('#q');
  await page.setViewportSize({ width: 412, height: 560 });
  await outlast(page, 700);
  for (let y = 548; y > 330 && (await page.evaluate(() => document.activeElement?.id === 'q')); y -= 10) {
    await page.touchscreen.tap(40, y);
    await outlast(page, 40);
  }
  await outlast(page, 150);
  await page.setViewportSize({ width: 412, height: 915 });
  await page.waitForSelector('.worlds-cloud');
  const then = await plus.from();
  assert.ok(Math.hypot(then[0] - from[0], then[1] - from[1]) < 4, `out of the plus: ${then}, not ${from}`);
  await page.keyboard.press('Escape');
  await plus.shut();
  // a sheet put up within a tap does not hear that very tap's click; it hears the next, and a screen reader's
  const heard = await page.evaluate(async () => {
    const { deafen } = await import(/** @type {any} */ ('/worlds/cloud.js'));
    const wrap = document.createElement('div');
    const b = wrap.appendChild(document.createElement('button'));
    let n = 0;
    b.addEventListener('click', () => n++);
    deafen(wrap)();
    const click = (/** @type {number} */ detail, pointerType = '') => (b.dispatchEvent(new PointerEvent('click', { bubbles: true, detail, pointerType })), n);
    const out = [click(1), click(0, 'touch'), click(0)];
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return [...out, click(1)];
  });
  assert.deepEqual(heard, [0, 0, 1, 2]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the menu’s pictures are fetched at the book, not before; until they come, or with nothing to draw on, its cards stand there plainly; left alone it lies still', opts, async () => {
  const { context, page, errors, asked, at, ready, walks, press } = await phone();
  let come = () => {};
  const gate = new Promise((r) => (come = () => r(undefined)));
  await page.route('**/worlds/menu/*.webp', async (r) => {
    await gate;
    await r.continue();
  });
  const sheets = () => asked.filter((p) => p.startsWith('/worlds/menu/')).sort();
  await ready();
  await walks();
  await at('desk');
  await outlast(page, 2000);
  assert.deepEqual(sheets(), [], 'nothing of it at the desk');
  await press();
  await at('book');
  const plus = await plusOf(page);
  await plus.press();
  const plain = () => page.evaluate(() => {
    const b = [...document.querySelectorAll('.worlds-cloud.plain button')];
    return { names: b.map((x) => x.textContent).join(), seen: b.length > 0 && getComputedStyle(b[0]).backgroundColor !== 'rgba(0, 0, 0, 0)' };
  });
  await page.waitForFunction(() => {
    const b = document.querySelector('.worlds-cloud.plain button');
    return b && getComputedStyle(b).backgroundColor === 'rgb(241, 226, 193)'; // (faded in)
  });
  const seven = { names: 'Camera,Photos,Files,Voice memo,Remind me,Off the record,Plain page', seen: true };
  assert.deepEqual(await plain(), seven);
  assert.deepEqual(sheets(), ['/worlds/menu/cards.webp', '/worlds/menu/cloud.webp']);
  assert.equal(await plus.drawn(), 0);
  come();
  await page.waitForFunction(() => /** @type {any} */ (window).cloud > 0 && document.querySelector('.worlds-cloud:not(.plain)'));
  assert.equal(await page.evaluate(async () => (await (await caches.open('th-worlds-menu')).keys()).length), 2, 'and kept beside the room’s own files');
  await page.keyboard.press('Escape');
  await plus.shut();
  await outlast(page, 900);
  // it drifts twelve times a second while one is about, and then lies quite still
  await page.clock.install({ time: Date.now() });
  await page.clock.pauseAt(Date.now() + 1000);
  await page.clock.fastForward(60_000); // (this clock begins at nought: what was timed by the other is over first)
  await page.clock.runFor(500);
  await plus.tap();
  const rate = async () => {
    const was = await plus.drawn();
    await page.clock.runFor(2000);
    return ((await plus.drawn()) - was) / 2;
  };
  await page.clock.runFor(1500);
  const lively = await rate();
  assert.ok(lively > 6 && lively < 16, `${lively} a second`);
  await page.clock.fastForward(20_000);
  await page.clock.runFor(200);
  assert.equal(await rate(), 0);
  await page.keyboard.press('Escape');
  await page.clock.runFor(1500);
  // a graphics chip that has let go
  await page.evaluate(() => {
    WebGL2RenderingContext.prototype.isContextLost = () => true;
  });
  await plus.tap();
  await page.clock.runFor(400);
  assert.deepEqual(await plain(), seven);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a month is a book of its own: taken down and leafed through, Back shuts it, a search opens it at the leaf, and the phone keeps no word of it', opts, async () => {
  const { context, page, errors, asked, at, ready } = await phone({ spot: { id: 'book' }, still: true });
  await ready();
  await at('book');
  const go = (/** @type {string} */ to) => page.evaluate((t) => /** @type {HTMLElement} */ (document.querySelector(`.worlds-pages [data-go="${t}"]`)).click(), to);
  const lies = (/** @type {string} */ to) => page.waitForFunction((t) => document.documentElement.dataset.worldsPage === t, to);
  /** The leaf that is up, as a screen reader is told it. */
  const leaf = (/** @type {string} */ says) => page.waitForFunction((t) => new RegExp(t).test(document.querySelector('.worlds-leaf')?.textContent ?? ''), says);
  const shut = () => page.waitForFunction(() => document.querySelector('.worlds-leaf')?.textContent === '');
  assert.equal(await page.$eval('.worlds-pages [data-go="next"]', (b) => /** @type {HTMLElement} */ (b).hidden), true, 'no leaf to turn without a volume');
  // from the shelf: down to the past days, and open at its title
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('worlds:volume', { detail: { month: '2026-10' } })));
  await lies('T');
  await leaf('^The book of October 2026$');
  assert.ok(asked.includes('/v1/threads/months'));
  assert.ok(!asked.some((p) => /threads\/.*0105\/messages/.test(p)), 'nothing of another month is read');
  await go('next');
  await leaf('^October 2026, its days, 1 of 2$');
  await go('next');
  await leaf('its days, 2 of 2');
  await go('next');
  await leaf('^Weekend practice plan, 24 October 2026, page 1$');
  // Back shuts the volume and leaves one at the past days; another Back leads to the desk
  await page.goBack();
  await shut();
  await lies('T');
  await at('book');
  // the silk lies where one stopped: numbers and ids are all the phone keeps of it
  const kept = await page.evaluate(
    () =>
      new Promise((done) => {
        const r = indexedDB.open('th-data');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get('vol:2026-10');
          q.onsuccess = () => done(JSON.stringify(q.result));
        };
      }),
  );
  assert.match(String(kept), /"stopped":\{"id"/);
  assert.doesNotMatch(String(kept), /practice|scales|calm/i);
  // a search opens at the leaf in its own volume
  await go('S');
  await page.waitForFunction(() => document.activeElement?.matches('.worlds-seek'));
  await page.keyboard.type('most sun');
  let there = false;
  for (let i = 0; i < 6 && !there; i++) {
    await outlast(page, 700);
    for (let y = 200; y < 470 && !there; y += 14) {
      await page.touchscreen.tap(190, y);
      there = await page.evaluate(() => Boolean(document.querySelector('.worlds-leaf')?.textContent));
    }
  }
  await leaf('^Planning the garden beds, 19 September 2026');
  assert.equal(await page.$('#home.pastview'), null, 'in the painted book, not over dark');
  // deleted while it lies open, it goes from the book, from the past days and from what the phone keeps of its month
  const beds = await page.evaluate(async () => {
    const [{ remove }, { month }] = await Promise.all([import('/th/convos/data.js'), import('/worlds/months.js')]);
    const [t] = await month('2026-09');
    await remove(t.id);
    return t.id;
  });
  await leaf('September 2026, its days');
  const left = () =>
    page.evaluate(async () => {
      const { books, volumes } = await import('/worlds/months.js');
      return JSON.stringify([await volumes.get('vol:2026-09'), [...books.lists.values()]]);
    });
  assert.ok(!(await left()).includes(beds));
  // and today's page is one ribbon away
  await go('R');
  await lies('R');
  await shut();
  await page.goBack();
  await at('desk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a keyboard over the book moves what is written, and the room stays as it was', opts, async () => {
  const { context, page, errors, at, ready } = await phone({ still: true, spot: { id: 'book' } });
  await ready();
  await at('book');
  const size = () => page.$eval('.worlds-gl', (c) => [c.getBoundingClientRect().height, /** @type {HTMLCanvasElement} */ (c).height]);
  const was = await size();
  await page.focus('#q');
  await page.setViewportSize({ width: 412, height: 560 });
  await outlast(page, 500);
  assert.deepEqual(await size(), was, 'the room is not squeezed over the keys');
  await page.keyboard.type('Still here');
  assert.equal(await page.inputValue('#q'), 'Still here');
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
  await page.setViewportSize({ width: 412, height: 915 });
  await at('book');
  assert.deepEqual(errors, []);
  await context.close();
});

test('what waits for a yes or a no lies on a slip at the foot; in the book the writing moves up over it', opts, async () => {
  const { context, page, errors, api, at, ready } = await phone({ spot: { id: 'book', view: 'R' } });
  await ready();
  await at('book');
  const waits = () =>
    page.$eval('.worlds-pages', () => document.querySelector('#decision')?.getBoundingClientRect().height ?? 0);
  assert.equal(await waits(), 0, 'nothing waits');
  api.proposals.add(proposal());
  await page.waitForSelector('#decision .yes');
  await outlast(page, 2200); // it rises, and takes no touch until it has
  assert.ok(await shows(page, '#decision .card'), 'the slip shows over the open book');
  const slip = await page.$eval('#decision', (e) => {
    const r = e.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
  assert.ok(slip.bottom > 880 && slip.bottom < 915, `at the foot of the screen (${slip.bottom})`);
  // the line one writes on lies just over it now
  let focused = 0;
  for (let y = slip.top - 10; y > slip.top - 130 && !focused; y -= 12) {
    await page.touchscreen.tap(177, y);
    if (await page.evaluate(() => document.activeElement?.id === 'q')) focused = y;
  }
  assert.ok(focused, 'the writing line is over the slip');
  await page.click('#decision .decide button:not(.yes)');
  await page.waitForFunction(() => !document.querySelector('#decision .card'));
  assert.equal(api.proposals.state.decided.length, 1, 'it is answered as anywhere');
  assert.deepEqual(errors, []);
  await context.close();
});

test('what an update brought waits as a sealed letter, and is written in the book, not on a card over the room', opts, async () => {
  const { context, page, errors, at, ready } = await phone();
  await page.route('**/whats-new.json', (r) =>
    r.fulfill({ json: { id: 'an-invented-release', date: new Date(Date.now() + 3_600_000).toISOString(), lines: [{ text: 'An invented thing is new.' }] } }),
  );
  await page.reload({ waitUntil: 'load' });
  await ready();
  await page.waitForSelector('#turns .card.news', { state: 'attached' });
  assert.ok(!(await page.isVisible('#turns .card.news')), 'home’s own card stays out of the room');
  await page.waitForSelector('.worlds-news:not([hidden])');
  await page.click('.worlds-news');
  await at('book');
  assert.ok(await page.$eval('.worlds-news', (e) => /** @type {HTMLElement} */ (e).hidden), 'and is opened with the book');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an answer that came while home was closed lies on the desk as a sealed letter, until it is read', opts, async () => {
  const { context, page, errors, api, at, ready } = await phone();
  await ready();
  await page.goto(`${base}/no-such-page`);
  api.chat.reply('The bakery is open until six.');
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await ready();
  await at('desk');
  await page.waitForSelector('.worlds-news:not([hidden])');
  await page.click('.worlds-news');
  await at('book');
  const wrote = api.chat.state.messages[0].created_at;
  await page.waitForFunction((ms) => Number(localStorage.getItem('th.p.read')) === ms, wrote);
  await page.goto(`${base}/no-such-page`);
  await page.evaluate(() => sessionStorage.removeItem('th-worlds-at'));
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await ready();
  await at('desk');
  assert.ok(await page.$eval('.worlds-news', (e) => /** @type {HTMLElement} */ (e).hidden), 'once read, it is no letter');
  assert.deepEqual(errors.filter((e) => e !== 'Failed to fetch'), [], '(what was on its way as one left the page is no fault)');
  await context.close();
});

test('what is asked from the desk goes at once, and one is taken to the book', opts, async () => {
  const { context, page, errors, api, at, ready } = await phone({ still: true });
  await ready();
  await at('desk');
  await page.fill('#q', 'Is the bakery open on Sunday?');
  await page.keyboard.press('Enter');
  if (await page.inputValue('#q')) await page.evaluate(() => /** @type {HTMLFormElement} */ (document.querySelector('#ask')).requestSubmit());
  await at('book');
  assert.ok(api.chat.state.messages.some((/** @type {any} */ m) => m.body === 'Is the bakery open on Sunday?'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the banner in the hall is the menu and Settings: a leaf, a Settings page over it, and Back through each', opts, async () => {
  const { context, page, errors, at, ready } = await phone({ spot: { id: 'hall' } });
  await ready();
  await at('hall');
  assert.ok(!(await shows(page, '#ask')), 'nothing of home’s lies over the banner');
  const press = (/** @type {RegExp} */ name) =>
    page.evaluate((n) => {
      const b = [...document.querySelectorAll('.worlds-board button')].find((x) => new RegExp(n, 'i').test(x.textContent ?? ''));
      if (!b) throw new Error(`no ${n} among ${[...document.querySelectorAll('.worlds-board button')].map((x) => x.textContent)}`);
      /** @type {HTMLElement} */ (b).click();
    }, name.source);
  await press(/^look/);
  await page.waitForFunction(() => [...document.querySelectorAll('.worlds-board button')].some((b) => /more appearance/i.test(b.textContent ?? '')));
  await press(/more appearance/);
  await page.waitForSelector('#app > .spage');
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('#app > .spage'));
  await at('hall');
  await page.goBack();
  await page.waitForFunction(() => [...document.querySelectorAll('.worlds-board button')].some((b) => /^now/i.test(b.textContent ?? '')));
  await page.goBack();
  await at('desk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an app opens from its place and one comes back to the very spot; Music grows out of the organ’s sheet', opts, async () => {
  const { context, page, at, ready, act, press, plan } = await phone({ still: true, spot: { id: 'window', view: 'out', yaw: 7, pitch: 3 } });
  await ready();
  await at('window');
  assert.equal(await act(), 'Open Astra');
  await press();
  await page.waitForURL('**/astra/**');
  const kept = await page.evaluate(() => JSON.parse(sessionStorage.getItem('th-worlds-at') ?? 'null'));
  assert.deepEqual([kept.id, kept.view, Math.round(kept.yaw), Math.round(kept.pitch)], ['window', 'out', 7, 3]);
  await page.goBack();
  await at('window');
  await ready();
  await plan();
  await page.click('.worlds-plan [data-go="organ/music"]');
  await at('organ');
  assert.equal(await act(), 'Open Music');
  // it starts as one comes to it, out of sight
  await page.waitForSelector('.th-app-shell.parked iframe[data-app="music"][data-ready="true"]', { state: 'attached' });
  await press();
  await page.waitForFunction(() => history.state?.app === 'music');
  // what grows is the sheet itself, and no coloured screen waits before the player
  const seen = await page.evaluate(() => {
    const shell = /** @type {HTMLElement} */ (document.querySelector('.th-app-shell:not(.parked)'));
    const paper = shell.querySelector('canvas');
    return { paper: (paper?.width ?? 0) > 100, waits: shell.querySelector('.th-app-wait')?.matches('[hidden]') === false };
  });
  assert.deepEqual(seen, { paper: true, waits: false });
  await context.close();
});

test('at rest only the flames are drawn, twelve times a second; left alone nothing is until it is touched, and nothing over the open book', opts, async () => {
  const { context, page, at, ready, walks, errors } = await phone();
  await ready();
  await at('desk');
  await walks();
  await page.evaluate(() => {
    const P = WebGL2RenderingContext.prototype;
    const f = P.drawElements;
    /** @type {any} */ (window).drawn = new Set();
    P.drawElements = function (...a) {
      /** @type {any} */ (window).drawn.add(performance.now());
      return f.apply(this, a);
    };
  });
  await page.clock.install({ time: Date.now() });
  await page.clock.pauseAt(Date.now() + 1000);
  const touch = () => page.touchscreen.tap(206, 40);
  /** Pictures a second, over the next two. */
  const rate = async () => {
    await page.evaluate(() => /** @type {any} */ (window).drawn.clear());
    await page.clock.runFor(2000);
    return (await page.evaluate(() => /** @type {any} */ (window).drawn.size)) / 2;
  };
  await touch();
  await page.clock.runFor(2500);
  // (a star that falls is drawn at thirty: for less than a second, and never twice within a few)
  const lively = Math.min(await rate(), await rate());
  assert.ok(lively > 8 && lively < 16, `${lively} a second while one is about`);
  await page.clock.fastForward(20_000);
  await page.clock.runFor(200);
  assert.equal(await rate(), 0, 'and then the picture rests, and the phone with it');
  await touch();
  assert.ok((await rate()) > 8, 'a touch wakes it');
  // so does going somewhere by the plate, without a finger on the room
  await page.clock.fastForward(80_000);
  await page.clock.runFor(200);
  assert.equal(await rate(), 0);
  await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.worlds-bar .act')).click());
  await page.clock.runFor(7000);
  await at('book');
  await page.clock.runFor(3000);
  assert.ok((await rate()) <= 1, 'over the open book nothing is drawn while its page stays as it is');
  assert.deepEqual(errors, []);
  await context.close();
});

test('without its pictures home stays as it was and usable, and says so once a session', opts, async () => {
  const { context, page, errors, asked, api } = await phone({ pictures: false });
  await page.waitForSelector('html[data-signed-in]');
  const gone = () => page.waitForFunction(() => !document.documentElement.dataset.worlds && document.querySelector('link[data-worlds]'));
  await gone();
  const seen = await page.evaluate(() => ({
    look: document.documentElement.dataset.look,
    theme: document.documentElement.dataset.theme,
    stage: Boolean(document.querySelector('.worlds, .worlds-bar, .worlds-plan')),
    field: getComputedStyle(/** @type {Element} */ (document.querySelector('.app > .field'))).display,
    taps: getComputedStyle(/** @type {Element} */ (document.querySelector('#home'))).pointerEvents,
  }));
  assert.deepEqual(seen, { look: 'worlds', theme: 'dark', stage: false, field: 'block', taps: 'auto' });
  assert.ok(asked.includes('/worlds/home.css') && asked.includes('/worlds/home.js'), 'the room was asked for');
  assert.ok(api.calls.some((c) => /^GET \/v1\/look\/chapel\/[a-z0-9-]+\/room\/look\.bin$/.test(c.call) && c.auth === `Bearer ${TOKEN}`), 'signed in');
  await page.waitForFunction(() => /The room couldn’t be drawn here/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.deepEqual(errors, ['not_found']);
  await page.fill('#q', 'hello');
  assert.equal(await page.inputValue('#q'), 'hello');
  await page.reload({ waitUntil: 'load' });
  await gone();
  await outlast(page, 300);
  assert.doesNotMatch((await page.textContent('#toast').catch(() => '')) ?? '', /The room/);
  await context.close();
});

test('elsewhere (an app’s page, sign-in) nothing of it is asked for; signed out, not its pictures', opts, async () => {
  for (const [path, signed] of /** @type {[string, boolean][]} */ ([
    ['/music/', true],
    ['/signin/', false],
    ['/', false],
  ])) {
    const { context, page, asked } = await phone({ path, signed });
    await page.waitForURL((u) => u.pathname === (path === '/' && !signed ? '/signin/' : path));
    await afterFirstPaint(page);
    await outlast(page, 800);
    if (path !== '/') assert.deepEqual(asked.filter((a) => a.startsWith('/worlds/')), [], `${path} (signed ${signed ? 'in' : 'out'})`);
    assert.ok(!asked.some((a) => a.startsWith('/v1/look/')), `${path}: no picture asked for`);
    await context.close();
  }
});

test('whoever had Evening Chapel has this in its place, and the pictures the old look kept go from the phone', opts, async () => {
  const { context, page, at, ready } = await phone({ look: 'chapel' });
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.look, localStorage.getItem('th.s.appearance.look')]), ['worlds', 'worlds']);
  await page.evaluate(() => caches.open('th-chapel').then((c) => c.put('/chapel-kept/2026-12-18/x', new Response('x'))));
  await ready();
  await at('desk');
  // every place's pictures come down one after another, then what is older goes
  await until(page, async () => !(await caches.has('th-chapel')));
  const kept = await page.evaluate(async () => (await (await caches.open('th-worlds')).keys()).length);
  assert.equal(kept, files.size);
  await context.close();
});
