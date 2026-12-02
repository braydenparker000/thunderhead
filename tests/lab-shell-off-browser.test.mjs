// With the new frame's switch off (no ?shell=2, no setting), the editor looks and behaves as it did before WP6 touched
// it: the same screens are drawn the same, to the pixel (docs/design/EDITOR-ARCHITECTURE.md §7.3 wave 0's rule, kept by
// wave 1). "Before" is this same tree with WP6's changed files served as they were at the wave-0 commit (page.route),
// so only WP6's changes are compared; the test skips where that commit is not in the checkout (a shallow clone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, launchOptions, addDrawn, openPhoto } from './helpers/editor.mjs';

const BASE = 'a23f2f8e';   // wave 0 merged: the editor before WP6
const FILES = ['boot.js', 'ui/tokens.css', 'ui/shell/shell.css', 'ui/settings/settings.css', 'app/timings.js', 'app/shown.js', 'editor.css', 'legacy.css', 'index.html'];
const old = /** @type {Record<string, string>} */ ({});
let why = process.env.SITE_URL ? 'local only (a software GPU)' : '';
if (!why) try { for (const f of FILES) old[f] = execFileSync('git', ['show', `${BASE}:frontend/lab/editor/${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { why = `${BASE} is not in this checkout`; }
const opts = { skip: why || false, timeout: 400_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** The editor's screens as pictures, `then` (WP6's files as they were) or now. @param {boolean} then */
async function pictures(then) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block', deviceScaleFactor: 1, reducedMotion: 'reduce' });
  if (then) await context.route((u) => FILES.some((f) => u.pathname === `${EDITOR_URL}${f}`), (route) => {
    const f = FILES.find((x) => new URL(route.request().url()).pathname === `${EDITOR_URL}${x}`);
    route.fulfill({ status: 200, contentType: /\.css$/.test(f) ? 'text/css' : /\.html$/.test(f) ? 'text/html' : 'text/javascript', body: old[f] });
  });
  const page = await context.newPage(), errors = [], shots = {};
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${EDITOR_URL}?shell=1&readback`, { waitUntil: "load" });   // (the old layout: ?shell=1 since the switch-over)
  await page.waitForSelector('#stage header');
  await page.waitForTimeout(800);
  shots.empty = await page.screenshot();
  const [id] = await addDrawn(page, [{ name: 'IMG_0011.jpg' }, { name: 'IMG_0012.jpg', hue: 140 }]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#stage button img');
  await page.waitForTimeout(1200);
  shots.library = await page.screenshot();
  await openPhoto(page, id);
  await page.waitForTimeout(1500);
  shots.edit = await page.screenshot({ mask: [page.locator('#stage [data-keep]')] });   // (the developed picture's own noise is the engine's)
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Crop' })));
  await page.waitForTimeout(1200);
  shots.crop = await page.screenshot({ mask: [page.locator('#stage [data-keep]')] });
  shots.history = await page.evaluate(() => [history.length, JSON.stringify(history.state)]);
  await context.close();
  return { shots, errors };
}

test('switch off: the old editor draws as it did before WP6, screen for screen', opts, async () => {
  const before = await pictures(true), now = await pictures(false);
  assert.deepEqual(now.errors, before.errors);
  assert.deepEqual(now.shots.history, before.shots.history, 'the same history entries');
  // compared in a page: the share of pixels that differ by more than a few levels
  const page = await browser.newPage();
  for (const k of ['empty', 'library', 'edit', 'crop']) {
    const share = await page.evaluate(async ([a, b]) => {
      const load = async (b64) => { const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
      const [x, y] = [await load(a), await load(b)];
      if (x.width !== y.width || x.height !== y.height) return 1;
      let n = 0;
      for (let i = 0; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 12) n++;
      return n / (x.width * x.height);
    }, [before.shots[k].toString('base64'), now.shots[k].toString('base64')]);
    assert.ok(share < 0.002, `${k}: ${(share * 100).toFixed(2)} % of pixels differ`);
  }
  await page.close();
});
