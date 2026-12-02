// The flip (docs/design/EDITOR-ARCHITECTURE.md §9.1): the render graph draws every picture of a RAF by default, the
// classic engine kept one release as the escape hatch and as the automatic fallback (app/session.js, app/session/graph.js,
// ui/viewer/graph-draw.js). On the made-up photo (engine/known.js) the graph's fitted frame is the classic engine's, bit for
// bit, with a camera profile and a .cube on; on the public CC0 X-E5 sample (tests/fixtures/sample-raf.mjs; skipped without
// it), opened in the editor as the Library opens it: the fitted picture equals the classic pipeline's for the same edit
// (a profile and a LUT on), a slider drag draws drafts and settles to what a fresh render makes, 100 % reaches Full with
// complete layers only and equals the export of that region (I1) and the classic pipeline's within the measured bound
// (scripts/truth/gate.json), compare's other side at 100 % comes through `render(edit, { region })`; a graph that fails
// to open falls back to classic with the picture up, the badge's line and the flight recorder's note, three in a row put
// the session on classic, and a viewport that shows nothing in time is a failure (the watchdog).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';
import { until } from './fixtures/waits.mjs';

const raf = sampleRaf();
const local = process.env.SITE_URL ? 'local only (a software GPU)' : false;
const GATE = JSON.parse(readFileSync(new URL('../scripts/truth/gate.json', import.meta.url), 'utf8'));
let server, browser, base;
before(async () => {
  if (local) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

/** A camera profile (a DCP: its own matrix, a HueSatMap, a tone curve) in a stored zip, and a warm .cube, as text in the page. */
const MAKE = String(() => {
  const G = /** @type {any} */ (globalThis);
  G.thFlip = { failOpen: 0, stall: false, watch: 600_000 };   // (the watchdog's own bound, 8 s from a kept copy, is a phone's: a software GPU's first layer takes longer; `stall` tries it)
  G.dcp = () => {
    const tags = /** @type {[number, number, number, Uint8Array][]} */ ([]), le = (n, f) => { const b = new DataView(new ArrayBuffer(n)); f(b); return new Uint8Array(b.buffer); };
    const flt = (a) => [11, a.length, le(a.length * 4, (b) => a.forEach((v, i) => b.setFloat32(i * 4, v, true)))];
    const name = new TextEncoder().encode('Camera Flip Test\0');
    tags.push([50721, 10, 9, le(72, (b) => [0.94, -0.36, -0.05, -0.45, 1.26, 0.2, -0.08, 0.18, 0.6].forEach((v, i) => { b.setInt32(i * 8, Math.round(v * 10000), true); b.setInt32(i * 8 + 4, 10000, true); }))]);
    tags.push([50778, 3, 1, le(4, (b) => b.setUint16(0, 21, true))]);
    tags.push([50936, 2, name.length, name]);
    tags.push([50937, 4, 3, le(12, (b) => [4, 2, 1].forEach((v, i) => b.setUint32(i * 4, v, true)))]);
    const hsm = []; for (let h = 0; h < 4; h++) for (let s = 0; s < 2; s++) hsm.push(6 * Math.sin(h), 1 + 0.08 * s, 1);
    tags.push([50938, ...flt(hsm)]);
    tags.push([50940, ...flt([0, 0, 0.25, 0.2, 0.5, 0.55, 0.75, 0.82, 1, 1])]);
    let at = 8 + 2 + tags.length * 12 + 4; const parts = [];
    const ifd = le(2 + tags.length * 12 + 4, (b) => { b.setUint16(0, tags.length, true); tags.forEach(([tag, type, count, bytes], i) => { const e = 2 + i * 12; b.setUint16(e, tag, true); b.setUint16(e + 2, type, true); b.setUint32(e + 4, count, true); if (bytes.length <= 4) new Uint8Array(b.buffer).set(bytes, e + 8); else { b.setUint32(e + 8, at, true); parts.push(bytes); at += bytes.length + (bytes.length & 1); if (bytes.length & 1) parts.push(new Uint8Array(1)); } }); });
    return new Blob([le(8, (b) => { b.setUint16(0, 0x4949); b.setUint16(2, 42, true); b.setUint32(4, 8, true); }), ifd, ...parts]).arrayBuffer();
  };
  G.zip = async (files) => {   // stored, as engine/profiles.js `unzip` reads one
    const enc = new TextEncoder(), loc = [], cen = []; let off = 0;
    for (const [n, data] of files) {
      const nb = enc.encode(n), d = new Uint8Array(data), h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nb.length, true);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      loc.push(new Uint8Array(h.buffer), nb, d); cen.push(new Uint8Array(c.buffer), nb); off += 30 + nb.length + d.length;
    }
    const size = cen.reduce((s, b) => s + b.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob([...loc, ...cen, new Uint8Array(e.buffer)]).arrayBuffer();
  };
  G.PICKS = (f) => ({ none: null, profile: { profile: f.profile, table: null, cube: null }, cube: { cube: f.cube }, both: f });
  /** The viewer's graph drawer and its viewport (graph-draw.js). */
  G.view = async () => { const D = await import('/lab/editor/ui/viewer/deps.js'); const d = /** @type {any} */ (D.drawer()); return { D, d, vp: d.viewport?.() }; };
  G.CUBE = 'LUT_3D_SIZE 2\n0.02 0 0\n1 0.02 0\n0 0.98 0.02\n1 1 0\n0 0 0.94\n1 0 0.96\n0.03 1 1\n1 0.97 0.9\n';
  /** Differences of two ImageData: bytes that differ, the most, the mean. */
  G.apart = (a, b) => { if (!a || !b || a.width !== b.width || a.height !== b.height) return { size: [a?.width, a?.height, b?.width, b?.height] }; let n = 0, most = 0, sum = 0; for (let i = 0; i < a.data.length; i++) { if (i % 4 === 3) continue; const d = Math.abs(a.data[i] - b.data[i]); if (d) n++; most = Math.max(most, d); sum += d; } return { n, most, mean: sum / (a.data.length * 0.75) }; };
  /** Mean and largest ΔE2000 of two sRGB ImageData (scripts/truth's measure). */
  G.dE = (a, b) => {
    const lab = (r, g, bl) => { const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; const R = f(r), Gg = f(g), B = f(bl); const X = (0.4124 * R + 0.3576 * Gg + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * Gg + 0.0722 * B, Z = (0.0193 * R + 0.1192 * Gg + 0.9505 * B) / 1.08883; const q = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116); return [116 * q(Y) - 16, 500 * (q(X) - q(Y)), 200 * (q(Y) - q(Z))]; };
    const de = (l1, l2) => { const [L1, a1, b1] = l1, [L2, a2, b2] = l2, rad = Math.PI / 180, C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2, G7 = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7))), a1p = a1 * (1 + G7), a2p = a2 * (1 + G7), C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2); let h1 = Math.atan2(b1, a1p) / rad, h2 = Math.atan2(b2, a2p) / rad; if (h1 < 0) h1 += 360; if (h2 < 0) h2 += 360; const dL = L2 - L1, dC = C2p - C1p; let dh = C1p * C2p === 0 ? 0 : h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad), Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2; let hm = h1 + h2; if (C1p * C2p !== 0) { if (Math.abs(h1 - h2) > 180) hm += hm < 360 ? 360 : -360; hm /= 2; } const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad), SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cmp, SH = 1 + 0.015 * Cmp * T, RT = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad); return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH)); };
    let s = 0, most = 0, n = 0; for (let i = 0; i < a.data.length; i += 4) { const d = de(lab(a.data[i], a.data[i + 1], a.data[i + 2]), lab(b.data[i], b.data[i + 1], b.data[i + 2])); s += d; most = Math.max(most, d); n++; } return { mean: s / n, most };
  };
});

