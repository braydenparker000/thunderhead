// Effects and optics shape controls (WP3, docs/design/EDITOR-ARCHITECTURE.md §2.2 effects/optics, §6): the vignette's
// midpoint, roundness, feather and highlight protection; the grain's roughness; defringe's purple and green amounts and
// hue ranges. Each moves the picture from its start, each at its start leaves it as today's (the at-rest test pins that),
// and grain stays anchored to the picture's own coordinates: two overlapping export bands agree to the bit where they
// overlap (the graph's seam rule), with every effect on (the sensor stages' own rectangle-relative cells, WP2's, aside).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

test('vignette shape, grain roughness and defringe hues move the picture; grain is anchored to the picture', opts, async () => {
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
    const { emptyEdit } = await import('/lab/editor/app/doc/schema.js'), { setAt } = await import('/lab/editor/app/doc/paths.js');
    const k = known(480, 0, true), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const { NONE } = await import('/lab/engine/crop.js');
    eng.setGeometry({ crop: { ...NONE, rect: { x: 0, y: 0.2, w: 1, h: 0.6 } } });   // a picture wider than tall: roundness shows
    const set = (/** @type {any} */ o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), emptyEdit());
    const shot = async (/** @type {any} */ e, more = {}) => { const a = frameArgs(e, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, dither: false, ...more }); return (await eng.snapshot()).data; };
    const diff = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
    const vig = set({ 'effects.vignette.amount': -60 }), v0 = await shot(vig), out = {};
    for (const [p, v] of [['midpoint', 15], ['roundness', 80], ['roundness', -80], ['feather', 5], ['highlights', 100]]) out[`vignette.${p}${v}`] = diff(await shot(set({ 'effects.vignette.amount': -60, [`effects.vignette.${p}`]: v })), v0);
    const gr = { 'effects.grain.amount': 80 }, g0 = await shot(set(gr));
    out.rough = diff(await shot(set({ ...gr, 'effects.grain.roughness': 100 })), g0);
    // export bands: grain, vignette, defringe all on; two overlapping rectangles agree where they overlap
    const big = await full(eng, k, k.mosaic.slice());
    // (the photo's own sharpening and colour noise off: their blocks and cells are still a rectangle's own, WP2's to anchor;
    // the last pass's neighbourhood is clamped at a rectangle's edge, so 3 pixels at each are left out)
    const all = set({ 'detail.sharpen.amount': 0, 'detail.noise.color': 0, 'effects.vignette.amount': -50, 'effects.vignette.roundness': 40, 'effects.grain.amount': 70, 'effects.grain.roughness': 80, 'effects.grain.size': 60, 'optics.defringe.amount': 80, 'optics.defringe.greenAmount': 30, 'optics.defringe.purpleHue': [20, 80] });
    const band = async (/** @type {any} */ e, /** @type {number} */ X, /** @type {number} */ Y) => { const a = frameArgs(e, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, fit: false }); const v = await big.view(96, 96, null, true, true), at = await v.region(X, Y, 96, 96), px = await v.halves(); v.dispose(); return { at, px }; };
    const A = await band(all, 150, 150), B = await band(all, 170, 160);
    let seam = 0, n = 0;
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const X = A.at.X + x, Y = A.at.Y + y, bx = X - B.at.X, by = Y - B.at.Y;
      if (bx < 3 || by < 3 || bx >= B.at.cw - 3 || by >= B.at.ch - 3 || x < 3 || y < 3 || x >= A.at.cw - 3 || y >= A.at.ch - 3) continue;
      for (let c = 0; c < 3; c++) seam = Math.max(seam, Math.abs(A.px[(y * A.at.cw + x) * 4 + c] - B.px[(by * B.at.cw + bx) * 4 + c])); n++;
    }
    out.seam = seam; out.overlap = n;
    const legacy = await band(set({ 'optics.defringe.amount': 80, 'optics.defringe.greenAmount': 80 }), 150, 150), hued = await band(set({ 'optics.defringe.amount': 80, 'optics.defringe.greenAmount': 0 }), 150, 150);
    out.defringeGreen = diff(legacy.px, hued.px);
    big.dispose(); eng.dispose();
    return out;
  });
  console.log(JSON.stringify(r));
  for (const [k, v] of Object.entries(r)) if (k.startsWith('vignette')) assert.ok(v > 2, `${k} moves the vignette: ${v}`);
  assert.ok(r.rough > 2, `roughness changes the grain: ${r.rough}`);
  // within one 16-bit code: the classic view finds a pixel's place as (x + 0.5) / 3 + X / 3 (full.js f[51], f[74]), whose last
  // float bit depends on the rectangle's X; the graph's develop node reads its place as whole global pixels and is exact
  assert.ok(r.overlap > 1000 && r.seam <= 1, `overlapping bands agree (grain on global coordinates): ${r.seam} over ${r.overlap}`);
  assert.ok(r.defringeGreen > 0, `green's own amount (0 here) changes a fringed edge: ${r.defringeGreen}`);
});
