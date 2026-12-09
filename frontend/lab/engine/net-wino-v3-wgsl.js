// @ts-check
// WGSL compute kernels for X-Trans V3 Model B (2-scale zero-spill Mali Valhall Winograd F(2x2, 3x3) U-Net
// + PixelUnshuffle(2)/Conv1x1 downsample + PixelShuffle(2) skip-add upsample + 36-phase residual head).
// Kept separate from net-wino-v3.js so every source file stays cleanly under the repository's 500-line cap.

/** Compiles all 7 reusable compute pipelines for `xtrans-unet-v3` (supports both f16 and f32 storage).
 * @param {GPUDevice} device @param {boolean} f16 @param {number} win
 * @param {{ nw0: number, w1Rel: number, residualUp: boolean }} head */
export async function compileV3Shaders(device, f16, win, head) {
  const hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = win, W1 = W / 3, K = f16 ? 8 : 4;

  // Shared unrolled Winograd inverse transform A^T M A in native vec4<T> (<= 26 regs in f16: 100% Mali-G68 occupancy).
  const WINO_INV = `
  let m4 = M[4u * pStride + oBase]; let m8 = M[8u * pStride + oBase];
  let s00 = M[0u * pStride + oBase] + m4 + m8; let s10 = m4 - m8 - M[12u * pStride + oBase];
  let m5 = M[5u * pStride + oBase]; let m9 = M[9u * pStride + oBase];
  let s01 = M[1u * pStride + oBase] + m5 + m9; let s11 = m5 - m9 - M[13u * pStride + oBase];
  let m6 = M[6u * pStride + oBase]; let m10 = M[10u * pStride + oBase];
  let s02 = M[2u * pStride + oBase] + m6 + m10; let s12 = m6 - m10 - M[14u * pStride + oBase];
  let m7 = M[7u * pStride + oBase]; let m11 = M[11u * pStride + oBase];
  let s03 = M[3u * pStride + oBase] + m7 + m11; let s13 = m7 - m11 - M[15u * pStride + oBase];
  let bias = U[cfg.bOff + o4];`;

  // 1. Exact prep_xtrans: packs 3x3 X-Trans cells into 15 channels (padded to 16 = 4 vec4s) at 1/3 res.
  const prepCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, vw: u32, vh: u32 }
