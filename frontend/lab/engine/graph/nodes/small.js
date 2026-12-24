// @ts-check
// The small picture, made by Anvil (the owner, 2026-12-11: "At no zoom the visible noise on higher iso images is
// noticeable and not great"; "Why does Anvil have to run on every tile when the zoomed out photo is so much smaller?").
//
// Every zoom below 100 % is drawn from the decoder's copy (proxy.js): each of its pixels is the mean of one 3 × 3 cell
// of the sensor, colour by colour, so it carries the sensor's noise averaged down but never cleaned. The picture at
// 100 % is Anvil's; the picture below it was not, and at a high ISO the two did not look like the same photo.
//
// Anvil cannot be run on the copy as it is: it reads a mosaic, one colour a site. But the copy holds a measurement of
// all three colours at every pixel, each with a noise that is known exactly: the mean of 5 green sites has a fifth of
// a site's variance, the mean of 2 red or 2 blue a half, and no two pixels share a site, so the noise of one pixel says
// nothing of the next. Laying the X-Trans pattern over the copy and keeping, at each pixel, only the colour the pattern
// has there gives a true X-Trans mosaic a third the size, whose every site is told to the network with its own noise
// (net-v4-bridge.js `cut`: the network reads the noise of each site beside its value). That is what Anvil is run on:
// six blocks for a 40 MP photo where the sensor's own picture is fifty-four.
//
// Then the measurement wins (`settle`). The copy still holds the two colours the mosaic left out, and the one it
// kept: where Anvil's answer is further from what was measured than the noise explains (K of its spreads), the answer
// is moved back to that distance. Anvil has never seen a mosaic made this way; whatever it does with one, no pixel
// ends further from what the sensor measured than its noise could have put it. A pixel the decoder marked clipped
// keeps what was measured.
//
// What Anvil took from the brightness of a pixel is kept beside the copy, a byte a pixel in the noise's own spread
// (`z`, as the blocks at 100 % keep theirs: net-v4-bridge.js `place`), so Noise puts a share of it back below 100 % as
// it does at 100 % (proxy.js `GRAIN1`): the same dial, the same meaning, brightness only.
//
// The copy is cleaned where it lies, block by block (the middle first), so there is one copy for everything that
// reads it and nothing more is held; the mosaic is laid from it once, before the first block lands. Whole, it is kept
// on the phone in place of the plain copy (copy-kept.js), with its bytes: a photo opened again is Anvil's from its
// first frame. Made behind everything else by the pass over the whole photo (fill.js), before the sensor's blocks.
import { registerNode } from '../node.js';
import { STARFISH_CORE } from '../grid.js';
import { Degrade } from '../eval.js';
import { demosaicer as network } from '../../neural.js';
import { noiseAt } from '../../noise.js';
import { SLICE_MS } from '../../net-pace.js';
import { mark } from '../../work.js';
import { toldNoise } from '../../noise-fit.js';
import { superId } from '../../net-super-store.js';
import { level as gentler, share, waitIn } from '../../gentle.js';
import { decoded, grainOf, sceneProducer, sensorArgs, sideOf } from './sensor-photo.js';

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Ctx} Ctx @typedef {import('../grid.js').Rect} Rect
 * @typedef {{ z: Uint8Array, unit: [number, number], noise: { a: number[], b: number[], floor?: number[] } | null, mosaic: Uint16Array | null, copy: Uint16Array | null, done: Set<string>, rev: number, complete: boolean, off: boolean, fails?: number, by?: string, w: number, h: number }} Small
 *   a photo's small picture: `z` what Anvil took of each pixel's brightness (0: not made yet), in spreads of `unit`
 *   (variance unit[0] · x + unit[1] at brightness x); `noise` what each site of the mosaic was told; `mosaic` the copy
 *   laid on the pattern (until whole); `copy` the copy it is made in; `done` the blocks landed; `rev` counts them
 *   (proxy.js keys the copy by it); `by` the release of Supercell where it is what made it, not Anvil */

