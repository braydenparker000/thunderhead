// The L1 copy made by the network (graph/nodes/proxy.js `starfishMaker`, Settings › Rendering "Starfish at: Always";
// docs/design/EDITOR-ARCHITECTURE.md §9.2) on the public X-E5 sample, on a software GPU: proxy-hq.js `remake` with the
// network as its maker makes the same picture as with the classic demosaic (the same light and colour, closely
// correlated), and not the same pixels (the network did run). A corner of the sensor only: SwiftShader is slow.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const raf = sampleRaf();
const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || raf.why || false, timeout: 900_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage();
  const bytes = readFileSync(/** @type {string} */ (raf.file));
  await page.route('**/sample.raf', (r) => r.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`);
});
after(async () => { await browser?.close(); server?.close(); });

test('the network as the copy\'s maker: the classic copy\'s picture, its own pixels', opts, async () => {
  const r = await page.evaluate(async () => {
    const sp = await import('/lab/engine/graph/nodes/sensor-photo.js'), px = await import('/lab/engine/graph/nodes/proxy.js');
    const hq = await import('/lab/engine/proxy-hq.js'), dem = await import('/lab/engine/demosaic.js'), dv = await import('/lab/engine/graph/device.js');
    const d = await sp.decode({ raw: async () => (await fetch('/sample.raf')).arrayBuffer() }), meta = sp.metaOf(d), device = (await dv.acquire()).device;
    const tex = device.createTexture({ size: [meta.width, meta.height], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, d.mosaic, { bytesPerRow: meta.width * 2 }, [meta.width, meta.height]);
    const W = 576, H = 576, w = W / 3, h = H / 3, sensor = { mos: tex, phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb };
    const make = async (/** @type {any} */ maker) => {
      const dst = device.createBuffer({ size: w * h * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      const copy = await hq.remake(device, dst, w, h, maker, W, H, () => true, sensor, 96, { budget: Infinity, read: true });
      maker.destroy(); dst.destroy(); return copy;
    };
    const classic = await make(await dem.demosaicer(device, tex, { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma, fringe: null }, hq.SIDE, hq.SIDE));
    const net = await make(await px.starfishMaker(device, tex, meta, 40, sp.toldOf(meta, d.mosaic)));
    if (!classic || !net) return null;
    const mean = [0, 0, 0], meanN = [0, 0, 0]; let differ = 0, sxy = 0, sxx = 0, syy = 0;
    const n = w * h, lum = (/** @type {Uint16Array} */ c, /** @type {number} */ i) => c[i * 4] + c[i * 4 + 1] + c[i * 4 + 2];
    let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += lum(classic, i) / n; mb += lum(net, i) / n; }
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) { mean[c] += classic[i * 4 + c] / n; meanN[c] += net[i * 4 + c] / n; if (classic[i * 4 + c] !== net[i * 4 + c]) differ++; }
      const a = lum(classic, i) - ma, b = lum(net, i) - mb; sxy += a * b; sxx += a * a; syy += b * b;
    }
    return { mean, meanN, differ: differ / (3 * n), corr: sxy / Math.sqrt(sxx * syy), length: net.length, want: n * 4 };
  });
  assert.ok(r, 'both copies were made');
  assert.equal(r.length, r.want, 'a whole copy');
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(r.meanN[c] / r.mean[c] - 1) < 0.05, `colour ${c}: ${r.meanN[c].toFixed(0)} against ${r.mean[c].toFixed(0)}`);
  assert.ok(r.corr > 0.97, `the same picture (correlation ${r.corr.toFixed(4)})`);
  assert.ok(r.differ > 0.2, `its own pixels (${(100 * r.differ).toFixed(0)} % differ)`);
});