@group(0) @binding(0) var<storage, read> mos: array<T>;
@group(0) @binding(1) var<storage, read> sig: array<T>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
const W: u32 = ${W}u; const PW: u32 = ${W1}u;
@compute @workgroup_size(16, 4, 1)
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

  // 2. Row-streaming zero-spill Winograd input transform B^T (d B) in native vec4<T> (<= 24 regs in f16, 16-lane coalesced V writes).
  const winoInCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, ci4: u32, preAct: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32 }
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
  let nTiles = cfg.tw * cfg.thStrip; let cBase = c * nTiles + sy * cfg.tw + tx; let pStride = cfg.ci4 * nTiles;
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

  // 3. 4x2 register-blocked native vec4<T> Winograd GEMM (<= 32 regs in f16 = 100% Mali-G68 occupancy, 2x native FP16 FMA, 4x U reuse).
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
  let t0 = wg.x * 64u + l.x; let o0 = (wg.y * 4u + l.y) * 2u; let p = wg.z + valid.z0;
  if (t0 >= cfg.nTiles || o0 >= cfg.co4 || p >= 16u) { return; }
  let nMax = cfg.nTiles - 1u; let o1c = min(o0 + 1u, cfg.co4 - 1u);
  var a00 = vec4<T>(T(0.0)); var a10 = vec4<T>(T(0.0)); var a20 = vec4<T>(T(0.0)); var a30 = vec4<T>(T(0.0));
  var a01 = vec4<T>(T(0.0)); var a11 = vec4<T>(T(0.0)); var a21 = vec4<T>(T(0.0)); var a31 = vec4<T>(T(0.0));
  var vRow = p * cfg.ci4 * cfg.nTiles;
  var b0 = cfg.uOff + (p * cfg.co4 + o0) * cfg.ci4 * 4u;
  var b1 = cfg.uOff + (p * cfg.co4 + o1c) * cfg.ci4 * 4u;
  for (var i4 = 0u; i4 < cfg.ci4; i4++) {
    let x0 = V[vRow + t0]; let x1 = V[vRow + min(t0 + 16u, nMax)];
    let x2 = V[vRow + min(t0 + 32u, nMax)]; let x3 = V[vRow + min(t0 + 48u, nMax)];
    var w = U[b0];      a00 = fma(vec4<T>(x0.x), w, a00); a10 = fma(vec4<T>(x1.x), w, a10); a20 = fma(vec4<T>(x2.x), w, a20); a30 = fma(vec4<T>(x3.x), w, a30);
    w = U[b0 + 1u];     a00 = fma(vec4<T>(x0.y), w, a00); a10 = fma(vec4<T>(x1.y), w, a10); a20 = fma(vec4<T>(x2.y), w, a20); a30 = fma(vec4<T>(x3.y), w, a30);
    w = U[b0 + 2u];     a00 = fma(vec4<T>(x0.z), w, a00); a10 = fma(vec4<T>(x1.z), w, a10); a20 = fma(vec4<T>(x2.z), w, a20); a30 = fma(vec4<T>(x3.z), w, a30);
    w = U[b0 + 3u];     a00 = fma(vec4<T>(x0.w), w, a00); a10 = fma(vec4<T>(x1.w), w, a10); a20 = fma(vec4<T>(x2.w), w, a20); a30 = fma(vec4<T>(x3.w), w, a30);
    w = U[b1];          a01 = fma(vec4<T>(x0.x), w, a01); a11 = fma(vec4<T>(x1.x), w, a11); a21 = fma(vec4<T>(x2.x), w, a21); a31 = fma(vec4<T>(x3.x), w, a31);
    w = U[b1 + 1u];     a01 = fma(vec4<T>(x0.y), w, a01); a11 = fma(vec4<T>(x1.y), w, a11); a21 = fma(vec4<T>(x2.y), w, a21); a31 = fma(vec4<T>(x3.y), w, a31);
    w = U[b1 + 2u];     a01 = fma(vec4<T>(x0.z), w, a01); a11 = fma(vec4<T>(x1.z), w, a11); a21 = fma(vec4<T>(x2.z), w, a21); a31 = fma(vec4<T>(x3.z), w, a31);
    w = U[b1 + 3u];     a01 = fma(vec4<T>(x0.w), w, a01); a11 = fma(vec4<T>(x1.w), w, a11); a21 = fma(vec4<T>(x2.w), w, a21); a31 = fma(vec4<T>(x3.w), w, a31);
    vRow += cfg.nTiles; b0 += 4u; b1 += 4u;
  }
  let mBase = p * cfg.co4 * cfg.nTiles; let m0 = mBase + o0 * cfg.nTiles;
  M[m0 + t0] = a00;
  if (t0 + 16u < cfg.nTiles) { M[m0 + t0 + 16u] = a10; }
  if (t0 + 32u < cfg.nTiles) { M[m0 + t0 + 32u] = a20; }
  if (t0 + 48u < cfg.nTiles) { M[m0 + t0 + 48u] = a30; }
  if (o0 + 1u < cfg.co4) {
    let m1 = mBase + (o0 + 1u) * cfg.nTiles;
    M[m1 + t0] = a01;
    if (t0 + 16u < cfg.nTiles) { M[m1 + t0 + 16u] = a11; }
    if (t0 + 32u < cfg.nTiles) { M[m1 + t0 + 32u] = a21; }
    if (t0 + 48u < cfg.nTiles) { M[m1 + t0 + 48u] = a31; }
  }
}`;

  // 4. Winograd inverse transform + bias (+ optional skip) into HWC4 (native vec4<T>, 16-lane coalesced M reads).
  const winoOutHwcCode = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, co4: u32, bOff: u32, skip: u32, cout: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> skipBuf: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let o4 = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || o4 >= cfg.co4) { return; }
  let ty = cfg.ty0 + sy; let nTiles = cfg.tw * cfg.thStrip;
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;${WINO_INV}
  let x0 = tx * 2u; let y0 = ty * 2u; let sw = cfg.strideW; let sk = cfg.skip != 0u;
  if (y0 < cfg.ph) {
    if (x0 < cfg.pw) { let i = (y0 * sw + x0) * cfg.co4 + o4; var v = s00 + s01 + s02 + bias; if (sk) { v += skipBuf[i]; } outp[i] = v; }
    if (x0 + 1u < cfg.pw) { let i = (y0 * sw + x0 + 1u) * cfg.co4 + o4; var v = s01 - s02 - s03 + bias; if (sk) { v += skipBuf[i]; } outp[i] = v; }
  }
  if (y0 + 1u < cfg.ph) {
    if (x0 < cfg.pw) { let i = ((y0 + 1u) * sw + x0) * cfg.co4 + o4; var v = s10 + s11 + s12 + bias; if (sk) { v += skipBuf[i]; } outp[i] = v; }
    if (x0 + 1u < cfg.pw) { let i = ((y0 + 1u) * sw + x0 + 1u) * cfg.co4 + o4; var v = s11 - s12 - s13 + bias; if (sk) { v += skipBuf[i]; } outp[i] = v; }
  }
}`;

  // 5. 2x2 register-blocked PixelUnshuffle(2) -> LeakyReLU(0.1) -> Conv1x1 in native vec4<T> (2x fewer input & weight loads).
  const downCode = /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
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
  var a00 = U[cfg.bOff + o0]; var a10 = a00; var a01 = U[cfg.bOff + o1c]; var a11 = a01;
  for (var c4 = 0u; c4 < c14; c4++) {
    let wb0 = cfg.wOff + (o0 * c14 + c4) * 16u; let wb1 = cfg.wOff + (o1c * c14 + c4) * 16u;
    for (var s = 0u; s < 4u; s++) {
      let sy = y1 + (s >> 1u); let sx = s & 1u;
      let p0 = lr(inp[(sy * s1 + x1a + sx) * c14 + c4]);
      let p1 = lr(inp[(sy * s1 + x1b + sx) * c14 + c4]);
      let k0 = wb0 + s * 4u; let k1 = wb1 + s * 4u;
      var w = U[k0];      a00 = fma(vec4<T>(p0.x), w, a00); a10 = fma(vec4<T>(p1.x), w, a10);
      w = U[k0 + 1u];     a00 = fma(vec4<T>(p0.y), w, a00); a10 = fma(vec4<T>(p1.y), w, a10);
      w = U[k0 + 2u];     a00 = fma(vec4<T>(p0.z), w, a00); a10 = fma(vec4<T>(p1.z), w, a10);
      w = U[k0 + 3u];     a00 = fma(vec4<T>(p0.w), w, a00); a10 = fma(vec4<T>(p1.w), w, a10);
      w = U[k1];          a01 = fma(vec4<T>(p0.x), w, a01); a11 = fma(vec4<T>(p1.x), w, a11);
      w = U[k1 + 1u];     a01 = fma(vec4<T>(p0.y), w, a01); a11 = fma(vec4<T>(p1.y), w, a11);
      w = U[k1 + 2u];     a01 = fma(vec4<T>(p0.z), w, a01); a11 = fma(vec4<T>(p1.z), w, a11);
      w = U[k1 + 3u];     a01 = fma(vec4<T>(p0.w), w, a01); a11 = fma(vec4<T>(p1.w), w, a11);
    }
  }
  let rBase = y2 * cfg.s2;
  outp[(rBase + x2a) * cfg.c24 + o0] = a00;
  if (hasB) { outp[(rBase + x2b) * cfg.c24 + o0] = a10; }
  if (hasO1) {
    outp[(rBase + x2a) * cfg.c24 + o1] = a01;
    if (hasB) { outp[(rBase + x2b) * cfg.c24 + o1] = a11; }
  }
}`;

  // 6. Winograd inverse transform + PixelShuffle(2) + skip1 add (1/6 -> 1/3 res, native vec4<T>, 16x4 coalesced).
  const winoOutUpShuf2Code = /* wgsl */ `${hdr}
