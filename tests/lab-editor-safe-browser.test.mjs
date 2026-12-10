// Keeping the owner's photos and edits safe in the editor at /photos/ (app/store.js, app/session.js, app/doc/,
// boot.js): a deleted photo leaves the Library and can be brought back with its edit (its document, and a legacy
// `edits` record a phone from before still has) for seven days, then goes for good, or at once when the deleted ones
// are emptied; picking a deleted photo again brings it back and does
// not copy it twice; an original left with no record is given one again, never deleted, and only what is no
// picture goes; an edit is written the moment the page is hidden; after the graphics chip is reset the photo
// opens again with its edit, light, and says so (a second reset is held in tests/lab-editor-guard-browser.test.mjs). The pictures here are drawn by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, launchOptions, shellReady } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 240_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** The editor open on its Library, with two made-up JPEGs added. Returns the page and their ids. */
async function open() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  await shellReady(page);
  const ids = await page.evaluate(async () => {
    const store = await import('/photos/app/store.js');
    const make = async (name, colour, at) => { const c = new OffscreenCanvas(480, 320), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 480, 320); g.fillStyle = '#fff'; g.fillRect(60, 60, 120, 90); return new File([await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })], name, { type: 'image/jpeg', lastModified: at }); };
    self.FILES = [await make('IMG_0001.jpg', '#204080', 1_700_000_000_000), await make('IMG_0002.jpg', '#806020', 1_700_000_100_000)];
    await store.add(self.FILES, () => {});
    return store.photos().map((p) => p.id);
  });
  return { context, page, errors, ids };
}