/** The sites of each colour in a 3 × 3 cell of the X-Trans pattern (red, green, blue): what a pixel of the copy is the mean of. */
export const SITES = [2, 5, 2];
/** How far from the measurement Anvil's answer may stay, in spreads of the measurement's noise. At 2 a pixel Anvil got
 * right keeps a tenth of a spread of its noise (the tail beyond 2), and one it got wrong is held to 2. */
export const K = 2;
/** The network's working set while it runs (scene.js `STARFISH_BYTES`: one network, one reservation). */
const NET_BYTES = 210 << 20;
/** The colour the X-Trans pattern has at a site, at phase 0 (net-v4-bridge.js `colour`, demosaic.js `LAYOUT`): 0 red, 1 green, 2 blue. @param {number} x @param {number} y */
export function xtransAt(x, y) {
  const mx = x % 3, my = y % 3;
  if (((mx + my) & 1) === 0) return 1;
  return ((((Math.floor(x / 3) + Math.floor(y / 3)) & 1) === 1) !== (my === 1)) ? 2 : 0;
}
/** The copy laid on the pattern: at each pixel the one colour the pattern has there (16 bits a site, rows of `w`, an
 * even count of sites so the GPU reads it two a word). @param {Uint16Array} copy four values a pixel @param {number} w @param {number} h */
export function mosaicOfCopy(copy, w, h) {
  const out = new Uint16Array((w * h + 1) & ~1);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) out[p] = copy[p * 4 + xtransAt(x, y)];
  return out;
}
/** The noise of the copy's pixels, colour by colour, from the sensor's: the mean of n sites has an nth of the variance.
 * @param {{ a: number[], b: number[], floor?: number[] }} told the sensor's (variance a · x + b of a site at x, of white 1; `floor`: noise-fit.js `noiseFloor`) */
export const smallNoise = (told) => { const of = (/** @type {number[]} */ l) => l.slice(0, 3).map((v, c) => v / SITES[c]); return { a: of(told.a), b: of(told.b), ...(told.floor ? { floor: of(told.floor) } : {}) }; };
/** The blocks of a w × h picture, a network window's core each, the nearest the middle first. @param {number} w @param {number} h @param {number} [core] @returns {Rect[]} */
export function smallBlocks(w, h, core = STARFISH_CORE) {
  const out = /** @type {Rect[]} */ ([]);
  for (let y = 0; y < h; y += core) for (let x = 0; x < w; x += core) out.push({ x, y, w: Math.min(core, w - x), h: Math.min(core, h - y) });
  const d = (/** @type {Rect} */ r) => Math.hypot(r.x + r.w / 2 - w / 2, r.y + r.h / 2 - h / 2);
  return out.sort((p, q) => d(p) - d(q));
}
const nameOf = (/** @type {Rect} */ b) => `${b.x},${b.y}`;

/** One block of Anvil's answer settled into the copy: each colour moved back to within K spreads of what the copy
 * measured, and what was taken from the pixel's brightness written to `z` (1 to 255, 128 none). A pixel the decoder
 * marked clipped keeps its measurement. Pure: the same block and copy give the same result on any device.
 * @param {Uint16Array} copy the copy, four values a pixel, changed in place over `b` @param {number} w its width
 * @param {Rect} b the block @param {Uint32Array} net Anvil's block, two words a pixel (r | g << 16, b | …), rows of `b.w`
 * @param {Uint8Array} z a byte a pixel @param {{ a: number[], b: number[] }} noise the copy's (smallNoise)
 * @param {[number, number]} unit the spread `z` is counted in @param {number[]} wb the camera's white balance (red, green, blue) */
