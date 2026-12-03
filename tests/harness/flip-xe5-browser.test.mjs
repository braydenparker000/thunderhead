// The flip on the public CC0 X-E5 sample (docs/design/EDITOR-ARCHITECTURE.md §9.1; the made-up photo's case is
// tests/lab-flip-browser.test.mjs, whose header says the whole of it). A harness check, not part of `npm test` or CI's
// slow suite. By default each case runs on a 1920 × 1278 sensor window of the RAF (tests/helpers/real-crop.mjs: real sensor
// values, the real X-Trans pattern and levels, no lens correction; imported into the editor as a RAF-kind photo that holds only the
// RAF's header and camera JPEG, its kept copy and decoded window laid where the session looks), a few minutes a case; TH_FULL=1 (or `--full`) runs the whole 40 MP file, where each case
// takes 30 minutes and more on a software GPU. Run by hand: `npm run test:harness` (CHROMIUM_PATH as for the browser tests;
// TH_RAF=<any local RAF> for another file). On the window the classic pipeline has only its fitted frame (the window's file is
// the RAF's header and camera JPEG: the classic decoder finds no sensor in it, and before 2026-12-02 the case waited 15 minutes
// for a full size that could not come); the classic 100 % comparison runs with TH_FULL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serve } from '../../scripts/serve.mjs';
import { until } from '../fixtures/waits.mjs';
import * as flip from '../helpers/flip.mjs';
import { FULL, cropOf, importCrop, install, launch, prepare, rafPath, report, report as realReport } from '../helpers/real-crop.mjs';

const raf = rafPath();
const local = process.env.SITE_URL ? 'local only (a software GPU)' : false;
const GATE = JSON.parse(readFileSync(new URL('../../scripts/truth/gate.json', import.meta.url), 'utf8'));
let server, browser, base;
before(async () => {
  if (local) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });
const editor = (o) => flip.editor({ browser, base }, o);
const { openAs } = flip;
/** The photo in the Library with its kept copy: the whole RAF (TH_FULL), or the window as a placeholder-RAF photo with its kept copy (cut once, cached). */
let fixture = /** @type {Promise<any> | null} */ (null);
const importRaf = async (/** @type {import('playwright').Page} */ page) => {
  if (FULL) return flip.importRaf(page);
  fixture ??= cropOf({ file: /** @type {string} */ (raf.file), log: (m) => console.log(`fixture: ${m}`) });
  const fx = await fixture;
  await install(page, fx);
  return importCrop(page, fx, /** @type {string} */ (raf.file));
};

const opts = { skip: local || raf.why || false, timeout: 1_800_000 };