/** The editor in its new shell (?readback: the software GPU), with the profile set and the .cube kept on this phone. */
async function editor(o = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: o.dpr || 1, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('page:', m.text().slice(0, 300)); });
  await context.addInitScript(`(${MAKE})(); try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {}`);
  const bytes = readFileSync(raf.file);
  await page.route('**/__flip/photo.raf', (r) => r.fulfill({ status: 200, body: bytes, headers: { 'content-type': 'application/octet-stream' } }));
  await page.goto(`${base}/lab/editor/?readback`, { waitUntil: 'load' });
  await page.evaluate(async () => {   // the profile set (read by the session at its load: kept, then the page loaded again)
    const P = await import('/lab/engine/profiles.js'), G = /** @type {any} */ (globalThis);
    await P.saveSet(await G.zip([['Camera Flip Test.dcp', await G.dcp()]]));
  });
  await page.reload({ waitUntil: 'load' });
  await until(() => page.evaluate(() => document.documentElement.dataset.shell === '2'), { timeout: 60_000, message: 'the new shell' });
  return { context, page, errors };
}
/** Imports the RAF once into the Library, and keeps the decoder's copy as the session keeps one (copy-kept.js; on a phone
 * the better copy: here a software GPU would take many minutes over it). The photo's id. */
const importRaf = (page) => page.evaluate(async () => {
  const store = await import('/lab/editor/app/store.js'), looks = await import('/lab/editor/app/looks.js'), K = await import('/lab/editor/app/copy-kept.js'), D = await import('/lab/editor/app/decoder.js');
  const b = await (await fetch('/__flip/photo.raf')).arrayBuffer();
  await store.add([new File([b], 'DSCF0042.RAF', { lastModified: 1_700_000_000_000 })], () => {});
  await looks.ready; if (!looks.list('cube').length) await looks.addCube(new File([/** @type {any} */ (globalThis).CUBE], 'Warm.cube'));
  const id = store.photos()[0].id, d = await D.frame(b.slice(0)), { copyKept: _k, ...meta } = d.meta;
  await K.saveCopy(id, d.proxy, JSON.stringify({ meta, width: d.width, height: d.height, preview: { dr: d.dr, dr0: d.dr0, settings: d.settings } }));
  return id;
});
/** Opens the photo as the Library does, with the pipeline asked (Settings › Rendering › Advanced), and waits until it is up. */
async function openAs(page, id, pipeline) {
  await page.evaluate(async ([id, pipeline]) => {
    const s = await import('/lab/editor/app/settings.js'); await s.ready; await s.set('render.pipeline', pipeline);
    const S = await import('/lab/editor/app/session.js'), bus = await import('/lab/editor/app/bus.js');
    if (S.current()?.id === id) await S.open(id, false, true); else bus.emit('library:open', { id });
  }, [id, pipeline]);
  await until(() => page.evaluate(async ([id, pipeline]) => { const S = await import('/lab/editor/app/session.js'); return S.current()?.id === id && S.ready && S.pipeline() === pipeline && (pipeline === 'classic' ? !!S.whole() && !S.busy() : !!S.photo()); }, [id, pipeline]), { timeout: 900_000, message: `the photo opens (${pipeline})` });
}

