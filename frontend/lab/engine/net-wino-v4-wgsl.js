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
  const NV = Math.ceil(headHidden / 4), K = NV % 4 === 0 ? 4 : NV % 2 === 0 ? 2 : 1;

  // Shared unrolled Winograd F(2x2, 3x3) inverse transform A^T M A (plain SSA vec4f regs: zero Mali Valhall spill).
  const WINO_INV = `
  let s00 = vec4f(M[0u * pStride + oBase]) + vec4f(M[4u * pStride + oBase]) + vec4f(M[8u * pStride + oBase]);
  let s10 = vec4f(M[4u * pStride + oBase]) - vec4f(M[8u * pStride + oBase]) - vec4f(M[12u * pStride + oBase]);
  let s01 = vec4f(M[1u * pStride + oBase]) + vec4f(M[5u * pStride + oBase]) + vec4f(M[9u * pStride + oBase]);
  let s11 = vec4f(M[5u * pStride + oBase]) - vec4f(M[9u * pStride + oBase]) - vec4f(M[13u * pStride + oBase]);
  let s02 = vec4f(M[2u * pStride + oBase]) + vec4f(M[6u * pStride + oBase]) + vec4f(M[10u * pStride + oBase]);
  let s12 = vec4f(M[6u * pStride + oBase]) - vec4f(M[10u * pStride + oBase]) - vec4f(M[14u * pStride + oBase]);
  let s03 = vec4f(M[3u * pStride + oBase]) + vec4f(M[7u * pStride + oBase]) + vec4f(M[11u * pStride + oBase]);
  let s13 = vec4f(M[7u * pStride + oBase]) - vec4f(M[11u * pStride + oBase]) - vec4f(M[15u * pStride + oBase]);
  let bias = vec4f(U[cfg.bOff + o4]);`;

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
  let a0 = ld(y0, x0, c); let a1 = ld(y0 + 1, x0, c); let a2 = ld(y0 + 2, x0, c); let a3 = ld(y0 + 3, x0, c);
  let t00 = a0 - a2; let t10 = a1 + a2; let t20 = a2 - a1; let t30 = a1 - a3;
  let b0 = ld(y0, x0 + 1, c); let b1 = ld(y0 + 1, x0 + 1, c); let b2 = ld(y0 + 2, x0 + 1, c); let b3 = ld(y0 + 3, x0 + 1, c);
  let t01 = b0 - b2; let t11 = b1 + b2; let t21 = b2 - b1; let t31 = b1 - b3;
  let c0 = ld(y0, x0 + 2, c); let c1 = ld(y0 + 1, x0 + 2, c); let c2 = ld(y0 + 2, x0 + 2, c); let c3 = ld(y0 + 3, x0 + 2, c);
  let t02 = c0 - c2; let t12 = c1 + c2; let t22 = c2 - c1; let t32 = c1 - c3;
  let d0 = ld(y0, x0 + 3, c); let d1 = ld(y0 + 1, x0 + 3, c); let d2 = ld(y0 + 2, x0 + 3, c); let d3 = ld(y0 + 3, x0 + 3, c);
  let t03 = d0 - d2; let t13 = d1 + d2; let t23 = d2 - d1; let t33 = d1 - d3;
  let nTiles = cfg.tw * cfg.thStrip; let cBase = c * nTiles + sy * cfg.tw + tx; let pStride = cfg.ci4 * nTiles;
  V[0u * pStride + cBase] = vec4<T>(t00 - t02); V[1u * pStride + cBase] = vec4<T>(t01 + t02);
  V[2u * pStride + cBase] = vec4<T>(t02 - t01); V[3u * pStride + cBase] = vec4<T>(t01 - t03);
  V[4u * pStride + cBase] = vec4<T>(t10 - t12); V[5u * pStride + cBase] = vec4<T>(t11 + t12);
  V[6u * pStride + cBase] = vec4<T>(t12 - t11); V[7u * pStride + cBase] = vec4<T>(t11 - t13);
  V[8u * pStride + cBase] = vec4<T>(t20 - t22); V[9u * pStride + cBase] = vec4<T>(t21 + t22);
  V[10u * pStride + cBase] = vec4<T>(t22 - t21); V[11u * pStride + cBase] = vec4<T>(t21 - t23);
  V[12u * pStride + cBase] = vec4<T>(t30 - t32); V[13u * pStride + cBase] = vec4<T>(t31 + t32);
  V[14u * pStride + cBase] = vec4<T>(t32 - t31); V[15u * pStride + cBase] = vec4<T>(t31 - t33);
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
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;${WINO_INV}
  var y00 = s00 + s01 + s02 + bias; var y01 = s01 - s02 - s03 + bias;
  var y10 = s10 + s11 + s12 + bias; var y11 = s11 - s12 - s13 + bias;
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

  const winoOutShuf2SkipCode = /* wgsl */ `${hdr}
struct Cfg { pw2: u32, ph2: u32, co4: u32, bOff: u32, baseCh4: u32, dstStride: u32, tw: u32, thStrip: u32, ty0: u32, p0: u32, p1: u32, p2: u32 }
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
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;${WINO_INV}
  let y00 = s00 + s01 + s02 + bias; let y01 = s01 - s02 - s03 + bias;
  let y10 = s10 + s11 + s12 + bias; let y11 = s11 - s12 - s13 + bias;
  let bc4 = cfg.baseCh4; let sub = o4 / bc4; let c4 = o4 - sub * bc4;
  let dy = sub >> 1u; let dx = sub & 1u; let st = cfg.dstStride;
  let x0 = tx * 2u; let y0 = ty * 2u;
  if (x0 < cfg.pw2 && y0 < cfg.ph2) { let idx = ((y0 * 2u + dy) * st + (x0 * 2u + dx)) * bc4 + c4; outp[idx] = vec4<T>(y00 + vec4f(skipBuf[idx])); }
  if (x0 + 1u < cfg.pw2 && y0 < cfg.ph2) { let idx = ((y0 * 2u + dy) * st + ((x0 + 1u) * 2u + dx)) * bc4 + c4; outp[idx] = vec4<T>(y01 + vec4f(skipBuf[idx])); }
  if (x0 < cfg.pw2 && y0 + 1u < cfg.ph2) { let idx = (((y0 + 1u) * 2u + dy) * st + (x0 * 2u + dx)) * bc4 + c4; outp[idx] = vec4<T>(y10 + vec4f(skipBuf[idx])); }
  if (x0 + 1u < cfg.pw2 && y0 + 1u < cfg.ph2) { let idx = (((y0 + 1u) * 2u + dy) * st + ((x0 + 1u) * 2u + dx)) * bc4 + c4; outp[idx] = vec4<T>(y11 + vec4f(skipBuf[idx])); }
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
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;${WINO_INV}
  let x0 = tx * 2u; let y0 = ty * 2u;
  wr4(x0, y0, o4, s00 + s01 + s02 + bias);
  wr4(x0 + 1u, y0, o4, s01 - s02 - s03 + bias);
  wr4(x0, y0 + 1u, o4, s10 + s11 + s12 + bias);
  wr4(x0 + 1u, y0 + 1u, o4, s11 - s12 - s13 + bias);
}`;

  const downUnshuf1x1Code = /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn lr(v: vec4f) -> vec4f { return max(v, v * 0.1); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let x2 = g.x; let y2 = g.y; let o4 = g.z;
  if (x2 >= cfg.w2 || y2 >= cfg.h2 || o4 >= cfg.c24) { return; }
  let x1 = x2 * 2u; let y1 = y2 * 2u; let c14 = cfg.c14; let s1 = cfg.s1;
  var acc = vec4f(U[cfg.bOff + o4]);
  for (var c4 = 0u; c4 < c14; c4++) {
    let v00 = lr(vec4f(inp[(y1 * s1 + x1) * c14 + c4]));
    let v01 = lr(vec4f(inp[(y1 * s1 + x1 + 1u) * c14 + c4]));
    let v10 = lr(vec4f(inp[((y1 + 1u) * s1 + x1) * c14 + c4]));
    let v11 = lr(vec4f(inp[((y1 + 1u) * s1 + x1 + 1u) * c14 + c4]));
    let wb = cfg.wOff + (o4 * c14 + c4) * 16u;
    acc = fma(vec4f(v00.x), vec4f(U[wb + 0u]), acc);  acc = fma(vec4f(v00.y), vec4f(U[wb + 1u]), acc);
    acc = fma(vec4f(v00.z), vec4f(U[wb + 2u]), acc);  acc = fma(vec4f(v00.w), vec4f(U[wb + 3u]), acc);
    acc = fma(vec4f(v01.x), vec4f(U[wb + 4u]), acc);  acc = fma(vec4f(v01.y), vec4f(U[wb + 5u]), acc);
    acc = fma(vec4f(v01.z), vec4f(U[wb + 6u]), acc);  acc = fma(vec4f(v01.w), vec4f(U[wb + 7u]), acc);
    acc = fma(vec4f(v10.x), vec4f(U[wb + 8u]), acc);  acc = fma(vec4f(v10.y), vec4f(U[wb + 9u]), acc);
    acc = fma(vec4f(v10.z), vec4f(U[wb + 10u]), acc); acc = fma(vec4f(v10.w), vec4f(U[wb + 11u]), acc);
    acc = fma(vec4f(v11.x), vec4f(U[wb + 12u]), acc); acc = fma(vec4f(v11.y), vec4f(U[wb + 13u]), acc);
    acc = fma(vec4f(v11.z), vec4f(U[wb + 14u]), acc); acc = fma(vec4f(v11.w), vec4f(U[wb + 15u]), acc);
  }
  outp[(y2 * cfg.s2 + x2) * cfg.c24 + o4] = vec4<T>(acc);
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
  sigPart[tid] = sLoc; workgroupBarrier();
  for (var step = 32u; step > 0u; step >>= 1u) { if (tid < step) { sigPart[tid] += sigPart[tid + step]; } workgroupBarrier(); }
  if (tid == 0u) { desc[c.c3] = log(1.0 + (sigPart[0] / f32(c.pwFull * c.phFull)) * 100.0); }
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
  if (g.z >= c.cLo4) { dst[di] = vec4<T>(lr(vec4f(sk[(g.y * c.hiStride + g.x) * c.cSk4 + (g.z - c.cLo4)]))); return; }
  let fx = clamp((f32(g.x) + 0.5) * f32(c.sw) / f32(c.dw) - 0.5, 0.0, f32(c.sw - 1u));
  let fy = clamp((f32(g.y) + 0.5) * f32(c.sh) / f32(c.dh) - 0.5, 0.0, f32(c.sh - 1u));
  let x0 = u32(floor(fx)); let y0 = u32(floor(fy)); let x1 = min(x0 + 1u, c.sw - 1u); let y1 = min(y0 + 1u, c.sh - 1u);
  let tx = fx - f32(x0); let ty = fy - f32(y0);
  let a = lr(vec4f(lo[(y0 * c.loStride + x0) * c.cLo4 + g.z])); let b = lr(vec4f(lo[(y0 * c.loStride + x1) * c.cLo4 + g.z]));
  let d = lr(vec4f(lo[(y1 * c.loStride + x0) * c.cLo4 + g.z])); let e = lr(vec4f(lo[(y1 * c.loStride + x1) * c.cLo4 + g.z]));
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
fn edgeAt(x: i32, y: i32) -> f32 {
  let cx = u32(clamp(x, 0, i32(c.pwFull) - 1)); let cy = u32(clamp(y, 0, i32(c.phFull) - 1));
  ${lumEdge
    ? 'let idx = cy * W + cx; return 0.25 * f32(up6[idx]) + 0.50 * f32(up6[PL + idx]) + 0.25 * f32(up6[2u * PL + idx]);'
    : 'return f32(up6[CFA[(cy % 6u) * 6u + (cx % 6u)] * PL + cy * W + cx]);'}
}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.pwFull || g.y >= c.phFull) { return; }
  let ix = i32(g.x); let iy = i32(g.y);
  let uc = f32(up6[CFA[(g.y % 6u) * 6u + (g.x % 6u)] * PL + g.y * W + g.x]);
  var lo = edgeAt(ix, iy); var hi = lo;
  for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) { let v = edgeAt(ix + dx, iy + dy); lo = min(lo, v); hi = max(hi, v); } }
  let wIdx = wrap6(g.y, c.vh) * W + wrap6(g.x, c.vw);
  let m = f32(mos[wIdx]); let s = f32(sig[wIdx]); let cf = f32(clp[wIdx]);
  let thresh = ${lumEdge ? '4.5 * s + 1.5 * (hi - lo) + 0.003' : '5.0 * s + 1.5 * (hi - lo) + 0.02'};
  let delta = m - uc;
  let damp = 1.0 / (1.0 + max(abs(delta) - thresh, 0.0) / (${lumEdge ? '2.0 * max(s, 0.002)' : '2.5 * max(s, 0.004)'}));
  mosSafe[g.y * W + g.x] = T((uc + delta * damp) * (1.0 - cf) + uc * cf);
}`;

  const hRegs = Array.from({ length: K }, (_, j) => `h${j}`);
  const headInit = hRegs.map((h, j) => `var ${h} = vec4f(pw[bBase + ${72 * NV}u + c0 + ${j}u]);`).join(' ');
  const headFma = (/** @type {string} */ v) => hRegs.map((h, j) => `${h} = fma(vec4f(${v}), vec4f(pw[wi + ${j}u]), ${h});`).join(' ');
  const headAct = hRegs.map((h) => `${h} = max(${h}, ${h} * 0.1);`).join(' ');
  const headDot = (/** @type {number} */ ch) => hRegs.map((h, j) => `dot(${h}, vec4f(pw[w1Base + ${ch * NV}u + c0 + ${j}u]))`).join(' + ');

  // Zero-array streaming 36-phase head (~27 live regs for K=4=16 hidden/chunk, 16x fewer input global loads vs scalar head).
  const headV4Code = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, pwFull: u32, phFull: u32, headOff: u32, p0: u32, p1: u32, p2: u32 }
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> up6: array<T>;
@group(0) @binding(1) var<storage, read> mosSafe: array<T>;
@group(0) @binding(2) var<storage, read> sig: array<T>;
@group(0) @binding(3) var<storage, read> pw: array<vec4<T>>;
@group(0) @binding(4) var<storage, read_write> outp: array<T>;
@group(0) @binding(5) var<uniform> c: Cfg;
@group(0) @binding(6) var<uniform> valid: Valid;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u; const NV: u32 = ${NV}u;
fn wrap6(i: u32, lim: u32) -> u32 { if (i < lim) { return i; } return lim - 6u + ((i - lim) % 6u); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 8u + l.x) * 6u + bank % 6u; let y = (wg.y * 8u + l.y) * 6u + bank / 6u;
  if (x >= c.vw || y >= c.vh) { return; }
  let px = y * W + x; let bBase = c.headOff + bank * ${73 * NV}u; let w1Base = c.headOff + ${36 * 73 * NV}u;
  let rb = vec4f(pw[w1Base + ${3 * NV}u]);
  var r0 = f32(up6[px]) + rb.x; var r1 = f32(up6[PL + px]) + rb.y; var r2 = f32(up6[2u * PL + px]) + rb.z;
  for (var c0 = 0u; c0 < NV; c0 += ${K}u) {
    ${headInit}
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = u32(clamp(i32(y) + i32(dy) - 1, 0, i32(c.phFull) - 1));
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = u32(clamp(i32(x) + i32(dx) - 1, 0, i32(c.pwFull) - 1));
        let idx = yy * W + xx; let sIdx = wrap6(yy, c.vh) * W + wrap6(xx, c.vw);
        var wi = bBase + (dy * 3u + dx) * ${8 * NV}u + c0;
        let v0 = f32(up6[idx]);          ${headFma('v0')} wi += NV;
        let v1 = f32(up6[PL + idx]);     ${headFma('v1')} wi += NV;
        let v2 = f32(up6[2u * PL + idx]); ${headFma('v2')} wi += NV;
        let v3 = f32(up6[3u * PL + idx]); ${headFma('v3')} wi += NV;
        let v4 = f32(up6[4u * PL + idx]); ${headFma('v4')} wi += NV;
        let v5 = f32(up6[5u * PL + idx]); ${headFma('v5')} wi += NV;
        let v6 = f32(mosSafe[idx]);      ${headFma('v6')} wi += NV;
        let v7 = f32(sig[sIdx]);         ${headFma('v7')}
      }
    }
    ${headAct}
    r0 += ${headDot(0)}; r1 += ${headDot(1)}; r2 += ${headDot(2)};
  }
  outp[px] = T(r0); outp[PL + px] = T(r1); outp[2u * PL + px] = T(r2);
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wGemm, wOutHwc, wOutShuf2Skip, wOutShuf6, downUnshuf, pool2, scaGap, scaApply, upCat, prepSafe, headV4] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoGemmCode), mk(winoOutHwcCode),
    v2 ? mk(winoOutShuf2SkipCode) : Promise.resolve(null),
    mk(winoOutShuf6Code),
    v2 ? mk(downUnshuf1x1Code) : Promise.resolve(null),
    v2 ? Promise.resolve(null) : mk(pool2Code),
    mk(scaGapCode), mk(scaApplyCode),
    v2 ? Promise.resolve(null) : mk(upCatCode),
    mk(prepSafeCode), mk(headV4Code),
  ]);
  return { prep, wIn, wGemm, wOutHwc, wOutShuf2Skip, wOutShuf6, downUnshuf, pool2, scaGap, scaApply, upCat, prepSafe, headV4 };
}