test('the X-E5 on the graph: fitted equals the classic pipeline\'s with a profile and a LUT on, drafts settle to a fresh render, 100 % is Full, the export\'s and the classic\'s, compare\'s other side by render(edit, { region }), and every failure falls back to classic', opts, async () => {
  const { context, page, errors } = await editor();
  const id = await importRaf(page);
  const report = /** @type {Record<string, any>} */ ({});
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.starfish', 'off'); });   // (Starfish on a software GPU: many minutes; it is the best tier, not what is tried here)
  // 1. opened on the graph from the kept copy, the profile and the .cube on, the fitted view settles on Full
  await openAs(page, id, 'graph');
  const fit = await page.evaluate(async () => {
    const S = await import('/photos/app/session.js'), looks = await import('/photos/app/looks.js'), G = /** @type {any} */ (globalThis);
    const prof = S.looks().find((l) => /Flip Test/.test(l.label)); S.pickLook(prof.id); S.pickCube(looks.list('cube')[0].id);
    const { vp } = await /** @type {any} */ (globalThis).view();
    const t0 = performance.now(); while (!(vp.stage().shown === 'full' && !vp.stage().making && vp.layer?.edit?.look?.lut)) { if (performance.now() - t0 > 600_000) throw new Error(`fitted never settled: ${JSON.stringify(vp.stage())}`); await new Promise((r) => setTimeout(r, 100)); }
    const ph = S.photo(), E = await import('/photos/app/session/edit.js'), e = E.edit();
    const preview = await ph.render({ edit: e, region: 'all', level: 1, tier: 'preview', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    G.graphPreview = new ImageData(new Uint8ClampedArray(preview.words.buffer).slice(), preview.rect.w, preview.rect.h);
    G.graphFull = await S.pixels();
    // what is on screen (the viewport's layer, L2 or L3) against the L1 frame averaged onto its pixels: the same picture
    const on = await vp.readback(), f = G.graphFull, k = f.width / on.width; let sum = 0, most = 0, n = 0;
    for (let y = 0; y < on.height; y++) for (let x = 0; x < on.width; x++) {
      const x0 = Math.floor(x * k), y0 = Math.floor(y * k), x1 = Math.min(f.width, Math.max(x0 + 1, Math.floor((x + 1) * k))), y1 = Math.min(f.height, Math.max(y0 + 1, Math.floor((y + 1) * k)));
      for (let c = 0; c < 3; c++) { let t = 0; for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) t += f.data[(v * f.width + u) * 4 + c]; const d = Math.abs(t / ((x1 - x0) * (y1 - y0)) - on.data[(y * on.width + x) * 4 + c]); sum += d; most = Math.max(most, d); n++; }
    }
    return { shotEv: S.current().shotEv, look: e.look, layer: { tier: vp.layer.tier, level: vp.layer.level, size: [on.width, on.height], vsL1: { mean: +(sum / n).toFixed(2), most: +most.toFixed(1) } }, open: JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === 'open').at(-1) };
  });
  report.fitted = fit; console.log(`# fitted: ${JSON.stringify(report.fitted)}`);
  assert.ok(fit.open?.graph === 1 && fit.open?.fromCopy === 1, `opened on the graph from the kept copy (${JSON.stringify(fit.open)})`);
  assert.ok(fit.look.profile && fit.look.lut?.id, 'a profile and a LUT on');
  assert.ok(fit.layer.vsL1.mean <= 2, `the fitted layer on screen is the L1 frame made smaller (${JSON.stringify(fit.layer)}; 2026-12-02: L2 and L3 read the scene at 2× and 4× its place)`);
  // the same photo and edit by the classic pipeline: its fitted canvas is the table's (the graph's preview), and the graph's Full the exact maths
  // (the window, real-crop.mjs, is not a RAF the classic decoder can read: there the classic frame is the kept copy's, its full size not made)
  await openAs(page, id, 'classic', { whole: FULL });
  const cmp = await page.evaluate(async () => {
    const S = await import('/photos/app/session.js'), G = /** @type {any} */ (globalThis), c = await S.pixels();
    return { shotEv: S.current().shotEv, preview: G.apart(c, G.graphPreview), full: G.apart(c, G.graphFull), dE: G.dE(c, G.graphFull) };
  });
  report.classicFitted = cmp; console.log(`# classicFitted: ${JSON.stringify(report.classicFitted)}`);
  assert.equal(cmp.shotEv, fit.shotEv, 'the same brightness the shot opens at');
  assert.equal(cmp.preview.n, 0, `the graph's preview is the classic fitted frame, bit for bit (${JSON.stringify(cmp)})`);
  // 2. back on the graph: a slider drag draws drafts, and settles to what a fresh render makes
  await openAs(page, id, 'graph');
  const drag = await page.evaluate(async () => {
    const S = await import('/photos/app/session.js'), A = S, G = /** @type {any} */ (globalThis);
    const { vp } = await /** @type {any} */ (globalThis).view(); const seen = new Set();
    S.setDraft(true);
    for (let i = 1; i <= 12; i++) { A.setValues({ Exposure: i * 0.05 }, 'Exposure', 'Exposure', String(i * 0.05)); await new Promise((r) => requestAnimationFrame(() => r(0))); if (vp.layer) seen.add(vp.layer.tier); await new Promise((r) => setTimeout(r, 60)); }
    const t1 = performance.now(); while (!seen.has('draft') && performance.now() - t1 < 60_000) { if (vp.layer) seen.add(vp.layer.tier); await new Promise((r) => setTimeout(r, 20)); }
    S.setDraft(false);
    const t0 = performance.now(); while (!(vp.stage().shown === 'full' && !vp.stage().making)) { if (performance.now() - t0 > 600_000) throw new Error('never settled'); await new Promise((r) => setTimeout(r, 100)); }
    const l = vp.layer, shown = await vp.readback(), r = await S.photo().render({ edit: l.edit, region: l.region, level: l.level, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    return { tiers: [...seen], settled: G.apart(shown, new ImageData(new Uint8ClampedArray(r.words.buffer).slice(), r.rect.w, r.rect.h)), exposure: l.edit.light.exposure };
  });
  report.drag = drag; console.log(`# drag: ${JSON.stringify(report.drag)}`);
  assert.ok(drag.tiers.includes('draft'), `drafts drawn while the finger is down (${drag.tiers})`);
  assert.equal(drag.settled.n, 0, 'settled on what a fresh render makes');
  assert.ok(Math.abs(drag.exposure - 0.6) < 1e-6, 'the last value');
  // 3. 100 %: Full, complete layers only, the export's (I1), and the classic pipeline's within the measured bound
  const z = await page.evaluate(async () => {
    const Z = await import('/photos/app/zoom.js'), S = await import('/photos/app/session.js'), V = await import('/lab/engine/graph/verify.js');
    const { vp } = await /** @type {any} */ (globalThis).view(); const layers = [];
    const t0 = performance.now(); Z.toggle();
    for (;;) { const l = vp.layer; if (l && !layers.includes(l)) layers.push(l); const s = vp.stage(); if (l?.level === 0 && s.shown === 'full' && !s.making && Z.info().rest) break; if (performance.now() - t0 > 900_000) throw new Error(`100 % never reached Full: ${JSON.stringify(s)}`); await new Promise((r) => setTimeout(r, 50)); }
    const l = vp.layer, ph = S.photo(), im = await vp.readback(), took = (performance.now() - t0) / 1000;
    const complete = layers.every((x) => x.words === null || x.words.length === x.rect.w * x.rect.h);
    const c = { x: l.region.x + (l.region.w >> 1) - 96, y: l.region.y + (l.region.h >> 1) - 96, w: 192, h: 192 };
    const I1 = await V.viewEqualsExport(ph, l.edit, c, 'full');
    const ex = await ph.render({ edit: l.edit, region: c, level: 0, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } }), h = /** @type {Uint16Array} */ (ex.pixels);
    let most = 0; for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(im.data[((c.y - l.rect.y + y) * l.rect.w + c.x - l.rect.x + x) * 4 + k] - Math.round(h[(y * c.w + x) * 4 + k] / 257)));
    const crop = new ImageData(c.w, c.h); for (let y = 0; y < c.h; y++) crop.data.set(im.data.subarray(((c.y - l.rect.y + y) * l.rect.w + c.x - l.rect.x) * 4, ((c.y - l.rect.y + y) * l.rect.w + c.x - l.rect.x + c.w) * 4), y * c.w * 4);
    /** @type {any} */ (globalThis).zoomCrop = { crop, c };
    return { took, tiers: layers.map((x) => `${x.tier}@${x.level}`), complete, region: l.region, I1, shownVsExport: most, c };
  });
  report.zoom = { ...z, I1: { ok: z.I1.ok, develop: z.I1.develop.max, encoded: z.I1.encoded.max } }; console.log(`# zoom: ${JSON.stringify(report.zoom)}`);
  assert.ok(z.complete, 'every layer shown whole');
  assert.ok(z.I1.ok, `I1: the view is the export (${JSON.stringify(z.I1)})`);
  assert.ok(z.shownVsExport <= 1, `the layer on screen is the export of its region within one level (${z.shownVsExport})`);
  // 4. compare's other side at 100 %: another edit through `render(edit, { region })`, pixels and where they lie
  const side = await page.evaluate(async () => {
    const D = await import('/photos/ui/viewer/deps.js'), S = await import('/photos/app/session.js'), E = await import('/photos/app/session/edit.js'), { c } = /** @type {any} */ (globalThis).zoomCrop;
    const st = S.versions()[0].st, q = D.Z.state().f.fw / S.photo().size(E.edit(), 0)[0];
    const got = await D.altRegion(st, c.x * q, c.y * q, c.w * q, c.h * q);
    const r = await S.photo().render({ edit: E.asEdit(st), region: c, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    return { size: [got?.im?.width, got?.im?.height], same: /** @type {any} */ (globalThis).apart(got?.im, new ImageData(new Uint8ClampedArray(r.words.buffer).slice(), r.rect.w, r.rect.h)), kind: D.drawer().kind };
  });
  report.compare = side; console.log(`# compare: ${JSON.stringify(report.compare)}`);
  assert.equal(side.kind, 'graph'); assert.deepEqual(side.size, [192, 192]); assert.equal(side.same.n, 0, 'the other side is the graph\'s own render of that edit');
  // the same region by the classic pipeline (the escape hatch): within the measured bound (scripts/truth/gate.json). The
  // whole RAF only (TH_FULL): the window's file holds no sensor the classic decoder can read, so its 100 % is not there.
  // On GitHub's runners this call ends with "Execution context was destroyed" though the page never went anywhere (measured
  // 3 Dec 2026: the same `performance.timeOrigin` before and after, no history move, no crash, the editor whole on screen).
  // So: when it does, the page must be the same one, and the zoom is toggled then if the call did not get through.
  const born = await page.evaluate(() => performance.timeOrigin);
  await page.evaluate(async () => (await import('/photos/app/zoom.js')).toggle()).catch(async (e) => {
    if (!/Execution context was destroyed/.test(e.message)) throw e;
    await new Promise((r) => setTimeout(r, 2000));
    const now = await page.evaluate(async () => { const Z = await import('/photos/app/zoom.js'), on = Z.info().on; if (on) Z.toggle(); return { born: performance.timeOrigin, on }; });
    console.log(`# toggle: the call was lost (${e.message.split('\n')[0]}); the page is the same one: ${now.born === born}; still at 100 %: ${now.on}`);
    assert.equal(now.born, born, 'the page was not loaded again');
  });
  if (FULL) {
    await openAs(page, id, 'classic');
    const cl = await page.evaluate(async () => {
      const S = await import('/photos/app/session.js'), { crop, c } = /** @type {any} */ (globalThis).zoomCrop;
      const r = await S.render(null, { region: [c.x, c.y, c.w, c.h] });
      return { at: r && [r.X, r.Y, r.w, r.h], dE: r && r.w === c.w ? /** @type {any} */ (globalThis).dE(r.im, crop) : null };
    });
    report.classic100 = cl; console.log(`# classic100: ${JSON.stringify(report.classic100)}`);
    assert.ok(cl.dE, `the classic region came back as pixels where asked (${JSON.stringify(cl.at)})`);
    assert.ok(cl.dE.mean <= GATE.floor.mean + GATE.flip.mean && cl.dE.most <= GATE.floor.max + GATE.flip.max, `100 % by the graph is the classic pipeline's within the measured bound above the floor (${JSON.stringify(cl.dE)} vs ${JSON.stringify({ floor: GATE.floor, flip: GATE.flip })})`);
  } else console.log('# classic100: not run on the window (TH_FULL=1 runs it)');
  // 5. the safety net: a graph that fails to open → classic, the picture up, the badge's line, the recorder's note
  const fell = [];
  for (const how of ['open', 'stall', 'open']) {
    await page.evaluate(async (how) => { const F = /** @type {any} */ (globalThis).thFlip; F.forget(); if (how === 'open') F.failOpen = 1; else F.stall = true; }, how);
    await page.evaluate(async (id) => {   // asked for the graph; it falls back
      const s = await import('/photos/app/settings.js'); await s.set('render.pipeline', 'graph');
      const S = await import('/photos/app/session.js'); await S.open(id, false, true);
    }, id);
    const f = await until(() => page.evaluate(async (full) => {
      const S = await import('/photos/app/session.js'), s = await import('/photos/app/settings.js');
      if (!(S.current() && S.ready && S.pipeline() === 'classic' && (!full || S.whole()))) return null;
      const note = JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === 'pipeline').at(-1);
      /** @type {any} */ (globalThis).thFlip.stall = false;
      return { note, badge: document.querySelector('.vw-stage-why')?.textContent || '', picture: S.canvas.isConnected && !!S.canvas.closest('.vw') && S.canvas.width > 0 && S.canvas.getBoundingClientRect().width > 0, setting: s.setting('render.pipeline'), session: S.pipelineNote() };
    }, FULL), { timeout: 900_000, message: `fell back (${how})` });
    fell.push(f);
  }
  report.fell = fell; console.log(`# fell: ${JSON.stringify(report.fell)}`);
  assert.deepEqual(fell.map((f) => f.note?.why), ['test', 'stall', 'test'], 'each failure noted, with why');
  assert.ok(fell.every((f) => f.note.from === 'graph' && f.note.to === 'classic' && f.picture), 'from the graph to classic, the picture up');
  assert.match(fell[0].badge, /^Standard pipeline: a test asked for it$/); assert.match(fell[1].badge, /^Standard pipeline: the picture took too long$/);
  // three in a row: the session is on classic (Settings unchanged)
  const after3 = await page.evaluate(async () => { const S = await import('/photos/app/session.js'), s = await import('/photos/app/settings.js'); /** @type {any} */ (globalThis).thFlip.forget(); return { pipeline: S.pipeline(), setting: s.setting('render.pipeline') }; });
  assert.deepEqual(after3, { pipeline: 'classic', setting: 'graph' }, 'three in a row: classic for the session, not saved');
  console.log(`# flip: ${JSON.stringify(report)}`);
  realReport('harness-flip', report);
  assert.deepEqual(errors, []);
  await context.close();
});

/** Where the gaps' screenshots go (GAPS_SHOTS: a folder; none when unset). */
const SHOTS = process.env.GAPS_SHOTS || '';
test('the X-E5 on the graph: the Layers tab\'s red mask is drawn fitted and at 100 % (the viewport\'s aids), and a finger held still settles to Full with it down', opts, async () => {
  const { context, page, errors } = await editor();
  const id = await importRaf(page);
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.starfish', 'off'); });
  await openAs(page, id, 'graph');
  const MASK = String(async (zoom) => {   // a brush layer, the Masks board's slot up (session.js `fill`: data-masks), its mask shown in red
    const S = await import('/photos/app/session.js'), E = await import('/photos/app/session/edit.js'), mk = await import('/photos/app/masks.js'), G = /** @type {any} */ (globalThis);
    const { vp } = await G.view();
    if (!zoom) {
      E.put((e) => ({ ...e, layers: [{ id: 'L1', name: 'Brush', on: true, opacity: 100, mask: { items: [{ id: 'i1', op: 'add', invert: false, amount: 100, kind: 'brush', strokes: [{ id: 1, r: 0.06, feather: 0.5, flow: 1, erase: false, pts: [0.3, 0.3, 0.5, 0.33, 0.7, 0.36] }] }], invert: false, feather: 0, density: 100 }, adjust: {} }] }), 'Brush');
      const win = document.createElement('div'); win.dataset.keep = 'photo'; win.dataset.zoom = 'tool'; win.dataset.masks = ''; win.style.cssText = 'position: fixed; inset: 0';
      document.body.append(win); document.dispatchEvent(new CustomEvent('dc:keep', { detail: win }));
      mk.show(0);
    } else (await import('/photos/app/zoom.js')).toggle();
    const t0 = performance.now();
    for (;;) { const l = vp.layer, st = vp.stage(); if (S.maskShown() === 0 && l && st.shown === 'full' && !st.making && l.edit === E.edit() && (!zoom || l.level === 0)) break; if (performance.now() - t0 > 900_000) throw new Error(`never settled with the mask: ${JSON.stringify(st)}`); await new Promise((r) => setTimeout(r, 100)); }
    const l = vp.layer, on = await vp.readback(), out = { space: 'srgb', depth: 8, dither: true }, ph = S.photo();
    const want = await ph.render({ edit: l.edit, region: l.region, level: l.level, tier: 'full', purpose: 'view', output: out, aids: { mask: { layer: 0 } } });
    const bare = await ph.render({ edit: l.edit, region: l.region, level: l.level, tier: 'full', purpose: 'view', output: out });
    const im = (r) => new ImageData(new Uint8ClampedArray(r.words.buffer).slice(), r.rect.w, r.rect.h), red = (x) => { let s = 0; for (let i = 0; i < x.data.length; i += 4) s += x.data[i] - (x.data[i + 1] + x.data[i + 2]) / 2; return s / (x.data.length / 4); };
    const c = document.createElement('canvas'); c.width = on.width; c.height = on.height; c.getContext('2d').putImageData(on, 0, 0);
    return { level: l.level, size: [on.width, on.height], asAids: G.apart(on, im(want)), redder: +(red(on) - red(im(bare))).toFixed(2), png: c.toDataURL('image/png').split(',')[1] };
  });
  const save = async (name, b64) => { if (!SHOTS) return; const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync(SHOTS, { recursive: true }); writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(b64, 'base64')); };
  const fit = await page.evaluate(`(${MASK})(false)`);
  await save('mask-fitted-layer', fit.png); if (SHOTS) await page.screenshot({ path: `${SHOTS}/mask-fitted-page.png` });
  console.log(`# mask fitted: ${JSON.stringify({ ...fit, png: undefined })}`);
  assert.equal(fit.asAids.n, 0, `the layer on screen is the graph's render with the mask's aids (${JSON.stringify(fit.asAids)})`);
  assert.ok(fit.redder > 0.5, `the mask is laid in red (${fit.redder})`);
  const hundred = await page.evaluate(`(${MASK})(true)`);
  await save('mask-100-layer', hundred.png); if (SHOTS) await page.screenshot({ path: `${SHOTS}/mask-100-page.png` });
  console.log(`# mask 100 %: ${JSON.stringify({ ...hundred, png: undefined })}`);
  assert.equal(hundred.level, 0); assert.equal(hundred.asAids.n, 0, `100 %: the layer is the render with the mask's aids (${JSON.stringify(hundred.asAids)})`);
  // a finger held still on a control (the dial held: `setDraft(true)`): its draft shown, then Full, the finger still down
  const held = await page.evaluate(async () => {
    const S = await import('/photos/app/session.js'), E = await import('/photos/app/session/edit.js'), Z = await import('/photos/app/zoom.js'), mk = await import('/photos/app/masks.js');
    Z.toggle(); mk.show(-1);
    const { vp } = await /** @type {any} */ (globalThis).view(), tiers = [];
    S.setDraft(true); S.setValues({ Exposure: 0.4 }, 'Exposure', 'Exposure', '0.4');
    const e = E.edit(), t0 = performance.now();
    for (;;) { const l = vp.layer, st = vp.stage(); if (l?.edit === e && !tiers.includes(`${l.tier}`)) tiers.push(l.tier); if (l?.edit === e && st.shown === 'full' && !st.making) break; if (!S.drafting()) throw new Error('the finger lifted'); if (performance.now() - t0 > 900_000) throw new Error(`never settled while held: ${JSON.stringify({ st, tiers })}`); await new Promise((r) => setTimeout(r, 50)); }
    const down = S.drafting(), ms = Math.round(performance.now() - t0); S.setDraft(false);
    return { tiers, down, ms };
  });
  console.log(`# held still: ${JSON.stringify(held)}`);
  assert.equal(held.tiers[0], 'draft', `a draft first (${held.tiers})`); assert.ok(held.down, 'Full while the finger is still down');
  assert.deepEqual(errors, []);
  await context.close();
});

