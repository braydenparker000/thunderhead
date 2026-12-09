// @ts-check
// Exact D4 symmetry test-time augmentation (2x / 4x) for X-Trans Starfish.
// For Starfish v0.2.0's 6x6 CFA (and any window dimensions vw, vh divisible by 6),
// (x, y) -> (vw - 2 - x, y) [flipH], (x, vh - 2 - y) [flipV], and (vw - 2 - x, vh - 2 - y) [rot180]
// are exact self-inverse involutions that preserve the X-Trans CFA phase at every pixel.
// Measured +0.67 dB (2x) and +1.19 dB (4x) clean, +0.56 / +0.97 dB ISO 3200.
// Scratch buffers (~18 MB f16) are allocated lazily ONLY when tta > 1 (0 bytes when off).
//
// Content-adaptive (the Ultra export, 2026-12-02; docs/design/EDITOR-ARCHITECTURE.md §9.2): `views` gives the four
// views a window at a time so the caller may stop after two. The second view's accumulation also measures how far it
// disagrees with the first, pixel by pixel: d = max over colours |v1 - v0| / (FLOOR + max(v0)), counted in a histogram of
// eight bins at log2 steps from 2^-9 (`agreement`). Where the two orientations of the network agree the other two add
// little (the views differ only where the network is unsure: fine repeating detail, aliasing, edges at the pattern's
// scale, noise it reads as texture); where more than SPLIT (2 %) of a window's pixels differ by more than LOOSE, all four are
// run. Views are summed at weight 1 and the finish divides by how many ran.
//
// Not used by the exports since 2026-12-03 (graph/nodes/scene.js and full.js ask `all`): each block (each export piece)
// chose for itself, so a block of two views met a block of four along a straight line, the pixels on one side not the
// picture the other side's way gives (an export seam). `views` and `runExport`'s adaptive way are kept for diagnostics.

/** @param {GPUDevice} device @param {import('./neural.js').Graph} g */
/** Below this the relative step is read against FLOOR (the network's units: 1 is the white point). */
const FLOOR = '0.02';
/** A pixel the two views disagree on: a relative difference of at least 2^(LOOSE_BIN − 9) (the histogram's bin). */
export const LOOSE_BIN = 3;   // 2^-6 = 1.6 %: well past the f16 output's rounding, below what reads as a different texture
/** The share of a window's pixels past LOOSE that asks for all four views. */
export const SPLIT = 0.02;   // measured on the X-E5 sample at ISO 250: two 978-pixel windows of detail, 3.4 % and 4.9 % past LOOSE (both four views)

export async function compileTta(device, g) {
  const f16 = g.kind === 'f16', hdr = f16 ? 'enable f16;\nalias T = f16;\n' : 'alias T = f32;\n';
  const W = g.win, P = W * W;
  const code = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, fx: u32, fy: u32, weight: f32, clear: u32, tr: u32, p1: u32 }
