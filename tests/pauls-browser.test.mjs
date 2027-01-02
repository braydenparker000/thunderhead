// The look St Paul's (frontend/pauls/) in Chromium at a Galaxy A-series screen, against the mocked Worker, with a small
// stand-in for the church's own script (its real one draws 267 MB of pictures). Chosen, home is the church from its first
// frame, its files signed in and kept on the phone; the gold button brings home over it, and Back leads into the church
// again; held it is the ring of apps, and a swipe from it the menu or the Briefing; while anything lies over the church
// nothing is drawn. Without its files home stays as it was, said once; signed out nothing of it is asked for; another look
// chosen, it is gone. And every program of the real church is one a WebGL2 browser takes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { FILES, named, RELEASE } from '../frontend/pauls/files.js';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { afterFirstPaint, outlast, until } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)', timeout: 90_000 };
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

/** What stands in for church/main.js: asks for a file there is and one there is not, and says it is ready. */
const CHURCH = `
const t = parent.church = { hushed: [], quiet: true };
window.HUSH = (on) => { if (t.hushed.at(-1) !== on) t.hushed.push(on); };
window.QUIET = () => t.quiet;
try {
  const there = await window.FILES('rest/church.json');
  if (!there.ok) throw new Error('church.json ' + there.status);
  Object.assign(t, { said: await there.text(), none: (await window.FILES('things/none.bin')).status, keep: window.KEEP, page: window.PAGE });
  document.getElementById('wait').remove();
  window.TOLD('ready');
} catch (e) { window.TOLD('failed', e); }
`;

/** A phone that chose the look (light by its own theme), signed in or not, with the release in the store or not.
 * @param {{ path?: string, signed?: boolean, pictures?: boolean, look?: string, script?: boolean, before?: (c: import('playwright').BrowserContext) => Promise<unknown> }} [o] */
async function phone({ path = '/', signed = true, pictures = true, look = 'pauls', script = true, before } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript((l) => {
    try {
      if (localStorage.getItem('th.t.look')) return;
      localStorage.setItem('th.t.look', '1');
      localStorage.setItem('th.s.appearance.look', l);
      localStorage.setItem('th-theme', 'light');
    } catch {}
  }, look);
  await before?.(context);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  /** @type {string[]} */ const asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  const api = await mockApi(page);
  await context.route((u) => !['127.0.0.1', 'api.th.test'].includes(u.hostname) && u.protocol.startsWith('http'), (r) => r.abort());
  await context.route('**/pauls/church/main.js', (r) => (script ? r.fulfill({ status: 200, contentType: 'text/javascript', body: CHURCH }) : r.fulfill({ status: 404, body: '' })));
  /** @type {{ name: string, auth: string | undefined }[]} */ const files = [];
  if (pictures)
    await page.route(`${API}/v1/look/chapel/**`, (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      const [release, ...name] = new URL(r.request().url()).pathname.split('/').slice(4);
      assert.equal(release, RELEASE);
      files.push({ name: name.join('/'), auth: r.request().headers().authorization });
      return r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: name.join('/') });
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
  const ready = () => page.waitForFunction(() => document.documentElement.dataset.pauls === 'ready');
  const inside = (/** @type {boolean} */ yes) => page.waitForFunction((y) => 'paulsIn' in document.documentElement.dataset === y, yes);
  /** Whether the church draws: the last it was told. @param {boolean} over */
  const hushed = (over) => page.waitForFunction((o) => /** @type {any} */ (window).church.hushed.at(-1) === o, over);
  const cdp = await context.newCDPSession(page);
  const touch = (/** @type {string} */ type, x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type: /** @type {any} */ (type), touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const door = async () => {
    const b = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('.pauls-door').boundingBox());
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  /** A swipe that starts on the button. @param {number} dx */
  const swipe = async (dx) => {
    const [x, y] = await door();
    await touch('touchStart', x, y);
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', x + (dx * i) / 10, y);
      await page.waitForTimeout(12);
    }
    await touch('touchEnd');
  };
  return { context, page, errors, asked, api, files, ready, inside, hushed, touch, door, swipe };
}
const shows = (/** @type {import('playwright').Page} */ page, /** @type {string} */ s) =>
  page.waitForFunction((q) => { const c = getComputedStyle(/** @type {Element} */ (document.querySelector(q))); return c.visibility === 'visible' && Number(c.opacity) > 0.99; }, s);
