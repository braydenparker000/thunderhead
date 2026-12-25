// @ts-check
// Project Apex V4 integration bridge for neural.js:
//   - Auto-detects `nets/apex-v4/pure_<kind>/manifest.json` (+ optional `xd_delta_int8` perceptual delta)
//   - Falls back cleanly to Starfish v0.2.0 (`null`) when V4 weights are not deployed yet
//   - Supplies V4 `cut`/`place` shaders (writing smoothstep(0.95, 0.99, raw) clip_flag and scaling the
//     high-SNR sensel anchor by `1 - xd`) and 96x96 grey-slope PROOF verification (<= 0.02).
import { isApexV4Manifest, isDeltaManifest } from './net-delta.js';
import { CFA_V4, createApexV4Runner } from './net-wino-v4.js';
import { SPOTS, SPOT_ROWS, mendWGSL } from './mend.js';
import { mosaicCode, mosaicKind } from './demosaic.js';

const V4_DIR = new URL('./nets/apex-v4/', import.meta.url);
const CLIP = 0.97;
export const V4_WIN = 1056;
// CORE = WIN - 2*HALO - 6 = 960 === STARFISH_CORE: 1 window per 960x960 block instead of 2x2 overlapping windows (4x faster).
export const V4_HALO = 45;

const half = (/** @type {number} */ v) => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? 0 : e >= 31 ? 31744 : (e << 10) | m; };
const unhalf = (/** @type {number} */ h) => { const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15); return h & 32768 ? -v : v; };

/** Flip to true when Anvil (Apex V4) weights are committed under `nets/apex-v4/pure_<kind>/`. */
export const APEX_V4_DEPLOYED = true;

/** Storm/cloud display name for a V4 manifest: 'Anvil Pro' (>=4M params / >=64 head hidden) or 'Anvil' (Fast).
 * @param {{ model_name?: string, total_params?: number, tensors?: { name: string, shape: number[] }[] } | null} [m] */
export function v4ModelName(m) {
  if (typeof m?.model_name === 'string' && m.model_name.trim()) return m.model_name.trim();
  const head = m?.tensors?.find((t) => t.name === 'head.w0');
  if ((m?.total_params || 0) >= 4_000_000 || (head && head.shape[1] >= 64)) return 'Anvil Pro';
  return 'Anvil';
}

/** Fetches Anvil (Apex V4) manifest + weights (+ optional int8 XD delta). Returns null when not deployed yet.
 * @param {'f16' | 'f32'} kind @param {URL} [baseDir] */
export async function fetchApexV4(kind, baseDir = V4_DIR) {
  if (!APEX_V4_DEPLOYED && baseDir === V4_DIR) return null;
  try {
    const pureBase = new URL(`pure_${kind}/`, baseDir);
    const mr = await fetch(new URL('manifest.json', pureBase));
    if (!mr.ok) return null;
    const manifest = await mr.json();
    if (!isApexV4Manifest(manifest)) return null;
    const wr = await fetch(new URL('weights.bin', pureBase));
    if (!wr.ok) return null;
    const weightsBin = await wr.arrayBuffer();
    let deltaManifest = null, deltaBin = null;
    try {
      const dBase = new URL('xd_delta_int8/', baseDir);
      const dmr = await fetch(new URL('xd_delta_manifest.json', dBase));
      if (dmr.ok) {
        const dm = await dmr.json();
        if (isDeltaManifest(dm)) {
          const dbr = await fetch(new URL('xd_delta_int8.bin', dBase));
          if (dbr.ok) { deltaManifest = dm; deltaBin = await dbr.arrayBuffer(); }
        }
      }
    } catch { /* pure-only bundle is valid */ }
    return { manifest, weightsBin, deltaManifest, deltaBin };
  } catch { return null; }
}

let probedV4Name = /** @type {Promise<string | null> | null} */ (null);
/** Lightweight memoized probe returning the deployed V4 display name ('Anvil' or 'Anvil Pro'), or null when absent. */
export function probeApexV4Name(baseDir = V4_DIR) {
  if (!APEX_V4_DEPLOYED && baseDir === V4_DIR) return Promise.resolve(null);
  if (baseDir === V4_DIR && probedV4Name) return probedV4Name;
  const p = (async () => {
    for (const kind of ['f16', 'f32']) {
      try {
        const r = await fetch(new URL(`pure_${kind}/manifest.json`, baseDir));
        if (r.ok) { const m = await r.json(); if (isApexV4Manifest(m)) return v4ModelName(m); }
      } catch { /* try next */ }
    }
    return null;
  })();
  if (baseDir === V4_DIR) probedV4Name = p;
  return p;
}
/** Lightweight memoized probe telling whether Anvil (Apex V4) weights are deployed (safe for cold OPFS block loads). */
export const hasApexV4 = (baseDir = V4_DIR) => probeApexV4Name(baseDir).then(Boolean);