const WIN: u32 = ${W}u; const PLANE: u32 = ${P}u;
@group(0) @binding(0) var<uniform> cfg: Cfg;
@group(0) @binding(1) var<storage, read> srcA: array<T>;
@group(0) @binding(2) var<storage, read> srcB: array<T>;
@group(0) @binding(3) var<storage, read_write> dstA: array<T>;
@group(0) @binding(4) var<storage, read_write> dstB: array<T>;
fn mapCoord(v: i32, lim: u32, flip: u32) -> u32 {
  if (flip == 0u) { return u32(v); }
  var s = i32(lim) - 2 - v;
  if (s < 0) { s += 6; }
  return u32(s);
}
@compute @workgroup_size(8, 8, 1)
fn flipIn(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= cfg.vw || id.y >= cfg.vh) { return; }
  let ax = mapCoord(i32(id.x), cfg.vw, cfg.fx);
  let ay = mapCoord(i32(id.y), cfg.vh, cfg.fy);
  var sx = ax; var sy = ay;
  if (cfg.tr != 0u) {
    var tx = i32(ay) + 3;
    if (tx >= i32(cfg.vw)) { tx -= 6; }
    sx = u32(tx); sy = ax;
  }
  let dst = id.y * WIN + id.x; let src = sy * WIN + sx;
  dstA[dst] = srcA[src]; dstB[dst] = srcB[src];
}
@compute @workgroup_size(8, 8, 1)
fn flip1(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= cfg.vw || id.y >= cfg.vh) { return; }
  let ax = mapCoord(i32(id.x), cfg.vw, cfg.fx);
  let ay = mapCoord(i32(id.y), cfg.vh, cfg.fy);
  var sx = ax; var sy = ay;
  if (cfg.tr != 0u) {
    var tx = i32(ay) + 3;
    if (tx >= i32(cfg.vw)) { tx -= 6; }
    sx = u32(tx); sy = ax;
  }
  dstA[id.y * WIN + id.x] = srcA[sy * WIN + sx];
}`;

  const accCode = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, fx: u32, fy: u32, weight: f32, clear: u32, tr: u32, p1: u32 }
const WIN: u32 = ${W}u; const PLANE: u32 = ${P}u;
@group(0) @binding(0) var<uniform> cfg: Cfg;
@group(0) @binding(1) var<storage, read> netOut: array<T>;
@group(0) @binding(2) var<storage, read_write> acc: array<f32>;
@group(0) @binding(3) var<storage, read_write> stats: array<atomic<u32>>;
fn mapCoord(v: i32, lim: u32, flip: u32) -> u32 {
  if (flip == 0u) { return u32(v); }
  var s = i32(lim) - 2 - v;
  if (s < 0) { s += 6; }
  return u32(s);
}
@compute @workgroup_size(8, 8, 1)
fn accum(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= cfg.vw || id.y >= cfg.vh) { return; }
  var ax = i32(id.x); var ay = i32(id.y);
  if (cfg.tr != 0u) {
    ax = i32(id.y);
    ay = i32(id.x) - 3;
    if (ay < 0) { ay += 6; }
  }
  let sx = mapCoord(ax, cfg.vw, cfg.fx);
  let sy = mapCoord(ay, cfg.vh, cfg.fy);
  let dst = id.y * WIN + id.x; let src = sy * WIN + sx;
  var d = 0.0; var top = 0.0;
  for (var c = 0u; c < 3u; c++) {
    let v = f32(netOut[c * PLANE + src]) * cfg.weight;
    let was = acc[c * PLANE + dst];
    d = max(d, abs(v - was)); top = max(top, was);
    acc[c * PLANE + dst] = select(was + v, v, cfg.clear != 0u);
  }
  if (cfg.p1 != 0u) {   // the second view against the first: how far, in eight bins from 2^-9 up by doubling
    let r = d / (${FLOOR} + max(top, 0.0));
    let bin = u32(clamp(floor(log2(max(r, 1e-9)) + 9.0), 0.0, 7.0));
    if (r >= 0.001953125) { atomicAdd(&stats[bin], 1u); }
  }
}`;

  const finCode = /* wgsl */ `${hdr}
struct Cfg { vw: u32, vh: u32, fx: u32, fy: u32, weight: f32, clear: u32, tr: u32, p1: u32 }
const WIN: u32 = ${W}u; const PLANE: u32 = ${P}u;
@group(0) @binding(0) var<uniform> cfg: Cfg;
@group(0) @binding(1) var<storage, read> acc: array<f32>;
@group(0) @binding(2) var<storage, read_write> netOut: array<T>;
@compute @workgroup_size(8, 8, 1)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= cfg.vw || id.y >= cfg.vh) { return; }
  let p = id.y * WIN + id.x;
  for (var c = 0u; c < 3u; c++) { netOut[c * PLANE + p] = T(acc[c * PLANE + p] * cfg.weight); }
}`;

  const mk = (/** @type {string} */ src, /** @type {string} */ ep) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: src }), entryPoint: ep } });
  const [flipIn, flip1, accum, finish] = await Promise.all([mk(code, 'flipIn'), mk(code, 'flip1'), mk(accCode, 'accum'), mk(finCode, 'finish')]);
  return { flipIn, flip1, accum, finish };
}

/** Lazily-backed TTA pass wrapper around any inner network pass list.
 * @param {GPUDevice} device @param {import('./neural.js').Graph} g
 * @param {Awaited<ReturnType<typeof compileTta>>} pipes @param {GPUBuffer[]} bufs */
