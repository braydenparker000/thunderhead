// The edit documents in a real IndexedDB (frontend/lab/editor/app/doc/store.js, open.js, clipboard.js, styles.js,
// backup.js over app/db.js; docs/design/EDITOR-ARCHITECTURE.md §2.5, §2.6, §5.3): a phone's legacy records (invented,
// as session.js writes them) migrated as each photo opens, document and histories in one transaction, the legacy record
// left exactly as it was; a document the old editor's later change makes stale migrated again, one changed since kept;
// an aborted transaction leaves nothing of itself; sync writes a document without opening the photo; the background
// migration; open.js written through and read back; styles kept; a backup made from the phone restored onto another.
// On a blank page of the site's origin, each test in a database of its own; no photo, no GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL } from './helpers/editor.mjs';
import { DOC, record, state } from './helpers/doc.mjs';

const { fromLegacy } = await import(`${DOC}migrate.js`);
const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 90_000 };
let server, browser, base, page, context;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  context = await browser.newContext({ serviceWorkers: 'block' });
  page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.route(`${base}/doc-probe.html`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>doc</title>' }));
  await page.goto(`${base}/doc-probe.html`);
});
after(async () => { await context?.close(); await browser?.close(); server?.close(); });

const APP = `${EDITOR_URL}app/`;
const LEGACY = {
  'p-raf': record(state({ Exposure: 0.35, Contrast: 12, Noise: 12, Temp: 5450, Tint: 4 }, { wb: 'Custom', profile: 'classic-chrome', masks: [{ kind: 'Radial', n: 1, vals: { Exposure: 0.4 }, invert: false, a: [0.5, 0.4, 0.2, 0.2], pick: null }] }), { noise0: 12, versions: [{ name: 'Mono', st: state({ Saturation: -100 }) }] }),
  'p-jpg': record(state({ Exposure: -0.2 }, {}, 'jpeg'), { steps: [{ name: 'Imported', val: 'JPEG', st: state({}, {}, 'jpeg') }, { name: 'Exposure', val: '−0.20', st: state({ Exposure: -0.2 }, {}, 'jpeg') }] }),
};
const PHOTOS = [{ id: 'p-raf', name: 'DSCF0412.RAF', size: 1, taken: 1, added: 1, film: '', rating: 0, flag: 'none', hash: 'h-raf' }, { id: 'p-jpg', name: 'IMG_0007.jpg', size: 1, taken: 2, added: 2, film: '', rating: 0, flag: 'none', kind: 'jpeg', hash: 'h-jpg' }];
/** A fresh database of `name` at version 1 as store.js made it, with these photos and legacy edits, and no documents'
 * database (`${name}-doc`) yet; the doc modules pointed at them. */
const fresh = (name, photos = PHOTOS, edits = LEGACY) => page.evaluate(async ([APP, name, photos, edits]) => {
  for (const n of [name, `${name}-doc`]) await new Promise((res, rej) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = res; r.onerror = rej; });
  await new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('edits'); };
    r.onsuccess = () => { const d = r.result, t = d.transaction(['photos', 'edits'], 'readwrite'); for (const p of photos) t.objectStore('photos').put(p); for (const [k, e] of Object.entries(edits)) t.objectStore('edits').put(e, k); t.oncomplete = () => { d.close(); res(); }; t.onabort = () => rej(t.error); };
    r.onerror = () => rej(r.error);
  });
  (await import(`${APP}doc/store.js`)).use({ name });
}, [APP, name, photos, edits]);
/** Every record of a store of the current test database. */
const rows = (name, store) => page.evaluate(async ([APP, store]) => (await import(`${APP}doc/store.js`)).tx([store], 'readonly', (t) => { const k = t.objectStore(store).getAllKeys(), v = t.objectStore(store).getAll(); return () => k.result.map((x, i) => [x, v.result[i]]); }), [APP, store]);

