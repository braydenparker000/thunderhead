// A full-size view's area brightness (frontend/lab/engine/light-plane.js): each pixel's camera-matrix red and green made once
// a frame, and the frame pass's 3 x 3 sum read from them, where it made all nine from the stored values each time. The made-up
// photo (known.js) at 100 % with Highlights, Shadows, Clarity and Texture on, and a mask whose white balance scales each colour:
// the same picture as the old way (`meta.plane: false`) to within a level of 255.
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

test('the area brightness from a plane made once a frame is the nine-pixel sum it was', opts, async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const shot = async (/** @type {boolean} */ plane, /** @type {any} */ more) => {
      await eng.render(0.3, 1.2, { highlights: -0.6, shadows: 0.5, clarity: 0.4, texture: 0.3, fit: false, ...more });
      const big = await full(eng, { ...k, meta: { ...k.meta, plane } }, k.mosaic.slice()), v = await big.view(240, 240, null, true), at = await v.region(100, 100, 200, 200), d = (await v.read()).data; v.dispose(); big.dispose(); return { at: [at.cw, at.ch], d };
    };
    const out = {};
    const mask = { kind: 'Linear', n: 1, invert: false, a: [0, 0, 1, 1], vals: { Temp: 40, Tint: -20, Exposure: 0.3, Highlights: -30 } };
    for (const [name, more] of [['tools', {}], ['mask', { masks: [mask] }]]) {
      const a = await shot(false, more), b = await shot(true, more);
      let most = 0, diff = 0; for (let i = 0; i < a.d.length; i++) { if (i % 4 === 3) continue; const x = Math.abs(a.d[i] - b.d[i]); most = Math.max(most, x); if (x) diff++; }
      out[name] = { at: [a.at, b.at], most, diff, px: a.d.length * 0.75 };
    }
    eng.dispose();
    return out;
  });
  for (const [k, x] of Object.entries(r)) console.log(`# ${k}: ${x.diff} of ${x.px} values differ, by ${x.most} at most`);
  for (const x of Object.values(r)) { assert.deepEqual(x.at[0], x.at[1]); assert.ok(x.most <= 1, `within a level (${x.most})`); }
  assert.deepEqual(errors, []);
  await page.close();
});
