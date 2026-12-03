// The demosaic's memory (frontend/lab/engine/demosaic.js): green now lies in the buffer of the first look's bends (each is
// unused while the other is wanted) and the blown highlights rebuilt on the sites (oppose.js) in the result's buffer
// (unused until the last pass writes it), so a view holds 44 bytes a pixel where it held 48 and the new pass costs none.
// What it makes is the same to the last bit: with the rebuild off, its result for the made-up photo (known.js) at base ISO
// and at ISO 3200 hashes to what the demosaic made before these changes (2026-11-30, on this software GPU). Its first
// look's estimate now keeps 20 bits a colour (in the result's own steps, up to 16 times white, for what the rebuild puts
// over it); half-float bends were tried for a further 8 bytes a pixel and turned some of the second look's choices (0.02 to
// 0.07 % of values, by up to 2 %), so they were not kept.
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

// FNV-1a over the result's 16-bit values (a 400 x 400 rectangle at 40, 40), as the demosaic made it before. Made again
// on 2026-11-30 for one change meant to change it: red and blue (`fix`) read the direction of the block that holds each
// pixel, (q + phase) / 3, where they read the next one along for a third of the pixels (q + phase + 1). On the known photo
// 27 of 691 200 values moved at base ISO (by 4/65535 at most) and 61 at ISO 3200 (by 94 at most); its truth to the scene
// is the same to 0.001 dB (48.844 and 47.300), and the test bench's pictures are their reference's to every digit kept.
// Made again on 2026-12-02 for the ratio floor (docs/design/EDITOR-ARCHITECTURE.md §9.2: red and blue follow green with a
// floor at the sensor's noise, not a tiny constant): on the known photo 67 values at base ISO and 103 at ISO 3200 of
// 160 000 pixels moved by more than 1 % (isolated pixels at patch edges), the old and new results looked at side by side
// and the same to the eye. Made again on 2026-12-03 for the change that replaced that floor: red and blue follow green by
// the ratio of weighted means (a site whose green is nearly all noise barely counts), which is truer to the known photo at
// every ISO (PSNR 35.42 → 37.12 dB at base, 34.71 → 36.09 at 1600, 33.00 → 33.88 at 6400, 31.87 → 32.48 at 12800) and
// leaves no strong colour dots on three real high-ISO files (7 / 256 / 8 before, 0 / 0 / 0 after). The memory claim below
// is untouched.
const BEFORE = { 0: 3532036329, 3200: 1741861343 };

test('the demosaic holds less and makes the same picture', opts, async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { demosaicer } = await import('/lab/engine/demosaic.js'), { engine } = await import('/lab/engine/gpu.js');
    const out = { hash: {}, bytes: 0, was: 0 };
    for (const iso of [0, 3200]) {
      const k = known(480, iso), eng = await engine(document.createElement('canvas'), k, true), device = eng.gpu.device, n = 480;
      const tex = device.createTexture({ size: [n, n], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture: tex }, k.mosaic, { bytesPerRow: n * 2 }, [n, n]);
      const dm = await demosaicer(device, tex, { phase: [0, 0], black: k.meta.black, white: k.meta.white, wb: k.meta.wb, chroma: [0, 0, 0], opposed: false }, 400, 400);
      const enc = device.createCommandEncoder(); dm.run(enc, 40, 40, 400, 400, null);
      const rb = device.createBuffer({ size: 400 * 400 * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); enc.copyBufferToBuffer(dm.out, 0, rb, 0, 400 * 400 * 8); device.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ); const u = new Uint16Array(rb.getMappedRange().slice(0)); rb.unmap();
      let h = 2166136261; for (const v of u) { h ^= v; h = Math.imul(h, 16777619) >>> 0; }
      out.hash[iso] = h;
      if (!iso) {
        // a screenful's buffers (1000 x 1000), against what the same buffers took before: each of its own, bends as four floats
        const big = await demosaicer(device, tex, { phase: [0, 0], black: k.meta.black, white: k.meta.white, wb: k.meta.wb }, 1000, 1000), W = 1000;
        out.bytes = big.bytes; big.destroy();
        out.was = 368 + 1600 + (Math.ceil(W / 3) + 8) ** 2 * 16 + (W + 16) ** 2 * 4 + W * W * 8 + (W + 24) ** 2 * 8 + (W + 20) ** 2 * 4 + (W + 12) ** 2 * 8 + (W + 22) ** 2 * 16;
      }
      dm.destroy(); tex.destroy(); eng.dispose();
    }
    return out;
  });
  console.log(`# a 1000 x 1000 rectangle's demosaic: ${(r.bytes / 1e6).toFixed(1)} MB, ${(r.bytes / 1e6).toFixed(1)} bytes a pixel (before: ${(r.was / 1e6).toFixed(1)}); hashes ${JSON.stringify(r.hash)}`);
  assert.deepEqual(r.hash, BEFORE, 'the same result to the bit, at base ISO and at 3200');
  assert.ok(r.bytes < r.was * 0.93, `less held: ${r.bytes} bytes against ${r.was}`);
  assert.deepEqual(errors, []);
  await page.close();
});