export function ttaRunner(device, g, pipes, bufs) {
  const wide = g.kind === 'f16' ? 2 : 4, planeBytes = g.win * g.win * wide, hasClip = typeof g.clip === 'number';
  let bakMos = /** @type {GPUBuffer | null} */ (null);
  let bakSig = /** @type {GPUBuffer | null} */ (null);
  let bakClp = /** @type {GPUBuffer | null} */ (null);
  let accBuf = /** @type {GPUBuffer | null} */ (null);
  const stats = device.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const back = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  /** @type {Map<GPUBuffer, { cfgs: GPUBuffer[], bgSave: GPUBindGroup, bgFlip: GPUBindGroup[], bgRest: GPUBindGroup, bgSaveC: GPUBindGroup | null, bgFlipC: GPUBindGroup[], bgRestC: GPUBindGroup | null, bgAcc: GPUBindGroup[], bgFin: GPUBindGroup }>} */
  const slots = new Map();
  const grp = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindGroupEntry[]} */ e) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: e });

  const ensure = (/** @type {GPUBuffer} */ key) => {
    if (!bakMos) {
      bakMos = device.createBuffer({ size: planeBytes, usage: GPUBufferUsage.STORAGE });
      bakSig = device.createBuffer({ size: planeBytes, usage: GPUBufferUsage.STORAGE });
      if (hasClip) bakClp = device.createBuffer({ size: planeBytes, usage: GPUBufferUsage.STORAGE });
      accBuf = device.createBuffer({ size: 3 * g.win * g.win * 4, usage: GPUBufferUsage.STORAGE });
    }
    let s = slots.get(key);
    if (s) return s;
    const cfgs = Array.from({ length: 6 }, () => device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    // cfgs[0]=save/id, cfgs[1..3]=flips, cfgs[4]=restore, cfgs[5]=finish (reuses cfgs[0] for accum 0)
    const bgSave = grp(pipes.flipIn, [{ binding: 0, resource: { buffer: cfgs[0] } }, { binding: 1, resource: { buffer: bufs[g.mosaic] } }, { binding: 2, resource: { buffer: bufs[g.sigma] } }, { binding: 3, resource: { buffer: /** @type {GPUBuffer} */ (bakMos) } }, { binding: 4, resource: { buffer: /** @type {GPUBuffer} */ (bakSig) } }]);
    const bgFlip = [1, 2, 3].map((k) => grp(pipes.flipIn, [{ binding: 0, resource: { buffer: cfgs[k] } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (bakMos) } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (bakSig) } }, { binding: 3, resource: { buffer: bufs[g.mosaic] } }, { binding: 4, resource: { buffer: bufs[g.sigma] } }]));
    const bgRest = grp(pipes.flipIn, [{ binding: 0, resource: { buffer: cfgs[4] } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (bakMos) } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (bakSig) } }, { binding: 3, resource: { buffer: bufs[g.mosaic] } }, { binding: 4, resource: { buffer: bufs[g.sigma] } }]);
    const clpBuf = hasClip ? bufs[/** @type {number} */ (g.clip)] : null;
    const bgSaveC = clpBuf ? grp(pipes.flip1, [{ binding: 0, resource: { buffer: cfgs[0] } }, { binding: 1, resource: { buffer: clpBuf } }, { binding: 3, resource: { buffer: /** @type {GPUBuffer} */ (bakClp) } }]) : null;
    const bgFlipC = clpBuf ? [1, 2, 3].map((k) => grp(pipes.flip1, [{ binding: 0, resource: { buffer: cfgs[k] } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (bakClp) } }, { binding: 3, resource: { buffer: clpBuf } }])) : [];
    const bgRestC = clpBuf ? grp(pipes.flip1, [{ binding: 0, resource: { buffer: cfgs[4] } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (bakClp) } }, { binding: 3, resource: { buffer: clpBuf } }]) : null;
    const bgAcc = [0, 1, 2, 3].map((k) => grp(pipes.accum, [{ binding: 0, resource: { buffer: cfgs[k] } }, { binding: 1, resource: { buffer: bufs[g.output] } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (accBuf) } }, { binding: 3, resource: { buffer: stats } }]));
    const bgFin = grp(pipes.finish, [{ binding: 0, resource: { buffer: cfgs[4] } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (accBuf) } }, { binding: 2, resource: { buffer: bufs[g.output] } }]);
    s = { cfgs, bgSave, bgFlip, bgRest, bgSaveC, bgFlipC, bgRestC, bgAcc, bgFin };
    slots.set(key, s);
    return s;
  };

  // One set of views for every window, square or not: {id, flipH, flipV, rot180} keeps the pattern for any shape, so
  // two pieces side by side in an export are ensembled alike (the 90-degree view [0, 1, 1] fitted square windows only,
  // and the export's pieces at the photo's right and bottom are not square). The shaders still take `tr`.
  const FLIPS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]];
  /** Wraps `netPasses` into per-orientation pass groups (one GPU submit per orientation so Ultra 4x never locks mobile GPUs).
   * @param {GPUBuffer} key @param {number} vw @param {number} vh @param {number} tta
   * @param {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} netPasses */
  const write = (/** @type {GPUBuffer} */ b, /** @type {number} */ vw, /** @type {number} */ vh, /** @type {number} */ fx, /** @type {number} */ fy, /** @type {number} */ tr, /** @type {number} */ clear, w = 1, measure = 0) => {
    const ab = new ArrayBuffer(32), u = new Uint32Array(ab), f = new Float32Array(ab);
    u[0] = vw; u[1] = vh; u[2] = fx; u[3] = fy; f[4] = w; u[5] = clear; u[6] = tr; u[7] = measure;
    device.queue.writeBuffer(b, 0, ab);
  };
  const wrapGroups = (key, vw, vh, tta, netPasses) => {
    const n = tta >= 4 ? 4 : 2, s = ensure(key), gx = Math.ceil(vw / 8), gy = Math.ceil(vh / 8);
    const modes = FLIPS;
    write(s.cfgs[0], vw, vh, 0, 0, 0, 1);
    for (let k = 1; k < n; k++) write(s.cfgs[k], vw, vh, modes[k][0], modes[k][1], modes[k][2], 0);
    write(s.cfgs[4], vw, vh, 0, 0, 0, 0, 1 / n);
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][][]} */
    const groups = [];
    for (let k = 0; k < n; k++) {
      /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} */
      const gList = [];
      if (k === 0) { gList.push([pipes.flipIn, s.bgSave, gx, gy, 1, false, 0]); if (s.bgSaveC) gList.push([pipes.flip1, s.bgSaveC, gx, gy, 1, false, 0]); }
      else { gList.push([pipes.flipIn, s.bgFlip[k - 1], gx, gy, 1, false, 0]); if (s.bgFlipC[k - 1]) gList.push([pipes.flip1, s.bgFlipC[k - 1], gx, gy, 1, false, 0]); }
      gList.push(...netPasses, [pipes.accum, s.bgAcc[k], gx, gy, 1, false, 13]);
      if (k === n - 1) { gList.push([pipes.flipIn, s.bgRest, gx, gy, 1, false, 13]); if (s.bgRestC) gList.push([pipes.flip1, s.bgRestC, gx, gy, 1, false, 13]); gList.push([pipes.finish, s.bgFin, gx, gy, 1, false, 13]); }
      groups.push(gList);
    }
    return groups;
  };
  /** Wraps `netPasses` with 2x or 4x D4 symmetry TTA as one flat list.
   * @param {GPUBuffer} key @param {number} vw @param {number} vh @param {number} tta
   * @param {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} netPasses */
  const wrap = (key, vw, vh, tta, netPasses) => wrapGroups(key, vw, vh, tta, netPasses).flat();
  /** The four views of a window one group each, and the end (back to the first view's input, the sum divided), for a
   * caller that may stop after two (content-adaptive): `agreement()` after the second view's group has run reads the
   * histogram, `settle(n)` says how many views ran before `end` is submitted.
   * @param {GPUBuffer} key @param {number} vw @param {number} vh
   * @param {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} netPasses */
  const views = (key, vw, vh, netPasses) => {
    const s = ensure(key), gx = Math.ceil(vw / 8), gy = Math.ceil(vh / 8);
    write(s.cfgs[0], vw, vh, 0, 0, 0, 1);
    for (let k = 1; k < 4; k++) write(s.cfgs[k], vw, vh, FLIPS[k][0], FLIPS[k][1], FLIPS[k][2], 0, 1, k === 1 ? 1 : 0);
    device.queue.writeBuffer(stats, 0, new Uint32Array(8));
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][][]} */
    const list = [0, 1, 2, 3].map((k) => {
      /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} */
      const pre = [[pipes.flipIn, k === 0 ? s.bgSave : s.bgFlip[k - 1], gx, gy, 1, false, 0]];
      const cbg = k === 0 ? s.bgSaveC : s.bgFlipC[k - 1];
      if (cbg) pre.push([pipes.flip1, cbg, gx, gy, 1, false, 0]);
      return [...pre, ...netPasses, [pipes.accum, s.bgAcc[k], gx, gy, 1, false, 13]];
    });
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} */
    const end = [[pipes.flipIn, s.bgRest, gx, gy, 1, false, 13], ...(s.bgRestC ? [/** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?]} */ ([pipes.flip1, s.bgRestC, gx, gy, 1, false, 13])] : []), [pipes.finish, s.bgFin, gx, gy, 1, false, 13]];
    return {
      views: list, end,
      /** The share of the window's pixels in each bin (2^(bin−9) and up) and the share past LOOSE. */
      agreement: async () => {
        const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(stats, 0, back, 0, 32); device.queue.submit([enc.finish()]);
        await back.mapAsync(GPUMapMode.READ); const h = Array.from(new Uint32Array(back.getMappedRange().slice(0))); back.unmap();
        const px = vw * vh, bins = h.map((c) => c / px);
        return { bins, loose: bins.slice(LOOSE_BIN).reduce((a, b) => a + b, 0) };
      },
      settle: (/** @type {number} */ n) => write(s.cfgs[4], vw, vh, 0, 0, 0, 0, 1 / n),
    };
  };
  return {
    wrap,
    wrapGroups,
    views,
    destroy: () => {
      stats.destroy(); back.destroy();
      bakMos?.destroy(); bakSig?.destroy(); bakClp?.destroy(); accBuf?.destroy();
      for (const s of slots.values()) for (const b of s.cfgs) b.destroy();
      slots.clear();
    },
  };
}
