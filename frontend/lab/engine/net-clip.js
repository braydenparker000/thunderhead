// @ts-check
// Starfish where the sensor clipped: the standard demosaic there, blended in by a smooth weight.
//
// Why. The network (neural.js) was trained on pictures with nothing clipped. Where a site of the sensor clipped, the
// mosaic it is shown says something no scene can: in a bright sky the greens stop at white while the reds and blues
// go on (and, white-balanced, stand above white), so the network sees a 6 × 6 pattern of colour that is not there and
// draws it: a checker over the whole sky (measured on an X-E5 sky, ISO 800: green clipped, blue at 0.97, red at
// 0.52 of white). The standard demosaic (demosaic.js) rebuilds clipped sites from the colours round them first
// (oppose.js) and gives a flat sky. So wherever a clipped or nearly clipped site is near, the standard demosaic's
// pixel is taken, and between there and the network's own ground the two are mixed by a weight that falls smoothly.
//
// The weight at a pixel q, from the mosaic alone (so it is a function of the global site: a tile and a whole render
// agree, the view equals the export):
//   near(s)  = smoothstep(LO, CLIP, v(s)) for a site s, v its reading as a share of white (any colour; the rebuild
//              rewrites the sites at CLIP and above, and the network is unsure a little below)
//   fall(d)  = 1 − smoothstep(NEAR, REACH, |d|), 1 within a pattern's width, 0 from three away
//   w(q)     = max over sites s within REACH each way of near(s) · fall(sx − qx) · fall(sy − qy)
// The max of a product of nonnegative factors is separable: `rows` takes the max along each row, `blend` down each
// column, and mixes. A block with no site at LO or above within REACH (`probe`) is left as the network made it, and the
// standard demosaic is not run for it at all.
import { mosaicCode, mosaicEntry, mosaicKind } from './demosaic.js';

/** Where a site starts to count (a share of white), where it counts fully (demosaic.js's and neural.js's clip). */
export const LO = 0.9, CLIP = 0.97;
/** The weight is whole within NEAR sensor pixels of such a site and none from REACH. */
export const NEAR = 6, REACH = 18;
/** Diagnostics and tests: `on: false` leaves every block as the network made it (the before of a before/after). */
export const clipping = { on: true };

