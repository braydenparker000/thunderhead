// @ts-check
// Full resolution from the sensor's own pixels by a network: Starfish v0.2.0 joint demosaic and noise reduction for
// X-Trans (nets/starfish-xtrans/, MIT or Apache 2.0; its README says what it is and where it is from). It stands
// where demosaic.js's `demosaicer` does and gives its result in the same form, so sharpening, the lens pass, the
// frame and an export go on unchanged.
//
// On v0.2.0 (default path), trunk 3x3 layers run via strip-sliced HWC4 Winograd F(2x2, 3x3) + 4-chunk head
// (net-wino.js, ~3.4x faster on SwiftShader and 4.5-6.5x on native f16 mobile GPUs, 0.000 dB loss in f32 / -0.001 dB
// in f16). Lateral CA is removed on the raw mosaic before the network via 5-pass guided ca_fix (net-cafix.js, +4.39 dB
// over plain resampling, 0 bytes extra VRAM). Below-black readings are preserved unclamped (+7.65 dB in lifted high-ISO
// shadows), clean low-ISO sites are anchored to their measured sensel (+0.64 dB clean / +1.09 dB green), and optional
// 2x/4x exact D4 symmetry TTA (net-tta.js) adds up to +1.19 dB on exports.
import { phaseOf, mosaicCode, mosaicEntry, mosaicKind, inBuffer } from './demosaic.js';
import { SPOTS, SPOT_ROWS, mendWGSL } from './mend.js';
import { noiseAt } from './noise.js';
import { choose, chosen, ways } from './net-tune.js';
import { canSlice, paced } from './net-pace.js';
import { FRINGE_FLOATS, packFringe } from './net-fringe.js';
import { buildWeights, compileWino, isV02, winoRunner } from './net-wino.js';
import { caFixRunner, compileCaFix } from './net-cafix.js';
import { compileTta, ttaRunner, SPLIT } from './net-tta.js';
import { APEX_V4_DEPLOYED, probeApexV4Name, tryCompileApexV4, v4Failure } from './net-v4-bridge.js';
import { BUILD } from './build.js';
import { hasV3Unet, tryCompileV3Unet, v3Runner } from './net-wino-v3.js';

export { phaseOf };
const DIR = new URL('./nets/starfish-xtrans/', import.meta.url);
const LAYOUT = '101121212010101121121101010212121101';   // demosaic.js's: the pattern as `colour` reads it
const CLIP = 0.97;   // demosaic.js's: a site this near the sensor's white has clipped

let modelLabel = 'Starfish', compiledLabel = '';
let probedLabel = /** @type {Promise<string> | null} */ (null);
/** Which network last compiled and proved on this phone, kept per release (`BUILD`): what a page knows before it has
 * compiled anything. The manifests only say which network was shipped; a phone whose chip cannot run it (a shader that
 * does not compile there, a proof that fails) runs the next one down, and keys, labels and reports must name that one. */
const RAN = 'th.editor.net.ran';
function remembered() {
  try {
    const r = JSON.parse(globalThis.localStorage?.getItem(RAN) || 'null');
    return r && r.build === BUILD && typeof r.model === 'string' ? r.model : '';
  } catch {
    return '';
  }
}
function remember(/** @type {string} */ model) {
  try {
    globalThis.localStorage?.setItem(RAN, JSON.stringify({ build: BUILD, model }));
  } catch {
    /* a private window: nothing kept */
  }
}
/** The phone test's switch (lab/selftest): `thFlip.net = 'v3'` passes Anvil over and 'starfish' passes V3 over too, so
 * each network is timed and measured on the phone's own chip. Nothing of such a run is remembered or said as a fall-back. */
const forced = () => { const n = /** @type {any} */ (globalThis).thFlip?.net; return n === 'v3' || n === 'starfish' ? n : ''; };
const setModelLabel = (/** @type {string} */ name, compiled = false) => {
  if (compiled && name) {
    if (compiledLabel !== name && !forced()) remember(name);
    compiledLabel = name;
  }
  if (!name || name === modelLabel) return;
  modelLabel = name;
  globalThis.dispatchEvent?.(new CustomEvent('th-model', { detail: { name } }));
};
/** Current display name of the active neural demosaic model ('Anvil', 'Anvil Pro', 'V3', or 'Starfish'). */
export const activeModelName = () => compiledLabel || modelLabel;
/** The network that compiled and proved on this page's device ('' until one has). */
export const compiledModelName = () => compiledLabel;
/** Lightweight memoized probe resolving the neural model this phone runs and firing `th-model` on change: what compiled
 * here, else what compiled on this release before, else what the shipped manifests name. */
export function probeModelName() {
  if (compiledLabel) return Promise.resolve(compiledLabel);
  probedLabel ||= (async () => {
    const v4Name = await probeApexV4Name().catch(() => null);
    const shipped = v4Name || ((await hasV3Unet().catch(() => false)) ? 'V3' : 'Starfish');
    const name = remembered() || shipped;
    if (compiledLabel) return compiledLabel;
    setModelLabel(name);
    return name;
  })();
  return probedLabel.then((n) => compiledLabel || n);
}
let fellWhy = '';
/** The network shipped as the default against the one this phone ran, for the self-test and the reports: `shipped` what
 * the release means every phone to run, `ran` what compiled here ('' so far), `fell` true when they differ, and `why`
 * the reason the shipped one was passed over (its compile or proof error), as far as it is known. */