const opts = { skip: local || raf.why || false, timeout: 1_800_000 };

test('on the made-up photo the graph\'s fitted frame is the classic engine\'s, bit for bit, with a camera profile and a .cube on', { skip: local, timeout: 600_000 }, async () => {
  const { context, page } = await editor();
  const r = await page.evaluate(async () => {
    const G = /** @type {any} */ (globalThis);
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { parseDcp } = await import('/lab/engine/dcp.js'), { parseCube } = await import('/lab/engine/cube.js');
    const { frameArgs } = await import('/lab/engine/graph/params.js'), { emptyEdit } = await import('/lab/editor/app/doc/schema.js');
    for (const n of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const g = await import('/lab/engine/graph/index.js'), legacy = await import('/lab/editor/app/doc/legacy.js');
    const k = known(720), full = { profile: parseDcp(await G.dcp()), table: null, cube: parseCube(G.CUBE) }, out = {};
    for (const [label, pick] of /** @type {[string, any][]} */ (Object.entries(G.PICKS ? G.PICKS(full) : { both: full }))) {
    const edit = legacy.fromState({ values: { Exposure: 0.3, Contrast: 20, Shadows: 30, Saturation: 10 }, wb: 'As shot', profile: 'p', geo: null, curve: null, cube: 'c', masks: [], spots: [] }, emptyEdit('raf'));
    const shotEv = 0.25;
    // classic: the editor's engine on the same copy, given the same profile and .cube, drawn as session.js `paint` draws a settled fitted frame
    const eng = await engine(document.createElement('canvas'), { ...k, meta: { ...k.meta } }, true);
    eng.setProfile(pick); eng.setWhite(null);
    const a = frameArgs(edit, { shotEv });
    eng.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop: null, spots: edit.retouch, draft: false });
    const classic = {};
    for (const tier of ['preview', 'full']) { await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true }); classic[tier] = await eng.snapshot(); }
    eng.dispose();
    // the graph: the same copy kept (its `hq`), the same pick and shot
    const src = { id: `known-flip-${label}`, kind: 'raf', decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } }, pick: () => pick, shotEv };
    (await import('/lab/engine/graph/nodes/sensor-photo.js')).remember(src.id, src);   // (as copy-kept.js `graphSource` does: a kept copy's open skips the decode)
    const photo = await g.openPhoto(src);   // (one id a pick: its colour is made once a photo)
    for (const tier of ['preview', 'full']) {   // the table (what the classic fitted canvas shows), and the exact maths (what the graph's fitted view settles on)
      const res = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      out[`${label} ${tier}`] = { apart: G.apart(classic[tier], new ImageData(new Uint8ClampedArray(res.words.buffer).slice(), res.rect.w, res.rect.h)) };
    }
    photo.close();
    }
    // the mask laid over the picture in red (the Layers tab): classic's `showMaskNo` and the graph's aids, a brush layer painted
    const pick = full, edit = { ...legacy.fromState({ values: { Exposure: 0.3 }, wb: 'As shot', profile: 'p', geo: null, curve: null, cube: 'c', masks: [], spots: [] }, emptyEdit('raf')),
      layers: [{ id: 'L1', name: 'Brush', on: true, opacity: 100, mask: { items: [{ id: 'i1', op: 'add', invert: false, amount: 100, kind: 'brush', strokes: [{ id: 1, r: 0.08, feather: 0.5, flow: 1, erase: false, pts: [0.2, 0.2, 0.5, 0.35, 0.8, 0.3] }] }], invert: false, feather: 0, density: 100 }, adjust: { exposure: 0.5 } }] };
    const eng = await engine(document.createElement('canvas'), { ...k, meta: { ...k.meta } }, true), a = frameArgs(edit, { shotEv: 0.25 });
    eng.setProfile(pick); eng.setWhite(null);
    eng.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop: null, spots: edit.retouch, draft: false });
    const src = { id: 'known-flip-mask', kind: 'raf', decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } }, pick: () => pick, shotEv: 0.25 };
    (await import('/lab/engine/graph/nodes/sensor-photo.js')).remember(src.id, src);
    const photo = await g.openPhoto(src);
    for (const tier of ['preview', 'full']) {
      await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true, showMaskNo: 0 }); const c = await eng.snapshot();
      const res = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, aids: { mask: { layer: 0 } } });
      const bare = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      out[`mask shown ${tier}`] = { apart: G.apart(c, new ImageData(new Uint8ClampedArray(res.words.buffer).slice(), res.rect.w, res.rect.h)), shows: G.apart(new ImageData(new Uint8ClampedArray(bare.words.buffer).slice(), bare.rect.w, bare.rect.h), c).n > 0 };
    }
    eng.dispose(); photo.close();
    return out;
  });
  for (const [label, x] of Object.entries(r)) assert.equal(x.apart.n, 0, `bit for bit, ${label} (${JSON.stringify(r)})`);
  for (const t of ['preview', 'full']) assert.ok(r[`mask shown ${t}`].shows, `the red mask changes the picture (${t})`);
  await context.close();
});

