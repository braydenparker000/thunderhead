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
/** The viewer's graph drawer and its viewport (graph-draw.js). */
const VIEW = String(async () => { const D = await import('/lab/editor/ui/viewer/deps.js'); const d = /** @type {any} */ (D.drawer()); return { D, d, vp: d.viewport?.() }; });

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
    return out;
  });
  for (const [label, x] of Object.entries(r)) assert.equal(x.apart.n, 0, `bit for bit, ${label} (${JSON.stringify(r)})`);
  await context.close();
});