export async function modelStatus() {
  const v4Name = await probeApexV4Name().catch(() => null);
  const shipped = v4Name || ((await hasV3Unet().catch(() => false)) ? 'V3' : 'Starfish');
  const ran = compiledLabel;
  return { shipped, ran, remembered: remembered(), fell: !!ran && ran !== shipped, why: ran && ran !== shipped ? fellWhy : '' };
}
/** The shipped network did not run here: said once a device in the phone's reports (a fault, th/report/watch.js), never
 * silently (2026-12-10: a shader that did not compile on a Mali left every phone on the older network for a week). */
const fellBack = (/** @type {string} */ to, /** @type {unknown} */ err) => {
  fellWhy = String(/** @type {any} */ (err)?.message || err || 'unknown').split('\n')[0].slice(0, 300);
  globalThis.dispatchEvent?.(new CustomEvent('th-fault', {
    detail: { where: 'node', err: { name: 'NetFallback', message: `network fell back to ${to}: ${fellWhy}` }, more: { step: 'net-fallback' } },
  }));
};

/** @typedef {{ kind: 'f16' | 'f32', win: number, halo: number, headroom?: boolean, cfa: number[], sizes: number[], files: (string | null)[], mosaic: number, sigma: number, output: number, clip?: number,
 *   ops: { code: string, binds: number[], groups: number[] }[], weights: Map<number, ArrayBuffer> }} Graph */
/** @typedef {{ pipes: Awaited<ReturnType<typeof compileWino>>, layers: Awaited<ReturnType<typeof buildWeights>>['layers'], wBuf: GPUBuffer }} WinoState */
/** @typedef {NonNullable<Awaited<ReturnType<typeof tryCompileV3Unet>>>['compiled']} V3State */
/** @typedef {NonNullable<Awaited<ReturnType<typeof tryCompileApexV4>>>} V4State */
/** The network compiled on a device: `exported` its passes as exported, `g.ops` the ones it runs (a phone's chosen ways, `way`), `off` how near its proof came.
 * `caFix` and `ttaPipes` are compiled the first time they are wanted (a lens with a fringe table; an Ultra export), not while Starfish is prepared.
 * @typedef {{ g: Graph, pipes: GPUComputePipeline[], wino: WinoState | null, v3: V3State | null, v4: V4State | null, isV3: boolean, isV4: boolean, modelName: string, caFix: () => Promise<Awaited<ReturnType<typeof compileCaFix>>>, ttaPipes: () => Promise<Awaited<ReturnType<typeof compileTta>>>,
 *   cut: GPUComputePipeline, place: GPUComputePipeline, held: GPUBuffer[], off: number, way: number[], exported: Graph['ops'],
 *   oursFor: (m: import('./demosaic.js').Mosaic) => Promise<GPUComputePipeline[]> }} Net   `oursFor`: cut and place for the graph's mosaic buffer */
/** What net-tune.js measures a network by: the device, the network, its buffers, the passes that make a window (cut, its own, place);
 * `wino`: its own passes are the Winograd path's (net-wino.js: what the editor runs), not `pipes`.
 * @typedef {{ device: GPUDevice, g: Graph, exported: Graph['ops'], pipes: GPUComputePipeline[], bufs: GPUBuffer[], valid: GPUBuffer, unhalf: (h: number) => number, wino: boolean,
 *   lay: (side?: number) => [GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][], at: (...a: any[]) => any }} Parts */
/** @type {WeakMap<GPUDevice, Map<string, Promise<Net>>>} each kind of the network on a device, with and without the phone's kept choice */
const made = new WeakMap();

/** Reads the export: its graph, its passes and its weights. @param {'f16' | 'f32'} kind @returns {Promise<Graph>} */
async function read(kind) {
  const base = new URL(`${kind}/`, DIR), get = async (/** @type {string} */ f) => { const u = new URL(f, base), r = await fetch(u).catch(() => fetch(u)); if (!r.ok) throw new Error(`the network's ${f} did not load`); return r; };
  const g = /** @type {Graph} */ ({ kind, win: 0, halo: 0, cfa: [], sizes: [], files: [], mosaic: 0, sigma: 0, output: 0, ops: [], weights: new Map() }), ops = [];
  for (const line of (await (await get('graph.txt')).text()).split('\n')) {
    const [what, ...v] = line.trim().split(/\s+/);
    if (what === 'storage' && v[0] !== kind) throw new Error('the network is not the kind asked for');
    else if (what === 'window') { if (v[0] !== v[1]) throw new Error('the network\'s window is not square'); g.win = +v[0]; }
    else if (what === 'halo') g.halo = +v[0];
    else if (what === 'cfa') { if (+v[0] !== 6) throw new Error('the network is not for a 6 × 6 pattern'); g.cfa = v.slice(1).map(Number); }
    else if (what === 'buffer') { g.sizes[+v[0]] = +v[1]; g.files[+v[0]] = v[2] || null; }
    else if (what === 'mosaic' || what === 'sigma' || what === 'output') g[what] = +v[0];
    else if (what === 'op') ops.push({ file: v[0], binds: v.slice(1, 6).map(Number), groups: v.slice(6, 9).map(Number) });
  }
  if (!g.win || !g.halo || g.cfa.length !== 36 || !ops.length) throw new Error('the network\'s graph is not whole');
  const [codes] = await Promise.all([Promise.all(ops.map(async (o) => (await get(o.file)).text())),
    ...g.files.map(async (f, id) => { if (f) g.weights.set(id, await (await get(f)).arrayBuffer()); })]);
  g.ops = ops.map((o, k) => ({ code: codes[k], binds: o.binds, groups: o.groups }));
  return g;
}

