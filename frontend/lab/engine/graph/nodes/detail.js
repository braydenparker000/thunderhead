// @ts-check
// R5 + R6, detail at L0 (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.4): noise reduction (denoise.js: the guided colour fit
// over cells of 8, the patch-weighted brightness blur, and the coarse colour steps when asked) and capture sharpening
// (deconv.js: eight Richardson–Lucy rounds with the radial PSF, diffraction and halo clamp), on the scene's tiles, cached
// as N2 tiles of 240. Noise reduction is skipped for Starfish (the network took the noise out, §1.4); sharpening runs
// for every producer. Before both, over a scene the network made: Enhance's drawn layer (`DRAW`), then Noise's grain
// (`GRAIN`). The scene-linear result goes to the geometry node (WP3's warp) at this node's boundary, in the packed form
// (rgb unorm16 + clip flags), exactly what full.js lays out with warp.js.
//
// Position independence: the cells of 8 and the half-size pixels of the coarse steps lie on the sensor's own grid
// (denoise.js `origin`), the radial PSF reads the global place (deconv.js, signed since a tile's halo may start off the
// frame), and every read past the tile comes from the gathered scene, mirrored on the pattern at the frame's edges by the
// graph's gather. What a pixel depends on reaches `reach(ctx)` pixels out, which this node reads round its core (need):
// measured, not assumed (tests/lab-graph-sensor-seams-browser.test.mjs finds the least reach that is bit-exact at the
// strongest settings and checks these hold it). With both off the node is the scene's tile, copied.
import { registerNode } from '../node.js';
import { variantOf } from '../process.js';
import { denoiser } from '../../denoise.js';
import { coarseAt } from '../../denoise-coarse.js';
import { WAVE_REACH } from '../../denoise-wave.js';
import { sharpener, gateLeft } from '../../deconv.js';
import { detailNoise, copyRect, drawnOf, grainOf, grow, sceneProducer, sensorArgs, sideOf } from './sensor-photo.js';
import { noiseAt } from '../../noise.js';
import { toldNoise } from '../../noise-fit.js';
import { superActive } from '../which-net.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx */
/** How far a pixel's noise reduction reads, in sensor pixels (multiples of the pattern): the guided fit's cells reach four
 * cells each way through its four box means and one more between cell middles (a whole cell must be in hand: up to 47
 * behind, 48 ahead), read by the second blur step 5 out (52 and 53); the coarse steps (half size, holes of 2, 4 and 8,
 * each reaching two, then between half-size pixels: 120 more). */
export const DENOISE_REACH = 54, COARSE_REACH = 174;
/** How far eight rounds of sharpening read where they still change a bit of the result: each round blurs twice each way by
 * at most 6, but the Gaussians' tails fall under the last bit fast. Measured on the X-E5 at Sharpening 150, radius 3, detail
 * 100: bit-exact from 24 (tests/lab-graph-sensor-browser.test.mjs, "the halo"); 36 kept (STATUS: "36 is exact"). @param {number} _radius */
export const sharpenReach = (_radius) => 36;
/** The most this node reads round its core (its declared halo; `need` asks for what the settings need). */
export const DETAIL_HALO = COARSE_REACH + sharpenReach(3);

/** The coarse colour steps' share for an edit on a photo: all of them when the edit asks (`detail.noise.coarse`); else by
 * the shot's ISO (denoise n2, denoise-coarse.js `coarseAt`: none at base ISO). @param {any} edit @param {Ctx} ctx */
