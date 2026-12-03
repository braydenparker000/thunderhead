// @ts-check
// R3 + R4 + R7(lateral CA), the scene at L0 (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.4): the sensor's colours, cached as
// N1 tiles of 240 on the sensor grid. Three producers, each today's own code wrapped, not rewritten:
//   classic1  demosaic.js's first look (Markesteijn green, vkdt red and blue): preview
//   classic2  and its second look (demosaic-again.js): full
//   starfish  the network (neural.js, Winograd, f16 where the device proved it, f32 else; TTA 4 for an Ultra export): best
// The blown highlights' rebuild (oppose.js, inpaint opposed) runs inside the demosaic's passes on the sites they read, and
// the lens's lateral colour fringing is undone there too (demosaic.js `lead`, net-cafix.js for the network): both are
// pure functions of the global site, so they need no tile halo of their own. Both producers read the resident mosaic whole.
//
// Position independence (node.js's contract):
//   classic   every pass is a function of the global site (blocks of the pattern anchored on the phase, reads off the frame
//             folded on the pattern), so a rectangle's pixels are the whole frame's; the one rectangle-relative clamp, green
//             read between pixels for the fringe (`greenLin`, held to the rectangle + 8), is kept out of the core by making
//             the rectangle `fringeMargin` larger than asked when a fringe table is on.
//   starfish  the network is made only on whole 4 × 4-tile blocks, anchored on the sensor grid: core 960 + 48 each way, one
//             1056 window whose own start follows the block (never the rectangle asked for). Asked for any rectangle, the
//             node makes the blocks it touches (each once: the last two are held, `memo`, for the tiles of one block the
//             evaluator makes one by one) and copies its part. Its working set (210 MB) is reserved first; when that fails
//             the request drops to `full` with the badge's reason (`fallback`).
import { registerNode } from '../node.js';
import { sensorOrigin, STARFISH_CORE } from '../grid.js';
import { hashOf } from '../keys.js';
import { Degrade } from '../eval.js';
import { demosaicer } from '../../demosaic.js';
import { demosaicer as network } from '../../neural.js';
import { SLICE_MS } from '../../net-pace.js';
import { clipBlend } from '../../net-clip.js';
import { doing } from '../../work.js';
import { share, went } from '../../gentle.js';
import { asked, copyRect, fringe, grow, mosaicOf, overlap, sceneProducer, sensorArgs, sideOf, spotsOf, ttaOf } from './sensor-photo.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx @typedef {import('../grid.js').Rect} Rect */
const MB = 1 << 20;
/** Starfish's working set while it runs (§1.6). */
export const STARFISH_BYTES = 210 * MB;
/** The demosaic's GPU bytes for a w × h rectangle (demosaic.js `demosaicer`'s buffers, margins and all). @param {number} w @param {number} h */
export const demosaicBytes = (w, h) => (w + 24) * (h + 24) * 8 + (w + 20) * (h + 20) * 4 + (w + 12) * (h + 12) * 8 + (w + 22) * (h + 22) * 16 + Math.max(w * h * 8, (w + 37) * (h + 36) * 2) + (Math.ceil(w / 3) + 8) * (Math.ceil(h / 3) + 8) * 16;

/** How much larger than asked the classic rectangle is made where the lens has a fringe table: the farthest red or blue is
 * drawn from green's place, and 2 more (demosaic.js `fix` reads green between pixels up to that far out). @param {Record<string, any>} meta */
export function fringeMargin(meta) {
  const f = fringe(meta);
  if (!f) return 0;
  let most = 0;
  for (let j = 0; j < 16; j++) most = Math.max(most, (j / 15) * f.reach * Math.max(Math.abs(f.table[j * 4]), Math.abs(f.table[j * 4 + 1])));
  return Math.ceil(most) + 2;
}

/** The key fields (everything the scene's pixels depend on besides the photo, the producer and the variant). @param {any} edit @param {Ctx} ctx */
export function sceneFields(edit, ctx) {
  const p = sceneProducer(ctx.tier, ctx), meta = ctx.photo.meta, spots = spotsOf(edit, ctx);
  return { highlight: meta.opposed === false ? 'off' : 'opposed', fringe: !!fringe(meta), spots: spots ? hashOf(Array.from(spots)) : null,
    ...(p === 'starfish' ? { asked: asked(sensorArgs(edit).dial, meta), tta: ttaOf(ctx), clip: 1, snr: 1, room: 1 } : {}) };   // (clip, snr: the standard demosaic where the sensor clipped and where the signal is too low, net-clip.js; room: the input's headroom, neural.js)
}

