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

/** Compiles all 11 reusable Apex V4 compute shaders (supports both f16 and f32 storage).
 * @param {GPUDevice} device @param {boolean} f16 @param {number} win @param {number} headHidden */
export async function compileV4Shaders(device, f16, win, headHidden) {
  const hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = win;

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
@compute @workgroup_size(8, 8, 1)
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
struct Cfg { pw: u32, ph: u32, ci4: u32, preAct: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> V: array<vec4<T>>;
@group(0) @binding(2) var<uniform> cfg: Cfg;
fn ld(y: i32, x: i32, c: u32) -> vec4f {
  if (y < 0 || y >= i32(cfg.ph) || x < 0 || x >= i32(cfg.pw)) { return vec4f(0.0); }
  var v = vec4f(inp[(u32(y) * cfg.strideW + u32(x)) * cfg.ci4 + c]);
  if (cfg.preAct != 0u) { v = max(v, v * 0.1); }
  return v;
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let c = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || c >= cfg.ci4) { return; }
  let ty = cfg.ty0 + sy; let x0 = i32(tx * 2u) - 1; let y0 = i32(ty * 2u) - 1;
  var t0: array<vec4f, 4>; var t1: array<vec4f, 4>; var t2: array<vec4f, 4>; var t3: array<vec4f, 4>;
  for (var j = 0u; j < 4u; j++) {
    let x = x0 + i32(j);
    let d0 = ld(y0, x, c); let d1 = ld(y0 + 1, x, c); let d2 = ld(y0 + 2, x, c); let d3 = ld(y0 + 3, x, c);
    t0[j] = d0 - d2; t1[j] = d1 + d2; t2[j] = d2 - d1; t3[j] = d1 - d3;
  }
  let nTiles = cfg.tw * cfg.thStrip; let cBase = c * nTiles + sy * cfg.tw + tx; let pStride = cfg.ci4 * nTiles;
  V[0u * pStride + cBase] = vec4<T>(t0[0] - t0[2]); V[1u * pStride + cBase] = vec4<T>(t0[1] + t0[2]);
  V[2u * pStride + cBase] = vec4<T>(t0[2] - t0[1]); V[3u * pStride + cBase] = vec4<T>(t0[1] - t0[3]);
  V[4u * pStride + cBase] = vec4<T>(t1[0] - t1[2]); V[5u * pStride + cBase] = vec4<T>(t1[1] + t1[2]);
  V[6u * pStride + cBase] = vec4<T>(t1[2] - t1[1]); V[7u * pStride + cBase] = vec4<T>(t1[1] - t1[3]);
  V[8u * pStride + cBase] = vec4<T>(t2[0] - t2[2]); V[9u * pStride + cBase] = vec4<T>(t2[1] + t2[2]);
  V[10u * pStride + cBase] = vec4<T>(t2[2] - t2[1]); V[11u * pStride + cBase] = vec4<T>(t2[1] - t2[3]);
  V[12u * pStride + cBase] = vec4<T>(t3[0] - t3[2]); V[13u * pStride + cBase] = vec4<T>(t3[1] + t3[2]);
  V[14u * pStride + cBase] = vec4<T>(t3[2] - t3[1]); V[15u * pStride + cBase] = vec4<T>(t3[1] - t3[3]);
}`;

  const winoGemmCode = /* wgsl */ `${hdr}
struct Cfg { nTiles: u32, ci4: u32, co4: u32, uOff: u32 }
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> V: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> M: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
@group(0) @binding(4) var<uniform> valid: Valid;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let t0 = wg.x * 32u + l.x; let t1 = t0 + 16u;
  let o0 = (wg.y * 4u + l.y) * 2u; let o1 = o0 + 1u; let p = wg.z + valid.z0;
  if (t0 >= cfg.nTiles || o0 >= cfg.co4 || p >= 16u) { return; }
  let hasT1 = t1 < cfg.nTiles; let hasO1 = o1 < cfg.co4;
  let t1c = select(t0, t1, hasT1); let o1c = select(o0, o1, hasO1);
  var a00 = vec4f(0.0); var a10 = vec4f(0.0); var a01 = vec4f(0.0); var a11 = vec4f(0.0);
  let vBase = p * cfg.ci4 * cfg.nTiles;
  let uBase0 = cfg.uOff + (p * cfg.co4 + o0) * cfg.ci4 * 4u;
  let uBase1 = cfg.uOff + (p * cfg.co4 + o1c) * cfg.ci4 * 4u;
  for (var i4 = 0u; i4 < cfg.ci4; i4++) {
    let vRow = vBase + i4 * cfg.nTiles;
    let x0 = vec4f(V[vRow + t0]); let x1 = vec4f(V[vRow + t1c]);
    let b0 = uBase0 + i4 * 4u;
    var w = vec4f(U[b0]);      a00 = fma(vec4f(x0.x), w, a00); a10 = fma(vec4f(x1.x), w, a10);
    w = vec4f(U[b0 + 1u]);     a00 = fma(vec4f(x0.y), w, a00); a10 = fma(vec4f(x1.y), w, a10);
    w = vec4f(U[b0 + 2u]);     a00 = fma(vec4f(x0.z), w, a00); a10 = fma(vec4f(x1.z), w, a10);
    w = vec4f(U[b0 + 3u]);     a00 = fma(vec4f(x0.w), w, a00); a10 = fma(vec4f(x1.w), w, a10);
    let b1 = uBase1 + i4 * 4u;
    w = vec4f(U[b1]);          a01 = fma(vec4f(x0.x), w, a01); a11 = fma(vec4f(x1.x), w, a11);
    w = vec4f(U[b1 + 1u]);     a01 = fma(vec4f(x0.y), w, a01); a11 = fma(vec4f(x1.y), w, a11);
    w = vec4f(U[b1 + 2u]);     a01 = fma(vec4f(x0.z), w, a01); a11 = fma(vec4f(x1.z), w, a11);
    w = vec4f(U[b1 + 3u]);     a01 = fma(vec4f(x0.w), w, a01); a11 = fma(vec4f(x1.w), w, a11);
  }
  let mBase = p * cfg.co4 * cfg.nTiles;
  M[mBase + o0 * cfg.nTiles + t0] = vec4<T>(a00);
  if (hasT1) { M[mBase + o0 * cfg.nTiles + t1] = vec4<T>(a10); }
  if (hasO1) {
    M[mBase + o1 * cfg.nTiles + t0] = vec4<T>(a01);
    if (hasT1) { M[mBase + o1 * cfg.nTiles + t1] = vec4<T>(a11); }
  }
}`;

  const winoOutHwcCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, co4: u32, bOff: u32, skip: u32, cout: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> skipBuf: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let o4 = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || o4 >= cfg.co4) { return; }
  let ty = cfg.ty0 + sy; let nTiles = cfg.tw * cfg.thStrip;
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;
  var s0: array<vec4f, 4>; var s1: array<vec4f, 4>;
  for (var j = 0u; j < 4u; j++) {
    let m0 = vec4f(M[(0u + j) * pStride + oBase]); let m1 = vec4f(M[(4u + j) * pStride + oBase]);
    let m2 = vec4f(M[(8u + j) * pStride + oBase]); let m3 = vec4f(M[(12u + j) * pStride + oBase]);
    s0[j] = m0 + m1 + m2; s1[j] = m1 - m2 - m3;
  }
  let bias = vec4f(U[cfg.bOff + o4]);
  var y00 = s0[0] + s0[1] + s0[2] + bias; var y01 = s0[1] - s0[2] - s0[3] + bias;
  var y10 = s1[0] + s1[1] + s1[2] + bias; var y11 = s1[1] - s1[2] - s1[3] + bias;
  let x0 = tx * 2u; let y0 = ty * 2u; let S = cfg.strideW;
  if (cfg.skip != 0u) {
    if (x0 < cfg.pw && y0 < cfg.ph) { y00 += vec4f(skipBuf[(y0 * S + x0) * cfg.co4 + o4]); }
    if (x0 + 1u < cfg.pw && y0 < cfg.ph) { y01 += vec4f(skipBuf[(y0 * S + x0 + 1u) * cfg.co4 + o4]); }
    if (x0 < cfg.pw && y0 + 1u < cfg.ph) { y10 += vec4f(skipBuf[((y0 + 1u) * S + x0) * cfg.co4 + o4]); }
    if (x0 + 1u < cfg.pw && y0 + 1u < cfg.ph) { y11 += vec4f(skipBuf[((y0 + 1u) * S + x0 + 1u) * cfg.co4 + o4]); }
  }
  if (x0 < cfg.pw && y0 < cfg.ph) { outp[(y0 * S + x0) * cfg.co4 + o4] = vec4<T>(y00); }
  if (x0 + 1u < cfg.pw && y0 < cfg.ph) { outp[(y0 * S + x0 + 1u) * cfg.co4 + o4] = vec4<T>(y01); }
  if (x0 < cfg.pw && y0 + 1u < cfg.ph) { outp[((y0 + 1u) * S + x0) * cfg.co4 + o4] = vec4<T>(y10); }
  if (x0 + 1u < cfg.pw && y0 + 1u < cfg.ph) { outp[((y0 + 1u) * S + x0 + 1u) * cfg.co4 + o4] = vec4<T>(y11); }
}`;

  const winoOutShuf6Code = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, co4: u32, bOff: u32, skip: u32, cout: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> outChw: array<T>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
