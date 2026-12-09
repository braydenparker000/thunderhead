// @ts-check
// Starfish where it cannot be trusted: the standard demosaic there, blended in by a smooth weight. Two places:
//
// Where the sensor clipped. The network (neural.js) was trained on pictures with nothing clipped. Where a site of the
// sensor clipped, the mosaic it is shown says something no scene can: in a bright sky the greens stop at white while the
// reds and blues go on (and, white-balanced, stand above white), so the network sees a 6 × 6 pattern of colour that is
// not there and draws it: a checker over the whole sky (measured on an X-E5 sky, ISO 800: green clipped, blue at 0.97,
// red at 0.52 of white). The standard demosaic (demosaic.js) rebuilds clipped sites from the colours round them first
// (oppose.js) and gives a flat sky.
//
// Where the signal is too low for it. At a very low signal to noise (a dark scene at ISO 6400, pushed) the network no
// longer finds the texture under the noise and paints it over: flat, smeared patches (xt4_20, paving in the dark, ISO
// 6400 + 2 EV) where the standard demosaic and its noise reduction keep the texture. The local signal to noise is read
// from the mosaic and the photo's own fitted noise (variance a·v + b, sensor-photo.js `toldOf`), and below LOW the
// standard demosaic is taken, above HIGH the network's, smoothly between. Chosen on the evidence (per-site SNR of the
// local mean, the 1st/50th/99th percentiles over each crop): xt4_20's dark paving 0.5 / 2.05 / 2.55 (Starfish worse:
// all standard), xt4_58's sky 9.5 median and its dark leaves 1.2 (Starfish wins the sky; the leaves are black either
// way), xh2_38's lit scene 3.5 / 7.8 / 12 (Starfish wins: kept, its darkest 1 % at the edge of the ramp), base ISO deep
// shadows 3–7 (a private ISO 200 frame, the darkest 1 % of the frame 2.9: about half each).
//
// The weight at a pixel q, from the mosaic alone (so it is a function of the global site: a tile and a whole render
// agree, the view equals the export):
//   near(s)  = smoothstep(LO, CLIP, v(s)) for a site s, v its reading as a share of white (any colour; the rebuild
//              rewrites the sites at CLIP and above, and the network is unsure a little below)
//   fall(d)  = 1 − smoothstep(NEAR, REACH, |d|), 1 within a pattern's width, 0 from three away
//   clip(q)  = max over sites s within REACH each way of near(s) · fall(sx − qx) · fall(sy − qy)
//   L(q)     = the mean of v over the sites round q, weighted by a tent T wide each way (two patterns: every colour in
//              its share; a smooth function of q, so the weight has no edge of its own)
//   low(q)   = 1 − smoothstep(LOW, HIGH, L / sqrt(a·L + b)), then averaged by a tent SOFT wide each way (a hard edge
//              between dark and bright moves L fast at the tent's foot: softened, no step of the weight passes ~0.15)
//   w(q)     = max(clip(q), low(q))
// All are separable: `across` takes the max and the tent along each row, `lows` the signal to noise down each column,
// `soften` and `weigh` the soft tent along and down (and the clip's max down; and say whether any weight is above 0),
// `blend` mixes. A block with no weight anywhere is left as the network made it, and the
// standard demosaic is not run for it at all.
import { mosaicCode, mosaicEntry, mosaicKind } from './demosaic.js';
import { noiseAt } from './noise.js';

/** Where a site starts to count (a share of white), where it counts fully (demosaic.js's and neural.js's clip). */
export const LO = 0.9, CLIP = 0.97;
/** The clip weight is whole within NEAR sensor pixels of such a site and none from REACH. */
export const NEAR = 6, REACH = 18;
/** The local signal to noise below which the standard demosaic is whole, above which the network's is. */
export const LOW = 2.2, HIGH = 3.6;
/** The local mean's tent: sites each way. */
export const TENT = 12;
/** The low-signal weight softened by a tent this many sites each way (no step larger than about 1 / (SOFT + 1) a pixel). */
export const SOFT = 6;
const R = Math.max(REACH, TENT), E = SOFT;
/** Diagnostics and tests: `on: false` leaves every block as the network made it (the before of a before/after); `snr: false` the low-signal hand-over alone. */
export const clipping = { on: true, snr: true };

