// Noise reduction's coarse colour (frontend/lab/engine/denoise-coarse.js): three à-trous steps of colour at half size after
// the guided fit, in the noise's own scale. On the made-up photo (known.js) with the sensor's noise laid on, demosaiced and
// denoised at the Color noise dial's default (25, which the engine passes as 1) with the Noise dial's start for the ISO. Its
// noise is white, a site at a time, where a real high-ISO RAF's colour noise is blotches, so here the steps are a wash
// (-0.01 to +0.02 dB of colour at ISO 6400 and 12800): held is that they do no harm there, and at base ISO move nothing by
// more than rounding (a mean of a few 65535ths). They are off by default (denoise.js `run`) until a real RAF tunes them.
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

test('coarse colour noise reduction: no harm at high ISO, nothing moved at base ISO', opts, async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { known, score } = await import('/lab/engine/known.js'), { demosaicer } = await import('/lab/engine/demosaic.js'), { denoiser } = await import('/lab/engine/denoise.js'), { noiseAt } = await import('/lab/engine/noise.js'), { engine } = await import('/lab/engine/gpu.js');
    const out = {}, n = 480;
    for (const iso of [160, 6400, 12800]) {
      const k = known(n, iso), eng = await engine(document.createElement('canvas'), k, true), device = eng.gpu.device;
      const tex = device.createTexture({ size: [n, n], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture: tex }, k.mosaic, { bytesPerRow: n * 2 }, [n, n]);
      const dm = await demosaicer(device, tex, { phase: [0, 0], black: k.meta.black, white: k.meta.white, wb: k.meta.wb, chroma: [0, 0, 0] }, n, n), dn = await denoiser(device, dm.out);
      const luma = (2.5 * Math.max(0, Math.min(40, Math.round(20 * Math.log2(iso / 400))))) / 100;   // the Noise dial's start at this ISO, as the engine passes it
      const shot = async (/** @type {boolean} */ coarse) => {
        const enc = device.createCommandEncoder(); dm.run(enc, 0, 0, n, n, null); dn.run(enc, n, n, noiseAt(iso), luma, 1, coarse);   // (coarse: asked for here; off by default)
        const rb = device.createBuffer({ size: n * n * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); enc.copyBufferToBuffer(dm.out, 0, rb, 0, n * n * 8); device.queue.submit([enc.finish()]);
        await rb.mapAsync(GPUMapMode.READ); const u = new Uint16Array(rb.getMappedRange().slice(0)); rb.unmap(); rb.destroy();
        const f = new Float32Array(n * n * 3); for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) f[i * 3 + c] = u[i * 4 + c] / 65535; return f;
      };
      const a = await shot(false), b = await shot(true), sa = score(a, k.truth, n), sb = score(b, k.truth, n);
      let mean = 0; for (let i = 0; i < a.length; i++) mean += Math.abs(a[i] - b[i]) * 65535;
      out[iso] = { guided: [sa.psnr, sa.colour], coarse: [sb.psnr, sb.colour], mean: mean / a.length };
      dm.destroy(); dn.destroy(); tex.destroy(); eng.dispose();
    }
    return out;
  });
  for (const [iso, x] of Object.entries(r)) console.log(`# ISO ${iso}: PSNR / colour ${x.guided.join(' / ')} dB by the guided fit alone, ${x.coarse.join(' / ')} with the coarse steps; moved ${x.mean.toFixed(2)} of 65535 on average`);
  assert.ok(r[160].mean < 4, `at base ISO the picture stays as it was (${r[160].mean.toFixed(2)} of 65535 on average)`);
  for (const iso of [6400, 12800]) {
    assert.ok(r[iso].coarse[1] >= r[iso].guided[1] - 0.03, `ISO ${iso}: colour no worse (${r[iso].guided[1]} -> ${r[iso].coarse[1]} dB)`);
    assert.ok(r[iso].coarse[0] >= r[iso].guided[0] - 0.02, `ISO ${iso}: nor overall (${r[iso].guided[0]} -> ${r[iso].coarse[0]} dB)`);
    assert.ok(r[iso].mean > r[160].mean, `ISO ${iso}: and it does something (${r[iso].mean.toFixed(2)})`);
  }
  assert.deepEqual(errors, []);
  await page.close();
});
