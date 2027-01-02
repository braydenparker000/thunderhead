// The new Library's import, records and storage (frontend/photos/ui/library/, app/store.js, EDITOR-ARCHITECTURE.md
// §2.5, §4.6, §9, WP9), with JPEGs drawn by the test: the screen before the copy marks the photos
// already here and leaves them out, puts the new ones in an album; an import with no room says so and leaves nothing
// behind; a record from before the Library's fields keeps every field it had and still shows after a reload; the
// film simulation, size and frame number are read from the Exif and maker notes, also for photos brought in before;
// the info sheet keeps keywords and a caption; Storage frees the kept views; another tab holding the old database is
// said plainly ("Photos is open in another tab: close it"); `importOriginal` brings a backup's original back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, addDrawn } from './helpers/editor.mjs';
import { PHONES, launchOptions, openLibrary, reload, seed, settled } from './lab-library-helpers.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 240_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** Drawn JPEGs as the file chooser takes them. @param {import('playwright').Page} page @param {string[]} names */
const drawn = (page, names) => page.evaluate((names) => Promise.all(names.map(async (name, k) => {
  const c = new OffscreenCanvas(480, 320), g = c.getContext('2d'); g.fillStyle = `hsl(${k * 50} 45% 40%)`; g.fillRect(0, 0, 480, 320); g.fillStyle = '#ddd'; g.fillRect(120, 80, 240, 160);
  return { name, mimeType: 'image/jpeg', buffer: [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer())] };
})), names).then((l) => l.map((f) => ({ ...f, buffer: Buffer.from(f.buffer) })));
const chooseFiles = async (page, files) => {
  await page.getByRole('button', { name: /^Import( photos)?$/ }).click();   // (an empty Library has one key, in its middle)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Choose photos').click()]);
  await chooser.setFiles(files);
  await page.waitForSelector('.lib-imp');   // (one day: open at once)
};
/** Polls the page until `fn(arg)` is true (an async check, which waitForFunction would take as true at once). */
const until = async (page, fn, arg, ms = 20_000) => { const end = Date.now() + ms; while (!(await page.evaluate(fn, arg))) { if (Date.now() > end) throw new Error(`not so after ${ms} ms: ${fn}`); await page.waitForTimeout(100); } };
const done = (page) => page.waitForFunction(() => /copied/.test(document.querySelector('.lib-work-line')?.textContent || ''), null, { timeout: 60_000 }).then(() => page.textContent('.lib-work-line'));
const files = (page, folder) => page.evaluate(async (folder) => { const out = []; const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }); for await (const k of d.keys()) out.push(k); return out.sort(); }, folder);

test('import: the ones already here marked and left out, the rest copied into a new album, then said', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  const set = await drawn(page, ['A.jpg', 'B.jpg', 'C.jpg', 'D.jpg']);
  await chooseFiles(page, set.slice(0, 2));
  await page.getByRole('button', { name: 'Import 2 photos' }).click();
  assert.equal(await done(page), '2 photos copied');
  await page.getByRole('button', { name: 'Done' }).click();
  // the same two again, with two new: the two marked, left out
  await chooseFiles(page, set);
  assert.equal(await page.locator('.lib-imp.dupe').count(), 2);
  assert.match(await page.textContent('.lib-imp-body'), /4 photos found/); assert.match(await page.textContent('.lib-imp-body'), /2 already here/);
  await page.getByRole('button', { name: 'New album', exact: true }).click();
  await page.getByRole('textbox', { name: 'New album’s name' }).fill('Studio test');
  await page.getByRole('button', { name: 'Import 2 photos' }).click();
  assert.equal(await done(page), '2 photos copied · 2 already here');
  await page.getByRole('button', { name: 'Done' }).click();
  const got = await page.evaluate(async () => {
    const store = await import('/photos/app/store.js'), cols = await import('/photos/ui/library/collections.js');
    const c = cols.list().find((x) => x.name === 'Studio test'), by = (/** @type {string} */ n) => store.photos().find((p) => p.name === n);
    return { n: store.photos().length, album: c.ids.map((id) => store.photos().find((p) => p.id === id).name).sort(), batch: [by('C.jpg').batch, by('D.jpg').batch, by('A.jpg').batch] };
  });
  assert.equal(got.n, 4);
  assert.deepEqual(got.album, ['C.jpg', 'D.jpg']);
  assert.ok(got.batch[0] && got.batch[0] === got.batch[1] && got.batch[2] !== got.batch[0], 'one import, one batch');
  // chosen again on purpose: copied again
  await chooseFiles(page, set.slice(0, 1));
  await page.getByRole('button', { name: 'Import again', exact: true }).click();
  await page.getByRole('button', { name: 'Import 1 photo' }).click();
  assert.equal(await done(page), '1 photo copied');
  assert.deepEqual(errors, []);
  await context.close();
});

