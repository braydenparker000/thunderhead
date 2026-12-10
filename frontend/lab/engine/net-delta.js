// @ts-check
// Project Apex V4 Weight Loader & GPU DPI Weight Blender (XD 0% -> 100%).
// Loads `manifest.json` (format: "thunderhead-apex-v4", f16 or f32) + `weights.bin`, plus optional
// per-tensor int8 perceptual delta `xd_delta_manifest.json` + `xd_delta_int8.bin` (export_wgpu_v4.py).
// Blends `W_eff = W_base + xd * (int8_delta * scale)` directly on GPU storage buffers in < 1 ms on slider
// settle, then transforms every fused 3x3 trunk conv into Winograd U[16, co4, ci4, 4, 4] and packs the
// 36-phase OutlierSafePhaseBankHead weights on GPU — ZERO inference-time overhead at any XD setting!

import { unhalf } from './net-wino.js';

/** @typedef {{ name: string, shape: number[], offset: number, numel: number }} TensorDesc
 * @typedef {{ format: string, arch_version?: number, down_op?: string, up_op?: string, head_edge_span?: string, kind: 'f16' | 'f32', total_params: number, weights_bytes: number, tensors: TensorDesc[] }} V4Manifest
 * @typedef {{ name: string, shape: number[], offset: number, numel: number, scale: number }} DeltaTensorDesc
 * @typedef {{ format: string, arch_version?: number, total_params: number, delta_bytes: number, tensors: DeltaTensorDesc[] }} V4DeltaManifest
 * @typedef {{ wOff: number, bOff: number, uOff: number, biasOutOff: number, cin: number, cout: number, ci4: number, co4: number, shuf2?: boolean }} WinoConvPlan
 * @typedef {{ wOff: number, bOff: number, outWOff: number, outBOff: number, cin4x: number, cout: number, ci4: number, co4: number }} DownPackPlan
 * @typedef {{ w0Off: number, b0Off: number, w1Off: number, b1Off: number, outOff: number, hidden: number, nv: number }} HeadPackPlan */

export const FORMAT_V4 = 'thunderhead-apex-v4';
export const FORMAT_DELTA = 'thunderhead-apex-v4-xd-delta-int8';

/** Validates an Apex V4 manifest JSON object. @param {any} m @returns {m is V4Manifest} */
export function isApexV4Manifest(m) {
  return !!m && m.format === FORMAT_V4 && (m.kind === 'f16' || m.kind === 'f32') && Array.isArray(m.tensors) && m.tensors.length > 0;
}

/** Validates an Apex V4 int8 XD delta manifest. @param {any} m @returns {m is V4DeltaManifest} */
export function isDeltaManifest(m) {
  return !!m && m.format === FORMAT_DELTA && Array.isArray(m.tensors) && m.tensors.length > 0;
}

/** Infers Apex V4 architecture parameters (`archVersion`, `headEdgeSpan`, `c1..c3`, block counts, `headHidden`) from manifest tensor shapes.
 * Supports both V4.1 (`arch_version: 1`: avgpool/bilinear) and V4.2/V4.3 (`arch_version: 2`: PixelUnshuffle+1x1 / PixelShuffle+add / luminance edge span).
 * @param {V4Manifest} manifest */
export function inspectV4Arch(manifest) {
  const byName = new Map(manifest.tensors.map((t) => [t.name, t]));
  const req = (/** @type {string} */ n) => { const t = byName.get(n); if (!t) throw new Error(`apex-v4: missing tensor ${n}`); return t; };
  const archVersion = manifest.arch_version === 2 || byName.has('down1_proj.weight') ? 2 : 1;
  const headEdgeSpan = manifest.head_edge_span || (archVersion >= 2 ? 'luminance' : 'cfa');
  const c1 = req('stem.conv3.weight').shape[0];
  const c2 = req(archVersion === 2 ? 'down1_proj.weight' : 'down1.conv3.weight').shape[0];
  const c3 = req(archVersion === 2 ? 'down2_proj.weight' : 'down2.conv3.weight').shape[0];
  const headHidden = req('head.w0').shape[1];
  const countBlocks = (/** @type {string} */ pfx) => {
    let k = 0; while (byName.has(`${pfx}.${k}.conv.conv3.weight`)) k++; return k;
  };
  const scaMid = req('mid_sca.fc1.weight').shape[0];
  return {
    archVersion, headEdgeSpan, c1, c2, c3, scaMid, headHidden,
    enc1N: countBlocks('enc1'), enc2N: countBlocks('enc2'), mid3N: countBlocks('mid3'),
    dec2N: countBlocks('dec2'), dec1N: countBlocks('dec1'),
    byName,
  };
}

