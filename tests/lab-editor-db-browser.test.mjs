// The editor's IndexedDB, opened only by frontend/lab/editor/app/db.js (docs/design/EDITOR-ARCHITECTURE.md §2.5): a
// phone's version-1 `th-editor` (today's photos and edits, invented here as the app writes them) stays at version 1,
// every record and store exactly as it was, through every open of the new app (a photo's document loaded and written
// too), so the release before opens it again with `open('th-editor', 1)`; the new stores live in `th-editor-doc`; a
// `th-editor` an earlier build took past 1 still opens; a documents' upgrade that aborts rejects cleanly; a write
// settles with its transaction; store.js and looks.js work through it. On a blank page of the site's origin; no photo, no GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 60_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

const DB = `${EDITOR_URL}app/db.js`;
/** A fresh origin storage (a context of its own) on a blank page that can import the editor's modules. */
async function blank() {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(`${base}/db-probe.html`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>db</title>' }));
  await page.goto(`${base}/db-probe.html`);
  await page.evaluate(() => {
    // the page's helpers: a v1 database as store.js made it, with records as the app writes them (invented)
    window.v1 = (name = 'th-editor') => new Promise((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('edits'); };
      r.onsuccess = () => {
        const d = r.result, t = d.transaction(['photos', 'edits'], 'readwrite');
        const photos = [
          { id: 'p-lx2k91', name: 'DSCF0412.RAF', size: 52_871_936, taken: 1_731_400_000_000, added: 1_731_500_000_000, film: 'Classic Chrome', rating: 4, flag: 'pick', edited: true, stamp: 1_731_400_001_000, view: 'e7f2', shot: { camera: 'X-E5', lens: 'XF23mmF2 R WR', iso: 3200, time: 1 / 125, f: 2.8, mm: 23 } },
          { id: 'p-m0a7c3', name: 'IMG_0007.jpg', size: 4_120_334, taken: 1_731_300_000_000, added: 1_731_500_000_500, film: '', rating: 0, flag: 'none', kind: 'jpeg', deleted: 1_731_600_000_000 },
          { id: 'p-stack1', name: 'Stack of 3', size: 0, taken: 1_731_200_000_000, added: 1_731_500_001_000, film: 'Velvia', rating: 2, flag: 'reject', kind: 'stack', source: 'old-photos' },
        ];
        const edits = {
          'p-lx2k91': { Exposure: 0.35, Contrast: 12, Highlights: -48, Shadows: 31, Whites: 0, Blacks: -9, Temp: 5450, Tint: 4, 'Mix Red Hue': -6, 'Grade Shadows Sat': 18, noise0: 12, start0: { Distortion: 40, Vignetting: 30 }, wb: 'Custom', profile: 'classic-chrome', v: 2, push: 1,
            geo: { quarter: 1, flipH: false, flipV: true, angle: -1.25, vertical: 0, horizontal: 0, scale: 100, rect: [0.05, 0.1, 0.9, 0.8], aspect: '3:2', portrait: false },
            curve: { RGB: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]], Luma: null }, cube: null,
            masks: [{ kind: 'Radial', a: [0.5, 0.4, 0.2, 0.3, 15], invert: false, vals: { Exposure: -0.5, Temp: 10, Feather: 60 } }, { kind: 'Brush', strokes: [{ id: 1, r: 0.02, feather: 0.5, flow: 1, erase: false, pts: [0.1, 0.1, 0.12, 0.13] }], vals: { Clarity: 20 } }],
            spots: [{ x: 0.3, y: 0.6, r: 0.01, sx: 0.32, sy: 0.58, tool: 'Heal', feather: 0.5, opacity: 1 }],
            steps: [{ name: 'Opened', val: '', st: { values: { Exposure: 0 } } }, { name: 'Exposure', val: '+0.35', st: { values: { Exposure: 0.35 } } }], at: 1, versions: [{ name: 'Black and white', st: { values: { Saturation: -100 } } }] },
          'p-m0a7c3': { Exposure: -0.2, wb: 'As shot', profile: '', 'Color noise': 25, Noise: -0 },
        };
        for (const p of photos) t.objectStore('photos').put(p);
        for (const [k, e] of Object.entries(edits)) t.objectStore('edits').put(e, k);
        t.oncomplete = () => { d.close(); res(); };
        t.onabort = () => rej(t.error);
      };
      r.onerror = () => rej(r.error);
    });
    /** Everything in a database: its version, stores (with their key paths) and every record, with -0 told from 0. */
    window.dump = (d) => new Promise((res, rej) => {
      const names = [...d.objectStoreNames].sort(), out = { version: d.version, stores: {}, rows: {} };
      if (!names.length) { res(out); return; }
      const t = d.transaction(names);
      for (const n of names) {
        const s = t.objectStore(n); out.stores[n] = s.keyPath; out.rows[n] = [];
        const q = s.openCursor();
        q.onsuccess = () => { const c = q.result; if (c) { out.rows[n].push([c.key, JSON.stringify(c.value, (k, v) => (Object.is(v, -0) ? '-0' : v))]); c.continue(); } };
      }
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
    window.raw = (name = 'th-editor') => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  });
  return { context, page, errors };
}

