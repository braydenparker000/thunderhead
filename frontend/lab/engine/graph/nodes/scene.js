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
import { budget } from '../budget.js';
import { registerNode } from '../node.js';
import { sensorOrigin, STARFISH_CORE } from '../grid.js';
import { hashOf } from '../keys.js';
import { Degrade } from '../eval.js';
import { demosaicer } from '../../demosaic.js';
import { denoiser } from '../../denoise.js';
import { WAVE_REACH } from '../../denoise-wave.js';
import { demosaicer as network } from '../../neural.js';
import { APEX_V4_DEPLOYED } from '../../net-v4-bridge.js';
import { SLICE_MS } from '../../net-pace.js';
import { clipBlend } from '../../net-clip.js';
import { upload as uploadPicture, copier as pictureCopier } from '../../picture.js';
import { doing } from '../../work.js';
import { calmIn, level as gentler, share, went } from '../../gentle.js';
import { compiledModelName, probeModelName } from '../../neural.js';
import { SUPERCELL } from '../../net-super-pin.js';
import { asked, copyRect, decoded, detailNoise, fringe, grow, mosaicOf, overlap, sceneProducer, sensorArgs, sideOf, spotsOf, ttaOf } from './sensor-photo.js';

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

/** The noise reduction the full tier gives the standard demosaic (detail.js `detailOf` and `run`, Starfish off), or null:
 * what the standard's pixels handed over to Starfish's block are given (net-clip.js). @param {any} edit @param {Record<string, any>} meta */
export function standardNoise(edit, meta) {
  const a = sensorArgs(edit);
  return a.luma > 0 || a.color > 0 ? { luma: a.luma, color: a.color, wave: { detail: a.noiseDetail, contrast: a.noiseContrast, wb: meta.wb?.slice(0, 3) || null } } : null;
}
/** The network's own fields (what its block depends on before the hand-over, including CA fringe, retouch spots & Apex V4/V3 model tag). @param {any} edit @param {Ctx} ctx @param {Float32Array | null} [spots] */
const netFields = (edit, ctx, spots = spotsOf(edit, ctx)) => {
  const a = sensorArgs(edit);
  return { asked: asked(a.dial, ctx.photo.meta), z: 1, xd: a.xd, tta: ttaOf(ctx), room: 1, fringe: !!fringe(ctx.photo.meta), spots: spots ? hashOf(Array.from(spots)) : null, ...(superActive ? { v5: SUPERCELL.release } : v4Active ? { v4: 2 } : v3Active ? { v3: 2 } : {}) };
};
/** The key fields (everything the scene's pixels depend on besides the photo, the producer and the variant). @param {any} edit @param {Ctx} ctx */
export function sceneFields(edit, ctx) {
  const p = sceneProducer(ctx.tier, ctx), meta = ctx.photo.meta, spots = spotsOf(edit, ctx);
  if (p === 'picture') return { picture: 1, spots: spots ? hashOf(Array.from(spots)) : null };
  const base = { highlight: meta.opposed === false ? 'off' : 'opposed', fringe: !!fringe(meta), spots: spots ? hashOf(Array.from(spots)) : null };
  return p === 'starfish' ? { ...base, ...netFields(edit, ctx, spots), hand: v4Active ? 0 : v3Active ? 3 : 2, nr: standardNoise(edit, meta) } : base;   // (hand: 2 = Starfish clip+SNR, 3 = V3 clip-only, 0 = Anvil V4 native)
}

/** What a demosaic is told of the photo (full.js `info`). @param {Record<string, any>} meta @param {string} producer @param {string} id @param {number} [xd] */
const infoOf = (meta, producer, id, xd = 0) => ({ phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma || null, opposed: meta.opposed !== false,
  quick: producer === 'classic1', iso: meta.iso || 100, noise: sideOf(id).told, fringe: fringe(meta), xd });

// ── picture (JPEG/PNG RGB source) ─────────────────────────────────────────────────────────────────────────────────────

