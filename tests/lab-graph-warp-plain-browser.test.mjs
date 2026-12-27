// The geometry pass without its look for retouch spots (graph/nodes/warp.js `PLAIN`, 2026-12-27) against the one with it, on
// a software GPU: the same numbers to the bit wherever there is no spot, at every way the pass reads (a draft's bilinear, the
// cubic, Lanczos-3 with the colours apart and together), tilted, turned, flipped, cropped, through a lens's distortion and
// fringing, and past the picture's edge; and, so the comparison is known to see a difference, not the same where there is a
// spot. Then a small export through the graph: its log says how long each step took, and timing them changes no pixel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

test('with no spot to lay in the two programs give the same numbers to the bit, however the picture is laid out', opts, async () => {
  const out = await page.evaluate(async () => {
    const { CODE, PLAIN } = await import('/lab/engine/graph/nodes/warp.js'), { geometry, warpUniform, patchTexture, OFF_U32 } = await import('/lab/engine/warp.js'), { spotRows } = await import('/lab/engine/heal.js');
    const { acquire } = await import('/lab/engine/graph/device.js'), device = (await acquire()).device;
    // a source full of detail: noise over a slope, every seventh pixel marked as clipped
    const W = 240, H = 180, N = 96, px = new Uint16Array(W * H * 4); let r = 7;
    for (let i = 0; i < W * H; i++) { for (let c = 0; c < 3; c++) { r = (Math.imul(r, 1103515245) + 12345) >>> 0; px[i * 4 + c] = 2000 + (i % W) * 90 + (r >>> 16) % 30000; } px[i * 4 + 3] = i % 7 ? 0 : 1 + (i % 6); }
    const buf = (n) => device.createBuffer({ size: n, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }), src = buf(W * H * 8); device.queue.writeBuffer(src, 0, px);
    const pipes = await Promise.all([CODE, PLAIN].map((code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'warp' } })));
    const run = async (pipe, b, g) => {
      const uni = device.createBuffer({ size: b.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), dst = buf(N * N * 8), back = device.createBuffer({ size: N * N * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(uni, 0, b);
      const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: src } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: dst } }, { binding: 3, resource: patchTexture(device, g).createView() }] });
      const e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(N / 8, N / 8); p.end(); e.copyBufferToBuffer(dst, 0, back, 0, N * N * 8);
      const t0 = performance.now(); device.queue.submit([e.finish()]); await back.mapAsync(GPUMapMode.READ); return { w: new Uint16Array(back.getMappedRange().slice(0)), ms: performance.now() - t0 };
    };
    const lens = { knots: [0, 0.5, 1], dist: [0, -1, -3], red: [0, 0.0005, 0.001], blue: [0, -0.0004, -0.0008], vig: [100, 90, 70] };
    const { NONE } = await import('/lab/engine/crop.js'), crop = (o) => ({ ...NONE, ...o }), rows = [];
    for (const [name, meta, o] of [['as it is', {}, {}], ['tilted', {}, { crop: crop({ angle: 1.7 }) }], ['turned', { orientation: 'Rotate90' }, { crop: crop({ angle: -6 }) }], ['upside down', { orientation: 'Rotate180' }, {}],
      ['flipped and quarter turned', {}, { crop: crop({ flipH: true, quarter: 1 }) }], ['keystone', {}, { crop: crop({ vertical: 30, horizontal: -20, angle: 2 }) }], ['lens', { lens }, { distortion: 0.6, vignetting: 0.4 }], ['lens, tilted', { lens }, { distortion: -0.8, crop: crop({ angle: 3 }) }]]) {
      const g = geometry({ width: W, height: H, fullWidth: W, fullHeight: H, orientation: 'Horizontal', lens: null, ...meta }, o);
      // each way of reading: draft; the cubic; Lanczos-3; the colours on one another's places already, by the cubic and by Lanczos-3
      for (const [fine, aligned, sharp] of [[false, false, false], [true, false, false], [true, false, true], [true, true, false], [true, true, true]]) for (const at of [[20, 30], [-12, -12]]) {
        const b = warpUniform(g, { x: at[0], y: at[1], scale: 1, w: N, h: N }, { x: 0, y: 0, scale: 1, w: W, h: H }, fine, true, aligned, sharp); new Uint32Array(b).set([0, 0, N, 0], OFF_U32);
        const [a, p] = [await run(pipes[0], b, g), await run(pipes[1], b, g)]; let diff = 0; for (let i = 0; i < a.w.length; i++) if (a.w[i] !== p.w[i]) diff++;
        rows.push({ name, mode: new Uint32Array(b)[38], at: at[0], diff, levels: new Set(a.w).size, ms: [a.ms, p.ms] });
      }
    }
    // and a spot: the plain program must not be the one that is asked, and the difference shows
    const g = geometry({ width: W, height: H, fullWidth: W, fullHeight: H, orientation: 'Horizontal', lens: null }, {}), spot = { id: 'S', on: true, kind: 'heal', x: 0.3, y: 0.45, r: 0.08, feather: 0.4, opacity: 1, sx: 0.7, sy: 0.6, dx: 0.4, dy: 0.15 };
    g.spots = spotRows([spot], g, { width: W, height: H, proxy: px });
    const b = warpUniform(g, { x: 20, y: 30, scale: 1, w: N, h: N }, { x: 0, y: 0, scale: 1, w: W, h: H }, true, true, false, true); new Uint32Array(b).set([0, 0, N, 0], OFF_U32);
    const [a, p] = [await run(pipes[0], b, g), await run(pipes[1], b, g)]; let spotDiff = 0; for (let i = 0; i < a.w.length; i++) if (a.w[i] !== p.w[i]) spotDiff++;
    return { rows, spots: new Uint32Array(b)[39], spotDiff };
  });
  const sum = (/** @type {number} */ k) => out.rows.reduce((/** @type {number} */ n, /** @type {any} */ r) => n + r.ms[k], 0);
  console.log(`${out.rows.length} layouts; with the look for spots ${Math.round(sum(0))} ms, without ${Math.round(sum(1))} ms; a spot changes ${out.spotDiff} values; ways of reading: ${[...new Set(out.rows.map((/** @type {any} */ r) => r.mode))]}`);
  for (const r of out.rows) { assert.equal(r.diff, 0, `${r.name}, mode ${r.mode}, from ${r.at}: ${r.diff} values differ`); assert.ok(r.levels > 1000, `${r.name}: a picture was drawn (${r.levels} levels)`); }
  assert.deepEqual([...new Set(out.rows.map((/** @type {any} */ r) => r.mode))].sort(), [0, 1, 2, 5, 6], 'every way the pass reads');
  assert.equal(out.spots, 1); assert.ok(out.spotDiff > 100, 'a spot is seen');
});

