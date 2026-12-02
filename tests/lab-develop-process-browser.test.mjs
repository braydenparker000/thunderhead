// The one process (docs/design/EDITOR-ARCHITECTURE.md §9.2) on the known photo (engine/known.js), through the classic
// engine. (Until 2026-12-02 this pinned process 2's frames from the tree before process 3; the owner ruled old looks need
// not be kept and process 3 became the only rendering, so those pins, tests/fixtures/lab-develop-p2.json, are retired.)
// 1. the highlight shoulder (wgsl.js `shoulder`, run on the GPU over 6,000 colours): nothing whose strongest channel is
//    under its start (0.7 of white) is touched; it starts without a step or a kink (slope 1), rises with the light and
//    never past white, reaches white at TOP (2.0) and keeps each colour's channel order (no orange turned yellow, the
//    order of all three held); in whole frames it moves what is over it and keeps the strongest channel the strongest;
// 2. Sharpening's Radius has travel: 3 is not 2, 2 is not 1 (a 100 % region of the whole photo);
// 3. a draft whose colour is the settled frame's draws as the settled frame does (it reads the same 65-point table).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

/** The pushed settings (the session's `dials` shape). */
const PUSHED = { highlights: -1, shadows: 1, whites: 0.2, saturation: 0.3, vignette: -0.6, vignetteShape: { midpoint: 40, roundness: 0, feather: 50, highlights: 80 }, sharpen: 1.5, radius: 3, detail: 0.5, noise: 0.4, colorNoise: 0.5 };

