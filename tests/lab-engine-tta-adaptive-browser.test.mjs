// Ultra's content-adaptive symmetric views (engine/net-tta.js `views`, neural.js `runExport`; docs/design/EDITOR-
// ARCHITECTURE.md §9.2) on the public X-E5 sample, a small region (one small window: SwiftShader is slow): the second
// view's disagreement is measured (a share of the window's pixels, 0..1), the choice is two views or four by SPLIT, and
// the picture made is exactly what that many views make the fixed way (`run` with tta 2, or `runExport` with `all`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const raf = sampleRaf();
const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || raf.why || false, timeout: 1_800_000 };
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

test('two views or four by how far the first two disagree, each exactly the fixed way\'s picture', opts, async () => {
  const r = await page.evaluate(async () => {
    const sp = await import('/lab/engine/graph/nodes/sensor-photo.js'), nn = await import('/lab/engine/neural.js'), tt = await import('/lab/engine/net-tta.js'), dv = await import('/lab/engine/graph/device.js');
    const d = await sp.decode({ raw: async () => (await fetch('/sample.raf')).arrayBuffer() }), meta = sp.metaOf(d), device = (await dv.acquire()).device;
    const tex = device.createTexture({ size: [meta.width, meta.height], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, d.mosaic, { bytesPerRow: meta.width * 2 }, [meta.width, meta.height]);
    const info = { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, iso: meta.iso, noise: sp.toldOf(meta, d.mosaic) };
    const R = [Math.round(meta.width * 0.45 / 6) * 6, Math.round(meta.height * 0.45 / 6) * 6, 60, 60], ask = sp.asked(40, meta);
    const net = await nn.demosaicer(device, tex, info, R[2], R[3]);
    const read = async () => { const b = device.createBuffer({ size: R[2] * R[3] * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); const e = device.createCommandEncoder(); e.copyBufferToBuffer(net.out, 0, b, 0, R[2] * R[3] * 8); device.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ); const o = new Uint32Array(b.getMappedRange().slice(0)); b.destroy(); return o; };
    const wins = /** @type {any[]} */ ([]);
    await net.runExport(...R, null, ...ask, 4, { onWindow: (w) => wins.push(w) }); const adaptive = await read();
    await net.runExport(...R, null, ...ask, 4, { all: true }); const all = await read();
    const enc = device.createCommandEncoder(); net.run(enc, ...R, null, ...ask, 2); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); const two = await read();
    await net.runExport(...R, null, ...ask, 1); const one = await read();
    const same = (/** @type {Uint32Array} */ a, /** @type {Uint32Array} */ b) => a.every((v, i) => v === b[i]);
    const differ = (/** @type {Uint32Array} */ a, /** @type {Uint32Array} */ b) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0) / a.length;
    net.destroy();
    return { wins, split: tt.SPLIT, asAll: same(adaptive, all), asTwo: same(adaptive, two), twoVsAll: differ(two, all), oneVsAll: differ(one, all), adapted: net.adapted };
  });
  assert.equal(r.wins.length, 1, 'one window');
  const w = r.wins[0];
  assert.ok(w.loose >= 0 && w.loose <= 1, `the share that disagrees: ${w.loose}`);
  assert.equal(w.views, w.loose > r.split ? 4 : 2, `${w.views} views for ${(100 * w.loose).toFixed(2)} % past LOOSE`);
  assert.ok(w.views === 4 ? r.asAll : r.asTwo, `exactly the fixed ${w.views} views' picture`);
  assert.ok(r.twoVsAll > 0 && r.oneVsAll > 0, 'two, four and one view are different pictures (each was run)');
  assert.deepEqual(r.adapted, { windows: 1, views: w.views });
});
