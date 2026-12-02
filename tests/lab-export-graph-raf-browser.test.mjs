// The Export screen on a RAF on the render graph (the default pipeline: ui/export/deps.js `exportPhoto` → graph/export.js),
// driven as the owner does it, at a phone's size. Every other export test used a JPEG-kind photo (the classic path) or
// called the engine directly, so a graph export of a RAF failed at the JPEG writer unseen (`no JPEG encoder`: the graph's
// export was not given the decoder thread's encoder). The photo is the made-up one (engine/known.js) laid in as a RAF in
// the Library: a synthetic RAF file (tests/fixtures/make-raf.mjs) whose sensor data the graph is handed already decoded,
// as copy-kept.js `graphSource` hands it a kept copy. Checked: the JPEG comes out, decodes, is the size asked, and its
// pixels are the 100 % view's (the graph's own render of the same edit) within a JPEG's error; the PNG and the 16-bit
// TIFF in Display P3 come out too, their sizes and colour space read from their bytes; the export's timing is kept
// (app/timings.js `save`, graph: 1), as today's export keeps it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, EDITOR_URL } from './helpers/editor.mjs';
import { makeRaf } from './fixtures/make-raf.mjs';
import { until } from './fixtures/waits.mjs';

const sharp = createRequire(import.meta.url)('sharp');
const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 900_000 };
const N = 720;   // the made-up sensor's side (at 100 % larger than the photo's window both ways, so a double tap's spot is kept, never held to an edge)
const RECIPES = [
  { id: 'web', name: 'Web', on: true, format: 'jpeg', quality: 95, depth: 8, space: 'srgb', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'all', location: false, sidecar: false, file: '{name}_{recipe}' },
  { id: 'png', name: 'Png', on: true, format: 'png', quality: 100, depth: 8, space: 'srgb', size: { mode: 'long', value: 300 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'none', location: false, sidecar: false, file: '{name}_{recipe}' },
  { id: 'print', name: 'Print', on: true, format: 'tiff', quality: 100, depth: 16, space: 'display-p3', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'copyright', location: false, sidecar: false, file: '{name}' },
];
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(launchOptions()); });
after(async () => { await browser?.close(); server?.close(); });

/** What a file says of itself, from its bytes (as tests/lab-export-screen-browser.test.mjs reads them). @param {Buffer} b */
function facts(b) {
  const be16 = (t) => Buffer.from(t, 'utf16le').swap16(), p3 = b.includes(be16('Display P3'));
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xc2) return { format: 'jpeg', bits: b[i + 4], w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), p3 };
      i += 2 + len;
    }
  }
  if (b.toString('latin1', 1, 4) === 'PNG') return { format: 'png', bits: b[24], w: b.readUInt32BE(16), h: b.readUInt32BE(20), p3 };
  if (b.toString('latin1', 0, 2) === 'II') {
    const ifd = b.readUInt32LE(4), n = b.readUInt16LE(ifd), tags = new Map();
    for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; tags.set(b.readUInt16LE(e), { type: b.readUInt16LE(e + 2), count: b.readUInt32LE(e + 4), at: e + 8 }); }
    const v = (t) => { const x = tags.get(t); return x.type === 3 && x.count === 1 ? b.readUInt16LE(x.at) : b.readUInt32LE(x.at); };
    const bps = tags.get(258), bits = bps.count === 1 ? b.readUInt16LE(bps.at) : b.readUInt16LE(b.readUInt32LE(bps.at));
    return { format: 'tiff', bits, w: v(256), h: v(257), p3 };
  }
  return { format: 'unknown' };
}