const hides = (/** @type {import('playwright').Page} */ page, /** @type {string} */ s) =>
  page.waitForFunction((q) => { const c = getComputedStyle(/** @type {Element} */ (document.querySelector(q))); return c.visibility === 'hidden' && Number(c.opacity) < 0.01; }, s);

test('chosen, home is the church: dark, its files signed in and kept; the button brings home over it and Back leads in again', opts, async () => {
  const { context, page, errors, files, ready, inside, hushed } = await phone();
  await ready();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await inside(true);
  await hides(page, '#home');
  await hushed(false);
  const lent = await page.evaluate(() => /** @type {any} */ (window).church);
  assert.deepEqual([lent.said, lent.none, lent.keep], [named('rest/church.json'), 404, 'th-pauls-']);
  assert.match(lent.page, /^cover=f_\*&skins=1/);
  // the rest comes down ahead, each file once, and never while one walks
  await until(async () => (await page.evaluate(async () => (await (await caches.open('th-worlds-pauls')).keys()).length)) === FILES.length, { timeout: 45_000, message: 'the rest of the church comes down ahead' });
  assert.deepEqual(files.map((f) => f.name).sort(), FILES.map(named).sort());
  assert.ok(files.every((f) => f.auth === `Bearer ${TOKEN}`));

  await page.click('.pauls-door');
  await inside(false);
  await shows(page, '#home');
  await hushed(true);
  await page.fill('#q', 'hello');
  assert.equal(await page.inputValue('#q'), 'hello');
  await page.goBack();
  await inside(true);
  await hides(page, '#home');
  await hushed(false);
  // and by the button too, which leaves no step behind for Back
  await page.click('.pauls-door');
  await inside(false);
  await page.click('.pauls-door');
  await inside(true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('held, the button is the ring of apps; a swipe from it is the menu or the Briefing; nothing is drawn under them', opts, async () => {
  const { context, page, errors, ready, inside, hushed, touch, door, swipe } = await phone();
  await ready();
  await hushed(false);
  const [x, y] = await door();
  await touch('touchStart', x, y);
  await page.waitForFunction(() => document.querySelector('#ring')?.classList.contains('show'));
  await touch('touchEnd');
  await page.waitForFunction(() => !document.querySelector('#ring')?.classList.contains('show'));
  await inside(true); // letting go of it is no tap

  await swipe(-180);
  await page.waitForFunction(() => document.querySelector('#side')?.hasAttribute('inert') === false);
  await hushed(true);
  // today's conversation is read at home
  await page.click('#now');
  await inside(false);
  await page.click('.pauls-door');
  await inside(true);
  await hushed(false);

  // (the menu is all the way out first: a finger on a page still moving takes hold of that one)
  await page.waitForFunction(() => !/open|moving/.test(document.querySelector('#side')?.className ?? ''));
  await swipe(180);
  await page.waitForFunction(() => document.querySelector('#brief')?.hasAttribute('inert') === false);
  await hushed(true);
  await page.goBack();
  await hushed(false);
  await inside(true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('while the church’s page has only begun to come, what lies over it opens without an error', opts, async () => {
  const { context, page, errors, ready, swipe } = await phone();
  await ready();
  await page.evaluate(() => {
    const frame = [...document.querySelectorAll('iframe')].find((f) => /pauls\/church/.test(f.src));
    if (!frame?.contentDocument) throw new Error('no church');
    frame.contentDocument.documentElement.remove(); // as a page is before its first line is read
  });
  await swipe(-180);
  await page.waitForFunction(() => document.querySelector('#side')?.hasAttribute('inert') === false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a Settings page lies over the church, without what does nothing there; another look chosen, the church is gone', opts, async () => {
  const { context, page, errors, ready, hushed } = await phone();
  await ready();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'appearance' } })));
  await page.waitForSelector('#app > .spage');
  await hushed(true);
  await page.evaluate(() => {
    document.documentElement.dataset.look = 'classic';
  });
  await page.waitForFunction(() => !document.documentElement.dataset.pauls && !document.querySelector('.pauls, .pauls-door'));
  assert.equal(await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector('#home'))).visibility), 'visible');
  assert.deepEqual(errors, []);
  await context.close();
});

