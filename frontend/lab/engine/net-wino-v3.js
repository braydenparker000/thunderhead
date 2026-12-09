// @ts-check
// X-Trans V3 Model B (MobileUNetXTrans) WebGPU runner and neural.js integration bridge.
// Runs 2-scale strip-sliced HWC4 Winograd F(2x2, 3x3) U-Net + PixelUnshuffle(2)/Conv1x1 + PixelShuffle(2) skip-add
// + 36-phase residual head, matching xtrans_v3/models.py bit-for-bit within f16/f32 rounding.
// Auto-detected from `nets/xtrans-v3/<kind>/manifest.json` with automatic fallback to Starfish v0.2 when absent or unproved.

import { unhalf } from './net-wino.js';
import { compileV3Shaders } from './net-wino-v3-wgsl.js';

const V3_DIR = new URL('./nets/xtrans-v3/', import.meta.url);
// 4 Winograd tile rows fill 1 exact y-workgroup of @workgroup_size(16, 4, 1) on Mali Valhall (0% dead lanes, bufV stays in 1.44 MB L2 cache, zero bufM).
const STRIP_TILES = 4;
const yieldUi = () => new Promise((r) => setTimeout(r, 0));

/** @typedef {{ offset_vec4: number, shape: number[], len: number }} V3Tensor */
/** @typedef {{ name: string, type: 'wino3x3', scale: number, cin: number, cout: number, pre_act: boolean, skip: boolean, out_shuf: number, w: V3Tensor, b: V3Tensor }} V3ConvOp */
/** @typedef {{ name: string, type: 'unshuf2_conv1x1', scale_in: number, scale_out: number, cin: number, cout: number, w: V3Tensor, b: V3Tensor }} V3DownOp */
/** @typedef {{ name: string, type: 'phase_head_36', hidden: number, residual_up: boolean, w0_vec4: number, nw0: number, w1_vec4: number, nw1: number }} V3HeadOp */
/** @typedef {{ format: 'xtrans-unet-v3', storage: 'f16' | 'f32', headroom: boolean, window: [number, number], halo: number, cfa: number[], weights_file: string, weights_bytes: number, ops: (V3ConvOp | V3DownOp | V3HeadOp)[] }} V3Manifest */
/** @typedef {{ name: string, kind: 'wino3x3', scale: number, cin: number, cout: number, ci4: number, co4: number, uOff: number, bOff: number, preAct: boolean, skip: boolean, outShuf: number }
 *   | { name: string, kind: 'down', c14: number, c24: number, wOff: number, bOff: number }} V3Step */
/** @typedef {{ manifest: V3Manifest, steps: V3Step[], c14: number, c24: number, head: { nw0: number, w1Rel: number, nw1: number, residualUp: boolean }, pipes: Awaited<ReturnType<typeof compileV3Shaders>>, wBuf: GPUBuffer, hBuf: GPUBuffer }} V3Compiled */

let UNHALF = /** @type {Float32Array | null} */ (null);
const unhalfLut = () => (UNHALF ||= (() => { const t = new Float32Array(65536); for (let h = 0; h < 65536; h++) t[h] = unhalf(h); return t; })());

/** Batch float32 -> IEEE-754 half float (round-to-nearest-even). @param {Float32Array} src */
function toHalfBuffer(src) {
  const n = src.length, u32 = new Uint32Array(src.buffer, src.byteOffset, n), dst = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const x = u32[i], s = (x >>> 16) & 0x8000;
    let e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    if (e <= 0) {
      if (e < -10) { dst[i] = s; continue; }
      m = (m | 0x800000) >> (1 - e);
      if ((m & 0x1000) && ((m & 0x2000) || (m & 0xfff))) m += 0x2000;
      dst[i] = s | (m >> 13);
      continue;
    }
    if (e >= 31) { dst[i] = s | 0x7c00; continue; }
    if ((m & 0x1000) && ((m & 0x2000) || (m & 0xfff))) { m += 0x2000; if (m & 0x800000) { m = 0; e++; if (e >= 31) { dst[i] = s | 0x7c00; continue; } } }
    dst[i] = s | (e << 10) | (m >> 13);
  }
  return dst.buffer;
}

