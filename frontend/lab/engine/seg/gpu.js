// @ts-check
// The segmentation graph (ir.js) on WebGPU, in the worker: one compute pass a node, floats in storage buffers laid out as
// cpu.js lays them (channels first), so the two agree to float rounding (tests/lab-seg-browser.test.mjs checks it). A
// convolution gives each invocation one pixel and four output channels (one for a depthwise or a lone channel), its
// weights read as vec4. Buffers are taken from a pool by size and handed back once their tensor's last reader has run;
// the work is sent in slices, and between them a cancel is heard and a phone's GPU is never held for long at once.

/** @typedef {import('./ir.js').Node} Node @typedef {import('./ir.js').Graph} Graph */
const BIG = 3.0e38;
const HEAD = /* wgsl */ `
struct P { C: u32, H: u32, W: u32, xc: u32, xh: u32, xw: u32, I: u32, kh: u32, kw: u32, sh: u32, sw: u32, dh: u32, dw: u32,
  pt: i32, pl: i32, per: u32, bias: u32, k: u32, n: u32, off: u32, lo: f32, hi: f32, mode: u32, pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> x: array<f32>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
`;
const W8 = /* wgsl */ `@group(0) @binding(3) var<storage, read> w: array<f32>;`;
const CONV4 = /* wgsl */ `${HEAD}@group(0) @binding(3) var<storage, read> w: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = id.x; if (px >= p.H * p.W) { return; }
  let oc = id.y * 4u; let oy = i32(px / p.W); let ox = i32(px % p.W);
  let g = oc / p.per; let plane = p.xh * p.xw;
  var acc = w[p.bias / 4u + id.y];
  for (var ic = 0u; ic < p.I; ic++) {
    let base = (g * p.I + ic) * plane;
    for (var ky = 0u; ky < p.kh; ky++) {
      let iy = oy * i32(p.sh) - p.pt + i32(ky * p.dh);
      if (iy < 0 || iy >= i32(p.xh)) { continue; }
      for (var kx = 0u; kx < p.kw; kx++) {
        let ix = ox * i32(p.sw) - p.pl + i32(kx * p.dw);
        if (ix < 0 || ix >= i32(p.xw)) { continue; }
        acc += x[base + u32(iy) * p.xw + u32(ix)] * w[((id.y * p.I + ic) * p.kh + ky) * p.kw + kx];
      }
    }
  }
  let o = clamp(acc, vec4f(p.lo), vec4f(p.hi)); let hw = p.H * p.W;
  y[oc * hw + px] = o.x; y[(oc + 1u) * hw + px] = o.y; y[(oc + 2u) * hw + px] = o.z; y[(oc + 3u) * hw + px] = o.w;
}`;
const CONV1 = /* wgsl */ `${HEAD}${W8}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = id.x; if (px >= p.H * p.W) { return; }
  let oc = id.y; let oy = i32(px / p.W); let ox = i32(px % p.W);
  let g = oc / p.per; let plane = p.xh * p.xw;
  var acc = select(0.0, w[p.bias + oc], p.k == 1u);
  for (var ic = 0u; ic < p.I; ic++) {
    let base = (g * p.I + ic) * plane;
    for (var ky = 0u; ky < p.kh; ky++) {
      let iy = oy * i32(p.sh) - p.pt + i32(ky * p.dh);
      if (iy < 0 || iy >= i32(p.xh)) { continue; }
      for (var kx = 0u; kx < p.kw; kx++) {
        let ix = ox * i32(p.sw) - p.pl + i32(kx * p.dw);
        if (ix < 0 || ix >= i32(p.xw)) { continue; }
        acc += x[base + u32(iy) * p.xw + u32(ix)] * w[((oc * p.I + ic) * p.kh + ky) * p.kw + kx];
      }
    }
  }
  y[oc * p.H * p.W + px] = clamp(acc, p.lo, p.hi);
}`;
// the same two with half weights (f16.js): four output channels' weights as two words (vec2u), one as half a word
const CONV4H = CONV4.replace('w: array<vec4f>;', 'w: array<vec2u>;\nfn wq(i: u32) -> vec4f { let v = w[i]; return vec4f(unpack2x16float(v.x), unpack2x16float(v.y)); }')
  .replace('var acc = w[p.bias / 4u + id.y];', 'var acc = wq(p.bias / 4u + id.y);').replace('* w[((id.y * p.I + ic) * p.kh + ky) * p.kw + kx]', '* wq(((id.y * p.I + ic) * p.kh + ky) * p.kw + kx)');