/** Our two passes, for the graph's window and number type. @param {Graph} g */
const ours = (g) => /* wgsl */ `
${g.kind === 'f16' ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
const WIN = ${g.win}u;
struct D { at: vec4i,      // the window's first sensor pixel (x, y), and how many of its columns and rows are filled
           core: vec4i,    // the part this window gives: its first sensor pixel (x, y) and its size
           rect: vec4i,    // the rectangle being made: x, y, width, height, in sensor pixels
           phase: vec2i,   // added to a sensor position, it lands on the pattern as demosaic.js lays it out
           black: f32, scale: f32,
           gain: vec4f,    // what brings red, green and blue to green's scale (the shot's white balance)
           na: vec4f, nb: vec4f,   // a site's noise: its variance is na × its value + nb, for red, green and blue; na.w and nb.w: the grain put back (place)
           n: vec4u,       // spots to retouch (heal.js): how many
           sp: array<vec4f, ${SPOTS * SPOT_ROWS}>,
           cen: vec4f, ca: array<vec4f, 16> };   // the lens's colour fringing (net-cafix.js)
@group(0) @binding(0) var mosaic: texture_2d<u32>;
@group(0) @binding(1) var<uniform> d: D;
@group(0) @binding(2) var<storage, read_write> mos: array<T>;
@group(0) @binding(3) var<storage, read_write> sig: array<T>;
@group(0) @binding(4) var<storage, read> made: array<T>;   // the network's result: red, green and blue, a window each
@group(0) @binding(5) var<storage, read_write> rgb: array<u32>;   // the result, two a pixel (as demosaic.js writes it)
// Past the sensor's edge, the sensor mirrored: x -> c - x keeps the pattern where c = 2 - 2 * phase (mod 6), so the
// mirror is about the edge pixel itself, or one or two pixels in (the pattern allows no nearer), with no seam beyond.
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
  return q + 6 * ((max(-q, vec2i(0)) + 5) / 6) - 6 * ((max(q - n + 1, vec2i(0)) + 5) / 6);   // (a mosaic smaller than the reach: the edge's 6 repeated)
}
fn own(q: vec2i) -> f32 { return (f32(textureLoad(mosaic, fold(q), 0).r) - d.black) * d.scale; }
fn colour(q: vec2i) -> u32 {   // 0 red, 1 green, 2 blue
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
  // Keep below-black readings unclamped so zero-mean shadow noise does not rectify into a positive magenta bias (+7.65 dB in lifted ISO 6400 shadows).
  let v = min(raw(q), 1.0); let vp = max(v, 0.0); let c = colour(q); let g = d.gain[c]; let p = id.y * WIN + id.x;
  mos[p] = T(v * g);
  sig[p] = T(sqrt(max(d.na[c] * vp + d.nb[c], 0.0)) * g);
}
@compute @workgroup_size(8, 8)
fn place(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.core.z || i32(id.y) >= d.core.w) { return; }
  let q = d.core.xy + vec2i(id.xy); let w = vec2u(q - d.at.xy); let p = w.y * WIN + w.x; let plane = WIN * WIN;
  var c3 = vec3f(f32(made[p]), f32(made[plane + p]), f32(made[2u * plane + p]));
  let c = colour(q); let m = f32(mos[p]); let s = f32(sig[p]); let unclipped = m < ${CLIP} * d.gain[c];
  // WB-invariant Wiener high-SNR sensel anchor: preserves crisp sub-pixel detail across midtones AND bright base-ISO
  // highlights (SNR > 25, dead-zone 1.5*s) while leaking zero single-channel noise into shadows.
  if (unclipped && m > 0.0) {
    let snr = m / max(s, 1e-6);
    let gate = smoothstep(25.0, 60.0, snr);
    let diff = m - c3[c];
    c3[c] += gate * sign(diff) * max(abs(diff) - 1.5 * s, 0.0);
  }
  // Grain: a share of what the network took from this site is put back, as brightness only (reading precomputed mos/sig directly).
  if (d.na.w > 0.0 && unclipped) {
    let z = clamp((m - c3[c]) / max(s, 1e-6), -3.0, 3.0);
    let lum = max(dot(c3, vec3f(0.25, 0.5, 0.25)), 1e-6); let sl = sqrt(max(d.na.y * lum / d.gain.y + d.nb.y, 0.0)) * d.gain.y;   // (green's noise at lum, in the network's units: its gain is 1 / headroom)
    let snr = lum / max(sl, 1e-9);
    c3 *= max(1.0 + d.na.w * snr * snr / (snr * snr + d.nb.w * d.nb.w) * z * sl / lum, 0.0);
  }
  c3 = c3 / d.gain.xyz;
  nearby(vec2f(q) + 0.5, 1.5);
  var clip = 0u;   // which colours clipped at this pixel or beside it (honouring heal spots)
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let s2 = q + vec2i(i, j); if (raw(s2) >= ${CLIP}) { clip |= 1u << colour(s2); } } }
  let u = vec3u(clamp(c3, vec3f(0.0), vec3f(1.0)) * 65535.0 + 0.5);
  let r = q - d.rect.xy; let n = u32(r.y * d.rect.z + r.x) * 2u;
  rgb[n] = u.x | (u.y << 16u); rgb[n + 1u] = u.z | (clip << 16u);
}`;

const half = (/** @type {number} */ v) => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? 0 : e >= 31 ? 31744 : (e << 10) | m; };
const unhalf = (/** @type {number} */ h) => { const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15); return h & 32768 ? -v : v; };
/** The share of the Noise dial's grain (noise-fit.js `dialled` keep) put back at a shot's ISO: all of it to ISO 800, half
 * from ISO 6400 (log-linear between). The grain put back is a share of each site's own residual, about one sensel's noise
 * at full share: at ISO 6400 the dial's start (keep 0.75) left a flat sky with more fine noise than a render with no noise
 * reduction at all (7-pixel high-pass, X-T4 ISO 6400 sky: 3.31 against darktable's 2.90 and the standard path's 0.87;
 * 2026-12-03). Low ISO, where the residual is mostly the scene's own texture, is unchanged. @param {number} iso */
