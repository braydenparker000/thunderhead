// @ts-check
// WGSL compute kernels for Project Apex V4 (3-scale zero-spill Mali Valhall Winograd F(2x2, 3x3) U-Net
// + NoiseAwareSCA + 36-phase OutlierSafePhaseBankHead). Kept separate from net-wino-v4.js so every source
// file stays cleanly under the repository's 500-line cap.

/** Canonical Starfish / Apex 6x6 X-Trans CFA table (0=R, 1=G, 2=B). */
export const CFA_V4 = [
  1, 1, 0, 1, 1, 2,
  1, 1, 2, 1, 1, 0,
  2, 0, 1, 0, 2, 1,
  1, 1, 2, 1, 1, 0,
  1, 1, 0, 1, 1, 2,
  0, 2, 1, 2, 0, 1,
];

/** Compiles reusable Apex V4 compute shaders (supports f16/f32 storage, arch_version 1 & 2, luminance/cfa edge span).
 * @param {GPUDevice} device @param {boolean} f16 @param {number} win @param {number} headHidden
 * @param {{ archVersion?: number, lumEdge?: boolean }} [o] */
export async function compileV4Shaders(device, f16, win, headHidden, o = {}) {
  const hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = win, v2 = (o.archVersion ?? 2) >= 2, lumEdge = o.lumEdge ?? v2;
  const NV = Math.ceil(headHidden / 4);
  const K = f16 ? (NV % 8 === 0 ? 8 : NV % 6 === 0 ? 6 : NV % 4 === 0 ? 4 : NV % 2 === 0 ? 2 : 1) : (NV % 4 === 0 ? 4 : NV % 2 === 0 ? 2 : 1);

  const VU = f16 ? 'mat2x4<f16>' : 'vec4<f32>';
  // Shared fused Winograd GEMM + A^T M A (zero M-buffer DRAM traffic, 0 stack spills on Mali-G68: 46-50 regs).
  const fusedGemmBody = f16 ? `
  let pairIdx = wg.x * 8u + l.x;
  let o4 = (wg.z + valid.z) * 8u + l.y;
  if (pairIdx >= cfg.nUnits || o4 >= cfg.co4) { return; }
  let bRaw = U[cfg.bOff + (o4 >> 1u)];
  let bias = select(bRaw[0], bRaw[1], (o4 & 1u) != 0u);
  var y00a = bias; var y01a = bias; var y10a = bias; var y11a = bias;
  var y00b = bias; var y01b = bias; var y10b = bias; var y11b = bias;
  for (var p = 0u; p < 16u; p++) {
    var ma = vec4<f16>(0.0h); var mb = vec4<f16>(0.0h);
    var vOff = p * cfg.ci4 * cfg.nUnits + pairIdx;
    var uOff = cfg.uOff + (p * cfg.co4 + o4) * cfg.ci4 * 2u;
    for (var i4 = 0u; i4 < cfg.ci4; i4++) {
      let vp = V[vOff];
      var w = U[uOff];
      ma = fma(vec4<f16>(vp[0].x), w[0], ma); mb = fma(vec4<f16>(vp[1].x), w[0], mb);
      ma = fma(vec4<f16>(vp[0].y), w[1], ma); mb = fma(vec4<f16>(vp[1].y), w[1], mb);
      w = U[uOff + 1u];
      ma = fma(vec4<f16>(vp[0].z), w[0], ma); mb = fma(vec4<f16>(vp[1].z), w[0], mb);
      ma = fma(vec4<f16>(vp[0].w), w[1], ma); mb = fma(vec4<f16>(vp[1].w), w[1], mb);
      vOff += cfg.nUnits; uOff += 2u;
    }
    let r = p >> 2u; let c = p & 3u;
    if (r < 3u) {
      if (c < 3u) { y00a += ma; y00b += mb; }
      if (c == 1u) { y01a += ma; y01b += mb; } else if (c > 1u) { y01a -= ma; y01b -= mb; }
    }
    if (r == 1u) {
      if (c < 3u) { y10a += ma; y10b += mb; }
      if (c == 1u) { y11a += ma; y11b += mb; } else if (c > 1u) { y11a -= ma; y11b -= mb; }
    } else if (r > 1u) {
      if (c < 3u) { y10a -= ma; y10b -= mb; }
      if (c == 1u) { y11a -= ma; y11b -= mb; } else if (c > 1u) { y11a += ma; y11b += mb; }
    }
  }` : `
  let t = wg.x * 8u + l.x;
  let o4 = (wg.z + valid.z) * 8u + l.y;
  if (t >= cfg.nUnits || o4 >= cfg.co4) { return; }
  let bias = U[cfg.bOff + o4];
  var y00 = bias; var y01 = bias; var y10 = bias; var y11 = bias;
  for (var p = 0u; p < 16u; p++) {
    var m = vec4<f32>(0.0);
    var vOff = p * cfg.ci4 * cfg.nUnits + t;
    var uOff = cfg.uOff + (p * cfg.co4 + o4) * cfg.ci4 * 4u;
    for (var i4 = 0u; i4 < cfg.ci4; i4++) {
      let x = V[vOff];
      m = fma(vec4<f32>(x.x), U[uOff], m); m = fma(vec4<f32>(x.y), U[uOff + 1u], m);
      m = fma(vec4<f32>(x.z), U[uOff + 2u], m); m = fma(vec4<f32>(x.w), U[uOff + 3u], m);
      vOff += cfg.nUnits; uOff += 4u;
    }
    let r = p >> 2u; let c = p & 3u;
    if (r < 3u) { if (c < 3u) { y00 += m; } if (c == 1u) { y01 += m; } else if (c > 1u) { y01 -= m; } }
    if (r == 1u) { if (c < 3u) { y10 += m; } if (c == 1u) { y11 += m; } else if (c > 1u) { y11 -= m; } }
    else if (r > 1u) { if (c < 3u) { y10 -= m; } if (c == 1u) { y11 -= m; } else if (c > 1u) { y11 += m; } }
  }`;

  const fusedWriteLoop = (/** @type {string} */ body) => (f16 ? `
  let nTiles = cfg.tw * cfg.thStrip;
  for (var q = 0u; q < 2u; q++) {
    let t = pairIdx * 2u + q; if (t >= nTiles) { break; }
    let a0 = select(y00a, y00b, q != 0u); let a1 = select(y01a, y01b, q != 0u);
    let a2 = select(y10a, y10b, q != 0u); let a3 = select(y11a, y11b, q != 0u);
    let sy = t / cfg.tw; let tx = t - sy * cfg.tw; let x0 = tx * 2u; let y0 = (cfg.ty0 + sy) * 2u;
${body}
  }` : `
  let a0 = y00; let a1 = y01; let a2 = y10; let a3 = y11;
  let sy = t / cfg.tw; let tx = t - sy * cfg.tw; let x0 = tx * 2u; let y0 = (cfg.ty0 + sy) * 2u;
${body}`);

  const prepCode = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32, w1: u32, h1: u32, stride1: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> mos: array<T>;
@group(0) @binding(1) var<storage, read> sig: array<T>;
@group(0) @binding(2) var<storage, read> clp: array<T>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: Cfg;
const W: u32 = ${W}u;
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
fn rd(arr_id: u32, x: u32, y: u32) -> T {
  let idx = wrap6(y, c.vh) * W + wrap6(x, c.vw);
  if (arr_id == 0u) { return mos[idx]; }
  if (arr_id == 1u) { return sig[idx]; }
  return clp[idx];
}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.w1 || g.y >= c.h1) { return; }
  let x0 = g.x * 3u; let y0 = g.y * 3u; let b = (g.y * c.stride1 + g.x) * 8u;
  let m6 = T(f32((g.x & 1u) ^ (g.y & 1u))); let m9 = T(1.0) - m6;
  let m02 = rd(0u, x0 + 2u, y0); let m12 = rd(0u, x0 + 2u, y0 + 1u);
  let m20 = rd(0u, x0, y0 + 2u); let m21 = rd(0u, x0 + 1u, y0 + 2u);
  outp[b + 0u] = vec4<T>(rd(0u, x0, y0), rd(0u, x0 + 1u, y0), m02 * m9, m02 * m6);
  outp[b + 1u] = vec4<T>(rd(0u, x0, y0 + 1u), rd(0u, x0 + 1u, y0 + 1u), m12 * m6, m12 * m9);
  outp[b + 2u] = vec4<T>(m20 * m6, m20 * m9, m21 * m9, m21 * m6);
  outp[b + 3u] = vec4<T>(rd(0u, x0 + 2u, y0 + 2u), m6, rd(1u, x0, y0), rd(1u, x0 + 1u, y0));
  outp[b + 4u] = vec4<T>(rd(1u, x0 + 2u, y0), rd(1u, x0, y0 + 1u), rd(1u, x0 + 1u, y0 + 1u), rd(1u, x0 + 2u, y0 + 1u));
  outp[b + 5u] = vec4<T>(rd(1u, x0, y0 + 2u), rd(1u, x0 + 1u, y0 + 2u), rd(1u, x0 + 2u, y0 + 2u), rd(2u, x0, y0));
  outp[b + 6u] = vec4<T>(rd(2u, x0 + 1u, y0), rd(2u, x0 + 2u, y0), rd(2u, x0, y0 + 1u), rd(2u, x0 + 1u, y0 + 1u));
  outp[b + 7u] = vec4<T>(rd(2u, x0 + 2u, y0 + 1u), rd(2u, x0, y0 + 2u), rd(2u, x0 + 1u, y0 + 2u), rd(2u, x0 + 2u, y0 + 2u));
}`;

  const winoInCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, ci4: u32, preAct: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, vStride: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> V: array<vec4<T>>;
@group(0) @binding(2) var<uniform> cfg: Cfg;
fn ld(y: i32, x: i32, c: u32) -> vec4<T> {
  if (y < 0 || y >= i32(cfg.ph) || x < 0 || x >= i32(cfg.pw)) { return vec4<T>(T(0.0)); }
  var v = inp[(u32(y) * cfg.strideW + u32(x)) * cfg.ci4 + c];
  if (cfg.preAct != 0u) { v = max(v, v * T(0.1)); }
  return v;
}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let c = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || c >= cfg.ci4) { return; }
  let ty = cfg.ty0 + sy; let x0 = i32(tx * 2u) - 1; let y0 = i32(ty * 2u) - 1;
  let vs = cfg.vStride; let cBase = c * vs + sy * cfg.tw + tx; let pStride = cfg.ci4 * vs;
  var r0 = ld(y0, x0, c); var r1 = ld(y0, x0 + 1, c); var r2 = ld(y0, x0 + 2, c); var r3 = ld(y0, x0 + 3, c);
  let h00 = r0 - r2; let h01 = r1 + r2; let h02 = r2 - r1; let h03 = r1 - r3;
  r0 = ld(y0 + 1, x0, c); r1 = ld(y0 + 1, x0 + 1, c); r2 = ld(y0 + 1, x0 + 2, c); r3 = ld(y0 + 1, x0 + 3, c);
  let h10 = r0 - r2; let h11 = r1 + r2; let h12 = r2 - r1; let h13 = r1 - r3;
  r0 = ld(y0 + 2, x0, c); r1 = ld(y0 + 2, x0 + 1, c); r2 = ld(y0 + 2, x0 + 2, c); r3 = ld(y0 + 2, x0 + 3, c);
  var h2 = r0 - r2; V[0u * pStride + cBase] = h00 - h2; V[4u * pStride + cBase] = h10 + h2; V[8u * pStride + cBase] = h2 - h10;
  h2 = r1 + r2;     V[1u * pStride + cBase] = h01 - h2; V[5u * pStride + cBase] = h11 + h2; V[9u * pStride + cBase] = h2 - h11;
  h2 = r2 - r1;     V[2u * pStride + cBase] = h02 - h2; V[6u * pStride + cBase] = h12 + h2; V[10u * pStride + cBase] = h2 - h12;
  h2 = r1 - r3;     V[3u * pStride + cBase] = h03 - h2; V[7u * pStride + cBase] = h13 + h2; V[11u * pStride + cBase] = h2 - h13;
  r0 = ld(y0 + 3, x0, c); r1 = ld(y0 + 3, x0 + 1, c); r2 = ld(y0 + 3, x0 + 2, c); r3 = ld(y0 + 3, x0 + 3, c);
  V[12u * pStride + cBase] = h10 - (r0 - r2); V[13u * pStride + cBase] = h11 - (r1 + r2);
  V[14u * pStride + cBase] = h12 - (r2 - r1); V[15u * pStride + cBase] = h13 - (r1 - r3);
}`;

  const winoFusedHwcCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, ci4: u32, co4: u32, uOff: u32, bOff: u32, extra: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, nUnits: u32 }