const CONV1H = CONV1.replace('w: array<f32>;', 'w: array<u32>;\nfn wq(i: u32) -> f32 { return unpack2x16float(w[i / 2u])[i % 2u]; }').replace('w[p.bias + oc]', 'wq(p.bias + oc)').replace('* w[((oc * p.I + ic) * p.kh + ky) * p.kw + kx]', '* wq(((oc * p.I + ic) * p.kh + ky) * p.kw + kx)');
// pools (k: 0 max, 1 mean of what lies inside), bilinear resizes (mode: 0 half-pixel, 1 corners, 2 legacy)
const POOL = /* wgsl */ `${HEAD}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = id.x; if (px >= p.H * p.W) { return; } let c = id.y; let oy = i32(px / p.W); let ox = i32(px % p.W);
  var acc = select(0.0, -3.0e38, p.k == 0u); var n = 0.0;
  for (var ky = 0u; ky < p.kh; ky++) { let iy = oy * i32(p.sh) - p.pt + i32(ky); if (iy < 0 || iy >= i32(p.xh)) { continue; }
    for (var kx = 0u; kx < p.kw; kx++) { let ix = ox * i32(p.sw) - p.pl + i32(kx); if (ix < 0 || ix >= i32(p.xw)) { continue; }
      let v = x[(c * p.xh + u32(iy)) * p.xw + u32(ix)]; if (p.k == 0u) { acc = max(acc, v); } else { acc += v; } n += 1.0; } }
  if (p.k == 1u) { acc = acc / max(n, 1.0); }
  y[c * p.H * p.W + px] = clamp(acc, p.lo, p.hi);
}`;
const RESIZE = /* wgsl */ `${HEAD}
fn src(o: u32, n: u32, m: u32) -> f32 {
  var s = 0.0;
  if (p.mode == 1u) { if (m > 1u) { s = f32(o) * f32(n - 1u) / f32(m - 1u); } }
  else if (p.mode == 2u) { s = f32(o) * f32(n) / f32(m); }
  else if (m > 1u) { s = (f32(o) + 0.5) * f32(n) / f32(m) - 0.5; }
  return clamp(s, 0.0, f32(n - 1u));
}
fn near(o: u32, n: u32, m: u32) -> u32 {   // TensorFlow's nearest neighbour by the same modes (cpu.js nearest)
  var s = 0.0;
  if (p.mode == 1u) { if (m > 1u) { s = round(f32(o) * f32(n - 1u) / f32(m - 1u)); } }
  else if (p.mode == 2u) { s = floor(f32(o) * f32(n) / f32(m)); } else { s = floor((f32(o) + 0.5) * f32(n) / f32(m)); }
  return u32(clamp(s, 0.0, f32(n - 1u)));
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = id.x; if (px >= p.H * p.W) { return; } let c = id.y; let oy = px / p.W; let ox = px % p.W;
  if (p.k == 1u) { y[c * p.H * p.W + px] = clamp(x[(c * p.xh + near(oy, p.xh, p.H)) * p.xw + near(ox, p.xw, p.W)], p.lo, p.hi); return; }
  let sy = src(oy, p.xh, p.H); let sx = src(ox, p.xw, p.W);
  let y0 = u32(floor(sy)); let x0 = u32(floor(sx)); let y1 = min(y0 + 1u, p.xh - 1u); let x1 = min(x0 + 1u, p.xw - 1u);
  let ty = sy - f32(y0); let tx = sx - f32(x0); let b = c * p.xh * p.xw;
  let top = mix(x[b + y0 * p.xw + x0], x[b + y0 * p.xw + x1], tx); let bot = mix(x[b + y1 * p.xw + x0], x[b + y1 * p.xw + x1], tx);
  y[c * p.H * p.W + px] = clamp(mix(top, bot, ty), p.lo, p.hi);
}`;
// element by element (k: 0 copy into y at off from x at bias, 1 add, 2 sub, 3 mul, 4 sigmoid); the second operand at w
const ELEM = /* wgsl */ `${HEAD}${W8}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + id.y * 4194240u; if (i >= p.n) { return; }
  let a = x[p.bias + i]; var v = a;
  var j = i; let hw = p.H * p.W;   // the second tensor: the same shape, one channel over all (mode 1), or [C, bh, bw] tiled (mode 2: bh, bw in kh, kw)
  if (p.mode == 1u) { j = i % hw; } else if (p.mode == 2u) { let r = i % hw; j = ((i / hw) * p.kh + (r / p.W) % p.kh) * p.kw + (r % p.W) % p.kw; }
  if (p.k == 1u) { v = a + w[j]; } else if (p.k == 2u) { v = a - w[j]; } else if (p.k == 3u) { v = a * w[j]; } else if (p.k == 4u) { v = 1.0 / (1.0 + exp(-a)); }
  y[p.off + i] = clamp(v, p.lo, p.hi);
}`;
// the patch attention's two (ir.js): k 0, softmax over the patches for each place of each channel, one invocation a
// pixel; k 1, their sum, one invocation an element of [C, bh, bw]. bh, bw in kh, kw
const PATCH = /* wgsl */ `${HEAD}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let nY = p.xh / p.kh; let nX = p.xw / p.kw; var c = 0u; var py = 0u; var px = 0u;
  if (p.k == 1u) { let e = id.x; if (e >= p.xc * p.kh * p.kw) { return; } c = e / (p.kh * p.kw); py = (e / p.kw) % p.kh; px = e % p.kw; }
  else { let q = id.x; if (q >= p.xh * p.xw) { return; } c = id.y; py = (q / p.xw) % p.kh; px = (q % p.xw) % p.kw; }
  var m = -3.0e38; var s = 0.0;
  for (var k = 0u; k < nY * nX; k++) { let v = x[(c * p.xh + (k / nX) * p.kh + py) * p.xw + (k % nX) * p.kw + px]; if (p.k == 1u) { s += v; } else { m = max(m, v); } }
  if (p.k == 1u) { y[(c * p.kh + py) * p.kw + px] = clamp(s, p.lo, p.hi); return; }
  for (var k = 0u; k < nY * nX; k++) { s += exp(x[(c * p.xh + (k / nX) * p.kh + py) * p.xw + (k % nX) * p.kw + px] - m); }
  y[c * p.xh * p.xw + id.x] = clamp(exp(x[c * p.xh * p.xw + id.x] - m) / s, p.lo, p.hi);
}`;
// a transposed convolution without padding: each output pixel gathers the input pixels whose block covers it
const DECONV = /* wgsl */ `${HEAD}${W8}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = id.x; if (px >= p.H * p.W) { return; } let oc = id.y; let oy = px / p.W; let ox = px % p.W;
  var acc = select(0.0, w[p.bias + oc], p.k == 1u);
  for (var ky = 0u; ky < p.kh; ky++) { if (oy < ky || (oy - ky) % p.sh != 0u) { continue; } let iy = (oy - ky) / p.sh; if (iy >= p.xh) { continue; }
    for (var kx = 0u; kx < p.kw; kx++) { if (ox < kx || (ox - kx) % p.sw != 0u) { continue; } let ix = (ox - kx) / p.sw; if (ix >= p.xw) { continue; }
      for (var ic = 0u; ic < p.I; ic++) { acc += x[(ic * p.xh + iy) * p.xw + ix] * w[((oc * p.I + ic) * p.kh + ky) * p.kw + kx]; } } }
  y[oc * p.H * p.W + px] = clamp(acc, p.lo, p.hi);
}`;

