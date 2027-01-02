// What the old boards did and the new frame had lost, put back (docs/design/EDITOR-ARCHITECTURE.md §2.7, §4.2–4.6),
// each under real taps at a phone's size: Match (the Library's Edit › Match to the first, and the editor's ⋯ › Match
// to…), Auto white balance and the white-balance eyedropper in Color, XMP in and out (⋯ › Import XMP settings…, Save
// XMP sidecar), a slider's − / + held stepping on as the old dial did, the kept view shown at once when a photo opens
// again, and the old layers host's stale keys swept on load. Photos are JPEGs drawn by the test; views are fitted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base, ed, ids;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
  ed = await openEditor(browser, base, { context: { acceptDownloads: true } });
  // four photos, the first the newest (first in the grid): the reference, one shot a stop brighter, one a stop darker, one with no shooting data
  ids = await addDrawn(ed.page, ['DSCF0001.JPG', 'DSCF0002.JPG', 'DSCF0003.JPG', 'DSCF0004.JPG'].map((name, i) => ({ name, hue: i * 70, lastModified: 1_700_000_400_000 - i * 60_000 })));
  await ed.page.evaluate(async ([ids]) => {
    const store = await import('/photos/app/store.js'), S = await import('/photos/app/doc/store.js'), H = await import('/photos/app/doc/history.js');
    const shot = (iso) => ({ camera: 'Test camera', lens: '', iso, time: 1 / 100, f: 4, mm: 23 });
    await store.update(ids[0], { shot: shot(200) }); await store.update(ids[1], { shot: shot(400) }); await store.update(ids[2], { shot: shot(100) }); await store.update(ids[3], { shot: {} });
    await S.updateDoc(ids[0], (d, h) => { const v = d.variants[0], e = { ...v.edit, wb: { ...v.edit.wb, mode: 'custom', temp: 4200, tint: 12 }, light: { ...v.edit.light, exposure: 0.5 } }; return { doc: { ...d, variants: [{ ...v, edit: e }] }, history: h || H.newHistory(v.edit) }; });
  }, [ids]);
});
after(async () => { await ed?.context.close(); await browser?.close(); server?.close(); });

