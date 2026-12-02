// The render graph made complete enough to draw by default (docs/design/EDITOR-ARCHITECTURE.md §1.3–§1.5, §1.10, §1.11,
// §9.1). On the known photo (engine/known.js): graph/colour.js's colour state equals the classic engine's own `colour()`
// (profile, white, tables, haze, a mask's white), so a photo needs no classic engine; the graph's fitted settled frame
// (fit-sharp.js at k ≥ 1, in the output node on the encoded words as gpu.js does it) equals the classic settled frame with
// Sharpening at its default and at its most; an export through the graph (graph/export.js, the same writers) gives the
// classic export's pixels away from the frame's edge band (mirror against clamp), keeping 16 bits. On the public X-E5 RAF through the real sensor nodes, with the 4 GB phone's budget
// (budget.js TABLE.small, 480 MB): a 100 % region at L0 made preview → full without the whole detail layer, never above
// the budget, and the 100 % view equals the export of that region (I1). Small regions: the software GPU is slow.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 1_800_000 };
let server, browser;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });
const pageOn = async (path) => {
  const p = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  p.on('pageerror', (e) => console.log('page error:', e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await p.goto(`http://127.0.0.1:${server.address().port}${path}`, { waitUntil: 'load' });
  return p;
};
const NODES = ['warp', 'analysis', 'masks', 'develop', 'finish', 'output'];

test('known photo: colour without an engine, the fitted settled frame with its sharpening, export through the graph', opts, async () => {
  const page = await pageOn('/lab/engine/graph/keys.js?readback');
  const r = await page.evaluate(async (NODES) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), G = await import('/lab/engine/graph/index.js');
    const { colourFor } = await import('/lab/engine/graph/colour.js'), { frameArgs } = await import('/lab/engine/graph/params.js'), S = await import('/lab/editor/app/doc/schema.js');
    const { develop } = await import('/lab/engine/export.js'), { exportPhoto } = await import('/lab/engine/graph/export.js'), files = await import('/lab/engine/files.js');
    await import('/lab/engine/graph/nodes/sensor-all.js'); for (const n of NODES) await import(`/lab/engine/graph/nodes/${n}.js`);
    const k = known(480), meta0 = { ...k.meta }, eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const out = /** @type {any} */ ({});
    // 1. colour: the classic engine's against graph/colour.js's, as shot and at a white set by hand
    const mine = colourFor({ proxy: k.proxy, width: 160, height: 160, meta: k.meta });
    const same = (a, b) => JSON.stringify([a.state, Array.from(a.tables), a.air, a.picture]) === JSON.stringify([b.state, Array.from(b.tables), b.air, b.picture]);
    out.colourShot = same(eng.colour(), mine(S.emptyEdit()));
    eng.setWhite({ kelvin: 4100, tint: 12 });
    const e2 = structuredClone(S.emptyEdit()); e2.wb = { ...e2.wb, mode: 'custom', temp: 4100, tint: 12 };
    out.colourWhite = same(eng.colour(), mine(e2));
    const st = eng.colour().stops, st2 = mine(e2).stops; out.stops = JSON.stringify(st?.(0.3, -0.2)) === JSON.stringify(st2?.(0.3, -0.2));
    eng.setWhite(null);
    // 2. the fitted settled frame (fitSharpen, as session.js asks when no finger is down) against the graph's, no engine colour
    const up = new Uint16Array(480 * 480 * 4);
    for (let y = 0; y < 480; y++) for (let x = 0; x < 480; x++) up.set(k.proxy.subarray(((Math.floor(y / 3) * 160) + Math.floor(x / 3)) * 4, ((Math.floor(y / 3) * 160) + Math.floor(x / 3)) * 4 + 4), (y * 480 + x) * 4);
    G.registerNode({ id: 'full.scene', domain: 'sensor', cache: 'resident', cost: 'A', words: 2, precision: 'packed', extent: (ctx) => (ctx.level === 0 ? [480, 480] : [160, 160]), keyFields: () => ({ known: 480 }),
      run: async (job) => { const d = job.level === 0 ? up : k.proxy; job.device.queue.writeBuffer(job.out.store.buffer, job.out.offset, d.buffer, d.byteOffset, d.byteLength); await job.submit(() => {}); } });
    const fitted = await G.openPhoto({ id: 'known-fit', kind: 'raf', kept: { meta: { width: 480, height: 480, fullWidth: 480, fullHeight: 480, orientation: 'Horizontal', lens: null, wb: k.meta.wb, xyzToCamD65: k.meta.xyzToCamD65, chroma: k.meta.chroma, copy: { proxy: k.proxy, width: 160, height: 160 }, shotEv: 0, scene: (level) => ({ id: 'full.scene', level }) } } });
    for (const amount of [40, 150]) for (const tier of ['preview', 'full']) {
      const edit = structuredClone(S.emptyEdit()); edit.detail.sharpen = { ...edit.detail.sharpen, amount }; edit.light.exposure = 0.3; edit.presence.clarity = 20;
      const a = frameArgs(edit, { shotEv: 0 });
      eng.setGeometry(a.geometry); await eng.render(a.ev, a.contrast, { ...a.more, fitSharpen: true, exact: tier === 'full' });
      const classic = (await eng.snapshot()).data;
      await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full' });
      const soft = (await eng.snapshot()).data;
      const g = await fitted.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      const b = new Uint8Array(g.words.buffer, g.words.byteOffset, g.words.byteLength);
      let most = 0, diff = 0, sharpened = 0;
      for (let i = 0; i < classic.length; i++) { const d = Math.abs(classic[i] - b[i]); if (d) diff++; most = Math.max(most, d); if (classic[i] !== soft[i]) sharpened++; }
      out[`fit${amount}/${tier}`] = { size: b.length === classic.length, most, diff, sharpened };
    }
    // 3. export: classic (full.js view, export.js develop) against the graph's (graph/export.js), same writer, 16 bits
    const edit = structuredClone(S.emptyEdit()); edit.light.exposure = 0.3; edit.light.contrast = 20; edit.presence.saturation = 30;
    const a = frameArgs(edit, { shotEv: 0 });
    eng.setGeometry(a.geometry); await eng.render(a.ev, a.contrast, a.more);
    const grab = () => { const rows = []; let W = 0; return { rows, job: { long: 480, open: (w, h) => { W = w; return { rows: async (px, n) => { rows.push(px.slice(0, n * w * 3)); }, done: async () => new Blob([]) }; } }, w: () => W }; };
    const pngJob = { long: 480, open: (w, h) => files.png(w, h, null) };
    const big = await full(eng, k, k.mosaic.slice()), c = grab();
    const [cPng] = await develop(big, [c.job, pngJob], undefined, null, false, { worker: false });
    big.dispose();
    const photo = await G.openPhoto({ id: 'known-x', kind: 'raf', decoded: { meta: { ...meta0 }, width: 160, height: 160, proxy: k.proxy, mosaic: k.mosaic.slice() } });
    const gr = grab(), seen = [];
    const [, gPng] = await exportPhoto(photo, edit, [gr.job, pngJob], { tier: 'full', worker: false, progress: (f) => seen.push(f), clock: {} });
    const flat = (rows) => { const n = rows.reduce((s, x) => s + x.length, 0), o = new Uint16Array(n); let at = 0; for (const x of rows) { o.set(x, at); at += x.length; } return o; };
    const A = flat(c.rows), B = flat(gr.rows);
    let most = 0, diff = 0, edge = 0; const W = c.w();
    for (let i = 0; i < Math.min(A.length, B.length); i++) { const d = Math.abs(A[i] - B[i]); if (d) { diff++; const p = Math.floor(i / 3), x = p % W, y = Math.floor(p / W); if (x < 50 || y < 50 || x >= W - 50 || y >= W - 50) edge++; } most = Math.max(most, d); }
    let inner = 0, innerMost = 0;
    for (let y = 50; y < W - 50; y++) for (let x = 50; x < W - 50; x++) for (let ch = 0; ch < 3; ch++) { const i = (y * W + x) * 3 + ch, d = Math.abs(A[i] - B[i]); inner += d; innerMost = Math.max(innerMost, d); }
    const levels = new Set(); for (let i = 1; i < B.length; i += 3) levels.add(B[i]);
    const [pa, pb] = [new Uint8Array(await cPng.blob.arrayBuffer()), new Uint8Array(await gPng.blob.arrayBuffer())];
    out.export = { size: [A.length, B.length], most, diff, edge, innerMost, innerMean: inner / ((W - 100) ** 2 * 3), greens: levels.size, odd: [...levels].filter((v) => v % 257).length,
      pngSame: pa.length === pb.length && pa.every((v, i) => v === pb[i]), progress: [seen.length, seen.at(-1)] };
    eng.dispose();
    return out;
  }, NODES);
  console.log(JSON.stringify(r));
  assert.ok(r.colourShot && r.colourWhite && r.stops, 'graph/colour.js gives the classic colour state');
  for (const k of Object.keys(r).filter((x) => x.startsWith('fit'))) { assert.ok(r[k].size, k); assert.ok(r[k].sharpened > 0, `${k}: the classic frame is sharpened`); assert.equal(r[k].most, 0, `${k}: ${JSON.stringify(r[k])}`); }
  assert.ok(r.export.greens > 1100 && r.export.odd > 0, '16-bit codes, not 8 bits widened');
  // the classic export clamps at the sensor's edge where the graph mirrors on the pattern (§1.5 rule 4): the band within
  // 50 pixels of the frame differs; inside it the two exports agree to a 16-bit code (rounding: WGSL's round to even, JS's up)
  assert.ok(r.export.innerMost <= 1 && r.export.diff - r.export.edge < r.export.size[0] / 1000, JSON.stringify(r.export));
  assert.equal(r.export.progress[1], 1, 'progress reaches the end');
  await page.close();
});