export function settle(copy, w, b, net, z, noise, unit, wb) {
  const g1 = wb?.[1] || 1, gr = (wb?.[0] || g1) / g1, gb = (wb?.[2] || g1) / g1, Q = 65535;
  const ka = noise.a.map((v) => v * Q), kb = noise.b.map((v) => v * Q * Q), ua = unit[0] * Q, ub = unit[1] * Q * Q;
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x, i = (y * w + x) * 4, j = (y - b.y) * b.w * 2; x < b.x + b.w; x++, i += 4, j += 2) {
      if (copy[i + 3] & 7) { z[y * w + x] = 128; continue; }
      const n0 = net[j], n1 = net[j + 1], m0 = copy[i], m1 = copy[i + 1], m2 = copy[i + 2];
      const a0 = n0 & 0xffff, a1 = n0 >>> 16, a2 = n1 & 0xffff;
      const t0 = K * Math.sqrt(Math.max(a0 * ka[0] + kb[0], 0)), t1 = K * Math.sqrt(Math.max(a1 * ka[1] + kb[1], 0)), t2 = K * Math.sqrt(Math.max(a2 * ka[2] + kb[2], 0));
      const d0 = m0 - a0, d1 = m1 - a1, d2 = m2 - a2;
      const c0 = a0 + (d0 > t0 ? d0 - t0 : d0 < -t0 ? d0 + t0 : 0), c1 = a1 + (d1 > t1 ? d1 - t1 : d1 < -t1 ? d1 + t1 : 0), c2 = a2 + (d2 > t2 ? d2 - t2 : d2 < -t2 ? d2 + t2 : 0);
      const lumM = 0.25 * gr * m0 + 0.5 * m1 + 0.25 * gb * m2, lumC = 0.25 * gr * c0 + 0.5 * c1 + 0.25 * gb * c2;
      const sl = Math.sqrt(Math.max(lumC * ua + ub, 1e-9)), s = Math.max(-3, Math.min(3, (lumM - lumC) / sl));
      copy[i] = Math.round(c0); copy[i + 1] = Math.round(c1); copy[i + 2] = Math.round(c2);
      z[y * w + x] = Math.round(s * 42 + 128);
    }
  }
}

/** Whether the small picture is made at all: the Photos app says so (app/session/graph.js); every test's default is not. */
let on = false;
/** @param {boolean} v */ export const smallOn = (v) => { on = !!v; };

/** The record goes with the copy it was made in, not with the photo's open: a copy handed to a later open of the photo
 * partly cleaned is carried on from where it stood, never laid on the pattern again as if it were the decoder's.
 * @type {WeakMap<Uint16Array, Small>} */
const records = new WeakMap();
/** A photo's small picture as it stands, or null: taken from the kept copy's bytes where the photo opened from a
 * whole one. @param {string} id @returns {Small | null} */
export function smallOf(id) {
  const side = /** @type {any} */ (sideOf(id));
  if (side.small) return side.small;
  const g = side.source?.kept?.grain, copy = side.source?.kept?.l1 || side.bin;
  if (g?.z) side.small = /** @type {Small} */ ({ z: g.z, unit: [g.a, g.b], noise: null, mosaic: null, copy: null, done: new Set(), rev: 1, complete: true, off: false, w: 0, h: 0 });
  else if (copy && records.has(copy)) side.small = records.get(copy);
  return side.small || null;
}
/** What the copy's key says of it (proxy.js): how many blocks have landed, and the grain Noise puts back; null while
 * the copy is the decoder's alone. @param {any} edit @param {Ctx} ctx */
export function smallKey(edit, ctx) {
  const S = smallOf(ctx.photo.id);
  if (!S || !S.rev) return null;
  const g = grainOf(sensorArgs(edit).dial);
  return [S.rev, g.keep, g.quiet];
}
/** Whether a photo's copy is to be made by Anvil (and so is kept only once it is): an X-Trans raw, the app's switch on,
 * not yet whole. @param {Ctx} ctx */
export function smallWanted(ctx) {
  const meta = ctx.photo.meta, id = String(ctx.photo.id), side = sideOf(id), kind = side.source?.kind;
  if (!on || id.startsWith('export:') || !meta.xtrans || meta.picture || kind === 'stack' || kind === 'jpeg') return false;
  if (sceneProducer('best', ctx) !== 'starfish') return false;
  const S = smallOf(id);
  return !(S && (S.complete || S.off));
}
/** The copy every reader holds (proxy.js `level1`). @param {string} id @param {Record<string, any>} meta */
const copyOf = (id, meta) => { const side = sideOf(id); return side.source.kept?.l1 || side.bin || meta.copy?.proxy || null; };

