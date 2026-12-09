// @ts-check
// WGSL compute kernels for X-Trans V3 Model B (2-scale zero-spill Mali Valhall fused Winograd F(2x2, 3x3) U-Net
// + 128-bit mat2x4<f16> PixelUnshuffle(2)/Conv1x1 downsample + fused PixelShuffle(2) skip-add upsample + 2-pixel 36-phase head).
// Kept separate from net-wino-v3.js so every source file stays cleanly under the repository's 500-line cap.

/** Compiles all 7 reusable compute pipelines for `xtrans-unet-v3` (supports both f16 and f32 storage).
 * @param {GPUDevice} device @param {boolean} f16 @param {number} win
 * @param {{ nw0: number, w1Rel: number, residualUp: boolean }} head */
export async function compileV3Shaders(device, f16, win, head) {
  const hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = win, W1 = W / 3;

  // Shared fused Winograd GEMM + A^T M A body (zero M buffer DRAM traffic, zero stack spill on Mali-G68):
  //   f16: 2 tiles x 1 o4 per thread, @workgroup_size(8, 8, 1) (8x V L1 reuse, 128-bit mat2x4<f16> loads on V & U, 46-50 regs, 0 spills).
  //   f32: 1 tile x 1 o4 per thread, @workgroup_size(8, 8, 1) (native 128-bit vec4<f32> loads).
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
      m = fma(vec4<f32>(x.x), U[uOff], m);
      m = fma(vec4<f32>(x.y), U[uOff + 1u], m);
      m = fma(vec4<f32>(x.z), U[uOff + 2u], m);
      m = fma(vec4<f32>(x.w), U[uOff + 3u], m);
      vOff += cfg.nUnits; uOff += 4u;
    }
    let r = p >> 2u; let c = p & 3u;
    if (r < 3u) {
      if (c < 3u) { y00 += m; }
      if (c == 1u) { y01 += m; } else if (c > 1u) { y01 -= m; }
    }
    if (r == 1u) {
      if (c < 3u) { y10 += m; }
      if (c == 1u) { y11 += m; } else if (c > 1u) { y11 -= m; }
    } else if (r > 1u) {
      if (c < 3u) { y10 -= m; }
      if (c == 1u) { y11 -= m; } else if (c > 1u) { y11 += m; }
    }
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

  const VU = f16 ? 'mat2x4<f16>' : 'vec4<f32>';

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

  // 2. Row-streaming zero-spill Winograd input transform B^T (d B) writing even-padded vStride so fused GEMM reads 128-bit mat2x4<f16>.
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

  // 3. Fused Winograd GEMM + A^T M A + bias (+ optional skip) into HWC4 (Mali-G68: 47 regs, 0 spills, 0 M-buffer DRAM).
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

  // 4. 2x2 register-blocked PixelUnshuffle(2) -> LeakyReLU(0.1) -> Conv1x1 (f16 uses 128-bit mat2x4<f16> weights: 57 regs, 0 spills, 1.45x fewer LS cycles).
  const downCode = f16 ? /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<f16>>;