/** Linearizes a rectangle of an RGB picture (`picture.js`) into packed scene words, applying retouch spots at L0. @param {Job} job */
async function pictureScene(job) {
  const device = /** @type {GPUDevice} */ (job.device), id = job.ctx.photo.id, side = sideOf(id), meta = job.meta;
  if (!side.picTex || side.picTex.device !== device) {
    if (side.picTex) { try { side.picTex.tex.destroy(); } catch {} side.picTex = null; }
    const pic = side.picture || (await decoded(id)).picture;
    if (!pic) throw new Error('the picture pixels are gone');
    side.picTex = { device, tex: uploadPicture(device, pic, meta.width, meta.height, meta.colorSpace || 'srgb') };
  }
  const spots = spotsOf(job.edit, job.ctx), cp = await pictureCopier(device, side.picTex.tex, job.rect.w, job.rect.h);
  try {
    await job.submit((enc) => {
      cp.run(enc, job.rect.x, job.rect.y, job.rect.w, job.rect.h, spots);
      copyRect(enc, cp.out, job.rect, job.out, job.rect);
    });
  } finally { cp.destroy(); }
}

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

/** Blocks made lately (LRU), by photo, fields and place: holds a whole 2×2 corner straddle (4 blocks on 4 GB, 6 blocks on
 * 8 GB = 44 MB) so panning or straddling a block seam never evicts a block before the viewport finishes or re-runs clipped()
 * classic demosaic. Drops immediately on hard memory pressure via the budget shrinker. */
const memo = /** @type {Map<string, { buffer: GPUBuffer, rect: Rect, device: GPUDevice }>} */ (new Map());
const made = /** @type {Map<string, { buffer: GPUBuffer, rect: Rect, device: GPUDevice, isV4?: boolean, isV3?: boolean }>} */ (new Map());
/** Single cached neural demosaicer runner reused across sequential export/pan blocks (avoids 54x GPU alloc/destroy churn). */
let heldNet = /** @type {{ device: GPUDevice, mosaicBuf: GPUBuffer, sig: string, maxW: number, maxH: number, net: Awaited<ReturnType<typeof network>>, timer: any, busy: boolean } | null} */ (null);
const deferDestroy = (/** @type {GPUDevice} */ device, /** @type {GPUBuffer} */ buffer) => {
  try { void device.queue.onSubmittedWorkDone().finally(() => buffer.destroy()); }
  catch { buffer.destroy(); }
};
function dropHeldNet() {
  if (!heldNet) return;
  if (heldNet.timer) { clearTimeout(heldNet.timer); heldNet.timer = null; }
  const old = heldNet; heldNet = null;
  if (!old.busy) old.net.destroy();
}
const memoCap = () => (budget().limit >= 900 * MB ? 6 : 4);
let shrinkBound = false;
const bindShrink = () => {
  if (shrinkBound) return;
  shrinkBound = true;
  budget().shrinker('scratch', (_bytes, _why, hard) => {
    if (heldNet && !heldNet.busy) dropHeldNet();
    if (hard) forgetBlocks();
    return 0;   // memo/made/heldNet live outside the pool ledger: never short-circuit budgeted pool eviction
  });
};
/** Looks up a block for `device` and refreshes its LRU recency on hit.
 * @template {{ buffer: GPUBuffer, rect: Rect, device: GPUDevice }} T
 * @param {Map<string, T>} m @param {string} key @param {GPUDevice} device @returns {T | null} */