/** V4 `cut` (writes mos, sig, and smoothstep(0.95, 0.99, raw) clip_flag) and `place` (scales Wiener sensel anchor by `1 - d.gain.w`, where `d.gain.w` is XD in [0, 1]).
 * @param {'f16' | 'f32'} kind @param {number} win @param {boolean} [anchored] whether a site far above its noise is held to its measurement (Anvil's are) */
export const v4Ours = (kind, win = V4_WIN, anchored = true) => /* wgsl */ `
${kind === 'f16' ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
const WIN = ${win}u;
struct D { at: vec4i, core: vec4i, rect: vec4i, phase: vec2i, black: f32, scale: f32,
           gain: vec4f, na: vec4f, nb: vec4f, n: vec4u, sp: array<vec4f, ${SPOTS * SPOT_ROWS}>, cen: vec4f, ca: array<vec4f, 16> };
@group(0) @binding(0) var mosaic: texture_2d<u32>;
@group(0) @binding(1) var<uniform> d: D;
@group(0) @binding(2) var<storage, read_write> mos: array<T>;
@group(0) @binding(3) var<storage, read_write> sig: array<T>;
@group(0) @binding(4) var<storage, read> made: array<T>;
@group(0) @binding(5) var<storage, read_write> rgb: array<u32>;
@group(0) @binding(6) var<storage, read_write> clp: array<T>;
fn fold1(q: i32, n: i32, r: i32) -> i32 {
  if (q < 0) { return (r + 1) % 6 - 1 - q; }
  if (q >= n) { return 2 * n - 1 - ((2 * n - 1 - r) % 6 + 6) % 6 - q; }
  return q;
}
fn fold(q: vec2i) -> vec2i {
  let n = vec2i(textureDimensions(mosaic));
  let r = ((2 - 2 * d.phase) % 6 + 6) % 6;
  let f = vec2i(fold1(q.x, n.x, r.x), fold1(q.y, n.y, r.y));
  if (all(f >= vec2i(0)) && all(f < n)) { return f; }
  return q + 6 * ((max(-q, vec2i(0)) + 5) / 6) - 6 * ((max(q - n + 1, vec2i(0)) + 5) / 6);
}
fn own(q: vec2i) -> f32 { return (f32(textureLoad(mosaic, fold(q), 0).r) - d.black) * d.scale; }
fn colour(q: vec2i) -> u32 {
  let s = q + d.phase + 6000; let b = s / 3; let m = s - b * 3;
  if (((m.x + m.y) & 1) == 0) { return 1u; }
  return select(0u, 2u, (((b.x + b.y) & 1) == 1) != (m.y == 1));
}
${mendWGSL('d.sp', 'd.n.x')}
fn raw(q: vec2i) -> f32 {
  var v = own(q); if (near == 0u) { return v; }
  let c = colour(q); let s = vec2f(q) + 0.5;
  for (var i = 0u; i < d.n.x; i++) { if ((near & (1u << i)) == 0u) { continue; } let k = spot(i, s, c); if (k.x > 0.0) { v = mix(v, own(q + vec2i(d.sp[i * ${SPOT_ROWS}u + 1u].xy)) * k.y, k.x); } }
  return v;
}
@compute @workgroup_size(8, 8)
fn cut(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.at.z || i32(id.y) >= d.at.w) { return; }
  let q = d.at.xy + vec2i(id.xy);
  nearby(vec2f(q) + 0.5, 0.0);
  let vr = raw(q); let v = min(vr, 1.0); let vp = max(v, 0.0); let c = colour(q); let g = d.gain[c]; let p = id.y * WIN + id.x;
  let t = clamp((vr - 0.95) / 0.04, 0.0, 1.0);
  mos[p] = T(v * g);
  sig[p] = T(sqrt(max(d.na[c] * vp + d.nb[c], 0.0)) * g);
  clp[p] = T(t * t * (3.0 - 2.0 * t));
}
@compute @workgroup_size(8, 8)
fn place(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.core.z || i32(id.y) >= d.core.w) { return; }
  let q = d.core.xy + vec2i(id.xy); let w = vec2u(q - d.at.xy); let p = w.y * WIN + w.x; let plane = WIN * WIN;
  var c3 = vec3f(f32(made[p]), f32(made[plane + p]), f32(made[2u * plane + p]));
  let c = colour(q); let m = f32(mos[p]); let s = f32(sig[p]); let unclipped = m < ${CLIP} * d.gain[c];
  let anchorScale = ${anchored ? 'clamp(1.0 - d.gain.w, 0.0, 1.0)' : '0.0'};
  if (anchorScale > 0.0 && unclipped && m > 0.0) {
    let snr = m / max(s, 1e-6);
    let gate = smoothstep(25.0, 60.0, snr) * anchorScale;
    let diff = m - c3[c];
    c3[c] += gate * sign(diff) * max(abs(diff) - 1.5 * s, 0.0);
  }
  // The grain the network took from this site, in its noise's own spread (−3..3), kept in the pixel's spare byte
  // (1..255, 128 none; 0 is a pixel no network made): the Noise control puts a share of it back later, as brightness
  // only (graph/nodes/detail.js GRAIN), so moving Noise never runs the network again (Process 5, 2026-12-11).
  var zq = 128u;
  if (unclipped) { zq = u32(clamp((m - c3[c]) / max(s, 1e-6), -3.0, 3.0) * 42.0 + 128.5); }
  if (d.na.w > 0.0 && unclipped) {
    let z = clamp((m - c3[c]) / max(s, 1e-6), -3.0, 3.0);
    let lum = max(dot(c3, vec3f(0.25, 0.5, 0.25)), 1e-6); let sl = sqrt(max(d.na.y * lum / d.gain.y + d.nb.y, 0.0)) * d.gain.y;
    let snr = lum / max(sl, 1e-9);
    c3 *= max(1.0 + d.na.w * snr * snr / (snr * snr + d.nb.w * d.nb.w) * z * sl / lum, 0.0);
  }
  c3 = c3 / d.gain.xyz;
  nearby(vec2f(q) + 0.5, 1.5);
  var rawClip = 0u;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let s2 = q + vec2i(i, j); if (raw(s2) >= ${CLIP}) { rawClip |= 1u << colour(s2); } } }
  // Preserve Apex V4 neural highlight synthesis for any channel cleanly reconstructed below u16 saturation; only keep the
  // clip flag on channels that still exceed 1.0 so wgsl.js rebuild() can extend >1.0 headroom without overwriting V4.
  let sat = select(0u, 1u, c3.x >= 0.999) | select(0u, 2u, c3.y >= 0.999) | select(0u, 4u, c3.z >= 0.999);
  let clip = rawClip & sat;
  let u = vec3u(clamp(c3, vec3f(0.0), vec3f(1.0)) * 65535.0 + 0.5);
  let r = q - d.rect.xy; let n = u32(r.y * d.rect.z + r.x) * 2u;
  rgb[n] = u.x | (u.y << 16u); rgb[n + 1u] = u.z | (clip << 16u) | (zq << 24u);
}`;

