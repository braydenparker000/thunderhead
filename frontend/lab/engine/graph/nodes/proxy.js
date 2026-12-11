// @ts-check
// L1–L4, the coarser scene levels (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.4), resident whole (35 MB at L1 for 40 MP).
//   L1        the decoder's copy (each 3 × 3 cell's mean of each colour, engine/raw/src/lib.rs), uploaded: producer `bin`;
//             or the copy kept on the phone (copy-kept.js) given at open, so a reopened photo draws at once, before its
//             RAF is read: producer `hq` (the name is from when the kept copy was a better one). The first time the
//             decoder's copy goes up, the source's `onCopy` is told (the editor keeps it for the next open).
//   L2–L4     each from the level below by two in linear light (Lanczos-2, held between the least and the most of the two
//             by two it stands for, so no edge rings; the clip flags any of the four's).
// Position independence is by construction: each level is made whole.
//
// Until 2026-12-11 the fitted photo climbed to a "better copy": the sensor demosaiced at full resolution a tile at a
// time and shrunk (proxy-hq.js), seconds of the chip's work on every first open, with the whole mosaic uploaded for it,
// before the picture the owner edits on was settled. The fitted photo is now the decoder's copy at every tier: it is up
// at once and never waits for the sensor's full-size work, which belongs to the 100 % view (scene.js) and to the pass
// that runs the network over the whole photo behind it (graph/fill.js).
//
// From 2026-12-11 the copy of an X-Trans raw is cleaned by Anvil where it lies (small.js: the network run on the copy
// itself, six blocks, then held to what was measured). L1 takes it up again as each block lands (its key counts them),
// and puts back the share of the grain Noise asks for (`GRAIN1`), so Noise means below 100 % what it means at 100 %.
import { registerNode } from '../node.js';
import { SCALE } from '../grid.js';
import { decoded, grainOf, sensorArgs, sideOf } from './sensor-photo.js';
import { smallKey, smallOf, smallWanted } from './small.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx */
/** The kept copy's way (copy-kept.js `V`): a copy kept another way is never taken. */
export const COPY_V = 3;

const L2 = (/** @type {number} */ x) => (x === 0 ? 1 : Math.abs(x) >= 2 ? 0 : (2 * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / 2)) / (Math.PI * Math.PI * x * x));
const TAPS = Array.from({ length: 8 }, (_, i) => L2((i - 3.5) / 2)), TSUM = TAPS.reduce((s, w) => s + w, 0);
const HALVE = /* wgsl */ `
struct P { size: vec2u, src: vec2u }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> src: array<u32>;
@group(0) @binding(2) var<storage, read_write> dst: array<u32>;
fn at(x: i32, y: i32) -> vec4f {
  let q = vec2u(clamp(vec2i(x, y), vec2i(0), vec2i(p.src) - 1)); let n = (q.y * p.src.x + q.x) * 2u; let a = src[n]; let b = src[n + 1u];
  return vec4f(f32(a & 0xffffu), f32(a >> 16u), f32(b & 0xffffu), f32(b >> 16u));
}
fn row(x: i32, y: i32) -> vec3f {   // eight taps along the row, written out (no runtime-indexed array: Mali)
  return ${TAPS.map((w, i) => `${(w / TSUM).toFixed(8)} * at(x + ${i - 3}, y).rgb`).join(' + ')};
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.size)) { return; }
  let x = 2 * i32(id.x); let y = 2 * i32(id.y);
  let s = ${TAPS.map((w, i) => `${(w / TSUM).toFixed(8)} * row(x, y + ${i - 3})`).join(' + ')};
  let a = at(x, y); let b = at(x + 1, y); let c = at(x, y + 1); let d = at(x + 1, y + 1);
  let lo = min(min(a.rgb, b.rgb), min(c.rgb, d.rgb)); let hi = max(max(a.rgb, b.rgb), max(c.rgb, d.rgb));
  let u = vec3u(clamp(clamp(s, lo, hi), vec3f(0.0), vec3f(65535.0)) + 0.5); let f = u32(a.a) | u32(b.a) | u32(c.a) | u32(d.a);
  let n = (id.y * p.size.x + id.x) * 2u; dst[n] = u.x | (u.y << 16u); dst[n + 1u] = u.z | (f << 16u);
}`;