test('the shoulder keeps what is under it and rolls off what is over it, hue kept; Radius has travel; a settled draft is the settled frame', opts, async () => {
  const got = await page.evaluate(async (PUSHED) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), { gradeRows } = await import('/lab/engine/grade.js');
    const hash = async (/** @type {ArrayBufferView} */ d) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const grade = gradeRows({ 'Grade Shadows Hue': 220, 'Grade Shadows Sat': 100, 'Grade Global Hue': 30, 'Grade Global Sat': 80, Blending: 50, Balance: 0 });
    // each frame with the roll-off and without it (`edge: false`, as an HDR rendition has it: values over white clipped)
    const pair = async (/** @type {number} */ ev, /** @type {any} */ more) => {
      await eng.render(ev, 1.2, more); const on = (await eng.snapshot()).data.slice();
      await eng.render(ev, 1.2, { ...more, edge: false }); const off = (await eng.snapshot()).data.slice();
      return { on, off };
    };
    const S0 = 216;   // 0.7 of white, encoded, less a step
    const judge = (/** @type {{ on: Uint8ClampedArray, off: Uint8ClampedArray }} */ { on, off }) => {
      let most = 0, n = 0, over = 0, moved = 0, order = 0, swapped = 0;
      for (let i = 0; i < on.length; i += 4) {
        const a = [on[i], on[i + 1], on[i + 2]], b = [off[i], off[i + 1], off[i + 2]], hi = Math.max(...a, ...b);
        if (hi < S0) { n++; for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(a[c] - b[c])); continue; }
        over++; moved = Math.max(moved, ...a.map((x, c) => Math.abs(x - b[c])));
        // the strongest channel of the frame without roll-off, where it is clearly the strongest and not clipped, stays so
        const top = b.indexOf(Math.max(...b)), rest = Math.max(...b.filter((_, c) => c !== top));
        if (b[top] < 250 && b[top] - rest > 12) { order++; if (Math.max(...a.filter((_, c) => c !== top)) > a[top]) swapped++; }
      }
      return { most, n, over, moved, order, swapped };
    };
    // the shoulder itself, as finish() calls it: on colours from black to past TOP, along rays of many hues
    const src = (await import('/lab/engine/wgsl.js')).WGSL, from = src.indexOf('const SHOULDER'), to = src.indexOf('\n}\n', src.indexOf('fn shoulder')) + 3;
    const N = 6000, cols = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) { const h = (i % 60) / 60, sat = 0.15 + 0.85 * ((Math.floor(i / 60) % 5) / 4), m = 0.02 + 2.6 * (Math.floor(i / 300) / 19); const d = [0, 1, 2].map((c) => 1 - sat * Math.max(0, Math.min(1, Math.abs(((h * 6 + [0, 4, 2][c]) % 6) - 3) - 1))); cols.set(d.map((x) => x * m), i * 4); }
    const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice();
    const code = `${src.slice(from, to)}
@group(0) @binding(0) var<storage, read> inp: array<vec4f>; @group(0) @binding(1) var<storage, read_write> outp: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { if (id.x >= ${N}u) { return; } let s = inp[id.x].xyz; let mx = max(s.r, max(s.g, s.b));
  var o = s; if (mx > SHOULDER) { o = shoulder(s, mx, SHOULDER); } outp[id.x] = vec4f(o, 0.0); }`;
    const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
    const bin = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), bout = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), rd = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(bin, 0, cols);
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: bin } }, { binding: 1, resource: { buffer: bout } }] })); pass.dispatchWorkgroups(Math.ceil(N / 64)); pass.end();
    enc.copyBufferToBuffer(bout, 0, rd, 0, cols.byteLength); device.queue.submit([enc.finish()]); await rd.mapAsync(GPUMapMode.READ); const out = new Float32Array(rd.getMappedRange().slice(0)); device.destroy();
    const sh = { under: 0, touched: 0, over1: 0, unordered: 0, falls: 0, atTop: 1, step: 0, slope: 0 };
    for (let i = 0; i < N; i++) {
      const a = [0, 1, 2].map((c) => cols[i * 4 + c]), b = [0, 1, 2].map((c) => out[i * 4 + c]), mx = Math.max(...a), mo = Math.max(...b);
      if (mx <= 0.7) { sh.under++; if (b.some((x, c) => x !== a[c])) sh.touched++; continue; }
      if (mo > 1 + 1e-6) sh.over1++;
      for (const [p, q] of [[0, 1], [1, 2], [0, 2]]) if ((a[p] - a[q]) * (b[p] - b[q]) < -1e-6) sh.unordered++;
      if (i >= 300) { const j = i - 300, mj = Math.max(...[0, 1, 2].map((c) => out[j * 4 + c])); if (Math.max(...[0, 1, 2].map((c) => cols[j * 4 + c])) > 0.7 && mo < mj - 1e-6) sh.falls++; }
      if (mx >= 2.0) sh.atTop = Math.min(sh.atTop, mo);
    }
    // where it starts: 0.7 and a hair over, and the slope there (of the strongest channel, in stops)
    const start = await (async () => { const d2 = await (await navigator.gpu.requestAdapter()).requestDevice(); const v = new Float32Array([0.7001, 0.3, 0.2, 0, 0.71, 0.3, 0.2, 0, 0.72, 0.3, 0.2, 0]);
      const m2 = d2.createShaderModule({ code: code.replace(`${N}u`, '3u') }), p2 = d2.createComputePipeline({ layout: 'auto', compute: { module: m2, entryPoint: 'main' } });
      const i2 = d2.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), o2 = d2.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), r2 = d2.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      d2.queue.writeBuffer(i2, 0, v); const e2 = d2.createCommandEncoder(), q2 = e2.beginComputePass(); q2.setPipeline(p2); q2.setBindGroup(0, d2.createBindGroup({ layout: p2.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: i2 } }, { binding: 1, resource: { buffer: o2 } }] })); q2.dispatchWorkgroups(1); q2.end();
      e2.copyBufferToBuffer(o2, 0, r2, 0, 48); d2.queue.submit([e2.finish()]); await r2.mapAsync(GPUMapMode.READ); const o = new Float32Array(r2.getMappedRange().slice(0)); d2.destroy(); return o; })();
    sh.step = Math.abs(start[0] - 0.7001); sh.slope = Math.log2(start[8] / start[4]) / Math.log2(0.72 / 0.71);
    const frames = { dim: await pair(-1.2, {}), mid: await pair(0.5, PUSHED), graded: await pair(-0.3, { grade }), bright: await pair(1.8, { saturation: 0.4 }), exact: await pair(1.8, { ...PUSHED, grade, exact: true }) };
    const judged = Object.fromEntries(Object.entries(frames).map(([n, f]) => [n, judge(f)]));
    const big = await full(eng, k, k.mosaic.slice());
    const region = async (/** @type {number} */ radius) => { await eng.render(0.5, 1.2, { ...PUSHED, radius, fit: false }); const vw = await big.view(120, 120, null, true, false), at = await vw.region(150, 130, 120, 120), d = (await vw.read()).data; vw.dispose(); return [at.cw, at.ch, await hash(d)].join(':'); };
    const radii = [await region(1), await region(2), await region(3)];
    // a draft after the settled frame, of an edit whose colour is the same (Exposure and Shadows moved): as that edit settled
    await eng.render(0.5, 1.2, PUSHED); const settledHash = await hash((await eng.snapshot()).data);
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5 }); const want = await hash((await eng.snapshot()).data);
    await eng.render(0.5, 1.2, PUSHED);
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5, draft: true }); const draft = await hash((await eng.snapshot()).data);
    big.dispose(); eng.dispose();
    return { sh, judged, radii, draft: { draft, want, settledHash } };
  }, PUSHED);
  console.log('shoulder:', JSON.stringify(got.sh), JSON.stringify(got.judged));
  const sh = got.sh;
  assert.ok(sh.under > 1000 && sh.touched === 0, `nothing under the shoulder's start is touched (${sh.touched} of ${sh.under})`);
  assert.ok(sh.step < 1e-4 && Math.abs(sh.slope - 1) < 0.05, `it starts without a step (${sh.step}) or a kink (slope ${sh.slope.toFixed(3)})`);
  assert.equal(sh.over1, 0, 'never past white'); assert.ok(sh.atTop > 0.999, `white at TOP and past it (${sh.atTop})`);
  assert.equal(sh.falls, 0, 'more light is never darker'); assert.equal(sh.unordered, 0, 'every colour keeps the order of its channels');
  // (the frame without roll-off has no gamut fit either, so the frames are compared only over the shoulder)
  for (const [k, j] of Object.entries(got.judged)) assert.equal(j.swapped, 0, `${k}: the roll-off keeps each colour's strongest channel (${j.swapped} of ${j.order} swapped)`);
  assert.ok(got.judged.bright.over > 1000 && got.judged.bright.moved > 2, `a bright frame: the roll-off moves what is over its start (${got.judged.bright.moved})`);
  assert.ok(got.judged.bright.order > 100, `a bright frame has strongly coloured pixels over the shoulder to judge (${got.judged.bright.order})`);
  assert.equal(new Set(got.radii).size, 3, `Radius 1, 2 and 3 each sharpen differently (${got.radii.join(' ')})`);
  assert.equal(got.draft.draft, got.draft.want, 'a draft whose colour is settled reads the settled table: the same picture');
});