/** Validates an `xtrans-unet-v3` manifest object. @param {any} m @returns {m is V3Manifest} */
export function isV3Manifest(m) {
  return !!(m && m.format === 'xtrans-unet-v3' && (m.storage === 'f16' || m.storage === 'f32')
    && Array.isArray(m.window) && m.window.length === 2 && m.window[0] === m.window[1] && m.window[0] % 6 === 0
    && Array.isArray(m.cfa) && m.cfa.length === 36 && Array.isArray(m.ops) && m.ops.length >= 4);
}

/** Fetches V3 Model B manifest + weights. Returns null when not present.
 * @param {'f16' | 'f32'} kind @param {URL} [baseDir] */
export async function fetchV3Unet(kind, baseDir = V3_DIR) {
  try {
    const dir = new URL(`${kind}/`, baseDir);
    const mr = await fetch(new URL('manifest.json', dir));
    if (!mr.ok) return null;
    const manifest = await mr.json();
    if (!isV3Manifest(manifest) || manifest.storage !== kind) return null;
    const wr = await fetch(new URL(manifest.weights_file || 'weights.bin', dir));
    if (!wr.ok) return null;
    const weightsBin = await wr.arrayBuffer();
    if (weightsBin.byteLength !== manifest.weights_bytes) return null;
    return { manifest, weightsBin };
  } catch { return null; }
}

let probedV3 = /** @type {Promise<boolean> | null} */ (null);
/** Lightweight memoized probe telling whether V3 Model B weights are deployed (used by scene.js OPFS cache keys). */
export function hasV3Unet(baseDir = V3_DIR) {
  if (baseDir === V3_DIR && probedV3) return probedV3;
  const p = (async () => {
    for (const kind of ['f16', 'f32']) {
      try {
        const r = await fetch(new URL(`${kind}/manifest.json`, baseDir));
        if (r.ok && isV3Manifest(await r.json())) return true;
      } catch { /* try next */ }
    }
    return false;
  })();
  if (baseDir === V3_DIR) probedV3 = p;
  return p;
}

/** Pre-transforms all V3 3x3 kernels into Winograd U[16, co4, ci4, 4, 4], permutes `up_shuf` output channels for
 * race-free coalesced PixelShuffle(2), packs `down_proj` 1x1 weights, and extracts the 36-phase head slice.
 * @param {V3Manifest} manifest @param {ArrayBuffer} wBuf */