export const WGSL = /* wgsl */ `
struct D { rect: vec4i,    // the rectangle the network made: x, y, width, height (sensor pixels)
           base: vec4i,    // the rectangle the standard demosaic made round it
           black: f32, scale: f32, lo: f32, clip: f32,   // (lo > 1: no clip weight)
           na: f32, nb: f32, slo: f32, shi: f32 };       // the noise (a share of white) and the signal to noise ramp (shi <= 0: none)
@group(0) @binding(0) var mosaic: texture_2d<u32>;
@group(0) @binding(1) var<uniform> d: D;
@group(0) @binding(2) var<storage, read_write> hit: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> rows: array<vec2f>;   // (rect.w + 2E) × (rect.h + 2R + 2E): each row's clip max and tent sum
@group(0) @binding(4) var<storage, read_write> net: array<u32>;      // the network's pixels, two u32 each (neural.js place), mixed in place
@group(0) @binding(5) var<storage, read> base: array<u32>;           // the standard demosaic's, the same form
@group(0) @binding(6) var<storage, read_write> wt: array<f32>;       // the weight of each of the rectangle's pixels
@group(0) @binding(7) var<storage, read_write> low: array<f32>;      // (rect.w + 2E) × (rect.h + 2E): the low-signal weight
@group(0) @binding(8) var<storage, read_write> soft: array<f32>;     // rect.w × (rect.h + 2E): softened along rows
const R = ${R};
const T = ${TENT};
const E = ${SOFT};
fn value(q: vec2i) -> f32 {   // off the frame: the edge's site (a function of the global site all the same)
  let n = vec2i(textureDimensions(mosaic)); let p = clamp(q, vec2i(0), n - 1);
  return (f32(textureLoad(mosaic, p, 0).r) - d.black) * d.scale;
}
fn fall(k: i32) -> f32 { return 1.0 - smoothstep(${NEAR}.0, ${REACH}.0, f32(abs(k))); }
fn tent(k: i32) -> f32 { return f32(T + 1 - abs(k)) / f32((T + 1) * (T + 1)); }
fn tentE(k: i32) -> f32 { return f32(E + 1 - abs(k)) / f32((E + 1) * (E + 1)); }
fn wide() -> u32 { return u32(d.rect.z + 2 * E); }
@compute @workgroup_size(8, 8)
fn across(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.rect.z + 2 * E || i32(id.y) >= d.rect.w + 2 * R + 2 * E) { return; }
  let q = vec2i(d.rect.x - E + i32(id.x), d.rect.y - R - E + i32(id.y));
  var m = 0.0; var s = 0.0;
  if (d.lo <= 1.0) { for (var k = -R; k <= R; k++) { m = max(m, smoothstep(d.lo, d.clip, value(q + vec2i(k, 0))) * fall(k)); } }
  if (d.shi > 0.0) { for (var k = -T; k <= T; k++) { s += value(q + vec2i(k, 0)) * tent(k); } }
  rows[id.y * wide() + id.x] = vec2f(m, s);
}
@compute @workgroup_size(8, 8)
fn lows(@builtin(global_invocation_id) id: vec3u) {   // the low-signal weight, E round the rectangle
  if (d.shi <= 0.0 || i32(id.x) >= d.rect.z + 2 * E || i32(id.y) >= d.rect.w + 2 * E) { return; }
  var l = 0.0;
  for (var k = -T; k <= T; k++) { l += rows[u32(i32(id.y) + R + k) * wide() + id.x].y * tent(k); }
  let snr = l / sqrt(max(d.na * max(l, 0.0) + d.nb, 1e-12));
  low[id.y * wide() + id.x] = 1.0 - smoothstep(d.slo, d.shi, snr);
}
@compute @workgroup_size(8, 8)
fn soften(@builtin(global_invocation_id) id: vec3u) {   // and softened by a tent E each way, along the rows
  if (d.shi <= 0.0 || i32(id.x) >= d.rect.z || i32(id.y) >= d.rect.w + 2 * E) { return; }
  var s = 0.0;
  for (var k = -E; k <= E; k++) { s += low[id.y * wide() + u32(i32(id.x) + E + k)] * tentE(k); }
  soft[id.y * u32(d.rect.z) + id.x] = s;
}
@compute @workgroup_size(8, 8)
fn weigh(@builtin(global_invocation_id) id: vec3u) {   // down the columns: the clip's max, the low-signal tent; the larger
  if (i32(id.x) >= d.rect.z || i32(id.y) >= d.rect.w) { return; }
  var w = 0.0;
  if (d.lo <= 1.0) { for (var k = -R; k <= R; k++) { w = max(w, rows[u32(i32(id.y) + R + E + k) * wide() + id.x + u32(E)].x * fall(k)); } }
  if (d.shi > 0.0) {
    var s = 0.0;
    for (var k = -E; k <= E; k++) { s += soft[u32(i32(id.y) + E + k) * u32(d.rect.z) + id.x] * tentE(k); }
    w = max(w, s);
  }
  wt[id.y * u32(d.rect.z) + id.x] = w;
  if (w > 1e-6) {
    atomicOr(&hit[0], 1u);
    atomicMin(&hit[1], id.x);
    atomicMin(&hit[2], id.y);
    atomicMax(&hit[3], id.x);
    atomicMax(&hit[4], id.y);
  }
}
@compute @workgroup_size(8, 8)
fn blend(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.rect.z || i32(id.y) >= d.rect.w) { return; }
  let w = wt[id.y * u32(d.rect.z) + id.x];
  if (w <= 1e-6) { return; }
  let n = (id.y * u32(d.rect.z) + id.x) * 2u;
  let s = vec2i(d.rect.xy + vec2i(id.xy) - d.base.xy); let m = u32(s.y * d.base.z + s.x) * 2u;
  let a0 = net[n]; let a1 = net[n + 1u]; let b0 = base[m]; let b1 = base[m + 1u];
  let a = vec3f(f32(a0 & 0xffffu), f32(a0 >> 16u), f32(a1 & 0xffffu));
  let b = vec3f(f32(b0 & 0xffffu), f32(b0 >> 16u), f32(b1 & 0xffffu));
  let u = vec3u(clamp(mix(a, b, w), vec3f(0.0), vec3f(65535.0)) + 0.5);
  net[n] = u.x | (u.y << 16u); net[n + 1u] = u.z | ((a1 | b1) & 0xffff0000u);   // the clipped colours: either's (they flag alike)
}`;