function touch(m, key, device) {
  const v = m.get(key);
  if (!v || v.device !== device) return null;
  m.delete(key); m.set(key, v);
  return v;
}
// Which network this phone runs. A block's key names it (`netFields`), and the hand-over to the standard demosaic
// depends on it (`makeBlock`), so it must be the one that RAN, not the one that was shipped: until 2026-12-10 the
// shipped manifest alone decided, and on a phone where Anvil did not compile, V3's blocks were kept under Anvil's name
// and read back with no hand-over. Known for sure once a network has compiled on this page (`noteModel`); before
// that, what compiled on this release before, else the shipped manifests (neural.js `probeModelName`).
// (`superActive`: the one in Anvil's place is Supercell, whose blocks are named by its release)
let v4Active = APEX_V4_DEPLOYED, superActive = false, v3Active = !APEX_V4_DEPLOYED, modelChecked = false;
const setModel = (/** @type {string} */ name) => { superActive = /^Supercell/.test(name); v4Active = superActive || /^Anvil/.test(name); v3Active = name === 'V3'; };
const probeModel = async () => {
  if (modelChecked) return;
  const name = compiledModelName() || (await probeModelName().catch(() => ''));
  if (modelChecked) return;   // (a network compiled meanwhile: `noteModel` has said)
  modelChecked = true;
  if (name) setModel(name);
};
/** A network compiled on this page: it is the one that runs here. @param {{ isV4?: boolean, isV3?: boolean, modelName?: string }} n */
const noteModel = (n) => { v4Active = !!n.isV4; superActive = v4Active && /^Supercell/.test(n.modelName || ''); v3Active = !!n.isV3; modelChecked = true; };
/** Tests: forget which network runs (another build's page, as it were). */
export const forgetModel = () => { v4Active = APEX_V4_DEPLOYED; superActive = false; v3Active = !APEX_V4_DEPLOYED; modelChecked = false; };
/** Where the network's own blocks are kept past the held LRU (the Photos app's: block-store.js, files on the phone and
 * nowhere else): a block made once for a photo and a Noise reduction is read back, not made again, by a later view of it,
 * another day's, and the export. Null (the default, every test's): nothing is kept. Never an Ultra export's blocks.
 * `has`: whether a block is there, without reading it; `cap`: the bytes the store holds at most.
 * @type {{ get: (key: string) => Promise<ArrayBuffer | null>, put: (key: string, bytes: Uint8Array) => Promise<void>, has?: (key: string) => Promise<boolean>, cap?: number } | null} */
let kept = null;
/** @param {typeof kept} store */ export const keepBlocks = (store) => { kept = store; };
/** An Ultra export's blocks, held as bytes while the export runs (never kept on the phone: only that export reads an
 * Ultra block). An export asks for the picture in rows of pieces, and a piece overlaps the row of blocks below it by a
 * few sensor pixels (blocks start at the sensor's pattern, pieces at the picture's corner, and the lens pass moves
 * them): the row below is made for the piece above and wanted again, whole, one row later. The six blocks the GPU holds
 * (`made`) are long gone by then, so the network made each block twice: the phone's reports of 2026-12-10 show 90 runs
 * for 54 blocks at four seconds each. Held here, the blocks highest up the picture go first (an export never goes back
 * up), a row and a little more at most, and all of it once no export has asked for a while. Not on a phone with the
 * small budget: a row is about 100 MB of the page's memory. */
const ultraRow = /** @type {Map<string, { bytes: Uint8Array, bi: number, bj: number }>} */ (new Map());
let ultraTimer = /** @type {any} */ (null);
const ULTRA_IDLE_MS = 30_000;
const ultraCap = (/** @type {Record<string, any>} */ meta) => (budget().limit >= 900 * MB ? Math.ceil((meta.width || 0) / STARFISH_CORE) + 5 : 0);
function ultraTouch() {
  clearTimeout(ultraTimer);
  ultraTimer = setTimeout(() => ultraRow.clear(), ULTRA_IDLE_MS);
  ultraTimer?.unref?.();
}
/** @param {string} key @param {Uint8Array} bytes @param {number} bi @param {number} bj @param {Record<string, any>} meta */
function ultraPut(key, bytes, bi, bj, meta) {
  const cap = ultraCap(meta);
  if (!cap) return;
  ultraRow.set(key, { bytes, bi, bj });
  while (ultraRow.size > cap) {
    let first = '', at = /** @type {{ bi: number, bj: number } | null} */ (null);
    for (const [k, v] of ultraRow) if (!at || v.bj < at.bj || (v.bj === at.bj && v.bi < at.bi)) { first = k; at = v; }
    ultraRow.delete(first);
  }
  ultraTouch();
}
/** A kept block, as `made` holds one; null where there is none (or it is not this block's size): the phone's store, or
 * for an Ultra export the export's own row (`ultraRow`). @param {Job} job @param {Rect} b @param {string} key */
async function keptBlock(job, b, key) {
  const ultra = ttaOf(job.ctx) > 1;
  if (ultra ? !ultraRow.has(key) : !kept) return null;
  await probeModel();
  const device = /** @type {GPUDevice} */ (job.device);
  let bytes = /** @type {ArrayBuffer | Uint8Array | null} */ (null);
  if (ultra) { bytes = ultraRow.get(key)?.bytes || null; ultraTouch(); }
  else bytes = await /** @type {NonNullable<typeof kept>} */ (kept).get(key).catch(() => null);
  if (!bytes || bytes.byteLength !== b.w * b.h * 8 || !job.alive()) return null;
  const buffer = device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buffer, 0, /** @type {any} */ (bytes));
  return hold(made, key, { buffer, rect: b, device, isV4: v4Active, isV3: v3Active });
}
/** Holds a block in an LRU memo, the least-recently-used let go past memoCap(), any of another device's at once.
 * @template {{ buffer: GPUBuffer, rect: Rect, device: GPUDevice }} T
 * @param {Map<string, T>} m @param {string} key @param {T} v @returns {T} */