test('a photo\'s legacy record migrates as it opens: document and histories written together, the record untouched; opened again, read', opts, async () => {
  await fresh('th-doc-1');
  const got = await page.evaluate(async (APP) => {
    const s = await import(`${APP}doc/store.js`);
    const a = await s.loadDocAndKind('p-raf'), b = await s.loadDocAndKind('p-raf'), j = await s.loadDocAndKind('p-jpg'), none = await s.loadDocAndKind('p-none');
    return { a, b, j, none, h1: await s.loadHistory('p-raf', 'v1'), h2: await s.loadHistory('p-raf', 'v2') };
  }, APP);
  const want = fromLegacy(LEGACY['p-raf'], 'raf', { photo: 'p-raf', now: got.a.doc.modified });
  assert.equal(got.a.migrated, true); assert.equal(got.a.kind, 'raf'); assert.deepEqual(got.a.doc, want.doc);
  assert.deepEqual(got.h1, want.histories.v1); assert.deepEqual(got.h2, want.histories.v2);
  assert.equal(got.b.migrated, false); assert.deepEqual(got.b.doc, got.a.doc);
  assert.equal(got.j.kind, 'jpeg'); assert.equal(got.j.doc.variants[0].edit.detail.sharpen.amount, 0);
  assert.equal(got.none.migrated, false); assert.equal(got.none.doc.variants.length, 1);
  assert.deepEqual((await rows('th-doc-1', 'edits')).map(([k, v]) => [k, JSON.stringify(v)]), Object.entries(LEGACY).map(([k, v]) => [k, JSON.stringify(v)]).sort(), 'the legacy records exactly as they were');
  assert.deepEqual((await rows('th-doc-1', 'docs')).map(([k]) => k), ['p-jpg', 'p-raf'], 'a never-edited photo is not written until it changes');
  assert.deepEqual((await rows('th-doc-1', 'history')).map(([k]) => k), ['p-jpg/v1', 'p-raf/v1', 'p-raf/v2']);
});

test('a migrated document the old editor\'s later change made stale is migrated again; one changed since is kept', opts, async () => {
  await fresh('th-doc-2');
  const got = await page.evaluate(async ([APP, rec]) => {
    const s = await import(`${APP}doc/store.js`);
    await s.loadDoc('p-raf');
    const put = (r) => s.tx(['edits'], 'readwrite', (t) => { t.objectStore('edits').put(r, 'p-raf'); return () => undefined; });
    await put({ ...rec, Exposure: 1.1 });   // the old editor saved again (wave 1)
    const again = await s.loadDoc('p-raf');
    await s.saveDoc({ ...again, modified: again.modified + 1 });   // changed through the document since
    await put({ ...rec, Exposure: 2.2 });
    const kept = await s.loadDoc('p-raf');
    return [again.variants[0].edit.light.exposure, kept.variants[0].edit.light.exposure];
  }, [APP, LEGACY['p-raf']]);
  assert.deepEqual(got, [1.1, 1.1]);
});

test('an aborted transaction leaves nothing of itself: a refused write, a request that fails, a body that throws', opts, async () => {
  await fresh('th-doc-3');
  const got = await page.evaluate(async (APP) => {
    const s = await import(`${APP}doc/store.js`), { emptyDoc, emptyEdit } = await import(`${APP}doc/schema.js`);
    const doc = emptyDoc('p-x', emptyEdit());
    const why = (p) => p.then(() => 'written', (e) => (e.name === 'Error' ? e.message : e.name));
    const a = await why(s.writeAll(doc, { v1: { ops: [], at: 0, base: doc.variants[0].edit, checkpoints: {}, fn: () => 1 } }));   // a history the store cannot keep: the document goes too
    const b = await why(s.tx(['docs'], 'readwrite', (t) => { t.objectStore('docs').put(doc); t.objectStore('docs').add(doc); return () => 1; }));
    const c = await why(s.tx(['docs'], 'readwrite', (t) => { t.objectStore('docs').put(doc); throw new Error('changed my mind'); }));
    const left = await s.tx(['docs', 'history'], 'readonly', (t) => { const d = t.objectStore('docs').count(), h = t.objectStore('history').count(); return () => [d.result, h.result]; });
    const ok = await why(s.writeAll(doc, {}));
    return { a, b, c, left, ok };
  }, APP);
  assert.deepEqual(got, { a: 'DataCloneError', b: 'ConstraintError', c: 'changed my mind', left: [0, 0], ok: 'written' });
});