/** @type {WeakMap<GPUDevice, Map<string, Promise<GPUComputePipeline[]>>>} */
const made = new WeakMap();
/** @param {GPUDevice} device @param {import('./demosaic.js').Mosaic} mosaic */
function pipes(device, mosaic) {
  const mine = made.get(device) || new Map(), kind = mosaicKind(mosaic);
  made.set(device, mine);
  let p = mine.get(kind);
  if (!p) {
    const module = device.createShaderModule({ code: mosaicCode(WGSL, 'mosaic', mosaic) });
    p = Promise.all(['across', 'lows', 'soften', 'weigh', 'blend'].map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })));
    mine.set(kind, p);
    p.catch(() => { if (mine.get(kind) === p) mine.delete(kind); });
  }
  return p;
}

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** The hand-over for the rectangles the network made into `net` (each `rect.w` a row from byte 0). `wanted(r)` says (one small
 * read back) whether any pixel of `r` has a weight and records the tight bounding box (`box()`); `mix(enc, std, at, r, ready)`
 * mixes the standard demosaic's pixels (`std`, made over `at` ⊇ `box()`) into `net` in place (skipping weight recomputation
 * when `ready` is true after `wanted`). `o.snr === false` disables the Starfish v0.2 low-signal shadow hand-over (V3 clip-only).
 * @param {GPUDevice} device @param {import('./demosaic.js').Mosaic} mosaic
 * @param {{ black: number, white: number, iso?: number, noise?: { a: number[], b: number[] } | null }} info
 * @param {Box | null} rect @param {GPUBuffer} net
 * @param {(build: (enc: GPUCommandEncoder) => void) => Promise<void>} submit @param {{ w: number, h: number }} [room]
 * @param {{ snr?: boolean }} [o] */