@group(0) @binding(0) var<storage, read> V: array<${VU}>;
@group(0) @binding(1) var<storage, read> U: array<${VU}>;
@group(0) @binding(2) var<storage, read> skipBuf: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@group(0) @binding(5) var<uniform> valid: vec4<u32>;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {${fusedGemmBody}
  let sk = cfg.extra != 0u;${fusedWriteLoop(`
    if (y0 < cfg.ph) {
      if (x0 < cfg.pw) { let i = (y0 * cfg.strideW + x0) * cfg.co4 + o4; outp[i] = select(a0, a0 + skipBuf[i], sk); }
      if (x0 + 1u < cfg.pw) { let i = (y0 * cfg.strideW + x0 + 1u) * cfg.co4 + o4; outp[i] = select(a1, a1 + skipBuf[i], sk); }
    }
    if (y0 + 1u < cfg.ph) {
      if (x0 < cfg.pw) { let i = ((y0 + 1u) * cfg.strideW + x0) * cfg.co4 + o4; outp[i] = select(a2, a2 + skipBuf[i], sk); }
      if (x0 + 1u < cfg.pw) { let i = ((y0 + 1u) * cfg.strideW + x0 + 1u) * cfg.co4 + o4; outp[i] = select(a3, a3 + skipBuf[i], sk); }
    }`)}
}`;

  const winoFusedShuf2SkipCode = /* wgsl */ `${hdr}