test('sync writes a photo\'s document without opening it (its legacy record migrated in the same transaction); the background migration does the rest', opts, async () => {
  const many = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`p-${i}`, record(state({ Exposure: i / 10 }))]));
  await fresh('th-doc-4', [...PHOTOS, ...Object.keys(many).map((id) => ({ id, name: `${id}.RAF`, size: 1, taken: 3, added: 3, film: '', rating: 0, flag: 'none' }))], { ...LEGACY, ...many });
  const got = await page.evaluate(async (APP) => {
    const s = await import(`${APP}doc/store.js`), cb = await import(`${APP}doc/clipboard.js`), { emptyEdit } = await import(`${APP}doc/schema.js`), { setAt } = await import(`${APP}doc/paths.js`);
    const clip = cb.clipOf(setAt(emptyEdit(), 'color.chrome', 60), { photo: 'p-src', name: 'DSCF0001.RAF' }, ['color']);
    const r = await cb.sync(['p-raf', 'p-3', 'p-raf'], clip, {});
    const raf = await s.loadDoc('p-raf'), h = await s.loadHistory('p-raf', 'v1');
    const migrated = await s.migrateAll({ batch: 10 });
    const count = await s.tx(['docs'], 'readonly', (t) => { const c = t.objectStore('docs').count(); return () => c.result; });
    return { r, chrome: raf.variants[0].edit.color.chrome, exposure: raf.variants[0].edit.light.exposure, last: h.ops.at(-1).label, at: h.at, n: h.ops.length, migrated, count, again: await s.migrateAll() };
  }, APP);
  assert.deepEqual(got.r, { done: 2, same: 1, bad: [], why: {} });
  assert.equal(got.chrome, 60); assert.equal(got.exposure, 0.35, 'only Color laid');
  assert.equal(got.last, 'Pasted from DSCF0001 (Color)'); assert.equal(got.at, got.n);
  assert.equal(got.migrated, 25 - 2); assert.equal(got.count, 25); assert.equal(got.again, 0);
});

test('open.js through the store: changes written on flush and read back; styles kept; a backup of the phone restored onto another', opts, async () => {
  await fresh('th-doc-5');
  const got = await page.evaluate(async (APP) => {
    const s = await import(`${APP}doc/store.js`), o = await import(`${APP}doc/open.js`), st = await import(`${APP}doc/styles.js`), b = await import(`${APP}doc/backup.js`);
    await o.open('p-raf');
    o.set('presence.clarity', 25); const v = o.newVariant(undefined, 'Warm'); o.set('wb.temp', 6000);
    await o.flush();
    const doc = await s.loadDoc('p-raf'), h = await s.loadHistory('p-raf', v);
    await st.saveCurrent('Clear', ['presence']);
    const styles = await st.listStyles();
    await s.tx(['settings'], 'readwrite', (t) => { t.objectStore('settings').put('left', 'ui.hand'); return () => undefined; });
    const file = await b.saveAll({ now: 1_764_500_000_000 });
    await o.close();
    // another phone: the same two photos (matched by hash), nothing else
    for (const n of ['th-doc-6', 'th-doc-6-doc']) await new Promise((res) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = res; });
    s.use({ name: 'th-doc-6' });
    await s.tx(['photos'], 'readwrite', (t) => { t.objectStore('photos').put({ id: 'q-1', name: 'DSCF0412.RAF', hash: 'h-raf' }); return () => undefined; });
    const dry = await b.restore(file, () => 'phone', { dryRun: true });
    const rep = await b.restore(file, () => 'phone');
    const there = await s.loadDoc('q-1'), hist = await s.loadHistory('q-1', v), set = await s.tx(['settings', 'styles'], 'readonly', (t) => { const a = t.objectStore('settings').get('ui.hand'), c = t.objectStore('styles').count(); return () => [a.result, c.result]; });
    return { variants: doc.variants.map((x) => [x.id, x.name, x.edit.presence.clarity, x.edit.wb.temp]), current: doc.current, ops: h.ops.map((x) => x.label), styles: styles.map((x) => [x.name, x.edit.presence.clarity]),
      size: file.size, dry: dry.docs, rep: rep.docs, there: there.variants.map((x) => [x.name, x.edit.presence.clarity]), hist: hist?.ops.length, set };
  }, APP);
  assert.deepEqual(got.variants, [['v1', 'Main', 25, 5450], ['v2', 'Mono', 0, 0], ['v3', 'Warm', 25, 6000]]);
  assert.equal(got.current, 'v3'); assert.deepEqual(got.ops, ['Temp 6,000']);
  assert.deepEqual(got.styles, [['Clear', 25]]);
  assert.ok(got.size > 1000);
  assert.deepEqual(got.dry.added, ['DSCF0412.RAF']); assert.deepEqual(got.dry.missing, [], 'the JPEG was never opened: no document of it to restore');
  assert.deepEqual(got.rep.added, ['DSCF0412.RAF']);
  assert.deepEqual(got.there, [['Main', 25], ['Mono', 0], ['Warm', 25]]); assert.equal(got.hist, 1);
  assert.deepEqual(got.set, ['left', 1]);
});

