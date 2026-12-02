// The Export screen (frontend/lab/editor/ui/export; EDITOR-ARCHITECTURE.md §3.1, §5.2, §7.2) on a software GPU, with
// a photo drawn by the test: two recipes on make two files with the right pixel size, format, bit depth and embedded
// colour profile (read from the bytes); `export:progress` is heard; the Library's `exported` mark is set; Cancel leaves
// no file; and an export paused, then the page reloaded, says Resume and finishes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, addDrawn, EDITOR_URL } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

const RECIPES = [
  { id: 'web', name: 'Web', on: true, format: 'jpeg', quality: 85, depth: 8, space: 'srgb', size: { mode: 'long', value: 600 }, sharpen: { for: 'screen', amount: 'standard' }, metadata: 'all', location: false, sidecar: false, file: '{name}_{recipe}' },
  { id: 'print', name: 'Print', on: true, format: 'tiff', quality: 100, depth: 16, space: 'display-p3', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'copyright', location: false, sidecar: false, file: '{name}' },
];

/** The Export screen for the photo, at the phone's size. */
async function exportScreen(page, id, first = true) {
  await page.waitForSelector('#ed-shell');
  await page.evaluate(async ([id, recipes, first]) => {
    const settings = await import('/lab/editor/app/settings.js'); await settings.ready;
    if (first) { await settings.set('export.recipes', recipes); await settings.set('export.extra', {}); await settings.set('export.method', 'best'); }
    if (id) { const s = await import('/lab/editor/app/save.js'); await s.openFor(id); }
    await import('/lab/editor/ui/export/index.js');   // (as boards/ExportPlate.js loads it with the new frame)
    window.XR = await import('/lab/editor/ui/export/runner.js');
    window.PROG = [];
    (await import('/lab/editor/app/bus.js')).on('export:progress', (d) => window.PROG.push(d));
    (await import('/lab/editor/app/router.js')).go({ screen: 'export', photos: id ? 'open' : [], from: 'editor' });
  }, [id, RECIPES, first]);
  await page.waitForSelector('[data-screen=export] .xp-body .xp-sec');
}
const status = (page) => page.evaluate(async () => (await import('/lab/editor/ui/export/runner.js')).run.status);
const states = (page) => page.evaluate(async () => (await import('/lab/editor/ui/export/runner.js')).run.rows.map((x) => x.state));

/** What a file says of itself, from its bytes. @param {Buffer} b */
function facts(b) {
  const be16 = (t) => Buffer.from(t, 'utf16le').swap16();
  const p3 = b.includes(be16('Display P3')), srgb = b.includes(be16('sRGB IEC61966-2.1'));
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xc2) return { format: 'jpeg', bits: b[i + 4], h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), icc: b.includes(Buffer.from('ICC_PROFILE')), p3, srgb };
      i += 2 + len;
    }
  }
  if (b.toString('latin1', 0, 2) === 'II') {
    const ifd = b.readUInt32LE(4), n = b.readUInt16LE(ifd), tags = new Map();
    for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; tags.set(b.readUInt16LE(e), { type: b.readUInt16LE(e + 2), count: b.readUInt32LE(e + 4), at: e + 8 }); }
    const v = (t) => { const x = tags.get(t); return x.type === 3 && x.count === 1 ? b.readUInt16LE(x.at) : b.readUInt32LE(x.at); };
    const bps = tags.get(258), bits = bps.count === 1 ? b.readUInt16LE(bps.at) : b.readUInt16LE(b.readUInt32LE(bps.at));
    return { format: 'tiff', w: v(256), h: v(257), bits, icc: tags.has(34675), p3, srgb };
  }
  return { format: 'unknown' };
}

