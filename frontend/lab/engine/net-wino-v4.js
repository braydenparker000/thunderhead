// @ts-check
// Project Apex V4 WebGPU Inference Orchestrator: 3-Scale Mali Valhall Winograd F(2x2, 3x3) U-Net
// + NoiseAwareSCA Bottleneck + OutlierSafePhaseBankHead (8-ch vec4x2, 36-phase X-Trans, zero-pinhole Huber
// clamp + native +1 EV clip_flag highlight synthesis).
// Matches xtrans_v4/students.py (`ApexStudentUNet`: Apex Fast 2.46M & Apex Pro 6.56M) bit-for-bit within f16/f32
// rounding, and consumes live GPU-blended weights from net-delta.js (`effBuf` + `winoBuf`).

import { createDeltaBlender, inspectV4Arch } from './net-delta.js';
import { CFA_V4, compileV4Shaders } from './net-wino-v4-wgsl.js';

export { CFA_V4 };
const STRIP_TILES = 4;

/** @typedef {{ name: string, wOff: number, bOff: number, uOff: number, biasOutOff: number, cin: number, cout: number, ci4: number, co4: number }} ConvPlan */

/** Plans Winograd U+bias buffer offsets for all 3x3 convolutions in an Apex V4 manifest.
 * @param {import('./net-delta.js').V4Manifest} manifest */