/** Waits until `fn` (run in the page, and awaited there: it may read the app's modules) is true. */
async function until(page, fn, arg, timeout = 60_000) {
  for (const t0 = Date.now(); !(await page.evaluate(fn, arg)); await new Promise((r) => setTimeout(r, 50))) if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${String(fn).slice(0, 120)}`);
}
/** A photo's current edit (the open one's as it is now). */
const editOf = (page, id) => page.evaluate(async (id) => (await import('/photos/app/doc/match.js')).editOf(id), id);
const shown = (page, sel) => page.locator(`.ed-screen:not([hidden]) ${sel}`).first();
/** A tool's room, in the strip's place, and back to the strip (ui/editor/sheet.js). */
const room = async (page, tab, section) => { await page.evaluate(async ([tab, section]) => { (await import('/photos/ui/editor/sheet.js')).toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab, section } })); }, [tab, section]); await page.locator('.t2-done:visible').waitFor(); };
const leave = async (page) => { const d = page.locator('.t2-done:visible'); if (await d.count()) { await d.tap(); await d.waitFor({ state: 'hidden' }); } };
const sheetAt = (page, h) => page.evaluate(async (h) => (await import('/photos/ui/editor/screen.js')).editorNow().setHeight(h), h);
/** The editor on a photo (each test can run alone: `--test-name-pattern`). */
async function inEditor(page, id) {
  const here = await page.evaluate(async ([S, id]) => { const r = await import('/photos/app/router.js'); return r.current().screen === 'editor' && (await import(S)).current()?.id === id; }, [SESSION, id]);
  if (!here) await openPhoto(page, id);
  await page.waitForSelector('.ed-screen[data-screen="editor"]:not([hidden]) .t2-bar [aria-label="More"]');
}
const lastStep = (page) => page.evaluate(async () => { const x = (await import('/photos/app/doc/open.js')).history(); return { at: x.at, label: x.items[x.at - 1]?.label || '' }; });

test('Match: the Library’s Edit › Match to the first, and the editor’s ⋯ › Match to…', opts, async () => {
  const { page } = ed;
  await page.waitForSelector('.lib-tile');
  await shown(page, '.lib-icon-btn[aria-label="Select"]').tap();
  for (const id of [ids[0], ids[1], ids[3]]) await page.locator(`.lib-tile[data-id="${id}"]`).tap();
  await until(page, () => /3 selected/.test(document.querySelector('.lib-batch-n')?.textContent || ''));
  await shown(page, '.lib-bkey[aria-label="Edit"]').tap();
  await page.locator('.lib-row', { hasText: 'Match to the first' }).tap();
  await until(page, () => /^Matched/.test(document.querySelector('.lib-work-line')?.textContent || ''));
  assert.match(await page.locator('.lib-work-line').textContent(), /Matched 2 photos · 1 white balance only/);
  const one = await editOf(page, ids[1]), none = await editOf(page, ids[3]);
  assert.deepEqual([one.wb.mode, one.wb.temp, one.wb.tint, one.light.exposure], ['custom', 4200, 12, -0.5], 'a stop more light: a stop less exposure, the reference’s white');
  assert.deepEqual([none.wb.temp, none.wb.tint, none.light.exposure], [4200, 12, 0], 'no shooting data: the white balance alone');
  assert.ok(await page.evaluate(async (id) => (await import('/photos/app/store.js')).photos().find((p) => p.id === id)?.edited, ids[1]), 'marked edited');
  await page.locator('.lib-sheet .lib-btn.primary', { hasText: 'Done' }).tap().catch(() => page.keyboard.press('Escape'));
  await page.evaluate(async () => (await import('/photos/ui/library/screen.js')).selectMode(false));
  // the editor: this photo (shot a stop darker) matched to the reference from ⋯
  await openPhoto(page, ids[2]);
  await shown(page, '.t2-bar [aria-label="More"]').tap();
  await page.locator('.t2-tb [data-id="copy"]').tap();
  await page.locator('.t2-prow', { hasText: 'Match another photo' }).tap();
  await page.locator('.t2-prow', { hasText: 'DSCF0001.JPG' }).tap();
  await until(page, async () => (await import('/photos/app/doc/open.js')).current()?.edit.light.exposure === 1.5);
  const e = await editOf(page, ids[2]);
  assert.deepEqual([e.wb.mode, e.wb.temp, e.wb.tint], ['custom', 4200, 12]);
  assert.equal((await lastStep(page)).label, 'Matched · DSCF0001', 'one step, named for the reference');
});

test('White balance: Auto and the eyedropper in Color', opts, async () => {
  const { page } = ed;
  await inEditor(page, ids[2]);
  await shown(page, '#t2-tab-color').tap();
  await room(page, 'color', 'wb');
  // (a white of its own first: nothing in this photo is neutral, so Auto goes back to the camera's, and is a step only from another)
  await page.evaluate(async () => (await import('/photos/app/session.js')).setValues({ Temp: 4200, Tint: 12 }, '', 'Warmer'));
  const n0 = (await lastStep(page)).at;
  await shown(page, '.t2-sheet-body .t2-act[aria-label="Auto"]').tap();
  await until(page, async ([n0]) => { const x = (await import('/photos/app/doc/open.js')).history(); return x.at > n0 && /^White balance · Auto/.test(x.items[x.at - 1].label); }, [n0]);
  // the eyedropper: armed, a tap on the photo picks the white there
  // (its pixels not there the first two times, as over a photo still being drawn: they are asked for again)
  await page.evaluate(async () => { const { engine } = await import('/photos/ui/editor/deps.js'), real = engine.pixels; let none = 2; engine.pixels = async () => { if (none-- > 0) return null; engine.pixels = real; return real(); }; });
  await shown(page, '.t2-sheet-body [aria-label^="Pick white balance from the photo"]').tap();
  await page.waitForSelector('.t2-pick-layer');
  // (on the picture itself, once it lies still: it moves up as the sheet comes, and a tap beside it picks nothing)
  const spot = () => page.evaluate(async () => {
    const r = document.querySelector('.t2-pick-layer').getBoundingClientRect(), p = (await import('/photos/ui/viewer/viewer.js')).fromPicture(0.3, 0.5);
    return { x: Math.round(p.x - r.left), y: Math.round(p.y - r.top) };
  });
  let at = await spot(), still = 0;
  for (let k = 0; k < 200 && still < 3; k++) { await new Promise((r) => setTimeout(r, 100)); const now = await spot(); still = now.x === at.x && now.y === at.y ? still + 1 : 0; at = now; }
  await page.locator('.t2-pick-layer').tap({ position: at });
  await until(page, async () => { const x = (await import('/photos/app/doc/open.js')).history(); return x.items[x.at - 1]?.label === 'White balance Picked'; });
  assert.equal(await page.locator('.t2-pick-layer').count(), 0, 'the picker is put away after its tap');
  await leave(page);
});

test('XMP: ⋯ › Presets › Import XMP settings lays a sidecar on as one step; Save XMP sidecar downloads the edit', opts, async () => {
  const { page } = ed;
  await inEditor(page, ids[2]);
  const xml = await page.evaluate(async () => {
    const O = await import('/photos/app/doc/open.js'), X = await import('/photos/app/doc/xmp-map.js'), e = O.current().edit;
    return X.editToXmp({ ...e, light: { ...e.light, exposure: 1.25, contrast: 20 } }, { doc: false });   // (crs: values only, as Lightroom writes them)
  });
  await shown(page, '.t2-bar [aria-label="More"]').tap();
  await page.locator('.t2-tb [data-id="presets"]').tap();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.t2-prow', { hasText: 'Import XMP settings' }).tap();
  await (await chooser).setFiles({ name: 'DSCF0003.xmp', mimeType: 'application/rdf+xml', buffer: Buffer.from(xml) });
  await until(page, async () => (await import('/photos/app/doc/open.js')).current()?.edit.light.exposure === 1.25);
  assert.equal((await page.evaluate(async () => (await import('/photos/app/doc/open.js')).current().edit.light.contrast)), 20);
  assert.equal((await lastStep(page)).label, 'XMP · DSCF0003');
  // and out again: the edit as a file other editors read, with our exact copy inside
  await shown(page, '.t2-bar [aria-label="More"]').tap();
  await page.locator('.t2-tb [data-id="presets"]').tap();
  const dl = page.waitForEvent('download');
  await page.locator('.t2-prow', { hasText: 'Save XMP sidecar' }).tap();
  const file = await dl, text = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  assert.equal(file.suggestedFilename(), 'DSCF0003.xmp');
  assert.match(text, /crs:Exposure2012="1\.25"/);
  assert.match(text, /th:Doc="/);
});

test('a slider’s + held steps on (the old dial’s run-on) as one step of history; two taps on the label reset it', opts, async () => {
  const desk = await openEditor(browser, base, { viewport: { width: 1280, height: 800 }, context: { hasTouch: false, isMobile: false } }), { page } = desk;   // (− and + are a mouse's: a finger has the whole line)
  const [id] = await addDrawn(page, [{ name: 'DSCF0005.JPG', hue: 40 }]);
  await openPhoto(page, id);
  const row = shown(page, '.t2-sheet-body .t2-sl[data-path="light.contrast"]'), plus = row.locator('.t2-sl-step[data-by="1"]');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await plus.waitFor();
  const n0 = (await lastStep(page)).at, v0 = await page.evaluate(async () => (await import('/photos/app/doc/open.js')).get('light.contrast'));
  // (the + is pressed where it has come to rest: the sheet may still be gliding to its height after the scroll)
  let b = await plus.boundingBox(); for (let k = 0; k < 40; k++) { await page.waitForTimeout(100); const c = await plus.boundingBox(); if (c.x === b.x && c.y === b.y) break; b = c; }
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  await until(page, async ([v0]) => (await import('/photos/app/doc/open.js')).get('light.contrast') >= v0 + 8, [v0], 20_000);
  await page.mouse.up();
  await until(page, async ([n0]) => (await import('/photos/app/doc/open.js')).history().at === n0 + 1, [n0]);
  const v1 = await page.evaluate(async () => (await import('/photos/app/doc/open.js')).get('light.contrast'));
  assert.ok(v1 >= v0 + 8 && v1 < 100, `held, it stepped on (${v0} → ${v1})`);
  assert.equal((await lastStep(page)).at, n0 + 1, 'the whole hold is one step');
  // the − key once: one step down
  await row.locator('.t2-sl-step[data-by="-1"]').click();
  await until(page, async ([v1]) => (await import('/photos/app/doc/open.js')).get('light.contrast') === v1 - 1, [v1]);
  // two taps on the label: back to its start
  const label = row.locator('.t2-sl-label');
  await label.dblclick();
  await until(page, async () => (await import('/photos/app/doc/open.js')).get('light.contrast') === 0);
  await desk.context.close();
});

test('the kept view: a photo opened again shows its last edit at once, before the engine has it', opts, async () => {
  const { page } = ed;
  const id = ids[2];
  await inEditor(page, id);
  await page.evaluate(async (S) => { (await import('/photos/app/doc/open.js')).set('light.contrast', 15); await (await import(S)).saveNow(); }, SESSION);   // an edit to keep
  await page.goBack();
  await page.waitForSelector('.ed-screen[data-screen="library"]:not([hidden]) .lib-tile');
  await until(page, async ([id]) => { const { markOf } = await import('/photos/app/kept-view.js'), { markOfEdit } = await import('/photos/app/doc/paths.js'), { editOf } = await import('/photos/app/doc/match.js');
    return (await import('/photos/app/store.js')).photos().find((p) => p.id === id)?.view === markOf(markOfEdit(await editOf(id))); }, [id]);
  // open another photo between, so the one we come back to is opened anew
  await openPhoto(page, ids[0]);
  await page.goBack();
  await page.waitForSelector('.ed-screen[data-screen="library"]:not([hidden]) .lib-tile');
  await page.evaluate(async ([S, id]) => {
    const s = await import(S), w = /** @type {any} */ (window), was = s.img.currentSrc || s.img.src; w.KV = [];   // (the picture left from the photo before is not this one's)
    const look = () => { const c = s.current(); if (c?.id === id) w.KV.push({ src: s.img.currentSrc || s.img.src, on: (s.img.currentSrc || s.img.src) !== was && s.img.isConnected && !!s.img.closest('.ed-screen[data-screen="editor"]') && !s.img.closest('[hidden], [inert]'), ready: s.ready }); if (!(c?.id === id && s.ready)) requestAnimationFrame(look); };
    requestAnimationFrame(look);
  }, [SESSION, id]);
  const opens = () => page.evaluate(async () => (await import('/photos/app/timings.js')).kept().filter((t) => t.kind === 'open'));
  const n0 = (await opens()).length;
  await page.locator(`.lib-tile[data-id="${id}"]`).tap();
  await until(page, async ([S, id]) => { const s = await import(S); return s.current()?.id === id && s.ready; }, [SESSION, id]);
  const seen = await page.evaluate(() => /** @type {any} */ (window).KV), early = seen.filter((x) => !x.ready && x.on);
  assert.ok(early.length, `the photo was on screen before the engine had it (${JSON.stringify(seen.slice(-3))})`);
  // and that picture was the kept one, not the camera's JPEG (the open's timing says which it showed first)
  await until(page, async ([n0]) => (await import('/photos/app/timings.js')).kept().filter((t) => t.kind === 'open').length > n0, [n0]);
  const last = (await opens()).at(-1);
  assert.equal(last.kept, 1, `the first picture was the kept view (${JSON.stringify(last)})`);
});

/** The squares' edges along the middle row of the photo as the screen shows it (a screenshot of the photo area, read
 * back in the page): one x per edge, a run of changed pixels counted once. */
async function edgesAcross(page) {
  const png = await page.locator('.ed-screen:not([hidden]) .t2-photo').screenshot();
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d'); g.drawImage(bm, 0, 0);
    const y = Math.round(bm.height / 2), d = g.getImageData(0, y, bm.width, 1).data, L = (x) => (d[x * 4] + d[x * 4 + 1] + d[x * 4 + 2]) / 3;
    const out = []; let run = -1;
    for (let x = 1; x < bm.width; x++) { if (Math.abs(L(x) - L(x - 1)) > 12) { if (run < 0) run = x; } else if (run >= 0) { out.push((run + x - 1) / 2); run = -1; } }
    return out;
  }, png.toString('base64'));
}
/** Every square of the drawn chequer (40 px of 900, fitted) as wide as the next, across the whole width: no seam. */
function evenSquares(xs, what) {
  const gaps = xs.slice(2, -2).map((x, i, a) => (i ? x - a[i - 1] : null)).filter((g) => g !== null), mid = gaps.slice().sort((a, b) => a - b)[gaps.length >> 1];
  assert.ok(gaps.length >= 12, `${what}: the squares were found (${JSON.stringify(xs)})`);
  const odd = gaps.filter((g) => Math.abs(g - mid) > 2.5);
  assert.deepEqual(odd, [], `${what}: every square ${mid} px wide (edges at ${JSON.stringify(xs)})`);
}

test('the fitted photo has no seam: a regular chequer stays regular across the view, on Light and on Crop', opts, async () => {
  const { page } = ed;
  await inEditor(page, ids[3]);
  await until(page, async (S) => { const s = await import(S); return s.ready && !s.busy(); }, SESSION);
  evenSquares(await edgesAcross(page), 'Light');
  await shown(page, '#t2-tab-crop').tap();
  await room(page, 'crop', 'frame');   // (the guides' choice is kept there)
  const guides = (/** @type {string} */ k) => shown(page, `.t2-sheet-body [aria-label="Lines over the photo"] .t2-seg-b:text-is("${k}")`).tap();
  await guides('None');   // (the thirds guides are lines of their own)
  await until(page, async (S) => { const s = await import(S); return s.ready && !s.busy(); }, SESSION);
  evenSquares(await edgesAcross(page), 'Crop');
  await guides('Thirds');
  await leave(page);
});

test('settings load sweeps the old layers host’s keys (th.layers.host.*), as it did th.editor.shell', opts, async () => {
  const fresh = await openEditor(browser, base, { init: () => { localStorage.setItem('th.layers.host.h.crop', '"half"'); localStorage.setItem('th.layers.host.open.light.basic', 'true'); localStorage.setItem('th.editor.shell', 'old'); } });
  await fresh.page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; });
  const left = await fresh.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('th.layers.host') || k === 'th.editor.shell'));
  assert.deepEqual(left, []);
  await fresh.context.close();
});