struct Cfg { pw2: u32, ph2: u32, co4: u32, bOff: u32, c14: u32, stride1: u32, tw: u32, thStrip: u32, ty0: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> skip1: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let tx = g.x; let sy = g.y; let o4 = g.z;
  if (tx >= cfg.tw || sy >= cfg.thStrip || o4 >= cfg.co4) { return; }
  let ty = cfg.ty0 + sy; let nTiles = cfg.tw * cfg.thStrip;
  let oBase = o4 * nTiles + sy * cfg.tw + tx; let pStride = cfg.co4 * nTiles;${WINO_INV}
  let c14 = cfg.c14; let sub = o4 / c14; let c4 = o4 - sub * c14;
  let dy = sub >> 1u; let dx = sub & 1u; let st1 = cfg.stride1;
  let x0 = tx * 2u; let y0 = ty * 2u;
  if (y0 < cfg.ph2) {
    if (x0 < cfg.pw2) { let idx = ((y0 * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = s00 + s01 + s02 + bias + skip1[idx]; }
    if (x0 + 1u < cfg.pw2) { let idx = ((y0 * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = s01 - s02 - s03 + bias + skip1[idx]; }
  }
  if (y0 + 1u < cfg.ph2) {
    if (x0 < cfg.pw2) { let idx = (((y0 + 1u) * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = s10 + s11 + s12 + bias + skip1[idx]; }
    if (x0 + 1u < cfg.pw2) { let idx = (((y0 + 1u) * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = s11 - s12 - s13 + bias + skip1[idx]; }
  }
}`;

  // 7. Winograd inverse transform + PixelShuffle(3) into CHW 3-plane full-resolution `up` buffer (native vec4<T>, 16x4 coalesced).
  const winoOutShuf3Code = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, co4: u32, bOff: u32, skip: u32, cout: u32, tw: u32, thStrip: u32, ty0: u32, strideW: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> outChw: array<T>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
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
@compute @workgroup_size(16, 4, 1)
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

  // 8. Packs CHW up[0..2] + mos into interleaved HWC4 vec4<T>(up0, up1, up2, mos) in the free ping-pong buffer (0 extra VRAM).
  const packHead3Code = /* wgsl */ `${hdr}
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> up: array<T>;
@group(0) @binding(1) var<storage, read> mos: array<T>;
@group(0) @binding(2) var<storage, read_write> upMos: array<vec4<T>>;
@group(0) @binding(3) var<uniform> valid: Valid;
const W: u32 = ${W}u; const PL: u32 = ${W * W}u;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= valid.w || g.y >= valid.h) { return; }
  let i = g.y * W + g.x;
  upMos[i] = vec4<T>(up[i], up[PL + i], up[2u * PL + i], mos[i]);
}`;

  const hRegs = Array.from({ length: K }, (_, j) => `h${j}`);
  const hInit = hRegs.map((h, j) => `var ${h} = pw[bBase + 720u + c0 + ${j}u];`).join(' ');
  const hFma = (/** @type {string} */ v) => hRegs.map((h, j) => `${h} = fma(vec4<T>(${v}), pw[wi + ${j}u], ${h});`).join(' ');
  const hAct = hRegs.map((h) => `${h} = max(${h}, ${h} * T(0.1));`).join(' ');
  const hDot = (/** @type {number} */ ch) => hRegs.map((h, j) => `dot(vec4f(${h}), vec4f(pw[W1 + ${ch * 16}u + c0 + ${j}u]))`).join(' + ');

  // 9. Coalesced 2-pass (f16 K=8, <=29 regs = 100% Mali-G68 occ) / 4-pass (f32 K=4) 36-phase residual head.
  const head36Code = /* wgsl */ `${hdr}
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> upMos: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> pw: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> sig: array<T>;
@group(0) @binding(3) var<storage, read_write> outp: array<T>;
@group(0) @binding(4) var<uniform> valid: Valid;
const W: u32 = ${W}u; const P: u32 = 6u; const NV: u32 = 16u;
const NW0: u32 = ${head.nw0}u; const W1: u32 = ${head.w1Rel}u;
const RESIDUAL_UP: bool = ${head.residualUp ? 'true' : 'false'};
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 16u + l.x) * P + bank % P; let y = (wg.y * 4u + l.y) * P + bank / P;
  if (x >= valid.w || y >= valid.h) { return; }
  let plane = W * W; let bBase = bank * NW0; let rb = vec4f(pw[W1 + 48u]);
  var r0 = rb.x; var r1 = rb.y; var r2 = rb.z;
  for (var c0 = 0u; c0 < NV; c0 += ${K}u) {
    ${hInit}
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = y + dy - 1u;
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = x + dx - 1u;
        let ok = xx < valid.w && yy < valid.h;
        let idx = select(0u, yy * W + xx, ok); let gn = select(T(0.0), T(1.0), ok);
        let q = upMos[idx] * gn; let s = sig[idx] * gn;
        var wi = bBase + (dy * 3u + dx) * 5u * NV + c0;
        ${hFma('q.x')} wi += NV;
        ${hFma('q.y')} wi += NV;
        ${hFma('q.z')} wi += NV;
        ${hFma('q.w')} wi += NV;
        ${hFma('s')}
      }
    }
    ${hAct}
    r0 += ${hDot(0)}; r1 += ${hDot(1)}; r2 += ${hDot(2)};
  }
  let px = y * W + x;
  if (RESIDUAL_UP) { let cen = vec4f(upMos[px]); r0 += cen.x; r1 += cen.y; r2 += cen.z; }
  outp[px] = T(r0); outp[plane + px] = T(r1); outp[2u * plane + px] = T(r2);
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wGemm, wOutHwc, down, wOutUp2, wOutShuf3, packHead3, head36] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoGemmCode), mk(winoOutHwcCode),
    mk(downCode), mk(winoOutUpShuf2Code), mk(winoOutShuf3Code), mk(packHead3Code), mk(head36Code),
  ]);
  return { prep, wIn, wGemm, wOutHwc, down, wOutUp2, wOutShuf3, packHead3, head36 };
}
