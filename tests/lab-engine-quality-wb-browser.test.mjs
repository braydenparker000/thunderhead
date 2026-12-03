// A mask's Temp and Tint act as the photo's own white balance does (frontend/lab/engine/local.js): gains on the camera's
// own channels before its colour matrix, by as much as the photo's Temp and Tint move them (dcp.js `neutralFor`), where
// they were stops on ProPhoto's red and blue. So a mask over the whole frame at full strength with Temp +x is the photo
// with its white moved by x/100 of 64 mired (Tint: of 59), to within a small ΔE. On the real X-E5 sample (the public CC0
// RAF the RAW tests use), its editing copy developed on the software GPU with the camera's own matrix.
// Measured 2026-11-30 (CIE76 ΔE, every 257th pixel): mean 0.17 to 0.97 and 99th percentile 0.95 to 1.75 over Temp ±50,
// ±100 and Tint ±50; the old stops on ProPhoto were 1.9 to 8.2 and 3.1 to 12.8 from the same global change, and a mask
// saved before draws that far from how it drew (mean 3.9 at Temp 50, 7.4 at 100, 2.1 to 2.3 at Tint ±50).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const sample = process.env.SITE_URL ? { why: 'local only (a software GPU)' } : sampleRaf();
const opts = { skip: sample.why || false, timeout: 420_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('a mask over the whole frame with Temp or Tint is the photo with its white moved as much', opts, async () => {
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raf = readFileSync(/** @type {string} */ (sample.file));
  await page.route('**/sample.raf', (r) => r.fulfill({ body: raf, contentType: 'application/octet-stream' }));
  await page.goto(`${base}/lab/engine/NOTICES.txt`, { waitUntil: 'load' });
  const r = await page.evaluate(async () => {
    const buf = await (await fetch('/sample.raf')).arrayBuffer(), w = new Worker('/lab/engine/decode-worker.js', { type: 'module' }), img = /** @type {any} */ ({});
    await new Promise((done, fail) => { w.onerror = (e) => fail(new Error(e.message)); w.onmessage = (e) => { if (e.data.error) fail(new Error(e.data.error)); if (e.data.proxy) { Object.assign(img, { proxy: e.data.proxy, width: e.data.width, height: e.data.height, meta: e.data.meta }); done(); } }; w.postMessage({ buf, full: false, tag: 1 }, [buf]); });
    w.terminate();
    const { engine } = await import('/lab/engine/gpu.js'), { MIRED, TINT } = await import('/lab/engine/local.js'), eng = await engine(document.createElement('canvas'), img, true);
    eng.setProfile(null);
    const white = eng.setWhite(null);
    // the frame as sRGB's Lab, every 257th pixel
    const lab = async (/** @type {any} */ more) => {
      await eng.render(0, 1, more); const d = (await eng.snapshot()).data, out = [];
      const lin = (/** @type {number} */ v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }, f = (/** @type {number} */ t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      for (let i = 0; i < d.length; i += 4 * 257) {
        const R = lin(d[i]), G = lin(d[i + 1]), B = lin(d[i + 2]), X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
        out.push([116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)]);
      }
      return out;
    };
    const apart = (/** @type {number[][]} */ a, /** @type {number[][]} */ b) => { const e = a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1], p[2] - b[i][2])).sort((x, y) => x - y); return { mean: e.reduce((s, x) => s + x, 0) / e.length, p99: e[Math.floor(e.length * 0.99)] }; };
    const plain = await lab({}), out = /** @type {Record<string, any>} */ ({});
    for (const [t, s] of [[50, 0], [100, 0], [-50, 0], [-100, 0], [0, 50], [0, -50]]) {
      // a linear gradient whose two points lie below the picture: every place gets all of it
      const local = await lab({ masks: [{ kind: 'Linear', n: 1, invert: false, a: [0, 5, 0, 6], vals: { Feather: 0, Temp: t, Tint: s } }] });
      eng.setWhite({ kelvin: 1 / (1 / white.kelvin - (t / 100) * MIRED * 1e-6), tint: white.tint + (s / 100) * TINT });
      const global = await lab({}); eng.setWhite(null);
      out[`${t},${s}`] = { same: apart(local, global), moved: apart(local, plain) };
    }
    eng.dispose();
    return out;
  });
  for (const [k, v] of Object.entries(r)) console.log(`# Temp,Tint ${k}: against the photo's own white moved as much ΔE mean ${v.same.mean.toFixed(2)}, 99 % ${v.same.p99.toFixed(2)} (against none ${v.moved.mean.toFixed(2)})`);
  for (const [k, v] of Object.entries(r)) {
    assert.ok(v.moved.mean > 4, `${k}: the mask moves the colours (${v.moved.mean.toFixed(2)})`);
    // (the photo's own profile and white, gpu.js `maskStops`: 0.15 to 0.54 for all but the far cold end, 1.18 there, where the
    // profile's blend of its two matrices moves with the white as no gains can)
    // (2026-12-03: the base look now carries about 15 % more chroma for muted colours, wgsl.js `film`, so the same
    // difference between the two whites reads about that much larger in ΔE: 99 % 2.69 at the far cold end where it was
    // 2.3. The mask's own maths is unchanged; the mean's limit stays, the 99 %'s moves by that factor.)
    // (3 Dec 2026: mean 1.7 and 99 % 3.3, from 1.3 and 2.8. The camera now has two calibrations, and the photo's own Temp moves
    // the colour matrix between them as well as the gains, as a DNG's does; a mask's Temp moves gains only. At Temp -100,
    // the furthest from the shot's white, that is mean 1.54 and 99 % 3.08; the other five are at or under 1.13 and 2.27.)
    assert.ok(v.same.mean < 1.7 && v.same.p99 < 3.3, `${k}: as the photo's own white balance moved as much, within a small ΔE (mean ${v.same.mean.toFixed(2)}, 99 % ${v.same.p99.toFixed(2)})`);
  }
  assert.deepEqual(errors, []);
});
