// @ts-check
// Project Apex V4 WebGPU Inference Orchestrator: 3-Scale Mali Valhall Winograd F(2x2, 3x3) U-Net
// + NoiseAwareSCA Bottleneck + OutlierSafePhaseBankHead (8-ch vec4x2, 36-phase X-Trans, zero-pinhole Huber
// clamp + native +1 EV clip_flag highlight synthesis).
// Supports both V4.1 (`arch_version: 1`) and V4.2/V4.3 (`arch_version: 2`: invertible PixelUnshuffle+Conv1x1
// downsamples, Winograd+PixelShuffle+linear-skip upsamples, luminance-edge Huber guard), matching
// xtrans_v4/students.py bit-for-bit and consuming live GPU-blended weights from net-delta.js.

import { createDeltaBlender, inspectV4Arch } from './net-delta.js';
import { CFA_V4, compileV4Shaders } from './net-wino-v4-wgsl.js';

export { CFA_V4 };
// 4 Winograd tile rows fill 1 exact y-workgroup of @workgroup_size(16, 4, 1) on Mali Valhall (0% dead lanes, bufV stays in 1.44 MB L2 cache, zero bufM).
const STRIP_TILES = 4;

/** @typedef {import('./net-delta.js').WinoConvPlan & { name: string }} ConvPlan
 * @typedef {import('./net-delta.js').DownPackPlan & { name: string }} DownPlan */

/** Plans packed GPU buffer offsets for all Winograd 3x3 convs, PixelUnshuffle 1x1 downsamples (v2), and the 36-phase head.
 * @param {import('./net-delta.js').V4Manifest} manifest */
export function planV4Convs(manifest) {
  const arch = inspectV4Arch(manifest), v2 = arch.archVersion >= 2;
  /** @type {[string, boolean][]} */
  const specs = [
    ['stem', false],
    ...Array.from({ length: arch.enc1N }, (_, i) => /** @type {[string, boolean]} */ ([`enc1.${i}.conv`, false])),
    ...(!v2 ? [/** @type {[string, boolean]} */ (['down1', false])] : []),
    ...Array.from({ length: arch.enc2N }, (_, i) => /** @type {[string, boolean]} */ ([`enc2.${i}.conv`, false])),
    ...(!v2 ? [/** @type {[string, boolean]} */ (['down2', false])] : []),
    ...Array.from({ length: arch.mid3N }, (_, i) => /** @type {[string, boolean]} */ ([`mid3.${i}.conv`, false])),
    [v2 ? 'up2_shuf' : 'up2_fuse', v2],
    ...Array.from({ length: arch.dec2N }, (_, i) => /** @type {[string, boolean]} */ ([`dec2.${i}.conv`, false])),
    [v2 ? 'up1_shuf' : 'up1_fuse', v2],
    ...Array.from({ length: arch.dec1N }, (_, i) => /** @type {[string, boolean]} */ ([`dec1.${i}.conv`, false])),
    ['to_up', false],
  ];
  /** @type {ConvPlan[]} */ const convPlans = [];
  let vec4Cursor = 0;
  for (const [name, shuf2] of specs) {
    const wt = arch.byName.get(`${name}.conv3.weight`), bt = arch.byName.get(`${name}.conv3.bias`);
    if (!wt || !bt) throw new Error(`apex-v4: missing conv ${name}`);
    const [cout, cin] = wt.shape, ci4 = Math.ceil(cin / 4), co4 = Math.ceil(cout / 4);
    const uOff = vec4Cursor; vec4Cursor += 16 * co4 * ci4 * 4;
    // Pad bias chunks to even vec4 boundaries so every mat2x4<f16> load is strictly aligned and in-bounds.
    const biasOutOff = vec4Cursor; vec4Cursor += Math.ceil(co4 / 2) * 2;
    convPlans.push({ name, wOff: wt.offset, bOff: bt.offset, uOff, biasOutOff, cin, cout, ci4, co4, shuf2 });
  }
  /** @type {DownPlan[]} */ const downPlans = [];
  if (v2) {
    for (const name of ['down1_proj', 'down2_proj']) {
      const wt = arch.byName.get(`${name}.weight`), bt = arch.byName.get(`${name}.bias`);
      if (!wt || !bt) throw new Error(`apex-v4: missing down ${name}`);
      const [cout, cin4x] = wt.shape, ci4 = Math.ceil(cin4x / 16), co4 = Math.ceil(cout / 4);
      const outWOff = vec4Cursor; vec4Cursor += co4 * ci4 * 16;
      const outBOff = vec4Cursor; vec4Cursor += Math.ceil(co4 / 2) * 2;
      downPlans.push({ name, wOff: wt.offset, bOff: bt.offset, outWOff, outBOff, cin4x, cout, ci4, co4 });
    }
  }
  const off = (/** @type {string} */ n) => { const t = arch.byName.get(n); if (!t) throw new Error(`apex-v4: missing ${n}`); return t.offset; };
  const nv = Math.ceil(arch.headHidden / 4);
  const headPlan = { w0Off: off('head.w0'), b0Off: off('head.b0'), w1Off: off('head.w1'), b1Off: off('head.b1'), outOff: vec4Cursor, hidden: arch.headHidden, nv };
  vec4Cursor += 36 * 73 * nv + 3 * nv + 2;
  const byConv = new Map(convPlans.map((p) => [p.name, p]));
  const byDown = new Map(downPlans.map((p) => [p.name, p]));
  const sca = { w1: off('mid_sca.fc1.weight'), b1: off('mid_sca.fc1.bias'), w2: off('mid_sca.fc2.weight'), b2: off('mid_sca.fc2.bias') };
  return { arch, convPlans, byConv, downPlans, byDown, headPlan, winoVec4Count: vec4Cursor, sca };
}