/** The blocks of the small picture still to be made, for the pass that makes them (fill.js), the middle first; none
 * where it is not wanted, and while the network goes gentler after a reset. The mosaic is laid here, once, from the
 * copy as the decoder made it. @param {Ctx} ctx at L1 */
export async function smallToMake(ctx) {
  const none = { node: 'small', key: '', blocks: /** @type {Rect[]} */ ([]) };
  if (!smallWanted(ctx)) return none;
  // after a reset it waits as the network's own pass does (scene.js `blocksToMake`); blamed for one itself it is tried
  // again once the while has gone by, in smaller pieces (gentle.js: never left off)
  if (gentler('starfish') > 0 || gentler('detail') > 0 || waitIn('small') > 0) return none;
  const id = ctx.photo.id, meta = ctx.photo.meta, side = /** @type {any} */ (sideOf(id));
  if (!sideOf(id).told) await decoded(id).catch(() => null);   // (the sensor's noise is read from its pixels, once: the pass that follows wants them anyway)
  const copy = copyOf(id, meta), w = Math.ceil(meta.width / 3), h = Math.ceil(meta.height / 3);
  if (!copy || copy.length !== w * h * 4) return none;
  let S = smallOf(id);
  if (!S) {
    const told = sideOf(id).told || noiseAt(meta.iso || 100);
    S = /** @type {Small} */ ({ z: new Uint8Array((w * h + 3) & ~3), unit: [told.a[1] / SITES[1], told.b[1] / SITES[1]], noise: smallNoise(told), mosaic: mosaicOfCopy(copy, w, h), copy, done: new Set(), rev: 0, complete: false, off: false, w, h });
    side.small = S; records.set(copy, S);
  }
  const s = /** @type {Small} */ (S);
  return { node: 'small', key: String(id), blocks: smallBlocks(w, h).filter((b) => !s.done.has(nameOf(b))) };
}

/** How a photo's small picture stands (the self-test, the reports): blocks landed, and whether it is whole; null where
 * none is made. @param {string} id */
smallToMake.state = (id) => { const S = smallOf(id); return S ? { blocks: S.done.size, complete: S.complete, off: S.off } : null; };

/** The network on the laid mosaic, held between a photo's blocks and let go a little after the last.
 * @type {{ device: GPUDevice, of: Small, buf: GPUBuffer, net: Awaited<ReturnType<typeof network>>, timer: any } | null} */
let held = null;
function drop() {
  const h = held; held = null;
  if (!h) return;
  clearTimeout(h.timer);
  try { h.net.destroy(); } catch { /* a lost device's */ }
  try { h.buf.destroy(); } catch { /* a lost device's */ }
}
/** The small picture is not made for this copy on this page: the copy, untouched so far, is kept as the decoder's, so
 * the photo still opens from it next time (a copy some blocks have landed in is not kept: it is neither). @param {string} id @param {Small} S */
function giveUp(id, S) {
  S.off = true; S.mosaic = null;
  if (!S.rev && S.copy && !sideOf(id).source.kept?.l1) { try { sideOf(id).source.onCopy?.(S.copy); } catch (e) { console.error(e); } }
}
/** Before its first block: Supercell's answer is held to the noise it was told, and its grain counted in it (noise-fit.js
 * `toldNoise`), and the copy is kept as that release's. Anvil's stay as they were laid. @param {Small} S @param {string} name the network that runs */
