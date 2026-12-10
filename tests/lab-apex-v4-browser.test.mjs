// Project Apex V4 WebGPU browser test: proves GPU DPI weight blender (net-delta.js) matches exact CPU
// `W_base + xd * (int8 * scale)` AND full 3-scale Winograd F(2x2, 3x3) U-Net + NoiseAwareSCA +
// OutlierSafePhaseBankHead (net-wino-v4.js) matches an exact f32 CPU reference on BOTH V4.3 arch_version 2
// (PixelUnshuffle+1x1 down, Winograd+PixelShuffle+linear skip up, luminance-edge Huber guard, 4-chunk packed head)
// and V4.1 arch_version 1 across XD 0% -> 50% -> 100%, hot-pixel impulses, and clipped highlights.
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

for (const [label, archVersion, headHidden] of [
  ['Apex V4.3 (arch_version 2, PixelUnshuffle/Shuffle, luminance edge, 4-chunk head)', 2, 16],
  ['Apex V4.1 (arch_version 1 compat, 2-chunk head)', 1, 8],
]) {
  test(`${label}: GPU DPI blender & full 3-scale Winograd U-Net match exact CPU reference`, opts, async () => {
    const res = await page.evaluate(async ([ver, hid]) => {
      const { createDeltaBlender, blendWeightsCpu, inspectV4Arch } = await import('/lab/engine/net-delta.js');
      const { createApexV4Runner, CFA_V4 } = await import('/lab/engine/net-wino-v4.js');
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('No WebGPU adapter');
      const device = await adapter.requestDevice();

      const v2 = ver >= 2, cfg = { c1: 8, c2: 8, c3: 12, enc1N: 1, enc2N: 1, mid3N: 1, dec2N: 1, dec1N: 1, headHidden: hid }, scaMid = 4;
      const specs = [
        ['stem.conv3.weight', [cfg.c1, 32, 3, 3]], ['stem.conv3.bias', [cfg.c1]],
        ['enc1.0.conv.conv3.weight', [cfg.c1, cfg.c1, 3, 3]], ['enc1.0.conv.conv3.bias', [cfg.c1]],
        ...(v2 ? [['down1_proj.weight', [cfg.c2, cfg.c1 * 4, 1, 1]], ['down1_proj.bias', [cfg.c2]]] : [['down1.conv3.weight', [cfg.c2, cfg.c1, 3, 3]], ['down1.conv3.bias', [cfg.c2]]]),
        ['enc2.0.conv.conv3.weight', [cfg.c2, cfg.c2, 3, 3]], ['enc2.0.conv.conv3.bias', [cfg.c2]],
        ...(v2 ? [['down2_proj.weight', [cfg.c3, cfg.c2 * 4, 1, 1]], ['down2_proj.bias', [cfg.c3]]] : [['down2.conv3.weight', [cfg.c3, cfg.c2, 3, 3]], ['down2.conv3.bias', [cfg.c3]]]),
        ['mid3.0.conv.conv3.weight', [cfg.c3, cfg.c3, 3, 3]], ['mid3.0.conv.conv3.bias', [cfg.c3]],
        ['mid_sca.fc1.weight', [scaMid, cfg.c3 + 1]], ['mid_sca.fc1.bias', [scaMid]],
        ['mid_sca.fc2.weight', [cfg.c3, scaMid]], ['mid_sca.fc2.bias', [cfg.c3]],
        ...(v2 ? [['up2_shuf.conv3.weight', [cfg.c2 * 4, cfg.c3, 3, 3]], ['up2_shuf.conv3.bias', [cfg.c2 * 4]]] : [['up2_fuse.conv3.weight', [cfg.c2, cfg.c3 + cfg.c2, 3, 3]], ['up2_fuse.conv3.bias', [cfg.c2]]]),
        ['dec2.0.conv.conv3.weight', [cfg.c2, cfg.c2, 3, 3]], ['dec2.0.conv.conv3.bias', [cfg.c2]],
        ...(v2 ? [['up1_shuf.conv3.weight', [cfg.c1 * 4, cfg.c2, 3, 3]], ['up1_shuf.conv3.bias', [cfg.c1 * 4]]] : [['up1_fuse.conv3.weight', [cfg.c1, cfg.c2 + cfg.c1, 3, 3]], ['up1_fuse.conv3.bias', [cfg.c1]]]),
        ['dec1.0.conv.conv3.weight', [cfg.c1, cfg.c1, 3, 3]], ['dec1.0.conv.conv3.bias', [cfg.c1]],
        ['to_up.conv3.weight', [54, cfg.c1, 3, 3]], ['to_up.conv3.bias', [54]],
        ['head.w0', [36, cfg.headHidden, 8, 3, 3]], ['head.b0', [36, cfg.headHidden]],
        ['head.w1', [3, cfg.headHidden, 1, 1]], ['head.b1', [3]],
      ];
      let s = (20261209 + ver * 97) >>> 0;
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
      const manifest = {
        format: 'thunderhead-apex-v4',
        ...(v2 ? { arch_version: 2, down_op: 'pixel_unshuffle_1x1', up_op: 'wino_pixel_shuffle_add', head_edge_span: 'luminance' } : {}),
        kind: 'f32', total_params: off, weights_bytes: off * 4, tensors,
      };
      const deltaManifest = { format: 'thunderhead-apex-v4-xd-delta-int8', ...(v2 ? { arch_version: 2 } : {}), total_params: off, delta_bytes: off, tensors: dTensors };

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

      // Exact pure-JS f32 CPU reference matching PyTorch ApexStudentUNet (v1 & v2)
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
        const downUnshuf1x1 = (x, cIn, h, w, name) => {
          const wt = getT(`${name}.weight`), bt = getT(`${name}.bias`), co = bt.length, h2 = h >> 1, w2 = w >> 1, ci4x = cIn * 4;
          const out = new Float32Array(co * h2 * w2);
          for (let oc = 0; oc < co; oc++) for (let y = 0; y < h2; y++) for (let xx = 0; xx < w2; xx++) {
            let acc = bt[oc];
            for (let c = 0; c < cIn; c++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
              const v = x[(c * h + 2 * y + dy) * w + (2 * xx + dx)];
              acc += (v > 0 ? v : v * 0.1) * wt[oc * ci4x + c * 4 + dy * 2 + dx];
            }
            out[(oc * h2 + y) * w2 + xx] = acc;
          }
          return out;
        };
        const shuf2 = (u, cOut, h, w) => {
          const h2 = h * 2, w2 = w * 2, out = new Float32Array(cOut * h2 * w2);
          for (let oc = 0; oc < cOut; oc++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const ic = oc * 4 + dy * 2 + dx;
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(oc * h2 + 2 * y + dy) * w2 + 2 * x + dx] = u[(ic * h + y) * w + x];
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

        const h1 = H / 3, w1 = W / 3, h2 = h1 / 2, w2 = w1 / 2, h3 = h2 / 2, w3 = w2 / 2;
        const p32 = new Float32Array(32 * h1 * w1);
        for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) {
          const m6 = (x & 1) ^ (y & 1), m9 = 1 - m6, p = y * w1 + x;
          const m = (dy, dx) => mos[(3 * y + dy) * W + 3 * x + dx];
          const ch = [m(0, 0), m(0, 1), m(0, 2) * m9, m(0, 2) * m6, m(1, 0), m(1, 1), m(1, 2) * m6, m(1, 2) * m9, m(2, 0) * m6, m(2, 0) * m9, m(2, 1) * m9, m(2, 1) * m6, m(2, 2), m6];
          for (let c = 0; c < 14; c++) p32[c * h1 * w1 + p] = ch[c];
          for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            const k = dy * 3 + dx, si = (3 * y + dy) * W + 3 * x + dx;
            p32[(14 + k) * h1 * w1 + p] = sig[si]; p32[(23 + k) * h1 * w1 + p] = clp[si];
          }
        }
        let x1 = conv3(p32, 32, h1, w1, 'stem');
        x1 = add(x1, conv3(lrelu(x1), cfg.c1, h1, w1, 'enc1.0.conv'));
        let x2 = v2 ? downUnshuf1x1(x1, cfg.c1, h1, w1, 'down1_proj') : conv3(pool2(lrelu(x1), cfg.c1, h1, w1), cfg.c1, h2, w2, 'down1');
        x2 = add(x2, conv3(lrelu(x2), cfg.c2, h2, w2, 'enc2.0.conv'));
        let x3 = v2 ? downUnshuf1x1(x2, cfg.c2, h2, w2, 'down2_proj') : conv3(pool2(lrelu(x2), cfg.c2, h2, w2), cfg.c2, h3, w3, 'down2');
        x3 = add(x3, conv3(lrelu(x3), cfg.c3, h3, w3, 'mid3.0.conv'));
        const desc = new Float32Array(cfg.c3 + 1);
        for (let c = 0; c < cfg.c3; c++) { let sm = 0; for (let i = 0; i < h3 * w3; i++) sm += x3[c * h3 * w3 + i]; desc[c] = sm / (h3 * w3); }
        let sMean = 0; for (let i = 0; i < W * H; i++) sMean += sig[i]; desc[cfg.c3] = Math.log(1 + (sMean / (W * H)) * 100);
        const sw1 = getT('mid_sca.fc1.weight'), sb1 = getT('mid_sca.fc1.bias'), sw2 = getT('mid_sca.fc2.weight'), sb2 = getT('mid_sca.fc2.bias');
        const hidA = new Float32Array(scaMid);
        for (let m = 0; m < scaMid; m++) { let v = sb1[m]; for (let k = 0; k < cfg.c3 + 1; k++) v += sw1[m * (cfg.c3 + 1) + k] * desc[k]; hidA[m] = v > 0 ? v : v * 0.1; }
        for (let c = 0; c < cfg.c3; c++) { let v = sb2[c]; for (let m = 0; m < scaMid; m++) v += sw2[c * scaMid + m] * hidA[m]; const g = 2 / (1 + Math.exp(-v)); for (let i = 0; i < h3 * w3; i++) x3[c * h3 * w3 + i] *= g; }

        let d2 = v2 ? add(x2, shuf2(conv3(lrelu(x3), cfg.c3, h3, w3, 'up2_shuf'), cfg.c2, h3, w3)) : conv3(cat(up2(lrelu(x3), cfg.c3, h3, w3, h2, w2), lrelu(x2)), cfg.c3 + cfg.c2, h2, w2, 'up2_fuse');
        d2 = add(d2, conv3(lrelu(d2), cfg.c2, h2, w2, 'dec2.0.conv'));
        let d1 = v2 ? add(x1, shuf2(conv3(lrelu(d2), cfg.c2, h2, w2, 'up1_shuf'), cfg.c1, h2, w2)) : conv3(cat(up2(lrelu(d2), cfg.c2, h2, w2, h1, w1), lrelu(x1)), cfg.c2 + cfg.c1, h1, w1, 'up1_fuse');
        d1 = add(d1, conv3(lrelu(d1), cfg.c1, h1, w1, 'dec1.0.conv'));
        const up54 = conv3(lrelu(d1), cfg.c1, h1, w1, 'to_up');
        const up6 = new Float32Array(6 * W * H);
        for (let oc = 0; oc < 54; oc++) {
          const ch = Math.floor(oc / 9), sub = oc % 9, dy = Math.floor(sub / 3), dx = sub % 3;
          for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) up6[(ch * H + 3 * y + dy) * W + 3 * x + dx] = up54[(oc * h1 + y) * w1 + x];
        }
        const upC = new Float32Array(W * H), edgeSrc = new Float32Array(W * H), mosSafe = new Float32Array(W * H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const px = y * W + x;
          upC[px] = up6[(CFA_V4[(y % 6) * 6 + (x % 6)] * H + y) * W + x];
          edgeSrc[px] = v2 ? 0.25 * up6[px] + 0.50 * up6[W * H + px] + 0.25 * up6[2 * W * H + px] : upC[px];
        }
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let lo = Infinity, hi = -Infinity;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const v = edgeSrc[Math.max(0, Math.min(H - 1, y + dy)) * W + Math.max(0, Math.min(W - 1, x + dx))];
            if (v < lo) lo = v; if (v > hi) hi = v;
          }
          const i = y * W + x, uc = upC[i], sg = sig[i], deltaV = mos[i] - uc;
          const thresh = v2 ? (4.5 * sg + 1.5 * (hi - lo) + 0.003) : (5 * sg + 1.5 * (hi - lo) + 0.02);
          const damp = 1 / (1 + Math.max(Math.abs(deltaV) - thresh, 0) / (v2 ? 2.0 * Math.max(sg, 0.002) : 2.5 * Math.max(sg, 0.004)));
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
      const gpu5 = await runAt(0.5), cpu5 = cpuForward(blendWeightsCpu(base, delta, deltaManifest, 0.5), mos, sig, clp);
      const gpu1 = await runAt(1), cpu1 = cpuForward(blendWeightsCpu(base, delta, deltaManifest, 1), mos, sig, clp);
      let err0 = 0, err5 = 0, err1 = 0, xdDiff = 0;
      for (let i = 0; i < gpu0.length; i++) {
        err0 = Math.max(err0, Math.abs(gpu0[i] - cpu0[i]));
        err5 = Math.max(err5, Math.abs(gpu5[i] - cpu5[i]));
        err1 = Math.max(err1, Math.abs(gpu1[i] - cpu1[i]));
        xdDiff = Math.max(xdDiff, Math.abs(gpu1[i] - gpu0[i]));
      }
      const spikePx = Math.max(Math.abs(gpu0[24 * W + 24]), Math.abs(gpu0[W * H + 24 * W + 24]), Math.abs(gpu0[2 * W * H + 24 * W + 24]));
      built.destroy(); runner.destroy();
      for (const b of Object.values(io)) b.destroy();
      return { ver, hid, blendWorst, err0, err5, err1, xdDiff, spikePx };
    }, [archVersion, headHidden]);
    console.log('Apex V4 WebGPU verification:', res);
    assert.ok(res.blendWorst < 1e-5, `GPU DPI blend mismatch: ${res.blendWorst}`);
    assert.ok(res.err0 < 1e-3, `GPU vs CPU Apex V4 (xd=0) mismatch: ${res.err0}`);
    assert.ok(res.err5 < 1e-3, `GPU vs CPU Apex V4 (xd=0.5) mismatch: ${res.err5}`);
    assert.ok(res.err1 < 1e-3, `GPU vs CPU Apex V4 (xd=1) mismatch: ${res.err1}`);
    assert.ok(res.xdDiff > 1e-4, `XD 0->1 slider had no effect: ${res.xdDiff}`);
    assert.ok(res.spikePx < 1.5, `Hot-pixel impulse blew up output: ${res.spikePx}`);
  });
}