export function planV4Convs(manifest) {
  const arch = inspectV4Arch(manifest);
  const names = [
    'stem',
    ...Array.from({ length: arch.enc1N }, (_, i) => `enc1.${i}.conv`),
    'down1',
    ...Array.from({ length: arch.enc2N }, (_, i) => `enc2.${i}.conv`),
    'down2',
    ...Array.from({ length: arch.mid3N }, (_, i) => `mid3.${i}.conv`),
    'up2_fuse',
    ...Array.from({ length: arch.dec2N }, (_, i) => `dec2.${i}.conv`),
    'up1_fuse',
    ...Array.from({ length: arch.dec1N }, (_, i) => `dec1.${i}.conv`),
    'to_up',
  ];
  /** @type {ConvPlan[]} */
  const convPlans = [];
  let vec4Cursor = 0;
  for (const name of names) {
    const wt = arch.byName.get(`${name}.conv3.weight`), bt = arch.byName.get(`${name}.conv3.bias`);
    if (!wt || !bt) throw new Error(`apex-v4: missing conv ${name}`);
    const [cout, cin] = wt.shape, ci4 = Math.ceil(cin / 4), co4 = Math.ceil(cout / 4);
    const uOff = vec4Cursor; vec4Cursor += 16 * co4 * ci4 * 4;
    const biasOutOff = vec4Cursor; vec4Cursor += co4;
    convPlans.push({ name, wOff: wt.offset, bOff: bt.offset, uOff, biasOutOff, cin, cout, ci4, co4 });
  }
  const byConv = new Map(convPlans.map((p) => [p.name, p]));
  const off = (/** @type {string} */ n) => { const t = arch.byName.get(n); if (!t) throw new Error(`apex-v4: missing ${n}`); return t.offset; };
  const sca = { w1: off('mid_sca.fc1.weight'), b1: off('mid_sca.fc1.bias'), w2: off('mid_sca.fc2.weight'), b2: off('mid_sca.fc2.bias') };
  const head = { w0: off('head.w0'), b0: off('head.b0'), w1: off('head.w1'), b1: off('head.b1') };
  return { arch, convPlans, byConv, winoVec4Count: vec4Cursor, sca, head };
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
  const plan = planV4Convs(manifest), { arch, byConv, sca, head } = plan;
  const [blender, pipes] = await Promise.all([
    createDeltaBlender(device, manifest, weightsBin, o.deltaManifest || null, o.deltaBin || null, {
      winoKind: f16 ? 'f16' : 'f32', convPlans: plan.convPlans, winoVec4Count: plan.winoVec4Count,
    }),
    compileV4Shaders(device, f16, win, arch.headHidden),
  ]);
  const winoBuf = /** @type {GPUBuffer} */ (blender.winoBuf);
  const W1 = win / 3, W2 = W1 / 2, W3 = W2 / 2, S = GPUBufferUsage.STORAGE;
  const mkBuf = (/** @type {number} */ bytes) => device.createBuffer({ size: Math.max(16, bytes), usage: S });
  const c14 = Math.ceil(arch.c1 / 4), c24 = Math.ceil(arch.c2 / 4), c34 = Math.ceil(arch.c3 / 4);
  const f1a = mkBuf(W1 * W1 * Math.max(c14 + c24, 8) * 4 * wide);
  const f1b = mkBuf(W1 * W1 * Math.max(c14, 14) * 4 * wide);
  const skip1 = mkBuf(W1 * W1 * c14 * 4 * wide);
  const f2a = mkBuf(W2 * W2 * Math.max(c14, c24 + c34) * 4 * wide);
  const f2b = mkBuf(W2 * W2 * c24 * 4 * wide);
  const skip2 = mkBuf(W2 * W2 * c24 * 4 * wide);
  const f3a = mkBuf(W3 * W3 * Math.max(c24, c34) * 4 * wide);
  const f3b = mkBuf(W3 * W3 * c34 * 4 * wide);
  const gateBuf = mkBuf(arch.c3 * 4);
  const up6Buf = mkBuf(6 * win * win * wide);
  const mosSafeBuf = mkBuf(win * win * wide);
  const tw1 = Math.ceil(W1 / 2), tw2 = Math.ceil(W2 / 2), tw3 = Math.ceil(W3 / 2);
  const maxElems = Math.max(tw1 * Math.max(c14 + c24, 14), tw2 * (c24 + c34), tw3 * c34) * 4;
  const scratchBytes = 16 * STRIP_TILES * maxElems * wide;
  const bufV = mkBuf(scratchBytes), bufM = mkBuf(scratchBytes);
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
      for (let si = 0; si < strips; si++) {
        const ty0 = si * STRIP_TILES, thS = Math.min(STRIP_TILES, th - ty0), nT = tw * thS;
        pushOp(pipes.wIn, [{ binding: 0, resource: { buffer: src } }, { binding: 1, resource: { buffer: bufV } }], [pw, ph, L.ci4, preAct ? 1 : 0, tw, thS, ty0, strideW], [Math.ceil(tw / 8), Math.ceil(thS / 8), L.ci4], false, key, 2);
        pushOp(pipes.wGemm, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: bufM } }, { binding: 4, resource: { buffer: io.valid } }], [nT, L.ci4, L.co4, L.uOff], [Math.ceil(nT / 32), Math.ceil(Math.ceil(L.co4 / 2) / 4), 16], true, key, 3);
        if (shuf6) pushOp(pipes.wOutShuf6, [{ binding: 0, resource: { buffer: bufM } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: dst } }], [pw, ph, L.co4, L.biasOutOff, 0, L.cout, tw, thS, ty0, strideW, 0, 0], [Math.ceil(tw / 8), Math.ceil(thS / 8), L.co4], false, key, 3);
        else pushOp(pipes.wOutHwc, [{ binding: 0, resource: { buffer: bufM } }, { binding: 1, resource: { buffer: winoBuf } }, { binding: 2, resource: { buffer: src } }, { binding: 3, resource: { buffer: dst } }], [pw, ph, L.co4, L.biasOutOff, skip ? 1 : 0, L.cout, tw, thS, ty0, strideW, 0, 0], [Math.ceil(tw / 8), Math.ceil(thS / 8), L.co4], false, key, 4);
      }
    };

    // 1. Prep 32-ch color-aligned -> f1a, stem -> f1b, enc1 -> skip1
    let k = 1;
    pushOp(pipes.prep, [{ binding: 0, resource: { buffer: io.mos } }, { binding: 1, resource: { buffer: io.sig } }, { binding: 2, resource: { buffer: io.clp } }, { binding: 3, resource: { buffer: f1a } }], [vw, vh, pwFull, phFull, w1, h1, W1, 0], [Math.ceil(w1 / 8), Math.ceil(h1 / 8), 1], false, k++, 4);
    addConv('stem', f1a, f1b, w1, h1, W1, false, false, false, k++);
    let cur1 = f1b, alt1 = f1a;
    for (let i = 0; i < arch.enc1N; i++) { const dst = i === arch.enc1N - 1 ? skip1 : alt1; addConv(`enc1.${i}.conv`, cur1, dst, w1, h1, W1, true, true, false, k++); cur1 = dst; alt1 = cur1 === f1a ? f1b : f1a; }

    // 2. Down1: pool2(skip1) -> f2a, down1 -> f2b, enc2 -> skip2
    pushOp(pipes.pool2, [{ binding: 0, resource: { buffer: skip1 } }, { binding: 1, resource: { buffer: f2a } }], [w1, h1, w2, h2, c14, W1, W2, 0], [Math.ceil(w2 / 8), Math.ceil(h2 / 8), c14], false, k++, 2);
    addConv('down1', f2a, f2b, w2, h2, W2, false, false, false, k++);
    let cur2 = f2b, alt2 = f2a;
    for (let i = 0; i < arch.enc2N; i++) { const dst = i === arch.enc2N - 1 ? skip2 : alt2; addConv(`enc2.${i}.conv`, cur2, dst, w2, h2, W2, true, true, false, k++); cur2 = dst; alt2 = cur2 === f2a ? f2b : f2a; }

    // 3. Down2: pool2(skip2) -> f3a, down2 -> f3b, mid3, NoiseAwareSCA
    pushOp(pipes.pool2, [{ binding: 0, resource: { buffer: skip2 } }, { binding: 1, resource: { buffer: f3a } }], [w2, h2, w3, h3, c24, W2, W3, 0], [Math.ceil(w3 / 8), Math.ceil(h3 / 8), c24], false, k++, 2);
    addConv('down2', f3a, f3b, w3, h3, W3, false, false, false, k++);
    let cur3 = f3b, alt3 = f3a;
    for (let i = 0; i < arch.mid3N; i++) { addConv(`mid3.${i}.conv`, cur3, alt3, w3, h3, W3, true, true, false, k++); [cur3, alt3] = [alt3, cur3]; }
    pushOp(pipes.scaGap, [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: io.sig } }, { binding: 2, resource: { buffer: blender.effBuf } }, { binding: 3, resource: { buffer: gateBuf } }], [w3, h3, W3, arch.c3, arch.scaMid, vw, vh, pwFull, phFull, sca.w1, sca.b1, sca.w2, sca.b2, 0, 0, 0], [1, 1, 1], false, k++, 4);
    pushOp(pipes.scaApply, [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: gateBuf } }], [w3, h3, W3, c34], [Math.ceil(w3 / 8), Math.ceil(h3 / 8), c34], false, k++, 2);

    // 4. Decode 1/6: upCat(cur3, skip2) -> f2a, up2_fuse -> f2b, dec2
    pushOp(pipes.upCat, [{ binding: 0, resource: { buffer: cur3 } }, { binding: 1, resource: { buffer: skip2 } }, { binding: 2, resource: { buffer: f2a } }], [w3, h3, w2, h2, c34, c24, W3, W2], [Math.ceil(w2 / 8), Math.ceil(h2 / 8), c34 + c24], false, k++, 3);
    addConv('up2_fuse', f2a, f2b, w2, h2, W2, false, false, false, k++);
    cur2 = f2b; alt2 = f2a;
    for (let i = 0; i < arch.dec2N; i++) { addConv(`dec2.${i}.conv`, cur2, alt2, w2, h2, W2, true, true, false, k++); [cur2, alt2] = [alt2, cur2]; }

    // 5. Decode 1/3: upCat(cur2, skip1) -> f1a, up1_fuse -> f1b, dec1, to_up -> up6Buf
    pushOp(pipes.upCat, [{ binding: 0, resource: { buffer: cur2 } }, { binding: 1, resource: { buffer: skip1 } }, { binding: 2, resource: { buffer: f1a } }], [w2, h2, w1, h1, c24, c14, W2, W1], [Math.ceil(w1 / 8), Math.ceil(h1 / 8), c24 + c14], false, k++, 3);
    addConv('up1_fuse', f1a, f1b, w1, h1, W1, false, false, false, k++);
    cur1 = f1b; alt1 = f1a;
    for (let i = 0; i < arch.dec1N; i++) { addConv(`dec1.${i}.conv`, cur1, alt1, w1, h1, W1, true, true, false, k++); [cur1, alt1] = [alt1, cur1]; }
    addConv('to_up', cur1, up6Buf, w1, h1, W1, true, false, true, k++);

    // 6. OutlierSafePhaseBankHead: prepSafe -> mosSafeBuf, headV4 -> io.out
    pushOp(pipes.prepSafe, [{ binding: 0, resource: { buffer: up6Buf } }, { binding: 1, resource: { buffer: io.mos } }, { binding: 2, resource: { buffer: io.sig } }, { binding: 3, resource: { buffer: io.clp } }, { binding: 4, resource: { buffer: mosSafeBuf } }], [vw, vh, pwFull, phFull], [Math.ceil(pwFull / 8), Math.ceil(phFull / 8), 1], false, k++, 5);
    pushOp(pipes.headV4, [{ binding: 0, resource: { buffer: up6Buf } }, { binding: 1, resource: { buffer: mosSafeBuf } }, { binding: 2, resource: { buffer: io.sig } }, { binding: 3, resource: { buffer: blender.effBuf } }, { binding: 4, resource: { buffer: io.out } }, { binding: 6, resource: { buffer: io.valid } }], [vw, vh, pwFull, phFull, head.w0, head.b0, head.w1, head.b1], [Math.ceil(vw / 48), Math.ceil(vh / 48), 36], true, k++, 5);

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
      for (const b of [f1a, f1b, skip1, f2a, f2b, skip2, f3a, f3b, gateBuf, up6Buf, mosSafeBuf, bufV, bufM]) b.destroy();
    },
  };
}