/** A runner for graph `g` on `device`: `run(input) → output`. @param {GPUDevice} device @param {Graph} g */
export function gpuRunner(device, g) {
  const pipes = /** @type {Map<string, GPUComputePipeline>} */ (new Map());
  const pipe = (/** @type {string} */ code) => { let p = pipes.get(code); if (!p) { p = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } }); pipes.set(code, p); } return p; };
  const S = GPUBufferUsage.STORAGE, free = /** @type {Map<number, GPUBuffer[]>} */ (new Map()), dummy = device.createBuffer({ size: 16, usage: S });
  const take = (/** @type {number} */ bytes) => { const size = Math.max(16, Math.ceil(bytes / 256) * 256), l = free.get(size); return l?.pop() || device.createBuffer({ size, usage: S | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); };
  const give = (/** @type {GPUBuffer} */ b) => { if (!free.has(b.size)) free.set(b.size, []); /** @type {GPUBuffer[]} */ (free.get(b.size)).push(b); };
  const { nodes, last } = g.plan(), count = (/** @type {number[]} */ s) => s[0] * s[1] * s[2];
  // each convolution's weights (and bias, after them) uploaded once: four output channels interleaved for the vec4 kernel
  const weights = new Map();
  // (half weights, `w16`: the same layout in 16-bit codes, uploaded as they are, half the memory)
  for (const n of nodes) if (n.op === 'conv' || n.op === 'deconv') {
    const four = n.op === 'conv' && n.O % 4 === 0 && (n.O / n.groups) % 4 === 0, K = n.I * n.kh * n.kw, wl = n.O * K, half = !n.w && !!n.w16, W = half ? n.w16 : n.w, B = half ? n.b16 : n.b;
    const data = half ? new Uint16Array(Math.ceil((wl + n.O + 8) / 2) * 2) : new Float32Array(wl + n.O + 4);   // (whole 32-bit words: what writeBuffer takes)
    if (four) { for (let q = 0; q < n.O / 4; q++) for (let k = 0; k < K; k++) for (let l = 0; l < 4; l++) data[(q * K + k) * 4 + l] = W[(q * 4 + l) * K + k]; }
    else data.set(W);
    if (B) data.set(B, wl);
    const buf = device.createBuffer({ size: Math.ceil(data.byteLength / 4) * 4, usage: S | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buf, 0, data.buffer, 0, Math.ceil(data.byteLength / 4) * 4);
    weights.set(n, { buf, four, bias: wl, half, hasB: !!B });
  }
  /** One pass. @param {GPUCommandEncoder} enc @param {string} code @param {number[]} u @param {number[]} lohi @param {GPUBuffer} xb @param {GPUBuffer} yb @param {GPUBuffer | null} wb @param {number[]} groups @param {GPUBuffer[]} spent */
  function pass(enc, code, u, lohi, xb, yb, wb, groups, spent) {
    const ub = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), a = new ArrayBuffer(96), dv = new DataView(a);
    u.forEach((v, i) => (i === 13 || i === 14 ? dv.setInt32(i * 4, v, true) : dv.setUint32(i * 4, v, true)));
    dv.setFloat32(80, Math.max(-BIG, lohi[0]), true); dv.setFloat32(84, Math.min(BIG, lohi[1]), true); dv.setUint32(88, lohi[2] || 0, true);
    device.queue.writeBuffer(ub, 0, a); spent.push(ub);
    const p = pipe(code), entries = [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: { buffer: xb } }, { binding: 2, resource: { buffer: yb } }];
    if (code === CONV4 || code === CONV1 || code === CONV4H || code === CONV1H || code === ELEM || code === DECONV) entries.push({ binding: 3, resource: { buffer: wb || dummy } });
    const cp = enc.beginComputePass(); cp.setPipeline(p); cp.setBindGroup(0, device.createBindGroup({ layout: p.getBindGroupLayout(0), entries })); cp.dispatchWorkgroups(groups[0], groups[1] || 1); cp.end();
  }
  /** @param {Float32Array} input @param {() => Promise<void> | void} [tick] */
  async function run(input, tick) {
    const live = /** @type {Map<string, GPUBuffer>} */ (new Map()), first = take(input.byteLength);
    device.queue.writeBuffer(first, 0, input); live.set(g.input, first);
    let enc = device.createCommandEncoder(), spent = /** @type {GPUBuffer[]} */ ([]), work = 0;
    try {
    for (let k = 0; k < nodes.length; k++) {
      const n = nodes[k], [C, H, W] = n.shape, out = take(count(n.shape) * 4), xb = /** @type {GPUBuffer} */ (live.get(n.inputs[0])), xs = /** @type {number[]} */ (g.shapes.get(n.inputs[0])), px = Math.ceil((H * W) / 64), lh = [n.lo, n.hi];
      const base = [C, H, W, xs[0], xs[1], xs[2]];
      if (n.op === 'conv') {
        const wt = weights.get(n), q = [n.I, n.kh, n.kw, n.sh, n.sw, n.dh, n.dw, n.pt, n.pl, C / n.groups, wt.bias, wt.hasB ? 1 : 0];
        pass(enc, wt.four ? (wt.half ? CONV4H : CONV4) : wt.half ? CONV1H : CONV1, [...base, ...q], lh, xb, out, wt.buf, [px, wt.four ? C / 4 : C], spent);
        work += C * H * W * n.I * n.kh * n.kw;
      } else if (n.op === 'maxpool' || n.op === 'avgpool') pass(enc, POOL, [...base, 0, n.kh, n.kw, n.sh, n.sw, 0, 0, n.pt, n.pl, 0, 0, n.op === 'maxpool' ? 0 : 1], lh, xb, out, null, [px, C], spent);
      else if (n.op === 'resize') pass(enc, RESIZE, [...base, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, n.nearest ? 1 : 0], [n.lo, n.hi, n.mode === 'align' ? 1 : n.mode === 'asym' ? 2 : 0], xb, out, null, [px, C], spent);
      else if (n.op === 'deconv') { const wt = weights.get(n); pass(enc, DECONV, [...base, n.I, n.kh, n.kw, n.sh, n.sw, 0, 0, 0, 0, 0, wt.bias, wt.hasB ? 1 : 0], lh, xb, out, wt.buf, [px, C], spent); work += C * H * W * n.I * n.kh * n.kw; }
      else if (n.op === 'psoftmax' || n.op === 'psum') {
        const sum = n.op === 'psum';
        pass(enc, PATCH, [...base, 0, n.bh, n.bw, 0, 0, 0, 0, 0, 0, 0, 0, sum ? 1 : 0], lh, xb, out, null, sum ? [Math.ceil(count(n.shape) / 64), 1] : [Math.ceil((xs[1] * xs[2]) / 64), xs[0]], spent);
        work += count(xs) * 4;
      }
      else {
        // element-wise: a copy (concat, slice), or a sum with a second tensor
        const bs = n.inputs[1] ? /** @type {number[]} */ (g.shapes.get(n.inputs[1])) : [1, 1, 1], bc = n.bc === 'chan' ? 1 : n.bc === 'tile' ? 2 : 0;
        const elem = (/** @type {GPUBuffer} */ src, /** @type {number} */ n0, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ kind, /** @type {GPUBuffer | null} */ wb) =>
          pass(enc, ELEM, [0, H, W, 0, 0, 0, 0, bs[1], bs[2], 0, 0, 0, 0, 0, 0, 0, from, kind, n0, to], [lh[0], lh[1], bc], src, out, wb, [Math.min(65535, Math.ceil(n0 / 64)), Math.ceil(n0 / 4194240)], spent);
        if (n.op === 'concat') { let at = 0; for (const i of n.inputs) { const s = count(/** @type {number[]} */ (g.shapes.get(i))); elem(/** @type {GPUBuffer} */ (live.get(i)), s, 0, at, 0, null); at += s; } }
        else if (n.op === 'slice') elem(xb, C * H * W, n.c0 * xs[1] * xs[2], 0, 0, null);
        else elem(xb, C * H * W, 0, 0, { add0: 0, add: 1, sub: 2, mul: 3, sigmoid: 4 }[/** @type {'add'} */ (n.op)], n.inputs[1] ? /** @type {GPUBuffer} */ (live.get(n.inputs[1])) : null);
        work += C * H * W;
      }
      live.set(n.output, out);
      for (const i of new Set(n.inputs)) if ((last.get(i) ?? -1) <= k) { const b = live.get(i); live.delete(i); if (b) give(b); }
      if (work > 1.5e9 || k === nodes.length - 1) {   // a slice of about a second and a half of a phone's GPU at most
        device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); for (const b of spent) b.destroy();
        enc = device.createCommandEncoder(); spent = []; work = 0;
        if (tick) await tick();
      }
    }
    } catch (e) { for (const b of live.values()) give(b); for (const b of spent) b.destroy(); throw e; }   // (cancelled: every buffer back to the pool)
    const res = /** @type {GPUBuffer} */ (live.get(g.output)), n = count(/** @type {number[]} */ (g.shapes.get(g.output))), read = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e2 = device.createCommandEncoder(); e2.copyBufferToBuffer(res, 0, read, 0, n * 4); device.queue.submit([e2.finish()]);
    await read.mapAsync(GPUMapMode.READ); const out = new Float32Array(read.getMappedRange().slice(0)); read.unmap(); read.destroy(); give(res);
    return out;
  }
  const dispose = () => { for (const l of free.values()) for (const b of l) b.destroy(); free.clear(); for (const w of weights.values()) w.buf.destroy(); dummy.destroy(); };
  return { run, dispose };
}
