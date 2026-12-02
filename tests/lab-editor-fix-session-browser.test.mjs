// What the open photo keeps on this phone (frontend/lab/editor/app/session.js, store.js, looks.js), held by driving the
// editor at /lab/editor/ on a software GPU: the page hidden while a photo opens writes nothing (an edited photo keeps
// its tile and its edited mark, a photo never opened stays fresh); a tile due when another photo is opened at once is
// made from the photo it was due for; a photo that failed to open says so and opens on the next tap; a write the
// browser aborts at its commit is an edit not saved, said on the photo. The photos are JPEGs drawn by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { until } from './fixtures/waits.mjs';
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

/** The editor with `names` brought in (JPEGs drawn here); returns the page and their ids by name. A message to the
 * decoder's thread can be held back `window.SLOW` ms, so a photo is still opening when the test acts. */
async function launch(names) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (...a) { if (window.SLOW) setTimeout(() => post.apply(this, a), window.SLOW); else post.apply(this, a); }; });
  await page.goto(`${base}/lab/editor/?readback`, { waitUntil: 'load' });
  await shellReady(page);
  const ids = await page.evaluate(async (names) => {
    const s = await import('/lab/editor/app/store.js');
    const files = await Promise.all(names.map(async (name, i) => {
      const c = new OffscreenCanvas(600, 400), g = c.getContext('2d'); g.fillStyle = `hsl(${i * 90} 40% 40%)`; g.fillRect(0, 0, 600, 400); g.fillStyle = '#c4b4a0'; g.fillRect(90, 90, 120, 90);
      return new File([await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })], name, { type: 'image/jpeg', lastModified: 1_700_000_000_000 + i * 1000 });
    }));
    await s.add(files, () => {});
    return Object.fromEntries(s.photos().map((p) => [p.name, p.id]));
  }, names);
  return { context, page, errors, ids };
}
const opened = (page, id) => until(() => page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'); return p.ready && !p.busy() && p.current()?.id === id; }, id), { timeout: 120_000, message: 'the photo opens' });
/** What the phone holds of a photo: its record's edited mark, whether its tile's file is there, its saved edit (its
 * edit document's current Exposure, since the switch-over: the legacy `edits` store is never written). */
const held = (page, id) => page.evaluate(async (id) => {
  const s = await import('/lab/editor/app/store.js'), D = await import('/lab/editor/app/doc/store.js'), d = await (await navigator.storage.getDirectory()).getDirectoryHandle('thumb', { create: true });
  const tile = await d.getFileHandle(`${id}.jpg`).then(() => true, () => false);
  const doc = await D.tx(['docs'], 'readonly', (t) => { const r = t.objectStore('docs').get(id); return () => r.result; });
  const v = doc && (doc.variants.find((x) => x.id === doc.current) || doc.variants[0]);
  return { edited: !!s.photos().find((p) => p.id === id)?.edited, tile, edit: v ? { Exposure: v.edit.light.exposure } : null };
}, id);
/** The page hidden, as a phone hides it (the edit is written then: boot.js), and shown again. */
const hide = (page) => page.evaluate(async () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange')); dispatchEvent(new Event('pagehide'));
  await new Promise((r) => setTimeout(r, 600));
  delete document.visibilityState;
});

