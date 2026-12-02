// The editor's photos on the phone (frontend/lab/editor/app/store.js): an import the phone has no room for says so and
// leaves nothing behind (an original with no record would come back as "Recovered"); a stack's file with no record is
// left where it is. Run in Chromium; the engine's wasm is not served (nothing is decoded).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { shellReady } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 120_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

async function open() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  await context.route('**/*.wasm', (route) => route.abort());
  const page = await context.newPage();
  await page.goto(`${base}/lab/editor/`, { waitUntil: 'load' });
  await shellReady(page);
  return { context, page };
}
const files = (page, folder) => page.evaluate(async (folder) => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }), out = []; for await (const k of d.keys()) out.push(k); return out.sort(); }, folder);

test('an import the phone has no room for says so and leaves no file behind', opts, async () => {
  const { context, page } = await open();
  const got = await page.evaluate(async () => {
    const s = await import('/lab/editor/app/store.js');
    const c = new OffscreenCanvas(120, 80); c.getContext('2d').fillRect(0, 0, 60, 40);
    const jpeg = await c.convertToBlob({ type: 'image/jpeg' }), file = (n) => new File([jpeg], n, { type: 'image/jpeg', lastModified: 1_700_000_000_000 });
    // the disk fills as the original is written
    const write = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = function () { return Promise.reject(new DOMException('full', 'QuotaExceededError')); };
    const full = await s.add([file('FULL.jpg')], () => {});
    FileSystemWritableFileStream.prototype.write = write;
    // the browser says there is no room before it starts
    const estimate = navigator.storage.estimate;
    navigator.storage.estimate = async () => ({ quota: 1000, usage: 990 });
    const none = await s.add([file('NONE.jpg')], () => {});
    navigator.storage.estimate = estimate;
    return { full, none, photos: s.photos().length };
  });
  assert.deepEqual(got, { full: { added: 0, had: 0, bad: 0, full: 1 }, none: { added: 0, had: 0, bad: 0, full: 1 }, photos: 0 });
  for (const folder of ['raw', 'jpg', 'grid']) assert.deepEqual(await files(page, folder), [], `nothing left in ${folder}/`);
  await context.close();
});

test("a stack's file with no record is left where it is", opts, async () => {
  const { context, page } = await open();
  await page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw', { create: true });
    const w = await (await d.getFileHandle('00000000-0000-4000-8000-00000000beef.stk', { create: true })).createWritable(); await w.write(new Uint8Array(64)); await w.close();
    await (await import('/lab/editor/app/store.js')).sweep(0);
  });
  assert.deepEqual(await files(page, 'raw'), ['00000000-0000-4000-8000-00000000beef.stk']);
  await context.close();
});