@group(0) @binding(1) var<storage, read> U: array<mat2x4<f16>>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<f16>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn lr(v: vec4<f16>) -> vec4<f16> { return max(v, v * 0.1h); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let x2a = wg.x * 32u + l.x; let x2b = x2a + 16u; let y2 = wg.y * 4u + l.y; let o0 = wg.z * 2u; let o1 = o0 + 1u;
  if (x2a >= cfg.w2 || y2 >= cfg.h2 || o0 >= cfg.c24) { return; }
  let hasB = x2b < cfg.w2; let hasO1 = o1 < cfg.c24;
  let x1a = x2a * 2u; let x1b = select(x2a, x2b, hasB) * 2u; let y1 = y2 * 2u; let o1c = select(o0, o1, hasO1);
  let c14 = cfg.c14; let s1 = cfg.s1;
  let b01 = U[cfg.bOff + wg.z];
  var a00 = b01[0]; var a10 = a00; var a01 = select(b01[0], b01[1], hasO1); var a11 = a01;
  for (var c4 = 0u; c4 < c14; c4++) {
    let wb0 = cfg.wOff + (o0 * c14 + c4) * 8u; let wb1 = cfg.wOff + (o1c * c14 + c4) * 8u;
    for (var s = 0u; s < 4u; s++) {
      let sy = y1 + (s >> 1u); let sx = s & 1u;
      let p0 = lr(inp[(sy * s1 + x1a + sx) * c14 + c4]);
      let p1 = lr(inp[(sy * s1 + x1b + sx) * c14 + c4]);
      let k0 = wb0 + s * 2u; let k1 = wb1 + s * 2u;
      var w = U[k0];
      a00 = fma(vec4<f16>(p0.x), w[0], a00); a10 = fma(vec4<f16>(p1.x), w[0], a10);
      a00 = fma(vec4<f16>(p0.y), w[1], a00); a10 = fma(vec4<f16>(p1.y), w[1], a10);
      w = U[k0 + 1u];
      a00 = fma(vec4<f16>(p0.z), w[0], a00); a10 = fma(vec4<f16>(p1.z), w[0], a10);
      a00 = fma(vec4<f16>(p0.w), w[1], a00); a10 = fma(vec4<f16>(p1.w), w[1], a10);
      w = U[k1];
      a01 = fma(vec4<f16>(p0.x), w[0], a01); a11 = fma(vec4<f16>(p1.x), w[0], a11);
      a01 = fma(vec4<f16>(p0.y), w[1], a01); a11 = fma(vec4<f16>(p1.y), w[1], a11);
      w = U[k1 + 1u];
      a01 = fma(vec4<f16>(p0.z), w[0], a01); a11 = fma(vec4<f16>(p1.z), w[0], a11);
      a01 = fma(vec4<f16>(p0.w), w[1], a01); a11 = fma(vec4<f16>(p1.w), w[1], a11);
    }
  }
  let rBase = y2 * cfg.s2;
  outp[(rBase + x2a) * cfg.c24 + o0] = a00;
  if (hasB) { outp[(rBase + x2b) * cfg.c24 + o0] = a10; }
  if (hasO1) {
    outp[(rBase + x2a) * cfg.c24 + o1] = a01;
    if (hasB) { outp[(rBase + x2b) * cfg.c24 + o1] = a11; }
  }
}` : /* wgsl */ `${hdr}
struct Cfg { w2: u32, h2: u32, c14: u32, c24: u32, s1: u32, s2: u32, wOff: u32, bOff: u32 }
@group(0) @binding(0) var<storage, read> inp: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> cfg: Cfg;
fn lr(v: vec4<f32>) -> vec4<f32> { return max(v, v * 0.1); }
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
      var w = U[k0];  a00 = fma(vec4<f32>(p0.x), w, a00); a10 = fma(vec4<f32>(p1.x), w, a10);
      w = U[k0 + 1u]; a00 = fma(vec4<f32>(p0.y), w, a00); a10 = fma(vec4<f32>(p1.y), w, a10);
      w = U[k0 + 2u]; a00 = fma(vec4<f32>(p0.z), w, a00); a10 = fma(vec4<f32>(p1.z), w, a10);
      w = U[k0 + 3u]; a00 = fma(vec4<f32>(p0.w), w, a00); a10 = fma(vec4<f32>(p1.w), w, a10);
      w = U[k1];      a01 = fma(vec4<f32>(p0.x), w, a01); a11 = fma(vec4<f32>(p1.x), w, a11);
      w = U[k1 + 1u]; a01 = fma(vec4<f32>(p0.y), w, a01); a11 = fma(vec4<f32>(p1.y), w, a11);
      w = U[k1 + 2u]; a01 = fma(vec4<f32>(p0.z), w, a01); a11 = fma(vec4<f32>(p1.z), w, a11);
      w = U[k1 + 3u]; a01 = fma(vec4<f32>(p0.w), w, a01); a11 = fma(vec4<f32>(p1.w), w, a11);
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

  // 5. Fused Winograd GEMM + A^T M A + PixelShuffle(2) + skip1 add (1/6 -> 1/3 res, Mali-G68: 46 regs, 0 spills).
  const winoFusedUp2Code = /* wgsl */ `${hdr}
struct Cfg { pw: u32, ph: u32, ci4: u32, co4: u32, uOff: u32, bOff: u32, c14: u32, tw: u32, thStrip: u32, ty0: u32, stride1: u32, nUnits: u32 }
@group(0) @binding(0) var<storage, read> V: array<${VU}>;
@group(0) @binding(1) var<storage, read> U: array<${VU}>;
@group(0) @binding(2) var<storage, read> skip1: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> outp: array<vec4<T>>;
@group(0) @binding(4) var<uniform> cfg: Cfg;
@group(0) @binding(5) var<uniform> valid: vec4<u32>;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {${fusedGemmBody}
  let c14 = cfg.c14; let sub = o4 / c14; let c4 = o4 - sub * c14;
  let dy = sub >> 1u; let dx = sub & 1u; let st1 = cfg.stride1;${fusedWriteLoop(`
    if (y0 < cfg.ph) {
      if (x0 < cfg.pw) { let idx = ((y0 * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = a0 + skip1[idx]; }
      if (x0 + 1u < cfg.pw) { let idx = ((y0 * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = a1 + skip1[idx]; }
    }
    if (y0 + 1u < cfg.ph) {
      if (x0 < cfg.pw) { let idx = (((y0 + 1u) * 2u + dy) * st1 + (x0 * 2u + dx)) * c14 + c4; outp[idx] = a2 + skip1[idx]; }
      if (x0 + 1u < cfg.pw) { let idx = (((y0 + 1u) * 2u + dy) * st1 + ((x0 + 1u) * 2u + dx)) * c14 + c4; outp[idx] = a3 + skip1[idx]; }
    }`)}
}`;

  // 6. Fused Winograd GEMM + A^T M A + PixelShuffle(3) into CHW 3-plane full-resolution `up` buffer (Mali-G68: 50 regs, 0 spills).
  const winoFusedShuf3Code = /* wgsl */ `${hdr}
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

  // 7. Packs CHW up[0..2] + mos into interleaved HWC4 vec4<T>(up0, up1, up2, mos) in the free ping-pong buffer (0 extra VRAM).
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

  // 8. 36-phase residual head:
  //    f16: 2 pixels (x, x+6) x K=4 with 128-bit mat2x4<f16> pw loads (Mali-G68: 64 regs, 0 spills, 3.0x fewer LS loads/px!).
  //    f32: 1 pixel x K=4 with native 128-bit vec4<f32> pw loads.
  const head36Code = f16 ? /* wgsl */ `${hdr}
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> upMos: array<vec4<f16>>;
@group(0) @binding(1) var<storage, read> pw: array<mat2x4<f16>>;
@group(0) @binding(2) var<storage, read> sig: array<f16>;
@group(0) @binding(3) var<storage, read_write> outp: array<f16>;
@group(0) @binding(4) var<uniform> valid: Valid;
const W: u32 = ${W}u; const P: u32 = 6u; const NV2: u32 = 8u;
const NW02: u32 = ${head.nw0 >> 1}u; const W12: u32 = ${head.w1Rel >> 1}u;
const RESIDUAL_UP: bool = ${head.residualUp ? 'true' : 'false'};
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let bx = (wg.x * 16u + l.x) * 2u;
  let x0 = bx * P + bank % P; let x1 = x0 + P; let y = (wg.y * 4u + l.y) * P + bank / P;
  if (x0 >= valid.w || y >= valid.h) { return; }
  let has1 = x1 < valid.w; let plane = W * W; let bBase = bank * NW02;
  let rb = vec4f(pw[W12 + 24u][0]);
  var r0a = rb.x; var r1a = rb.y; var r2a = rb.z;
  var r0b = rb.x; var r1b = rb.y; var r2b = rb.z;
  for (var c0 = 0u; c0 < NV2; c0 += 2u) {
    let b01 = pw[bBase + 360u + c0]; let b23 = pw[bBase + 360u + c0 + 1u];
    var ha0 = b01[0]; var ha1 = b01[1]; var ha2 = b23[0]; var ha3 = b23[1];
    var hb0 = ha0; var hb1 = ha1; var hb2 = ha2; var hb3 = ha3;
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = y + dy - 1u;
      for (var dx = 0u; dx < 3u; dx++) {
        let xa = x0 + dx - 1u; let xb = x1 + dx - 1u;
        let oka = xa < valid.w && yy < valid.h; let okb = xb < valid.w && yy < valid.h;
        let ia = select(0u, yy * W + xa, oka); let ib = select(0u, yy * W + xb, okb);
        let qa = upMos[ia] * select(0.0h, 1.0h, oka); let sa = sig[ia] * select(0.0h, 1.0h, oka);
        let qb = upMos[ib] * select(0.0h, 1.0h, okb); let sb = sig[ib] * select(0.0h, 1.0h, okb);
        var wi = bBase + (dy * 3u + dx) * 5u * NV2 + c0;
        ${['qa.x,qb.x', 'qa.y,qb.y', 'qa.z,qb.z', 'qa.w,qb.w', 'sa,sb'].map((pair, pi) => {
          const [fa, fb] = pair.split(',');
          return `{ var w01 = pw[wi]; var w23 = pw[wi + 1u];
          ha0 = fma(vec4<f16>(${fa}), w01[0], ha0); hb0 = fma(vec4<f16>(${fb}), w01[0], hb0);
          ha1 = fma(vec4<f16>(${fa}), w01[1], ha1); hb1 = fma(vec4<f16>(${fb}), w01[1], hb1);
          ha2 = fma(vec4<f16>(${fa}), w23[0], ha2); hb2 = fma(vec4<f16>(${fb}), w23[0], hb2);
          ha3 = fma(vec4<f16>(${fa}), w23[1], ha3); hb3 = fma(vec4<f16>(${fb}), w23[1], hb3); }${pi < 4 ? ' wi += NV2;' : ''}`;
        }).join('\n        ')}
      }
    }
    ha0 = max(ha0, ha0 * 0.1h); ha1 = max(ha1, ha1 * 0.1h); ha2 = max(ha2, ha2 * 0.1h); ha3 = max(ha3, ha3 * 0.1h);
    hb0 = max(hb0, hb0 * 0.1h); hb1 = max(hb1, hb1 * 0.1h); hb2 = max(hb2, hb2 * 0.1h); hb3 = max(hb3, hb3 * 0.1h);
    for (var ch = 0u; ch < 3u; ch++) {
      let o01 = pw[W12 + ch * NV2 + c0]; let o23 = pw[W12 + ch * NV2 + c0 + 1u];
      let da = dot(vec4f(ha0), vec4f(o01[0])) + dot(vec4f(ha1), vec4f(o01[1])) + dot(vec4f(ha2), vec4f(o23[0])) + dot(vec4f(ha3), vec4f(o23[1]));
      let db = dot(vec4f(hb0), vec4f(o01[0])) + dot(vec4f(hb1), vec4f(o01[1])) + dot(vec4f(hb2), vec4f(o23[0])) + dot(vec4f(hb3), vec4f(o23[1]));
      if (ch == 0u) { r0a += da; r0b += db; } else if (ch == 1u) { r1a += da; r1b += db; } else { r2a += da; r2b += db; }
    }
  }
  let pa = y * W + x0;
  if (RESIDUAL_UP) { let ca = vec4f(upMos[pa]); r0a += ca.x; r1a += ca.y; r2a += ca.z; }
  outp[pa] = f16(r0a); outp[plane + pa] = f16(r1a); outp[2u * plane + pa] = f16(r2a);
  if (has1) {
    let pb = y * W + x1;
    if (RESIDUAL_UP) { let cb = vec4f(upMos[pb]); r0b += cb.x; r1b += cb.y; r2b += cb.z; }
    outp[pb] = f16(r0b); outp[plane + pb] = f16(r1b); outp[2u * plane + pb] = f16(r2b);
  }
}` : /* wgsl */ `${hdr}
struct Valid { h: u32, w: u32, z0: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> upMos: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> pw: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> sig: array<f32>;
@group(0) @binding(3) var<storage, read_write> outp: array<f32>;
@group(0) @binding(4) var<uniform> valid: Valid;
const W: u32 = ${W}u; const P: u32 = 6u; const NV: u32 = 16u;
const NW0: u32 = ${head.nw0}u; const W1: u32 = ${head.w1Rel}u;
const RESIDUAL_UP: bool = ${head.residualUp ? 'true' : 'false'};
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let bank = wg.z + valid.z0;
  let x = (wg.x * 16u + l.x) * P + bank % P; let y = (wg.y * 4u + l.y) * P + bank / P;
  if (x >= valid.w || y >= valid.h) { return; }
  let plane = W * W; let bBase = bank * NW0; let rb = pw[W1 + 48u];
  var r0 = rb.x; var r1 = rb.y; var r2 = rb.z;
  for (var c0 = 0u; c0 < NV; c0 += 4u) {
    var h0 = pw[bBase + 720u + c0]; var h1 = pw[bBase + 720u + c0 + 1u]; var h2 = pw[bBase + 720u + c0 + 2u]; var h3 = pw[bBase + 720u + c0 + 3u];
    for (var dy = 0u; dy < 3u; dy++) {
      let yy = y + dy - 1u;
      for (var dx = 0u; dx < 3u; dx++) {
        let xx = x + dx - 1u; let ok = xx < valid.w && yy < valid.h;
        let idx = select(0u, yy * W + xx, ok); let gn = select(0.0, 1.0, ok);
        let q = upMos[idx] * gn; let s = sig[idx] * gn;
        var wi = bBase + (dy * 3u + dx) * 5u * NV + c0;
        ${['q.x', 'q.y', 'q.z', 'q.w', 's'].map((v, pi) => `h0 = fma(vec4f(${v}), pw[wi], h0); h1 = fma(vec4f(${v}), pw[wi + 1u], h1); h2 = fma(vec4f(${v}), pw[wi + 2u], h2); h3 = fma(vec4f(${v}), pw[wi + 3u], h3);${pi < 4 ? ' wi += NV;' : ''}`).join('\n        ')}
      }
    }
    h0 = max(h0, h0 * 0.1); h1 = max(h1, h1 * 0.1); h2 = max(h2, h2 * 0.1); h3 = max(h3, h3 * 0.1);
    r0 += dot(h0, pw[W1 + c0]) + dot(h1, pw[W1 + c0 + 1u]) + dot(h2, pw[W1 + c0 + 2u]) + dot(h3, pw[W1 + c0 + 3u]);
    r1 += dot(h0, pw[W1 + 16u + c0]) + dot(h1, pw[W1 + 16u + c0 + 1u]) + dot(h2, pw[W1 + 16u + c0 + 2u]) + dot(h3, pw[W1 + 16u + c0 + 3u]);
    r2 += dot(h0, pw[W1 + 32u + c0]) + dot(h1, pw[W1 + 32u + c0 + 1u]) + dot(h2, pw[W1 + 32u + c0 + 2u]) + dot(h3, pw[W1 + 32u + c0 + 3u]);
  }
  let px = y * W + x;
  if (RESIDUAL_UP) { let cen = upMos[px]; r0 += cen.x; r1 += cen.y; r2 += cen.z; }
  outp[px] = r0; outp[plane + px] = r1; outp[2u * plane + px] = r2;
}`;

  const mk = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, wIn, wFusedHwc, down, wFusedUp2, wFusedShuf3, packHead3, head36] = await Promise.all([
    mk(prepCode), mk(winoInCode), mk(winoFusedHwcCode), mk(downCode),
    mk(winoFusedUp2Code), mk(winoFusedShuf3Code), mk(packHead3Code), mk(head36Code),
  ]);
  return { prep, wIn, wFusedHwc, down, wFusedUp2, wFusedShuf3, packHead3, head36 };
}