/** The producer at L1 (none below or above): the kept copy where the photo opened from one, else the decoder's. @param {import('../node.js').Tier} _tier @param {Ctx} ctx */
export function proxyProducer(_tier, ctx) {
  if (ctx.level !== 1) return '';
  return ctx.photo.meta.copyKept || sideOf(ctx.photo.id).source.kept?.l1 ? 'hq' : 'bin';
}

/** A copy in the page's memory onto the GPU. @param {Job} job @param {Uint16Array} copy */
async function upload(job, copy) {
  const [w, h] = [job.frame.w, job.frame.h];
  if (copy.length !== w * h * 4) throw new Error(`the copy is ${copy.length / 4} pixels, not ${w} × ${h}`);
  const device = /** @type {GPUDevice} */ (job.device), buf = /** @type {GPUBuffer} */ (job.out.store.buffer), band = 256 * w * 8;
  for (let o = 0; o < copy.byteLength; o += band) await job.submit(() => device.queue.writeBuffer(buf, job.out.offset + o, copy.buffer, copy.byteOffset + o, Math.min(band, copy.byteLength - o)));
}

/** The grain put back into the copy Anvil cleaned (small.js): as detail.js `GRAIN` does at 100 %, brightness only, less
 * of it where the photo is dark, the byte read from the plane beside the copy (four a word). In place; a pixel not made
 * yet (0) or with nothing taken (128) is left. */
const GRAIN1 = /* wgsl */ `
struct G { size: vec4u,    // w, h
           k: vec4f,       // keep (0..1), quiet, the noise's a and b (variance a·x + b of a pixel's brightness at x)
           gain: vec4f }   // red, green and blue balanced (green 1)
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var<storage, read_write> px: array<u32>;
@group(0) @binding(2) var<storage, read> zs: array<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.size.x || id.y >= g.size.y) { return; }
  let p = id.y * g.size.x + id.x; let zq = (zs[p >> 2u] >> ((p & 3u) << 3u)) & 0xffu;
  if (zq == 0u || zq == 128u) { return; }
  let i = p * 2u; let a = px[i]; let b = px[i + 1u];
  let z = (f32(zq) - 128.0) / 42.0;
  let c = vec3f(f32(a & 0xffffu), f32(a >> 16u), f32(b & 0xffffu)) / 65535.0;
  let lum = max(dot(c * g.gain.xyz, vec3f(0.25, 0.5, 0.25)), 1e-6);
  let sl = sqrt(max(g.k.z * lum + g.k.w, 0.0)); let snr = lum / max(sl, 1e-9);
  let f = max(1.0 + g.k.x * snr * snr / (snr * snr + g.k.y * g.k.y) * z * sl / lum, 0.0);
  let u = vec3u(clamp(c * f, vec3f(0.0), vec3f(1.0)) * 65535.0 + 0.5);
  px[i] = u.x | (u.y << 16u); px[i + 1u] = u.z | (b & 0xffff0000u);
}`;
/** @type {WeakMap<GPUDevice, Promise<GPUComputePipeline>>} */
const grains = new WeakMap();
/** @param {Job} job @param {import('./small.js').Small} S @param {{ keep: number, quiet: number }} grain */
async function putGrain(job, S, grain) {
  const device = /** @type {GPUDevice} */ (job.device), { w, h } = job.frame, meta = job.meta, g1 = meta.wb?.[1] || 1;
  let pipe = grains.get(device);
  if (!pipe) { pipe = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: GRAIN1 }), entryPoint: 'main' } }); grains.set(device, pipe); pipe.catch(() => { if (grains.get(device) === pipe) grains.delete(device); }); }
  // (the plane is 4 MB for 40 MP: more than a phone's scratch has to spare, so it is the pass's own, gone once it has run)
  const P = await pipe, zs = device.createBuffer({ size: S.z.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const u = new ArrayBuffer(48); new Uint32Array(u, 0, 4).set([w, h, 0, 0]);
  new Float32Array(u, 16, 8).set([grain.keep, grain.quiet, S.unit[0], S.unit[1], (meta.wb?.[0] || g1) / g1, 1, (meta.wb?.[2] || g1) / g1, 0]);
  const uni = /** @type {GPUBuffer} */ (job.uniform(new Uint32Array(u)));
  const bind = device.createBindGroup({ layout: P.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uni } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (job.out.store.buffer), offset: job.out.offset } }, { binding: 2, resource: { buffer: zs } }] });
  try {
    device.queue.writeBuffer(zs, 0, S.z.buffer, S.z.byteOffset, S.z.byteLength);
    await job.submit((enc) => { const pass = enc.beginComputePass(); pass.setPipeline(P); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end(); });
  } finally { void device.queue.onSubmittedWorkDone().catch(() => {}).then(() => zs.destroy()); }
}