test('without its files home stays as it was, said once', opts, async () => {
  const { context, page, errors } = await phone({ pictures: false });
  const gone = () => page.waitForFunction(() => !document.documentElement.dataset.pauls && document.querySelector('link[data-pauls]'));
  await page.waitForSelector('html[data-signed-in]');
  await gone();
  await page.waitForFunction(() => /St Paul’s couldn’t be drawn here/.test(document.querySelector('#toast')?.textContent ?? ''));
  await page.fill('#q', 'hello');
  assert.equal(await page.inputValue('#q'), 'hello');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.pauls, .pauls-door'))), false);
  assert.ok(errors.every((e) => e === 'not_found'), errors.join());
  await page.reload({ waitUntil: 'load' });
  await gone();
  await outlast(page, 300);
  assert.doesNotMatch((await page.textContent('#toast').catch(() => '')) ?? '', /St Paul/);
  await context.close();
});

test('an app put away, the church draws again at once, though its page is still sinking', opts, async () => {
  const { context, page, ready, hushed } = await phone();
  await ready();
  await hushed(false);
  // as the island does it (th/island/island.js): in front; then the capsule is named on <body>, and `parked` comes later
  await page.evaluate(() => {
    document.body.append(Object.assign(document.createElement('div'), { className: 'th-app-shell' }));
    document.dispatchEvent(new CustomEvent('th:app-ready', { detail: {} }));
  });
  await hushed(true);
  await page.evaluate(() => {
    document.body.dataset.island = 'music';
  });
  await hushed(false);
  await context.close();
});

test('what sends one home shows home: the Briefing’s "Waiting on you", something shared; what waits there puts a seal on the button', opts, async () => {
  const { context, page, ready, inside } = await phone();
  await ready();
  // a security notice, as home puts it there (apps/home/boot.js `notices`)
  await page.evaluate(() => {
    document.querySelector('#convo #turns')?.append(Object.assign(document.createElement('div'), { className: 'card notice' }));
    document.querySelector('#edge')?.classList.add('gold');
  });
  await page.waitForSelector('.pauls-door.news');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:go', { detail: 'home' })));
  await inside(false);
  await shows(page, '#home');
  await page.waitForSelector('.pauls-door:not(.news)');
  await context.close();
  const other = await phone({ look: 'classic' });
  await other.page.evaluate(() => localStorage.setItem('th.s.appearance.look', 'pauls'));
  await other.page.route(`${base}/share/**`, async (r) => r.fulfill({ response: await r.fetch({ url: `${base}/` }) }));
  await other.page.goto(`${base}/share/?text=a%20song%20to%20learn`);
  await other.ready();
  await other.inside(false);
  await shows(other.page, '#home');
  assert.equal(await other.page.inputValue('#q'), 'Shared: a song to learn ');
  await other.context.close();
});

test('chosen and left again before its script is there, home is not left blank', opts, async () => {
  const { context, page } = await phone({ look: 'classic' });
  await page.route('**/pauls/home.js', async (r) => {
    await new Promise((ok) => setTimeout(ok, 400));
    return r.continue();
  });
  await page.waitForSelector('html[data-signed-in]');
  const choose = (/** @type {string} */ v) =>
    page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      document.dispatchEvent(new CustomEvent('th:setting', { detail: { key: 'appearance.look', value: look } }));
    }, v);
  await choose('pauls');
  await page.waitForFunction(() => document.documentElement.dataset.pauls === 'soon');
  await page.waitForTimeout(60);
  await choose('classic');
  await page.waitForFunction(() => !('pauls' in document.documentElement.dataset));
  await shows(page, '#home');
  await context.close();
});

test('on cellular data nothing comes ahead; back on Wi-Fi it goes on', opts, async () => {
  const { context, page, ready, files } = await phone({
    before: (c) => c.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: Object.assign(new EventTarget(), { type: 'cellular', saveData: false }), configurable: true })),
  });
  await ready();
  await outlast(page, 2_500);
  const first = files.length;
  assert.ok(first < 5, `${first} files`);
  await page.evaluate(() => Object.assign(/** @type {any} */ (navigator).connection, { type: 'wifi' }));
  await until(() => files.length > first + 5, { message: 'the rest comes once there is Wi-Fi' });
  await context.close();
});

