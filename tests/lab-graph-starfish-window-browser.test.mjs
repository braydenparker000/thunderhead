// Whether Starfish may be made over a screen-aligned window (the visible rectangle rounded out to the 240 sensor grid)
// instead of the fixed 960 blocks anchored on the sensor grid (graph/nodes/scene.js `blocksOf`): the network made the
// block way and the window way, on the real X-E5 RAF on a software GPU, and the pixels both hold compared. The graph's
// seam rule is bit for bit (verify.js `seamCheck`: max 0), so anything else keeps the fixed blocks (made visible ones
// first). The network alone is compared: the hand-over to the standard demosaic (net-clip.js) is a function of the global
// site and the same either way. One block and one window: SwiftShader is slow.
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
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  const bytes = readFileSync(raf.file);
  await page.route('**/sample.raf', (r) => r.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`);
});
after(async () => { await browser?.close(); server?.close(); });

test('Starfish over a screen-aligned window against the fixed 960 block: the pixels both hold', opts, async () => {
  const r = await page.evaluate(async () => {
    const { decode, metaOf, sensorArgs, asked, toldOf, fringe } = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const { sensorOrigin, SENSOR_TILE, STARFISH_CORE } = await import('/lab/engine/graph/grid.js');
    const net = await import('/lab/engine/neural.js'), dv = await import('/lab/engine/graph/device.js');
    const d = await decode({ raw: async () => (await fetch('/sample.raf')).arrayBuffer() }), meta = metaOf(d), device = (await dv.acquire()).device;
    // the mosaic as the graph holds it (raw.js: two sites a word, rows one after another)
    const words = new Uint32Array(Math.ceil(d.mosaic.length / 2)); new Uint16Array(words.buffer).set(d.mosaic);
    const mbuf = device.createBuffer({ size: words.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(mbuf, 0, words);
    const mos = { buffer: mbuf, width: meta.width, height: meta.height };
    const info = { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma || null, opposed: meta.opposed !== false, quick: false, iso: meta.iso || 100, noise: toldOf(meta, d.mosaic), fringe: fringe(meta) };
    const [smooth, keep, quiet] = asked(sensorArgs({ detail: { noise: { luma: 40 } } }).dial, meta);
    const read = async (buf, bytes) => { const rb = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); const e = device.createCommandEncoder(); e.copyBufferToBuffer(buf, 0, rb, 0, bytes); device.queue.submit([e.finish()]); await rb.mapAsync(GPUMapMode.READ); const o = new Uint32Array(rb.getMappedRange().slice(0)); rb.destroy(); return o; };
    const made = async (R) => {
      const t0 = performance.now(), n = await net.demosaicer(device, mos, info, R.w, R.h);
      await n.pace(R.x, R.y, R.w, R.h, null, smooth, keep, quiet, {});
      const out = await read(n.out, R.w * R.h * 8); n.destroy();
      return { out, ms: Math.round(performance.now() - t0) };
    };
    const [ox, oy] = sensorOrigin(meta.phase), B = { x: ox + STARFISH_CORE * 3, y: oy + STARFISH_CORE, w: STARFISH_CORE, h: STARFISH_CORE };
    // a phone's visible rectangle inside the block, at odd places, rounded out to the sensor grid
    const seen = { x: B.x + 250, y: B.y + 300, w: 400, h: 300 }, T = SENSOR_TILE;
    const x0 = ox + Math.floor((seen.x - ox) / T) * T, y0 = oy + Math.floor((seen.y - oy) / T) * T;
    const W = { x: x0, y: y0, w: ox + Math.ceil((seen.x + seen.w - ox) / T) * T - x0, h: oy + Math.ceil((seen.y + seen.h - oy) / T) * T - y0 };
    const block = await made(B), win = await made(W);
    let differ = 0, most = 0, sum = 0;
    for (let y = 0; y < W.h; y++) for (let x = 0; x < W.w; x++) {
      const a = ((y + W.y - B.y) * B.w + (x + W.x - B.x)) * 2, b = (y * W.w + x) * 2;
      const dd = Math.max(Math.abs((block.out[a] & 65535) - (win.out[b] & 65535)), Math.abs((block.out[a] >>> 16) - (win.out[b] >>> 16)), Math.abs((block.out[a + 1] & 65535) - (win.out[b + 1] & 65535)));
      if (dd || block.out[a] !== win.out[b] || block.out[a + 1] !== win.out[b + 1]) differ++;
      most = Math.max(most, dd); sum += dd;
    }
    return { block: B, window: W, px: W.w * W.h, differ, most, mean: sum / (W.w * W.h), blockMs: block.ms, windowMs: win.ms };
  });
  console.log(JSON.stringify(r));
  // the seam gate is bit for bit: a window made the screen's way may stand in for the block only where it is equal
  assert.ok(r.px > 0);
  if (r.differ) console.log(`a screen-aligned window differs from the block at ${r.differ} of ${r.px} pixels (largest step ${r.most} of 65535): the blocks stay fixed`);
  else console.log('a screen-aligned window is the block\'s own pixels');
});