/** @param {Job} job */
async function level1(job) {
  const id = job.ctx.photo.id, side = sideOf(id), kept = side.source.kept?.l1;
  // (the copy the page still holds goes up again as it is: asking the decoder would read and decode the whole RAF again)
  const copy = kept || side.bin || /** @type {Uint16Array} */ ((await decoded(id)).proxy);
  await upload(job, copy);
  // what Anvil has cleaned of it so far (small.js): the share of the grain Noise asks for goes back
  const S = smallOf(id), grain = S && S.rev ? grainOf(sensorArgs(job.edit).dial) : null;
  if (S && grain && grain.keep > 0 && S.z.length >= job.frame.w * job.frame.h) await putGrain(job, S, grain);
  // kept for the next open, once, a little after the first picture (35 MB to the phone's files); a copy Anvil is to
  // clean is kept once that is done instead (small.js tells the source then)
  if (!kept && !side.copyTold && job.meta.xtrans && side.source.onCopy) {
    side.copyTold = true;
    const t = setTimeout(() => { try { if (!smallWanted(job.ctx) && !smallOf(id)) sideOf(id).source.onCopy?.(copy); } catch (e) { console.error(e); } }, 2500);
    /** @type {any} */ (t)?.unref?.();
  }
}

/** @type {WeakMap<GPUDevice, Promise<GPUComputePipeline>>} */
const halves = new WeakMap();
/** @param {Job} job */
async function coarser(job) {
  const device = /** @type {GPUDevice} */ (job.device), s = job.inputs.proxy, { w, h } = job.frame;
  let pipe = halves.get(device);
  if (!pipe) { pipe = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: HALVE }), entryPoint: 'main' } }); halves.set(device, pipe); }
  const P = await pipe, uni = /** @type {GPUBuffer} */ (job.uniform(new Uint32Array([w, h, s.rect.w, s.rect.h])));
  const bind = device.createBindGroup({ layout: P.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uni } }, { binding: 1, resource: { buffer: /** @type {GPUBuffer} */ (s.store.buffer), offset: s.offset } }, { binding: 2, resource: { buffer: /** @type {GPUBuffer} */ (job.out.store.buffer), offset: job.out.offset } }] });
  await job.submit((enc) => { const pass = enc.beginComputePass(); pass.setPipeline(P); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end(); });
}

/** The proxy node, levels 1 to 4. */
export const PROXY = registerNode({
  id: 'proxy', domain: 'sensor', cache: 'resident', cost: 'B', words: 2, precision: 'packed', stage: 'proxy', variants: { hq1: true },
  held: (ctx) => ctx.level === 1,   // (the L1 copy every fitted view and slider picture reads; L2 and up are a halving each)
  inputs: (ctx) => (ctx.level > 1 ? [{ id: 'proxy', level: ctx.level - 1 }] : []),
  need: (_r, ctx) => /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ (ctx.level > 1 ? { proxy: 'all' } : {}),
  producer: proxyProducer,
  keyFields: (e, ctx) => ({ level: ctx.level, by: ctx.level > 1 ? SCALE[ctx.level] / SCALE[ctx.level - 1] : 3, copy: ctx.level === 1 ? COPY_V : null, ...(ctx.level === 1 && smallKey(e, ctx) ? { small: smallKey(e, ctx) } : {}) }),
  run: (job) => (job.level <= 1 ? level1(job) : coarser(job)),
});