export const WGSL = /* wgsl */ `
struct D { rect: vec4i,    // the rectangle the network made: x, y, width, height (sensor pixels)
           base: vec4i,    // the rectangle the standard demosaic made round it
           black: f32, scale: f32, lo: f32, clip: f32 };
@group(0) @binding(0) var mosaic: texture_2d<u32>;
@group(0) @binding(1) var<uniform> d: D;
@group(0) @binding(2) var<storage, read_write> hit: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> rows: array<f32>;
@group(0) @binding(4) var<storage, read_write> net: array<u32>;   // the network's pixels, two u32 each (neural.js place), mixed in place
@group(0) @binding(5) var<storage, read> base: array<u32>;        // the standard demosaic's, the same form
const R = ${REACH};
fn near(q: vec2i) -> f32 {   // off the frame: the edge's site (a function of the global site all the same)
  let n = vec2i(textureDimensions(mosaic)); let p = clamp(q, vec2i(0), n - 1);
  return smoothstep(d.lo, d.clip, (f32(textureLoad(mosaic, p, 0).r) - d.black) * d.scale);
}
fn fall(k: i32) -> f32 { return 1.0 - smoothstep(${NEAR}.0, ${REACH}.0, f32(abs(k))); }
@compute @workgroup_size(8, 8)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.rect.z + 2 * R || i32(id.y) >= d.rect.w + 2 * R) { return; }
  if (near(d.rect.xy - R + vec2i(id.xy)) > 0.0) { atomicOr(&hit[0], 1u); }
}
@compute @workgroup_size(8, 8)
fn rowmax(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.rect.z || i32(id.y) >= d.rect.w + 2 * R) { return; }
  let q = vec2i(d.rect.x + i32(id.x), d.rect.y - R + i32(id.y));
  var m = 0.0;
  for (var k = -R; k <= R; k++) { m = max(m, near(q + vec2i(k, 0)) * fall(k)); }
  rows[id.y * u32(d.rect.z) + id.x] = m;
}
@compute @workgroup_size(8, 8)
fn blend(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= d.rect.z || i32(id.y) >= d.rect.w) { return; }
  var w = 0.0;
  for (var k = -R; k <= R; k++) { w = max(w, rows[u32(i32(id.y) + R + k) * u32(d.rect.z) + id.x] * fall(k)); }
  if (w <= 0.0) { return; }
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
    p = Promise.all(['probe', 'rowmax', 'blend'].map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })));
    mine.set(kind, p);
    p.catch(() => { if (mine.get(kind) === p) mine.delete(kind); });
  }
  return p;
}

/** The blend for one rectangle the network made. `wanted()` says (one small read back) whether any site near it is clipped or
 * nearly; `mix(enc, std, at)` then mixes the standard demosaic's pixels (`std`, made over `at` ⊇ `rect`) into `net` in place.
 * @param {GPUDevice} device @param {import('./demosaic.js').Mosaic} mosaic @param {{ black: number, white: number }} info
 * @param {{ x: number, y: number, w: number, h: number }} rect @param {GPUBuffer} net its pixels, `rect.w` a row from byte 0
 * @param {(build: (enc: GPUCommandEncoder) => void) => Promise<void>} submit */
export async function clipBlend(device, mosaic, info, rect, net, submit) {
  const [probe, rowmax, blend] = await pipes(device, mosaic);
  const buf = (/** @type {number} */ size, /** @type {number} */ usage) => device.createBuffer({ size, usage });
  const uni = buf(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), hit = buf(16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
  const back = buf(16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
  let rows = /** @type {GPUBuffer | null} */ (null);
  const set = (/** @type {{ x: number, y: number, w: number, h: number }} */ at) => {
    const u = new ArrayBuffer(64), i = new Int32Array(u), f = new Float32Array(u);
    i.set([rect.x, rect.y, rect.w, rect.h, at.x, at.y, at.w, at.h]); f.set([info.black, 1 / (info.white - info.black), LO, CLIP], 8);
    device.queue.writeBuffer(uni, 0, u);
  };
  const run = (/** @type {GPUCommandEncoder} */ enc, /** @type {GPUComputePipeline} */ pipe, /** @type {GPUBindGroupEntry[]} */ entries, /** @type {number} */ w, /** @type {number} */ h) => {
    const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end();
  };
  const m0 = { binding: 0, resource: mosaicEntry(mosaic) }, u1 = { binding: 1, resource: { buffer: uni } };
  return {
    async wanted() {
      if (!clipping.on) return false;
      set(rect); device.queue.writeBuffer(hit, 0, new Uint32Array(4));
      await submit((enc) => { run(enc, probe, [m0, u1, { binding: 2, resource: { buffer: hit } }], rect.w + 2 * REACH, rect.h + 2 * REACH); enc.copyBufferToBuffer(hit, 0, back, 0, 16); });
      await back.mapAsync(GPUMapMode.READ);
      const any = new Uint32Array(back.getMappedRange())[0] !== 0; back.unmap();
      return any;
    },
    /** @param {GPUCommandEncoder} enc @param {GPUBuffer} std @param {{ x: number, y: number, w: number, h: number }} at */
    mix(enc, std, at) {
      set(at);
      rows ||= buf(rect.w * (rect.h + 2 * REACH) * 4, GPUBufferUsage.STORAGE);
      run(enc, rowmax, [m0, u1, { binding: 3, resource: { buffer: rows } }], rect.w, rect.h + 2 * REACH);
      run(enc, blend, [u1, { binding: 3, resource: { buffer: rows } }, { binding: 4, resource: { buffer: net } }, { binding: 5, resource: { buffer: std } }], rect.w, rect.h);
    },
    destroy() { uni.destroy(); hit.destroy(); back.destroy(); rows?.destroy(); },
  };
}