export function coarseOf(edit, ctx) {
  if (edit?.detail?.noise?.coarse) return 1;
  const meta = ctx.photo?.meta || {};
  return coarseAt(((meta.iso || 200) * 100) / Math.max(25, meta.dr || 100));
}
/** What the node does for an edit. @param {any} edit @param {Ctx} ctx */
export function detailOf(edit, ctx) {
  const a = sensorArgs(edit), net = sceneProducer(ctx.tier, ctx) === 'starfish';
  // Noise is Anvil's alone (the owner, 2026-12-11: the wavelet denoiser goes): the quick demosaic shown until Anvil's
  // blocks are there is not denoised another way meanwhile
  const noise = false, sharp = a.amount > 0;
  // the wavelet chain (denoise-wave.js: brightness and colour) whenever noise reduction is on; the guided colour fit and its
  // coarse steps (denoise-coarse.js) are the classic pipeline's (full.js) only. And Sharpening's Masking (deconv.js)
  const wave = noise ? { detail: a.noiseDetail, contrast: a.noiseContrast, wb: ctx.photo?.meta?.wb?.slice(0, 3) || null } : null, share = 0, coarse = false;
  const masking = sharp ? a.masking : 0;
  // Noise (Process 5): the share of the grain Anvil took that is put back (`GRAIN`); none where no network made the scene
  const g = net ? grainOf(a.dial) : null, grain = g && g.keep > 0 ? g : null;
  // Enhance: how much of the layer the network's second end drew is mixed in (`DRAW`); none but Supercell has one
  const drawn = net ? drawnOf(edit, ctx) : 0;
  return { noise, coarse, share, sharp, a, wave, masking, net, grain, drawn };
}
/** The pixels read round the core. @param {any} edit @param {Ctx} ctx */
export function reachOf(edit, ctx) {
  const d = detailOf(edit, ctx);
  // (the wavelet chain's own: denoise-wave.js WAVE_REACH)
  const dn = d.noise ? (d.wave ? WAVE_REACH : d.coarse ? COARSE_REACH : DENOISE_REACH) : 0;
  return dn + (d.sharp ? sharpenReach(d.a.radius) : 0) + (d.drawn ? DRAW_REACH : 0);
}

/** The key fields. @param {any} edit @param {Ctx} ctx */
export function detailFields(edit, ctx) {
  const d = detailOf(edit, ctx), meta = ctx.photo.meta;
  return { noise: d.noise ? { luma: d.a.luma, color: d.a.color, coarse: d.share, model: detailNoise(meta), ...(d.wave ? { wave: d.wave } : {}) } : null,
    ...(d.grain ? { grain: [d.grain.keep, d.grain.quiet] } : {}), ...(d.drawn ? { drawn: d.drawn } : {}),
    sharpen: d.sharp ? { amount: d.a.amount, ...(d.a.wide > 1 ? { wide: d.a.wide } : {}), radius: d.a.radius, detail: d.a.detail, fNumber: meta.fNumber || 0, wb: meta.wb || null, variant: variantOf('sharpen', ctx.process), ...(d.masking ? { masking: d.masking } : {}), gate: sharpNoise(meta, d) } : null };
}

/** The noise sharpening is told (deconv.js `noise`: it leaves alone a 3 × 3 span the noise makes by itself): the photo's, and
 * the share of its spread left after noise reduction, as measured on a flat wall at ISO 6400 (2026-12-02): 0.3 from
 * Luminance's start (denoise-wave.js) and after Starfish. The gate is for the grain noise reduction leaves (sharpened, it
 * drew dashes and worms): with Luminance at 0 there is none of that and sharpening is as it always was (no gate: `left` 0),
 * the gate coming in over Luminance's first quarter (`gateLeft`). @param {Record<string, any>} meta @param {ReturnType<typeof detailOf>} d */
export function sharpNoise(meta, d) {
  const n = detailNoise(meta), s = d.net ? 1 : d.noise ? Math.min(1, Math.max(0, d.a.luma)) : 0;   // (Starfish took the noise out: as Luminance's start)
  return { a: n.a[1], b: n.b[1], left: gateLeft(s) };
}
/** Noise's grain, put back (Process 5): each pixel a network made carries, in its spare byte, what the network took from
 * its sensor site in the noise's own spread (net-v4-bridge.js `place`); a share of it goes back as brightness only, less
 * of it where the photo is dark (`quiet`), exactly as the network's own last step did when the dial went into it. In
 * place, a pixel at a time, nothing read round it. A pixel no network made (byte 0) is left as it is. */