test('100 % with a strong straighten and the keystone at its most fits the 4 GB phone\'s budget, scratch included', { ...opts, timeout: 3_000_000 }, async () => {
  const { context, page } = await editor();
  await prepare(page, { file: /** @type {string} */ (raf.file), log: (m) => console.log(`fixture: ${m}`) });   // `__real.decoded`: the window, or the whole file
  const r = await page.evaluate(async () => {
    for (const n of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js');
    const S = await import('/photos/app/doc/schema.js');
    const d = /** @type {any} */ (globalThis).__real.decoded;
    const out = /** @type {any} */ ({});
    for (const [name, geometry] of /** @type {[string, any][]} */ ([['none', null], ['straighten 10°', { ...S.NONE, angle: 10 }], ['keystone max', { ...S.NONE, vertical: 100, horizontal: 100 }]])) {
      const budget = B.createBudget({ limit: 480 << 20 }), device = (await dv.acquire()).device;
      const eng = G.createEngine({ backend: be.gpuBackend(device), budget });
      const photo = await G.openPhoto({ id: `xe5-room-${name}`, kind: 'raf', decoded: { ...d, mosaic: d.mosaic.slice() } }, { engine: eng });
      const edit = { ...S.emptyEdit(), geometry }, [pw, ph] = photo.size(edit);
      const region = { x: Math.round(pw / 2) - 206, y: Math.round(ph / 2) - 380, w: 412, h: 760 };   // the phone's window at 100 % (412 × 760 picture pixels)
      let err = '';
      try { await photo.render({ edit, region, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false }); } catch (e) { err = String(/** @type {any} */ (e)?.message || e); }
      const s = budget.stats;
      out[name] = { err, peakMb: +(s.peak / 1048576).toFixed(1), scratchMb: +((s.peaks.scratch || 0) / 1048576).toFixed(2), scratchCapMb: +(budget.caps.scratch / 1048576).toFixed(2), refused: s.refused, limitMb: budget.limit / 1048576 };
      photo.close(); eng.clear?.(true);
    }
    return out;
  });
  console.log(`# room: ${JSON.stringify(r)}`);
  report('harness-flip-room', { room: r });
  for (const [name, x] of Object.entries(r)) { assert.equal(x.err, '', `${name}: made`); assert.ok(x.peakMb <= x.limitMb, `${name}: inside the budget`); assert.ok(x.scratchMb <= x.scratchCapMb, `${name}: scratch inside its part`); }
  await context.close();
});