struct Cfg { pw2: u32, ph2: u32, ci4: u32, co4: u32, uOff: u32, bOff: u32, baseCh4: u32, tw: u32, thStrip: u32, ty0: u32, dstStride: u32, nUnits: u32 }
@group(0) @binding(0) var<storage, read> V: array<${VU}>;
@group(0) @binding(1) var<storage, read> U: array<${VU}>;
@group(0) @binding(2) var<storage, read> skipBuf: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@group(0) @binding(5) var<uniform> valid: vec4<u32>;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {${fusedGemmBody}
  let bc4 = cfg.baseCh4; let sub = o4 / bc4; let c4 = o4 - sub * bc4;
  let dy = sub >> 1u; let dx = sub & 1u; let st = cfg.dstStride;${fusedWriteLoop(`
    if (y0 < cfg.ph2) {
      if (x0 < cfg.pw2) { let idx = ((y0 * 2u + dy) * st + (x0 * 2u + dx)) * bc4 + c4; outp[idx] = a0 + skipBuf[idx]; }
      if (x0 + 1u < cfg.pw2) { let idx = ((y0 * 2u + dy) * st + ((x0 + 1u) * 2u + dx)) * bc4 + c4; outp[idx] = a1 + skipBuf[idx]; }
    }
    if (y0 + 1u < cfg.ph2) {
      if (x0 < cfg.pw2) { let idx = (((y0 + 1u) * 2u + dy) * st + (x0 * 2u + dx)) * bc4 + c4; outp[idx] = a2 + skipBuf[idx]; }
      if (x0 + 1u < cfg.pw2) { let idx = (((y0 + 1u) * 2u + dy) * st + ((x0 + 1u) * 2u + dx)) * bc4 + c4; outp[idx] = a3 + skipBuf[idx]; }
    }`)}
}`;

  const winoFusedShuf6Code = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, ci4: u32, co4: u32, uOff: u32, bOff: u32, cout: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, nUnits: u32 }
@group(0) @binding(0) var<storage, read> V: array<${VU}>;
@group(0) @binding(1) var<storage, read> U: array<${VU}>;
@group(0) @binding(2) var<storage, read_write> outChw: array<T>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
@group(0) @binding(4) var<uniform> valid: vec4<u32>;
const W: u32 = ${W}u;
fn wr4(x: u32, y: u32, o4: u32, v: vec4<T>) {
  if (x >= cfg.pw || y >= cfg.ph) { return; }
  let b0 = o4 * 4u;
  if (b0 < cfg.cout) { let s = b0 % 9u; outChw[((b0 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = v.x; }
  let b1 = b0 + 1u;
  if (b1 < cfg.cout) { let s = b1 % 9u; outChw[((b1 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = v.y; }
  let b2 = b0 + 2u;
  if (b2 < cfg.cout) { let s = b2 % 9u; outChw[((b2 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = v.z; }
  let b3 = b0 + 3u;
  if (b3 < cfg.cout) { let s = b3 % 9u; outChw[((b3 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = v.w; }
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {${fusedGemmBody}${fusedWriteLoop(`
    wr4(x0, y0, o4, a0); wr4(x0 + 1u, y0, o4, a1); wr4(x0, y0 + 1u, o4, a2); wr4(x0 + 1u, y0 + 1u, o4, a3);`)}
}`;

  const downUnshuf1x1Code = /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<${VU}>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let x2a = wg.x * 32u + l.x; let x2b = x2a + 16u; let y2 = wg.y * 4u + l.y; let o0 = wg.z * 2u; let o1 = o0 + 1u;
  if (x2a >= cfg.w2 || y2 >= cfg.h2 || o0 >= cfg.c24) { return; }
  let hasB = x2b < cfg.w2; let hasO1 = o1 < cfg.c24;
  let x1a = x2a * 2u; let x1b = select(x2a, x2b, hasB) * 2u; let y1 = y2 * 2u; let o1c = select(o0, o1, hasO1);
  let c14 = cfg.c14; let s1 = cfg.s1;
  ${f16
    ? 'let b01 = U[cfg.bOff + wg.z]; var a00 = b01[0]; var a10 = a00; var a01 = select(b01[0], b01[1], hasO1); var a11 = a01;'
    : 'var a00 = U[cfg.bOff + o0]; var a10 = a00; var a01 = U[cfg.bOff + o1c]; var a11 = a01;'}
  for (var c4 = 0u; c4 < c14; c4++) {
    let wb0 = cfg.wOff + (o0 * c14 + c4) * ${f16 ? '8u' : '16u'}; let wb1 = cfg.wOff + (o1c * c14 + c4) * ${f16 ? '8u' : '16u'};
    for (var s = 0u; s < 4u; s++) {
      let sy = y1 + (s >> 1u); let sx = s & 1u;
      let p0 = lr(inp[(sy * s1 + x1a + sx) * c14 + c4]); let p1 = lr(inp[(sy * s1 + x1b + sx) * c14 + c4]);
      ${f16 ? `let k0 = wb0 + s * 2u; let k1 = wb1 + s * 2u;
      var w = U[k0];      a00 = fma(vec4<f16>(p0.x), w[0], a00); a10 = fma(vec4<f16>(p1.x), w[0], a10); a00 = fma(vec4<f16>(p0.y), w[1], a00); a10 = fma(vec4<f16>(p1.y), w[1], a10);
      w = U[k0 + 1u];     a00 = fma(vec4<f16>(p0.z), w[0], a00); a10 = fma(vec4<f16>(p1.z), w[0], a10); a00 = fma(vec4<f16>(p0.w), w[1], a00); a10 = fma(vec4<f16>(p1.w), w[1], a10);
      w = U[k1];          a01 = fma(vec4<f16>(p0.x), w[0], a01); a11 = fma(vec4<f16>(p1.x), w[0], a11); a01 = fma(vec4<f16>(p0.y), w[1], a01); a11 = fma(vec4<f16>(p1.y), w[1], a11);
      w = U[k1 + 1u];     a01 = fma(vec4<f16>(p0.z), w[0], a01); a11 = fma(vec4<f16>(p1.z), w[0], a11); a01 = fma(vec4<f16>(p0.w), w[1], a01); a11 = fma(vec4<f16>(p1.w), w[1], a11);`
      : `let k0 = wb0 + s * 4u; let k1 = wb1 + s * 4u;
      var w = U[k0];      a00 = fma(vec4<f32>(p0.x), w, a00); a10 = fma(vec4<f32>(p1.x), w, a10); w = U[k0 + 1u]; a00 = fma(vec4<f32>(p0.y), w, a00); a10 = fma(vec4<f32>(p1.y), w, a10);
      w = U[k0 + 2u];     a00 = fma(vec4<f32>(p0.z), w, a00); a10 = fma(vec4<f32>(p1.z), w, a10); w = U[k0 + 3u]; a00 = fma(vec4<f32>(p0.w), w, a00); a10 = fma(vec4<f32>(p1.w), w, a10);
      w = U[k1];          a01 = fma(vec4<f32>(p0.x), w, a01); a11 = fma(vec4<f32>(p1.x), w, a11); w = U[k1 + 1u]; a01 = fma(vec4<f32>(p0.y), w, a01); a11 = fma(vec4<f32>(p1.y), w, a11);
      w = U[k1 + 2u];     a01 = fma(vec4<f32>(p0.z), w, a01); a11 = fma(vec4<f32>(p1.z), w, a11); w = U[k1 + 3u]; a01 = fma(vec4<f32>(p0.w), w, a01); a11 = fma(vec4<f32>(p1.w), w, a11);`}
    }
  }
  let rBase = y2 * cfg.s2;
  outp[(rBase + x2a) * cfg.c24 + o0] = a00;
  if (hasB) { outp[(rBase + x2b) * cfg.c24 + o0] = a10; }
  if (hasO1) { outp[(rBase + x2a) * cfg.c24 + o1] = a01; if (hasB) { outp[(rBase + x2b) * cfg.c24 + o1] = a11; } }
}`;

  const pool2Code = /* wgsl */ `${hdr}