function hold(m, key, v) {
  bindShrink();
  for (const [k, o] of m) if (o.device !== v.device) { deferDestroy(o.device, o.buffer); m.delete(k); }
  const old = m.get(key);
  if (old) { deferDestroy(old.device, old.buffer); m.delete(key); }
  const cap = memoCap();
  while (m.size >= cap) { const [k, o] = /** @type {[string, any]} */ (m.entries().next().value); deferDestroy(o.device, o.buffer); m.delete(k); }
  m.set(key, v);
  return v;
}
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
/** Whose blocks these are: the photo's own name. An export opens the photo a second time under `export:<id>` (the Photos
 * app's export/deps.js), and until 2026-12-12 its blocks were filed under that name: an export never found the blocks the
 * editor had made (the phone's reports: all 54 of a 40 MP photo run again, 60 s of an 88 s export), nor the editor an export's. */
const ownerOf = (/** @type {Ctx} */ ctx) => String(ctx.photo.id).replace(/^export:/, '');
const madeKey = (/** @type {Ctx} */ ctx, /** @type {number} */ bi, /** @type {number} */ bj) => `${ownerOf(ctx)}|${hashOf(netFields(ctx.edit, ctx))}|${bi},${bj}`;
/** Forgets the held blocks and any cached neural runner (a photo closed, a lost device, a test). */
export const forgetBlocks = () => { dropHeldNet(); ultraRow.clear(); for (const m of [memo, made]) { for (const v of m.values()) deferDestroy(v.device, v.buffer); m.clear(); } };

/** Acquires the cached neural demosaicer runner for `(device, mosaic.buffer, infoSig, minW, minH)`, creating one if needed.
 * @param {Job} job @param {number} minW @param {number} minH */
async function acquireNet(job, minW, minH) {
  const device = /** @type {GPUDevice} */ (job.device), mosaic = mosaicOf(job), meta = job.meta, sArgs = sensorArgs(job.edit);
  const info = infoOf(meta, 'starfish', job.ctx.photo.id, sArgs.xd);
  const sig = hashOf([job.ctx.photo.id, info.phase, info.black, info.white, info.wb, info.iso, info.noise, !!info.fringe]);
  if (heldNet && !heldNet.busy && heldNet.device === device && heldNet.mosaicBuf === mosaic.buffer && heldNet.sig === sig && heldNet.maxW >= minW && heldNet.maxH >= minH) {
    if (heldNet.timer) { clearTimeout(heldNet.timer); heldNet.timer = null; }
    heldNet.busy = true;
    return { net: heldNet.net, owned: false, entry: heldNet };
  }
  const canHold = !heldNet || !heldNet.busy;
  if (canHold && heldNet) dropHeldNet();
  const allocW = canHold ? Math.max(minW, Math.min(STARFISH_CORE, meta.width || minW)) : minW;
  const allocH = canHold ? Math.max(minH, Math.min(STARFISH_CORE, meta.height || minH)) : minH;
  let net;
  try { net = await network(device, mosaic, info, allocW, allocH); }
  catch (e) { if (/** @type {any} */ (e)?.name === 'AbortError') throw e; throw new Degrade(`Anvil: ${String(/** @type {any} */ (e)?.message || e)}`, 'full'); }
  if (!canHold) return { net, owned: true, entry: null };
  bindShrink();
  const entry = { device, mosaicBuf: mosaic.buffer, sig, maxW: allocW, maxH: allocH, net, timer: null, busy: true };
  heldNet = entry;
  return { net, owned: false, entry };
}
/** Releases an acquired neural runner, keeping it warm for 4 s so back-to-back export/pan blocks pay zero alloc cost.
 * @param {Awaited<ReturnType<typeof acquireNet>> | null} h */