test('a deleted photo comes back with its edit for seven days, then goes; picked again, it is not copied twice', opts, async () => {
  const { context, page, errors, ids } = await open();
  const r = await page.evaluate(async ([a]) => {
    const store = await import('/photos/app/store.js'), D = await import('/photos/app/doc/store.js'), photo = await import('/photos/app/session.js'), out = {};
    const files = async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw'), n = []; for await (const [name] of d.entries()) n.push(name); return n.sort(); };
    const doc = async () => { const d = await D.loadDoc(a); return d?.variants.find((v) => v.id === d.current)?.edit?.light?.exposure ?? null; };
    // an edit made now (its document) and the record a phone from before still has (the legacy `edits` store, read only)
    const db = await (await import('/photos/app/db.js')).open();
    await new Promise((res, rej) => { const t = db.transaction('edits', 'readwrite'); t.objectStore('edits').put({ Exposure: 0.5, v: 2 }, a); t.oncomplete = res; t.onabort = rej; });
    await photo.open(a);
    for (let i = 0; i < 400 && !(photo.ready && (photo.pipeline() === 'graph' || !!photo.whole())); i++) await new Promise((res) => setTimeout(res, 50));
    photo.setValues({ Exposure: 0.7 }, 'Exposure', 'Exposure');
    await photo.saveNow(); await photo.shut();
    await store.remove([a]);
    out.afterDelete = { shown: store.photos().length, deleted: store.deleted().map((p) => p.id), files: (await files()).length, edit: (await store.loadEdit(a))?.Exposure, doc: await doc() };
    await store.restore();
    out.afterRestore = { shown: store.photos().length, deleted: store.deleted().length, edit: (await store.loadEdit(a))?.Exposure, doc: await doc(), newestFirst: store.photos()[0].taken >= store.photos()[1].taken };
    // deleted, then picked again from the phone's files: back, not a second copy
    await store.remove([a]);
    out.again = await store.add([self.FILES.find((f) => f.name === store.deleted()[0].name)], () => {});
    out.afterAgain = { shown: store.photos().length, deleted: store.deleted().length, files: (await files()).length };
    // emptied: gone for good, file, record and edit
    await store.remove([a]); await store.empty();
    out.afterEmpty = { shown: store.photos().length, deleted: store.deleted().length, files: await files(), edit: (await store.loadEdit(a)) ?? null, doc: await D.tx(['docs'], 'readonly', (t) => { const q = t.objectStore('docs').get(a); return () => q.result ?? null; }) };
    // one deleted eight days ago goes at the next start; one deleted today stays
    const b = store.photos()[0].id;
    await store.remove([b]);
    await store.update(b, { deleted: Date.now() - 8 * 864e5 }).catch(() => {});   // (update only reaches photos in the Library: so the record is aged directly)
    out.keep = store.KEEP_DAYS;
    // Settings › Storage › Keep deleted photos for (`storage.binDays`): at 30, one deleted eight days ago stays at the next
    // start; back at 7, it goes
    const S = await import('/photos/app/settings.js');
    const age = async (ms) => { const d = await (await import('/photos/app/db.js')).open(); const p = await new Promise((res) => { const q = d.transaction('photos').objectStore('photos').get(b); q.onsuccess = () => res(q.result); }); await new Promise((res, rej) => { const t = d.transaction('photos', 'readwrite'); t.objectStore('photos').put({ ...p, deleted: Date.now() - ms }); t.oncomplete = res; t.onabort = rej; }); };
    await age(8 * 864e5); await S.set('storage.binDays', 30);
    await store.init(); await S.ready; await new Promise((res) => setTimeout(res, 500));
    out.binDays = { days: store.keepDays(), kept: store.deleted().some((p) => p.id === b) };
    await S.set('storage.binDays', 7);
    await store.init();
    for (let i = 0; i < 100 && store.deleted().some((p) => p.id === b); i++) await new Promise((res) => setTimeout(res, 50));
    out.binDays.gone = !store.deleted().some((p) => p.id === b);
    return out;
  }, ids);
  assert.deepEqual(r.afterDelete, { shown: 1, deleted: [ids[0]], files: 2, edit: 0.5, doc: 0.7 }, 'deleted: out of the Library, still on the phone with its edit and its legacy record');
  assert.deepEqual(r.afterRestore, { shown: 2, deleted: 0, edit: 0.5, doc: 0.7, newestFirst: true });
  assert.deepEqual(r.again, { added: 0, had: 1, bad: 0 });
  assert.deepEqual(r.afterAgain, { shown: 2, deleted: 0, files: 2 });
  assert.equal(r.afterEmpty.shown, 1); assert.equal(r.afterEmpty.deleted, 0); assert.equal(r.afterEmpty.files.length, 1); assert.equal(r.afterEmpty.edit, null); assert.equal(r.afterEmpty.doc, null);
  assert.equal(r.keep, 7);
  assert.deepEqual(r.binDays, { days: 30, kept: true, gone: true }, 'the bin keeps a photo as long as Settings says');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an original with no record is given one again, never deleted; what is no picture goes', opts, async () => {
  const { context, page, errors } = await open();
  const r = await page.evaluate(async () => {
    const store = await import('/photos/app/store.js');
    const raw = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw');
    const put = async (name, data) => { const w = await (await raw.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close(); };
    const names = async () => { const n = []; for await (const [name] of raw.entries()) n.push(name); return n.sort(); };
    // a whole picture with no record (its record lost), and a file that is no picture (a copy cut off)
    await put('11111111-2222-4333-8444-555555555555.jpg', self.FILES[0]);
    await put('99999999-2222-4333-8444-555555555555.jpg', new Blob(['not a picture']));
    const before = store.photos().length;
    const young = await store.sweep();   // under an hour old: left alone (another tab may be copying it)
    const mid = await names();
    const back = await store.sweep(0);
    const p = store.photos().find((x) => x.id === '11111111-2222-4333-8444-555555555555');
    return { before, young, kept: mid.length, back, after: store.photos().length, name: p?.name, kind: p?.kind, tile: store.urlNow(p?.id || '').startsWith('blob:'), left: await names() };
  });
  assert.deepEqual([r.before, r.young, r.kept], [2, 0, 4], 'a file under an hour old is left alone');
  assert.deepEqual([r.back, r.after], [1, 3], 'the original with no record is a photo in the Library again');
  assert.deepEqual([r.name, r.kind, r.tile], ['Recovered 11111111.jpg', 'jpeg', true]);
  assert.equal(r.left.includes('11111111-2222-4333-8444-555555555555.jpg'), true, 'its file is where it was');
  assert.equal(r.left.includes('99999999-2222-4333-8444-555555555555.jpg'), false, 'what is no picture is cleared');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an edit is written the moment the page is hidden; after the graphics chip is reset the photo opens again with it', opts, async () => {
  const { context, page, errors, ids } = await open();
  const r = await page.evaluate(async ([a]) => {
    const D = await import('/photos/app/doc/store.js'), photo = await import('/photos/app/session.js'), out = {};
    const kept = async () => { const d = await D.loadDoc(a); return d?.variants.find((v) => v.id === d.current)?.edit?.light?.exposure ?? null; };
    await photo.open(a);
    for (let i = 0; i < 400 && !(photo.ready && (photo.pipeline() === 'graph' || !!photo.whole())); i++) await new Promise((res) => setTimeout(res, 50));
    const before = await kept();
    photo.setValues({ Exposure: 0.8 }, 'Exposure', 'Exposure');
    out.atOnce = (await kept()) === before;   // the timer has not run yet
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    for (let i = 0; i < 100 && (await kept()) !== 0.8; i++) await new Promise((res) => setTimeout(res, 20));
    out.hidden = await kept();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    // the graphics chip is reset: the photo opens again by itself, with its edit
    const handle = () => photo.photo() || photo.whole(), was = handle();
    dispatchEvent(new Event('th-gpu-lost'));
    for (let i = 0; i < 600 && (!handle() || handle() === was); i++) await new Promise((res) => setTimeout(res, 50));
    out.again = { open: photo.current()?.id === a, anew: !!handle() && handle() !== was, exposure: photo.value('Exposure'), status: photo.current()?.status };
    return out;
  }, ids);
  assert.equal(r.atOnce, true, 'a change waits a moment before it is written');
  assert.equal(r.hidden, 0.8, 'hidden, it is written at once');
  assert.deepEqual(r.again, { open: true, anew: true, exposure: 0.8, status: '' });   // (opened again with nothing left off: app/reset.js)
  assert.deepEqual(errors, []);
  await context.close();
});