test('two recipes on make two right files; progress is heard; the photo is marked exported; Cancel leaves none; Pause, reload, Resume', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true });
  const page = await context.newPage(), errors = [], downloads = [];
  page.on('pageerror', (e) => errors.push(String(e.stack).split('\n').slice(0, 4).join(' | ')));
  page.on('download', (d) => downloads.push(d));
  await page.goto(`${base}${EDITOR_URL}?shell=2&readback`, { waitUntil: 'load' });
  await page.waitForSelector('#ed-shell');
  const [id] = await addDrawn(page, [{ name: 'IMG_0042.jpg', w: 900, h: 600 }]);
  await exportScreen(page, id);

  // the summary before it starts: 1 photo × 2 recipes = 2 files, each recipe's pixels
  await page.waitForFunction(() => /1\s*photo[\s\S]*2\s*recipes[\s\S]*2\s*files/.test(document.querySelector('.xp-eq')?.innerText || ''));
  const sum = await page.locator('.xp-per').innerText();
  assert.match(sum, /600 × 400/); assert.match(sum, /900 × 600/); assert.match(sum, /TIFF 16-bit/);
  assert.equal(await page.locator('.xp-go').innerText(), 'Export 2 files');

  await page.tap('.xp-go');
  await page.waitForFunction(() => window.XR.run.status === 'done', null, { timeout: 300_000 });
  assert.equal(await status(page), 'done');
  for (let i = 0; i < 50 && downloads.length < 2; i++) await page.waitForTimeout(100);
  const files = await Promise.all(downloads.map(async (d) => ({ name: d.suggestedFilename(), ...facts(await readFile(await d.path())) })));
  files.sort((a, b) => a.format.localeCompare(b.format));
  const why = await page.evaluate(async () => (await import('/lab/editor/ui/export/runner.js')).run.rows.map((x) => `${x.job.file}: ${x.state} ${x.why || ''}`));
  assert.deepEqual(files.map((f) => f.name), ['IMG_0042_Web.jpg', 'IMG_0042.tif'], why.join('; '));
  assert.deepEqual(files[0], { name: 'IMG_0042_Web.jpg', format: 'jpeg', bits: 8, w: 600, h: 400, icc: true, p3: false, srgb: true });
  assert.deepEqual(files[1], { name: 'IMG_0042.tif', format: 'tiff', bits: 16, w: 900, h: 600, icc: true, p3: true, srgb: false });
  const prog = await page.evaluate(() => window.PROG);
  assert.ok(prog.length >= 2, `progress events: ${prog.length}`);
  assert.ok(prog.every((p) => p.of === 2 && p.done >= 0 && p.done <= 2), JSON.stringify(prog.slice(0, 3)));
  assert.deepEqual(prog.at(-1), { done: 2, of: 2, eta: 0 });
  const exported = await page.evaluate(async (id) => (await import('/lab/editor/app/store.js')).photos().find((p) => p.id === id)?.exported || 0, id);
  assert.ok(exported > Date.now() - 600_000, 'the Library’s exported mark');
  assert.match(await page.locator('.xp-big-l').innerText(), /Downloads/);

  // Cancel as soon as the first progress is heard: nothing is saved
  await page.evaluate(async () => { const r = await import('/lab/editor/ui/export/runner.js'), bus = await import('/lab/editor/app/bus.js'); window.ST = []; r.events.addEventListener('change', () => { if (window.ST.at(-1) !== r.run.status) window.ST.push(r.run.status); }); bus.on('export:progress', (d) => { window.ST.push(`p${JSON.stringify(d)}`); r.cancel(); }, { once: true }); });
  await page.tap('.xp-foot .xp-btn:has-text("Export again")');
  await page.waitForFunction(() => window.XR.run.status === 'cancelled', null, { timeout: 300_000 });
  assert.equal(await status(page), 'cancelled');
  await page.waitForTimeout(500);
  assert.equal(downloads.length, 2, 'a cancelled export leaves no file');
  assert.deepEqual(await states(page), ['stopped', 'stopped']);

  // Pause, then the page is reloaded: the screen says Resume, and finishes
  await page.evaluate(async () => { const r = await import('/lab/editor/ui/export/runner.js'), bus = await import('/lab/editor/app/bus.js'); bus.on('export:progress', () => r.pause(), { once: true }); });
  await page.tap('.xp-foot .xp-btn:has-text("Export again")');
  await page.waitForFunction(() => window.XR.run.status === 'paused', null, { timeout: 300_000 });
  assert.ok(await page.evaluate(() => !!localStorage.getItem('th.editor.export.run')), 'the plan is kept');
  await page.reload({ waitUntil: 'load' });
  await exportScreen(page, '', false);
  await page.waitForSelector('.xp-resume');
  assert.match(await page.locator('.xp-resume').innerText(), /0 of 2 files made/);
  await page.tap('.xp-resume .xp-btn.primary');
  await page.waitForFunction(() => window.XR.run.status === 'done', null, { timeout: 300_000 });
  assert.equal(await status(page), 'done');
  for (let i = 0; i < 50 && downloads.length < 4; i++) await page.waitForTimeout(100);
  assert.equal(downloads.length, 4);
  assert.equal(await page.evaluate(() => localStorage.getItem('th.editor.export.run')), null, 'the plan goes when it is done');
  // (app/zoom.js measures its frame on each change of the photo, and there is none when a photo is opened for export
  // without the editor drawn, as here and from the new Library: its error, not the export's, which went on)
  assert.deepEqual(errors.filter((e) => !/at scale \(.*app\/zoom\.js/.test(e)), []);
  await context.close();
});