/** The editor at a phone's size with the made-up RAF in the Library, opened on the render graph as the Library opens it. */
async function rafOnGraph() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true });
  const page = await context.newPage(), errors = [], downloads = [];
  page.on('pageerror', (e) => errors.push(String(e.stack).split('\n').slice(0, 4).join(' | ')));
  page.on('download', (d) => downloads.push(d));
  await context.addInitScript(() => { /** @type {any} */ (globalThis).thFlip = { failOpen: 0, stall: false, watch: 600_000 }; try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {} });
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  await page.waitForSelector('#ed-shell');
  const jpeg = await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();
  const raf = Buffer.from(makeRaf(new Uint8Array(jpeg), { width: 320, height: 320 }));
  // the RAF in the Library; the graph handed its sensor data decoded (the made-up photo), then the photo opened as the Library opens it
  const id = await page.evaluate(async ([b64, N]) => {
    const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const store = await import('/photos/app/store.js'), s = await import('/photos/app/settings.js'); await s.ready;
    await s.set('render.pipeline', 'graph'); await s.set('export.recipes', []);
    await store.add([new File([a], 'DSCF0042.RAF', { lastModified: 1_700_000_000_000 })], () => {});
    const id = store.photos().find((p) => p.name === 'DSCF0042.RAF').id;
    const { known } = await import('/lab/engine/known.js'), sp = await import('/lab/engine/graph/nodes/sensor-photo.js'), k = known(N);
    sp.remember(id, { decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } } });
    (await import('/photos/app/bus.js')).emit('library:open', { id });
    return id;
  }, [raf.toString('base64'), N]);
  await until(() => page.evaluate(async (id) => { const S = await import('/photos/app/session.js'); return S.current()?.id === id && S.ready && S.pipeline() === 'graph' && !!S.photo(); }, id), { timeout: 300_000, message: 'the RAF opens on the graph' });
  return { context, page, errors, downloads, id };
}