/** A stored document as it is now, by key, from the test's documents' database. */
const raw = (store, key) => page.evaluate(async ([APP, store, key]) => (await import(`${APP}doc/store.js`)).tx([store], 'readonly', (t) => { const q = t.objectStore(store).get(key); return () => q.result; }), [APP, store, key]);

test('a stored document that cannot be read is copied to `unreadable` before anything is written over it (open and sync alike)', opts, async () => {
  await fresh('th-doc-7');
  const broken = { photo: 'p-raf', schema: 1, current: 'v1', variants: [{ id: 'v1' }], modified: 5 };   // no edit: past repair
  const got = await page.evaluate(async ([APP, broken]) => {
    const s = await import(`${APP}doc/store.js`), cb = await import(`${APP}doc/clipboard.js`), { emptyEdit } = await import(`${APP}doc/schema.js`), { setAt } = await import(`${APP}doc/paths.js`);
    await s.saveDoc(broken);
    const a = await s.loadDocAndKind('p-raf');
    const aside = await s.unreadable('p-raf');
    await s.loadDocAndKind('p-raf');
    await s.saveDoc({ ...broken, photo: 'p-jpg' });
    const clip = cb.clipOf(setAt(emptyEdit(), 'color.chrome', 60), { photo: 'p-src', name: 'DSCF0001.RAF' }, ['color']);
    const r = await cb.sync(['p-jpg'], clip, {});
    return { migrated: a.migrated, readOnly: a.readOnly, errors: a.errors, aside, asideJ: await s.unreadable('p-jpg'), r, again: (await s.unreadable('p-raf')).length };
  }, [APP, broken]);
  assert.equal(got.migrated, true); assert.equal(got.readOnly, false);
  assert.ok(got.errors.some((e) => /copied to unreadable/.test(e)));
  assert.equal(got.aside.length, 1); assert.deepEqual(got.aside[0].doc, broken, 'the unreadable document, exactly as it was');
  assert.equal(got.again, 1, 'opened again: not copied twice');
  assert.deepEqual(got.r.done, 1); assert.equal(got.asideJ.length, 1); assert.deepEqual(got.asideJ[0].doc, { ...broken, photo: 'p-jpg' });
});

test('a document made by a newer version is never written over: opened read-only (said), sync refuses it, the background migration leaves it', opts, async () => {
  await fresh('th-doc-8');
  const future = { photo: 'p-raf', schema: 99, current: 'v1', variants: [{ id: 'v1', edit: { future: true } }], modified: 7 };
  const got = await page.evaluate(async ([APP, future]) => {
    const s = await import(`${APP}doc/store.js`), o = await import(`${APP}doc/open.js`), cb = await import(`${APP}doc/clipboard.js`), { emptyEdit } = await import(`${APP}doc/schema.js`), { setAt } = await import(`${APP}doc/paths.js`);
    await s.saveDoc(future);
    const l = await s.loadDocAndKind('p-raf');
    const opened = await o.open('p-raf');
    o.set('presence.clarity', 25); await o.flush();
    const ro = o.readOnly(), note = o.READ_ONLY_NOTE; await o.close();
    const clip = cb.clipOf(setAt(emptyEdit(), 'color.chrome', 60), { photo: 'p-src', name: 'DSCF0001.RAF' }, ['color']);
    const r = await cb.sync(['p-raf'], clip, {});
    await s.migrateAll();
    return { readOnly: l.readOnly, migrated: l.migrated, exposure: l.doc.variants[0].edit.light.exposure, opened, ro, note, r, hist: await s.loadHistory('p-raf', 'v1'), aside: (await s.unreadable('p-raf')).length };
  }, [APP, future]);
  assert.equal(got.readOnly, true); assert.equal(got.migrated, false);
  assert.equal(got.exposure, 0.35, 'shown with its legacy edit');
  assert.deepEqual(got.opened, { fresh: false, readOnly: true }); assert.equal(got.ro, true);
  assert.equal(got.note, 'This photo was edited by a newer version; changes here are not saved.');
  assert.equal(got.r.done, 0); assert.deepEqual(got.r.bad, ['p-raf']); assert.match(got.r.why['p-raf'], /newer version/);
  assert.deepEqual(await raw('docs', 'p-raf'), future, 'the newer document exactly as it was');
  assert.equal(got.hist, null, 'no history written'); assert.equal(got.aside, 0);
});