/** Decodes raw `weights.bin` (`f16` or `f32`) to a Float32Array (CPU reference & unit verification).
 * @param {ArrayBuffer} buf @param {'f16' | 'f32'} kind */
export function decodeWeightsCpu(buf, kind) {
  if (kind === 'f32') return new Float32Array(buf.slice(0));
  const u16 = new Uint16Array(buf), out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) out[i] = unhalf(u16[i]);
  return out;
}

/** Exact CPU reference DPI weight blend: `W_eff = W_base + xd * (int8_delta * scale)`.
 * @param {Float32Array} base @param {Int8Array | null} deltaI8 @param {V4DeltaManifest | null} deltaManifest @param {number} xd */
export function blendWeightsCpu(base, deltaI8, deltaManifest, xd) {
  const out = new Float32Array(base);
  const a = Math.max(0, Math.min(1, xd));
  if (!deltaI8 || !deltaManifest || a <= 0) return out;
  for (const t of deltaManifest.tensors) {
    const s = a * t.scale, off = t.offset, end = off + t.numel;
    for (let i = off; i < end; i++) out[i] += deltaI8[i] * s;
  }
  return out;
}

/** Exact CPU Winograd F(2x2, 3x3) filter transform `U = G g G^T`, laid out as `U[16, co4, ci4, 4_ii, 4_oo]` (matching `net-wino.js`).
 * @param {Float32Array} w `[cout, cin, 3, 3]` @param {number} cout @param {number} cin */
export function winoTransformCpu(w, cout, cin) {
  const ciPad = Math.ceil(cin / 4) * 4, coPad = Math.ceil(cout / 4) * 4;
  const ci4 = ciPad >> 2, co4 = coPad >> 2, pStep = co4 * ci4 * 16;
  const U = new Float32Array(16 * pStep);
  for (let oc = 0; oc < cout; oc++) {
    const o4 = oc >> 2, oo = oc & 3;
    for (let ic = 0; ic < cin; ic++) {
      const b = (oc * cin + ic) * 9;
      const f0 = w[b], f1 = w[b + 1], f2 = w[b + 2], f3 = w[b + 3], f4 = w[b + 4], f5 = w[b + 5], f6 = w[b + 6], f7 = w[b + 7], f8 = w[b + 8];
      const t00 = f0, t01 = f1, t02 = f2;
      const t10 = 0.5 * (f0 + f3 + f6), t11 = 0.5 * (f1 + f4 + f7), t12 = 0.5 * (f2 + f5 + f8);
      const t20 = 0.5 * (f0 - f3 + f6), t21 = 0.5 * (f1 - f4 + f7), t22 = 0.5 * (f2 - f5 + f8);
      const t30 = f6, t31 = f7, t32 = f8;
      const i4 = ic >> 2, ii = ic & 3, d = ((o4 * ci4 + i4) * 4 + ii) * 4 + oo;
      U[d] = t00; U[pStep + d] = 0.5 * (t00 + t01 + t02); U[2 * pStep + d] = 0.5 * (t00 - t01 + t02); U[3 * pStep + d] = t02;
      U[4 * pStep + d] = t10; U[5 * pStep + d] = 0.5 * (t10 + t11 + t12); U[6 * pStep + d] = 0.5 * (t10 - t11 + t12); U[7 * pStep + d] = t12;
      U[8 * pStep + d] = t20; U[9 * pStep + d] = 0.5 * (t20 + t21 + t22); U[10 * pStep + d] = 0.5 * (t20 - t21 + t22); U[11 * pStep + d] = t22;
      U[12 * pStep + d] = t30; U[13 * pStep + d] = 0.5 * (t30 + t31 + t32); U[14 * pStep + d] = 0.5 * (t30 - t31 + t32); U[15 * pStep + d] = t32;
    }
  }
  return U;
}