struct Cfg { sw: u32, sh: u32, dw: u32, dh: u32, c4: u32, srcStride: u32, dstStride: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> src: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> dst: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: Cfg;
fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.dw || g.y >= c.dh || g.z >= c.c4) { return; }
  let x = g.x * 2u; let y = g.y * 2u;
  let a = lr(src[(y * c.srcStride + x) * c.c4 + g.z]);
  let b = lr(src[(y * c.srcStride + x + 1u) * c.c4 + g.z]);
  let d = lr(src[((y + 1u) * c.srcStride + x) * c.c4 + g.z]);
  let e = lr(src[((y + 1u) * c.srcStride + x + 1u) * c.c4 + g.z]);
  dst[(g.y * c.dstStride + g.x) * c.c4 + g.z] = T(0.25) * (a + b + d + e);
}`;

  const scaGap = (/** @type {boolean} */ useSg) => /* wgsl */ `${useSg ? 'enable subgroups;\n' : ''}${hdr}
struct Cfg { w3: u32, h3: u32, stride3: u32, c3: u32, mid: u32, vw: u32, vh: u32, pwFull: u32, phFull: u32, w1: u32, b1: u32, w2: u32, b2: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> x3: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> sig: array<T>;
@group(0) @binding(2) var<storage, read> eff: array<f32>;
@group(0) @binding(3) var<storage, read_write> gate: array<f32>;
@group(0) @binding(4) var<uniform> c: Cfg;
const W: u32 = ${W}u;
var<workgroup> desc: array<f32, 260>;
var<workgroup> hid: array<f32, 68>;
var<workgroup> sigPart: array<f32, 64>;
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_id) l: vec3u${useSg ? ', @builtin(subgroup_invocation_id) sgL: u32, @builtin(subgroup_size) sgS: u32' : ''}) {
  let tid = l.x; let c4 = c.c3 / 4u; let n3 = f32(c.w3 * c.h3);
  for (var i = tid; i < c4; i += 64u) {
    var acc = vec4f(0.0);
    for (var y = 0u; y < c.h3; y++) { for (var x = 0u; x < c.w3; x++) { acc += vec4f(x3[(y * c.stride3 + x) * c4 + i]); } }
    acc /= n3;
    desc[i * 4u] = acc.x; desc[i * 4u + 1u] = acc.y; desc[i * 4u + 2u] = acc.z; desc[i * 4u + 3u] = acc.w;
  }
  var sLoc = 0.0;
  for (var y = tid; y < c.phFull; y += 64u) {
    let wy = wrap6(y, c.vh) * W;
    for (var x = 0u; x < c.pwFull; x++) { sLoc += f32(sig[wy + wrap6(x, c.vw)]); }
  }
  ${useSg
    ? 'let sgSum = subgroupAdd(sLoc); if (sgL == 0u) { sigPart[tid / sgS] = sgSum; } workgroupBarrier(); if (tid == 0u) { var tot = 0.0; let nSg = (64u + sgS - 1u) / sgS; for (var q = 0u; q < nSg; q++) { tot += sigPart[q]; } desc[c.c3] = log(1.0 + (tot / f32(c.pwFull * c.phFull)) * 100.0); }'
    : 'sigPart[tid] = sLoc; workgroupBarrier(); for (var step = 32u; step > 0u; step >>= 1u) { if (tid < step) { sigPart[tid] += sigPart[tid + step]; } workgroupBarrier(); } if (tid == 0u) { desc[c.c3] = log(1.0 + (sigPart[0] / f32(c.pwFull * c.phFull)) * 100.0); }'}
  workgroupBarrier();
  let inDim = c.c3 + 1u;
  for (var m = tid; m < c.mid; m += 64u) {
    var s = eff[c.b1 + m]; let row = c.w1 + m * inDim;
    for (var k = 0u; k < inDim; k++) { s = fma(eff[row + k], desc[k], s); }
    hid[m] = max(s, s * 0.1);
  }
  workgroupBarrier();
  for (var o = tid; o < c.c3; o += 64u) {
    var s = eff[c.b2 + o]; let row = c.w2 + o * c.mid;
    for (var m = 0u; m < c.mid; m++) { s = fma(eff[row + m], hid[m], s); }
    gate[o] = 2.0 / (1.0 + exp(-s));
  }
}`;

  const scaApplyCode = /* wgsl */ `${hdr}