export const grainShare = (iso) => Math.max(0.5, Math.min(1, 1 - Math.log2(Math.max(1, iso || 100) / 800) / 6));
/** How far the network may be from a grey slope it is shown, of the sensor's range. */
export const PROOF = 0.02;

/** Verifies either `pipes` (stock g.ops) or `wino` (Winograd engine) on a 96x96 grey slope.
 * @param {GPUDevice} device @param {Graph} g @param {GPUComputePipeline[] | null} pipes @param {WinoState | null} wino @param {GPUBuffer[]} held */
async function proof(device, g, pipes, wino, held) {
  const N = 96, WIN = g.win, wide = g.kind === 'f16' ? 2 : 4, slope = (/** @type {number} */ x, /** @type {number} */ y) => 0.15 + 0.5 * (x / N) + 0.2 * (y / N);
  const bufs = g.sizes.map((size, id) => held[id] || device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }));
  const valid = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), back = device.createBuffer({ size: 3 * N * wide, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const wr = wino ? winoRunner(device, g, wino, bufs) : null;
  try {
    const row = (/** @type {(x: number, y: number) => number} */ of, /** @type {number} */ y) => (wide === 2 ? Uint16Array.from({ length: N }, (_, x) => half(of(x, y))) : Float32Array.from({ length: N }, (_, x) => of(x, y)));
    for (let y = 0; y < N; y++) { device.queue.writeBuffer(bufs[g.mosaic], y * WIN * wide, row(slope, y)); device.queue.writeBuffer(bufs[g.sigma], y * WIN * wide, row(() => 0.002, y)); }
    device.queue.writeBuffer(valid, 0, new Uint32Array([N, N, 0, 0]));
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    if (wr) {
      for (const [p, b, x, y, z] of wr.passes(valid, N, N)) { pass.setPipeline(p); pass.setBindGroup(0, b); pass.dispatchWorkgroups(x, y, z); }
    } else if (pipes) {
      g.ops.forEach((o, j) => {
        pass.setPipeline(pipes[j]);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipes[j].getBindGroupLayout(0), entries: [...o.code.matchAll(/@binding\((\d)\)/g)].map((m) => +m[1]).map((b) => ({ binding: b, resource: { buffer: b === 5 ? valid : bufs[o.binds[b]] } })) }));
        pass.dispatchWorkgroups(o.groups[0], o.groups[1], o.groups[2]);
      });
    }
    pass.end();
    const Y = N / 2;
    for (let c = 0; c < 3; c++) enc.copyBufferToBuffer(bufs[g.output], (c * WIN * WIN + Y * WIN) * wide, back, c * N * wide, N * wide);
    device.queue.submit([enc.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const got = wide === 2 ? Array.from(new Uint16Array(back.getMappedRange()), unhalf) : Array.from(new Float32Array(back.getMappedRange()));
    let off = 0;
    for (let c = 0; c < 3; c++) for (let x = g.halo; x < N - g.halo; x++) off = Math.max(off, Math.abs(got[c * N + x] - slope(x, Y)));
    if (!(off <= PROOF)) throw new Error(`the network gives a wrong picture on this GPU (off by ${off})`);
    return off;
  } finally { wr?.destroy(); valid.destroy(); back.destroy(); bufs.forEach((b, id) => { if (!held[id]) b.destroy(); }); }
}

/** Made once, the first time it is asked for (and asked again after a failure). @template T @param {() => Promise<T>} make */
const later = (make) => { let p = /** @type {Promise<T> | null} */ (null); return () => (p ||= make().catch((err) => { p = null; throw err; })); };
const kindOf = (/** @type {GPUDevice} */ device) => (device.features.has('shader-f16') && /** @type {any} */ (globalThis).thFlip?.f32 !== true ? 'f16' : 'f32');   // (`thFlip.f32`: the phone test runs the full-float network on a chip that has half floats, to set the two side by side)
/** Whether the network has been asked for on a device (compiled or on its way). @param {GPUDevice} device */
export const begun = (device) => { const only = forced(); return !!made.get(device)?.has(`${kindOf(device)}:1${only ? `:${only}` : ''}`); };
const v4Locks = /** @type {WeakMap<object, Promise<void>>} */ (new WeakMap());
/** Serializes async executions sharing a compiled Anvil V4 runner so concurrent viewport + export never race on activation buffers or `setXd()`.
 * @template T @param {object | null} key @param {() => Promise<T>} fn @returns {Promise<T>} */
async function withV4Lock(key, fn) {
  if (!key) return fn();
  const prev = v4Locks.get(key) || Promise.resolve();
  let release = /** @type {() => void} */ (() => {});
  const mine = new Promise((r) => { release = () => r(undefined); });
  v4Locks.set(key, prev.then(() => mine, () => mine));
  await prev.catch(() => {});
  try { return await fn(); } finally { release(); }
}
/** The network as this phone keeps it is compiled afresh the next time it is asked for (releasing GPU weights/buffers). @param {GPUDevice} device */
export const forget = (device) => {
  const m = made.get(device);
  for (const k of m ? [...m.keys()] : []) {
    if (!k.endsWith(':1')) continue;
    const p = m?.get(k);
    m?.delete(k);
    void p?.then((net) => device.queue.onSubmittedWorkDone().catch(() => {}).finally(() => {
      net.v4?.runner?.destroy();
      net.wino?.wBuf?.destroy();
      net.v3?.wBuf?.destroy();
      net.held?.forEach((b) => { b?.destroy(); });
    }), () => {});
  }
};
/** The network on a device: read, compiled and proved once. @param {GPUDevice} device
 * @param {'f16' | 'f32'} [kind] @param {boolean | number[]} [kept] @returns {Promise<Net>} */