function releaseNet(h) {
  if (!h) return;
  if (h.owned) { h.net.destroy(); return; }
  const e = h.entry;
  if (!e) return;
  e.busy = false;
  if (heldNet !== e) { e.net.destroy(); return; }
  e.timer = setTimeout(() => { if (heldNet === e && !e.busy) { e.net.destroy(); heldNet = null; } }, 4000);
  /** @type {any} */ (e.timer)?.unref?.();
}

/** Runs one block on an open network demosaicer instance (unpaced single-submit during 1x export on healthy GPUs,
 * paced via zero-GPU `job.turn()` during interactive viewing), and holds its result in `made`. The block is also read
 * back for whatever reads it later: the phone's store (a later view, another day's, the next row of an export's pieces),
 * or, for an Ultra export, that export's own row (`ultraRow`).
 *
 * An export's blocks ARE kept (2026-12-10). For a week they were not ("export-kept.js already persists finished bands"),
 * but the kept bands are the finished picture, not the network's blocks, and an export wants each row of blocks twice
 * (see `ultraRow`): the phone's reports show 118 network runs for a 54-block picture, a 52 s export become 157 s.
 * @param {Job} job @param {Awaited<ReturnType<typeof network>>} n @param {Rect} b @param {number} bi @param {number} bj */
async function runNetBlock(job, n, b, bi, bj) {
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta, sArgs = sensorArgs(job.edit);
  const spots = spotsOf(job.edit, job.ctx), [smooth, keep, quiet] = asked(sArgs.dial, meta), tta = ttaOf(job.ctx);
  noteModel(n);
  const key = madeKey(job.ctx, bi, bj);   // (made once the network that runs is known: the key names it)
  const exporting = job.purpose === 'export';
  if (tta > 1) await n.runExport(b.x, b.y, b.w, b.h, spots, smooth, keep, quiet, tta, { signal: job.signal, all: true, xd: sArgs.xd });   // (an Ultra export: one symmetric view a submission; all four in every block, `all`: a block of two views beside one of four is a seam, net-tta.js)
  else if (exporting && share('starfish') >= 1) {
    await job.turn();
    await n.runExport(b.x, b.y, b.w, b.h, spots, smooth, keep, quiet, 1, { signal: job.signal, xd: sArgs.xd });
  } else {
    const ok = await n.pace(b.x, b.y, b.w, b.h, spots, smooth, keep, quiet, { turn: () => job.turn(), busy: () => job.wanted(), stop: () => !job.alive(), aim: Math.max(SLICE_MS, 20) * share('starfish'), xd: sArgs.xd });
    if (!ok) await job.turn();   // (stopped: the turn says why, Cancelled or DeviceLost)
  }
  const size = b.w * b.h * 8;
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const store = tta > 1 ? null : kept, row = tta > 1 && exporting && ultraCap(meta) > 0;
  const copy = store || row ? device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) : null;
  try { await job.submit((enc) => { enc.copyBufferToBuffer(n.out, 0, buffer, 0, size); if (copy) enc.copyBufferToBuffer(n.out, 0, copy, 0, size); }); } catch (e) { buffer.destroy(); copy?.destroy(); throw e; }
  if (copy) {
    const read = copy.mapAsync(GPUMapMode.READ).then(() => {
      const bytes = new Uint8Array(copy.getMappedRange()).slice();
      if (row) ultraPut(key, bytes, bi, bj, meta);
      else void store?.put(key, bytes);   // (the store answers from memory until the file is written: block-store.js `pending`)
    }).catch(() => {}).finally(() => copy.destroy());
    if (exporting) await read;   // an export's next piece asks at once: the block is there by then (a view's is read back behind it)
  }
  went('starfish');
  return hold(made, key, { buffer, rect: b, device, isV4: !!n.isV4, isV3: !!n.isV3 });
}

/** One block made by the network (reusing the cached demosaicer runner). @param {Job} job @param {Rect} b @param {number} bi @param {number} bj */
async function makeNet(job, b, bi, bj) {
  const said = doing('Loading Starfish', job.purpose === 'prefetch');
  let h = /** @type {Awaited<ReturnType<typeof acquireNet>> | null} */ (null);
  try {
    h = await acquireNet(job, b.w, b.h);
    return await runNetBlock(job, h.net, b, bi, bj);
  } finally { releaseNet(h); said(); }
}