// ── GPU Shaders: DPI int8 Weight Blender + Winograd / Down1x1 / PhaseBank Head Packers ────────────────────────────────

const BLEND_WGSL = (/** @type {boolean} */ baseF16) => /* wgsl */ `
struct Cfg { offset: u32, numel: u32, scaleXd: f32, hasDelta: u32 }
@group(0) @binding(0) var<storage, read> base: array<${baseF16 ? 'u32' : 'f32'}>;
@group(0) @binding(1) var<storage, read> delta: array<u32>;
@group(0) @binding(2) var<storage, read_write> eff: array<f32>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn readBase(i: u32) -> f32 {
  ${baseF16 ? 'return unpack2x16float(base[i >> 1u])[i & 1u];' : 'return base[i];'}
}
fn readI8(i: u32) -> f32 {
  let w = delta[i >> 2u];
  let shift = (i & 3u) * 8u;
  let signedByte = extractBits(bitcast<i32>(w), shift, 8u);
  return f32(signedByte);
}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= cfg.numel) { return; }
  let i = cfg.offset + id.x;
  var v = readBase(i);
  if (cfg.hasDelta != 0u) { v = fma(readI8(i), cfg.scaleXd, v); }
  eff[i] = v;
}`;

const WINO_XFORM_WGSL = (/** @type {boolean} */ outF16) => /* wgsl */ `
${outF16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
struct Cfg { wOff: u32, bOff: u32, uOff: u32, biasOutOff: u32, cin: u32, cout: u32, ci4: u32, co4: u32, shuf2: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> eff: array<f32>;
@group(0) @binding(1) var<storage, read_write> U: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: Cfg;
fn srcOc(oc: u32) -> u32 {
  if (c.shuf2 == 0u) { return oc; }
  let baseCh = c.cout >> 2u;
  return (oc % baseCh) * 4u + (oc / baseCh);
}
fn rd(oc: u32, ic: u32, k: u32) -> f32 {
  if (oc >= c.cout || ic >= c.cin) { return 0.0; }
  return eff[c.wOff + (srcOc(oc) * c.cin + ic) * 9u + k];
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let i4 = g.x; let o4 = g.y;
  if (i4 >= c.ci4 || o4 >= c.co4) { return; }
  let pStep = c.co4 * c.ci4 * 4u;
  for (var ii = 0u; ii < 4u; ii++) {
    let ic = i4 * 4u + ii;
    var f0 = vec4f(0.0); var f1 = vec4f(0.0); var f2 = vec4f(0.0);
    var f3 = vec4f(0.0); var f4 = vec4f(0.0); var f5 = vec4f(0.0);
    var f6 = vec4f(0.0); var f7 = vec4f(0.0); var f8 = vec4f(0.0);
    for (var oo = 0u; oo < 4u; oo++) {
      let oc = o4 * 4u + oo;
      f0[oo] = rd(oc, ic, 0u); f1[oo] = rd(oc, ic, 1u); f2[oo] = rd(oc, ic, 2u);
      f3[oo] = rd(oc, ic, 3u); f4[oo] = rd(oc, ic, 4u); f5[oo] = rd(oc, ic, 5u);
      f6[oo] = rd(oc, ic, 6u); f7[oo] = rd(oc, ic, 7u); f8[oo] = rd(oc, ic, 8u);
    }
    let t00 = f0; let t01 = f1; let t02 = f2;
    let t10 = 0.5 * (f0 + f3 + f6); let t11 = 0.5 * (f1 + f4 + f7); let t12 = 0.5 * (f2 + f5 + f8);
    let t20 = 0.5 * (f0 - f3 + f6); let t21 = 0.5 * (f1 - f4 + f7); let t22 = 0.5 * (f2 - f5 + f8);
    let t30 = f6; let t31 = f7; let t32 = f8;
    let d = c.uOff + (o4 * c.ci4 + i4) * 4u + ii;
    U[d + 0u * pStep] = vec4<T>(t00); U[d + 1u * pStep] = vec4<T>(0.5 * (t00 + t01 + t02));
    U[d + 2u * pStep] = vec4<T>(0.5 * (t00 - t01 + t02)); U[d + 3u * pStep] = vec4<T>(t02);
    U[d + 4u * pStep] = vec4<T>(t10); U[d + 5u * pStep] = vec4<T>(0.5 * (t10 + t11 + t12));
    U[d + 6u * pStep] = vec4<T>(0.5 * (t10 - t11 + t12)); U[d + 7u * pStep] = vec4<T>(t12);
    U[d + 8u * pStep] = vec4<T>(t20); U[d + 9u * pStep] = vec4<T>(0.5 * (t20 + t21 + t22));
    U[d + 10u * pStep] = vec4<T>(0.5 * (t20 - t21 + t22)); U[d + 11u * pStep] = vec4<T>(t22);
    U[d + 12u * pStep] = vec4<T>(t30); U[d + 13u * pStep] = vec4<T>(0.5 * (t30 + t31 + t32));
    U[d + 14u * pStep] = vec4<T>(0.5 * (t30 - t31 + t32)); U[d + 15u * pStep] = vec4<T>(t32);
  }
  if (i4 == 0u) {
    var bv = vec4f(0.0);
    for (var oo = 0u; oo < 4u; oo++) { let oc = o4 * 4u + oo; if (oc < c.cout) { bv[oo] = eff[c.bOff + srcOc(oc)]; } }
    U[c.biasOutOff + o4] = vec4<T>(bv);
  }
}`;

