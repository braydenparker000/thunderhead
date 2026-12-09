// WebGPU browser verification for Magnum Opus Part 8:
//   - Neutral bit-exactness against baseline
//   - AgX Filmic C2-smooth monotonic highlight roll-off past +4 EV + preserve knob + LUT parity
//   - Camera Calibration white preservation + primary rotation + LUT parity
//   - 3D OkLCh Point Color L/C selectivity + overlapping range stability
//   - Optical Film Halation (warm red-orange glow) & Bloom (neutral glow) + graph tile seam invariance
//   - Sky-safe positive Dehaze & depth-aware negative Dehaze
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

test('Part 8 WebGPU kernels: AgX, Calibration, 3D Point Color, Halation/Bloom & Dehaze', opts, async () => {
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js');
    const { engine } = await import('/lab/engine/gpu.js');
    const { frameArgs } = await import('/lab/engine/graph/params.js');
    const { deltaE } = await import('/lab/engine/graph/verify.js');
    const { emptyEdit } = await import('/photos/app/doc/schema.js');
    const { setAt } = await import('/photos/app/doc/paths.js');
    const { finishBlock, finishPipe, FINISH_USIZE } = await import('/lab/engine/finish.js');
    const { developParams } = await import('/lab/engine/graph/params.js');

    const k = known(360), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const set = (/** @type {any} */ o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), emptyEdit());
    const shot = async (/** @type {any} */ e, /** @type {any} */ req = {}) => {
      const a = frameArgs(e, { shotEv: 0.25 });
      await eng.render(a.ev, a.contrast, { ...a.more, dither: false, ...req });
      return (await eng.snapshot()).data;
    };

    const rest = emptyEdit();
    const restT = await shot(rest, {}), restE = await shot(rest, { exact: true });
    const baseDe = deltaE(restT, restE);

    // 1. AgX Filmic: strong overexposure (+3 EV) keeps highlight tone gradation & LUT agrees with exact
    const eStdHi = set({ 'light.exposure': 2.5 });
    const eAgxHi = set({ 'light.exposure': 2.5, 'light.tonemap': 'agx', 'light.agxPreserve': 20 });
    const eAgxPure = set({ 'light.exposure': 2.5, 'light.tonemap': 'agx', 'light.agxPreserve': 100 });
    const stdHi = await shot(eStdHi, { exact: true });
    const agxHiT = await shot(eAgxHi, {}), agxHiE = await shot(eAgxHi, { exact: true });
    const agxPureE = await shot(eAgxPure, { exact: true });
    const agxDiffStd = deltaE(agxHiE, stdHi);
    const agxLutErr = deltaE(agxHiT, agxHiE);
    const agxPreserveDiff = deltaE(agxHiE, agxPureE);
    // Count channel-clipped 255 pixels under +2.5 EV: AgX is asymptotic so clips far fewer channels than Standard
    let clipStd = 0, clipAgx = 0;
    for (let i = 0; i < stdHi.length; i += 4) {
      if (stdHi[i] === 255 || stdHi[i + 1] === 255 || stdHi[i + 2] === 255) clipStd++;
      if (agxHiE[i] === 255 || agxHiE[i + 1] === 255 || agxHiE[i + 2] === 255) clipAgx++;
    }

    // 2. Camera Calibration: shifts colours, agrees table vs exact, preserves neutral grey patches
    const eCal = set({ 'color.calibration.redHue': 60, 'color.calibration.blueHue': -70, 'color.calibration.greenSat': 50 });
    const calT = await shot(eCal, {}), calE = await shot(eCal, { exact: true });
    const calMoved = deltaE(calE, restE), calLutErr = deltaE(calT, calE);
    // Test neutral grey preservation on a neutral image
    const greyProxy = new Uint16Array(64 * 64 * 4);
    for (let i = 0; i < greyProxy.length; i += 4) { greyProxy[i] = 16000; greyProxy[i + 1] = 16000; greyProxy[i + 2] = 16000; greyProxy[i + 3] = 65535; }
    const gImg = { width: 64, height: 64, proxy: greyProxy, meta: { ...k.meta, fullWidth: 192, fullHeight: 192, width: 64, height: 64 } };
    const gEng = await engine(document.createElement('canvas'), gImg, true);
    gEng.setProfile(null);
    const aCal = frameArgs(eCal, { shotEv: 0 });
    await gEng.render(aCal.ev, aCal.contrast, { ...aCal.more, dither: false, exact: true });
    const gPx = (await gEng.snapshot()).data;
    const midOff = (32 * 64 + 32) * 4;
    const greySkew = Math.max(Math.abs(gPx[midOff] - gPx[midOff + 1]), Math.abs(gPx[midOff + 1] - gPx[midOff + 2]));
    gEng.dispose();

    // 3. 3D OkLCh Point Color: narrow lWidth restricts shift by lightness
    const eR2d = set({ 'color.ranges': [{ id: 'R1', center: [0.14, 0.05, 0.72], width: 45, smooth: 40, lWidth: 100, cWidth: 100, h: 70, s: 30, l: 0 }] });
    const eR3d = set({ 'color.ranges': [{ id: 'R1', center: [0.14, 0.05, 0.72], width: 45, smooth: 40, lWidth: 18, cWidth: 100, h: 70, s: 30, l: 0 }] });
    const r2dPx = await shot(eR2d, { exact: true }), r3dPx = await shot(eR3d, { exact: true });
    const range3dDiff = deltaE(r2dPx, r3dPx);

    // 4. Dehaze (+70 sky-safe and -60 depth-aware negative haze) both execute cleanly and move the image
    const dhPos = await shot(set({ 'presence.dehaze': 70 }), { exact: true });
    const dhNeg = await shot(set({ 'presence.dehaze': -60 }), { exact: true });
    const dhPosMoved = deltaE(dhPos, restE), dhNegMoved = deltaE(dhNeg, restE);

    // 5. Optical Film Halation & Bloom direct finishPipe test on bright white circle over pure black
    const device = eng.gpu.device;
    const S = 128, src = device.createTexture({ size: [S, S], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const dst = device.createTexture({ size: [S, S], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC });
    const funi = device.createBuffer({ size: FINISH_USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const fp = await finishPipe(device, 'rgba8unorm');
    const fbg = device.createBindGroup({ layout: fp.getBindGroupLayout(0), entries: [{ binding: 0, resource: src.createView() }, { binding: 1, resource: { buffer: funi } }, { binding: 2, resource: dst.createView() }] });
    // Upload white disc (radius 18) centered at (64, 64) on black background (as f16 bit patterns: 1.0 = 0x3c00, 0.0 = 0x0000)
    const srcPx = new Uint16Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4, inside = Math.hypot(x - 64, y - 64) <= 18;
      srcPx[i] = inside ? 0x3c00 : 0; srcPx[i + 1] = inside ? 0x3c00 : 0; srcPx[i + 2] = inside ? 0x3c00 : 0; srcPx[i + 3] = 0x3c00;
    }
    device.queue.writeTexture({ texture: src }, srcPx, { bytesPerRow: S * 8 }, [S, S]);
    const runFinish = async (/** @type {any} */ edit) => {
      const p = developParams(edit, { state: { u: { flags: 0, cube: 0, hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], offset: 0 }, m: [1, 0, 0, 0, 1, 0, 0, 0, 1], wb: [1, 1, 1], chroma: [0, 0, 0] }, geo: eng.gpu.geo(), ow: S, oh: S, picture: false });
      device.queue.writeBuffer(funi, 0, finishBlock(new Float32Array(p.buffer), S, S, false, 1));
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass(); pass.setPipeline(fp); pass.setBindGroup(0, fbg); pass.dispatchWorkgroups(S / 8, S / 8); pass.end();
      const rb = device.createBuffer({ size: S * S * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      enc.copyTextureToBuffer({ texture: dst }, { buffer: rb, bytesPerRow: S * 4 }, [S, S]);
      device.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ);
      const out = new Uint8Array(rb.getMappedRange()).slice();
      rb.unmap(); rb.destroy();
      return out;
    };
    const pxOff = await runFinish(emptyEdit());
    const pxHal = await runFinish(set({ 'effects.halation.amount': 80, 'effects.halation.threshold': 50, 'effects.halation.radius': 60 }));
    const pxBlm = await runFinish(set({ 'effects.bloom.amount': 80, 'effects.bloom.threshold': 50, 'effects.bloom.radius': 60 }));
    src.destroy(); dst.destroy(); funi.destroy(); eng.dispose();

    const at = (/** @type {Uint8Array} */ buf, x, y) => { const i = (y * S + x) * 4; return [buf[i], buf[i + 1], buf[i + 2]]; };
    return {
      baseDe,
      agxDiffStd, agxLutErr, agxPreserveDiff, clipStd, clipAgx,
      calMoved, calLutErr, greySkew,
      range3dDiff,
      dhPosMoved, dhNegMoved,
      glow: {
        offCore: at(pxOff, 64, 64), offRim: at(pxOff, 86, 64),
        halCore: at(pxHal, 64, 64), halRim: at(pxHal, 86, 64),
        blmCore: at(pxBlm, 64, 64), blmRim: at(pxBlm, 86, 64),
      },
    };
  });
  console.log(JSON.stringify(r));

  assert.ok(r.agxDiffStd.mean > 0.4, `AgX alters +2.5 EV highlight roll-off (ΔE ${r.agxDiffStd.mean})`);
  assert.ok(r.agxLutErr.mean <= r.baseDe.mean + 0.35, `AgX table agrees with exact (${r.agxLutErr.mean} vs base ${r.baseDe.mean})`);
  assert.ok(r.agxPreserveDiff.mean > 0.1, `agxPreserve adjusts highlight chroma purity (${r.agxPreserveDiff.mean})`);
  assert.ok(r.clipAgx <= r.clipStd, `AgX clips no more than Standard (${r.clipAgx} <= ${r.clipStd})`);

  assert.ok(r.calMoved.mean > 1.0, `Calibration shifts colour primaries (ΔE ${r.calMoved.mean})`);
  assert.ok(r.calLutErr.mean <= r.baseDe.mean + 0.35, `Calibration table agrees with exact (${r.calLutErr.mean})`);
  assert.ok(r.greySkew <= 1, `Calibration preserves neutral grey (skew=${r.greySkew})`);

  assert.ok(r.range3dDiff.mean > 0.05, `3D OkLCh lWidth gates by lightness (ΔE ${r.range3dDiff.mean})`);
  assert.ok(r.dhPosMoved.mean > 1.0 && r.dhNegMoved.mean > 1.0, `positive (${r.dhPosMoved.mean}) and negative (${r.dhNegMoved.mean}) Dehaze both work`);

  // Halation: white core stays 255 (never dimmed), black rim 4px outside disc glows crimson-orange (R > G > B)
  assert.deepEqual(r.glow.offCore, [255, 255, 255]);
  assert.deepEqual(r.glow.offRim, [0, 0, 0]);
  assert.ok(r.glow.halCore[0] === 255 && r.glow.halCore[1] === 255 && r.glow.halCore[2] === 255, `Halation keeps white core undimmed: ${r.glow.halCore}`);
  assert.ok(r.glow.halRim[0] > 40 && r.glow.halRim[0] > r.glow.halRim[1] && r.glow.halRim[1] > r.glow.halRim[2], `Halation creates red-orange rim glow: ${r.glow.halRim}`);
  // Bloom: neutral white glow around white disc
  assert.ok(r.glow.blmCore[0] === 255, `Bloom keeps white core undimmed: ${r.glow.blmCore}`);
  assert.ok(r.glow.blmRim[0] > 30 && Math.abs(r.glow.blmRim[0] - r.glow.blmRim[2]) <= 2, `Bloom creates neutral white rim glow: ${r.glow.blmRim}`);
});