/** What a demosaic is told of the photo (full.js `info`). @param {Record<string, any>} meta @param {string} producer @param {string} id */
const infoOf = (meta, producer, id) => ({ phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma || null, opposed: meta.opposed !== false,
  quick: producer === 'classic1', iso: meta.iso || 100, noise: sideOf(id).told, fringe: fringe(meta) });

// ── classic ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The demosaic over the job's rectangle (and the fringe margin), a pass a turn, its core copied out. @param {Job} job */
async function classic(job) {
  const device = /** @type {GPUDevice} */ (job.device), r = grow(job.rect, fringeMargin(job.meta)), spots = spotsOf(job.edit, job.ctx);
  const dm = await demosaicer(device, mosaicOf(job), infoOf(job.meta, job.producer, job.ctx.photo.id), r.w, r.h);
  try {
    for (let k = 0; k < dm.parts; k++) await job.submit((enc) => dm.run(enc, r.x, r.y, r.w, r.h, spots, k));
    await job.submit((enc) => copyRect(enc, dm.out, r, job.out, job.rect));
  } finally { dm.destroy(); }
}

// ── Starfish ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Blocks made lately, by photo, fields and place: the evaluator makes a block's 16 tiles one at a time where scratch
 * cannot hold the block whole (budget.js), and each would otherwise make the window again. Two are held (15 MB). */
const memo = /** @type {Map<string, { buffer: GPUBuffer, rect: Rect, device: GPUDevice }>} */ (new Map());
const MEMO = 2;
/** The blocks (their cores, clipped at the frame's far edges, never moved at the near ones) a rectangle touches. @param {Rect} rect @param {Record<string, any>} meta */
export function blocksOf(rect, meta) {
  const [ox, oy] = sensorOrigin(meta.phase), C = STARFISH_CORE, out = [];
  const fd = (/** @type {number} */ a) => Math.floor(a / C);
  for (let bj = fd(rect.y - oy); bj <= fd(rect.y + rect.h - 1 - oy); bj++) for (let bi = fd(rect.x - ox); bi <= fd(rect.x + rect.w - 1 - ox); bi++) {
    const x = ox + bi * C, y = oy + bj * C;
    out.push({ bi, bj, rect: { x, y, w: Math.max(1, Math.min(C, meta.width - x)), h: Math.max(1, Math.min(C, meta.height - y)) } });
  }
  return out;
}
const memoKey = (/** @type {Ctx} */ ctx, /** @type {number} */ bi, /** @type {number} */ bj) => `${ctx.photo.id}|${hashOf(sceneFields(ctx.edit, ctx))}|${bi},${bj}`;
/** Forgets the held blocks (a photo closed, a lost device, a test). */
export const forgetBlocks = () => { for (const m of memo.values()) m.buffer.destroy(); memo.clear(); };

/** One block made by the network, paced through the graph's scheduler (net-pace.js `turn`), into a buffer of its own.
 * @param {Job} job @param {Rect} b @param {string} key */
