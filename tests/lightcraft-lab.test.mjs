// The LightCraft test page (/lab/lightcraft/, engine/lightcraft-web/README.md): the committed build matches
// its recorded hashes; on a phone-sized screen the page asks for the desktop layout and starts LightCraft
// under its own CSP with no violation; and a real RAF (raw.pixls.us's public CC0 X-E5 sample, downloaded at
// test time into a temp directory by tests/fixtures/sample-raf.mjs, never committed) picked with Import Photos…
// imports and opens in Detail without the app panicking, which at the pinned commit it did until patches/web-clock.diff.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { check, LIGHTCRAFT } from '../scripts/lightcraft-web.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const live = Boolean(process.env.SITE_URL);
let server, browser, base;
before(async () => {
  if (live) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

test('the committed LightCraft build matches its recorded hashes and pin', () => {
  const { build, bad } = check();
  assert.deepEqual(bad, []);
  assert.equal(build.lightcraft.rev, LIGHTCRAFT.rev);
});

/** A phone-sized page on /lab/lightcraft/, with what it and its workers logged and any CSP violation.
 * `isolated`: the COOP and COEP our service worker gives the page on the site (sw.js), added here. */
async function open({ isolated = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  if (isolated) {
    await context.route('**/lab/lightcraft/**', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' } });
    });
  }
  const page = await context.newPage(), errors = [], logs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => logs.push(m.text()));
  page.on('worker', (w) => w.on('console', (m) => logs.push(`worker: ${m.text()}`)));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.log(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`)));
  await page.goto(`${base}/lab/lightcraft/${isolated ? '' : '?workers=1'}`);
  await page.waitForFunction(() => globalThis.lightcraft, null, { timeout: 60_000 });
  const cmd = (id, params = {}) => page.evaluate(async ([i, p]) => JSON.parse(await globalThis.lightcraft.command(i, JSON.stringify(p))), [id, params]);
  return { context, page, errors, logs, cmd };
}

test('starts with the desktop layout on a phone, under its CSP', { skip: live && 'local only', timeout: 120_000 }, async () => {
  const { context, page, errors, logs, cmd } = await open();
  // egui's zoom is set from the canvas so the UI is 980 points wide (patches/desktop-layout.diff)
  assert.equal(await page.evaluate(() => globalThis.lightcraftLayoutWidth), 980);
  assert.ok((await cmd('library.info')).photos > 0, 'the demo library is open');
  assert.deepEqual(logs.filter((l) => /CSP violation|panicked/.test(l)), []);
  assert.deepEqual(errors, []);
  await context.close();
});

const got = live ? { why: 'local only' } : process.env.TH_OFFLINE ? { why: 'TH_OFFLINE is set' } : sampleRaf();
test('an X-E5 RAF picked with Import Photos… imports and opens in Detail and at 1:1 on threads, without a panic', { skip: got.why ?? false, timeout: 480_000 }, async () => {
  const { context, page, errors, logs, cmd } = await open({ isolated: true });
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  assert.match(page.url(), /workers=2/, 'two render workers, each with its own threads');
  const before = (await cmd('library.state')).visibleCount;
  // File ▸ Import Photos… opens the browser's file picker, as the owner's tap does
  const chooser = page.waitForEvent('filechooser', { timeout: 30_000 });
  await cmd('file.addPhotos');
  await (await chooser).setFiles(got.file);
  let state;
  for (let i = 0; i < 600 && (state = await cmd('library.state')).visibleCount <= before; i++) await page.waitForTimeout(200);
  assert.equal(state.visibleCount, before + 1, 'the RAF is in the library');
  const settle = async () => {
    for (let i = 0, quiet = 0; i < 1200 && quiet < 5; i++) {
      const s = await cmd('web.stats');
      quiet = s.renderQueue || s.rendersInFlight ? 0 : quiet + 1;
      await page.waitForTimeout(100);
    }
  };
  await cmd('library.select', { ids: [state.selection.active] });
  await cmd('view.detail');
  await settle();
  await cmd('view.zoomToggle'); // 1:1: the full-size decode, on the render worker's threads
  await settle();
  // a worker that could not start its threads says so and renders on one (worker.js)
  assert.deepEqual(logs.filter((l) => /one thread/.test(l)), []);
  // an export of 6 MP renders in bands (patches/export-bands.diff) and downloads, with no folder asked for
  await cmd('view.zoomToggle');
  const download = page.waitForEvent('download', { timeout: 240_000 });
  const exported = await cmd('app.export', { format: 'jpeg', quality: 85, width: 3000 });
  assert.deepEqual([exported.files[0].width, exported.files[0].height], [3000, 2000]);
  assert.match((await download).suggestedFilename(), /\.jpg$/);
  // a failed render of the photo logs `render Main, PhotoId(n), …: why` (ui-egui render.rs)
  assert.deepEqual(logs.filter((l) => /panicked|CSP violation|render Main, PhotoId/.test(l)), []);
  assert.deepEqual(errors, []);
  await context.close();
});