test('the X-E5 on the graph: fitted equals the classic pipeline\'s with a profile and a LUT on, drafts settle to a fresh render, 100 % is Full, the export\'s and the classic\'s, compare\'s other side by render(edit, { region }), and every failure falls back to classic', opts, async () => {
  const { context, page, errors } = await editor();
  const id = await importRaf(page);
  const report = /** @type {Record<string, any>} */ ({});
  await page.evaluate(async () => { const s = await import('/lab/editor/app/settings.js'); await s.ready; await s.set('render.starfish', 'off'); });   // (Starfish on a software GPU: many minutes; it is the best tier, not what is tried here)
  // 1. opened on the graph from the kept copy, the profile and the .cube on, the fitted view settles on Full
  await openAs(page, id, 'graph');
  const fit = await page.evaluate(async () => {
    const S = await import('/lab/editor/app/session.js'), looks = await import('/lab/editor/app/looks.js'), G = /** @type {any} */ (globalThis);
    const prof = S.looks().find((l) => /Flip Test/.test(l.label)); S.pickLook(prof.id); S.pickCube(looks.list('cube')[0].id);
    const { vp } = await /** @type {any} */ (globalThis).view();
    const t0 = performance.now(); while (!(vp.stage().shown === 'full' && !vp.stage().making && vp.layer?.edit?.look?.lut)) { if (performance.now() - t0 > 600_000) throw new Error(`fitted never settled: ${JSON.stringify(vp.stage())}`); await new Promise((r) => setTimeout(r, 100)); }
    const ph = S.photo(), E = await import('/lab/editor/app/session/edit.js'), e = E.edit();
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
  await openAs(page, id, 'classic');
  const cmp = await page.evaluate(async () => {
    const S = await import('/lab/editor/app/session.js'), G = /** @type {any} */ (globalThis), c = await S.pixels();
    return { shotEv: S.current().shotEv, preview: G.apart(c, G.graphPreview), full: G.apart(c, G.graphFull), dE: G.dE(c, G.graphFull) };
  });
  report.classicFitted = cmp; console.log(`# classicFitted: ${JSON.stringify(report.classicFitted)}`);
  assert.equal(cmp.shotEv, fit.shotEv, 'the same brightness the shot opens at');
  assert.equal(cmp.preview.n, 0, `the graph's preview is the classic fitted frame, bit for bit (${JSON.stringify(cmp)})`);
  // 2. back on the graph: a slider drag draws drafts, and settles to what a fresh render makes
  await openAs(page, id, 'graph');
  const drag = await page.evaluate(async () => {
    const S = await import('/lab/editor/app/session.js'), A = S, G = /** @type {any} */ (globalThis);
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
    const Z = await import('/lab/editor/app/zoom.js'), S = await import('/lab/editor/app/session.js'), V = await import('/lab/engine/graph/verify.js');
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
    const D = await import('/lab/editor/ui/viewer/deps.js'), S = await import('/lab/editor/app/session.js'), E = await import('/lab/editor/app/session/edit.js'), { c } = /** @type {any} */ (globalThis).zoomCrop;
    const st = S.versions()[0].st, q = D.Z.state().f.fw / S.photo().size(E.edit(), 0)[0];
    const got = await D.altRegion(st, c.x * q, c.y * q, c.w * q, c.h * q);
    const r = await S.photo().render({ edit: E.asEdit(st), region: c, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    return { size: [got?.im?.width, got?.im?.height], same: /** @type {any} */ (globalThis).apart(got?.im, new ImageData(new Uint8ClampedArray(r.words.buffer).slice(), r.rect.w, r.rect.h)), kind: D.drawer().kind };
  });
  report.compare = side; console.log(`# compare: ${JSON.stringify(report.compare)}`);
  assert.equal(side.kind, 'graph'); assert.deepEqual(side.size, [192, 192]); assert.equal(side.same.n, 0, 'the other side is the graph\'s own render of that edit');
  // the same region by the classic pipeline (the escape hatch): within the measured bound (scripts/truth/gate.json)
  await page.evaluate(async () => (await import('/lab/editor/app/zoom.js')).toggle());
  await openAs(page, id, 'classic');
  const cl = await page.evaluate(async () => {
    const S = await import('/lab/editor/app/session.js'), { crop, c } = /** @type {any} */ (globalThis).zoomCrop;
    const r = await S.render(null, { region: [c.x, c.y, c.w, c.h] });
    return { at: r && [r.X, r.Y, r.w, r.h], dE: r && r.w === c.w ? /** @type {any} */ (globalThis).dE(r.im, crop) : null };
  });
  report.classic100 = cl; console.log(`# classic100: ${JSON.stringify(report.classic100)}`);
  assert.ok(cl.dE, `the classic region came back as pixels where asked (${JSON.stringify(cl.at)})`);
  assert.ok(cl.dE.mean <= GATE.floor.mean + GATE.flip.mean && cl.dE.most <= GATE.floor.max + GATE.flip.max, `100 % by the graph is the classic pipeline's within the measured bound above the floor (${JSON.stringify(cl.dE)} vs ${JSON.stringify({ floor: GATE.floor, flip: GATE.flip })})`);
  // 5. the safety net: a graph that fails to open → classic, the picture up, the badge's line, the recorder's note
  const fell = [];
  for (const how of ['open', 'stall', 'open']) {
    await page.evaluate(async (how) => { const F = /** @type {any} */ (globalThis).thFlip; F.forget(); if (how === 'open') F.failOpen = 1; else F.stall = true; }, how);
    await page.evaluate(async (id) => {   // asked for the graph; it falls back
      const s = await import('/lab/editor/app/settings.js'); await s.set('render.pipeline', 'graph');
      const S = await import('/lab/editor/app/session.js'); await S.open(id, false, true);
    }, id);
    const f = await until(() => page.evaluate(async () => {
      const S = await import('/lab/editor/app/session.js'), s = await import('/lab/editor/app/settings.js');
      if (!(S.current() && S.ready && S.pipeline() === 'classic' && S.whole())) return null;
      const note = JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === 'pipeline').at(-1);
      /** @type {any} */ (globalThis).thFlip.stall = false;
      return { note, badge: document.querySelector('.vw-stage-why')?.textContent || '', picture: S.canvas.isConnected && !!S.canvas.closest('.vw') && S.canvas.width > 0 && S.canvas.getBoundingClientRect().width > 0, setting: s.setting('render.pipeline'), session: S.pipelineNote() };
    }), { timeout: 900_000, message: `fell back (${how})` });
    fell.push(f);
  }
  report.fell = fell; console.log(`# fell: ${JSON.stringify(report.fell)}`);
  assert.deepEqual(fell.map((f) => f.note?.why), ['test', 'stall', 'test'], 'each failure noted, with why');
  assert.ok(fell.every((f) => f.note.from === 'graph' && f.note.to === 'classic' && f.picture), 'from the graph to classic, the picture up');
  assert.match(fell[0].badge, /^Standard pipeline: a test asked for it$/); assert.match(fell[1].badge, /^Standard pipeline: the picture took too long$/);
  // three in a row: the session is on classic (Settings unchanged)
  const after3 = await page.evaluate(async () => { const S = await import('/lab/editor/app/session.js'), s = await import('/lab/editor/app/settings.js'); /** @type {any} */ (globalThis).thFlip.forget(); return { pipeline: S.pipeline(), setting: s.setting('render.pipeline') }; });
  assert.deepEqual(after3, { pipeline: 'classic', setting: 'graph' }, 'three in a row: classic for the session, not saved');
  console.log(`# flip: ${JSON.stringify(report)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

/** Where the gaps' screenshots go (GAPS_SHOTS: a folder; none when unset). */
const SHOTS = process.env.GAPS_SHOTS || '';
test('the X-E5 on the graph: the Layers tab\'s red mask is drawn fitted and at 100 % (the viewport\'s aids), and a finger held still settles to Full with it down', opts, async () => {
  const { context, page, errors } = await editor();
  const id = await importRaf(page);
  await page.evaluate(async () => { const s = await import('/lab/editor/app/settings.js'); await s.ready; await s.set('render.starfish', 'off'); });
  await openAs(page, id, 'graph');
  const MASK = String(async (zoom) => {   // a brush layer, the Masks board's slot up (session.js `fill`: data-masks), its mask shown in red
    const S = await import('/lab/editor/app/session.js'), E = await import('/lab/editor/app/session/edit.js'), mk = await import('/lab/editor/app/masks.js'), G = /** @type {any} */ (globalThis);
    const { vp } = await G.view();
    if (!zoom) {
      E.put((e) => ({ ...e, layers: [{ id: 'L1', name: 'Brush', on: true, opacity: 100, mask: { items: [{ id: 'i1', op: 'add', invert: false, amount: 100, kind: 'brush', strokes: [{ id: 1, r: 0.06, feather: 0.5, flow: 1, erase: false, pts: [0.3, 0.3, 0.5, 0.33, 0.7, 0.36] }] }], invert: false, feather: 0, density: 100 }, adjust: {} }] }), 'Brush');
      const win = document.createElement('div'); win.dataset.keep = 'photo'; win.dataset.zoom = 'tool'; win.dataset.masks = ''; win.style.cssText = 'position: fixed; inset: 0';
      document.body.append(win); document.dispatchEvent(new CustomEvent('dc:keep', { detail: win }));
      mk.show(0);
    } else (await import('/lab/editor/app/zoom.js')).toggle();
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
    const S = await import('/lab/editor/app/session.js'), E = await import('/lab/editor/app/session/edit.js'), Z = await import('/lab/editor/app/zoom.js'), mk = await import('/lab/editor/app/masks.js');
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
  const r = await page.evaluate(async () => {
    for (const n of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js');
    const S = await import('/lab/editor/app/doc/schema.js'), { decode } = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const d = await decode({ raw: async () => (await fetch('/__flip/photo.raf')).arrayBuffer() });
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
  for (const [name, x] of Object.entries(r)) { assert.equal(x.err, '', `${name}: made`); assert.ok(x.peakMb <= x.limitMb, `${name}: inside the budget`); assert.ok(x.scratchMb <= x.scratchCapMb, `${name}: scratch inside its part`); }
  await context.close();
});
