// An export's pixels on the GPU (frontend/lab/engine/full.js, a `deep` view): carried in 32-bit floats and read back as
// 16 bits of sRGB, so a 16-bit file holds more than the 1024 levels a half float has between a half and white; and
// made by the exact colour maths (the frame's flag 64), not read between the 65 points a side of the colour table.
// The photo is the made-up one (known.js) on a software GPU; a view for the screen with the same settings made the
// exact way is the reference: the export is that to within the screen's own 8 bits and dither, where the table's
// picture is further off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('an export is 16 bits deep and made by the exact maths: the screen\'s exact picture, not the table\'s', opts, async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const look = { saturation: 0.6, vibrance: 0.3, whites: 0.4, blacks: -0.3, highlights: -0.5, fit: false };
    const big = await full(eng, k, k.mosaic.slice()), X = 120, Y = 120, S = 240;
    const deep = async () => { const v = await big.view(S, S, null, false, true), at = await v.region(X, Y, S, S); const h = await v.halves(); v.dispose(); return { at: [at.cw, at.ch], h }; };
    const screen = async () => { const v = await big.view(S, S, null, true), at = await v.region(X, Y, S, S); const d = (await v.read()).data; v.dispose(); return { at: [at.cw, at.ch], d }; };
    await eng.render(0.4, 1.5, look); const out = await deep(), table = await screen();
    await eng.render(0.4, 1.5, { ...look, exact: true }); const exact = await screen(), out2 = await deep();
    // CIE Lab (D65) of sRGB numbers 0..1
    const lin = (s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4), f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const lab = (r, g, b) => { [r, g, b] = [r, g, b].map(lin); const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
    const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let toExact = 0, toTable = 0, worstExact = 0, worstTable = 0, most8 = 0;
    const n = S * S;
    for (let i = 0; i < n; i++) {
      const o = [0, 1, 2].map((c) => out.h[i * 4 + c] / 65535), e = [0, 1, 2].map((c) => exact.d[i * 4 + c] / 255), t = [0, 1, 2].map((c) => table.d[i * 4 + c] / 255);
      const lo = lab(...o), a = dE(lo, lab(...e)), b = dE(lo, lab(...t));
      toExact += a; toTable += b; worstExact = Math.max(worstExact, a); worstTable = Math.max(worstTable, b);
      for (let c = 0; c < 3; c++) most8 = Math.max(most8, Math.abs(Math.round(o[c] * 255) - exact.d[i * 4 + c]));
    }
    // how fine the export's numbers are: distinct levels of green above a half (a half float has 1025 there), and how many lie off a half float's steps
    const fine = new Set(); let off = 0, above = 0;
    for (let i = 0; i < n; i++) { const g = out.h[i * 4 + 1]; if (g >= 32768 && g < 65535) { fine.add(g); above++; const x = g / 65535, q = 2 ** (Math.floor(Math.log2(x)) - 10); if (Math.abs(Math.round(x / q) * q - x) * 65535 > 0.6) off++; } }
    const same = out.h.every((v, i) => v === out2.h[i]);   // the exact way is the export's whatever the screen was last drawn with
    big.dispose(); eng.dispose();
    return { at: [out.at, table.at, exact.at], toExact: toExact / n, toTable: toTable / n, worstExact, worstTable, most8, levels: fine.size, above, off, same };
  });
  console.log(`# export against the screen's exact picture: mean dE ${r.toExact.toFixed(3)}, at most ${r.worstExact.toFixed(2)} (8-bit levels off at most ${r.most8}); against the table's: mean ${r.toTable.toFixed(3)}, at most ${r.worstTable.toFixed(2)}`);
  console.log(`# green above a half: ${r.levels} distinct levels in ${r.above} pixels, ${r.off} of them off a half float's steps`);
  assert.deepEqual(r.at, [[240, 240], [240, 240], [240, 240]]);
  assert.ok(r.most8 <= 2 && r.toExact < 0.35, `the export is the exact picture to within the screen's 8 bits and dither (${r.toExact.toFixed(3)} dE, ${r.most8} levels)`);
  assert.ok(r.toExact < r.toTable, 'and nearer it than the table\'s picture is');
  assert.ok(r.levels > 1100 && r.off > r.above / 2, `finer than a half float: ${r.levels} levels above a half, ${r.off} of ${r.above} off its steps`);
  assert.equal(r.same, true, 'the same export whether or not the screen was drawn the exact way');
  assert.deepEqual(errors, []);
  await page.close();
});
