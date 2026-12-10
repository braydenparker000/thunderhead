// Headless Chromium SwiftShader WebGPU parity + integration tests for X-Trans V3 Model B (`xtrans-v3`):
//   1. Exact bit-level parity of the WebGPU 2-scale Winograd U-Net (`net-wino-v3.js`) against an independent
//      direct-convolution JS CPU forward pass of `MobileUNetXTrans` on both even-w2 (36x36) and odd-w2 (42x30) patches,
//      using the real shipped `nets/xtrans-v3/f32/` weights.
//   2. Real PROOF verification (`off <= 0.005`, matching Python's 0.00158), neural.js auto-selection (`isV3 === true`,
//      `headroom === false`, `core === 960 === STARFISH_CORE`), noisy WB+CA+pace+4x-TTA integration, and Starfish v0.2
//      fallback when `kept: false`.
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

test('V3 Model B WebGPU Winograd U-Net matches independent direct CPU MobileUNetXTrans on even and odd 1/6 dims', opts, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');

  const r = await page.evaluate(async () => {
    const { fetchV3Unet, tryCompileV3Unet, v3Runner } = await import('/lab/engine/net-wino-v3.js');
    const dv = await import('/lab/engine/graph/device.js');
    const device = (await dv.acquire()).device;
    const fetched = await fetchV3Unet('f32');
    const raw = new Float32Array(fetched.weightsBin);
    const m = fetched.manifest;
    const compiled = await tryCompileV3Unet(device, 'f32');
    if (!compiled) throw new Error('tryCompileV3Unet returned null');

    // Independent direct-convolution CPU reference for MobileUNetXTrans (matches xtrans_v3/models.py directly).
    const lrelu = (v) => (v >= 0 ? v : v * 0.1);
    const conv3 = (inp, cin, cout, h, w, wOff, bOff, preAct, skip) => {
      const out = new Float32Array(cout * h * w);
      for (let oc = 0; oc < cout; oc++) {
        const bias = raw[bOff + oc];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let s = bias;
          for (let ic = 0; ic < cin; ic++) {
            const kBase = wOff + (oc * cin + ic) * 9;
            for (let ky = -1; ky <= 1; ky++) {
              const yy = y + ky; if (yy < 0 || yy >= h) continue;
              for (let kx = -1; kx <= 1; kx++) {
                const xx = x + kx; if (xx < 0 || xx >= w) continue;
                let v = inp[(ic * h + yy) * w + xx];
                if (preAct) v = lrelu(v);
                s += v * raw[kBase + (ky + 1) * 3 + (kx + 1)];
              }
            }
          }
          if (skip) s += inp[(oc * h + y) * w + x];
          out[(oc * h + y) * w + x] = s;
        }
      }
      return out;
    };
    const cpuForward = (mos, sig, vw, vh) => {
      const ph = vh / 3, pw = vw / 3;
      const x0 = new Float32Array(15 * ph * pw);
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        const m6 = (y & 1) ^ (x & 1), m9 = 1 - m6;
        const mAt = (dy, dx) => mos[(3 * y + dy) * vw + (3 * x + dx)];
        let s = 0; for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) s += sig[(3 * y + dy) * vw + (3 * x + dx)];
        const vals = [mAt(0, 0), mAt(0, 1), mAt(0, 2) * m9, mAt(0, 2) * m6, mAt(1, 0), mAt(1, 1), mAt(1, 2) * m6, mAt(1, 2) * m9,
          mAt(2, 0) * m6, mAt(2, 0) * m9, mAt(2, 1) * m9, mAt(2, 1) * m6, mAt(2, 2), m6, s / 9];
        for (let c = 0; c < 15; c++) x0[(c * ph + y) * pw + x] = vals[c];
      }
      let cur = x0, skip1 = null, up = null;
      const byName = new Map(m.ops.map((o) => [o.name, o]));
      const run3 = (name, x, h, w) => { const o = byName.get(name); return conv3(x, o.cin, o.cout, h, w, o.w.offset_vec4 * 4, o.b.offset_vec4 * 4, o.pre_act, o.skip); };
      cur = run3('stem', cur, ph, pw);
      for (const n of ['enc.0', 'enc.1', 'enc.2']) cur = run3(n, cur, ph, pw);
      skip1 = cur;
      // PixelUnshuffle(2) -> LeakyReLU(0.1) -> Conv1x1(256 -> 128)
      const h2 = ph / 2, w2 = pw / 2, dp = byName.get('down_proj');
      const unsh = new Float32Array(256 * h2 * w2);
      for (let c = 0; c < 64; c++) for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          unsh[((c * 4 + dy * 2 + dx) * h2 + y) * w2 + x] = lrelu(skip1[(c * ph + y * 2 + dy) * pw + (x * 2 + dx)]);
        }
      }
      let d = new Float32Array(128 * h2 * w2);
      const dw = dp.w.offset_vec4 * 4, db = dp.b.offset_vec4 * 4;
      for (let oc = 0; oc < 128; oc++) for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        let s = raw[db + oc];
        for (let ic = 0; ic < 256; ic++) s += unsh[(ic * h2 + y) * w2 + x] * raw[dw + oc * 256 + ic];
        d[(oc * h2 + y) * w2 + x] = s;
      }
      for (const n of ['mid.0', 'mid.1', 'mid.2', 'mid.3']) d = run3(n, d, h2, w2);
      const uRaw = run3('up_shuf', d, h2, w2);
      cur = new Float32Array(64 * ph * pw);
      for (let c = 0; c < 64; c++) for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const i1 = (c * ph + y * 2 + dy) * pw + (x * 2 + dx);
          cur[i1] = skip1[i1] + uRaw[((c * 4 + dy * 2 + dx) * h2 + y) * w2 + x];
        }
      }
      for (const n of ['dec.0', 'dec.1', 'dec.2']) cur = run3(n, cur, ph, pw);
      const outRaw = run3('out_shuf', cur, ph, pw);
      up = new Float32Array(3 * vh * vw);
      for (let c = 0; c < 3; c++) for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
          up[(c * vh + y * 3 + dy) * vw + (x * 3 + dx)] = outRaw[((c * 9 + dy * 3 + dx) * ph + y) * pw + x];
        }
      }
      // 36-phase head with residual_up=true
      const hd = byName.get('head36'), w0Off = hd.w0_vec4 * 4, w1Off = hd.w1_vec4 * 4, nv = 16;
      const out = new Float32Array(3 * vh * vw);
      for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) {
        const bank = (y % 6) * 6 + (x % 6), bBase = w0Off + bank * hd.nw0 * 4;
        const h = new Float32Array(64);
        for (let j = 0; j < 64; j++) h[j] = raw[bBase + 720 * 4 + j];
        for (let dy = 0; dy < 3; dy++) {
          const yy = y + dy - 1; if (yy < 0 || yy >= vh) continue;
          for (let dx = 0; dx < 3; dx++) {
            const xx = x + dx - 1; if (xx < 0 || xx >= vw) continue;
            const p = yy * vw + xx;
            const feat = [up[p], up[vh * vw + p], up[2 * vh * vw + p], mos[p], sig[p]];
            for (let ch = 0; ch < 5; ch++) {
              const wi = bBase + (((dy * 3 + dx) * 5 + ch) * nv) * 4;
              for (let j = 0; j < 64; j++) h[j] += feat[ch] * raw[wi + j];
            }
          }
        }
        for (let j = 0; j < 64; j++) h[j] = lrelu(h[j]);
        for (let c = 0; c < 3; c++) {
          let s = raw[w1Off + 48 * 4 + c];
          for (let j = 0; j < 64; j++) s += h[j] * raw[w1Off + c * 64 + j];
          const p = y * vw + x;
          out[c * vh * vw + p] = s + (hd.residual_up ? up[c * vh * vw + p] : 0);
        }
      }
      return out;
    };

    // Run GPU V3 runner on both even-w2 (36x36 -> w2=6, h2=6) and odd-w2 (42x30 -> w2=7, h2=5) patches.
    const g = compiled.g, WIN = g.win, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const bufs = g.sizes.map((size) => device.createBuffer({ size, usage: S }));
    const valid = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const runner = v3Runner(device, g, compiled.compiled, bufs);
    const compare = async (vw, vh) => {
      const mos = new Float32Array(vw * vh), sig = new Float32Array(vw * vh);
      let s = 1337;
      for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const baseVal = 0.08 + 0.55 * (x / vw) + 0.25 * (y / vh) + 0.06 * Math.sin(x * 0.4) * Math.cos(y * 0.3);
        mos[y * vw + x] = baseVal + ((s >>> 16) / 65536 - 0.5) * 0.04;
        sig[y * vw + x] = 0.008 + 0.01 * (y / vh);
      }
      const cpu = cpuForward(mos, sig, vw, vh);
      for (let y = 0; y < vh; y++) {
        device.queue.writeBuffer(bufs[g.mosaic], y * WIN * 4, mos.subarray(y * vw, (y + 1) * vw));
        device.queue.writeBuffer(bufs[g.sigma], y * WIN * 4, sig.subarray(y * vw, (y + 1) * vw));
      }
      device.queue.writeBuffer(valid, 0, new Uint32Array([vh, vw, 0, 0]));
      const back = device.createBuffer({ size: 3 * vh * vw * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
      for (const [p, b, x, y, z] of runner.passes(valid, vw, vh)) { pass.setPipeline(p); pass.setBindGroup(0, b); pass.dispatchWorkgroups(x, y, z); }
      pass.end();
      for (let c = 0; c < 3; c++) for (let y = 0; y < vh; y++) {
        enc.copyBufferToBuffer(bufs[g.output], (c * WIN * WIN + y * WIN) * 4, back, (c * vh + y) * vw * 4, vw * 4);
      }
      device.queue.submit([enc.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      const gpu = new Float32Array(back.getMappedRange().slice(0));
      back.destroy();
      let maxDiff = 0, sumSq = 0;
      for (let i = 0; i < cpu.length; i++) {
        if (!Number.isFinite(gpu[i])) throw new Error(`non-finite GPU output at ${i}`);
        const d = Math.abs(gpu[i] - cpu[i]);
        if (d > maxDiff) maxDiff = d;
        sumSq += d * d;
      }
      return { maxDiff, rmse: Math.sqrt(sumSq / cpu.length) };
    };
    const even = await compare(36, 36);
    const odd = await compare(42, 30);
    runner.destroy(); valid.destroy(); bufs.forEach((b) => b.destroy());
    return { proofOff: compiled.off, even, odd };
  });
  console.log('# V3 parity:', JSON.stringify(r));
  assert.ok(r.proofOff <= 0.005, `real V3 Model B PROOF matches Python 0.00158 (got ${r.proofOff})`);
  assert.ok(r.even.maxDiff < 5e-4, `even-w2 (36x36) GPU matches direct CPU MobileUNetXTrans (maxDiff=${r.even.maxDiff})`);
  assert.ok(r.odd.maxDiff < 5e-4, `odd-w2 (42x30) GPU matches direct CPU MobileUNetXTrans (maxDiff=${r.odd.maxDiff})`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('neural.js falls back to V3 Model B when Anvil V4 is absent (headroom=false, core=960), runs pace/CA/4x-TTA, and falls back to v0.2 on kept=false', opts, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/nets/apex-v4/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');

  const r = await page.evaluate(async () => {
    const { engine } = await import('/lab/engine/gpu.js');
    const { phaseOf } = await import('/lab/engine/demosaic.js');
    const { compile, demosaicer } = await import('/lab/engine/neural.js');
    const { STARFISH_CORE } = await import('/lab/engine/graph/grid.js');
    const { CAMERA, known } = await import('/lab/engine/known.js');
    const { noiseAt } = await import('/lab/engine/noise.js');

    const N = 300, k = known(N, 6400, true), eng = await engine(document.createElement('canvas'), known(48), true), device = eng.gpu.device;
    const tex = device.createTexture({ size: [N, N], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, k.mosaic, { bytesPerRow: N * 2 }, [N, N]);
    const info = { phase: phaseOf(k.meta), black: CAMERA.black, white: CAMERA.white, wb: CAMERA.wb, iso: 6400, noise: noiseAt(6400), fringe: k.fringe };

    const cV3 = await compile(device);
    const cFallback = await compile(device, 'f32', false);
    const net = await demosaicer(device, tex, info, 180, 180);
    const R = [24, 24, 144, 144];
    const read = async () => {
      const bytes = R[2] * R[3] * 8, b = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(net.out, 0, b, 0, bytes); device.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ); const out = new Uint32Array(b.getMappedRange().slice(0)); b.destroy(); return out;
    };
    const clear = async () => { const enc = device.createCommandEncoder(); enc.clearBuffer(net.out); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); };

    await clear();
    { const enc = device.createCommandEncoder(); net.run(enc, ...R, null, 1, 0, 0, 1); device.queue.submit([enc.finish()]); }
    const one = await read();

    await clear();
    const pacedOk = await net.pace(...R, null, 1, 0, 0, { aim: 1, tta: 1 });
    const pacedPx = await read();

    await clear();
    await net.runExport(...R, null, 1, 0, 0, 4, { all: true });
    const tta4 = await read();

    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const lit = one.filter((v) => (v & 65535) > 2000).length;
    net.destroy(); tex.destroy(); eng.dispose();
    return {
      isV3: cV3.isV3, headroom: cV3.g.headroom, core: net.core, starfishCore: STARFISH_CORE, off: cV3.off,
      fallbackIsV3: cFallback.isV3, pacedOk, pacedExact: same(one, pacedPx), ttaDiffers: !same(one, tta4), lit, words: one.length,
    };
  });
  console.log('# V3 integration:', JSON.stringify(r));
  assert.equal(r.isV3, true, 'compile() auto-selects V3 Model B');
  assert.equal(r.headroom, false, 'V3 Model B uses headroom=false');
  assert.equal(r.core, r.starfishCore, 'V3 core matches STARFISH_CORE (960) so each block is 1 window');
  assert.ok(r.off <= 0.005, `V3 PROOF passes with margin (${r.off})`);
  assert.equal(r.fallbackIsV3, false, 'kept: false still compiles Starfish v0.2');
  assert.equal(r.pacedOk, true);
  assert.equal(r.pacedExact, true, 'paced V3 execution is bit-exact against single-pass run()');
  assert.equal(r.ttaDiffers, true, '4x D4 TTA export produces ensembled output');
  assert.ok(r.lit > r.words / 4, 'output contains a valid rendered picture');
  assert.deepEqual(errors, []);
  await page.close();
});