struct Cfg { w3: u32, h3: u32, stride3: u32, c4: u32 }
@group(0) @binding(0) var<storage, read_write> x3: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> gate: array<f32>;
@group(0) @binding(2) var<uniform> c: Cfg;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.w3 || g.y >= c.h3 || g.z >= c.c4) { return; }
  let i = (g.y * c.stride3 + g.x) * c.c4 + g.z; let k = g.z * 4u;
  x3[i] = vec4<T>(vec4f(x3[i]) * vec4f(gate[k], gate[k + 1u], gate[k + 2u], gate[k + 3u]));
}`;

  const upCatCode = /* wgsl */ `${hdr}
struct Cfg { sw: u32, sh: u32, dw: u32, dh: u32, cLo4: u32, cSk4: u32, loStride: u32, hiStride: u32 }
@group(0) @binding(0) var<storage, read> lo: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> sk: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4<T>>;
@group(0) @binding(3) var<uniform> c: Cfg;
fn lr(v: vec4f) -> vec4f { return max(v, v * 0.1); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tot4 = c.cLo4 + c.cSk4;
  if (g.x >= c.dw || g.y >= c.dh || g.z >= tot4) { return; }
  let di = (g.y * c.hiStride + g.x) * tot4 + g.z;
  if (g.z >= c.cLo4) { dst[di] = vec4<T>(lr(vec4f(sk[(g.y * c.hiStride + g.x) * c.cSk4 + (g.z - c.cLo4)]))); return; }
  let fx = clamp((f32(g.x) + 0.5) * f32(c.sw) / f32(c.dw) - 0.5, 0.0, f32(c.sw - 1u));
  let fy = clamp((f32(g.y) + 0.5) * f32(c.sh) / f32(c.dh) - 0.5, 0.0, f32(c.sh - 1u));
  let x0 = u32(floor(fx)); let y0 = u32(floor(fy)); let x1 = min(x0 + 1u, c.sw - 1u); let y1 = min(y0 + 1u, c.sh - 1u);
  let tx = fx - f32(x0); let ty = fy - f32(y0);
  let a = lr(vec4f(lo[(y0 * c.loStride + x0) * c.cLo4 + g.z])); let b = lr(vec4f(lo[(y0 * c.loStride + x1) * c.cLo4 + g.z]));
  let d = lr(vec4f(lo[(y1 * c.loStride + x0) * c.cLo4 + g.z])); let e = lr(vec4f(lo[(y1 * c.loStride + x1) * c.cLo4 + g.z]));
  dst[di] = vec4<T>(mix(mix(a, b, tx), mix(d, e, tx), ty));
}`;

  // Exact f32 Huber outlier clamp + HWC8 packer: writes [up0..up3] and [up4, up5, mosSafe, sig] as 2 coalesced vec4<T>/px.
  const prepSafeCode = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32 }
@group(0) @binding(0) var<storage, read> up6: array<T>;
@group(0) @binding(1) var<storage, read> mos: array<T>;
@group(0) @binding(2) var<storage, read> sig: array<T>;
@group(0) @binding(3) var<storage, read> clp: array<T>;
@group(0) @binding(4) var<storage, read_write> headIn: array<vec4<T>>;
@group(0) @binding(5) var<uniform> c: Cfg;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u;
const CFA = array<u32, 36>(${CFA_V4.map((v) => `${v}u`).join(', ')});
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
fn edgeAt(x: i32, y: i32) -> f32 {
  let cx = u32(clamp(x, 0, i32(c.pwFull) - 1)); let cy = u32(clamp(y, 0, i32(c.phFull) - 1));
  ${lumEdge
    ? 'let idx = cy * W + cx; return 0.25 * f32(up6[idx]) + 0.50 * f32(up6[PL + idx]) + 0.25 * f32(up6[2u * PL + idx]);'
    : 'return f32(up6[CFA[(cy % 6u) * 6u + (cx % 6u)] * PL + cy * W + cx]);'}
}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.pwFull || g.y >= c.phFull) { return; }
  let ix = i32(g.x); let iy = i32(g.y); let idx = g.y * W + g.x;
  let uc = f32(up6[CFA[(g.y % 6u) * 6u + (g.x % 6u)] * PL + idx]);
  var lo = edgeAt(ix, iy); var hi = lo;
  for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) { let v = edgeAt(ix + dx, iy + dy); lo = min(lo, v); hi = max(hi, v); } }
  let wIdx = wrap6(g.y, c.vh) * W + wrap6(g.x, c.vw);
  let m = f32(mos[wIdx]); let s = f32(sig[wIdx]); let cf = f32(clp[wIdx]);
  let thresh = ${lumEdge ? '4.5 * s + 1.5 * (hi - lo) + 0.003' : '5.0 * s + 1.5 * (hi - lo) + 0.02'};
  let delta = m - uc;
  let damp = 1.0 / (1.0 + max(abs(delta) - thresh, 0.0) / (${lumEdge ? '2.0 * max(s, 0.002)' : '2.5 * max(s, 0.004)'}));
  let ms = T((uc + delta * damp) * (1.0 - cf) + uc * cf);
  let p2 = idx * 2u;
  headIn[p2] = vec4<T>(up6[idx], up6[PL + idx], up6[2u * PL + idx], up6[3u * PL + idx]);
  headIn[p2 + 1u] = vec4<T>(up6[4u * PL + idx], up6[5u * PL + idx], ms, sig[wIdx]);
}`;

  const head2px = f16 && NV % 2 === 0, NV2 = NV >> 1;
  const hRegs = Array.from({ length: K }, (_, j) => `h${j}`);
  const headInit = hRegs.map((h, j) => `var ${h} = pw[bBase + ${72 * NV}u + c0 + ${j}u];`).join(' ');
  const headFma = (/** @type {string} */ v) => hRegs.map((h, j) => `${h} = fma(vec4<T>(${v}), pw[wi + ${j}u], ${h});`).join(' ');
  const headAct = hRegs.map((h) => `${h} = max(${h}, ${h} * T(0.1));`).join(' ');
  const headDot = (/** @type {number} */ ch) => hRegs.map((h, j) => `dot(vec4f(${h}), vec4f(pw[w1Base + ${ch * NV}u + c0 + ${j}u]))`).join(' + ');

  // 36-phase head: f16 even-NV uses 2 pixels x K=2 with 128-bit mat2x4<f16> on BOTH headIn & pw (Mali-G68: 58 regs, 0 spills, 3.3x fewer LS loads/px!).
  const headV4Code = head2px ? /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32, headOff: u32, p0: u32, p1: u32, p2: u32 }
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> headIn: array<mat2x4<f16>>;
@group(0) @binding(1) var<storage, read> pw: array<mat2x4<f16>>;
@group(0) @binding(2) var<storage, read_write> outp: array<f16>;
@group(0) @binding(3) var<uniform> c: Cfg;
@group(0) @binding(4) var<uniform> valid: Valid;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u; const NV2: u32 = ${NV2}u;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let bx = (wg.x * 16u + l.x) * 2u;
  let x0 = bx * 6u + bank % 6u; let x1 = x0 + 6u; let y = (wg.y * 4u + l.y) * 6u + bank / 6u;
  if (x0 >= c.vw || y >= c.vh) { return; }
  let has1 = x1 < c.vw; let pa = y * W + x0; let pb = select(pa, y * W + x1, has1);
  let bBase = c.headOff + bank * ${73 * NV2}u; let w1Base = c.headOff + ${36 * 73 * NV2}u;
  let rb = vec4f(pw[w1Base + ${3 * NV2}u][0]);
  let ca = vec4f(headIn[pa][0]); let cb = vec4f(headIn[pb][0]);
  var r0a = ca.x + rb.x; var r1a = ca.y + rb.y; var r2a = ca.z + rb.z;
  var r0b = cb.x + rb.x; var r1b = cb.y + rb.y; var r2b = cb.z + rb.z;
  for (var c0 = 0u; c0 < NV2; c0++) {
    let b01 = pw[bBase + ${72 * NV2}u + c0];
    var ha0 = b01[0]; var ha1 = b01[1]; var hb0 = ha0; var hb1 = ha1;
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = u32(clamp(i32(y) + i32(dy) - 1, 0, i32(c.phFull) - 1));
      for (var dx = 0u; dx < 3u; dx++) {
        let xa = u32(clamp(i32(x0) + i32(dx) - 1, 0, i32(c.pwFull) - 1));
        let xb = u32(clamp(i32(x1) + i32(dx) - 1, 0, i32(c.pwFull) - 1));
        let qa = headIn[yy * W + xa]; let qb = headIn[yy * W + xb];
        var wi = bBase + (dy * 3u + dx) * ${8 * NV2}u + c0;
        ${['qa[0].x,qb[0].x', 'qa[0].y,qb[0].y', 'qa[0].z,qb[0].z', 'qa[0].w,qb[0].w', 'qa[1].x,qb[1].x', 'qa[1].y,qb[1].y', 'qa[1].z,qb[1].z', 'qa[1].w,qb[1].w'].map((pair, pi) => {
          const [va, vb] = pair.split(',');
          return `{ let w = pw[wi]; ha0 = fma(vec4<f16>(${va}), w[0], ha0); hb0 = fma(vec4<f16>(${vb}), w[0], hb0); ha1 = fma(vec4<f16>(${va}), w[1], ha1); hb1 = fma(vec4<f16>(${vb}), w[1], hb1); }${pi < 7 ? ' wi += NV2;' : ''}`;
        }).join('\n        ')}
      }
    }
    ha0 = max(ha0, ha0 * 0.1h); ha1 = max(ha1, ha1 * 0.1h); hb0 = max(hb0, hb0 * 0.1h); hb1 = max(hb1, hb1 * 0.1h);
    let o0 = pw[w1Base + c0]; r0a += dot(vec4f(ha0), vec4f(o0[0])) + dot(vec4f(ha1), vec4f(o0[1])); r0b += dot(vec4f(hb0), vec4f(o0[0])) + dot(vec4f(hb1), vec4f(o0[1]));
    let o1 = pw[w1Base + NV2 + c0]; r1a += dot(vec4f(ha0), vec4f(o1[0])) + dot(vec4f(ha1), vec4f(o1[1])); r1b += dot(vec4f(hb0), vec4f(o1[0])) + dot(vec4f(hb1), vec4f(o1[1]));
    let o2 = pw[w1Base + 2u * NV2 + c0]; r2a += dot(vec4f(ha0), vec4f(o2[0])) + dot(vec4f(ha1), vec4f(o2[1])); r2b += dot(vec4f(hb0), vec4f(o2[0])) + dot(vec4f(hb1), vec4f(o2[1]));
  }
  outp[pa] = f16(r0a); outp[PL + pa] = f16(r1a); outp[2u * PL + pa] = f16(r2a);
  if (has1) { outp[pb] = f16(r0b); outp[PL + pb] = f16(r1b); outp[2u * PL + pb] = f16(r2b); }
}` : /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32, headOff: u32, p0: u32, p1: u32, p2: u32 }
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> headIn: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> pw: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> outp: array<T>;
@group(0) @binding(3) var<uniform> c: Cfg;
@group(0) @binding(4) var<uniform> valid: Valid;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u; const NV: u32 = ${NV}u;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 16u + l.x) * 6u + bank % 6u; let y = (wg.y * 4u + l.y) * 6u + bank / 6u;
  if (x >= c.vw || y >= c.vh) { return; }
  let px = y * W + x; let bBase = c.headOff + bank * ${73 * NV}u; let w1Base = c.headOff + ${36 * 73 * NV}u;
  let rb = vec4f(pw[w1Base + ${3 * NV}u]); let cen = vec4f(headIn[px * 2u]);
  var r0 = cen.x + rb.x; var r1 = cen.y + rb.y; var r2 = cen.z + rb.z;
  for (var c0 = 0u; c0 < NV; c0 += ${K}u) {
    ${headInit}
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = u32(clamp(i32(y) + i32(dy) - 1, 0, i32(c.phFull) - 1));
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = u32(clamp(i32(x) + i32(dx) - 1, 0, i32(c.pwFull) - 1));
        let idx2 = (yy * W + xx) * 2u;
        var wi = bBase + (dy * 3u + dx) * ${8 * NV}u + c0;
        let a = headIn[idx2]; ${headFma('a.x')} wi += NV; ${headFma('a.y')} wi += NV; ${headFma('a.z')} wi += NV; ${headFma('a.w')} wi += NV;
        let b = headIn[idx2 + 1u]; ${headFma('b.x')} wi += NV; ${headFma('b.y')} wi += NV; ${headFma('b.z')} wi += NV; ${headFma('b.w')}
      }
    }
    ${headAct}
    r0 += ${headDot(0)}; r1 += ${headDot(1)}; r2 += ${headDot(2)};
  }
  outp[px] = T(r0); outp[PL + px] = T(r1); outp[2u * PL + px] = T(r2);
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wFusedHwc, wFusedShuf2Skip, wFusedShuf6, downUnshuf, pool2, scaGapPipe, scaApply, upCat, prepSafe, headV4] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoFusedHwcCode),
    v2 ? mk(winoFusedShuf2SkipCode) : Promise.resolve(null),
    mk(winoFusedShuf6Code),
    v2 ? mk(downUnshuf1x1Code) : Promise.resolve(null),
    v2 ? Promise.resolve(null) : mk(pool2Code),
    device.features.has('subgroups') ? mk(scaGap(true)).catch(() => mk(scaGap(false))) : mk(scaGap(false)),
    mk(scaApplyCode),
    v2 ? Promise.resolve(null) : mk(upCatCode),
    mk(prepSafeCode), mk(headV4Code),
  ]);
  return { prep, wIn, wFusedHwc, wFusedShuf2Skip, wFusedShuf6, downUnshuf, pool2, scaGap: scaGapPipe, scaApply, upCat, prepSafe, headV4, head2px };
}
