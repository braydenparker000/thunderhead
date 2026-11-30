// The engine's small frames and what reads its frames (frontend/lab/engine/gpu.js, gpu-aux.js, fit-sharp.js, mask.js),
// on a software GPU: a thumbnail (the editor's Profile and Look tiles, its zoom map) is the photo made small, not
// black, with the tone tools on; a thumbnail drawn first leaves the next full frame as it would have been; the scope's
// histogram reads the sharpened frame the editor shows; an off-screen frame says it is sRGB on a P3 screen; and two
// photos open at once each keep their own colour table. None of it may raise a WebGPU validation error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 240_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('thumbnails, the histogram and off-screen frames come out of the engine right', opts, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/gpu.js`, { waitUntil: 'load' });   // any page of the site: the modules are imported below
  const r = await page.evaluate(async () => {
    const { engine } = await import('/lab/engine/gpu.js'), { still } = await import('/lab/engine/picture.js');
    // a made-up picture with dark and bright areas, edges and fine lines, so the tone, fine and haze masks all have work
    const W = 960, H = 720, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, W, H); sky.addColorStop(0, '#081020'); sky.addColorStop(0.5, '#a07050'); sky.addColorStop(1, '#f0f0e0');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    ['#d02020', '#20a040', '#2040d0', '#e0d020', '#202020', '#f8f8f8'].forEach((col, i) => { g.fillStyle = col; g.fillRect(40 + i * 150, 80 + (i % 2) * 300, 120, 160); });
    g.strokeStyle = '#fff'; g.lineWidth = 2; for (let i = 0; i < 30; i++) { g.beginPath(); g.moveTo(60 + i * 12, 420); g.lineTo(160 + i * 12, 700); g.stroke(); }
    const photo = async () => still(await c.convertToBlob({ type: 'image/png' }));
    const img = await photo(), eng = await engine(document.createElement('canvas'), img, true, true);   // a P3 screen
    const device = eng.keep[1], gpuErrors = [];
    device.addEventListener('uncapturederror', (e) => gpuErrors.push(e.error.message));
    const tone = { highlights: -0.7, shadows: 0.7, clarity: 0.5, texture: 0.4, dehaze: 0.4 };
    const pixels = (/** @type {ImageData} */ im) => im.data;
    const mean = (/** @type {Uint8ClampedArray} */ d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length * 0.75); };
    const gap = (/** @type {Uint8ClampedArray} */ a, /** @type {Uint8ClampedArray} */ b) => { let s = 0, m = 0; for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; const d = Math.abs(a[i] - b[i]); s += d; m = Math.max(m, d); } return { mean: s / (a.length * 0.75), most: m }; };
    // the full frame box-averaged to the thumbnail's size
    const shrink = (/** @type {ImageData} */ im, /** @type {number} */ tw, /** @type {number} */ th) => {
      const o = new Float64Array(tw * th * 4), n = new Float64Array(tw * th);
      for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
        const k = Math.min(th - 1, Math.floor((y * th) / im.height)) * tw + Math.min(tw - 1, Math.floor((x * tw) / im.width)), i = (y * im.width + x) * 4;
        for (let ch = 0; ch < 4; ch++) o[k * 4 + ch] += im.data[i + ch]; n[k]++;
      }
      return Uint8ClampedArray.from(o, (v, i) => v / n[i >> 2]);
    };
    // 1. a thumbnail first, with every tool that reads a mask on (its masks are made then), then the full frame after it
    await eng.render(0, 1, { ...tone, screen: false, thumbW: 160, draft: true });
    const thumb = await eng.readThumb();
    await eng.render(0, 1, { ...tone, screen: false });
    const after = await eng.snapshot();
    // the same full frame with everything made afresh (a profile set again clears the masks and the table)
    eng.setProfile(null);
    await eng.render(0, 1, { ...tone, screen: false });
    const fresh = await eng.snapshot();
    const small = shrink(fresh, thumb.width, thumb.height);
    // 2. the scope's histogram of the frame the editor shows: sharpened at its own size
    await eng.render(0, 1, { ...tone, sharpen: 1, detail: 0.25, fitSharpen: true });
    const h = await eng.histogram(), counted = h.r.reduce((s, v) => s + v, 0);
    // 3. two photos at once: the second's frame, with another contrast, must not change the first's
    await eng.render(0, 1, { screen: false }); const one = await eng.snapshot();
    const other = await engine(document.createElement('canvas'), await photo(), true);
    await other.render(1, 1.6, { saturation: 0.5, screen: false });
    await eng.render(0, 1, { screen: false }); const again = await eng.snapshot();
    other.dispose();
    await device.queue.onSubmittedWorkDone();
    const res = { size: [thumb.width, thumb.height], full: eng.size(), thumbMean: mean(pixels(thumb)), fullMean: mean(pixels(fresh)), vsFull: gap(pixels(thumb), small),
      poisoned: gap(pixels(after), pixels(fresh)), spaces: [thumb.colorSpace, fresh.colorSpace, eng.space.colorSpace], hist: { counted, all: h.all, lit: h.r.slice(64).reduce((s, v) => s + v, 0) },
      shared: gap(pixels(one), pixels(again)), gpuErrors };
    eng.dispose();
    return res;
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(r.gpuErrors, [], 'no WebGPU validation errors');
  assert.deepEqual(r.size, [160, 120], `the thumbnail's size (the full frame is ${r.full})`);
  assert.ok(r.thumbMean > 30, `the thumbnail is not black (mean ${r.thumbMean})`);
  assert.ok(r.vsFull.mean < 6, `the thumbnail is the full frame made small (off by ${r.vsFull.mean} levels on average, ${r.vsFull.most} at most; the full frame's mean is ${r.fullMean})`);
  assert.ok(r.poisoned.mean < 0.05 && r.poisoned.most <= 1, `a thumbnail drawn first leaves the next full frame as it would be (off by ${r.poisoned.mean} on average, ${r.poisoned.most} at most)`);
  assert.deepEqual(r.spaces, ['srgb', 'srgb', 'display-p3'], 'off-screen frames are sRGB even on a P3 screen, and say so');
  assert.ok(r.hist.counted > 1000 && r.hist.counted === r.hist.all && r.hist.lit > 0, `the histogram counts the sharpened frame (${JSON.stringify(r.hist)})`);
  assert.ok(r.shared.mean === 0 && r.shared.most === 0, `another photo's frame leaves this one's colours alone (off by ${r.shared.mean}, ${r.shared.most} at most)`);
});