const DOWN_PACK_WGSL = (/** @type {boolean} */ outF16) => /* wgsl */ `
${outF16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
struct Cfg { wOff: u32, bOff: u32, outWOff: u32, outBOff: u32, cin4x: u32, cout: u32, ci4: u32, co4: u32 }
@group(0) @binding(0) var<storage, read> eff: array<f32>;
@group(0) @binding(1) var<storage, read_write> U: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: Cfg;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let c4 = g.x; let o4 = g.y;
  if (c4 >= c.ci4 || o4 >= c.co4) { return; }
  let wb = c.outWOff + (o4 * c.ci4 + c4) * 16u;
  for (var s = 0u; s < 4u; s++) {
    for (var k = 0u; k < 4u; k++) {
      let ic = (c4 * 4u + k) * 4u + s;
      var v = vec4f(0.0);
      for (var oo = 0u; oo < 4u; oo++) {
        let oc = o4 * 4u + oo;
        if (oc < c.cout && ic < c.cin4x) { v[oo] = eff[c.wOff + oc * c.cin4x + ic]; }
      }
      U[wb + s * 4u + k] = vec4<T>(v);
    }
  }
  if (c4 == 0u) {
    var bv = vec4f(0.0);
    for (var oo = 0u; oo < 4u; oo++) { let oc = o4 * 4u + oo; if (oc < c.cout) { bv[oo] = eff[c.bOff + oc]; } }
    U[c.outBOff + o4] = vec4<T>(bv);
  }
}`;

const HEAD_PACK_WGSL = (/** @type {boolean} */ outF16) => /* wgsl */ `
${outF16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
struct Cfg { w0Off: u32, b0Off: u32, w1Off: u32, b1Off: u32, outOff: u32, hid: u32, nv: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> eff: array<f32>;
@group(0) @binding(1) var<storage, read_write> U: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: Cfg;
@compute @workgroup_size(16, 1, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let h4 = g.x; let bk = g.y;
  if (h4 >= c.nv || bk >= 36u) { return; }
  let bStride = 73u * c.nv; let bOut = c.outOff + bk * bStride;
  for (var k = 0u; k < 9u; k++) {
    for (var ch = 0u; ch < 8u; ch++) {
      var v = vec4f(0.0);
      for (var q = 0u; q < 4u; q++) {
        let h = h4 * 4u + q;
        if (h < c.hid) { v[q] = eff[c.w0Off + ((bk * c.hid + h) * 8u + ch) * 9u + k]; }
      }
      U[bOut + (k * 8u + ch) * c.nv + h4] = vec4<T>(v);
    }
  }
  var bv = vec4f(0.0);
  for (var q = 0u; q < 4u; q++) { let h = h4 * 4u + q; if (h < c.hid) { bv[q] = eff[c.b0Off + bk * c.hid + h]; } }
  U[bOut + 72u * c.nv + h4] = vec4<T>(bv);
  if (bk == 0u) {
    let w1Base = c.outOff + 36u * bStride;
    for (var ch = 0u; ch < 3u; ch++) {
      var wv = vec4f(0.0);
      for (var q = 0u; q < 4u; q++) { let h = h4 * 4u + q; if (h < c.hid) { wv[q] = eff[c.w1Off + ch * c.hid + h]; } }
      U[w1Base + ch * c.nv + h4] = vec4<T>(wv);
    }
    if (h4 == 0u) { U[w1Base + 3u * c.nv] = vec4<T>(vec4f(eff[c.b1Off], eff[c.b1Off + 1u], eff[c.b1Off + 2u], 0.0)); }   // (built as f32, then converted: WGSL has no vec4<f16>(f32, …) constructor)
  }
}`;

