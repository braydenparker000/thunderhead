// Two of the editor's smaller faults, each held (engine/raw/AUDIT.md): a decode that fails inside the decoder's thread
// sends the next request to a new thread, which works (2.1); and a frame that starts while the next photo is opening is
// waited for before the photo before is let go, never read back from memory already given up. (The old boards' name
// sheet and plate-motion cases went with the old layout, 2026-12-02.) The photos are JPEGs drawn by the test, on a software GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { shellReady } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('a decode that fails inside the decoder\'s thread sends the next request to a new thread, which works', opts, async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load' });
  const out = await page.evaluate(async () => {
    const W = window.Worker; let made = 0;
    window.Worker = class extends W { constructor(...a) { super(...a); made++; } };
    const d = await import('/photos/app/decoder.js');
    const before = made;
    // a file that says it is a Fujifilm RAF and is not: the thread answers with an error
    const bad = new Uint8Array(4096); bad.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201FF383501'));
    const failed = await d.frame(bad.buffer).then(() => false, (e) => String(e.message || e));
    const after1 = made;
    const band = await d.jpegBand(new Uint8Array(16 * 16 * 3).fill(128), 16, 16, 90, false).then((b) => b.length, (e) => String(e));
    return { before, failed, after1, made, band };
  });
  assert.ok(out.failed, 'the bad file failed');
  assert.equal(out.made, out.after1 + 1, 'the next request started a new thread');
  assert.ok(typeof out.band === 'number' && out.band > 100, `the new thread answered (${out.band})`);
  await context.close();
});

test('a frame that starts while the next photo opens is waited for before the photo before is let go', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load' });
  await shellReady(page);
  const rounds = await page.evaluate(async () => {
    const mk = async (name, hue) => { const c = new OffscreenCanvas(600, 400), g = c.getContext('2d'); g.fillStyle = `hsl(${hue} 50% 50%)`; g.fillRect(0, 0, 600, 400); return new File([await c.convertToBlob({ type: 'image/jpeg' })], name, { type: 'image/jpeg', lastModified: 1_700_000_000_000 + hue }); };
    const store = await import('/photos/app/store.js'), p = await import('/photos/app/session.js');
    await store.add([await mk('IMG_0021.jpg', 10), await mk('IMG_0022.jpg', 200)], () => {});
    const ids = store.photos().map((x) => x.id), calm = async () => { for (let i = 0; i < 2400 && !(p.ready && (p.pipeline() === 'graph' || p.whole()) && !p.busy()); i++) await new Promise((r) => setTimeout(r, 50)); };
    await p.open(ids[0]); await calm();
    for (let k = 1; k <= 3; k++) { const o = p.open(ids[k % 2]); p.draw(); await o; await calm(); }   // (before: each of these read a freed buffer)
    return 3;
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));   // the frames begun last have run
  assert.equal(rounds, 3);
  assert.deepEqual(errors, [], 'no frame read memory its photo had given up');
  await context.close();
});