const GRAIN = /* wgsl */ `
struct G { size: vec4u,    // w, h
           k: vec4f,       // keep (0..1), quiet, the noise's a and b (variance a·x + b of green at x)
           gain: vec4f }   // red, green and blue as the network balanced them (green 1)
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var<storage, read_write> px: array<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.size.x || id.y >= g.size.y) { return; }
  let i = (id.y * g.size.x + id.x) * 2u; let a = px[i]; let b = px[i + 1u]; let zq = b >> 24u;
  if (zq == 0u || zq == 128u) { return; }
  let z = (f32(zq) - 128.0) / 42.0;
  let c = vec3f(f32(a & 0xffffu), f32(a >> 16u), f32(b & 0xffffu)) / 65535.0;
  let lum = max(dot(c * g.gain.xyz, vec3f(0.25, 0.5, 0.25)), 1e-6);
  let sl = sqrt(max(g.k.z * lum + g.k.w, 0.0)); let snr = lum / max(sl, 1e-9);
  let f = max(1.0 + g.k.x * snr * snr / (snr * snr + g.k.y * g.k.y) * z * sl / lum, 0.0);
  let u = vec3u(clamp(c * f, vec3f(0.0), vec3f(1.0)) * 65535.0 + 0.5);
  px[i] = u.x | (u.y << 16u); px[i + 1u] = u.z | (b & 0xffff0000u);
}`;
/** Enhance: the brightness of the scene as the network's second end drew it (scene.js `DRAWN`), mixed over the faithful one by
 * the slider's strength, the colours in the faithful picture's own proportions: nothing drawn can tint, and no colour is
 * driven past white by itself. A pixel with a clipped colour is left alone. The clip flags, and the grain kept beside each pixel, stay the faithful picture's, so Noise puts back the photo's own grain and never takes
 * away what was drawn. Two passes: first by how much of its light each pixel is to change (`PART`). Then each loses the mean
 * of the 5 × 5 round it that lie on the same site of the sensor's pattern, six pixels apart, itself among them, none
 * counted for more than `MOST` (`DRAW`): a network draws a faint grid where it draws at all, and that grid is all that
 * lies there again and again (on the frozen test 14.6 times what chance gives, 2.7 after). Texture keeps itself but for a
 * twenty-fifth, an edge leaves no echo six pixels on, and what is even over the neighbourhood goes too, up to `MOST`, so
 * the layer hardly makes a place lighter or darker. A pixel that has nothing to say is not counted (`NONE`): one with a
 * clipped colour, or without any light, where a share of it means nothing. Nor is one across the frame's edge: what lies
 * out there is the picture mirrored, which keeps a site's colour but not its place in the pattern. (Out there, pixels
 * count each other, as those they mirror do.) The network was trained through this very step. */