test('the Export screen on a RAF on the render graph: JPEG (pixels as the 100 % view), PNG and 16-bit P3 TIFF come out', opts, async () => {
  const { context, page, errors, downloads } = await rafOnGraph();
  // the Export screen, the three recipes on, by the classic method (Starfish needs the network: none here)
  await page.evaluate(async (R) => {
    const settings = await import('/photos/app/settings.js'); await settings.set('export.recipes', R); await settings.set('export.extra', {}); await settings.set('export.method', 'classic');
    await import('/photos/ui/export/index.js');
    window.XR = await import('/photos/ui/export/runner.js');
    (await import('/photos/app/router.js')).go({ screen: 'export', photos: 'open', from: 'editor' });
  }, RECIPES);
  await page.waitForSelector('[data-screen=export] .xp-body .xp-sec');
  assert.equal(await page.evaluate(async () => (await import('/photos/ui/export/deps.js')).way()), 'graph', 'the export runs through the graph');
  await page.waitForFunction(() => /3\s*files/.test(document.querySelector('.xp-eq')?.innerText || ''));
  await page.tap('.xp-go');
  await page.waitForFunction(() => ['done', 'failed', 'cancelled'].includes(window.XR.run.status), null, { timeout: 600_000 });
  const why = await page.evaluate(() => window.XR.run.rows.map((x) => `${x.job.file}: ${x.state} ${x.why || ''}`));
  assert.equal(await page.evaluate(() => window.XR.run.status), 'done', why.join('; '));
  assert.deepEqual(await page.evaluate(() => window.XR.run.rows.map((x) => x.state)), ['done', 'done', 'done'], why.join('; '));
  await until(() => downloads.length >= 3, { message: 'three files downloaded' });
  const files = await Promise.all(downloads.map(async (d) => ({ name: d.suggestedFilename(), bytes: await readFile(await d.path()) })));
  const by = Object.fromEntries(files.map((f) => [f.name.split('.').pop(), { name: f.name, bytes: f.bytes, ...facts(f.bytes) }]));
  const [W, H] = await page.evaluate(async () => (await import('/photos/app/session.js')).shape());
  assert.deepEqual([by.jpg?.format, by.jpg?.bits, by.jpg?.w, by.jpg?.h, by.jpg?.name], ['jpeg', 8, W, H, 'DSCF0042_Web.jpg'], why.join('; '));
  assert.deepEqual([by.png?.format, by.png?.w, by.png?.h], ['png', Math.round((300 * W) / Math.max(W, H)), Math.round((300 * H) / Math.max(W, H))]);
  assert.deepEqual([by.tif?.format, by.tif?.bits, by.tif?.w, by.tif?.h, by.tif?.p3], ['tiff', 16, W, H, true]);

  // the JPEG decodes, and its pixels are the 100 % view's (the graph's render of the same edit at L0, as the viewport draws it)
  const got = await sharp(by.jpg.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([got.info.width, got.info.height], [W, H]);
  const view = await page.evaluate(async () => {
    const S = await import('/photos/app/session.js'), E = await import('/photos/app/session/edit.js'), ph = S.photo();
    const r = await ph.render({ edit: E.edit(), region: 'all', level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false } });
    const d = new Uint8Array(r.words.buffer, r.words.byteOffset, r.rect.w * r.rect.h * 4); let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode(...d.subarray(i, i + 32768));
    return { w: r.rect.w, h: r.rect.h, b64: btoa(s) };
  });
  assert.deepEqual([view.w, view.h], [W, H]);
  const v = Buffer.from(view.b64, 'base64');
  let sum = 0, big = 0; const n = W * H;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const d = Math.abs(got.data[i * 3 + c] - v[i * 4 + c]); sum += d; if (d > 24) big++; }
  const mean = sum / (n * 3); console.log(`JPEG against the 100 % view: mean ${mean.toFixed(3)}, ${big} values off by more than 24`);
  assert.ok(mean < 2.5 && big / (n * 3) < 0.01, `the JPEG is the 100 % view within a JPEG's error: mean ${mean.toFixed(2)}, ${big} values off by more than 24`);
  // the export's timing is kept, as today's export keeps it (the Export board's estimate reads it: app/eta.js)
  const t = await page.evaluate(async () => (await import('/photos/app/timings.js')).kept().filter((x) => x.kind === 'save'));
  assert.ok(t.length === 2 && t.every((x) => x.graph === 1 && x.ms > 0 && x.px > 0) && t.reduce((n, x) => n + x.files, 0) === 3, JSON.stringify(t));   // (one development a colour space: sRGB's two files, P3's one)
  assert.deepEqual(errors.filter((e) => !/at scale \(.*app\/zoom\.js/.test(e)), []);
  await context.close();
});