export function compile(device, kind = kindOf(device), kept = true) {
  const only = forced(), mine = made.get(device) || new Map(), key = `${kind}:${Array.isArray(kept) ? kept.join('') : kept ? 1 : 0}${only ? `:${only}` : ''}`;
  made.set(device, mine);
  let p = mine.get(key);
  if (!p) {
    p = (async () => {
      const pipe = (/** @type {GPUShaderModule} */ module, /** @type {string} */ entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
      const makeOurs = async (/** @type {Graph} */ gr) => {
        const mod = device.createShaderModule({ code: ours(gr) });
        const [cut, place] = await Promise.all([pipe(mod, 'cut'), pipe(mod, 'place')]);
        const ourKinds = /** @type {Map<string, Promise<GPUComputePipeline[]>>} */ (new Map());
        const oursFor = (/** @type {import('./demosaic.js').Mosaic} */ m) => {
          const k = mosaicKind(m); let q = ourKinds.get(k);
          if (!q) { const mm = device.createShaderModule({ code: mosaicCode(ours(gr), 'mosaic', m) }); q = Promise.all([pipe(mm, 'cut'), pipe(mm, 'place')]); ourKinds.set(k, q); q.catch(() => ourKinds.delete(k)); }
          return q;
        };
        return { cut, place, oursFor };
      };
      // Auto-detect Anvil / Anvil Pro (`nets/apex-v4/pure_<kind>/`), then V3 (`nets/xtrans-v3/<kind>/`), falling back to Starfish v0.2.
      if (kept === true && only !== 'starfish') {
        const v4 = only ? null : await tryCompileApexV4(device, kind);
        if (v4) {
          setModelLabel(v4.modelName, true);
          const caFix = later(() => compileCaFix(device, v4.g)), ttaPipes = later(() => compileTta(device, v4.g));
          return { g: v4.g, pipes: [], wino: null, v3: null, v4, isV3: false, isV4: true, modelName: v4.modelName, caFix, ttaPipes, cut: v4.cut, place: v4.place, held: [], off: v4.off, way: chosen(v4.g.kind, 13), exported: [], oursFor: v4.oursFor };
        }
        if (APEX_V4_DEPLOYED && !only) fellBack('V3', v4Failure() || 'Anvil did not compile');
        const v3 = await tryCompileV3Unet(device, kind, PROOF);
        if (v3) {
          setModelLabel('V3', true);
          const { cut, place, oursFor } = await makeOurs(v3.g);
          const caFix = later(() => compileCaFix(device, v3.g)), ttaPipes = later(() => compileTta(device, v3.g));
          return { g: v3.g, pipes: [], wino: null, v3: v3.compiled, v4: null, isV3: true, isV4: false, modelName: 'V3', caFix, ttaPipes, cut, place, held: [], off: v3.off, way: chosen(v3.g.kind, 13), exported: [], oursFor };
        }
      }
      const g = await read(kind);
      let way = Array.isArray(kept) ? g.ops.map((_, j) => kept[j] || 0) : kept ? chosen(g.kind, g.ops.length) : g.ops.map(() => 0);
      const exported = g.ops, picked = () => exported.map((o, j) => { const w = way[j] ? ways(o)[way[j] - 1] : null; return w ? { ...o, ...w } : o; });
      const passes = () => Promise.all(g.ops.map((o) => pipe(device.createShaderModule({ code: o.code }), 'main')));
      const { cut, place, oursFor } = await makeOurs(g);
      const caFix = later(() => compileCaFix(device, g)), ttaPipes = later(() => compileTta(device, g));
      const w0Raw = g.weights.get(0) || null;
      const held = g.sizes.map((size, id) => { const w = g.weights.get(id); if (!w) return /** @type {any} */ (null); const b = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, w); return b; });
      g.weights.clear();
      // Default fast path on v0.2.0: strip-sliced HWC4 Winograd F(2x2, 3x3) + 4-chunk head (overrides legacy direct-way tune entries).
      let wino = /** @type {WinoState | null} */ (null), pipes = /** @type {GPUComputePipeline[]} */ ([]), off = -1;
      if (kept === true && isV02(g) && w0Raw) {
        let wBuf = /** @type {GPUBuffer | null} */ (null);
        try {
          const built = await buildWeights(g, w0Raw);
          wBuf = device.createBuffer({ size: built.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(wBuf, 0, built.data);
          const wPipes = await compileWino(device, g, built.head);
          const cand = { pipes: wPipes, layers: built.layers, wBuf };
          off = await proof(device, g, null, cand, held);
          wino = cand;
        } catch (err) { console.warn('Starfish Winograd fallback:', err); wBuf?.destroy(); wino = null; off = -1; }
      }
      if (!wino) {
        g.ops = picked();
        const compiled = await passes().catch((err) => { if (!way.some(Boolean)) throw err; return null; });
        off = compiled ? await proof(device, g, compiled, null, held).catch((err) => { if (!way.some(Boolean)) throw err; return -1; }) : -1;
        if (off < 0) { way = way.map(() => 0); if (kept === true) choose(g.kind, way); g.ops = exported; pipes = await passes(); off = await proof(device, g, pipes, null, held); }
        else pipes = /** @type {GPUComputePipeline[]} */ (compiled);
      }
      if (kept === true) setModelLabel('Starfish', true);
      return { g, pipes, wino, v3: null, v4: null, isV3: false, isV4: false, modelName: 'Starfish', caFix, ttaPipes, cut, place, held, off, way, exported, oursFor };
    })();
    mine.set(key, p);
    // a compile that failed (a fetch that did not come, a lost device) is not kept: the next ask tries again
    p.catch(() => { if (mine.get(key) === p) mine.delete(key); });
  }
  return p;
}

/** Makes rectangles of the photo by the network, each up to maxW × maxH sensor pixels.
 * @param {GPUDevice} device @param {import('./demosaic.js').Mosaic} mosaic the sensor's pixels: r16uint, or the graph's buffer
 * @param {{ phase: number[], black: number, white: number, wb: number[], iso?: number, smooth?: number, xd?: number, headroom?: boolean, noise?: { a: number[], b: number[] } | null, fringe?: { centre: number[], reach: number, table: Float32Array } | null }} info
 * @param {number} maxW @param {number} maxH @param {{ kind?: 'f16' | 'f32', kept?: boolean | number[] }} [o] */
export async function demosaicer(device, mosaic, info, maxW, maxH, o = {}) {
  const net = await compile(device, o.kind, o.kept), { g, pipes, wino, v3, v4, caFix, ttaPipes, held, exported } = net;
  const [cut, place] = inBuffer(mosaic) ? await net.oursFor(mosaic) : [net.cut, net.place];
  const [px, py] = info.phase, WIN = g.win, HALO = g.halo, CORE = WIN - 2 * HALO - 6;
  const at = (/** @type {number} */ x, /** @type {number} */ y) => +LAYOUT[((((y + py) % 6) + 6) % 6) * 6 + ((((x + px) % 6) + 6) % 6)];
  let lead = /** @type {number[] | null} */ (null);
  for (let oy = 0; oy < 6 && !lead; oy++) for (let ox = 0; ox < 6 && !lead; ox++) if (g.cfa.every((c, k) => at(ox + (k % 6), oy + Math.floor(k / 6)) === c)) lead = [ox, oy];
  if (!lead) throw new Error('the network is for another pattern');
  const [lx, ly] = lead, snap = (/** @type {number} */ v, /** @type {number} */ l) => v - ((((v - l) % 6) + 6) % 6);
  const buf = (/** @type {number} */ size, /** @type {number} */ usage) => device.createBuffer({ size, usage });
  const bufs = g.sizes.map((size, id) => held[id] || (v4 && !info.fringe && (id === 3 || id === 4) ? /** @type {any} */ (null) : buf(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST)));
  const out = buf(maxW * maxH * 8, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
  const winoRun = wino ? winoRunner(device, g, wino, bufs) : null;
  const v3Run = v3 ? v3Runner(device, g, v3, bufs) : null;
  // the lens's fringing undone (net-cafix.js) only where the lens has a table; the symmetric views (net-tta.js) once an export asks
  const caRun = info.fringe ? caFixRunner(device, g, await caFix(), bufs) : null;
  let ttaRun = /** @type {ReturnType<typeof ttaRunner> | null} */ (null);
  const ttaReady = async (/** @type {number | undefined} */ tta) => { if ((tta || 1) > 1 && !ttaRun) ttaRun = ttaRunner(device, g, await ttaPipes(), bufs); };
  const ttaOf = (/** @type {number} */ tta) => { if (tta > 1 && !ttaRun) { console.warn('Starfish: the symmetric views were not ready; this window is made once'); void ttaReady(tta); } return ttaRun ? tta : 1; };
  const FR = 32 + SPOTS * SPOT_ROWS * 4, SIZE = (FR + FRINGE_FLOATS) * 4, view = mosaicEntry(mosaic);
  /** @type {{ uni: GPUBuffer, valid: GPUBuffer, cut: GPUBindGroup, place: GPUBindGroup, ops: GPUBindGroup[], v4Built?: { vw: number, vh: number, built: ReturnType<V4State['runner']['buildPasses']> } }[]} */
  const slots = [];
  const staleV4 = /** @type {ReturnType<V4State['runner']['buildPasses']>[]} */ ([]);
  const slot = (/** @type {number} */ k) => (slots[k] ||= (() => {
    const uni = buf(SIZE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), valid = buf(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const group = (/** @type {GPUComputePipeline} */ pipe, /** @type {GPUBindGroupEntry[]} */ entries) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
    const cutEntries = [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: bufs[g.mosaic] } }, { binding: 3, resource: { buffer: bufs[g.sigma] } }];
    if (typeof g.clip === 'number') cutEntries.push({ binding: 6, resource: { buffer: bufs[g.clip] } });
    return { uni, valid,
      cut: group(cut, cutEntries),
      place: group(place, [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: { buffer: bufs[g.mosaic] } }, { binding: 3, resource: { buffer: bufs[g.sigma] } }, { binding: 4, resource: { buffer: bufs[g.output] } }, { binding: 5, resource: { buffer: out } }]),
      ops: wino || v3 || v4 ? [] : g.ops.map((o, i) => group(pipes[i], [...o.code.matchAll(/@binding\((\d)\)/g)].map((m) => +m[1]).map((b) => ({ binding: b, resource: { buffer: b === 5 ? valid : bufs[o.binds[b]] } })))) };
  })());
  const v4PassesFor = (/** @type {ReturnType<typeof slot>} */ s, /** @type {number} */ vw, /** @type {number} */ vh) => {
    if (!v4) return [];
    if (s.v4Built && s.v4Built.vw === vw && s.v4Built.vh === vh) return s.v4Built.built.passes;
    if (s.v4Built) staleV4.push(s.v4Built.built);
    const built = v4.runner.buildPasses({ mos: bufs[g.mosaic], sig: bufs[g.sigma], clp: bufs[/** @type {number} */ (g.clip)], out: bufs[g.output], valid: s.valid }, vw, vh);
    s.v4Built = { vw, vh, built };
    return built.passes;
  };
  const noiseOf = () => info.noise || noiseAt(info.iso || 100), g1 = info.wb?.[1] || 1, gr = (info.wb?.[0] || g1) / g1, gb = (info.wb?.[2] || g1) / g1;
  // Headroom: Starfish v0.2 saturates near 1, so WB-balanced red/blue are divided by max(1, gr, gb); X-Trans V3 Model B
  // declares `g.headroom === false` and takes direct WB-scaled sensor inputs (`room = 1`).
  const room = info.headroom === false || g.headroom === false ? 1 : Math.max(1, gr, gb);
  let laid = 0;
  const needsCa = (/** @type {number} */ wx, /** @type {number} */ wy, /** @type {number} */ vw, /** @type {number} */ vh) => {
    const fr = info.fringe; if (!fr) return false;
    const [cx, cy] = fr.centre, invR = 15 / fr.reach, tbl = fr.table;
    for (const x of [wx, wx + vw]) for (const y of [wy, wy + vh]) {
      const r = Math.hypot(x - cx, y - cy), t = Math.min(r * invR, 15), j = Math.min(Math.floor(t), 14), f = t - j;
      const ax = tbl[j * 4] * (1 - f) + tbl[(j + 1) * 4] * f, ay = tbl[j * 4 + 1] * (1 - f) + tbl[(j + 1) * 4 + 1] * f;
      if (r * Math.max(Math.abs(ax), Math.abs(ay)) >= 0.08) return true;
    }
    return false;
  };
  /** @returns {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][] & { vw: number, vh: number, pre: number }} */
  const lay = (/** @type {number} */ n, /** @type {number[]} */ [rx, ry, rw, rh], /** @type {number} */ x0, /** @type {number} */ y0, /** @type {Float32Array | null | undefined} */ spots, /** @type {number} */ k, keep = 0, quiet = 0, tta = 1, skipBody = false, xd = info.xd || 0) => {
    const cw = Math.min(CORE, rx + rw - x0), ch = Math.min(CORE, ry + rh - y0), wx = snap(x0 - HALO, lx), wy = snap(y0 - HALO, ly), noise = noiseOf();
    const vw = Math.min(WIN, Math.ceil((x0 + cw + HALO - wx) / 6) * 6), vh = Math.min(WIN, Math.ceil((y0 + ch + HALO - wy) / 6) * 6), s = slot(n);
    const xdVal = Math.max(0, Math.min(1, Number.isFinite(xd) ? xd : 0));
    if (v4) v4.runner.setXd(xdVal);
    laid += vw * vh;
    const u = new ArrayBuffer(SIZE), i = new Int32Array(u), f = new Float32Array(u);
    i.set([wx, wy, vw, vh, x0, y0, cw, ch, rx, ry, rw, rh, px, py]); f[14] = info.black; f[15] = 1 / (info.white - info.black);
    f.set([gr / room, 1 / room, gb / room, xdVal], 16); f.set(noise.a.map((a) => a * k), 20); f.set(noise.b.map((b) => b * k), 24); f[23] = keep; f[27] = quiet;
    if (spots) { i[28] = spots[0]; f.set(spots.subarray(4), 32); }
    packFringe(f, FR, info.fringe);
    device.queue.writeBuffer(s.uni, 0, u); device.queue.writeBuffer(s.valid, 0, new Uint32Array([vh, vw, 0, 0]));
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?][]} */
    const pre = [[cut, s.cut, Math.ceil(vw / 8), Math.ceil(vh / 8), 1, false, 0]];
    if (caRun && needsCa(wx, wy, vw, vh)) pre.push(...caRun(s.uni, vw, vh));
    const inner = skipBody ? [] : v4
      ? v4PassesFor(s, vw, vh)
      : v3Run
        ? v3Run.passes(s.valid, vw, vh)
        : winoRun
          ? winoRun.passes(s.valid, vw, vh)
          : g.ops.map((op, j) => /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number]} */ ([pipes[j], s.ops[j], op.groups[0], op.groups[1], op.groups[2], canSlice(op.code), j + 1]));
    const body = !skipBody && ttaRun && tta > 1 ? ttaRun.wrap(s.valid, vw, vh, tta, inner) : inner;
    const postKey = (v4 ? (inner.length ? (inner[inner.length - 1][6] || 0) : 0) : v3Run ? v3Run.stageCount : g.ops.length) + 1;
    /** @type {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number]} */
    const post = [place, s.place, Math.ceil(cw / 8), Math.ceil(ch / 8), 1, false, postKey];
    return Object.assign([...pre, ...body, post], { vw, vh, pre: pre.length });
  };
  /** @param {GPUCommandEncoder} enc @param {number} rx @param {number} ry @param {number} rw @param {number} rh
   * @param {Float32Array | null} [spots] @param {number} [smooth] @param {number} [keep] @param {number} [quiet] @param {number} [tta] @param {number} [xd] */
  const run = (enc, rx, ry, rw, rh, spots, smooth, keep = 0, quiet = 0, tta = 1, xd = info.xd || 0) => {
    const k = Math.max(0, smooth ?? info.smooth ?? 1) ** 2;
    tta = ttaOf(tta);
    let n = 0;
    for (let y0 = ry; y0 < ry + rh; y0 += CORE) for (let x0 = rx; x0 < rx + rw; x0 += CORE) {
      const pass = enc.beginComputePass();
      for (const [pipe, bind, a, b, c] of lay(n++, [rx, ry, rw, rh], x0, y0, spots, k, keep, quiet, tta, false, xd)) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(a, b, c); }
      pass.end();
    }
  };
  /** @param {number} rx @param {number} ry @param {number} rw @param {number} rh @param {Float32Array | null} [spots] @param {number} [smooth]
   * @param {number} [keep] @param {number} [quiet] @param {{ stop?: () => boolean, turn?: () => Promise<void>, busy?: () => boolean, note?: (ms: number) => void, aim?: number, tta?: number, xd?: number }} [o] */
  const pace = (rx, ry, rw, rh, spots, smooth, keep = 0, quiet = 0, o = {}) => withV4Lock(v4?.runner || null, async () => {
    const k = Math.max(0, smooth ?? info.smooth ?? 1) ** 2;
    await ttaReady(o.tta);
    for (let y0 = ry; y0 < ry + rh; y0 += CORE) for (let x0 = rx; x0 < rx + rw; x0 += CORE) {
      const passes = lay(0, [rx, ry, rw, rh], x0, y0, spots, k, keep, quiet, o.tta || 1, false, o.xd ?? info.xd ?? 0).map((p) => /** @type {import('./net-pace.js').Paced} */ ([p[0], p[1], p[2], p[3], p[4], !!p[5], p[6] || 0]));
      if (!(await paced(device, passes, slot(0).valid, o))) return false;
    }
    return true;
  });
  /** Runs an export piece cleanly one TTA orientation per GPU submit so Ultra 4x never locks mobile GPUs or stalls Cancel.
   * @param {number} rx @param {number} ry @param {number} rw @param {number} rh @param {Float32Array | null} [spots] @param {number} [smooth]
   * @param {number} [keep] @param {number} [quiet] @param {number} [tta] @param {{ signal?: AbortSignal, onStep?: (frac: number) => void, all?: boolean, xd?: number, onWindow?: (w: { x0: number, y0: number, loose: number, views: number }) => void }} [o]
   * `all`: every window all four views (Ultra before 2 Dec 2026); else Ultra is content-adaptive, `onWindow` told each window's choice */
  const runExport = (rx, ry, rw, rh, spots, smooth, keep = 0, quiet = 0, tta = 1, o = {}) => withV4Lock(v4?.runner || null, async () => {
    const k = Math.max(0, smooth ?? info.smooth ?? 1) ** 2;
    await ttaReady(tta);
    const wins = [];
    for (let y0 = ry; y0 < ry + rh; y0 += CORE) for (let x0 = rx; x0 < rx + rw; x0 += CORE) wins.push([x0, y0]);
    const total = wins.length * Math.max(1, tta);
    let step = 0;
    for (const [x0, y0] of wins) {
      o.signal?.throwIfAborted();
      const base = lay(0, [rx, ry, rw, rh], x0, y0, spots, k, keep, quiet, 1, false, o.xd ?? info.xd ?? 0);
      const pre = base.slice(0, base.pre), inner = base.slice(base.pre, -1), post = base[base.length - 1];
      if (ttaRun && tta >= 4 && !o.all) {   // Ultra, content-adaptive (net-tta.js `views`): two views, the other two where they disagree
        const v = ttaRun.views(slot(0).valid, base.vw, base.vh, inner);
        const send = async (/** @type {any[]} */ list) => {
          const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
          for (const [pipe, bind, a, b, c] of list) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(a, b, c); }
          pass.end(); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone();
          await new Promise((r) => setTimeout(r, 0));
        };
        o.signal?.throwIfAborted(); await send([...pre, ...v.views[0]]); o.onStep?.(++step / total);
        o.signal?.throwIfAborted(); await send(v.views[1]); o.onStep?.(++step / total);
        const { loose } = await v.agreement(), n = loose > SPLIT ? 4 : 2;
        for (let k = 2; k < n; k++) { o.signal?.throwIfAborted(); await send(v.views[k]); }
        step += 2; o.onStep?.(step / total);
        v.settle(n); await send([...v.end, post]);
        adapted.windows++; adapted.views += n; o.onWindow?.({ x0, y0, loose, views: n });
        continue;
      }
      const groups = ttaRun && tta > 1 ? ttaRun.wrapGroups(slot(0).valid, base.vw, base.vh, tta, inner) : [inner];
      for (let gi = 0; gi < groups.length; gi++) {
        o.signal?.throwIfAborted();
        const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
        const list = [...(gi === 0 ? pre : []), ...groups[gi], ...(gi === groups.length - 1 ? [post] : [])];
        for (const [pipe, bind, a, b, c] of list) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(a, b, c); }
        pass.end();
        device.queue.submit([enc.finish()]);
        await device.queue.onSubmittedWorkDone();
        o.onStep?.(++step / total);
        if (groups.length > 1) await new Promise((r) => setTimeout(r, 0));
      }
    }
  });
  /** Ultra's content-adaptive choice so far: windows made, views run. */
  const adapted = { windows: 0, views: 0 };
  /** @type {Parts} */
  const parts = { device, g, exported, pipes, bufs, unhalf, wino: !!(wino || v3 || v4), get valid() { return slot(0).valid; }, lay: (side = CORE) => lay(0, [0, 0, Math.min(CORE, maxW, side), Math.min(CORE, maxH, side)], 0, 0, null, 1), at: lay };
  const spare = [bufs[3], bufs[4], ...(winoRun ? winoRun.spare : []), ...(v3Run ? v3Run.spare : [])].filter(Boolean);
  return { out, spare, isV3: !!v3, isV4: !!v4, modelName: net.modelName, run, runExport, pace, parts, adapted, core: CORE, get laid() { return laid; }, destroy: () => { winoRun?.destroy(); v3Run?.destroy(); ttaRun?.destroy(); staleV4.forEach((b) => b.destroy()); out.destroy(); bufs.forEach((b, id) => { if (!held[id] && b) b.destroy(); }); slots.forEach((s) => { s.v4Built?.built.destroy(); s.uni.destroy(); s.valid.destroy(); }); } };
}