export async function buildV3Weights(manifest, wBuf) {
  const f16 = manifest.storage === 'f16';
  let tYield = typeof performance !== 'undefined' ? performance.now() : 0;
  const maybeYield = async () => {
    if (typeof performance === 'undefined') return;
    if (performance.now() - tYield >= 6) { await yieldUi(); tYield = performance.now(); }
  };
  let raw;
  if (f16) {
    const lut = unhalfLut(), s = new Uint16Array(wBuf), n = s.length;
    raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = lut[s[i]];
    await maybeYield();
  } else raw = new Float32Array(wBuf);

  /** @type {V3Step[]} */ const steps = [];
  /** @type {Float32Array[]} */ const chunks = [];
  let totalFloats = 0, c14 = 16, c24 = 32;
  let headMeta = /** @type {{ nw0: number, w1Rel: number, nw1: number, residualUp: boolean } | null} */ (null);
  let headSlice = /** @type {ArrayBuffer | null} */ (null);

  for (const op of manifest.ops) {
    if (op.type === 'wino3x3') {
      const cin = op.cin, cout = op.cout, ciPad = Math.ceil(cin / 4) * 4, coPad = Math.ceil(cout / 4) * 4;
      const ci4 = ciPad / 4, co4 = coPad / 4;
      if (op.name === 'stem') c14 = co4;
      const wStart = op.w.offset_vec4 * 4, bStart = op.b.offset_vec4 * 4;
      // For out_shuf === 2 (up_shuf: 128 -> 256 -> PixelShuffle(2) -> 64), permute output channels from
      // PyTorch old_oc = out_c * 4 + sub to new_oc = sub * base_ch + out_c so every vec4 is 4 channels at one (dy, dx).
      const baseCh = op.out_shuf === 2 ? cout / 4 : 0;
      const bias = new Float32Array(Math.ceil(co4 / 2) * 8);
      const U = new Float32Array(16 * co4 * ci4 * 16), pStep = co4 * ci4 * 16;
      for (let newOc = 0; newOc < cout; newOc++) {
        const oldOc = op.out_shuf === 2 ? (newOc % baseCh) * 4 + Math.floor(newOc / baseCh) : newOc;
        bias[newOc] = raw[bStart + oldOc];
        const o4 = newOc >> 2, oo = newOc & 3;
        for (let ic = 0; ic < cin; ic++) {
          const base = wStart + (oldOc * cin + ic) * 9;
          const f0 = raw[base], f1 = raw[base + 1], f2 = raw[base + 2];
          const f3 = raw[base + 3], f4 = raw[base + 4], f5 = raw[base + 5];
          const f6 = raw[base + 6], f7 = raw[base + 7], f8 = raw[base + 8];
          const t00 = f0, t01 = f1, t02 = f2;
          const t10 = 0.5 * (f0 + f3 + f6), t11 = 0.5 * (f1 + f4 + f7), t12 = 0.5 * (f2 + f5 + f8);
          const t20 = 0.5 * (f0 - f3 + f6), t21 = 0.5 * (f1 - f4 + f7), t22 = 0.5 * (f2 - f5 + f8);
          const t30 = f6, t31 = f7, t32 = f8;
          const i4 = ic >> 2, ii = ic & 3, dst0 = ((o4 * ci4 + i4) * 4 + ii) * 4 + oo;
          U[dst0] = t00; U[pStep + dst0] = 0.5 * (t00 + t01 + t02); U[2 * pStep + dst0] = 0.5 * (t00 - t01 + t02); U[3 * pStep + dst0] = t02;
          U[4 * pStep + dst0] = t10; U[5 * pStep + dst0] = 0.5 * (t10 + t11 + t12); U[6 * pStep + dst0] = 0.5 * (t10 - t11 + t12); U[7 * pStep + dst0] = t12;
          U[8 * pStep + dst0] = t20; U[9 * pStep + dst0] = 0.5 * (t20 + t21 + t22); U[10 * pStep + dst0] = 0.5 * (t20 - t21 + t22); U[11 * pStep + dst0] = t22;
          U[12 * pStep + dst0] = t30; U[13 * pStep + dst0] = 0.5 * (t30 + t31 + t32); U[14 * pStep + dst0] = 0.5 * (t30 - t31 + t32); U[15 * pStep + dst0] = t32;
        }
      }
      const uOff = totalFloats / 4; chunks.push(U); totalFloats += U.length;
      const bOff = totalFloats / 4; chunks.push(bias); totalFloats += bias.length;
      steps.push({ name: op.name, kind: 'wino3x3', scale: op.scale, cin, cout, ci4, co4, uOff, bOff, preAct: op.pre_act, skip: op.skip, outShuf: op.out_shuf });
      await maybeYield();
    } else if (op.type === 'unshuf2_conv1x1') {
      const c1 = op.cin / 4, c2 = op.cout, locC14 = c1 / 4, locC24 = c2 / 4;
      c14 = locC14; c24 = locC24;
      const wStart = op.w.offset_vec4 * 4, bStart = op.b.offset_vec4 * 4;
      // Pack [o4, c4, s(0..3), k(0..3), oo(0..3)] matching PyTorch pixel_unshuffle(2): ic = (4*c4 + k) * 4 + s.
      const dw = new Float32Array(locC24 * locC14 * 16 * 4);
      for (let oc = 0; oc < c2; oc++) {
        const o4 = oc >> 2, oo = oc & 3;
        for (let locC4 = 0; locC4 < locC14; locC4++) {
          for (let s = 0; s < 4; s++) {
            for (let k = 0; k < 4; k++) {
              const ic = (locC4 * 4 + k) * 4 + s;
              dw[(((o4 * locC14 + locC4) * 16 + s * 4 + k) * 4) + oo] = raw[wStart + oc * op.cin + ic];
            }
          }
        }
      }
      const db = new Float32Array(Math.ceil(locC24 / 2) * 8);
      for (let oc = 0; oc < c2; oc++) db[oc] = raw[bStart + oc];
      const wOff = totalFloats / 4; chunks.push(dw); totalFloats += dw.length;
      const bOff = totalFloats / 4; chunks.push(db); totalFloats += db.length;
      steps.push({ name: op.name, kind: 'down', c14: locC14, c24: locC24, wOff, bOff });
      await maybeYield();
    } else if (op.type === 'phase_head_36') {
      if (op.hidden !== 64) throw new Error(`v3: unsupported head hidden=${op.hidden}`);
      const wide = f16 ? 2 : 4, byteStart = op.w0_vec4 * 4 * wide, totalVec4 = 36 * op.nw0 + op.nw1;
      const padVec4 = f16 && (totalVec4 & 1) ? totalVec4 + 1 : totalVec4;
      const srcBytes = totalVec4 * 4 * wide, outBytes = new Uint8Array(padVec4 * 4 * wide);
      outBytes.set(new Uint8Array(wBuf, byteStart, srcBytes));
      headSlice = outBytes.buffer;
      headMeta = { nw0: op.nw0, w1Rel: op.w1_vec4 - op.w0_vec4, nw1: op.nw1, residualUp: !!op.residual_up };
    }
  }
  if (!headMeta || !headSlice) throw new Error('v3: manifest missing phase_head_36');
  const all = new Float32Array(totalFloats);
  let pos = 0;
  for (const c of chunks) { all.set(c, pos); pos += c.length; }
  const data = f16 ? toHalfBuffer(all) : all.buffer;
  return { steps, c14, c24, head: headMeta, data, headSlice };
}