test('the page hidden while a photo opens writes nothing; a tile due when another photo opens at once is made', opts, async () => {
  const { context, page, errors, ids } = await launch(['A.jpg', 'B.jpg', 'C.jpg']);
  await page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'); await p.open(id); }, ids['A.jpg']);
  await opened(page, ids['A.jpg']);
  // An edit, and straight away another photo: A's tile was due in 1.5 s; it is made before A's engine goes.
  await page.evaluate(async ([a, b]) => { const p = await import('/lab/editor/app/session.js'); p.turn('Exposure', 0.8); await p.open(b); }, [ids['A.jpg'], ids['B.jpg']]);
  await opened(page, ids['B.jpg']);
  await until(async () => (await held(page, ids['A.jpg'])).edit, { message: "A's edit is saved" });
  const a = await held(page, ids['A.jpg']);
  assert.equal(a.edited, true, "A's tile followed its edit though another photo opened at once");
  assert.equal(a.tile, true);
  assert.equal(a.edit.Exposure, 0.8);
  // A opened again, and the page hidden while it opens: its tile, mark and edit are as they were.
  await page.evaluate(async (id) => { window.SLOW = 1500; const p = await import('/lab/editor/app/session.js'); window.OPENING = p.open(id); }, ids['A.jpg']);
  await until(() => page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'); return p.current()?.id === id && !p.ready; }, ids['A.jpg']), { message: 'A is opening' });
  await hide(page);
  assert.equal(await page.evaluate(async () => (await import('/lab/editor/app/session.js')).ready), false, 'it was hidden while it opened');
  assert.deepEqual(await held(page, ids['A.jpg']), a, 'nothing of A was written while it opened');
  await page.evaluate(() => window.OPENING);
  await opened(page, ids['A.jpg']);
  // A photo never opened, hidden while it opens: no record is written, so it opens fresh next time.
  await page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'); window.OPENING = p.open(id); }, ids['C.jpg']);
  await until(() => page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'); return p.current()?.id === id && !p.ready; }, ids['C.jpg']), { message: 'C is opening' });
  await hide(page);
  assert.deepEqual(await held(page, ids['C.jpg']), { edited: false, tile: false, edit: null }, 'no record for a photo not yet opened');
  await page.evaluate(() => { window.SLOW = 0; return window.OPENING; });
  await opened(page, ids['C.jpg']);
  await hide(page);   // opened, and not changed: still nothing to write
  assert.deepEqual(await held(page, ids['C.jpg']), { edited: false, tile: false, edit: null }, 'no record for a photo opened and not changed');
  // changed, then hidden: written at once
  await page.evaluate(async () => (await import('/lab/editor/app/session.js')).turn('Exposure', 0.4));
  await hide(page);
  assert.equal((await held(page, ids['C.jpg'])).edit?.Exposure, 0.4);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a photo that failed to open says so, and opens on the next tap', opts, async () => {
  const { context, page, errors, ids } = await launch(['D.jpg']);
  const id = ids['D.jpg'];
  // its original gone from the phone (as a cleared or unreadable file leaves it)
  const bytes = await page.evaluate(async (id) => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw'), f = await (await d.getFileHandle(`${id}.jpg`)).getFile(), b = [...new Uint8Array(await f.arrayBuffer())]; await d.removeEntry(`${id}.jpg`); return b; }, id);
  await page.evaluate(async (id) => (await import('/lab/editor/app/session.js')).open(id), id);
  const failed = await page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'), sh = await import('/lab/editor/app/shown.js'); return { status: p.current()?.status, opening: sh.opening.id, ready: p.ready }; });
  assert.match(failed.status, /Couldn't open it: its original is not on this phone/);
  assert.equal(failed.opening, '', 'no longer "Opening…"');
  assert.equal(failed.ready, false);
  // it is put back, and the photo tapped again: it opens (it did nothing before, being the photo "open")
  await page.evaluate(async ([id, bytes]) => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw'), w = await (await d.getFileHandle(`${id}.jpg`, { create: true })).createWritable(); await w.write(new Uint8Array(bytes)); await w.close(); }, [id, bytes]);
  await page.evaluate(async (id) => (await import('/lab/editor/app/session.js')).open(id), id);
  await opened(page, id);
  assert.equal(await page.evaluate(async () => (await import('/lab/editor/app/session.js')).current().status), '');
  // and once open, tapped again, it is not opened anew
  const stamp = await page.evaluate(async (id) => { const p = await import('/lab/editor/app/session.js'), was = p.current(); await p.open(id); return p.current() === was; }, id);
  assert.equal(stamp, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a write the browser aborts at its commit is not saved: the edit says so, and a look is not kept', opts, async () => {
  const { context, page, errors, ids } = await launch(['E.jpg']);
  const id = ids['E.jpg'];
  await page.evaluate(async (id) => (await import('/lab/editor/app/session.js')).open(id), id);
  await opened(page, id);
  // the request succeeds, then its transaction aborts (as a full disk does at the commit)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) { const r = put.apply(this, a); if (window.ABORT?.includes(this.name)) r.addEventListener('success', () => { try { this.transaction.abort(); } catch { /* done already */ } }); return r; };
    window.ABORT = ['docs', 'looks'];
  });
  const got = await page.evaluate(async (id) => {
    const D = await import('/lab/editor/app/doc/store.js'), O = await import('/lab/editor/app/doc/open.js'), looks = await import('/lab/editor/app/looks.js'), p = await import('/lab/editor/app/session.js');
    const edit = await D.saveDoc(O.doc()).then(() => 'saved', (e) => `not saved: ${e.name}`);
    const look = await looks.addMine('Kept?', p.state()).then(() => 'saved', (e) => `not saved: ${e.name}`);
    return { edit, look, listed: looks.list('mine').some((l) => l.name === 'Kept?') };
  }, id);
  assert.deepEqual(got, { edit: 'not saved: AbortError', look: 'not saved: AbortError', listed: false });
  await page.evaluate(async () => (await import('/lab/editor/app/session.js')).turn('Exposure', 0.5));
  await until(() => page.evaluate(async () => /could not be saved/.test((await import('/lab/editor/app/session.js')).current()?.status || '')), { message: 'the photo says its edit was not saved' });
  await page.evaluate(() => { window.ABORT = []; });
  assert.deepEqual(errors, []);
  await context.close();
});

test("a look's tile follows the photo's own edit under it, and the one it replaces goes", opts, async () => {
  const { context, page, errors, ids } = await launch(['F.jpg']);
  await page.evaluate(async (id) => (await import('/lab/editor/app/session.js')).open(id), ids['F.jpg']);
  await opened(page, ids['F.jpg']);
  const ask = () => page.evaluate(async () => { const t = await import('/lab/editor/app/tiles.js'), p = await import('/lab/editor/app/session.js'); return t.tile('mine:test', () => p.worn(p.state()), 96); });
  const made = async (not = '') => until(async () => { const u = await ask(); return u && u !== not ? u : ''; }, { message: 'the tile is made' });
  const first = await made();
  assert.equal(await ask(), first, 'kept while the edit under it is the same');
  await page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'); p.turn('Exposure', 1.5); await p.draw(); });
  const stand = await ask();
  assert.equal(stand, first, 'the old one stands in while the new one is made');
  const second = await made(first);
  assert.notEqual(second, first, 'made again: the exposure under the look changed');
  const gone = await page.evaluate((u) => fetch(u).then(() => false, () => true), first);
  assert.equal(gone, true, 'the one it replaced is let go, not kept beside it');
  // a change the look itself sets (a profile) does not make it again
  await page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'), cur = p.current(); cur.profile = 'other'; p.changed(); });
  assert.equal(await ask(), second);
  assert.deepEqual(errors, []);
  await context.close();
});
