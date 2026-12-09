// Project Apex V4 WebGPU browser test: proves GPU DPI weight blender (net-delta.js) matches exact CPU
// `W_base + xd * (int8 * scale)` AND full 3-scale Winograd F(2x2, 3x3) U-Net + NoiseAwareSCA +
// OutlierSafePhaseBankHead (net-wino-v4.js) matches an exact f32 CPU reference on synthetic V4 weights
// (including Huber outlier impulse damping, native +1 EV clip_flag highlight synthesis, and XD 0%->100%).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (WebGPU software GPU)', timeout: 300_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.error('pageerror:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

test('GPU DPI weight blender & full 3-scale Apex V4 Winograd U-Net match exact CPU reference', opts, async () => {
  const res = await page.evaluate(async () => {
    const { createDeltaBlender, blendWeightsCpu, inspectV4Arch } = await import('/lab/engine/net-delta.js');
    const { createApexV4Runner, CFA_V4 } = await import('/lab/engine/net-wino-v4.js');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No WebGPU adapter');
    const device = await adapter.requestDevice();

    // Build compact valid ApexStudentUNet bundle (every architectural path active!)
    const cfg = { c1: 8, c2: 8, c3: 12, enc1N: 1, enc2N: 1, mid3N: 1, dec2N: 1, dec1N: 1, headHidden: 8 };
    const scaMid = 4;
    const specs = [
      ['stem.conv3.weight', [cfg.c1, 32, 3, 3]], ['stem.conv3.bias', [cfg.c1]],
      ['enc1.0.conv.conv3.weight', [cfg.c1, cfg.c1, 3, 3]], ['enc1.0.conv.conv3.bias', [cfg.c1]],
      ['down1.conv3.weight', [cfg.c2, cfg.c1, 3, 3]], ['down1.conv3.bias', [cfg.c2]],
      ['enc2.0.conv.conv3.weight', [cfg.c2, cfg.c2, 3, 3]], ['enc2.0.conv.conv3.bias', [cfg.c2]],
      ['down2.conv3.weight', [cfg.c3, cfg.c2, 3, 3]], ['down2.conv3.bias', [cfg.c3]],
      ['mid3.0.conv.conv3.weight', [cfg.c3, cfg.c3, 3, 3]], ['mid3.0.conv.conv3.bias', [cfg.c3]],
      ['mid_sca.fc1.weight', [scaMid, cfg.c3 + 1]], ['mid_sca.fc1.bias', [scaMid]],
      ['mid_sca.fc2.weight', [cfg.c3, scaMid]], ['mid_sca.fc2.bias', [cfg.c3]],
      ['up2_fuse.conv3.weight', [cfg.c2, cfg.c3 + cfg.c2, 3, 3]], ['up2_fuse.conv3.bias', [cfg.c2]],
      ['dec2.0.conv.conv3.weight', [cfg.c2, cfg.c2, 3, 3]], ['dec2.0.conv.conv3.bias', [cfg.c2]],
      ['up1_fuse.conv3.weight', [cfg.c1, cfg.c2 + cfg.c1, 3, 3]], ['up1_fuse.conv3.bias', [cfg.c1]],
      ['dec1.0.conv.conv3.weight', [cfg.c1, cfg.c1, 3, 3]], ['dec1.0.conv.conv3.bias', [cfg.c1]],
      ['to_up.conv3.weight', [54, cfg.c1, 3, 3]], ['to_up.conv3.bias', [54]],
      ['head.w0', [36, cfg.headHidden, 8, 3, 3]], ['head.b0', [36, cfg.headHidden]],
      ['head.w1', [3, cfg.headHidden, 1, 1]], ['head.b1', [3]],
    ];
    let s = 20261209 >>> 0;
    const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
    let off = 0;
    const tensors = [], dTensors = [];
    for (const [name, shape] of specs) {
      const numel = shape.reduce((a, b) => a * b, 1);
      tensors.push({ name, shape, offset: off, numel });
      dTensors.push({ name, shape, offset: off, numel, scale: 0.001 });
      off += numel;
    }
    const base = new Float32Array(off), delta = new Int8Array(off);
    for (let i = 0; i < off; i++) { base[i] = (rnd() - 0.5) * 0.08; delta[i] = Math.round((rnd() - 0.5) * 200); }
    const manifest = { format: 'thunderhead-apex-v4', kind: 'f32', total_params: off, weights_bytes: off * 4, tensors };
    const deltaManifest = { format: 'thunderhead-apex-v4-xd-delta-int8', total_params: off, delta_bytes: off, tensors: dTensors };

    // 1. Verify GPU DPI blender matches CPU across xd = 0, 0.5, 1.0
    const readBuf = async (buf, bytes) => {
      const st = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(buf, 0, st, 0, bytes); device.queue.submit([enc.finish()]);
      await st.mapAsync(GPUMapMode.READ); const out = new Float32Array(st.getMappedRange().slice(0)); st.unmap(); st.destroy(); return out;
    };
    const blender = await createDeltaBlender(device, manifest, base.buffer, deltaManifest, delta.buffer);
    let blendWorst = 0;
    for (const xd of [0, 0.5, 1.0]) {
      blender.blend(xd);
      const got = await readBuf(blender.effBuf, off * 4), want = blendWeightsCpu(base, delta, deltaManifest, xd);
      for (let i = 0; i < off; i++) blendWorst = Math.max(blendWorst, Math.abs(got[i] - want[i]));
    }
    blender.destroy();

    // 2. Exact pure-JS f32 CPU reference of ApexStudentUNet
    const W = 48, H = 48;
    const cpuForward = (eff, mos, sig, clp) => {
      const arch = inspectV4Arch(manifest);
      const getT = (n) => { const t = arch.byName.get(n); return eff.subarray(t.offset, t.offset + t.numel); };
      const lrelu = (x) => x.map((v) => (v > 0 ? v : v * 0.1));
      const conv3 = (x, ci, h, w, name) => {
        const wt = getT(`${name}.conv3.weight`), bt = getT(`${name}.conv3.bias`), co = bt.length;
        const out = new Float32Array(co * h * w);
        for (let oc = 0; oc < co; oc++) for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
          let acc = bt[oc];
          for (let ic = 0; ic < ci; ic++) for (let dy = -1; dy <= 1; dy++) {
            const iy = y + dy; if (iy < 0 || iy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const ix = xx + dx; if (ix < 0 || ix >= w) continue;
              acc += x[(ic * h + iy) * w + ix] * wt[((oc * ci + ic) * 3 + dy + 1) * 3 + dx + 1];
            }
          }
          out[(oc * h + y) * w + xx] = acc;
        }
        return out;
      };
      const add = (a, b) => a.map((v, i) => v + b[i]);
      const pool2 = (x, c, h, w) => {
        const h2 = h >> 1, w2 = w >> 1, out = new Float32Array(c * h2 * w2);
        for (let ch = 0; ch < c; ch++) for (let y = 0; y < h2; y++) for (let xx = 0; xx < w2; xx++) {
          const b0 = ch * h * w;
          out[(ch * h2 + y) * w2 + xx] = 0.25 * (x[b0 + (2 * y) * w + 2 * xx] + x[b0 + (2 * y) * w + 2 * xx + 1] + x[b0 + (2 * y + 1) * w + 2 * xx] + x[b0 + (2 * y + 1) * w + 2 * xx + 1]);
        }
        return out;
      };
      const up2 = (x, c, sh, sw, dh, dw) => {
        const out = new Float32Array(c * dh * dw);
        for (let ch = 0; ch < c; ch++) for (let y = 0; y < dh; y++) {
          const fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * sh / dh - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
          for (let xx = 0; xx < dw; xx++) {
            const fx = Math.max(0, Math.min(sw - 1, (xx + 0.5) * sw / dw - 0.5)), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
            const b0 = ch * sh * sw;
            const a = x[b0 + y0 * sw + x0] * (1 - tx) + x[b0 + y0 * sw + x1] * tx;
            const b = x[b0 + y1 * sw + x0] * (1 - tx) + x[b0 + y1 * sw + x1] * tx;
            out[(ch * dh + y) * dw + xx] = a * (1 - ty) + b * ty;
          }
        }
        return out;
      };
      const cat = (a, b) => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

      // prep_xtrans_v4 (32, H/3, W/3): 13 color-aligned mos + parity m6 + 9 sig + 9 clp
      const h1 = H / 3, w1 = W / 3, h2 = h1 / 2, w2 = w1 / 2, h3 = h2 / 2, w3 = w2 / 2;
      const p32 = new Float32Array(32 * h1 * w1);
      for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) {
        const m6 = (x & 1) ^ (y & 1), m9 = 1 - m6, p = y * w1 + x;
        const m = (dy, dx) => mos[(3 * y + dy) * W + 3 * x + dx];
        const ch = [
          m(0, 0), m(0, 1), m(0, 2) * m9, m(0, 2) * m6,
          m(1, 0), m(1, 1), m(1, 2) * m6, m(1, 2) * m9,
          m(2, 0) * m6, m(2, 0) * m9, m(2, 1) * m9, m(2, 1) * m6,
          m(2, 2), m6,
        ];
        for (let c = 0; c < 14; c++) p32[c * h1 * w1 + p] = ch[c];
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
          const k = dy * 3 + dx, si = (3 * y + dy) * W + 3 * x + dx;
          p32[(14 + k) * h1 * w1 + p] = sig[si]; p32[(23 + k) * h1 * w1 + p] = clp[si];
        }
      }
      let x1 = conv3(p32, 32, h1, w1, 'stem');
      x1 = add(x1, conv3(lrelu(x1), cfg.c1, h1, w1, 'enc1.0.conv'));
      let x2 = conv3(pool2(lrelu(x1), cfg.c1, h1, w1), cfg.c1, h2, w2, 'down1');
      x2 = add(x2, conv3(lrelu(x2), cfg.c2, h2, w2, 'enc2.0.conv'));
      let x3 = conv3(pool2(lrelu(x2), cfg.c2, h2, w2), cfg.c2, h3, w3, 'down2');
      x3 = add(x3, conv3(lrelu(x3), cfg.c3, h3, w3, 'mid3.0.conv'));
      // NoiseAwareSCA
      const desc = new Float32Array(cfg.c3 + 1);
      for (let c = 0; c < cfg.c3; c++) { let sm = 0; for (let i = 0; i < h3 * w3; i++) sm += x3[c * h3 * w3 + i]; desc[c] = sm / (h3 * w3); }
      let sMean = 0; for (let i = 0; i < W * H; i++) sMean += sig[i]; desc[cfg.c3] = Math.log(1 + (sMean / (W * H)) * 100);
      const sw1 = getT('mid_sca.fc1.weight'), sb1 = getT('mid_sca.fc1.bias'), sw2 = getT('mid_sca.fc2.weight'), sb2 = getT('mid_sca.fc2.bias');
      const hid = new Float32Array(scaMid);
      for (let m = 0; m < scaMid; m++) { let v = sb1[m]; for (let k = 0; k < cfg.c3 + 1; k++) v += sw1[m * (cfg.c3 + 1) + k] * desc[k]; hid[m] = v > 0 ? v : v * 0.1; }
      for (let c = 0; c < cfg.c3; c++) { let v = sb2[c]; for (let m = 0; m < scaMid; m++) v += sw2[c * scaMid + m] * hid[m]; const g = 2 / (1 + Math.exp(-v)); for (let i = 0; i < h3 * w3; i++) x3[c * h3 * w3 + i] *= g; }

      let d2 = conv3(cat(up2(lrelu(x3), cfg.c3, h3, w3, h2, w2), lrelu(x2)), cfg.c3 + cfg.c2, h2, w2, 'up2_fuse');
      d2 = add(d2, conv3(lrelu(d2), cfg.c2, h2, w2, 'dec2.0.conv'));
      let d1 = conv3(cat(up2(lrelu(d2), cfg.c2, h2, w2, h1, w1), lrelu(x1)), cfg.c2 + cfg.c1, h1, w1, 'up1_fuse');
      d1 = add(d1, conv3(lrelu(d1), cfg.c1, h1, w1, 'dec1.0.conv'));
      const up54 = conv3(lrelu(d1), cfg.c1, h1, w1, 'to_up');
      const up6 = new Float32Array(6 * W * H);
      for (let oc = 0; oc < 54; oc++) {
        const ch = Math.floor(oc / 9), sub = oc % 9, dy = Math.floor(sub / 3), dx = sub % 3;
        for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) up6[(ch * H + 3 * y + dy) * W + 3 * x + dx] = up54[(oc * h1 + y) * w1 + x];
      }
      // OutlierSafePhaseBankHead
      const upC = new Float32Array(W * H), mosSafe = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) upC[y * W + x] = up6[(CFA_V4[(y % 6) * 6 + (x % 6)] * H + y) * W + x];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let lo = Infinity, hi = -Infinity;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = upC[Math.max(0, Math.min(H - 1, y + dy)) * W + Math.max(0, Math.min(W - 1, x + dx))];
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
        const i = y * W + x, uc = upC[i], sg = sig[i], deltaV = mos[i] - uc;
        const thresh = 5 * sg + 1.5 * (hi - lo) + 0.02;
        const damp = 1 / (1 + Math.max(Math.abs(deltaV) - thresh, 0) / (2.5 * Math.max(sg, 0.004)));
        mosSafe[i] = (uc + deltaV * damp) * (1 - clp[i]) + uc * clp[i];
      }
      const w0 = getT('head.w0'), b0 = getT('head.b0'), hw1 = getT('head.w1'), b1 = getT('head.b1');
      const out = new Float32Array(3 * W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const bank = (y % 6) * 6 + (x % 6), px = y * W + x;
        let r0 = up6[px] + b1[0], r1 = up6[W * H + px] + b1[1], r2 = up6[2 * W * H + px] + b1[2];
        for (let h = 0; h < cfg.headHidden; h++) {
          let acc = b0[bank * cfg.headHidden + h];
          const hw = (bank * cfg.headHidden + h) * 72;
          for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            const yy = Math.max(0, Math.min(H - 1, y + dy - 1)), xx = Math.max(0, Math.min(W - 1, x + dx - 1)), idx = yy * W + xx, k = dy * 3 + dx;
            for (let c = 0; c < 6; c++) acc += up6[c * W * H + idx] * w0[hw + c * 9 + k];
            acc += mosSafe[idx] * w0[hw + 54 + k] + sig[idx] * w0[hw + 63 + k];
          }
          const act = acc > 0 ? acc : acc * 0.1;
          r0 += act * hw1[h]; r1 += act * hw1[cfg.headHidden + h]; r2 += act * hw1[2 * cfg.headHidden + h];
        }
        out[px] = r0; out[W * H + px] = r1; out[2 * W * H + px] = r2;
      }
      return out;
    };

    // 3. Run GPU Apex V4 runner at xd = 0.0 and xd = 1.0 (with +30σ hot-pixel spike + clipped highlight!)
    const mos = new Float32Array(W * H), sig = new Float32Array(W * H), clp = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { mos[i] = 0.2 + 0.5 * rnd(); sig[i] = 0.015; clp[i] = i < W * 6 ? 1.0 : 0.0; }
    mos[24 * W + 24] = 8.5; // +500σ isolated hot-pixel spike (must be cleanly Huber-clamped!)
    const runner = await createApexV4Runner(device, manifest, base.buffer, { deltaManifest, deltaBin: delta.buffer, win: W, f16: false });
    const mkIn = (arr) => { const b = device.createBuffer({ size: arr.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, arr); return b; };
    const io = {
      mos: mkIn(mos), sig: mkIn(sig), clp: mkIn(clp),
      out: device.createBuffer({ size: 3 * W * H * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
      valid: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    };
    device.queue.writeBuffer(io.valid, 0, new Uint32Array([H, W, 0, 0]));
    const built = runner.buildPasses(io, W, H);
    const runAt = async (xd) => {
      runner.setXd(xd);
      const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
      for (const [p, bg, x, y, z] of built.passes) { pass.setPipeline(p); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(x, y, z); }
      pass.end(); device.queue.submit([enc.finish()]);
      return readBuf(io.out, 3 * W * H * 4);
    };
    const gpu0 = await runAt(0), cpu0 = cpuForward(blendWeightsCpu(base, delta, deltaManifest, 0), mos, sig, clp);
    const gpu1 = await runAt(1), cpu1 = cpuForward(blendWeightsCpu(base, delta, deltaManifest, 1), mos, sig, clp);
    let err0 = 0, err1 = 0, xdDiff = 0;
    for (let i = 0; i < gpu0.length; i++) {
      err0 = Math.max(err0, Math.abs(gpu0[i] - cpu0[i]));
      err1 = Math.max(err1, Math.abs(gpu1[i] - cpu1[i]));
      xdDiff = Math.max(xdDiff, Math.abs(gpu1[i] - gpu0[i]));
    }
    const spikePx = Math.max(Math.abs(gpu0[24 * W + 24]), Math.abs(gpu0[W * H + 24 * W + 24]), Math.abs(gpu0[2 * W * H + 24 * W + 24]));
    built.destroy(); runner.destroy();
    for (const b of Object.values(io)) b.destroy();
    return { blendWorst, err0, err1, xdDiff, spikePx };
  });
  console.log('Apex V4 WebGPU verification:', res);
  assert.ok(res.blendWorst < 1e-5, `GPU DPI blend mismatch: ${res.blendWorst}`);
  assert.ok(res.err0 < 1e-3, `GPU vs CPU Apex V4 (xd=0) mismatch: ${res.err0}`);
  assert.ok(res.err1 < 1e-3, `GPU vs CPU Apex V4 (xd=1) mismatch: ${res.err1}`);
  assert.ok(res.xdDiff > 1e-4, `XD 0->1 slider had no effect: ${res.xdDiff}`);
  assert.ok(res.spikePx < 1.5, `Hot-pixel impulse blew up output: ${res.spikePx}`);
});