/** Allocates 2-scale U-Net scratch buffers (`skip1`, `f2a`, `f2b`, `bufV` — zero `bufM`!) and returns a per-slot pass builder.
 * Reuses `bufs[3]` (`f1a`) and `bufs[4]` (`f1b`) for 1/3-res ping-pong and full-res `up3` (zero duplicate buffers).
 * @param {GPUDevice} device @param {import('./neural.js').Graph} g @param {V3Compiled} v3 @param {GPUBuffer[]} bufs */
export function v3Runner(device, g, v3, bufs) {
  const f16 = g.kind === 'f16', wide = f16 ? 2 : 4, W = g.win, W1 = W / 3, W2 = W1 / 2;
  const tw1 = Math.ceil(W1 / 2), tw2 = Math.ceil(W2 / 2);
  const maxStrips1 = Math.ceil(Math.ceil(W1 / 2) / STRIP_TILES), maxStrips2 = Math.ceil(Math.ceil(W2 / 2) / STRIP_TILES);
  const S = GPUBufferUsage.STORAGE;
  const skip1 = device.createBuffer({ size: W1 * W1 * v3.c14 * 4 * wide, usage: S });
  const f2a = device.createBuffer({ size: W2 * W2 * v3.c24 * 4 * wide, usage: S });
  const f2b = device.createBuffer({ size: W2 * W2 * v3.c24 * 4 * wide, usage: S });
  // Fused Winograd GEMM+inverse consumes bufV directly with zero M-buffer allocation (only ci4 needed, even-padded for mat2x4<f16>).
  const maxVVec4 = Math.max(...v3.steps.filter((s) => s.kind === 'wino3x3').map((s) => Math.ceil(((s.scale === 3 ? tw1 : tw2) * STRIP_TILES) / 2) * 2 * s.ci4));
  const bufV = device.createBuffer({ size: 16 * maxVVec4 * 4 * wide, usage: S });
  const grp = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindGroupEntry[]} */ entries) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries });
  const A = Math.max(256, device.limits?.minUniformBufferOffsetAlignment || 256), W32 = A / 4;
  const at = (/** @type {number} */ k, /** @type {number} */ size) => ({ offset: k * A, size });

  // Pre-compute buffer routing and uniform slot counts once for the fixed step plan.
  const downIdx = v3.steps.findIndex((s) => s.kind === 'down');
  let cur1 = 3, cur2 = 0; // 0 = f2a, 1 = f2b
  let upBufId = 3, totalUniSlots = 1; // slot 0 = prep
  /** @type {{ step: V3Step, src: GPUBuffer, dst: GPUBuffer, skipBuf: GPUBuffer, uniBase: number, maxStrips: number, stage: number }[]} */
  const plan = [];
  for (let i = 0; i < v3.steps.length; i++) {
    const st = v3.steps[i], stage = 2 + i;
    if (st.kind === 'down') {
      plan.push({ step: st, src: skip1, dst: f2a, skipBuf: skip1, uniBase: totalUniSlots, maxStrips: 1, stage });
      totalUniSlots += 1; cur2 = 0;
    } else if (st.scale === 6) {
      const src = cur2 === 0 ? f2a : f2b, maxStrips = maxStrips2;
      if (st.outShuf === 2) {
        plan.push({ step: st, src, dst: bufs[3], skipBuf: skip1, uniBase: totalUniSlots, maxStrips, stage });
        cur1 = 3;
      } else {
        const dst = cur2 === 0 ? f2b : f2a;
        plan.push({ step: st, src, dst, skipBuf: src, uniBase: totalUniSlots, maxStrips, stage });
        cur2 ^= 1;
      }
      totalUniSlots += 2 * maxStrips;
    } else {
      const src = bufs[cur1], alt = cur1 === 3 ? 4 : 3, maxStrips = maxStrips1;
      if (i === downIdx - 1) {
        plan.push({ step: st, src, dst: skip1, skipBuf: src, uniBase: totalUniSlots, maxStrips, stage });
      } else if (st.outShuf === 3) {
        plan.push({ step: st, src, dst: bufs[alt], skipBuf: src, uniBase: totalUniSlots, maxStrips, stage });
        upBufId = alt;
      } else {
        plan.push({ step: st, src, dst: bufs[alt], skipBuf: src, uniBase: totalUniSlots, maxStrips, stage });
        cur1 = alt;
      }
      totalUniSlots += 2 * maxStrips;
    }
  }
  const packBufId = upBufId === 3 ? 4 : 3, packStage = 2 + v3.steps.length, headStage = packStage + 1;

  /** @type {Map<GPUBuffer, { cfg: GPUBuffer, size: string, bgPrep: GPUBindGroup, bgPack: GPUBindGroup, bgHead: GPUBindGroup, bgSteps: any[] }>} */
  const slots = new Map();
  const slotFor = (/** @type {GPUBuffer} */ valid) => {
    let s = slots.get(valid);
    if (s) return s;
    const cfg = device.createBuffer({ size: totalUniSlots * A, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bgPrep = grp(v3.pipes.prep, [
      { binding: 0, resource: { buffer: bufs[g.mosaic] } }, { binding: 1, resource: { buffer: bufs[g.sigma] } },
      { binding: 2, resource: { buffer: bufs[3] } }, { binding: 3, resource: { buffer: cfg, ...at(0, 16) } },
    ]);
    const bgSteps = plan.map((p) => {
      if (p.step.kind === 'down') {
        return grp(v3.pipes.down, [
          { binding: 0, resource: { buffer: p.src } }, { binding: 1, resource: { buffer: v3.wBuf } },
          { binding: 2, resource: { buffer: p.dst } }, { binding: 3, resource: { buffer: cfg, ...at(p.uniBase, 32) } },
        ]);
      }
      const list = [];
      for (let si = 0; si < p.maxStrips; si++) {
        const u0 = p.uniBase + 2 * si;
        const bgIn = grp(v3.pipes.wIn, [{ binding: 0, resource: { buffer: p.src } }, { binding: 1, resource: { buffer: bufV } }, { binding: 2, resource: { buffer: cfg, ...at(u0, 48) } }]);
        const bgFused = p.step.outShuf === 3
          ? grp(v3.pipes.wFusedShuf3, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: v3.wBuf } }, { binding: 2, resource: { buffer: p.dst } }, { binding: 3, resource: { buffer: cfg, ...at(u0 + 1, 48) } }, { binding: 4, resource: { buffer: valid } }])
          : p.step.outShuf === 2
            ? grp(v3.pipes.wFusedUp2, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: v3.wBuf } }, { binding: 2, resource: { buffer: p.skipBuf } }, { binding: 3, resource: { buffer: p.dst } }, { binding: 4, resource: { buffer: cfg, ...at(u0 + 1, 48) } }, { binding: 5, resource: { buffer: valid } }])
            : grp(v3.pipes.wFusedHwc, [{ binding: 0, resource: { buffer: bufV } }, { binding: 1, resource: { buffer: v3.wBuf } }, { binding: 2, resource: { buffer: p.skipBuf } }, { binding: 3, resource: { buffer: p.dst } }, { binding: 4, resource: { buffer: cfg, ...at(u0 + 1, 48) } }, { binding: 5, resource: { buffer: valid } }]);
        list.push({ bgIn, bgFused });
      }
      return list;
    });
    const bgPack = grp(v3.pipes.packHead3, [
      { binding: 0, resource: { buffer: bufs[upBufId] } }, { binding: 1, resource: { buffer: bufs[g.mosaic] } },
      { binding: 2, resource: { buffer: bufs[packBufId] } }, { binding: 3, resource: { buffer: valid } },
    ]);
    const bgHead = grp(v3.pipes.head36, [
      { binding: 0, resource: { buffer: bufs[packBufId] } }, { binding: 1, resource: { buffer: v3.hBuf } },
      { binding: 2, resource: { buffer: bufs[g.sigma] } }, { binding: 3, resource: { buffer: bufs[g.output] } },
      { binding: 4, resource: { buffer: valid } },
    ]);
    s = { cfg, size: '', bgPrep, bgPack, bgHead, bgSteps };
    slots.set(valid, s);
    return s;
  };

  /** @param {GPUBuffer} valid @param {number} vw @param {number} vh */
  const passes = (valid, vw, vh) => {
    const s = slotFor(valid);
    const pw1 = Math.min(W1, Math.ceil(vw / 3)), ph1 = Math.min(W1, Math.ceil(vh / 3));
    const pw2 = pw1 >> 1, ph2 = ph1 >> 1, size = `${vw},${vh}`;
    const u = s.size === size ? null : new Uint32Array(totalUniSlots * W32);
    if (u) u.set([pw1, ph1, vw, vh], 0);
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number][]} */
    const out = [[v3.pipes.prep, s.bgPrep, Math.ceil(pw1 / 16), Math.ceil(ph1 / 4), 1, false, 1]];
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i], st = p.step;
      if (st.kind === 'down') {
        if (u) u.set([pw2, ph2, st.c14, st.c24, W1, W2, f16 ? st.wOff >> 1 : st.wOff, f16 ? st.bOff >> 1 : st.bOff], p.uniBase * W32);
        out.push([v3.pipes.down, s.bgSteps[i], Math.ceil(pw2 / 32), Math.ceil(ph2 / 4), Math.ceil(st.c24 / 2), false, p.stage]);
        continue;
      }
      const pw = st.scale === 3 ? pw1 : pw2, ph = st.scale === 3 ? ph1 : ph2, sw = st.scale === 3 ? W1 : W2;
      const tw = Math.ceil(pw / 2), th = Math.ceil(ph / 2), strips = Math.ceil(th / STRIP_TILES);
      const fusedPipe = st.outShuf === 3 ? v3.pipes.wFusedShuf3 : st.outShuf === 2 ? v3.pipes.wFusedUp2 : v3.pipes.wFusedHwc;
      const uOff = f16 ? st.uOff >> 1 : st.uOff, bOff = f16 ? st.bOff >> 1 : st.bOff;
      const extra = st.outShuf === 3 ? st.cout : st.outShuf === 2 ? v3.c14 : st.skip ? 1 : 0;
      const dstStride = st.outShuf === 2 ? W1 : sw;
      for (let si = 0; si < strips; si++) {
        const ty0 = si * STRIP_TILES, thS = Math.min(STRIP_TILES, th - ty0), nT = tw * thS, u0 = p.uniBase + 2 * si;
        const nUnits = f16 ? (nT + 1) >> 1 : nT, vStride = f16 ? nUnits * 2 : nT;
        if (u) {
          u.set([pw, ph, st.ci4, st.preAct ? 1 : 0, tw, thS, ty0, sw, vStride, 0, 0, 0], u0 * W32);
          u.set([pw, ph, st.ci4, st.co4, uOff, bOff, extra, tw, thS, ty0, dstStride, nUnits], (u0 + 1) * W32);
        }
        const b = s.bgSteps[i][si];
        out.push(
          [v3.pipes.wIn, b.bgIn, Math.ceil(tw / 16), Math.ceil(thS / 4), st.ci4, false, p.stage],
          [fusedPipe, b.bgFused, Math.ceil(nUnits / 8), 1, Math.ceil(st.co4 / 8), true, p.stage],
        );
      }
    }
    if (u) { device.queue.writeBuffer(s.cfg, 0, u); s.size = size; }
    out.push(
      [v3.pipes.packHead3, s.bgPack, Math.ceil(vw / 16), Math.ceil(vh / 4), 1, false, packStage],
      [v3.pipes.head36, s.bgHead, Math.ceil(vw / (f16 ? 192 : 96)), Math.ceil(vh / 24), 36, true, headStage],
    );
    return out;
  };
  return {
    passes,
    stageCount: headStage,
    spare: [bufV, skip1, f2a, f2b],
    destroy: () => {
      skip1.destroy(); f2a.destroy(); f2b.destroy(); bufV.destroy();
      for (const s of slots.values()) s.cfg.destroy();
      slots.clear();
    },
  };
}