test('Apex V4.3 (arch_version 2): non-12-multiple wrap6 padding, proofApexV4 96x96 grey slope, and flat-red luminance-edge clamp', opts, async () => {
  const res = await page.evaluate(async () => {
    const { createApexV4Runner, CFA_V4 } = await import('/lab/engine/net-wino-v4.js');
    const { proofApexV4 } = await import('/lab/engine/net-v4-bridge.js');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No WebGPU adapter');
    const device = await adapter.requestDevice();

    // Construct an exact positive-input identity V4.3 (arch_version 2) bundle:
    // stem copies the 9 3x3 mosaic values from prep_xtrans_v4 ch 0..12 into x1[0..8]; all other trunk weights = 0;
    // linear skip1 passes x1 directly to d1; to_up copies d1[0..8] to R, G, B 3x3 subpixels; head passes up_rgb through.
    const c1 = 12, c2 = 8, c3 = 12, scaMid = 4, hid = 16;
    const specs = [
      ['stem.conv3.weight', [c1, 32, 3, 3]], ['stem.conv3.bias', [c1]],
      ['enc1.0.conv.conv3.weight', [c1, c1, 3, 3]], ['enc1.0.conv.conv3.bias', [c1]],
      ['down1_proj.weight', [c2, c1 * 4, 1, 1]], ['down1_proj.bias', [c2]],
      ['enc2.0.conv.conv3.weight', [c2, c2, 3, 3]], ['enc2.0.conv.conv3.bias', [c2]],
      ['down2_proj.weight', [c3, c2 * 4, 1, 1]], ['down2_proj.bias', [c3]],
      ['mid3.0.conv.conv3.weight', [c3, c3, 3, 3]], ['mid3.0.conv.conv3.bias', [c3]],
      ['mid_sca.fc1.weight', [scaMid, c3 + 1]], ['mid_sca.fc1.bias', [scaMid]],
      ['mid_sca.fc2.weight', [c3, scaMid]], ['mid_sca.fc2.bias', [c3]],
      ['up2_shuf.conv3.weight', [c2 * 4, c3, 3, 3]], ['up2_shuf.conv3.bias', [c2 * 4]],
      ['dec2.0.conv.conv3.weight', [c2, c2, 3, 3]], ['dec2.0.conv.conv3.bias', [c2]],
      ['up1_shuf.conv3.weight', [c1 * 4, c2, 3, 3]], ['up1_shuf.conv3.bias', [c1 * 4]],
      ['dec1.0.conv.conv3.weight', [c1, c1, 3, 3]], ['dec1.0.conv.conv3.bias', [c1]],
      ['to_up.conv3.weight', [54, c1, 3, 3]], ['to_up.conv3.bias', [54]],
      ['head.w0', [36, hid, 8, 3, 3]], ['head.b0', [36, hid]],
      ['head.w1', [3, hid, 1, 1]], ['head.b1', [3]],
    ];
    let off = 0;
    const tensors = [], byName = new Map();
    for (const [name, shape] of specs) {
      const numel = shape.reduce((a, b) => a * b, 1);
      const t = { name, shape, offset: off, numel };
      tensors.push(t); byName.set(name, t); off += numel;
    }
    const base = new Float32Array(off);
    const stemW = byName.get('stem.conv3.weight').offset;
    // Map prep_xtrans_v4 ch 0..12 back to the 9 raw mosaic sites [m00, m01, m02, m10, m11, m12, m20, m21, m22] at center tap (1,1)=4
    const map9 = [[0], [1], [2, 3], [4], [5], [6, 7], [8, 9], [10, 11], [12]];
    for (let k = 0; k < 9; k++) for (const ic of map9[k]) base[stemW + (k * 32 + ic) * 9 + 4] = 1;
    const toUpW = byName.get('to_up.conv3.weight').offset;
    for (let ch = 0; ch < 3; ch++) for (let sub = 0; sub < 9; sub++) base[toUpW + ((ch * 9 + sub) * c1 + sub) * 9 + 4] = 1;
    const manifest = {
      format: 'thunderhead-apex-v4', arch_version: 2, down_op: 'pixel_unshuffle_1x1', up_op: 'wino_pixel_shuffle_add',
      head_edge_span: 'luminance', kind: 'f32', total_params: off, weights_bytes: off * 4, tensors,
    };

    // 1. Run proofApexV4 (96x96 grey slope) end-to-end on win=108 (multiple of 12)
    const runner = await createApexV4Runner(device, manifest, base.buffer, { win: 108, f16: false });
    const proofOff = await proofApexV4(device, runner, 12, 0.001);

    // 2. Non-12-multiple vw=42, vh=42 (padded to 48x48 via wrap6) preserves every pixel of the 42x42 ramp
    const vw = 42, vh = 42, WIN = 108, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const mos = new Float32Array(WIN * WIN), sig = new Float32Array(WIN * WIN), clp = new Float32Array(WIN * WIN);
    for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) { mos[y * WIN + x] = 0.2 + 0.4 * (x / vw) + 0.2 * (y / vh); sig[y * WIN + x] = 0.005; }
    const mkIn = (a) => { const b = device.createBuffer({ size: a.byteLength, usage: S }); device.queue.writeBuffer(b, 0, a); return b; };
    const io = {
      mos: mkIn(mos), sig: mkIn(sig), clp: mkIn(clp),
      out: device.createBuffer({ size: 3 * WIN * WIN * 4, usage: S }),
      valid: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    };
    device.queue.writeBuffer(io.valid, 0, new Uint32Array([vh, vw, 0, 0]));
    const built = runner.buildPasses(io, vw, vh);
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    for (const [p, bg, x, y, z] of built.passes) { pass.setPipeline(p); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(x, y, z); }
    pass.end();
    const rb = device.createBuffer({ size: 3 * WIN * WIN * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(io.out, 0, rb, 0, 3 * WIN * WIN * 4);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const got = new Float32Array(rb.getMappedRange().slice(0));
    rb.unmap(); rb.destroy();
    let pad42MaxErr = 0;
    for (let c = 0; c < 3; c++) for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) {
      pad42MaxErr = Math.max(pad42MaxErr, Math.abs(got[c * WIN * WIN + y * WIN + x] - mos[y * WIN + x]));
    }
    built.destroy(); runner.destroy();

    // 3. Flat saturated red (R=0.85, G=0.10, B=0.10) + 30σ hot green pixel: luminance-edge (v2) suppresses it, CFA-edge (v1) leaks it
    const makeFlatRedRunner = async (headEdgeSpan) => {
      const w = new Float32Array(off);
      const tb = byName.get('to_up.conv3.bias').offset;
      for (let sub = 0; sub < 9; sub++) { w[tb + sub] = 0.85; w[tb + 9 + sub] = 0.10; w[tb + 18 + sub] = 0.10; }
      // Head reads ONLY mosSafe at center tap (ch=6, k=4 -> offset 54 + 4 = 58) and writes (mosSafe - up_g) into G via w1
      const w0 = byName.get('head.w0').offset, w1 = byName.get('head.w1').offset;
      for (let bk = 0; bk < 36; bk++) w[w0 + (bk * hid) * 72 + 58] = 1.0;
      w[w1 + hid] = 1.0; // output G = up_g + lrelu(mosSafe)
      const m = { ...manifest, head_edge_span: headEdgeSpan };
      const r = await createApexV4Runner(device, m, w.buffer, { win: 48, f16: false });
      const N = 48, mArr = new Float32Array(N * N), sArr = new Float32Array(N * N), cArr = new Float32Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const ch = CFA_V4[(y % 6) * 6 + (x % 6)];
        mArr[y * N + x] = ch === 0 ? 0.85 : 0.10;
        sArr[y * N + x] = 0.01;
      }
      // (24, 24) has (0, 0) mod 6 -> CFA_V4[0] === 1 (Green); inject +30σ hot spike (+0.30)
      mArr[24 * N + 24] = 0.40;
      const io2 = {
        mos: mkIn(mArr), sig: mkIn(sArr), clp: mkIn(cArr),
        out: device.createBuffer({ size: 3 * N * N * 4, usage: S }),
        valid: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      };
      device.queue.writeBuffer(io2.valid, 0, new Uint32Array([N, N, 0, 0]));
      const b2 = r.buildPasses(io2, N, N);
      const e2 = device.createCommandEncoder(), p2 = e2.beginComputePass();
      for (const [p, bg, x, y, z] of b2.passes) { p2.setPipeline(p); p2.setBindGroup(0, bg); p2.dispatchWorkgroups(x, y, z); }
      p2.end();
      const rd = device.createBuffer({ size: 3 * N * N * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      e2.copyBufferToBuffer(io2.out, 0, rd, 0, 3 * N * N * 4);
      device.queue.submit([e2.finish()]);
      await rd.mapAsync(GPUMapMode.READ);
      const outG = new Float32Array(rd.getMappedRange().slice(0))[N * N + 24 * N + 24];
      rd.unmap(); rd.destroy(); b2.destroy(); r.destroy();
      for (const b of Object.values(io2)) b.destroy();
      return outG - 0.10; // exact mosSafe at (24, 24)
    };
    const mosSafeLum = await makeFlatRedRunner('luminance');
    const mosSafeCfa = await makeFlatRedRunner('cfa');
    for (const b of Object.values(io)) b.destroy();
    return { proofOff, pad42MaxErr, mosSafeLum, mosSafeCfa };
  });
  console.log('Apex V4.3 proof/wrap6/luminance-clamp:', res);
  assert.ok(res.proofOff < 1e-5, `proofApexV4 failed on exact identity v2 net: ${res.proofOff}`);
  assert.ok(res.pad42MaxErr < 1e-5, `vw=42 wrap6 padding mismatch: ${res.pad42MaxErr}`);
  assert.ok(res.mosSafeLum < 0.13, `luminance-edge guard failed to damp +30σ hot pixel on flat red: ${res.mosSafeLum}`);
  assert.ok(res.mosSafeCfa > 0.39, `expected legacy cfa-edge guard to leak spike on flat red: ${res.mosSafeCfa}`);
});

test('shipped Anvil (apex-v4) compiles via neural.js, passes 96x96 PROOF at XD 0/50/100%, and XD shifts output', opts, async () => {
  const res = await page.evaluate(async () => {
    const { compile } = await import('/lab/engine/neural.js');
    const { proofApexV4 } = await import('/lab/engine/net-v4-bridge.js');
    const adapter = await navigator.gpu.requestAdapter();
    const feats = [];
    if (adapter.features.has('shader-f16')) feats.push('shader-f16');
    const device = await adapter.requestDevice({ requiredFeatures: feats });
    const net = await compile(device);
    const r = net.v4?.runner;
    const off0 = r ? await proofApexV4(device, r, 12, 0.02) : -1;
    let off50 = -1, off100 = -1, xdMaxDiff = 0;
    if (r) {
      r.setXd(0.5);
      off50 = await proofApexV4(device, r, 12, 0.02);
      r.setXd(1.0);
      off100 = await proofApexV4(device, r, 12, 0.02);
      // Compare XD=0 vs XD=1 on a textured 96x96 synthetic patch to prove int8 delta visibly changes output
      const N = 96, WIN = r.win, wide = r.f16 ? 2 : 4, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
      const runOne = async (xd) => {
        r.setXd(xd);
        const mos = device.createBuffer({ size: WIN * WIN * wide, usage: S });
        const sig = device.createBuffer({ size: WIN * WIN * wide, usage: S });
        const clp = device.createBuffer({ size: WIN * WIN * wide, usage: S });
        const out = device.createBuffer({ size: 3 * WIN * WIN * wide, usage: S });
        const valid = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const rb = device.createBuffer({ size: 3 * N * wide, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const half = (v) => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? 0 : e >= 31 ? 31744 : (e << 10) | m; };
        const unhalf = (h) => { const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15); return h & 32768 ? -v : v; };
        const mkRow = (fn, y) => (wide === 2 ? Uint16Array.from({ length: N }, (_, x) => half(fn(x, y))) : Float32Array.from({ length: N }, (_, x) => fn(x, y)));
        for (let y = 0; y < N; y++) {
          device.queue.writeBuffer(mos, y * WIN * wide, mkRow((x, yy) => 0.3 + 0.15 * Math.sin(x * 0.7) * Math.cos(yy * 0.6), y));
          device.queue.writeBuffer(sig, y * WIN * wide, mkRow(() => 0.03, y));
          device.queue.writeBuffer(clp, y * WIN * wide, mkRow(() => 0, y));
        }
        device.queue.writeBuffer(valid, 0, new Uint32Array([N, N, 0, 0]));
        const built = r.buildPasses({ mos, sig, clp, out, valid }, N, N);
        const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
        for (const [p, b, x, y, z] of built.passes) { pass.setPipeline(p); pass.setBindGroup(0, b); pass.dispatchWorkgroups(x, y, z); }
        pass.end();
        const Y = N / 2;
        for (let c = 0; c < 3; c++) enc.copyBufferToBuffer(out, (c * WIN * WIN + Y * WIN) * wide, rb, c * N * wide, N * wide);
        device.queue.submit([enc.finish()]);
        await rb.mapAsync(GPUMapMode.READ);
        const got = wide === 2 ? Array.from(new Uint16Array(rb.getMappedRange()), unhalf) : Array.from(new Float32Array(rb.getMappedRange()));
        rb.unmap(); built.destroy(); mos.destroy(); sig.destroy(); clp.destroy(); out.destroy(); valid.destroy(); rb.destroy();
        return got;
      };
      const a0 = await runOne(0), a1 = await runOne(1);
      for (let i = 0; i < a0.length; i++) xdMaxDiff = Math.max(xdMaxDiff, Math.abs(a1[i] - a0[i]));
      r.setXd(0);
    }
    return { isV4: net.isV4, modelName: net.modelName, kind: net.g.kind, hasDelta: !!net.v4?.hasDelta, off: net.off, off0, off50, off100, xdMaxDiff };
  });
  console.log('Shipped Anvil WebGPU PROOF:', res);
  assert.equal(res.isV4, true, 'neural.js must select Anvil (V4)');
  assert.equal(res.modelName, 'Anvil');
  assert.equal(res.hasDelta, true, 'xd_delta_int8 must load');
  assert.ok(res.off <= 0.01 && res.off0 <= 0.01 && res.off50 <= 0.01 && res.off100 <= 0.01, `PROOF must stay <= 0.01 across XD 0..100%: ${JSON.stringify(res)}`);
  assert.ok(res.xdMaxDiff > 1e-4, `XD=1.0 must shift textured output (xdMaxDiff=${res.xdMaxDiff})`);
});