test('an export says how long each step took, on two of its pieces, and the picture is the same as untimed', opts, async () => {
  const out = await page.evaluate(async () => {
    await import('/lab/engine/graph/nodes/sensor-all.js'); for (const n of ['proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), { exportPhoto } = await import('/lab/engine/graph/export.js'), { known } = await import('/lab/engine/known.js'), { emptyEdit } = await import('/photos/app/doc/schema.js');
    const k = known(600), edit = emptyEdit(), photo = await G.openPhoto({ id: 'known-steps', kind: 'raf', decoded: { meta: { ...k.meta, fullWidth: 600, fullHeight: 600 }, width: 200, height: 200, proxy: k.proxy, mosaic: k.mosaic.slice() } });
    edit.detail.sharpen = { ...edit.detail.sharpen, amount: 40 };
    const make = async (clock) => {
      const rows = []; await exportPhoto(photo, edit, [{ long: 600, open: () => ({ rows: async (d) => { rows.push(d.slice()); }, done: async () => new Blob([]) }) }], { tier: 'full', worker: false, clock });
      const o = new Uint16Array(rows.reduce((n, r) => n + r.length, 0)); let at = 0; for (const r of rows) { o.set(r, at); at += r.length; } return o;
    };
    const clock = {}, timed = await make(clock), plain = await make(null), eng = (await photo.graph.current()).eng;
    let diff = timed.length === plain.length ? 0 : -1; for (let i = 0; i < timed.length; i++) if (timed[i] !== plain[i]) diff++;
    return { clock, diff, n: timed.length, left: eng.steps, size: photo.size(edit, 0) };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.diff, 0); assert.ok(out.n > 1e6 * 0.9);
  const s = out.clock.split;
  for (const k of ['warp', 'sharpen', 'colour', 'whole']) assert.ok(s[k] > 0, `${k}: ${s[k]}`);
  assert.ok(s.warp + s.sharpen + s.colour + (s.demosaic || 0) <= s.whole + 1, 'the steps are parts of the piece');
  assert.equal(Object.keys(s).filter((k) => !['demosaic', 'sharpen', 'warp', 'colour', 'whole'].includes(k)).length, 0, 'only names the reports may hold');
  assert.ok(out.clock.first > 0); assert.ok(out.clock.splitPx < 600 * 600 * 1.1, 'two pieces, not the first');
  assert.equal(out.left, null, 'nothing is timed after');
});