/** Pads an ArrayBuffer to a 4-byte multiple for WebGPU `writeBuffer`. @param {ArrayBuffer} ab */
function pad4(ab) {
  const n = Math.ceil(Math.max(4, ab.byteLength) / 4) * 4;
  if (n === ab.byteLength) return ab;
  const out = new Uint8Array(n); out.set(new Uint8Array(ab)); return out.buffer;
}

/** Creates a GPU DPI Weight Blender + Winograd/Down1x1/PhaseBank packer for an Apex V4 bundle.
 * `blend(xd)` updates `effBuf` (f32 raw tensors) and optionally `winoBuf` (f16/f32 packed Winograd U, biases, down1x1 & head36) in one GPU submit.
 * @param {GPUDevice} device @param {V4Manifest} manifest @param {ArrayBuffer} weightsBin
 * @param {V4DeltaManifest | null} [deltaManifest] @param {ArrayBuffer | null} [deltaBin]
 * @param {{ winoKind?: 'f16' | 'f32', convPlans?: WinoConvPlan[], downPlans?: DownPackPlan[], headPlan?: HeadPackPlan | null, winoVec4Count?: number }} [o] */
export async function createDeltaBlender(device, manifest, weightsBin, deltaManifest = null, deltaBin = null, o = {}) {
  const baseF16 = manifest.kind === 'f16', S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  const basePadded = pad4(weightsBin);
  const baseBuf = device.createBuffer({ size: basePadded.byteLength, usage: S });
  device.queue.writeBuffer(baseBuf, 0, basePadded);
  const deltaPadded = deltaBin ? pad4(deltaBin) : new ArrayBuffer(4);
  const deltaBuf = device.createBuffer({ size: deltaPadded.byteLength, usage: S });
  device.queue.writeBuffer(deltaBuf, 0, deltaPadded);
  const effBuf = device.createBuffer({ size: Math.max(4, manifest.total_params * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });

  const winoF16 = (o.winoKind || manifest.kind) === 'f16' && device.features.has('shader-f16');
  const winoBuf = o.winoVec4Count ? device.createBuffer({ size: Math.max(16, o.winoVec4Count * (winoF16 ? 8 : 16)), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }) : null;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const nConvs = o.convPlans?.length || 0, nDowns = o.downPlans?.length || 0, headPlan = o.headPlan || null;
  const [blendPipe, winoPipe, downPipe, headPipe] = await Promise.all([
    mk(BLEND_WGSL(baseF16)),
    winoBuf && nConvs ? mk(WINO_XFORM_WGSL(winoF16)) : Promise.resolve(null),
    winoBuf && nDowns ? mk(DOWN_PACK_WGSL(winoF16)) : Promise.resolve(null),
    winoBuf && headPlan ? mk(HEAD_PACK_WGSL(winoF16)) : Promise.resolve(null),
  ]);

  const deltaByName = new Map((deltaManifest?.tensors || []).map((t) => [t.name, t]));
  const align = Math.max(256, device.limits?.minUniformBufferOffsetAlignment || 256), w32 = align >> 2;
  const nTensors = manifest.tensors.length;
  const blendUni = device.createBuffer({ size: Math.max(align, nTensors * align), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blendBgs = manifest.tensors.map((_, idx) => device.createBindGroup({
    layout: blendPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: baseBuf } }, { binding: 1, resource: { buffer: deltaBuf } },
      { binding: 2, resource: { buffer: effBuf } }, { binding: 3, resource: { buffer: blendUni, offset: idx * align, size: 16 } },
    ],
  }));

  const mkPackBgs = (/** @type {GPUComputePipeline} */ pipe, /** @type {number[][]} */ rows, /** @type {number} */ uniBytes) => {
    const uni = device.createBuffer({ size: rows.length * align, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const u = new Uint32Array(rows.length * w32);
    rows.forEach((r, idx) => u.set(r, idx * w32));
    device.queue.writeBuffer(uni, 0, u);
    const bgs = rows.map((_, idx) => device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: effBuf } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (winoBuf) } },
        { binding: 2, resource: { buffer: uni, offset: idx * align, size: uniBytes } },
      ],
    }));
    return { uni, bgs };
  };

  const winoPack = winoPipe && winoBuf && o.convPlans?.length
    ? mkPackBgs(winoPipe, o.convPlans.map((p) => [p.wOff, p.bOff, p.uOff, p.biasOutOff, p.cin, p.cout, p.ci4, p.co4, p.shuf2 ? 1 : 0, 0, 0, 0]), 48)
    : null;
  const downPack = downPipe && winoBuf && o.downPlans?.length
    ? mkPackBgs(downPipe, o.downPlans.map((p) => [p.wOff, p.bOff, p.outWOff, p.outBOff, p.cin4x, p.cout, p.ci4, p.co4]), 32)
    : null;
  const headPack = headPipe && winoBuf && headPlan
    ? mkPackBgs(headPipe, [[headPlan.w0Off, headPlan.b0Off, headPlan.w1Off, headPlan.b1Off, headPlan.outOff, headPlan.hidden, headPlan.nv, 0]], 32)
    : null;

  let currentXd = -1;
  /** Blends `W_eff = W_base + xd * (int8_delta * scale)` and refreshes packed Winograd/Down/Head tensors on GPU when `xd` moved. @param {number} xd */
  function blend(xd) {
    const a = Math.max(0, Math.min(1, Number.isFinite(xd) ? xd : 0));
    if (a === currentXd) return false;
    currentXd = a;
    const raw = new ArrayBuffer(nTensors * align), u32 = new Uint32Array(raw), f32 = new Float32Array(raw);
    manifest.tensors.forEach((t, idx) => {
      const dt = deltaByName.get(t.name), has = !!(dt && deltaBin && a > 0 && dt.offset === t.offset && dt.numel === t.numel);
      const b = idx * w32;
      u32[b] = t.offset; u32[b + 1] = t.numel; f32[b + 2] = has ? a * dt.scale : 0; u32[b + 3] = has ? 1 : 0;
    });
    device.queue.writeBuffer(blendUni, 0, raw);
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(blendPipe);
    manifest.tensors.forEach((t, idx) => { pass.setBindGroup(0, blendBgs[idx]); pass.dispatchWorkgroups(Math.ceil(t.numel / 256)); });
    if (winoPipe && winoPack && o.convPlans) {
      pass.setPipeline(winoPipe);
      o.convPlans.forEach((p, idx) => { pass.setBindGroup(0, winoPack.bgs[idx]); pass.dispatchWorkgroups(Math.ceil(p.ci4 / 8), Math.ceil(p.co4 / 8)); });
    }
    if (downPipe && downPack && o.downPlans) {
      pass.setPipeline(downPipe);
      o.downPlans.forEach((p, idx) => { pass.setBindGroup(0, downPack.bgs[idx]); pass.dispatchWorkgroups(Math.ceil(p.ci4 / 8), Math.ceil(p.co4 / 8)); });
    }
    if (headPipe && headPack && headPlan) {
      pass.setPipeline(headPipe);
      pass.setBindGroup(0, headPack.bgs[0]);
      pass.dispatchWorkgroups(Math.ceil(headPlan.nv / 16), 36);
    }
    pass.end();
    device.queue.submit([enc.finish()]);
    return true;
  }

  blend(0);
  return {
    effBuf, winoBuf, winoF16,
    get xd() { return currentXd; },
    hasDelta: !!(deltaManifest && deltaBin),
    blend,
    destroy() { baseBuf.destroy(); deltaBuf.destroy(); effBuf.destroy(); blendUni.destroy(); winoBuf?.destroy(); winoPack?.uni.destroy(); downPack?.uni.destroy(); headPack?.uni.destroy(); },
  };
}