test('the new app leaves `th-editor` at version 1, every record as it was; its own stores are `th-editor-doc`; the release before opens it again', opts, async () => {
  const { context, page, errors } = await blank();
  const got = await page.evaluate(async ([DB, E]) => {
    await window.v1();
    const before = await window.raw().then(async (d) => { const x = await window.dump(d); d.close(); return x; });
    const db = await import(DB);
    const d = await db.open(), again = await db.open(), doc = await db.openDoc();
    const s = await import(`${E}app/doc/store.js`);
    const loaded = await s.loadDocAndKind('p-lx2k91');   // migrated: its document and histories written
    const st = await import(`${E}app/settings.js`); await st.ready?.catch?.(() => {});
    const after = await window.dump(d), docs = await window.dump(doc);
    d.close(); doc.close();
    // the release before, as it opens it (app/store.js then): version 1, no upgrade, no VersionError
    let upgraded = false;
    const old = await new Promise((res, rej) => { const r = indexedDB.open('th-editor', 1); r.onupgradeneeded = () => { upgraded = true; }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const oldSees = await window.dump(old); old.close();
    const all = Object.fromEntries((await indexedDB.databases()).map((x) => [x.name, x.version]));
    return { before, after, docs, oldSees, upgraded, same: d === again, migrated: loaded.migrated, all };
  }, [DB, EDITOR_URL]);
  assert.equal(got.before.version, 1);
  assert.deepEqual(got.after, got.before, 'th-editor: version 1, its two stores, every record exactly as it was');
  assert.deepEqual(got.oldSees, got.before); assert.equal(got.upgraded, false);
  assert.equal(got.all['th-editor'], 1); assert.equal(got.all['th-editor-doc'], 1);
  assert.deepEqual(got.docs.stores, { collections: 'id', docs: 'photo', history: null, settings: null, styles: 'id', unreadable: null });
  assert.equal(got.migrated, true); assert.deepEqual(got.docs.rows.docs.map(([k]) => k), ['p-lx2k91']);
  assert.equal(got.same, true, 'one connection for the page');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a phone with no database yet: `th-editor` at version 1 as the release before made it, `th-editor-doc` beside it', opts, async () => {
  const { context, page } = await blank();
  const got = await page.evaluate(async (DB) => { const db = await import(DB); return [await window.dump(await db.open()), await window.dump(await db.openDoc())]; }, DB);
  assert.equal(got[0].version, 1); assert.deepEqual(got[0].stores, { edits: null, photos: 'id' });
  assert.equal(got[1].version, 1); assert.deepEqual(Object.keys(got[1].stores), ['collections', 'docs', 'history', 'settings', 'styles', 'unreadable']);
  await context.close();
});

test('a `th-editor` an earlier build took to version 2 still opens, at the version it has, every record kept', opts, async () => {
  const { context, page } = await blank();
  const got = await page.evaluate(async (DB) => {
    await window.v1();
    await new Promise((res, rej) => { const r = indexedDB.open('th-editor', 2); r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'photo' }); r.onsuccess = () => { r.result.close(); res(); }; r.onerror = () => rej(r.error); });
    const d = await (await import(DB)).open(), x = await window.dump(d);
    return { version: x.version, photos: x.rows.photos.length, edits: x.rows.edits.length };
  }, DB);
  assert.deepEqual(got, { version: 2, photos: 3, edits: 2 });
  await context.close();
});

