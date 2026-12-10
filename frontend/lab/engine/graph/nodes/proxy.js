// @ts-check
// L1–L4, the coarser scene levels (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.4), resident whole (35 MB at L1 for 40 MP).
//   L1 `bin`  the decoder's copy (each 3 × 3 cell's mean of each colour, engine/raw/src/lib.rs), uploaded: draft, preview
//   L1 `hq`   the better copy (proxy-hq.js: the sensor demosaiced at full resolution a tile at a time and shrunk by Lanczos-3
//             in linear light), made in pieces from the resident mosaic, each piece in the graph's scheduler's turn; or the
//             copy kept on the phone (copy-kept.js) given at open, so a reopened photo draws at once (then it is `hq` at every
//             tier). Once made, the source's `onCopy` is told (the editor keeps it). How far it is (tiles done of all, one turn
//             a tile) is said on the photo's meta, `hqProgress` 0..1, to `meta.hqHeard` (the badge's "Making the better copy").
//   L1 `starfish`  with Settings › Rendering's Starfish "always" (graph/reach.js), the best tier's copy: made as `hq` is,
//             the network (neural.js) in place of the classic demosaic, told the photo's noise and its Starfish dial; never
//             kept on the phone (the kept copy is `hq`'s), remade when the dial moves.
//   L2–L4     each from the level below by two in linear light (Lanczos-2, held between the least and the most of the two
//             by two it stands for, so no edge rings; the clip flags any of the four's).
// A sensor that is not X-Trans has only `bin`. Position independence is by construction: each level is made whole.
import { registerNode } from '../node.js';
import { SCALE } from '../grid.js';
import { demosaicer } from '../../demosaic.js';
import { demosaicer as network } from '../../neural.js';
import { clipBlend } from '../../net-clip.js';
import { reach } from '../reach.js';
import { remake, SIDE, TILE } from '../../proxy-hq.js';
import { share, went } from '../../gentle.js';
import { asked, decoded, fringe, mosaicOf, sceneProducer, sensorArgs, sideOf } from './sensor-photo.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx */
/** The kept copy's way (copy-kept.js `V`): a copy kept another way is never taken. */
export const COPY_V = 2;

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

/** The producer at L1 (none below or above). @param {import('../node.js').Tier} tier @param {Ctx} ctx */
export function proxyProducer(tier, ctx) {
  if (ctx.level !== 1) return '';
  const meta = ctx.photo.meta;
  if (reach.starfish === 'always' && tier === 'best' && sceneProducer(tier, ctx) === 'starfish') return 'starfish';
  if (meta.copyKept || sideOf(ctx.photo.id).source.kept?.l1) return 'hq';
  return meta.xtrans && (tier === 'full' || tier === 'best') ? 'hq' : 'bin';
}

/** Whether L1 is made here from the mosaic (not uploaded). @param {Ctx} ctx */
const madeHere = (ctx) => { const by = proxyProducer(ctx.tier, ctx); return by === 'starfish' || (by === 'hq' && !sideOf(ctx.photo.id).source.kept?.l1); };

/** A copy in the page's memory onto the GPU. @param {Job} job @param {Uint16Array} copy */
async function upload(job, copy) {
  const [w, h] = [job.frame.w, job.frame.h];
  if (copy.length !== w * h * 4) throw new Error(`the copy is ${copy.length / 4} pixels, not ${w} × ${h}`);
  const device = /** @type {GPUDevice} */ (job.device), buf = /** @type {GPUBuffer} */ (job.out.store.buffer), band = 256 * w * 8;
  for (let o = 0; o < copy.byteLength; o += band) await job.submit(() => device.queue.writeBuffer(buf, job.out.offset + o, copy.buffer, copy.byteOffset + o, Math.min(band, copy.byteLength - o)));
}