export function madeBy(S, name) {
  if (!S.noise || !/^Supercell/.test(name)) return;
  S.by = superId(); S.noise = toldNoise(S.noise, true); S.unit = [S.noise.a[1], S.noise.b[1]];
}
/** @param {Job} job @param {Small} S */
async function runner(job, S) {
  const device = /** @type {GPUDevice} */ (job.device), id = String(job.ctx.photo.id), meta = job.meta;
  if (held && held.device === device && held.of === S) { clearTimeout(held.timer); held.timer = null; return held; }
  drop();
  const m = /** @type {Uint16Array} */ (S.mosaic);
  const buf = device.createBuffer({ size: m.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buf, 0, m.buffer, m.byteOffset, m.byteLength);
  // the copy's values are of white already (0 to 65535, the black level taken off); no lens table: a third of a pixel at most here
  const info = { phase: [0, 0], black: 0, white: 65535, wb: meta.wb, iso: meta.iso || 100, noise: S.noise, fringe: null, xd: 0 };
  let net;
  try { net = await network(device, { buffer: buf, width: S.w, height: S.h }, info, STARFISH_CORE, STARFISH_CORE); }
  catch (e) {
    buf.destroy();
    const name = /** @type {any} */ (e)?.name;
    if (name === 'AbortError' || name === 'DeviceLost') throw e;
    S.fails = (S.fails || 0) + 1; if (S.fails >= 3) giveUp(id, S);   // (three times it would not start on this copy: the copy stays the decoder's)
    throw new Degrade(`Anvil: ${String(/** @type {any} */ (e)?.message || e)}`, 'full');
  }
  if (!S.rev) madeBy(S, net.modelName);
  if (!net.isV4 || net.core !== STARFISH_CORE) { net.destroy(); buf.destroy(); giveUp(id, S); throw new Degrade('Anvil is not the network here', 'full'); }
  held = { device, of: S, buf, net, timer: null };
  return held;
}

/** One block: Anvil over its window of the laid mosaic, read back, settled into the copy. @param {Job} job */
async function block(job) {
  const id = job.ctx.photo.id, side = /** @type {any} */ (sideOf(id)), S = /** @type {Small | null} */ (side.small), b = job.rect;
  const copy = S?.copy;
  if (!S || S.complete || !S.mosaic || !S.noise || !copy || S.done.has(nameOf(b))) return;
  const device = /** @type {GPUDevice} */ (job.device), ended = mark('small');
  let h = /** @type {typeof held} */ (null);
  try {
    h = await runner(job, S);
    const ok = await h.net.pace(b.x, b.y, b.w, b.h, null, 1, 0, 0, { turn: () => job.turn(), busy: () => job.wanted(), stop: () => !job.alive(), aim: Math.max(SLICE_MS, 20) * share('small'), xd: 0 });
    if (!ok) { await job.turn(); throw Object.assign(new Error('the small picture: stopped'), { name: 'AbortError' }); }   // (stopped: the turn says why, Cancelled or DeviceLost)
    const size = b.w * b.h * 8, read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const out = h.net.out;
      await job.submit((enc) => enc.copyBufferToBuffer(out, 0, read, 0, size));
      await read.mapAsync(GPUMapMode.READ);
      const net = new Uint32Array(read.getMappedRange().slice(0));
      read.unmap();
      if (side.small !== S || !job.alive()) return;
      settle(copy, S.w, b, net, S.z, S.noise, S.unit, job.meta.wb);
    } finally { read.destroy(); }
    S.done.add(nameOf(b)); S.rev++;
    if (S.done.size >= smallBlocks(S.w, S.h).length) {
      S.complete = true; S.mosaic = null; drop(); h = null;
      try { side.source.onCopy?.(copy, { z: S.z, a: S.unit[0], b: S.unit[1], ...(S.by ? { by: S.by } : {}) }); } catch (e) { console.error(e); }   // kept in place of the plain copy (copy-kept.js)
    }
  } finally {
    ended();
    const e = h;
    if (e && held === e) { e.timer = setTimeout(() => { if (held === e) drop(); }, 4000); /** @type {any} */ (e.timer)?.unref?.(); }
  }
}

/** The node: one block of the small picture for each rectangle it is asked (fill.js asks `smallToMake`'s). Nothing is
 * read from it: what it makes is the copy itself, which proxy.js takes up again as its key moves. */
export const SMALL = registerNode({
  id: 'small', domain: 'sensor', cache: null, cost: 'D', words: 2, precision: 'packed',
  keyFields: () => ({ small: 1 }),
  services: { small: smallToMake },
  reserve: () => NET_BYTES, fallback: 'full', note: 'Cleaning the small picture',
  run: block,
});