test('on the RAF on the graph: a double tap (touch, and a mouse double-click) goes to 100 % about the spot and back; pinch and pan by touch; the 100 % view is timed', opts, async () => {
  const { context, page, errors } = await rafOnGraph();
  const V = '/photos/ui/viewer/viewer.js', zoomed = () => page.evaluate(async (V) => (await import(V)).zoomed(), V);
  const at = (u, v) => page.evaluate(async ([V, u, v]) => { const t = (await import(V)).transform(); return [t.left + t.width * u, t.top + t.height * v]; }, [V, u, v]);
  const under = (x, y) => page.evaluate(async ([V, x, y]) => (await import(V)).toPicture(x, y), [V, x, y]);
  const fitted = () => until(async () => (await zoomed()).on === false, { timeout: 30_000, message: 'back to fit' });
  await page.waitForSelector('.vw .vw-graph');
  await until(() => page.evaluate(async () => { const d = await import('/photos/ui/viewer/deps.js'); return d.drawer().kind === 'graph' && ['preview', 'full'].includes(d.stage().stage); }), { timeout: 120_000, message: 'the graph draws the photo' });
  /** The page at rest: the viewport making nothing and the zoom resting (the software GPU holds the page's thread while it
   * draws, and Playwright sends a tap's second touch only once the first is heard: taps sent mid-draw arrive seconds apart). */
  const idle = () => until(() => page.evaluate(async () => { const d = await import('/photos/ui/viewer/deps.js'), Z = await import('/photos/app/zoom.js'), s = d.stage(); return !s.label && s.progress === 1 && Z.info().rest; }), { timeout: 120_000, message: 'the view at rest' });
  await idle();
  const [x, y] = await at(0.3, 0.4);
  const top = () => page.evaluate(() => document.querySelector('.vw-slot')?.getBoundingClientRect().top);
  console.log('DBG top', await top());
  // a double tap of the finger (Playwright's touchscreen: touch → pointer events), then again: 100 % with the spot kept under the finger, then fit
  await page.evaluate(() => { window.EV = []; for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend']) addEventListener(t, (e) => window.EV.push(`${t} ${Math.round(e.timeStamp)} ${Math.round(performance.now())} ${e.target?.className || e.target?.tagName}`), { capture: true }); });
  const t0 = Date.now(); await page.touchscreen.tap(x, y); const t1 = Date.now(); await page.touchscreen.tap(x, y); console.log('DBG taps', t1 - t0, Date.now() - t1);
  try { await until(async () => (await zoomed()).pct === 100, { timeout: 30_000, message: 'a double tap went to 100 %' }); } catch (e) { console.log('DBG', JSON.stringify(await page.evaluate(() => window.EV)), JSON.stringify(await zoomed()), JSON.stringify(await page.evaluate(async () => { const Z = await import('/photos/app/zoom.js'); return Z.state(); }))); throw e; }
  try {
    await until(async () => { const p = await under(x, y); return Math.abs(p.u - 0.3) < 0.005 && Math.abs(p.v - 0.4) < 0.005; }, { timeout: 10_000, message: 'the tapped spot stays under the finger' });
  } catch (e) { console.log('DBG2', await top(), x, y, JSON.stringify(await under(x, y)), JSON.stringify(await page.evaluate(() => window.EV)), JSON.stringify(await page.evaluate(async () => { const Z = await import('/photos/app/zoom.js'); return Z.state(); }))); throw e; }
  // the 100 % view's times (app/timings.js `detail`, as the classic zoom keeps them), from where it came to rest
  await until(() => page.evaluate(async () => (await import('/photos/app/timings.js')).kept().some((t) => t.kind === 'detail' && t.graph === 1 && t.stage === 'full')), { timeout: 120_000, message: 'the 100 % view\'s full detail is timed' });
  const times = await page.evaluate(async () => (await import('/photos/app/timings.js')).kept().filter((t) => t.kind === 'detail' && t.graph === 1));
  assert.ok(times.every((t) => t.ms >= 0 && t.px > 0), JSON.stringify(times));
  // a one-finger drag at 100 % moves the photo; a double tap goes back to fit
  const cdp = await context.newCDPSession(page), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([px, py], id) => ({ x: px, y: py, id })) });
  const before = await under(206, 300);
  await touch('touchStart', [[206, 300]]); for (let k = 1; k <= 8; k++) await touch('touchMove', [[206 + k * 8, 300]]); await touch('touchEnd', []);
  await until(async () => (await under(206, 300)).u < before.u - 0.02, { timeout: 10_000, message: 'a drag moves the photo' });
  await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
  await fitted();
  // the mouse: a double-click, then another
  await page.mouse.dblclick(x, y);
  await until(async () => (await zoomed()).pct === 100, { timeout: 30_000, message: 'a double-click went to 100 %' });
  await page.mouse.dblclick(x, y);
  await fitted();
  // two fingers spreading: past fit
  const [cx, cy] = await at(0.5, 0.5);
  await touch('touchStart', [[cx - 30, cy]]); await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
  for (let d = 34; d <= 90; d += 4) await touch('touchMove', [[cx - d, cy], [cx + d, cy]]);
  await touch('touchEnd', []);
  await until(async () => (await zoomed()).on, { timeout: 10_000, message: 'a pinch zooms' });
  assert.deepEqual(errors, []);
  await context.close();
});