test('files that do not come are not asked for again and again; one line says so; back on the network they come', opts, async () => {
  const { context, page, errors, files, ready, inside } = await phone();
  await ready();
  await inside(true);
  let down = true;
  /** @type {string[]} */ const asked = [];
  await page.route(`${API}/v1/look/chapel/**`, (r) => {
    if (!down || r.request().method() !== 'GET') return r.fallback();
    asked.push(r.request().url());
    return r.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' });
  });
  const far = FILES.slice(-6); // (what is fetched ahead begins at the other end)
  const ask = (/** @type {number} */ times) =>
    page.evaluate(
      async ([list, n]) => {
        const church = /** @type {any} */ (document.querySelector('.pauls-church')).church;
        let came = 0;
        for (let i = 0; i < n; i++) for (const f of list) came += await church.file(f).then(() => 1, () => 0);
        return came;
      },
      /** @type {[string[], number]} */ ([far, times]),
    );
  assert.equal(await ask(60), 0);
  assert.ok(asked.length < 30, `${asked.length} requests`);
  await page.waitForFunction(() => /can’t be reached just now/.test(document.querySelector('#toast')?.textContent ?? ''));
  down = false;
  const n = files.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  assert.equal(await ask(1), far.length);
  assert.ok(files.length > n);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the church’s own script missing, home is as it was', opts, async () => {
  const { context, page } = await phone({ script: false });
  await page.waitForFunction(() => /St Paul’s couldn’t be drawn here/.test(document.querySelector('#toast')?.textContent ?? ''));
  await page.waitForFunction(() => !document.documentElement.dataset.pauls && !document.querySelector('.pauls'));
  await shows(page, '#home');
  await context.close();
});

test('signed out or elsewhere nothing of it is asked for; the church’s page by itself goes home', opts, async () => {
  for (const [path, signed] of /** @type {[string, boolean][]} */ ([
    ['/music/', true],
    ['/', false],
  ])) {
    const { context, page, asked } = await phone({ path, signed });
    await page.waitForURL((u) => u.pathname === (path === '/' ? '/signin/' : path));
    await afterFirstPaint(page);
    await outlast(page, 500);
    assert.ok(!asked.some((a) => a.startsWith('/v1/look/') || a.startsWith('/pauls/church/')), path);
    await context.close();
  }
  const { context, page } = await phone({ path: '/pauls/church/', look: 'classic' });
  await page.waitForURL(`${base}/`);
  await context.close();
});

test('every program of the church is one a browser takes, by candlelight and by day', opts, async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/no-such-page`);
  const said = await page.evaluate(async () => {
    const s = await import(`${location.origin}/pauls/church/shaders.js`);
    const gl = /** @type {WebGL2RenderingContext} */ (document.createElement('canvas').getContext('webgl2'));
    /** @type {string[]} */ const bad = [];
    const make = (/** @type {string} */ name, /** @type {string} */ v, /** @type {string} */ f) => {
      const p = gl.createProgram();
      for (const [kind, text] of /** @type {[number, string][]} */ ([[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]])) {
        const h = /** @type {WebGLShader} */ (gl.createShader(kind));
        gl.shaderSource(h, text);
        gl.compileShader(h);
        if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) bad.push(`${name}: ${gl.getShaderInfoLog(h)}`);
        gl.attachShader(p, h);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) bad.push(`${name}: ${gl.getProgramInfoLog(p)}`);
    };
    let n = 0;
    for (const [name, v, f] of [
      ['stone', s.STONE_V, s.STONE_F('')], ['metal', s.STONE_V, s.STONE_F('#define CUT\n#define METAL\n')],
      ['flame', s.FLAME_V, s.FLAME_F], ['halo', s.HALO_V, s.HALO_F], ['lay', s.LAY_V, s.LAY_F], ['thing', s.THING_V, s.THING_F],
      ['live', s.LIVE_V, s.LIVE_F], ['rail', s.RAIL_V, s.RAIL_F], ['page', s.PAGE_V, s.PAGE_F], ['round', s.ROUND_V, s.ROUND_F],
      ['cover', s.COVER_V(false), s.COVER_F], ['cover by day', s.COVER_V(false), s.DAYED(s.COVER_F)],
      ['light wall', s.COVER_V(false), s.LIGHT_WALL(false, false)], ['light wall in the floor', s.COVER_V(false), s.LIGHT_WALL(true, false)],
      ['light wall by day', s.COVER_V(false), s.LIGHT_WALL(true, true)], ['light floor', s.COVER_V(false), s.LIGHT_FLOOR],
      ['deep', s.COVER_V(false), s.DEEP_F], ['shine', s.SHINE_V, s.SHINE_F], ['back', s.BACK_V, s.BACK_F],
    ]) {
      make(name, v, f);
      n++;
    }
    return { n, bad };
  });
  assert.deepEqual(said, { n: 19, bad: [] });
  await page.close();
});
