// @ts-check
// WGSL compute kernels for X-Trans V3 Model B (2-scale zero-spill Mali Valhall Winograd F(2x2, 3x3) U-Net
// + PixelUnshuffle(2)/Conv1x1 downsample + PixelShuffle(2) skip-add upsample + 36-phase residual head).
// Kept separate from net-wino-v3.js so every source file stays cleanly under the repository's 500-line cap.

/** Compiles all 7 reusable compute pipelines for `xtrans-unet-v3` (supports both f16 and f32 storage).
 * @param {GPUDevice} device @param {boolean} f16 @param {number} win
 * @param {{ nw0: number, w1Rel: number, residualUp: boolean }} head */
export async function compileV3Shaders(device, f16, win, head) {
  const hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = win, W1 = W / 3;

  // 1. Exact prep_xtrans: packs 3x3 X-Trans cells into 15 channels (padded to 16 = 4 vec4s) at 1/3 res.
  const prepCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, vw: u32, vh: u32 }
@group(0) @binding(0) var<storage, read> mos: array<T>;
@group(0) @binding(1) var<storage, read> sig: array<T>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
const W: u32 = ${W}u; const PW: u32 = ${W1}u;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= cfg.pw || g.y >= cfg.ph) { return; }
  let x = g.x; let y = g.y; let src = (3u * y) * W + 3u * x;
  let q = (y % 2u) * 2u + (x % 2u);
  let m9 = ((9u >> q) & 1u) != 0u; let m6 = ((6u >> q) & 1u) != 0u;
  let m00 = mos[src]; let m01 = mos[src + 1u]; let m02 = mos[src + 2u];
  let m10 = mos[src + W]; let m11 = mos[src + W + 1u]; let m12 = mos[src + W + 2u];
  let m20 = mos[src + 2u * W]; let m21 = mos[src + 2u * W + 1u]; let m22 = mos[src + 2u * W + 2u];
  var s = 0.0;
  for (var i = 0u; i < 3u; i++) { for (var j = 0u; j < 3u; j++) { s += f32(sig[src + i * W + j]); } }
  let base = (y * PW + x) * 4u;
  outp[base + 0u] = vec4<T>(m00, m01, select(T(0), m02, m9), select(T(0), m02, m6));
  outp[base + 1u] = vec4<T>(m10, m11, select(T(0), m12, m6), select(T(0), m12, m9));
  outp[base + 2u] = vec4<T>(select(T(0), m20, m6), select(T(0), m20, m9), select(T(0), m21, m9), select(T(0), m21, m6));
  outp[base + 3u] = vec4<T>(m22, select(T(0), T(1), m6), T(s / 9.0), T(0));
}`;

  // 2. Winograd F(2x2, 3x3) input transform B^T d B into coalesced SoA V[16, ci4, nTiles] (shared by 1/3 and 1/6 scales).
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
  let a0 = ld(y0, x0, c);     let a1 = ld(y0 + 1, x0, c);     let a2 = ld(y0 + 2, x0, c);     let a3 = ld(y0 + 3, x0, c);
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

  // 3. 2x2 register-blocked Winograd GEMM in f32 accumulation (~38 regs: zero Mali spill, z-sliceable via valid.z0).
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

  // 4. Winograd inverse transform A^T M A + bias (+ optional residual skip) into HWC4 (fully unrolled: zero Mali spill).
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
  let s00 = vec4f(M[0u * pStride + oBase]) + vec4f(M[4u * pStride + oBase]) + vec4f(M[8u * pStride + oBase]);
  let s10 = vec4f(M[4u * pStride + oBase]) - vec4f(M[8u * pStride + oBase]) - vec4f(M[12u * pStride + oBase]);
  let s01 = vec4f(M[1u * pStride + oBase]) + vec4f(M[5u * pStride + oBase]) + vec4f(M[9u * pStride + oBase]);
  let s11 = vec4f(M[5u * pStride + oBase]) - vec4f(M[9u * pStride + oBase]) - vec4f(M[13u * pStride + oBase]);
  let s02 = vec4f(M[2u * pStride + oBase]) + vec4f(M[6u * pStride + oBase]) + vec4f(M[10u * pStride + oBase]);
  let s12 = vec4f(M[6u * pStride + oBase]) - vec4f(M[10u * pStride + oBase]) - vec4f(M[14u * pStride + oBase]);
  let s03 = vec4f(M[3u * pStride + oBase]) + vec4f(M[7u * pStride + oBase]) + vec4f(M[11u * pStride + oBase]);
  let s13 = vec4f(M[7u * pStride + oBase]) - vec4f(M[11u * pStride + oBase]) - vec4f(M[15u * pStride + oBase]);
  let bias = vec4f(U[cfg.bOff + o4]);
  var y00 = s00 + s01 + s02 + bias; var y01 = s01 - s02 - s03 + bias;
  var y10 = s10 + s11 + s12 + bias; var y11 = s11 - s12 - s13 + bias;
  let x0 = tx * 2u; let y0 = ty * 2u; let sw = cfg.strideW;
  if (cfg.skip != 0u) {
    if (x0 < cfg.pw && y0 < cfg.ph) { y00 += vec4f(skipBuf[(y0 * sw + x0) * cfg.co4 + o4]); }
    if (x0 + 1u < cfg.pw && y0 < cfg.ph) { y01 += vec4f(skipBuf[(y0 * sw + x0 + 1u) * cfg.co4 + o4]); }
    if (x0 < cfg.pw && y0 + 1u < cfg.ph) { y10 += vec4f(skipBuf[((y0 + 1u) * sw + x0) * cfg.co4 + o4]); }
    if (x0 + 1u < cfg.pw && y0 + 1u < cfg.ph) { y11 += vec4f(skipBuf[((y0 + 1u) * sw + x0 + 1u) * cfg.co4 + o4]); }
  }
  if (x0 < cfg.pw && y0 < cfg.ph) { outp[(y0 * sw + x0) * cfg.co4 + o4] = vec4<T>(y00); }
  if (x0 + 1u < cfg.pw && y0 < cfg.ph) { outp[(y0 * sw + x0 + 1u) * cfg.co4 + o4] = vec4<T>(y01); }
  if (x0 < cfg.pw && y0 + 1u < cfg.ph) { outp[((y0 + 1u) * sw + x0) * cfg.co4 + o4] = vec4<T>(y10); }
  if (x0 + 1u < cfg.pw && y0 + 1u < cfg.ph) { outp[((y0 + 1u) * sw + x0 + 1u) * cfg.co4 + o4] = vec4<T>(y11); }
}`;

  // 5. Fused PixelUnshuffle(2) -> LeakyReLU(0.1) -> Conv1x1(256 -> 128) + bias (1/3 -> 1/6 res).
  // Weights in U are pre-packed on CPU as [o4, c4, s(0..3), k(0..3), oo(0..3)] matching PyTorch ic = (4*c4+k)*4 + s.
  const downCode = /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn lrelu(v: vec4f) -> vec4f { return max(v, v * 0.1); }
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let x2 = g.x; let y2 = g.y; let o4 = g.z;
  if (x2 >= cfg.w2 || y2 >= cfg.h2 || o4 >= cfg.c24) { return; }
  let x1 = x2 * 2u; let y1 = y2 * 2u; let c14 = cfg.c14; let s1 = cfg.s1;
  var acc = vec4f(U[cfg.bOff + o4]);
  for (var c4 = 0u; c4 < c14; c4++) {
    let v00 = lrelu(vec4f(inp[(y1 * s1 + x1) * c14 + c4]));
    let v01 = lrelu(vec4f(inp[(y1 * s1 + x1 + 1u) * c14 + c4]));
    let v10 = lrelu(vec4f(inp[((y1 + 1u) * s1 + x1) * c14 + c4]));
    let v11 = lrelu(vec4f(inp[((y1 + 1u) * s1 + x1 + 1u) * c14 + c4]));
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

  // 6. Winograd inverse transform + PixelShuffle(2) + skip1 add (1/6 -> 1/3 res, fully unrolled: zero Mali spill).
  // Output channels of up_shuf are permuted on CPU from old_oc = out_c*4 + sub to new_oc = sub*base_ch + out_c,
  // so o4 = sub * c14 + c4 writes disjoint coalesced vec4<T> entries at (2*x2 + dx, 2*y2 + dy) with zero data races.
  const winoOutUpShuf2Code = /* wgsl */ `${hdr}
struct Cfg { pw2: u32, ph2: u32, co4: u32, bOff: u32, c14: u32, stride1: u32, tw: u32, thStrip: u32, ty0: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> skip1: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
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
  let y00 = s00 + s01 + s02 + bias; let y01 = s01 - s02 - s03 + bias;
  let y10 = s10 + s11 + s12 + bias; let y11 = s11 - s12 - s13 + bias;
  let c14 = cfg.c14; let sub = o4 / c14; let c4 = o4 - sub * c14;
  let dy = sub >> 1u; let dx = sub & 1u; let st1 = cfg.stride1;
  let x0 = tx * 2u; let y0 = ty * 2u;
  if (x0 < cfg.pw2 && y0 < cfg.ph2) { let idx = ((y0 * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = vec4<T>(y00 + vec4f(skip1[idx])); }
  if (x0 + 1u < cfg.pw2 && y0 < cfg.ph2) { let idx = ((y0 * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = vec4<T>(y01 + vec4f(skip1[idx])); }
  if (x0 < cfg.pw2 && y0 + 1u < cfg.ph2) { let idx = (((y0 + 1u) * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = vec4<T>(y10 + vec4f(skip1[idx])); }
  if (x0 + 1u < cfg.pw2 && y0 + 1u < cfg.ph2) { let idx = (((y0 + 1u) * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = vec4<T>(y11 + vec4f(skip1[idx])); }
}`;

  // 7. Winograd inverse transform + PixelShuffle(3) into CHW 3-plane full-resolution `up` buffer (1/3 -> 1x, fully unrolled: zero Mali spill).
  const winoOutShuf3Code = /* wgsl */ `${hdr}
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

  // 8. Zero-array streaming 4-chunk 36-phase head (~32 live regs, full f32 accum, z-sliceable, residual_up skip).
  const head36Code = /* wgsl */ `${hdr}
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> up: array<T>;
@group(0) @binding(1) var<storage, read> pw: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> mos: array<T>;
@group(0) @binding(3) var<storage, read> sig: array<T>;
@group(0) @binding(4) var<storage, read_write> outp: array<T>;
@group(0) @binding(5) var<uniform> valid: Valid;
const W: u32 = ${W}u; const P: u32 = 6u; const NV: u32 = 16u;
const NW0: u32 = ${head.nw0}u; const W1: u32 = ${head.w1Rel}u;
const RESIDUAL_UP: bool = ${head.residualUp ? 'true' : 'false'};
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 8u + l.x) * P + bank % P; let y = (wg.y * 8u + l.y) * P + bank / P;
  if (x >= valid.w || y >= valid.h) { return; }
  let plane = W * W; let bBase = bank * NW0; let rb = vec4f(pw[W1 + 48u]);
  var r0 = rb.x; var r1 = rb.y; var r2 = rb.z;
  for (var ch = 0u; ch < 4u; ch++) {
    let c0 = ch * 4u;
    var h0 = vec4f(pw[bBase + 720u + c0]); var h1 = vec4f(pw[bBase + 720u + c0 + 1u]);
    var h2 = vec4f(pw[bBase + 720u + c0 + 2u]); var h3 = vec4f(pw[bBase + 720u + c0 + 3u]);
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = y + dy - 1u;
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = x + dx - 1u;
        let ok = xx < valid.w && yy < valid.h;
        let idx = select(0u, yy * W + xx, ok); let gn = select(0.0, 1.0, ok);
        let v0 = gn * f32(up[idx]); let v1 = gn * f32(up[plane + idx]); let v2 = gn * f32(up[2u * plane + idx]);
        let v3 = gn * f32(mos[idx]); let v4 = gn * f32(sig[idx]);
        var wi = bBase + (dy * 3u + dx) * 5u * NV + c0;
        h0 = fma(vec4f(v0), vec4f(pw[wi]), h0); h1 = fma(vec4f(v0), vec4f(pw[wi + 1u]), h1); h2 = fma(vec4f(v0), vec4f(pw[wi + 2u]), h2); h3 = fma(vec4f(v0), vec4f(pw[wi + 3u]), h3); wi += NV;
        h0 = fma(vec4f(v1), vec4f(pw[wi]), h0); h1 = fma(vec4f(v1), vec4f(pw[wi + 1u]), h1); h2 = fma(vec4f(v1), vec4f(pw[wi + 2u]), h2); h3 = fma(vec4f(v1), vec4f(pw[wi + 3u]), h3); wi += NV;
        h0 = fma(vec4f(v2), vec4f(pw[wi]), h0); h1 = fma(vec4f(v2), vec4f(pw[wi + 1u]), h1); h2 = fma(vec4f(v2), vec4f(pw[wi + 2u]), h2); h3 = fma(vec4f(v2), vec4f(pw[wi + 3u]), h3); wi += NV;
        h0 = fma(vec4f(v3), vec4f(pw[wi]), h0); h1 = fma(vec4f(v3), vec4f(pw[wi + 1u]), h1); h2 = fma(vec4f(v3), vec4f(pw[wi + 2u]), h2); h3 = fma(vec4f(v3), vec4f(pw[wi + 3u]), h3); wi += NV;
        h0 = fma(vec4f(v4), vec4f(pw[wi]), h0); h1 = fma(vec4f(v4), vec4f(pw[wi + 1u]), h1); h2 = fma(vec4f(v4), vec4f(pw[wi + 2u]), h2); h3 = fma(vec4f(v4), vec4f(pw[wi + 3u]), h3);
      }
    }
    h0 = max(h0, h0 * 0.1); h1 = max(h1, h1 * 0.1); h2 = max(h2, h2 * 0.1); h3 = max(h3, h3 * 0.1);
    r0 += dot(h0, vec4f(pw[W1 + c0])) + dot(h1, vec4f(pw[W1 + c0 + 1u])) + dot(h2, vec4f(pw[W1 + c0 + 2u])) + dot(h3, vec4f(pw[W1 + c0 + 3u]));
    r1 += dot(h0, vec4f(pw[W1 + NV + c0])) + dot(h1, vec4f(pw[W1 + NV + c0 + 1u])) + dot(h2, vec4f(pw[W1 + NV + c0 + 2u])) + dot(h3, vec4f(pw[W1 + NV + c0 + 3u]));
    r2 += dot(h0, vec4f(pw[W1 + 2u * NV + c0])) + dot(h1, vec4f(pw[W1 + 2u * NV + c0 + 1u])) + dot(h2, vec4f(pw[W1 + 2u * NV + c0 + 2u])) + dot(h3, vec4f(pw[W1 + 2u * NV + c0 + 3u]));
  }
  let px = y * W + x;
  if (RESIDUAL_UP) { r0 += f32(up[px]); r1 += f32(up[plane + px]); r2 += f32(up[2u * plane + px]); }
  outp[px] = T(r0); outp[plane + px] = T(r1); outp[2u * plane + px] = T(r2);
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wGemm, wOutHwc, down, wOutUp2, wOutShuf3, head36] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoGemmCode), mk(winoOutHwcCode),
    mk(downCode), mk(winoOutUpShuf2Code), mk(winoOutShuf3Code), mk(head36Code),
  ]);
  return { prep, wIn, wGemm, wOutHwc, down, wOutUp2, wOutShuf3, head36 };
}