const MOST = 0.05, NONE = 9;   // (a real share is never over 3)
/** How far it reads: two of the pattern's 6 pixels each way. */
export const DRAW_REACH = 12;
const LAYER = /* wgsl */ `
struct D { size: vec4u,    // w, h
           k: vec4f,       // the strength 0..1
           gain: vec4f,    // red, green and blue as the network balanced them (green 1)
           frame: vec4i }  // where the picture begins and ends, counted from this rectangle's corner
@group(0) @binding(0) var<uniform> g: D;
fn light(a: u32, b: u32) -> f32 { return dot(vec3f(f32(a & 0xffffu), f32(a >> 16u), f32(b & 0xffffu)) * g.gain.xyz, vec3f(0.25, 0.5, 0.25)); }`;
const PART = /* wgsl */ `${LAYER}
@group(0) @binding(1) var<storage, read> px: array<u32>;
@group(0) @binding(2) var<storage, read> made: array<u32>;
@group(0) @binding(3) var<storage, read_write> more: array<f32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.size.x || id.y >= g.size.y) { return; }
  let n = id.y * g.size.x + id.x; let i = n * 2u; let b = px[i + 1u]; let l = light(px[i], b);
  more[n] = select(${NONE}.0, clamp(light(made[i], made[i + 1u]) / max(l, 0.1), 0.0, 4.0) - 1.0, l > 0.0 && ((b >> 16u) & 0xffu) == 0u);
}`;
const DRAW = /* wgsl */ `${LAYER}
@group(0) @binding(1) var<storage, read_write> px: array<u32>;
@group(0) @binding(2) var<storage, read> more: array<f32>;
fn side(v: i32, lo: i32, hi: i32) -> i32 { return select(select(0, 1, v >= hi), -1, v < lo); }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.size.x || id.y >= g.size.y) { return; }
  let n = id.y * g.size.x + id.x; let i = n * 2u; let a = px[i]; let b = px[i + 1u];
  if (more[n] == ${NONE}.0) { return; }
  let w = i32(g.size.x); let h = i32(g.size.y); let at = vec2i(id.xy); var sum = 0.0; var many = 0.0;   // (it counts itself, so many is never 0)
  let sx = side(at.x, g.frame.x, g.frame.z); let sy = side(at.y, g.frame.y, g.frame.w);
  for (var y = at.y - ${DRAW_REACH}; y <= at.y + ${DRAW_REACH}; y += 6) {
    if (y < 0 || y >= h || side(y, g.frame.y, g.frame.w) != sy) { continue; }
    for (var x = at.x - ${DRAW_REACH}; x <= at.x + ${DRAW_REACH}; x += 6) {
      if (x < 0 || x >= w || side(x, g.frame.x, g.frame.z) != sx) { continue; }
      let m = more[y * w + x]; if (m != ${NONE}.0) { sum += clamp(m, -${MOST}, ${MOST}); many += 1.0; }
    }
  }
  let c = vec3f(f32(a & 0xffffu), f32(a >> 16u), f32(b & 0xffffu)); let top = max(max(c.x, max(c.y, c.z)), 1.0);
  let f = clamp(1.0 + g.k.x * (more[n] - sum / many), 0.0, min(4.0, 65535.0 / top));
  let u = vec3u(min(c * f, vec3f(65535.0)) + 0.5);
  px[i] = u.x | (u.y << 16u); px[i + 1u] = u.z | (b & 0xffff0000u);
}`;
/** @type {WeakMap<GPUDevice, Map<string, Promise<GPUComputePipeline>>>} */
const pipes = new WeakMap();
/** A pass over the gathered scene, in place: its pipeline made once a device. @param {Job} job @param {string} code @param {GPUBuffer[]} bufs @param {import('../grid.js').Rect} n @param {number[]} k four numbers, then the balance and the frame */
async function each(job, code, bufs, n, k) {
  const device = /** @type {GPUDevice} */ (job.device), mine = pipes.get(device) || new Map();
  pipes.set(device, mine);
  let pipe = mine.get(code);
  if (!pipe) { pipe = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } }); mine.set(code, pipe); pipe.catch(() => { if (mine.get(code) === pipe) mine.delete(code); }); }
  const P = await pipe, wb = job.meta.wb, g1 = wb?.[1] || 1, u = new ArrayBuffer(64);
  new Uint32Array(u, 0, 4).set([n.w, n.h, 0, 0]);
  new Float32Array(u, 16, 8).set([...k, (wb?.[0] || g1) / g1, 1, (wb?.[2] || g1) / g1, 0]);
  new Int32Array(u, 48, 4).set([-n.x, -n.y, job.meta.width - n.x, job.meta.height - n.y]);
  const uni = /** @type {GPUBuffer} */ (job.uniform(new Uint32Array(u)));
  const bind = device.createBindGroup({ layout: P.getBindGroupLayout(0), entries: [uni, ...bufs].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  await job.submit((enc) => { const pass = enc.beginComputePass(); pass.setPipeline(P); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(n.w / 8), Math.ceil(n.h / 8)); pass.end(); });
}
/** Enhance over the gathered scene, in place. @param {Job} job @param {GPUBuffer} raw @param {GPUBuffer} over the scene as the second end drew it @param {import('../grid.js').Rect} n where both lie @param {number} much 0..1 */
export async function drawOver(job, raw, over, n, much) {
  const more = /** @type {GPUDevice} */ (job.device).createBuffer({ size: n.w * n.h * 4, usage: GPUBufferUsage.STORAGE });
  try {
    await each(job, PART, [raw, over, more], n, [much, 0, 0, 0]);
    await each(job, DRAW, [raw, more], n, [much, 0, 0, 0]);
  } finally { more.destroy(); }
}
/** The grain pass over the gathered scene. @param {Job} job @param {GPUBuffer} buf @param {import('../grid.js').Rect} n @param {{ keep: number, quiet: number }} grain */
async function putGrain(job, buf, n, grain) {
  const told = toldNoise(sideOf(job.ctx.photo.id).told || noiseAt(job.meta.iso || 100), superActive);
  await each(job, GRAIN, [buf], n, [grain.keep, grain.quiet, told.a[1], told.b[1]]);
}

