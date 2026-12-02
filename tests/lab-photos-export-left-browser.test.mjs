// An export the page did not live to finish, offered again from the Library (app/export-left.js; the old Library's
// "The export of … did not finish"), and a recipe's XMP sidecar written beside its file (ui/export/runner.js `sidecar`):
// the plan kept in localStorage shows the Library's banner after a reload; Discard lets it go; Carry on goes to the Export
// screen and finishes at once, the JPEG and its `.xmp` both downloaded. A photo drawn by the test, at a phone's size.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, shellReady } from './helpers/editor.mjs';
import { until } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
const KEY = 'th.editor.export.run';
const RECIPE = { id: 'web', name: 'Web', on: true, format: 'jpeg', quality: 85, depth: 8, space: 'srgb', size: { mode: 'long', value: 600 }, sharpen: { for: 'screen', amount: 'standard' }, metadata: 'all', location: false, sidecar: true, file: '{name}' };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** A plan left as the runner keeps it, the page reloaded at the Library. */
async function leaveOne(page, id) {
  await page.evaluate(([KEY, id]) => localStorage.setItem(KEY, JSON.stringify({ photos: [id], recipes: ['web'], best: false, tta: 1, done: [], at: Date.now(), total: 1 })), [KEY, id]);
  await page.reload({ waitUntil: 'load' });
  await shellReady(page);
  await page.waitForSelector('.ed-screen[data-screen="library"]:not([hidden]) .lib-left:not([hidden])');
}

test('the Library offers an unfinished export: Discard lets it go; Carry on finishes it, its XMP sidecar beside the file', opts, async () => {
  const { context, page, errors } = await openEditor(browser, base, { context: { acceptDownloads: true } });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  const [id] = await addDrawn(page, [{ name: 'DSCF0042.JPG' }]);
  await page.evaluate(async ([r]) => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('export.recipes', [r]); await s.set('export.extra', {}); }, [RECIPE]);

  await leaveOne(page, id);
  assert.match(await page.locator('.lib-left').innerText(), /The export of DSCF0042 did not finish/);
  await page.locator('.lib-left .lib-btn', { hasText: 'Discard' }).tap();
  await page.waitForSelector('.lib-left', { state: 'hidden' });
  assert.equal(await page.evaluate((KEY) => localStorage.getItem(KEY), KEY), null, 'Discard lets the plan go');

  await leaveOne(page, id);
  await page.locator('.lib-left .lib-btn', { hasText: 'Carry on' }).tap();
  await page.waitForSelector('.ed-screen[data-screen="export"]:not([hidden])');
  await until(() => downloads.length >= 2, { timeout: 120_000, message: 'the file and its sidecar downloaded' });
  const names = downloads.map((d) => d.suggestedFilename()).sort();
  assert.deepEqual(names, ['DSCF0042.jpg', 'DSCF0042.xmp']);
  const xmp = await (await downloads.find((d) => d.suggestedFilename().endsWith('.xmp')).createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  assert.match(xmp, /crs:Exposure2012=/);
  await until(() => page.evaluate((KEY) => localStorage.getItem(KEY) === null, KEY), { message: 'the plan goes when it is done' });
  assert.deepEqual(errors.filter((e) => !/app\/zoom\.js/.test(e)), []);
  await context.close();
});