async function makeBlock(job, b, key) {
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta, id = job.ctx.photo.id, said = doing('Loading Starfish');
  let net = /** @type {Awaited<ReturnType<typeof network>> | null} */ (null);
  try {
    try { net = await network(device, mosaicOf(job), infoOf(meta, 'starfish', id), b.w, b.h); }
    catch (e) { if (/** @type {any} */ (e)?.name === 'AbortError') throw e; throw new Degrade(`Starfish: ${String(/** @type {any} */ (e)?.message || e)}`, 'full'); }   // (the network would not load, compile or prove itself here)
    const n = /** @type {NonNullable<typeof net>} */ (net), spots = spotsOf(job.edit, job.ctx), [smooth, keep, quiet] = asked(sensorArgs(job.edit).dial, meta), tta = ttaOf(job.ctx);
    if (tta > 1) await n.runExport(b.x, b.y, b.w, b.h, spots, smooth, keep, quiet, tta, { signal: job.signal });   // (an Ultra export: one symmetric view a submission, as today)
    else {
      const ok = await n.pace(b.x, b.y, b.w, b.h, spots, smooth, keep, quiet, { turn: () => job.submit(() => {}), busy: () => job.wanted(), stop: () => !job.alive(), aim: SLICE_MS * share('starfish') });
      if (!ok) await job.submit(() => {});   // (stopped: the turn says why, Cancelled or DeviceLost)
    }
    const buffer = device.createBuffer({ size: b.w * b.h * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    try {
      await job.submit((enc) => enc.copyBufferToBuffer(n.out, 0, buffer, 0, b.w * b.h * 8));
      n.destroy(); net = null;   // (the network's buffers go before the standard demosaic's come: both inside the one reservation)
      await clipped(job, b, buffer, spots);
    } catch (e) { buffer.destroy(); throw e; }
    for (const [k, m] of memo) if (m.device !== device) { m.buffer.destroy(); memo.delete(k); }
    while (memo.size >= MEMO) { const [k, m] = /** @type {[string, any]} */ (memo.entries().next().value); m.buffer.destroy(); memo.delete(k); }   // (the oldest first)
    memo.set(key, { buffer, rect: b, device });
    went('starfish');
    return memo.get(key);
  } finally { net?.destroy(); said(); }
}

/** Where a clipped or nearly clipped site is near, or the signal is too low for the network (net-clip.js), the standard demosaic
 * (classic2, the full tier's) mixed into the network's block by a smooth weight; a block with none is left as the network made it
 * and no demosaic is run.
 * @param {Job} job @param {Rect} b @param {GPUBuffer} buffer the network's block @param {Float32Array | null} spots */
async function clipped(job, b, buffer, spots) {
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta, cb = await clipBlend(device, mosaicOf(job), infoOf(meta, 'classic2', job.ctx.photo.id), b, buffer, job.submit);
  try {
    if (!(await cb.wanted())) return;
    const r = grow(b, fringeMargin(meta)), dm = await demosaicer(device, mosaicOf(job), infoOf(meta, 'classic2', job.ctx.photo.id), r.w, r.h);
    try {
      for (let k = 0; k < dm.parts; k++) await job.submit((enc) => dm.run(enc, r.x, r.y, r.w, r.h, spots, k));
      await job.submit((enc) => cb.mix(enc, dm.out, r));
    } finally { dm.destroy(); }
  } finally { cb.destroy(); }
}

/** The blocks the job's rectangle touches, each made once (or found held), and its part of each copied out. @param {Job} job */
async function starfish(job) {
  for (const { bi, bj, rect: b } of blocksOf(job.rect, job.meta)) {
    const part = overlap(b, job.rect);
    if (!part) continue;
    const key = memoKey(job.ctx, bi, bj), had = memo.get(key);
    const m = had && had.device === job.device ? had : await makeBlock(job, b, key);
    await job.submit((enc) => copyRect(enc, /** @type {any} */ (m).buffer, b, job.out, part));
  }
}

/** The scene node. */
export const SCENE = registerNode({
  id: 'scene.l0', domain: 'sensor', cache: 'n1', group: 4, cost: 'D', words: 2, precision: 'packed', stage: 'demosaic', variants: { m2: true },
  inputs: () => [{ id: 'raw', level: 0 }], need: () => ({ raw: 'all' }),
  producer: sceneProducer, keyFields: sceneFields, fallback: 'full', note: 'Loading full detail',
  reserve: (rect, ctx) => {
    if (sceneProducer(ctx.tier, ctx) !== 'starfish') { const m = fringeMargin(ctx.photo.meta); return demosaicBytes(rect.w + 2 * m, rect.h + 2 * m); }
    return blocksOf(rect, ctx.photo.meta).every((b) => memo.has(memoKey(ctx, b.bi, b.bj))) ? 0 : STARFISH_BYTES;   // (a block held: nothing to make)
  },
  run: async (job) => {
    if (job.producer === 'none') throw new Error('this sensor is not X-Trans: the scene at L0 is not made (the L1 copy is the photo)');
    return job.producer === 'starfish' ? starfish(job) : classic(job);
  },
});