/** Compiles and proves X-Trans V3 Model B if deployed under `nets/xtrans-v3/<kind>/`. Returns null on absence/failure.
 * @param {GPUDevice} device @param {'f16' | 'f32'} kind @param {number} [limit] @param {URL} [baseDir] */
export async function tryCompileV3Unet(device, kind, limit = 0.02, baseDir = V3_DIR) {
  const fetched = await fetchV3Unet(kind, baseDir);
  if (!fetched) return null;
  let wBuf = /** @type {GPUBuffer | null} */ (null), hBuf = /** @type {GPUBuffer | null} */ (null);
  try {
    const { manifest, weightsBin } = fetched;
    const f16 = kind === 'f16' && device.features.has('shader-f16');
    if (kind === 'f16' && !f16) return null;
    const built = await buildV3Weights(manifest, weightsBin);
    wBuf = device.createBuffer({ size: built.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(wBuf, 0, built.data);
    hBuf = device.createBuffer({ size: built.headSlice.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(hBuf, 0, built.headSlice);
    const win = manifest.window[0], pipes = await compileV3Shaders(device, f16, win, built.head);
    /** @type {V3Compiled} */
    const compiled = { manifest, steps: built.steps, c14: built.c14, c24: built.c24, head: built.head, pipes, wBuf, hBuf };
    // Halo 45 guarantees 45..50 px context after 6-px CFA snap AND CORE = 1056 - 2*45 - 6 = 960 === STARFISH_CORE (1 window per block).
    const halo = Math.min(manifest.halo, Math.floor((win - 960 - 6) / 2));
    const wide = f16 ? 2 : 4, W1 = win / 3, f32Plane = win * win * 4, f1Bytes = W1 * W1 * built.c14 * 4 * wide;
    /** @type {import('./neural.js').Graph} */
    const g = {
      kind, win, halo, headroom: manifest.headroom !== false, cfa: manifest.cfa,
      sizes: [win * win * wide, win * win * wide, 3 * win * win * wide, Math.max(4 * win * win * wide, 3 * f32Plane, f1Bytes), Math.max(4 * f32Plane, f1Bytes)],
      files: [null, null, null, null, null], mosaic: 0, sigma: 1, output: 2, ops: [], weights: new Map(),
    };
    const off = await proofV3Unet(device, g, compiled, manifest.halo, limit);
    return { g, compiled, off };
  } catch (err) {
    console.warn('X-Trans V3 fallback to Starfish v0.2:', err);
    wBuf?.destroy(); hBuf?.destroy();
    return null;
  }
}

const halfOf = (/** @type {number} */ v) => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? 0 : e >= 31 ? 31744 : (e << 10) | m; };

/** Verifies V3 Model B on the exact 120x120 grey-slope PROOF (matching xtrans_v3/export_wgpu.py verify_proof_and_wino_f16).
 * @param {GPUDevice} device @param {import('./neural.js').Graph} g @param {V3Compiled} v3 @param {number} [halo] @param {number} [limit] */
export async function proofV3Unet(device, g, v3, halo = 48, limit = 0.02) {
  const N = Math.max(96, Math.ceil((2 * halo + 24) / 12) * 12), WIN = g.win, wide = g.kind === 'f16' ? 2 : 4;
  const slope = (/** @type {number} */ x, /** @type {number} */ y) => 0.15 + 0.5 * (x / N) + 0.2 * (y / N);
  const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const bufs = g.sizes.map((size) => device.createBuffer({ size, usage: S }));
  const valid = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const back = device.createBuffer({ size: 3 * N * wide, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const run = v3Runner(device, g, v3, bufs);
  try {
    const row = (/** @type {(x: number, y: number) => number} */ of, /** @type {number} */ y) => (wide === 2 ? Uint16Array.from({ length: N }, (_, x) => halfOf(of(x, y))) : Float32Array.from({ length: N }, (_, x) => of(x, y)));
    for (let y = 0; y < N; y++) { device.queue.writeBuffer(bufs[g.mosaic], y * WIN * wide, row(slope, y)); device.queue.writeBuffer(bufs[g.sigma], y * WIN * wide, row(() => 0.002, y)); }
    device.queue.writeBuffer(valid, 0, new Uint32Array([N, N, 0, 0]));
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    for (const [p, b, x, y, z] of run.passes(valid, N, N)) { pass.setPipeline(p); pass.setBindGroup(0, b); pass.dispatchWorkgroups(x, y, z); }
    pass.end();
    const Y = N / 2;
    for (let c = 0; c < 3; c++) enc.copyBufferToBuffer(bufs[g.output], (c * WIN * WIN + Y * WIN) * wide, back, c * N * wide, N * wide);
    device.queue.submit([enc.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const got = wide === 2 ? Array.from(new Uint16Array(back.getMappedRange()), unhalf) : Array.from(new Float32Array(back.getMappedRange()));
    let off = 0;
    for (let c = 0; c < 3; c++) for (let x = halo; x < N - halo; x++) off = Math.max(off, Math.abs(got[c * N + x] - slope(x, Y)));
    if (!(off <= limit)) throw new Error(`xtrans-v3 proof failed (off by ${off})`);
    return off;
  } finally { run.destroy(); valid.destroy(); back.destroy(); bufs.forEach((b) => b.destroy()); }
}