test('X-E5: a 100 % region at L0, preview → full, inside the 4 GB phone\'s budget; the view equals the export (I1)', { ...opts, skip: opts.skip || sampleRaf().why || false }, async () => {
  const page = await pageOn('/lab/engine/graph/keys.js?readback');
  const bytes = readFileSync(/** @type {string} */ (sampleRaf().file));
  await page.route('**/sample.raf', (q) => q.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  const r = await page.evaluate(async (NODES) => {
    await import('/lab/engine/graph/nodes/sensor-all.js'); for (const n of NODES) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js'), V = await import('/lab/engine/graph/verify.js');
    const S = await import('/lab/editor/app/doc/schema.js'), { decode } = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const d = await decode({ raw: async () => (await fetch('/sample.raf')).arrayBuffer() });
    const budget = B.createBudget({ limit: 480 << 20 }), device = (await dv.acquire()).device;
    const eng = G.createEngine({ backend: be.gpuBackend(device), budget });
    const photo = await G.openPhoto({ id: 'xe5-full', kind: 'raf', decoded: d }, { engine: eng });
    const edit = S.emptyEdit(), [pw, ph] = photo.size(edit), out = /** @type {any} */ ({ picture: [pw, ph], caps: budget.caps });
    const region = { x: Math.round(pw / 2) - 192, y: Math.round(ph / 2) - 256, w: 384, h: 512 };
    for (const tier of ['preview', 'full']) {
      const t0 = performance.now(), g = await photo.render({ edit, region, level: 0, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false });
      out[tier] = { rect: g.rect, tier: g.tier, ms: Math.round(performance.now() - t0), peak: budget.stats.peak, refused: budget.stats.refused, used: budget.stats.used };
    }
    const edge = { x: 0, y: Math.round(ph / 2), w: 128, h: 128 }, ge = await photo.render({ edit, region: edge, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false });
    out.edge = { rect: ge.rect, peak: budget.stats.peak };
    const i1 = await V.viewEqualsExport(photo, edit, { x: region.x + 64, y: region.y + 64, w: 192, h: 160 }, 'full');
    out.I1 = { ok: i1.ok, develop: i1.develop.same, encoded: i1.encoded.max };
    out.peak = budget.stats.peak; out.limit = budget.limit;
    return out;
  }, NODES);
  console.log('X-E5', JSON.stringify(r));
  assert.ok(r.peak <= r.limit, `the budget was never passed: ${r.peak} of ${r.limit}`);
  assert.equal(r.full.tier, 'full');
  assert.ok(r.I1.ok, JSON.stringify(r.I1));
  await page.close();
});