/** @param {Job} job */
async function level1(job) {
  const side = sideOf(job.ctx.photo.id), kept = side.source.kept?.l1;
  if (job.producer === 'bin' || (kept && job.producer === 'hq')) return upload(job, kept && job.producer === 'hq' ? kept : /** @type {Uint16Array} */ ((await decoded(job.ctx.photo.id)).proxy));
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta, mos = mosaicOf(job);
  // proxy-hq.js `remake` takes one turn a tile, its tiles of T: counted here, so the copy says how far it is for nothing
  const tile = Math.max(28, Math.round(TILE * share('copy'))), T = Math.max(8, Math.min(TILE, tile)), tiles = Math.ceil(job.frame.w / T) * Math.ceil(job.frame.h / T);
  let done = -1;
  const say = (/** @type {number} */ f) => { meta.hqProgress = f; for (const h of /** @type {Set<() => void> | undefined} */ (meta.hqHeard) || []) { try { h(); } catch (e) { console.error(e); } } };
  say(0);
  const net = job.producer === 'starfish', maker = net ? await starfishMaker(device, mos, meta, sensorArgs(job.edit).dial, side.told) : await demosaicer(device, mos, { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma, fringe: null }, SIDE, SIDE);
  try {
    const copy = await remake(device, /** @type {GPUBuffer} */ (job.out.store.buffer), job.frame.w, job.frame.h, maker, meta.width, meta.height, () => job.alive(),
      { mos, phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb }, tile,
      { turn: () => { if (++done > 0) say(Math.min(0.99, done / tiles)); return job.turn(); }, budget: Infinity, read: !net && !!side.source.onCopy });
    if (!copy) await job.turn();   // (stopped: the turn says why)
    went('copy');
    if (copy?.length && !net) side.source.onCopy?.(copy);
  } finally { maker.destroy(); say(1); }
}

/** The network as the copy's maker (proxy-hq.js `remake` asks `run(enc, x, y, w, h)` of a rectangle): the photo's noise
 * and the edit's Starfish dial, as the scene at L0 is told them (scene.js).
 * @param {GPUDevice} device @param {import('../../demosaic.js').Mosaic} mos @param {Record<string, any>} meta @param {number} dial
 * @param {{ a: number[], b: number[] } | null} told @param {number} [side] */
export async function starfishMaker(device, mos, meta, dial, told, side = SIDE) {
  const [smooth, keep, quiet] = asked(dial, meta);
  const info = { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma || null, opposed: meta.opposed !== false, quick: false, iso: meta.iso || 100, noise: told, fringe: fringe(meta) };
  const n = await network(device, mos, info, side, side);
  if (n.isV4) {
    return { out: n.out, destroy: () => n.destroy(), prepare: async () => {},
      run: (/** @type {GPUCommandEncoder} */ enc, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => { n.run(enc, x, y, w, h, null, smooth, keep, quiet, 1); } };
  }
  // where the sensor clipped or the signal is too low for the network, the standard demosaic's colours mixed in (net-clip.js, as the scene at L0 has it); clean tiles skip the classic demosaic completely
  const submit = async (/** @type {(enc: GPUCommandEncoder) => void} */ build) => { const enc = device.createCommandEncoder(); build(enc); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); };
  const hand = await clipBlend(device, mos, info, null, n.out, submit, { w: side, h: side }).catch((e) => { n.destroy(); throw e; });
  let std = /** @type {Awaited<ReturnType<typeof demosaicer>> | null} */ (null), needMix = false, prepared = false;
  return { out: n.out, destroy: () => { n.destroy(); std?.destroy(); hand.destroy(); },
    prepare: async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
      prepared = true;
      needMix = await hand.wanted({ x, y, w, h });
      if (needMix && !std) std = await demosaicer(device, mos, info, side, side);
    },
    run: (/** @type {GPUCommandEncoder} */ enc, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
      n.run(enc, x, y, w, h, null, smooth, keep, quiet, 1);
      if (prepared && !needMix) return;
      if (std) { const b = { x, y, w, h }; std.run(enc, x, y, w, h, null); hand.mix(enc, std.out, b, b, prepared); }
    } };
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
  held: (ctx) => ctx.level === 1,   // (the L1 copy every fitted view and slider picture reads: made again is a 'copy' job; L2 and up are a halving each)
  // (the mosaic only where the better copy is made from it: `bin` and a kept copy need nothing on the GPU first)
  inputs: (ctx) => (ctx.level > 1 ? [{ id: 'proxy', level: ctx.level - 1 }] : madeHere(ctx) ? [{ id: 'raw', level: 0 }] : []),
  need: (_r, ctx) => /** @type {Record<string, 'all' | import('../grid.js').Rect>} */ (ctx.level > 1 ? { proxy: 'all' } : madeHere(ctx) ? { raw: 'all' } : {}),
  producer: proxyProducer, note: 'Building a sharper copy',
  keyFields: (_e, ctx) => ({ level: ctx.level, by: ctx.level > 1 ? SCALE[ctx.level] / SCALE[ctx.level - 1] : 3, copy: ctx.level === 1 ? COPY_V : null,
    ...(ctx.level === 1 && proxyProducer(ctx.tier, ctx) === 'starfish' ? { starfish: asked(sensorArgs(_e).dial, ctx.photo.meta), hand: 2 } : {}) }),
  run: (job) => (job.level <= 1 ? level1(job) : coarser(job)),
});
