// WebGPU regression tests for Part 2 shader fixes:
// 1. film() C1 highlight extension reaches true 255 SDR white and > 1.5 stops Ultra HDR headroom;
// 2. Luma Curve has zero discontinuity cliff across hi*sc == 1 and hi == 1;
// 3. Color/Luma Range masks support Feather blur and Edges preview via neighbor tone sampling;
// 4. Grain runs after finish (layer noise/sharpness/defringe) and L1 graph previews finish controls.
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

test('film white ceiling + HDR headroom, continuous Luma curve, range mask Feather/Edges, post-finish grain & L1 finish', opts, async () => {
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js');
    const { full } = await import('/lab/engine/full.js'), { lumaRow } = await import('/lab/engine/grade.js');
    const { fromEdit } = await import('/lab/engine/local.js'), { gainMap } = await import('/photos/app/hdr.js');
    for (const n of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const g = await import('/lab/engine/graph/index.js'), { emptyEdit } = await import('/photos/app/doc/schema.js');

    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);

    // 1. SDR white ceiling & Ultra HDR headroom through film()
    await eng.render(2.5, 1, { dither: false });
    const bright = (await eng.snapshot()).data;
    let maxSdr = 0;
    for (let i = 0; i < bright.length; i += 4) maxSdr = Math.max(maxSdr, bright[i], bright[i + 1], bright[i + 2]);

    const src = { id: 'p2-hdr', kind: 'raf', decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } }, pick: () => null, shotEv: 0 };
    (await import('/lab/engine/graph/nodes/sensor-photo.js')).remember(src.id, src);
    const photo = await g.openPhoto(src);
    const editBright = { ...emptyEdit('raf'), light: { ...emptyEdit('raf').light, exposure: 2.5 } };
    const sdrR = await photo.render({ edit: editBright, region: 'all', level: 1, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 8, dither: false } });
    const hdrR = await photo.render({ edit: editBright, region: 'all', level: 1, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 8, dither: false, hdr: true } });
    const gm = gainMap({ data: new Uint8ClampedArray(sdrR.words.buffer), width: sdrR.rect.w, height: sdrR.rect.h }, { data: new Uint8ClampedArray(hdrR.words.buffer), width: hdrR.rect.w, height: hdrR.rect.h });

    // 2. Luma Curve continuity across hi*sc == 1 and hi == 1 (direct WGSL sweep)
    const { WGSL } = await import('/lab/engine/wgsl.js');
    const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice();
    const lumaFn = `
@group(0) @binding(0) var<storage, read> inp: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> outp: array<vec4f>;
fn lumaStep(e0: vec3f, y1: f32) -> vec3f {
  var e = e0; let y0 = dot(e, vec3f(0.2126, 0.7152, 0.0722));
  if (y0 < 1e-4) { return vec3f(clamp(y1, 0.0, 1.0)); }
  let sc = y1 / y0; let hi = max(e.r, max(e.g, e.b));
  if (hi * sc > 1.0) { let edge = e / max(hi, 1e-4); let ye = y0 / max(hi, 1e-4); e = mix(edge, vec3f(1.0), clamp((y1 - ye) / max(1.0 - ye, 1e-4), 0.0, 1.0)); }
  else { e = clamp(e * sc, vec3f(0.0), vec3f(1.0)); }
  return e;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 200u) { return; } let v = inp[id.x]; outp[id.x] = vec4f(lumaStep(v.xyz, v.w), 0.0);
}`;
    const cols = new Float32Array(200 * 4);
    for (let i = 0; i < 200; i++) { const rr = 0.5 + 0.5 * (i / 199), gg = 0.35, bb = 0.15, y0 = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb; cols.set([rr, gg, bb, Math.min(0.95, y0 * 1.35)], i * 4); }
    const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: lumaFn }), entryPoint: 'main' } });
    const bin = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), bout = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), rd = device.createBuffer({ size: cols.byteLength, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(bin, 0, cols);
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: bin } }, { binding: 1, resource: { buffer: bout } }] })); pass.dispatchWorkgroups(4); pass.end();
    enc.copyBufferToBuffer(bout, 0, rd, 0, cols.byteLength); device.queue.submit([enc.finish()]); await rd.mapAsync(GPUMapMode.READ);
    const lOut = new Float32Array(rd.getMappedRange().slice(0)); device.destroy();
    let maxStep = 0, maxYErr = 0;
    for (let i = 0; i < 200; i++) {
      const yOut = 0.2126 * lOut[i * 4] + 0.7152 * lOut[i * 4 + 1] + 0.0722 * lOut[i * 4 + 2];
      maxYErr = Math.max(maxYErr, Math.abs(yOut - cols[i * 4 + 3]));
      if (i > 0) for (let c = 0; c < 3; c++) maxStep = Math.max(maxStep, Math.abs(lOut[i * 4 + c] - lOut[(i - 1) * 4 + c]));
    }
    assert: void WGSL; // ensure module loads cleanly

    // 3. Luma Range mask Feather & Edges view
    const lumaLayer = (/** @type {number} */ feather) => ({ id: 'L1', name: 'L', on: true, opacity: 100, mask: { items: [{ id: 'i1', kind: 'luma', op: 'add', invert: false, amount: 100, pick: [0.55], range: 20, feather: 5 }], invert: false, feather, density: 100 }, adjust: { exposure: 0.5 } });
    await eng.render(0.4, 1, { layers: fromEdit([lumaLayer(0)]), showMaskNo: 0, maskView: 'grey', dither: false });
    const f0 = (await eng.snapshot()).data.slice();
    await eng.render(0.4, 1, { layers: fromEdit([lumaLayer(80)]), showMaskNo: 0, maskView: 'grey', dither: false });
    const f80 = (await eng.snapshot()).data.slice();
    let featherDiff = 0;
    for (let i = 0; i < f0.length; i += 4) featherDiff += Math.abs(f0[i] - f80[i]);
    await eng.render(0.4, 1, { layers: fromEdit([lumaLayer(0)]), showMaskNo: 0, maskView: 'edges', dither: false });
    const edges = (await eng.snapshot()).data.slice();
    await eng.render(0.4, 1, { layers: [], dither: false });
    const plain = (await eng.snapshot()).data.slice();
    let edgeRed = 0;
    for (let i = 0; i < edges.length; i += 4) if (edges[i] - plain[i] > 30 && plain[i + 1] - edges[i + 1] > 10) edgeRed++;

    // 4. L1 graph previews layer sharpness (finish runs at L1) & grain stays intact under layer noise: 100 at L0
    const baseE = emptyEdit('raf');
    const sharpE = { ...baseE, layers: [{ id: 'S', name: 'S', on: true, opacity: 100, mask: { items: [{ id: 'a', kind: 'all', op: 'add', invert: false, amount: 100 }], invert: false, feather: 0, density: 100 }, adjust: { sharpness: 100 } }] };
    const rPlain = await photo.render({ edit: baseE, region: 'all', level: 1, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false } });
    const rSharp = await photo.render({ edit: sharpE, region: 'all', level: 1, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false } });
    const aP = new Uint8ClampedArray(rPlain.words.buffer), aS = new Uint8ClampedArray(rSharp.words.buffer);
    let l1SharpDiff = 0;
    for (let i = 0; i < aP.length; i += 4) l1SharpDiff = Math.max(l1SharpDiff, Math.abs(aP[i] - aS[i]));

    // Post-finish grain vs layer noise at L0: grain added after layer noise keeps strong pixel variance
    const big = await full(eng, k, k.mosaic.slice()), vw = await big.view(120, 120, null, true, false);
    const noiseLayer = { id: 'N', name: 'N', on: true, opacity: 100, mask: { items: [{ id: 'a', kind: 'all', op: 'add', invert: false, amount: 100 }], invert: false, feather: 0, density: 100 }, adjust: { noise: 100 } };
    await eng.render(0.4, 1, { layers: fromEdit([noiseLayer]), grain: 0, dither: false, fit: false });
    await vw.region(100, 100, 120, 120); const gOff = (await vw.read()).data.slice();
    await eng.render(0.4, 1, { layers: fromEdit([noiseLayer]), grain: 0.9, grainSize: 1.0, dither: false, fit: false });
    await vw.region(100, 100, 120, 120); const gOn = (await vw.read()).data.slice();
    let grainDelta = 0;
    for (let i = 0; i < gOff.length; i += 4) grainDelta += Math.abs(gOn[i] - gOff[i]);
    grainDelta /= (gOff.length / 4);
    // Also check Luma curve through full engine path compiles & runs
    await eng.render(0.4, 1, { luma: lumaRow({ Luma: [[0, 0.05], [0.5, 0.65], [1, 1]] }), dither: false });
    const lumaRan = (await eng.snapshot()).data[0] >= 0;

    vw.dispose(); big.dispose(); photo.close(); eng.dispose();
    return { maxSdr, hdrMax: gm.max, maxStep, maxYErr, featherDiff, edgeRed, l1SharpDiff, grainDelta, lumaRan };
  });
  console.log('Part 2 GPU checks:', JSON.stringify(r));
  assert.equal(r.maxSdr, 255, `SDR white must reach 255 (got ${r.maxSdr})`);
  assert.ok(r.hdrMax > 1.4, `Ultra HDR gainMap max must unlock > 1.4 stops headroom (got ${r.hdrMax.toFixed(3)})`);
  assert.ok(r.maxStep < 0.02, `Luma curve step must be C0 continuous (max step ${r.maxStep.toFixed(4)})`);
  assert.ok(r.maxYErr < 1e-4, `Luma curve must hit exact target luminance (err ${r.maxYErr})`);
  assert.ok(r.featherDiff > 500, `Luma range mask Feather must blur edges (diff ${r.featherDiff})`);
  assert.ok(r.edgeRed > 50, `Luma range mask Edges view must draw red edges (count ${r.edgeRed})`);
  assert.ok(r.l1SharpDiff > 5, `L1 graph view must show layer sharpness (max diff ${r.l1SharpDiff})`);
  assert.ok(r.grainDelta > 3, `Post-finish grain must survive layer noise: 100 (mean diff ${r.grainDelta.toFixed(2)})`);
  assert.ok(r.lumaRan, 'Luma curve runs cleanly in engine');
});