test('import with no room: said plainly, and nothing of it left on the phone', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.small, init: () => {
    // a phone with 2 MB free (store.js asks before each file), or one whose write is refused at the last moment
    const est = navigator.storage.estimate.bind(navigator.storage);
    navigator.storage.estimate = async () => (/** @type {any} */ (window).FULL ? { quota: 100e6, usage: 100e6 - 2e6 } : est());
    const write = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = function (...a) { if (/** @type {any} */ (window).REFUSE) return Promise.reject(new DOMException('No room', 'QuotaExceededError')); return write.apply(this, a); };
  } });
  const set = await drawn(page, ['E.jpg', 'F.jpg']);
  await page.evaluate(() => { /** @type {any} */ (window).FULL = true; });
  await chooseFiles(page, set);
  await page.getByRole('button', { name: 'Import 2 photos' }).click();
  assert.equal(await done(page), '0 photos copied · 2 not copied: this phone is out of space');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.evaluate(() => { /** @type {any} */ (window).FULL = false; /** @type {any} */ (window).REFUSE = true; });
  await chooseFiles(page, set.slice(0, 1));
  await page.getByRole('button', { name: 'Import 1 photo' }).click();
  assert.equal(await done(page), '0 photos copied · 1 not copied: this phone is out of space');
  for (const folder of ['raw', 'jpg', 'grid']) assert.deepEqual((await files(page, folder)).filter((n) => !n.endsWith('.crswap')), [], `nothing left in ${folder}`);
  assert.equal(await page.evaluate(async () => (await import('/photos/app/store.js')).photos().length), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('records: a legacy record keeps every field and shows on the old Library; Exif extras read and filled in; info and storage', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  // a JPEG with an Exif whose maker notes say Classic Chrome, frame 77, 480 × 320 (written by hand, as a camera would)
  const exifJpeg = async () => page.evaluate(async () => {
    const c = new OffscreenCanvas(480, 320), g = c.getContext('2d'); g.fillStyle = '#467'; g.fillRect(0, 0, 480, 320);
    const body = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer()).subarray(2);
    const t = new DataView(new ArrayBuffer(120)), u = new Uint8Array(t.buffer);
    u.set([0x49, 0x49, 0x2a, 0]); t.setUint32(4, 8, true);
    t.setUint16(8, 1, true); t.setUint16(10, 0x8769, true); t.setUint16(12, 4, true); t.setUint32(14, 1, true); t.setUint32(18, 26, true); t.setUint32(22, 0, true);
    const e = 26; t.setUint16(e, 3, true);
    [[0xa002, 4, 1, 480], [0xa003, 4, 1, 320], [0x927c, 7, 38, 64]].forEach(([tag, type, n, v], k) => { const p = e + 2 + k * 12; t.setUint16(p, tag, true); t.setUint16(p + 2, type, true); t.setUint32(p + 4, n, true); t.setUint32(p + 8, v, true); });
    const m = 64; u.set([...'FUJIFILM'].map((ch) => ch.charCodeAt(0)), m); t.setUint32(m + 8, 12, true); t.setUint16(m + 12, 2, true);
    [[0x1101, 77], [0x1401, 0x600]].forEach(([tag, v], k) => { const p = m + 14 + k * 12; t.setUint16(p, tag, true); t.setUint16(p + 2, 3, true); t.setUint32(p + 4, 1, true); t.setUint16(p + 8, v, true); });
    const app1 = new Uint8Array(4 + 6 + 120); app1.set([0xff, 0xe1, 0, 128, 0x45, 0x78, 0x69, 0x66, 0, 0]); app1.set(u, 10);
    return [...new Uint8Array([0xff, 0xd8]), ...app1, ...body];
  });
  const bytes = await exifJpeg();
  assert.deepEqual(await page.evaluate(async (b) => (await import('/photos/ui/library/meta.js')).extras(new Uint8Array(b)), bytes), { v: 1, w: 480, h: 320, film: 'Classic Chrome', seq: 77 });
  // a record as the editor wrote them before (no Library fields), its JPEG on the phone: the Library fills in `meta` lazily
  const legacy = { id: 'legacy-1', name: 'DSCF0042.JPG', size: bytes.length, taken: Date.UTC(2026, 2, 14, 10), stamp: Date.UTC(2026, 2, 14, 10), added: Date.UTC(2026, 2, 15), film: '', rating: 3, flag: 'pick', kind: 'jpeg', edited: false, shot: { camera: 'FUJIFILM X-E5', lens: '', iso: 400, time: 0.004, f: 5.6, mm: 23 } };
  await page.evaluate(async ([rec, b]) => {
    const db = await (await import('/photos/app/db.js')).open();
    await new Promise((res) => { const t = db.transaction('photos', 'readwrite'); t.objectStore('photos').put(rec); t.oncomplete = res; });
    const root = await navigator.storage.getDirectory();
    for (const f of ['raw', 'jpg']) { const w = await (await (await root.getDirectoryHandle(f, { create: true })).getFileHandle('legacy-1.jpg', { create: true })).createWritable(); await w.write(new Uint8Array(b)); await w.close(); }
  }, [legacy, bytes]);
  await reload(page);
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'legacy-1')?.meta?.film === 'Classic Chrome');
  // keywords and a caption from the info sheet, a colour label from the batch keys
  await page.evaluate(() => import('/photos/ui/library/info.js').then((m) => m.infoSheet('legacy-1')));
  assert.match(await page.textContent('.lib-info'), /Classic Chrome[^]*480 × 320/);
  await page.getByRole('textbox', { name: 'Add a keyword' }).fill('Harbour');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Caption' }).fill('Fog lifting at nine');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.click('.lib-tile[data-id="legacy-1"]');
  await page.getByRole('button', { name: 'Label', exact: true }).click(); await page.getByRole('button', { name: 'purple' }).click();
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'legacy-1')?.label === 'purple');
  const stored = await page.evaluate(async () => { const db = await (await import('/photos/app/db.js')).open(); return new Promise((res) => { const r = db.transaction('photos').objectStore('photos').get('legacy-1'); r.onsuccess = () => res(r.result); }); });
  for (const [k, v] of Object.entries(legacy)) assert.deepEqual(stored[k], v, `legacy field ${k} as it was`);
  assert.deepEqual([stored.keywords, stored.caption, stored.label, stored.meta.seq], [['Harbour'], 'Fog lifting at nine', 'purple', 77]);
  // Find reads the keyword; storage frees a kept view
  await page.getByRole('button', { name: 'Done selecting' }).click();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Find photos' }).fill('harbour fog');
  assert.match(await page.textContent('.lib-sub'), /^1 of 1 photo$/);
  await page.evaluate(async () => { const s = await import('/photos/app/store.js'); await s.saveView('legacy-1', new Blob([new Uint8Array(40_000)]), 'm1'); });
  await page.evaluate(() => import('/photos/ui/library/storage.js').then((m) => m.storageSheet()));
  await page.getByRole('button', { name: /^Free up 40 KB/ }).click();
  await page.getByRole('button', { name: 'Free up space' }).click();
  await until(page, async () => !(await import('/photos/app/store.js')).photos().find((p) => p.id === 'legacy-1').view);
  assert.deepEqual(await files(page, 'view'), []);
  assert.equal((await files(page, 'raw')).length, 1, 'the original stays');
  // the Library reads the record again after a reload
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  await page.waitForSelector('.lib-tile[data-id="legacy-1"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('another tab of the release before holding `th-editor` v1: the Library opens anyway, and the database stays at version 1', opts, async () => {
  const context = await browser.newContext({ viewport: PHONES.a15, hasTouch: true, serviceWorkers: 'block' });
  const old = await context.newPage();
  await old.goto(`${base}${EDITOR_URL}app/where.js`);
  await old.evaluate(() => new Promise((res) => { const r = indexedDB.open('th-editor', 1); r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('edits'); }; r.onsuccess = () => { /** @type {any} */ (window).HELD = r.result; res(undefined); }; }));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${EDITOR_URL}`, { waitUntil: 'load' });
  await settled(page);
  await page.waitForFunction(() => !!document.querySelector('.lib-empty')?.textContent, null, { timeout: 30_000 }).catch(() => {});   // (the empty state is filled once the store has opened: on a loaded machine that is after `settled`)
  assert.match(await page.textContent('.lib-empty'), /No photos yet/);
  // the old release opens it again as it always did: no VersionError
  const again = await old.evaluate(() => new Promise((res) => { const r = indexedDB.open('th-editor', 1); r.onsuccess = () => { const v = r.result.version; r.result.close(); res(v); }; r.onerror = () => res(r.error?.name); }));
  assert.equal(again, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('importOriginal (the backup’s restore): copied under its id and name, its marks kept; no room throws', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base);
  const [id] = await addDrawn(page, [{ name: 'IMG_0007.jpg' }]);
  const got = await page.evaluate(async (id) => {
    const s = await import('/photos/app/store.js');
    await s.update(id, { rating: 4, keywords: ['Kept'] });
    const file = new File([await (await s.rawFile(id)).arrayBuffer()], 'x.jpg', { type: 'image/jpeg', lastModified: 1 });
    const p = await s.importOriginal(file, { id, name: 'IMG_0007.jpg' }), q = await s.importOriginal(file, { name: 'IMG_0008.jpg' });
    navigator.storage.estimate = async () => ({ quota: 10, usage: 10 });
    const why = await s.importOriginal(file).then(() => '', (e) => e.name);
    return { same: p.id === id, rating: p.rating, kw: p.keywords, name: p.name, other: q.id !== id && q.name, n: s.photos().length, why };
  }, id);
  assert.deepEqual(got, { same: true, rating: 4, kw: ['Kept'], name: 'IMG_0007.jpg', other: 'IMG_0008.jpg', n: 2, why: 'QuotaExceededError' });
  assert.deepEqual(errors, []);
  await context.close();
});