const W: u32 = ${W}u;
fn wr4(x: u32, y: u32, o4: u32, v: vec4f) {
  if (x >= cfg.pw || y >= cfg.ph) { return; }
  let b0 = o4 * 4u;
  if (b0 < cfg.cout) { let s = b0 % 9u; outChw[((b0 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = T(v.x); }
  let b1 = b0 + 1u;
  if (b1 < cfg.cout) { let s = b1 % 9u; outChw[((b1 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = T(v.y); }
  let b2 = b0 + 2u;
  if (b2 < cfg.cout) { let s = b2 % 9u; outChw[((b2 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = T(v.z); }
  let b3 = b0 + 3u;
  if (b3 < cfg.cout) { let s = b3 % 9u; outChw[((b3 / 9u) * W + 3u * y + s / 3u) * W + 3u * x + s % 3u] = T(v.w); }
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let o4 = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || o4 >= cfg.co4) { return; }
  let ty = cfg.ty0 + sy; let nTiles = cfg.tw * cfg.thStrip;
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;
  let s00 = vec4f(M[0u * pStride + oBase]) + vec4f(M[4u * pStride + oBase]) + vec4f(M[8u * pStride + oBase]);
  let s10 = vec4f(M[4u * pStride + oBase]) - vec4f(M[8u * pStride + oBase]) - vec4f(M[12u * pStride + oBase]);
  let s01 = vec4f(M[1u * pStride + oBase]) + vec4f(M[5u * pStride + oBase]) + vec4f(M[9u * pStride + oBase]);
  let s11 = vec4f(M[5u * pStride + oBase]) - vec4f(M[9u * pStride + oBase]) - vec4f(M[13u * pStride + oBase]);
  let s02 = vec4f(M[2u * pStride + oBase]) + vec4f(M[6u * pStride + oBase]) + vec4f(M[10u * pStride + oBase]);
  let s12 = vec4f(M[6u * pStride + oBase]) - vec4f(M[10u * pStride + oBase]) - vec4f(M[14u * pStride + oBase]);
  let s03 = vec4f(M[3u * pStride + oBase]) + vec4f(M[7u * pStride + oBase]) + vec4f(M[11u * pStride + oBase]);
  let s13 = vec4f(M[7u * pStride + oBase]) - vec4f(M[11u * pStride + oBase]) - vec4f(M[15u * pStride + oBase]);
  let bias = vec4f(U[cfg.bOff + o4]);
  let x0 = tx * 2u; let y0 = ty * 2u;
  wr4(x0, y0, o4, s00 + s01 + s02 + bias);
  wr4(x0 + 1u, y0, o4, s01 - s02 - s03 + bias);
  wr4(x0, y0 + 1u, o4, s10 + s11 + s12 + bias);
  wr4(x0 + 1u, y0 + 1u, o4, s11 - s12 - s13 + bias);
}`;

  const pool2Code = /* wgsl */ `${hdr}
struct Cfg { sw: u32, sh: u32, dw: u32, dh: u32, c4: u32, srcStride: u32, dstStride: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> src: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> dst: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: Cfg;
fn lr(v: vec4f) -> vec4f { return max(v, v * 0.1); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.dw || g.y >= c.dh || g.z >= c.c4) { return; }
  let x = g.x * 2u; let y = g.y * 2u;
  let a = lr(vec4f(src[(y * c.srcStride + x) * c.c4 + g.z]));
  let b = lr(vec4f(src[(y * c.srcStride + x + 1u) * c.c4 + g.z]));
  let d = lr(vec4f(src[((y + 1u) * c.srcStride + x) * c.c4 + g.z]));
  let e = lr(vec4f(src[((y + 1u) * c.srcStride + x + 1u) * c.c4 + g.z]));
  dst[(g.y * c.dstStride + g.x) * c.c4 + g.z] = vec4<T>(0.25 * (a + b + d + e));
}`;

  const scaGapCode = /* wgsl */ `${hdr}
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
fn main(@builtin(local_invocation_id) l: vec3u) {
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
  sigPart[tid] = sLoc;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step >>= 1u) {
    if (tid < step) { sigPart[tid] += sigPart[tid + step]; }
    workgroupBarrier();
  }
  if (tid == 0u) {
    desc[c.c3] = log(1.0 + (sigPart[0] / f32(c.pwFull * c.phFull)) * 100.0);
  }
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
@compute @workgroup_size(8, 8, 1)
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
  if (g.z >= c.cLo4) {
    dst[di] = vec4<T>(lr(vec4f(sk[(g.y * c.hiStride + g.x) * c.cSk4 + (g.z - c.cLo4)])));
    return;
  }
  let fx = clamp((f32(g.x) + 0.5) * f32(c.sw) / f32(c.dw) - 0.5, 0.0, f32(c.sw - 1u));
  let fy = clamp((f32(g.y) + 0.5) * f32(c.sh) / f32(c.dh) - 0.5, 0.0, f32(c.sh - 1u));
  let x0 = u32(floor(fx)); let y0 = u32(floor(fy)); let x1 = min(x0 + 1u, c.sw - 1u); let y1 = min(y0 + 1u, c.sh - 1u);
  let tx = fx - f32(x0); let ty = fy - f32(y0);
  let a = lr(vec4f(lo[(y0 * c.loStride + x0) * c.cLo4 + g.z]));
  let b = lr(vec4f(lo[(y0 * c.loStride + x1) * c.cLo4 + g.z]));
  let d = lr(vec4f(lo[(y1 * c.loStride + x0) * c.cLo4 + g.z]));
  let e = lr(vec4f(lo[(y1 * c.loStride + x1) * c.cLo4 + g.z]));
  dst[di] = vec4<T>(mix(mix(a, b, tx), mix(d, e, tx), ty));
}`;

  const prepSafeCode = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32 }
@group(0) @binding(0) var<storage, read> up6: array<T>;
@group(0) @binding(1) var<storage, read> mos: array<T>;
@group(0) @binding(2) var<storage, read> sig: array<T>;
@group(0) @binding(3) var<storage, read> clp: array<T>;
@group(0) @binding(4) var<storage, read_write> mosSafe: array<T>;
@group(0) @binding(5) var<uniform> c: Cfg;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u;
const CFA = array<u32, 36>(${CFA_V4.map((v) => `${v}u`).join(', ')});
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
fn upC(x: i32, y: i32) -> f32 {
  let cx = u32(clamp(x, 0, i32(c.pwFull) - 1)); let cy = u32(clamp(y, 0, i32(c.phFull) - 1));
  return f32(up6[CFA[(cy % 6u) * 6u + (cx % 6u)] * PL + cy * W + cx]);
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.pwFull || g.y >= c.phFull) { return; }
  let ix = i32(g.x); let iy = i32(g.y); let uc = upC(ix, iy);
  var lo = uc; var hi = uc;
  for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) { let v = upC(ix + dx, iy + dy); lo = min(lo, v); hi = max(hi, v); } }
  let wIdx = wrap6(g.y, c.vh) * W + wrap6(g.x, c.vw);
  let m = f32(mos[wIdx]); let s = f32(sig[wIdx]); let cf = f32(clp[wIdx]);
  let thresh = 5.0 * s + 1.5 * (hi - lo) + 0.02; let delta = m - uc;
  let damp = 1.0 / (1.0 + max(abs(delta) - thresh, 0.0) / (2.5 * max(s, 0.004)));
  mosSafe[g.y * W + g.x] = T((uc + delta * damp) * (1.0 - cf) + uc * cf);
}`;

  const headV4Code = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32, w0: u32, b0: u32, w1: u32, b1: u32 }
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> up6: array<T>;
@group(0) @binding(1) var<storage, read> mosSafe: array<T>;
@group(0) @binding(2) var<storage, read> sig: array<T>;
@group(0) @binding(3) var<storage, read> eff: array<f32>;
@group(0) @binding(4) var<storage, read_write> outp: array<T>;
@group(0) @binding(5) var<uniform> c: Cfg;
@group(0) @binding(6) var<uniform> valid: Valid;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u; const HID: u32 = ${headHidden}u;
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 8u + l.x) * 6u + bank % 6u; let y = (wg.y * 8u + l.y) * 6u + bank / 6u;
  if (x >= c.vw || y >= c.vh) { return; }
  let px = y * W + x;
  var r0 = f32(up6[px]) + eff[c.b1]; var r1 = f32(up6[PL + px]) + eff[c.b1 + 1u]; var r2 = f32(up6[2u * PL + px]) + eff[c.b1 + 2u];
  let bOff = c.b0 + bank * HID; let wOff = c.w0 + bank * HID * 72u;
  for (var h = 0u; h < HID; h++) {
    var acc = eff[bOff + h]; let hw = wOff + h * 72u;
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = u32(clamp(i32(y) + i32(dy) - 1, 0, i32(c.phFull) - 1));
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = u32(clamp(i32(x) + i32(dx) - 1, 0, i32(c.pwFull) - 1));
        let idx = yy * W + xx; let sIdx = wrap6(yy, c.vh) * W + wrap6(xx, c.vw); let k = dy * 3u + dx;
        acc = fma(f32(up6[idx]), eff[hw + k], acc);
        acc = fma(f32(up6[PL + idx]), eff[hw + 9u + k], acc);
        acc = fma(f32(up6[2u * PL + idx]), eff[hw + 18u + k], acc);
        acc = fma(f32(up6[3u * PL + idx]), eff[hw + 27u + k], acc);
        acc = fma(f32(up6[4u * PL + idx]), eff[hw + 36u + k], acc);
        acc = fma(f32(up6[5u * PL + idx]), eff[hw + 45u + k], acc);
        acc = fma(f32(mosSafe[idx]), eff[hw + 54u + k], acc);
        acc = fma(f32(sig[sIdx]), eff[hw + 63u + k], acc);
      }
    }
    let act = max(acc, acc * 0.1);
    r0 = fma(act, eff[c.w1 + h], r0); r1 = fma(act, eff[c.w1 + HID + h], r1); r2 = fma(act, eff[c.w1 + 2u * HID + h], r2);
  }
  outp[px] = T(r0); outp[PL + px] = T(r1); outp[2u * PL + px] = T(r2);
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wGemm, wOutHwc, wOutShuf6, pool2, scaGap, scaApply, upCat, prepSafe, headV4] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoGemmCode), mk(winoOutHwcCode), mk(winoOutShuf6Code),
    mk(pool2Code), mk(scaGapCode), mk(scaApplyCode), mk(upCatCode), mk(prepSafeCode), mk(headV4Code),
  ]);
  return { prep, wIn, wGemm, wOutHwc, wOutShuf6, pool2, scaGap, scaApply, upCat, prepSafe, headV4 };
}
