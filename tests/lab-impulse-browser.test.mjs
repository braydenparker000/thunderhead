// Hot pixels on the GPU (impulse.js IMPULSE, as graph/nodes/raw.js runs it a band at a time) give the same sites as the CPU
// rule (`impulses`, tests/lab-impulse-units) on the made-up ISO 6400 frame: stars, lone and clustered defects, noise.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { CFA, W, H, BLACK, WHITE, NOISE, frame } from './helpers/impulse-frame.mjs';

const { impulses, impulseK, patch } = await import('../frontend/lab/engine/impulse.js');
const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || false, timeout: 300_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`);
});
after(async () => { await browser?.close(); server?.close(); });

test('the GPU pass changes the same sites to the same values as the CPU rule, in two bands', opts, async () => {
  for (const [seed, mode] of [[2, 'auto'], [3, 'strong']]) {
    const { m } = frame(seed), k = impulseK(mode, 6400);
    const want = new Uint16Array(m); patch(want, 0, m.length, impulses(m, W, H, CFA, BLACK, WHITE, NOISE, k));
    const got = await page.evaluate(async ({ sites, W, H, CFA, BLACK, WHITE, NOISE, k }) => {
      const { IMPULSE, impulseUniform } = await import('/lab/engine/impulse.js');
      const dev = await (await navigator.gpu.requestAdapter()).requestDevice(), m = Uint16Array.from(sites);
      const pipe = await dev.createComputePipelineAsync({ layout: 'auto', compute: { module: dev.createShaderModule({ code: IMPULSE }), entryPoint: 'impulse' } });
      const raw = dev.createBuffer({ size: W * H * 2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      const BAND = 128;   // (raw.js's bands, smaller: the cut between them must not show)
      for (let y = 0; y < H; y += BAND) {
        const rows = Math.min(BAND, H - y), from = y * W, n = rows * W, s0 = Math.max(0, from - 2 * W - 2) & ~1, s1 = Math.min(W * H, from + n + 2 * W + 2);
        const t = new Uint16Array((s1 - s0) + ((s1 - s0) % 2)); t.set(m.subarray(s0, s1));
        const tmp = dev.createBuffer({ size: t.byteLength + 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(tmp, 0, t);
        const u = dev.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        dev.queue.writeBuffer(u, 0, impulseUniform(W, H, s0, from, from + n, 0, BLACK, WHITE, NOISE, k, CFA));
        const bind = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: tmp } }, { binding: 1, resource: { buffer: u } }, { binding: 2, resource: { buffer: raw } }] });
        const enc = dev.createCommandEncoder(), p = enc.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(Math.ceil(Math.ceil(n / 2) / 64)); p.end();
        dev.queue.submit([enc.finish()]); await dev.queue.onSubmittedWorkDone(); tmp.destroy(); u.destroy();
      }
      const rd = dev.createBuffer({ size: W * H * 2, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = dev.createCommandEncoder();
      enc.copyBufferToBuffer(raw, 0, rd, 0, W * H * 2); dev.queue.submit([enc.finish()]); await rd.mapAsync(GPUMapMode.READ);
      return Array.from(new Uint16Array(rd.getMappedRange().slice(0)));
    }, { sites: Array.from(m), W, H, CFA, BLACK, WHITE, NOISE, k });
    let differ = 0, changed = 0;
    for (let i = 0; i < m.length; i++) { if (got[i] !== want[i]) differ++; if (want[i] !== m[i]) changed++; }
    assert.ok(changed > 100, `${mode}: the CPU rule changed ${changed} sites`);
    assert.equal(differ, 0, `${mode}: ${differ} of ${changed} changed sites differ between GPU and CPU`);
  }
});