/** @param {Job} job */
async function run(job) {
  const device = /** @type {GPUDevice} */ (job.device), s = job.inputs['scene.l0'], n = s.rect, meta = job.meta, d = detailOf(job.edit, job.ctx);
  if (s.offset !== 0 || s.stride !== n.w) throw new Error('detail: the gathered scene is not dense');
  const raw = /** @type {GPUBuffer} */ (s.store.buffer);   // (worked in place: the gather is this job's own)
  let dn = /** @type {Awaited<ReturnType<typeof denoiser>> | null} */ (null), crisp = /** @type {Awaited<ReturnType<typeof sharpener>> | null} */ (null);
  try {
    if (d.drawn) {
      const over = job.inputs['drawn.l0'];
      if (over.offset !== 0 || over.stride !== n.w || over.rect.x !== n.x || over.rect.y !== n.y || over.rect.h !== n.h) throw new Error('detail: the drawn layer does not lie over the scene');
      await drawOver(job, raw, /** @type {GPUBuffer} */ (over.store.buffer), n, d.drawn);
    }
    if (d.grain) await putGrain(job, raw, n, d.grain);
    if (d.noise) {
      dn = await denoiser(device, raw);
      const D = /** @type {NonNullable<typeof dn>} */ (dn);
      await job.submit((enc) => D.run(enc, n.w, n.h, detailNoise(meta), d.a.luma, d.a.color, d.share, { x: n.x, y: n.y }, d.wave));
    }
    if (d.sharp) {
      crisp = await sharpener(device, raw, dn ? dn.spare : []);
      const C = /** @type {NonNullable<typeof crisp>} */ (crisp), opt = { rx: n.x, ry: n.y, W: meta.width, H: meta.height, fNumber: meta.fNumber || 0, masking: d.masking, wide: d.a.wide, noise: sharpNoise(meta, d) };
      if (n.w * n.h <= 250_000) {
        // A 312x312 tile takes ~2 ms on Mali-G68: fuse all 10 RL passes + copyRect into one submit (176 -> 16 Vulkan drains per zoom).
        await job.submit((enc) => { C.run(enc, n.w, n.h, meta.wb, d.a.amount, d.a.radius, d.a.detail, undefined, opt); copyRect(enc, raw, n, job.out, job.rect); });
        return;
      }
      for (let k = 0; k < C.parts; k++) await job.submit((enc) => C.run(enc, n.w, n.h, meta.wb, d.a.amount, d.a.radius, d.a.detail, k, opt));   // (a round a turn, as full.js paces a view)
    }
    await job.submit((enc) => copyRect(enc, raw, n, job.out, job.rect));
  } finally { dn?.destroy(); crisp?.destroy(); }
}

/** The detail node. */
export const DETAIL = registerNode({
  id: 'detail.l0', domain: 'sensor', cache: 'n2', cost: 'C', words: 2, precision: 'packed', stage: 'denoise', variants: { n2: true },
  inputs: (ctx) => (detailOf(ctx.edit, ctx).drawn ? ['scene.l0', 'drawn.l0'] : ['scene.l0']), halo: DETAIL_HALO,
  need: (rect, ctx) => { const r = grow(rect, reachOf(ctx.edit, ctx)); return /** @type {Record<string, import('../grid.js').Rect>} */ (detailOf(ctx.edit, ctx).drawn ? { 'scene.l0': r, 'drawn.l0': r } : { 'scene.l0': r }); },
  keyFields: detailFields,
  // its working set beside the gathered scene: denoise's 7 planes (y[0..1], c[0..1], acc[0..2] = 28 B/px; sharpening reuses them), or sharpening's own 4 planes (16 B/px); Enhance's one, given back before either
  reserve: (rect, ctx) => { const d = detailOf(ctx.edit, ctx), r = reachOf(ctx.edit, ctx), px = (rect.w + 2 * r) * (rect.h + 2 * r); return r ? px * (d.noise ? 28 : d.sharp ? 16 : 4) + 64 * 1024 : 0; },
  run,
});
