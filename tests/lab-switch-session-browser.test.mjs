// The switch-over (docs/design/EDITOR-ARCHITECTURE.md §2.6, §2.8): the session opens every photo through its edit
// document. A made-up photo whose legacy `edits` record holds a mask of each kind (brush, linear, radial, luminance,
// colour) opens through the new session to the very frame the old path drew of that record (session.js `paint` before
// the switch: adjust.js `dials` with the record's masks, on the same engine); an edit made now is an op of its document
// (`docs` and `history`), the legacy record is left as it was, and the edit is there after a reload.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, SESSION, launchOptions, addDrawn, shellReady } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

const MASKS = [
  { kind: 'Linear', n: 1, vals: { Exposure: 0.6 }, invert: false, a: [0.5, 0.1, 0.5, 0.6], pick: null },
  { kind: 'Radial', n: 1, vals: { Saturation: -50, Feather: 70 }, invert: true, a: [0.5, 0.5, 0.3, 0.2], pick: null },
  { kind: 'Brush', n: 1, vals: { Exposure: -0.5 }, invert: false, a: null, pick: null, strokes: [{ id: 1, r: 0.05, feather: 50, flow: 100, erase: false, pts: [0.3, 0.3, 0.4, 0.35, 0.5, 0.4] }] },
  { kind: 'Luminance', n: 1, vals: { Contrast: 30, Range: 40 }, invert: false, a: null, pick: [0.5] },
  { kind: 'Color', n: 1, vals: { Hue: 20 }, invert: false, a: null, pick: [0.6, 0.3] },
];
const RECORD = { Exposure: 0.3, Contrast: 10, Noise: 0, noise0: 0, wb: 'As shot', profile: '', geo: null, curve: null, cube: '', masks: MASKS, spots: [], v: 2, push: 1 };

/** Waits until the open photo is developed and at rest. */
const rest = (page) => page.evaluate(async (S) => { const p = await import(S); for (let i = 0; i < 2400 && !(p.ready && !p.busy()); i++) await new Promise((r) => setTimeout(r, 50)); return p.ready; }, SESSION);

test('a legacy record with every mask kind opens to the frame it always had; an edit now is a document op and survives a reload', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  await shellReady(page);
  const [id] = await addDrawn(page, [{ name: 'MASKS.jpg' }]);
  // the record as the old session wrote it, straight into the legacy store (explicitly on the classic pipeline since JPEG now defaults to the render graph)
  await page.evaluate(async ([id, rec]) => {
    const S = await import('/photos/app/settings.js'); await S.ready; await S.set('render.pipeline', 'classic');
    const d = await (await import('/photos/app/db.js')).open();
    await new Promise((res, rej) => { const t = d.transaction('edits', 'readwrite'); t.objectStore('edits').put(rec, id); t.oncomplete = res; t.onabort = rej; });
  }, [id, RECORD]);
  await page.evaluate(async ([S, id]) => (await import(S)).open(id), [SESSION, id]);
  assert.ok(await rest(page), 'it opens');
  const r = await page.evaluate(async (S) => {
    const p = await import(S), L = await import('/photos/app/doc/legacy.js'), O = await import('/photos/app/doc/open.js');
    const hash = (/** @type {ImageData} */ im) => { let h = 0x811c9dc5; for (let i = 0; i < im.data.length; i++) h = Math.imul(h ^ im.data[i], 0x01000193); return `${im.width}x${im.height}:${(h >>> 0).toString(36)}`; };
    let now = '', old = '';
    await p.alone(async () => {
      const e = p.eng, c = p.current(), more = { fit: true, screen: false, wide: false, fitSharpen: true, draft: false, fast: false, showMaskNo: -1 };
      await p.drawWith(more); now = hash(await e.snapshot());
      // the old path: the record's values and masks as the session held them, adjust.js `dials`
      const st = L.toState(O.current().edit), v = st.values;
      // (what the one process does over the legacy dials, written out as tests/lab-develop-params.test.mjs does: Contrast's
      // slope 0.6·c + 0.4·c³ stops, Radius above 1 spread to σ 1.6 at 3, grading's tints s·(1 + 0.5·s²) of 0.08, the sensor row)
      const d = p.dials(v, st.curve), k = v.Contrast / 100, ed = O.current().edit, N = ed.detail.noise, S = ed.detail.sharpen;
      const radius = d.radius > 1 ? 1 + ((d.radius - 1) * (1.6 / 0.7 - 1)) / 2 : d.radius;
      const grade = d.grade && d.grade.map((/** @type {number} */ x, /** @type {number} */ i) => { if (i >= 16 || i % 4 > 1) return x; const z = i - (i % 4), q = Math.hypot(d.grade[z], d.grade[z + 1]) / 0.08; return x * (1 + 0.5 * q * q); });
      await e.render(v.Exposure + c.shotEv, 2 ** (0.6 * k + 0.4 * k ** 3), { ...d, radius, grade, noiseDetail: (N.detail ?? 50) / 100, noiseContrast: (N.contrast || 0) / 100, masking: (S.masking || 0) / 100, starfish: N.starfish ?? -1, masks: st.masks, baseEv: c.shotEv, ...more });
      old = hash(await e.snapshot());
      await p.drawWith(more);
    });
    return { now, old, layers: O.current().edit.layers.map((l) => l.mask.items[0].kind), masks: p.current().masks.length };
  }, SESSION);
  assert.deepEqual(r.layers, ['linear', 'radial', 'brush', 'luma', 'color'], 'one layer a mask');
  assert.equal(r.masks, 5, 'the session still sees five masks');
  assert.equal(r.now, r.old, 'the frame from the document is the frame of the record');
  // an edit now: an op of the document, written to `docs` and `history`; the legacy record untouched
  const wrote = await page.evaluate(async ([S, id]) => {
    const p = await import(S), D = await import('/photos/app/doc/store.js');
    p.turn('Exposure', 1.2); await p.saveNow();
    const [doc, hist] = await D.tx(['docs', 'history'], 'readonly', (t) => { const a = t.objectStore('docs').get(id), b = t.objectStore('history').get(`${id}/v1`); return () => [a.result, b.result]; });
    const rec = await D.tx(['edits'], 'readonly', (t) => { const c = t.objectStore('edits').get(id); return () => c.result; });   // (th-editor's, a database of its own)
    return { exposure: doc?.variants[0].edit.light.exposure, ops: hist?.ops.map((/** @type {any} */ o) => o.label), recExposure: rec?.Exposure, recSteps: rec?.steps };
  }, [SESSION, id]);
  assert.equal(wrote.exposure, 1.2);
  assert.equal(wrote.ops.at(-1), 'Exposure +1.20');
  assert.equal(wrote.recExposure, 0.3, 'the legacy record is never written');
  assert.equal(wrote.recSteps, undefined);
  // a reload: the photo opens with the edit made, its history with it
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(async ([S, id]) => { const st = await import('/photos/app/store.js'); await st.loaded(); await (await import(S)).open(id); }, [SESSION, id]);
  assert.ok(await rest(page));
  const back = await page.evaluate(async (S) => { const p = await import(S); return { e: p.value('Exposure'), last: p.history().steps.at(-1)?.name, masks: p.current().masks.length }; }, SESSION);
  assert.deepEqual(back, { e: 1.2, last: 'Exposure +1.20', masks: 5 });
  assert.deepEqual(errors, []);
  await context.close();
});