/** Creates a complete Apex V4 GPU runner (includes DPI blender, 3-scale feature buffers, and pass builder).
 * Caller supplies `io = { mos, sig, clp, out, valid }` (`out`: `3 * win * win` elements of `f16` or `f32`).
 * @param {GPUDevice} device @param {import('./net-delta.js').V4Manifest} manifest @param {ArrayBuffer} weightsBin
 * @param {{ deltaManifest?: import('./net-delta.js').V4DeltaManifest | null, deltaBin?: ArrayBuffer | null, win?: number, f16?: boolean }} [o] */
export async function createApexV4Runner(device, manifest, weightsBin, o = {}) {
  const win = o.win || 1056;
  if (win % 12 !== 0) throw new Error(`apex-v4: win=${win} must be a multiple of 12`);
  const f16 = (o.f16 ?? manifest.kind === 'f16') && device.features.has('shader-f16');
  const wide = f16 ? 2 : 4;
  const plan = planV4Convs(manifest), { arch, byConv, byDown, headPlan, sca } = plan, v2 = arch.archVersion >= 2;
  const [blender, pipes] = await Promise.all([
    createDeltaBlender(device, manifest, weightsBin, o.deltaManifest || null, o.deltaBin || null, {
      winoKind: f16 ? 'f16' : 'f32', convPlans: plan.convPlans, downPlans: plan.downPlans, headPlan, winoVec4Count: plan.winoVec4Count,
    }),
    compileV4Shaders(device, f16, win, arch.headHidden, { archVersion: arch.archVersion, lumEdge: arch.headEdgeSpan === 'luminance' }),
  ]);
  const winoBuf = /** @type {GPUBuffer} */ (blender.winoBuf);
  const W1 = win / 3, W2 = W1 / 2, W3 = W2 / 2, S = GPUBufferUsage.STORAGE;
  const mkBuf = (/** @type {number} */ bytes) => device.createBuffer({ size: Math.max(16, bytes), usage: S });
  const c14 = Math.ceil(arch.c1 / 4), c24 = Math.ceil(arch.c2 / 4), c34 = Math.ceil(arch.c3 / 4);
  const f1a = mkBuf(W1 * W1 * Math.max(v2 ? c14 : c14 + c24, 8) * 4 * wide);
  const f1b = mkBuf(W1 * W1 * Math.max(c14, 14) * 4 * wide);
  // skip1 is dead once up1 consumes it, so to_up writes up6 directly into skip1 (saves 13.4 MB VRAM at 1056x1056 f16).
  const skip1 = mkBuf(Math.max(W1 * W1 * c14 * 4 * wide, 6 * win * win * wide));
  const up6Buf = skip1;
  const f2a = mkBuf(W2 * W2 * (v2 ? c24 : Math.max(c14, c24 + c34)) * 4 * wide);
  const f2b = mkBuf(W2 * W2 * c24 * 4 * wide);
  const skip2 = mkBuf(W2 * W2 * c24 * 4 * wide);
  const f3a = mkBuf(W3 * W3 * (v2 ? c34 : Math.max(c24, c34)) * 4 * wide);
  const f3b = mkBuf(W3 * W3 * c34 * 4 * wide);
  const gateBuf = mkBuf(arch.c3 * 4);
  const headInBuf = mkBuf(8 * win * win * wide);
  const tw1 = Math.ceil(W1 / 2), tw2 = Math.ceil(W2 / 2), tw3 = Math.ceil(W3 / 2);
  // Fused Winograd GEMM+inverse consumes bufV directly with zero M-buffer allocation (only input ci4 needed, ~1.44 MB in L2!).
  const stripV = (/** @type {number} */ tw, /** @type {number} */ c4) => Math.ceil((tw * STRIP_TILES) / 2) * 2 * c4;
  const maxVVec4 = Math.max(
    stripV(tw1, Math.max(v2 ? c14 : c14 + c24, 8)),
    stripV(tw2, v2 ? c24 : Math.max(c14, c24 + c34)),
    stripV(tw3, Math.max(c24, c34)),
  );
  const bufV = mkBuf(16 * maxVVec4 * 4 * wide);
  const align = Math.max(256, device.limits?.minUniformBufferOffsetAlignment || 256), w32 = align >> 2;
  const grp = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindGroupEntry[]} */ entries) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries });

  /** Builds a reusable pass list for a `{ mos, sig, clp, out, valid }` binding set and `(vw, vh)` window.
   * @param {{ mos: GPUBuffer, sig: GPUBuffer, clp: GPUBuffer, out: GPUBuffer, valid: GPUBuffer }} io @param {number} vw @param {number} vh */
  function buildPasses(io, vw, vh) {
    const pwFull = Math.ceil(vw / 12) * 12, phFull = Math.ceil(vh / 12) * 12;
    const w1 = pwFull / 3, h1 = phFull / 3, w2 = w1 / 2, h2 = h1 / 2, w3 = w2 / 2, h3 = h2 / 2;
    /** @type {Uint32Array[]} */ const unis = [];
    /** @type {([GPUComputePipeline, GPUBindGroupEntry[], number, number, number, boolean, number, number])[]} */ const ops = [];
    const pushOp = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindGroupEntry[]} */ es, /** @type {number[]} */ uVals, /** @type {number[]} */ wg, /** @type {boolean} */ slice, /** @type {number} */ key, /** @type {number} */ uBind) => {
      const idx = unis.length, u = new Uint32Array(w32); u.set(uVals); unis.push(u);
      ops.push([p, es, wg[0], wg[1], wg[2], slice, key, uBind * 65536 + idx]);
    };

    const addConv = (/** @type {string} */ name, /** @type {GPUBuffer} */ src, /** @type {GPUBuffer} */ dst, /** @type {number} */ pw, /** @type {number} */ ph, /** @type {number} */ strideW, /** @type {boolean} */ preAct, /** @type {boolean} */ skip, /** @type {boolean} */ shuf6, /** @type {number} */ key) => {
      const L = /** @type {ConvPlan} */ (byConv.get(name));
      const tw = Math.ceil(pw / 2), th = Math.ceil(ph / 2), strips = Math.ceil(th / STRIP_TILES);
      const uOff = f16 ? L.uOff >> 1 : L.uOff, bOff = f16 ? L.biasOutOff >> 1 : L.biasOutOff;
      for (let si = 0; si < strips; si++) {
        const ty0 = si * STRIP_TILES, thS = Math.min(STRIP_TILES, th - ty0), nT = tw * thS;
        const nUnits = f16 ? (nT + 1) >> 1 : nT, vStride = f16 ? nUnits * 2 : nT;
        pushOp(pipes.wIn, [{ binding: 0, resource: { buffer: src } }, { binding: 1, resource: { buffer: bufV } }], [pw, ph, L.ci4, preAct ? 1 : 0, tw, thS, ty0, strideW, vStride, 0, 0, 0], [Math.ceil(tw / 16), Math.ceil(thS / 4), L.ci4], false, key, 2);
        if (shuf6) pushOp(pipes.wFusedShuf6, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: dst } }, { binding: 4, resource: { buffer: io.valid } }], [pw, ph, L.ci4, L.co4, uOff, bOff, L.cout, tw, thS, ty0, strideW, nUnits], [Math.ceil(nUnits / 8), 1, Math.ceil(L.co4 / 8)], true, key, 3);
        else pushOp(pipes.wFusedHwc, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: src } }, { binding: 3, resource: { buffer: dst } }, { binding: 5, resource: { buffer: io.valid } }], [pw, ph, L.ci4, L.co4, uOff, bOff, skip ? 1 : 0, tw, thS, ty0, strideW, nUnits], [Math.ceil(nUnits / 8), 1, Math.ceil(L.co4 / 8)], true, key, 4);
      }
    };

    const addUpShuf2 = (/** @type {string} */ name, /** @type {GPUBuffer} */ src, /** @type {GPUBuffer} */ skipBuf, /** @type {GPUBuffer} */ dst, /** @type {number} */ pw, /** @type {number} */ ph, /** @type {number} */ srcStride, /** @type {number} */ dstStride, /** @type {number} */ baseCh4, /** @type {number} */ key) => {
      const L = /** @type {ConvPlan} */ (byConv.get(name)), pFused = /** @type {GPUComputePipeline} */ (pipes.wFusedShuf2Skip);
      const tw = Math.ceil(pw / 2), th = Math.ceil(ph / 2), strips = Math.ceil(th / STRIP_TILES);
      const uOff = f16 ? L.uOff >> 1 : L.uOff, bOff = f16 ? L.biasOutOff >> 1 : L.biasOutOff;
      for (let si = 0; si < strips; si++) {
        const ty0 = si * STRIP_TILES, thS = Math.min(STRIP_TILES, th - ty0), nT = tw * thS;
        const nUnits = f16 ? (nT + 1) >> 1 : nT, vStride = f16 ? nUnits * 2 : nT;
        pushOp(pipes.wIn, [{ binding: 0, resource: { buffer: src } }, { binding: 1, resource: { buffer: bufV } }], [pw, ph, L.ci4, 1, tw, thS, ty0, srcStride, vStride, 0, 0, 0], [Math.ceil(tw / 16), Math.ceil(thS / 4), L.ci4], false, key, 2);
        pushOp(pFused, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: skipBuf } }, { binding: 3, resource: { buffer: dst } }, { binding: 5, resource: { buffer: io.valid } }], [pw, ph, L.ci4, L.co4, uOff, bOff, baseCh4, tw, thS, ty0, dstStride, nUnits], [Math.ceil(nUnits / 8), 1, Math.ceil(L.co4 / 8)], true, key, 4);
      }
    };

    // 1. Prep 32-ch color-aligned -> f1a, stem -> f1b, enc1 -> skip1
    let k = 1;
    pushOp(pipes.prep, [{ binding: 0, resource: { buffer: io.mos } }, { binding: 1, resource: { buffer: io.sig } }, { binding: 2, resource: { buffer: io.clp } }, { binding: 3, resource: { buffer: f1a } }], [vw, vh, pwFull, phFull, w1, h1, W1, 0], [Math.ceil(w1 / 16), Math.ceil(h1 / 4), 1], false, k++, 4);
    addConv('stem', f1a, f1b, w1, h1, W1, false, false, false, k++);
    let cur1 = f1b, alt1 = f1a;
    for (let i = 0; i < arch.enc1N; i++) { const dst = i === arch.enc1N - 1 ? skip1 : alt1; addConv(`enc1.${i}.conv`, cur1, dst, w1, h1, W1, true, true, false, k++); cur1 = dst; alt1 = cur1 === f1a ? f1b : f1a; }

    // 2. Down1 (v2: PixelUnshuffle+1x1 -> f2b; v1: pool2 -> f2a, down1 -> f2b), enc2 -> skip2
    if (v2) {
      const d1 = /** @type {DownPlan} */ (byDown.get('down1_proj'));
      pushOp(/** @type {GPUComputePipeline} */ (pipes.downUnshuf), [{ binding: 0, resource: { buffer: skip1 } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: f2b } }], [w2, h2, d1.ci4, d1.co4, W1, W2, f16 ? d1.outWOff >> 1 : d1.outWOff, f16 ? d1.outBOff >> 1 : d1.outBOff], [Math.ceil(w2 / 32), Math.ceil(h2 / 4), Math.ceil(d1.co4 / 2)], false, k++, 3);
    } else {
      pushOp(/** @type {GPUComputePipeline} */ (pipes.pool2), [{ binding: 0, resource: { buffer: skip1 } }, { binding: 1, resource: { buffer: f2a } }], [w1, h1, w2, h2, c14, W1, W2, 0], [Math.ceil(w2 / 8), Math.ceil(h2 / 8), c14], false, k++, 2);
      addConv('down1', f2a, f2b, w2, h2, W2, false, false, false, k++);
    }
    let cur2 = f2b, alt2 = f2a;
    for (let i = 0; i < arch.enc2N; i++) { const dst = i === arch.enc2N - 1 ? skip2 : alt2; addConv(`enc2.${i}.conv`, cur2, dst, w2, h2, W2, true, true, false, k++); cur2 = dst; alt2 = cur2 === f2a ? f2b : f2a; }

    // 3. Down2 (v2: PixelUnshuffle+1x1 -> f3b; v1: pool2 -> f3a, down2 -> f3b), mid3, NoiseAwareSCA
    if (v2) {
      const d2 = /** @type {DownPlan} */ (byDown.get('down2_proj'));
      pushOp(/** @type {GPUComputePipeline} */ (pipes.downUnshuf), [{ binding: 0, resource: { buffer: skip2 } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: f3b } }], [w3, h3, d2.ci4, d2.co4, W2, W3, f16 ? d2.outWOff >> 1 : d2.outWOff, f16 ? d2.outBOff >> 1 : d2.outBOff], [Math.ceil(w3 / 32), Math.ceil(h3 / 4), Math.ceil(d2.co4 / 2)], false, k++, 3);
    } else {
      pushOp(/** @type {GPUComputePipeline} */ (pipes.pool2), [{ binding: 0, resource: { buffer: skip2 } }, { binding: 1, resource: { buffer: f3a } }], [w2, h2, w3, h3, c24, W2, W3, 0], [Math.ceil(w3 / 8), Math.ceil(h3 / 8), c24], false, k++, 2);
      addConv('down2', f3a, f3b, w3, h3, W3, false, false, false, k++);
    }
    let cur3 = f3b, alt3 = f3a;
    for (let i = 0; i < arch.mid3N; i++) { addConv(`mid3.${i}.conv`, cur3, alt3, w3, h3, W3, true, true, false, k++); [cur3, alt3] = [alt3, cur3]; }
    pushOp(pipes.scaGap, [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: io.sig } }, { binding: 2, resource: { buffer: blender.effBuf } }, { binding: 3, resource: { buffer: gateBuf } }], [w3, h3, W3, arch.c3, arch.scaMid, vw, vh, pwFull, phFull, sca.w1, sca.b1, sca.w2, sca.b2, 0, 0, 0], [1, 1, 1], false, k++, 4);
    pushOp(pipes.scaApply, [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: gateBuf } }], [w3, h3, W3, c34], [Math.ceil(w3 / 16), Math.ceil(h3 / 4), c34], false, k++, 2);

    // 4. Decode 1/6 (v2: up2_shuf + PixelShuffle(2) + linear skip2 -> f2b; v1: upCat -> f2a, up2_fuse -> f2b), dec2
    if (v2) addUpShuf2('up2_shuf', cur3, skip2, f2b, w3, h3, W3, W2, c24, k++);
    else {
      pushOp(/** @type {GPUComputePipeline} */ (pipes.upCat), [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: skip2 } }, { binding: 2, resource: { buffer: f2a } }], [w3, h3, w2, h2, c34, c24, W3, W2], [Math.ceil(w2 / 8), Math.ceil(h2 / 8), c34 + c24], false, k++, 3);
      addConv('up2_fuse', f2a, f2b, w2, h2, W2, false, false, false, k++);
    }
    cur2 = f2b; alt2 = f2a;
    for (let i = 0; i < arch.dec2N; i++) { addConv(`dec2.${i}.conv`, cur2, alt2, w2, h2, W2, true, true, false, k++); [cur2, alt2] = [alt2, cur2]; }

    // 5. Decode 1/3 (v2: up1_shuf + PixelShuffle(2) + linear skip1 -> f1b; v1: upCat -> f1a, up1_fuse -> f1b), dec1, to_up -> up6Buf
    if (v2) addUpShuf2('up1_shuf', cur2, skip1, f1b, w2, h2, W2, W1, c14, k++);
    else {
      pushOp(/** @type {GPUComputePipeline} */ (pipes.upCat), [{ binding: 0, resource: { buffer: cur2 } }, { binding: 1, resource: { buffer: skip1 } }, { binding: 2, resource: { buffer: f1a } }], [w2, h2, w1, h1, c24, c14, W2, W1], [Math.ceil(w1 / 8), Math.ceil(h1 / 8), c24 + c14], false, k++, 3);
      addConv('up1_fuse', f1a, f1b, w1, h1, W1, false, false, false, k++);
    }
    cur1 = f1b; alt1 = f1a;
    for (let i = 0; i < arch.dec1N; i++) { addConv(`dec1.${i}.conv`, cur1, alt1, w1, h1, W1, true, true, false, k++); [cur1, alt1] = [alt1, cur1]; }
    addConv('to_up', cur1, up6Buf, w1, h1, W1, true, false, true, k++);

    // 6. OutlierSafePhaseBankHead: prepSafe -> HWC8 headInBuf, 2-px 128-bit mat2x4<f16> headV4 -> io.out
    pushOp(pipes.prepSafe, [{ binding: 0, resource: { buffer: up6Buf } }, { binding: 1, resource: { buffer: io.mos } }, { binding: 2, resource: { buffer: io.sig } }, { binding: 3, resource: { buffer: io.clp } }, { binding: 4, resource: { buffer: headInBuf } }], [vw, vh, pwFull, phFull], [Math.ceil(pwFull / 16), Math.ceil(phFull / 4), 1], false, k++, 5);
    const headOff = pipes.head2px ? headPlan.outOff >> 1 : headPlan.outOff;
    pushOp(pipes.headV4, [{ binding: 0, resource: { buffer: headInBuf } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: io.out } }, { binding: 4, resource: { buffer: io.valid } }], [vw, vh, pwFull, phFull, headOff, 0, 0, 0], [Math.ceil(vw / (pipes.head2px ? 192 : 96)), Math.ceil(vh / 24), 36], true, k++, 3);

    const cfgBuf = device.createBuffer({ size: unis.length * align, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const all = new Uint32Array(unis.length * w32);
    unis.forEach((u, i) => all.set(u, i * w32));
    device.queue.writeBuffer(cfgBuf, 0, all);
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number][]} */
    const passes = ops.map(([p, es, x, y, z, sl, key, packed]) => {
      const uBind = packed >>> 16, uIdx = packed & 0xffff;
      const bg = grp(p, [...es, { binding: uBind, resource: { buffer: cfgBuf, offset: uIdx * align, size: 64 } }]);
      return [p, bg, x, y, z, sl, key];
    });
    return { passes, destroy: () => cfgBuf.destroy() };
  }

  return {
    arch, win, f16, blender,
    setXd: (/** @type {number} */ xd) => blender.blend(xd),
    buildPasses,
    destroy() {
      blender.destroy();
      for (const b of [f1a, f1b, skip1, f2a, f2b, skip2, f3a, f3b, gateBuf, headInBuf, bufV]) b.destroy();
    },
  };
}