/** What a network's runner is to this app: Anvil's (net-wino-v4.js) or Supercell's (net-super.js).
 * @typedef {{ win: number, f16: boolean, setXd: (xd: number) => void, destroy: () => void,
 *   buildPasses: (io: { mos: GPUBuffer, sig: GPUBuffer, clp: GPUBuffer, out: GPUBuffer, valid: GPUBuffer }, vw: number, vh: number) => { passes: [GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number][], destroy: () => void } }} NetRunner */

/** A proved runner as neural.js runs it: its window's buffers, and the passes that lay the sensor out before it and place its answer after.
 * @param {GPUDevice} device @param {NetRunner} runner @param {{ modelName: string, off: number, hasDelta?: boolean, anchored?: boolean }} o */
export async function dressNet(device, runner, o) {
  const wide = runner.f16 ? 2 : 4, effKind = runner.f16 ? 'f16' : 'f32', f32Plane = V4_WIN * V4_WIN * 4;
  const g = { kind: /** @type {'f16' | 'f32'} */ (effKind), win: V4_WIN, halo: V4_HALO, cfa: CFA_V4,
    sizes: [V4_WIN * V4_WIN * wide, V4_WIN * V4_WIN * wide, 3 * V4_WIN * V4_WIN * wide, 3 * f32Plane, 4 * f32Plane, V4_WIN * V4_WIN * wide],
    files: [null, null, null, null, null, null], mosaic: 0, sigma: 1, output: 2, clip: 5, ops: [], weights: new Map() };
  const code = v4Ours(effKind, V4_WIN, o.anchored ?? true), mod = device.createShaderModule({ code });
  const pipe = (/** @type {GPUShaderModule} */ m, /** @type {string} */ ep) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: m, entryPoint: ep } });
  const [cut, place] = await Promise.all([pipe(mod, 'cut'), pipe(mod, 'place')]);
  const ourKinds = /** @type {Map<string, Promise<GPUComputePipeline[]>>} */ (new Map());
  const oursFor = (/** @type {import('./demosaic.js').Mosaic} */ m) => {
    const k = mosaicKind(m); let q = ourKinds.get(k);
    if (!q) { const mm = device.createShaderModule({ code: mosaicCode(code, 'mosaic', m) }); q = Promise.all([pipe(mm, 'cut'), pipe(mm, 'place')]); q.catch(() => ourKinds.delete(k)); ourKinds.set(k, q); }
    return q;
  };
  return { g, runner, cut, place, oursFor, off: o.off, hasDelta: !!o.hasDelta, modelName: o.modelName, isSuper: false };
}