test('a documents\' upgrade that aborts rejects, makes nothing, and leaves `th-editor` whole', opts, async () => {
  const { context, page, errors } = await blank();
  const got = await page.evaluate(async (DB) => {
    await window.v1('th-editor-abort');
    const before = await window.raw('th-editor-abort').then(async (d) => { const x = await window.dump(d); d.close(); return x; });
    const make = IDBDatabase.prototype.createObjectStore;
    IDBDatabase.prototype.createObjectStore = function (name, o) { if (name === 'styles') throw new DOMException('refused', 'QuotaExceededError'); return make.call(this, name, o); };
    const db = await import(DB);
    const failed = await db.openDoc({ name: 'th-editor-abort' }).then(() => 'opened', (e) => e.name);
    IDBDatabase.prototype.createObjectStore = make;
    const legacy = await db.open({ name: 'th-editor-abort' }), after = await window.dump(legacy); legacy.close();
    const docDb = (await indexedDB.databases()).find((x) => x.name === 'th-editor-abort-doc')?.version ?? 0;
    return { failed, before, after, docDb };
  }, DB);
  assert.equal(got.failed, 'QuotaExceededError', 'rejected with why');
  assert.deepEqual(got.after, got.before, 'version 1, its two stores, every record');
  assert.equal(got.docDb, 0, 'no documents\' database left half made');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a request settles with its transaction: resolved on complete, rejected on abort', opts, async () => {
  const { context, page } = await blank();
  const got = await page.evaluate(async (DB) => {
    const db = await import(DB), d = await db.openDoc();
    const put = await db.request(d, 'settings', (s) => s.put(1.5, 'ui.sliderSensitivity'), 'readwrite');
    const aborted = await db.request(d, 'settings', (s) => { const r = s.put(2, 'ui.sliderSensitivity'); s.transaction.abort(); return r; }, 'readwrite').then(() => 'resolved', (e) => e.name);
    const kept = await db.request(d, 'settings', (s) => s.get('ui.sliderSensitivity'));
    return { put, aborted, kept };
  }, DB);
  assert.deepEqual(got, { put: 'ui.sliderSensitivity', aborted: 'AbortError', kept: 1.5 });
  await context.close();
});

test('store.js and looks.js work through db.js: a legacy edit read, a look kept', opts, async () => {
  const { context, page, errors } = await blank();
  const got = await page.evaluate(async (E) => {
    await window.v1();
    const store = await import(`${E}app/store.js`), looks = await import(`${E}app/looks.js`);
    const was = await store.loadEdit('p-m0a7c3');
    const all = await store.edits();
    await looks.ready;
    const l = await looks.addMine('Warm evening', { values: { Temp: 6200 } });
    const d = await window.raw('th-looks'), lk = await window.dump(d); d.close();
    const ed = await window.raw(), v = ed.version; ed.close();
    return { was, n: all.size, look: lk.rows.looks.length, id: l.id.startsWith('m-'), looksV: lk.version, v };
  }, EDITOR_URL);
  assert.deepEqual(got, { was: { Exposure: -0.2, wb: 'As shot', profile: '', 'Color noise': 25, Noise: -0 }, n: 2, look: 1, id: true, looksV: 1, v: 1 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a file opened for a look only (the self-test\'s picked RAF) is never written: no record, no file, no document; its bytes read from memory', opts, async () => {
  const { context, page, errors } = await blank();
  const got = await page.evaluate(async (E) => {
    await window.v1();
    const store = await import(`${E}app/store.js`), ds = await import(`${E}app/doc/store.js`), { emptyDoc, emptyEdit } = await import(`${E}app/doc/schema.js`);
    await store.init();
    const id = await store.visit(new File([new Uint8Array([1, 2, 3, 4])], 'DSCF9999.RAF', { lastModified: 1 }));
    await store.update(id, { rating: 5 }); await store.saveTile(id, new Blob(['x'])); await store.saveView(id, new Blob(['x']), 'm');
    await ds.saveDoc(emptyDoc(id, emptyEdit())); await ds.writeAll(emptyDoc(id, emptyEdit()), {}); await ds.saveHistory(id, 'v1', { ops: [], at: 0, base: emptyEdit(), checkpoints: {} });
    const listed = store.photos().some((p) => p.id === id), bytes = [...new Uint8Array(await store.raw(id))];
    const ed = await window.raw(), x = await window.dump(ed); ed.close();
    const docs = await ds.tx(['docs', 'history'], 'readonly', (t) => { const a = t.objectStore('docs').count(), b = t.objectStore('history').count(); return () => [a.result, b.result]; });
    const files = [];
    for await (const [dir, h] of (await navigator.storage.getDirectory()).entries()) if (h.kind === 'directory') for await (const [n] of h.entries()) if (n.includes(id)) files.push(`${dir}/${n}`);
    return { listed, bytes, photos: x.rows.photos.some(([k]) => k === id), docs, files };
  }, EDITOR_URL);
  assert.deepEqual(got, { listed: true, bytes: [1, 2, 3, 4], photos: false, docs: [0, 0], files: [] });
  assert.deepEqual(errors, []);
  await context.close();
});