/** One block as the scene has it: the network's (made, or held in `made`), the standard demosaic handed over where it must
 * be (net-clip.js: clip-only for V3, clip+SNR for Starfish v0.2, skipped for Anvil V4 which handles native +1 EV synthesis).
 * @param {Job} job @param {Rect} b @param {number} bi @param {number} bj */
async function makeBlock(job, b, bi, bj) {
  if (kept) await probeModel();
  const device = /** @type {GPUDevice} */ (job.device), nk = madeKey(job.ctx, bi, bj);
  const n = touch(made, nk, device) || (await keptBlock(job, b, nk)) || await makeNet(job, b, bi, bj);
  const buffer = device.createBuffer({ size: b.w * b.h * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  try {
    await job.submit((enc) => enc.copyBufferToBuffer(n.buffer, 0, buffer, 0, b.w * b.h * 8));
    if (!n.isV4) await clipped(job, b, buffer, spotsOf(job.edit, job.ctx), !n.isV3);
  } catch (e) { buffer.destroy(); throw e; }
  return hold(memo, memoKey(job.ctx, bi, bj), { buffer, rect: b, device });
}

/** Where a clipped or nearly clipped site is near (or low SNR on Starfish v0.2), classic2 (+ full-tier noise reduction)
 * is run ONLY over the tight bounding box returned by `cb.box()` + reach margin and blended with `ready = true` (no duplicate
 * weight recomputation); a block with no weight runs no demosaic at all.
 * @param {Job} job @param {Rect} b @param {GPUBuffer} buffer the network's block @param {Float32Array | null} spots @param {boolean} [snr] */
async function clipped(job, b, buffer, spots, snr = true) {
  const device = /** @type {GPUDevice} */ (job.device), meta = job.meta;
  const cb = await clipBlend(device, mosaicOf(job), infoOf(meta, 'classic2', job.ctx.photo.id), b, buffer, job.submit, b, { snr });
  try {
    if (!(await cb.wanted())) return;
    const nr = standardNoise(job.edit, meta), r = grow(cb.box() || b, fringeMargin(meta) + (nr ? WAVE_REACH : 0));
    const dm = await demosaicer(device, mosaicOf(job), infoOf(meta, 'classic2', job.ctx.photo.id), r.w, r.h);
    let dn = /** @type {Awaited<ReturnType<typeof denoiser>> | null} */ (null);
    try {
      for (let k = 0; k < dm.parts; k++) await job.submit((enc) => dm.run(enc, r.x, r.y, r.w, r.h, spots, k));
      if (nr) { const D = (dn = await denoiser(device, dm.out)); await job.submit((enc) => D.run(enc, r.w, r.h, detailNoise(meta), nr.luma, nr.color, 0, { x: r.x, y: r.y }, nr.wave)); }
      await job.submit((enc) => cb.mix(enc, dm.out, r, b, true));
    } finally { dm.destroy(); dn?.destroy(); }
  } finally { cb.destroy(); }
}

/** The blocks the job's rectangle touches, each made once (or found held), and its part of each copied out. When multiple
 * blocks miss `made` and OPFS at once (e.g. a 2×2 corner straddle), one shared network demosaicer builds all of them before
 * running `clipped()` hand-over (keeps peak memory inside the single reservation).
 * @param {Job} job */
async function starfish(job) {
  const device = /** @type {GPUDevice} */ (job.device), blocks = blocksOf(job.rect, job.meta);
  if (kept) await probeModel();
  /** @type {{ bi: number, bj: number, rect: Rect, nk: string }[]} */
  const needNet = [];
  for (const { bi, bj, rect: b } of blocks) {
    if (!overlap(b, job.rect) || touch(memo, memoKey(job.ctx, bi, bj), device)) continue;
    const nk = madeKey(job.ctx, bi, bj);
    if (touch(made, nk, device) || (await keptBlock(job, b, nk))) continue;
    needNet.push({ bi, bj, rect: b, nk });
  }
  if (needNet.length > 1 && blocks.length <= memoCap()) {
    const maxW = Math.max(...needNet.map((x) => x.rect.w)), maxH = Math.max(...needNet.map((x) => x.rect.h));
    const said = doing('Loading Starfish', job.purpose === 'prefetch');
    let h = /** @type {Awaited<ReturnType<typeof acquireNet>> | null} */ (null);
    try {
      h = await acquireNet(job, maxW, maxH);
      for (const item of needNet) await runNetBlock(job, h.net, item.rect, item.bi, item.bj);
    } finally { releaseNet(h); said(); }
  }
  for (const { bi, bj, rect: b } of blocks) {
    const part = overlap(b, job.rect);
    if (!part) continue;
    const m = touch(memo, memoKey(job.ctx, bi, bj), device) || await makeBlock(job, b, bi, bj);
    await job.submit((enc) => copyRect(enc, /** @type {any} */ (m).buffer, b, job.out, part));
  }
}

/** The network's blocks over the whole photo still to be made, for the pass that makes them behind everything else
 * (graph/fill.js): each block's part of the frame, the nearest the middle of `at` first, less those the phone already
 * keeps. `key` names what the blocks depend on (the photo, the network, what it is told), so a change of it starts the
 * pass again. None where nothing would be kept (no store: every test's default), for a photo whose blocks the store
 * could not hold, and while the network goes gentler after a reset (gentle.js).
 * @param {Ctx} ctx at L0, tier best @param {Rect | null} [at] an L0 rectangle (the view) */
export async function blocksToMake(ctx, at = null) {
  const meta = ctx.photo.meta, none = { node: 'scene.l0', key: '', blocks: /** @type {Rect[]} */ ([]) }, store = kept;
  if (!store || meta.picture || sceneProducer('best', ctx) !== 'starfish' || ttaOf(ctx) > 1) return none;
  if (gentler('starfish') > 0 || gentler('detail') > 0 || calmIn() > 0) return none;
  if (meta.width * meta.height * 8 > 0.8 * (store.cap ?? Infinity)) return none;
  await probeModel();
  const frame = { x: 0, y: 0, w: meta.width, h: meta.height }, cx = at ? at.x + at.w / 2 : meta.width / 2, cy = at ? at.y + at.h / 2 : meta.height / 2;
  const out = /** @type {{ part: Rect, d: number }[]} */ ([]);
  for (const { bi, bj, rect } of blocksOf(frame, meta)) {
    const part = overlap(rect, frame), key = madeKey(ctx, bi, bj);
    if (!part || (store.has ? await store.has(key) : !!(await store.get(key).catch(() => null)))) continue;
    out.push({ part, d: Math.hypot(rect.x + rect.w / 2 - cx, rect.y + rect.h / 2 - cy) });
  }
  out.sort((a, b) => a.d - b.d);
  return { node: 'scene.l0', key: blocksToMake.key(ctx), blocks: out.map((o) => o.part) };
}

/** What the blocks to make depend on, as `blocksToMake` names it (the network that runs here as far as it is known now). @param {Ctx} ctx */
blocksToMake.key = (ctx) => `${ownerOf(ctx)}|${hashOf(netFields(ctx.edit, ctx))}`;

/** The scene node. */
export const SCENE = registerNode({
  id: 'scene.l0', domain: 'sensor', cache: 'n1', group: 4, cost: 'D', words: 2, precision: 'packed', stage: 'demosaic', variants: { m2: true },
  inputs: (ctx) => (ctx.photo.meta.picture ? [] : [{ id: 'raw', level: 0 }]),
  need: (_rect, ctx) => /** @type {Record<string, 'all'>} */ (ctx.photo.meta.picture ? {} : { raw: 'all' }),
  producer: sceneProducer, keyFields: sceneFields, fallback: 'full', note: 'Loading full detail',
  services: { blocks: blocksToMake },
  reserve: (rect, ctx) => {
    if (ctx.photo.meta.picture) return rect.w * rect.h * 8 + 64 * 1024;
    if (sceneProducer(ctx.tier, ctx) !== 'starfish') { const m = fringeMargin(ctx.photo.meta); return demosaicBytes(rect.w + 2 * m, rect.h + 2 * m); }
    return blocksOf(rect, ctx.photo.meta).every((b) => memo.has(memoKey(ctx, b.bi, b.bj))) ? 0 : STARFISH_BYTES;   // (a block held: nothing to make)
  },
  run: async (job) => {
    if (job.producer === 'picture') return pictureScene(job);
    if (job.producer === 'none') throw new Error('this sensor is not X-Trans: the scene at L0 is not made (the L1 copy is the photo)');
    return job.producer === 'starfish' ? starfish(job) : classic(job);
  },
});