/** Runs Thunderhead's 96x96 grey-slope PROOF against a compiled Apex V4 runner.
 * @param {GPUDevice} device @param {NetRunner} runner @param {number} [halo] @param {number} [limit] */
export async function proofApexV4(device, runner, halo = 12, limit = 0.02) {
  const N = 96, WIN = runner.win, wide = runner.f16 ? 2 : 4, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const slope = (/** @type {number} */ x, /** @type {number} */ y) => 0.15 + 0.5 * (x / N) + 0.2 * (y / N);
  const mos = device.createBuffer({ size: WIN * WIN * wide, usage: S }), sig = device.createBuffer({ size: WIN * WIN * wide, usage: S });
  const clp = device.createBuffer({ size: WIN * WIN * wide, usage: S }), out = device.createBuffer({ size: 3 * WIN * WIN * wide, usage: S });
  const valid = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const back = device.createBuffer({ size: 3 * N * wide, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const built = runner.buildPasses({ mos, sig, clp, out, valid }, N, N);
  try {
    const row = (/** @type {(x: number, y: number) => number} */ of, /** @type {number} */ y) => (wide === 2 ? Uint16Array.from({ length: N }, (_, x) => half(of(x, y))) : Float32Array.from({ length: N }, (_, x) => of(x, y)));
    for (let y = 0; y < N; y++) {
      device.queue.writeBuffer(mos, y * WIN * wide, row(slope, y));
      device.queue.writeBuffer(sig, y * WIN * wide, row(() => 0.002, y));
      device.queue.writeBuffer(clp, y * WIN * wide, row(() => 0, y));
    }
    device.queue.writeBuffer(valid, 0, new Uint32Array([N, N, 0, 0]));
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    for (const [p, b, x, y, z] of built.passes) { pass.setPipeline(p); pass.setBindGroup(0, b); pass.dispatchWorkgroups(x, y, z); }
    pass.end();
    const Y = N / 2;
    for (let c = 0; c < 3; c++) enc.copyBufferToBuffer(out, (c * WIN * WIN + Y * WIN) * wide, back, c * N * wide, N * wide);
    device.queue.submit([enc.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const got = wide === 2 ? Array.from(new Uint16Array(back.getMappedRange()), unhalf) : Array.from(new Float32Array(back.getMappedRange()));
    let off = 0;
    for (let c = 0; c < 3; c++) for (let x = halo; x < N - halo; x++) off = Math.max(off, Math.abs(got[c * N + x] - slope(x, Y)));
    if (!(off <= limit)) throw new Error(`apex-v4 proof failed (off by ${off})`);
    return off;
  } finally { built.destroy(); mos.destroy(); sig.destroy(); clp.destroy(); out.destroy(); valid.destroy(); back.destroy(); }
}

let lastFailure = /** @type {unknown} */ (null);
/** Why Anvil last failed to compile or prove on a device (null: it has not failed). neural.js says it in the phone's reports. */
export const v4Failure = () => lastFailure;

/** Compiles Apex V4 if deployed under `nets/apex-v4/pure_<kind>/`, returning a neural.js-compatible state or null.
 * A shader that does not compile is caught here (the pipeline made from it rejects), so the caller can fall back; the
 * reason is kept (`v4Failure`).
 * @param {GPUDevice} device @param {'f16' | 'f32'} kind */
export async function tryCompileApexV4(device, kind) {
  const fetched = await fetchApexV4(kind);
  if (!fetched) {
    if (APEX_V4_DEPLOYED) lastFailure = new Error('the Anvil weights did not load');
    return null;
  }
  let runner = /** @type {Awaited<ReturnType<typeof createApexV4Runner>> | null} */ (null);
  try {
    runner = await createApexV4Runner(device, fetched.manifest, fetched.weightsBin, {
      deltaManifest: fetched.deltaManifest, deltaBin: fetched.deltaBin, win: V4_WIN, f16: kind === 'f16',
    });
    const off = await proofApexV4(device, runner, 12);
    const state = await dressNet(device, runner, { modelName: v4ModelName(fetched.manifest), off, hasDelta: !!fetched.deltaBin });
    lastFailure = null;
    return state;
  } catch (err) {
    lastFailure = err;
    console.warn('Anvil did not compile or prove on this GPU; falling back to X-Trans V3:', err);
    runner?.destroy();
    return null;
  }
}
