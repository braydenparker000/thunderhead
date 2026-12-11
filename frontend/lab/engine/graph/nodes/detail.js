// @ts-check
// R5 + R6, detail at L0 (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.4): noise reduction (denoise.js: the guided colour fit
// over cells of 8, the patch-weighted brightness blur, and the coarse colour steps when asked) and capture sharpening
// (deconv.js: eight Richardson–Lucy rounds with the radial PSF, diffraction and halo clamp), on the scene's tiles, cached
// as N2 tiles of 240. Noise reduction is skipped for Starfish (the network took the noise out, §1.4); sharpening runs
// for every producer. The scene-linear result goes to the geometry node (WP3's warp) at this node's boundary, in the
// packed form (rgb unorm16 + clip flags), exactly what full.js lays out with warp.js.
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
import { detailNoise, copyRect, grow, sceneProducer, sensorArgs } from './sensor-photo.js';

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
  return { noise, coarse, share, sharp, a, wave, masking, net };
}
/** The pixels read round the core. @param {any} edit @param {Ctx} ctx */
export function reachOf(edit, ctx) {
  const d = detailOf(edit, ctx);
  // (the wavelet chain's own: denoise-wave.js WAVE_REACH)
  const dn = d.noise ? (d.wave ? WAVE_REACH : d.coarse ? COARSE_REACH : DENOISE_REACH) : 0;
  return dn + (d.sharp ? sharpenReach(d.a.radius) : 0);
}

/** The key fields. @param {any} edit @param {Ctx} ctx */
export function detailFields(edit, ctx) {
  const d = detailOf(edit, ctx), meta = ctx.photo.meta;
  return { noise: d.noise ? { luma: d.a.luma, color: d.a.color, coarse: d.share, model: detailNoise(meta), ...(d.wave ? { wave: d.wave } : {}) } : null,
    sharpen: d.sharp ? { amount: d.a.amount, radius: d.a.radius, detail: d.a.detail, fNumber: meta.fNumber || 0, wb: meta.wb || null, variant: variantOf('sharpen', ctx.process), ...(d.masking ? { masking: d.masking } : {}), gate: sharpNoise(meta, d) } : null };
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
/** @param {Job} job */
async function run(job) {
  const device = /** @type {GPUDevice} */ (job.device), s = job.inputs['scene.l0'], n = s.rect, meta = job.meta, d = detailOf(job.edit, job.ctx);
  if (s.offset !== 0 || s.stride !== n.w) throw new Error('detail: the gathered scene is not dense');
  const raw = /** @type {GPUBuffer} */ (s.store.buffer);   // (worked in place: the gather is this job's own)
  let dn = /** @type {Awaited<ReturnType<typeof denoiser>> | null} */ (null), crisp = /** @type {Awaited<ReturnType<typeof sharpener>> | null} */ (null);
  try {
    if (d.noise) {
      dn = await denoiser(device, raw);
      const D = /** @type {NonNullable<typeof dn>} */ (dn);
      await job.submit((enc) => D.run(enc, n.w, n.h, detailNoise(meta), d.a.luma, d.a.color, d.share, { x: n.x, y: n.y }, d.wave));
    }
    if (d.sharp) {
      crisp = await sharpener(device, raw, dn ? dn.spare : []);
      const C = /** @type {NonNullable<typeof crisp>} */ (crisp), opt = { rx: n.x, ry: n.y, W: meta.width, H: meta.height, fNumber: meta.fNumber || 0, masking: d.masking, noise: sharpNoise(meta, d) };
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
  inputs: () => ['scene.l0'], halo: DETAIL_HALO,
  need: (rect, ctx) => ({ 'scene.l0': grow(rect, reachOf(ctx.edit, ctx)) }),
  keyFields: detailFields,
  // its working set beside the gathered scene: denoise's 7 planes (y[0..1], c[0..1], acc[0..2] = 28 B/px; sharpening reuses them), or sharpening's own 4 planes (16 B/px)
  reserve: (rect, ctx) => { const d = detailOf(ctx.edit, ctx), r = reachOf(ctx.edit, ctx), px = (rect.w + 2 * r) * (rect.h + 2 * r); return r ? px * (d.noise ? 28 : 16) + 64 * 1024 : 0; },
  run,
});