export async function clipBlend(device, mosaic, info, rect, net, submit, room = /** @type {{ w: number, h: number }} */ (rect), o = {}) {
  const useSnr = o.snr ?? true;
  const [across, lows, soften, weigh, blend] = await pipes(device, mosaic);
  const buf = (/** @type {number} */ size, /** @type {number} */ usage) => device.createBuffer({ size, usage });
  const uni = buf(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), hit = buf(32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
  const back = buf(32, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
  const S = GPUBufferUsage.STORAGE, rows = buf((room.w + 2 * E) * (room.h + 2 * R + 2 * E) * 8, S), wt = buf(room.w * room.h * 4, S);
  const low = buf(useSnr ? (room.w + 2 * E) * (room.h + 2 * E) * 4 : 16, S), soft = buf(useSnr ? room.w * (room.h + 2 * E) * 4 : 16, S);
  const scale = 1 / (info.white - info.black), noise = info.noise || noiseAt(info.iso || 100);
  const snrOn = () => clipping.on && clipping.snr && useSnr;
  let lastBox = /** @type {Box | null} */ (null);
  const set = (/** @type {Box} */ r, /** @type {Box} */ at) => {
    if (r.w > room.w || r.h > room.h) throw new Error(`the hand-over was made for ${room.w} × ${room.h}, not ${r.w} × ${r.h}`);
    const u = new ArrayBuffer(64), i = new Int32Array(u), f = new Float32Array(u);
    i.set([r.x, r.y, r.w, r.h, at.x, at.y, at.w, at.h]);
    f.set([info.black, scale, clipping.on ? LO : 2, CLIP, noise.a[1], noise.b[1], LOW, snrOn() ? HIGH : 0], 8);
    device.queue.writeBuffer(uni, 0, u);
  };
  const run = (/** @type {GPUCommandEncoder} */ enc, /** @type {GPUComputePipeline} */ pipe, /** @type {GPUBindGroupEntry[]} */ entries, /** @type {number} */ w, /** @type {number} */ h) => {
    const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end();
  };
  const m0 = { binding: 0, resource: mosaicEntry(mosaic) }, u1 = { binding: 1, resource: { buffer: uni } }, r3 = { binding: 3, resource: { buffer: rows } }, w6 = { binding: 6, resource: { buffer: wt } };
  const l7 = { binding: 7, resource: { buffer: low } }, s8 = { binding: 8, resource: { buffer: soft } };
  const weights = (/** @type {GPUCommandEncoder} */ enc, /** @type {Box} */ r) => {
    run(enc, across, [m0, u1, r3], r.w + 2 * E, r.h + 2 * R + 2 * E);
    if (snrOn()) { run(enc, lows, [u1, r3, l7], r.w + 2 * E, r.h + 2 * E); run(enc, soften, [u1, l7, s8], r.w, r.h + 2 * E); }
    run(enc, weigh, [u1, { binding: 2, resource: { buffer: hit } }, r3, w6, s8], r.w, r.h);
  };
  return {
    /** @param {Box} [r] */
    async wanted(r = /** @type {Box} */ (rect)) {
      lastBox = null;
      if (!clipping.on) return false;
      set(r, r); device.queue.writeBuffer(hit, 0, new Uint32Array([0, 0xffffffff, 0xffffffff, 0, 0, 0, 0, 0]));
      await submit((enc) => { weights(enc, r); enc.copyBufferToBuffer(hit, 0, back, 0, 32); });
      await back.mapAsync(GPUMapMode.READ);
      const v = new Uint32Array(back.getMappedRange()), any = v[0] !== 0;
      if (any) lastBox = { x: r.x + v[1], y: r.y + v[2], w: v[3] - v[1] + 1, h: v[4] - v[2] + 1 };
      back.unmap();
      return any;
    },
    /** Tight global sensor bounding box of all `w > 1e-6` pixels found by the last `wanted()`, or null. */
    box: () => lastBox,
    /** @param {GPUCommandEncoder} enc @param {GPUBuffer} std @param {Box} at @param {Box} [r] @param {boolean} [ready] */
    mix(enc, std, at, r = /** @type {Box} */ (rect), ready = false) {
      if (!clipping.on) return;
      if (!ready || at.x !== r.x || at.y !== r.y || at.w !== r.w || at.h !== r.h) set(r, at);
      if (!ready) weights(enc, r);
      run(enc, blend, [u1, { binding: 4, resource: { buffer: net } }, { binding: 5, resource: { buffer: std } }, w6], r.w, r.h);
    },
    destroy() { for (const b of [uni, hit, back, rows, wt, low, soft]) b.destroy(); },
  };
}
