// @ts-check
// What the sensor nodes (raw.js, scene.js, detail.js, proxy.js) share: a photo's side data, held beside the graph's caches
// (the decoder's answer while it is wanted, the whole-photo noise fit, the kept copy and the hook that keeps a new one),
// the edit's sensor settings read the way the frame reads them (graph/params.js `frameArgs` and `frameBlock`: Sharpening
// amount ÷ 40, Noise × 2.5 and × 4, the Starfish dial as full.js asks it), the scene producer for a tier, and the few
// GPU helpers every node uses (a rectangle copied between surfaces). Everything a node's output depends on is read from
// here through its `keyFields`, so equal keys make equal pixels.
import { phaseOf } from '../../demosaic.js';
import { fringeOf } from '../../lens.js';
import { fitNoise, photoNoise, sensorNoise, noiseFloor } from '../../noise-fit.js';
import { spotRows } from '../../heal.js';
import { geometry } from '../../warp.js';
import { radiusOf } from '../../deconv.js';
import { grainShare } from '../../neural.js';
import { secondEnd, superActive } from '../which-net.js';

/** @typedef {import('../node.js').Ctx} Ctx @typedef {import('../node.js').Job} Job @typedef {import('../grid.js').Rect} Rect
 * @typedef {{ meta: Record<string, any>, width: number, height: number, proxy: Uint16Array | null, mosaic: Uint16Array | null, picture?: ImageBitmap | null, mosaicPromise?: Promise<Uint16Array | null> }} Decoded   the decoder's answer (decode-worker.js)
 * @typedef {{ id?: string, raw?: () => Promise<ArrayBuffer | Blob>, kind?: string, decode?: (buf: ArrayBuffer | Blob) => Promise<Decoded>, decoded?: Decoded,
 *   kept?: { l1?: Uint16Array, grain?: { z: Uint8Array, a: number, b: number } | null, meta?: Record<string, any> }, onCopy?: (copy: Uint16Array, grain?: { z: Uint8Array, a: number, b: number, by?: string } | null) => void }} Source   what openPhoto was given, and the sensor nodes' own hooks (`grain`: the kept copy is Anvil's, small.js):
 *   `decode` the editor's decoder thread (editor/app/decoder.js `decodeFull`; else a thread of our own), `decoded` an answer in hand, `onCopy` told the better copy once made (copy-kept.js keeps it)
 * @typedef {{ source: Source, mosaic: Uint16Array | null, mosaicPending: Promise<Uint16Array | null> | null, picture: ImageBitmap | null, picTex: { device: GPUDevice, tex: GPUTexture } | null, meta: Record<string, any> | null, bin: Uint16Array | null, told: { a: number[], b: number[] } | null, decoding: Promise<Decoded> | null, copyTold?: boolean }} Side   (`copyTold`: the source was told the decoder's copy, proxy.js) */

/** The decoder's version: part of the mosaic's key (§1.2 R1). */
export const DECODER = 1;
const photos = /** @type {Map<string, Side>} */ (new Map());

/** Remembers a photo's source (its open, or a kept copy's reopen that skips the open: copy-kept.js `graphSource`). @param {string} id @param {Source} source */
export function remember(id, source) {
  const s = photos.get(id) || /** @type {Side} */ ({ source, mosaic: null, mosaicPending: null, picture: null, picTex: null, meta: null, bin: null, told: null, decoding: null });
  s.source = { ...s.source, ...source };
  photos.set(id, s);
  return s;
}
/** A photo's side data. @param {string} id */
export const sideOf = (id) => photos.get(id) || remember(id, {});
/** Lets a photo's side data go (its last view closed), releasing any uploaded RGB picture texture and ImageBitmap. @param {string} id */
export const forgetPhoto = (id) => {
  const s = photos.get(id);
  if (s) {
    if (s.picTex) { try { s.picTex.tex.destroy(); } catch {} s.picTex = null; }
    if (s.picture) { try { s.picture.close?.(); } catch {} s.picture = null; }
    photos.delete(id);
  }
};

/** Decodes a photo's RAF, stack, or RGB picture in full (meta, the decoder's copy, the mosaic or ImageBitmap):
 * the editor's thread where the source gives it, else a thread of our own (tests, the self-test page).
 * @param {Source} source @returns {Promise<Decoded>} */
export async function decode(source) {
  if (source.decoded) return source.decoded;
  if (!source.raw) throw new Error('the photo cannot be read again: its source gave no raw()');
  const bytes = await source.raw();
  if (source.decode) {
    const arg = bytes instanceof ArrayBuffer || source.kind === 'jpeg' || source.kind === 'stack' ? bytes : await bytes.arrayBuffer();
    return source.decode(arg);
  }
  const isJpeg = source.kind === 'jpeg';
  const buf = isJpeg ? null : bytes instanceof ArrayBuffer ? bytes : await bytes.arrayBuffer();
  const w = new Worker(new URL('../../decode-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((done, fail) => {
      const out = /** @type {any} */ ({ mosaic: null, picture: null });
      w.onerror = (e) => fail(new Error(e.message));
      w.onmessage = (e) => {
        const d = e.data || {};
        if (d.error) fail(new Error(d.error));
        if (d.picture) { Object.assign(out, { meta: d.meta, width: d.width, height: d.height, proxy: d.proxy, picture: d.picture }); done(out); return; }
        if (d.proxy) { Object.assign(out, { meta: d.meta, width: d.width, height: d.height, proxy: d.proxy }); if (d.meta?.cfaWidth !== 6) done(out); }
        if (d.mosaic) { out.mosaic = d.mosaic; done(out); }
      };
      if (isJpeg) w.postMessage({ picture: bytes instanceof Blob ? bytes : new Blob([bytes]), tag: 'graph' });
      else w.postMessage({ buf, full: true, tag: 'graph' }, [/** @type {ArrayBuffer} */ (buf)]);
    });
  } finally { w.terminate(); }
}
/** The decoder's answer for a photo now, awaiting an in-flight progressive mosaic first and decoding again only when let go. @param {string} id */
export async function decoded(id) {
  const s = sideOf(id);
  if (s.mosaic) return { mosaic: s.mosaic, proxy: s.bin, picture: s.picture };
  if (s.meta?.picture && (s.bin || s.picture)) return { mosaic: null, proxy: s.bin, picture: s.picture };
  if (s.mosaicPending) {
    const m = await s.mosaicPending;
    if (m) {
      if (s.meta && !s.told) s.told = toldOf(s.meta, m);
      return { mosaic: m, proxy: s.bin, picture: s.picture };
    }
  }
  s.decoding ??= decode(s.source).finally(() => { s.decoding = null; });
  const d = await s.decoding;
  s.meta ||= d.meta; s.bin ||= d.proxy;
  if (d.picture && !s.picture) s.picture = d.picture;
  const mosaic = d.mosaic || (d.mosaicPromise ? await d.mosaicPromise : null);
  s.told ||= mosaic ? toldOf(d.meta, mosaic) : null;
  return { mosaic, proxy: s.bin, picture: s.picture };
}

/** The graph's meta from the decoder's: `width`/`height` the sensor's (the graph's L0 frame), the decoder's copy's size as
 * `copyWidth`/`copyHeight` (what warp.js `geometry` calls `width`), the pattern's phase. @param {Decoded} d */
export function metaOf(d) {
  const m = d.meta, phase = phaseOf(m);
  return { ...m, width: m.fullWidth, height: m.fullHeight, copyWidth: d.width, copyHeight: d.height, copy: d.proxy ? { width: d.width, height: d.height, proxy: d.proxy } : null, phase: phase || [0, 0], xtrans: !!phase,
    fringeAligned: !!fringeOf(m.lens, m.fullWidth, m.fullHeight) };   // (red and blue laid on green's places by the demosaic and the network: the L0 warp then leaves them, full.js `bend.run(…, !!info.fringe)`)   // (`copy`: what WP3's warp node fits heal spots on)
}
/** The sensor's noise at this shot, for the network (as full.js has it): the photo's own flat places read once, held within
 * what the sensor can be, else the sensor's own figure. A whole-photo analysis, made once and kept (§1.5 rule 1). @param {Record<string, any>} meta @param {Uint16Array} mosaic */
export function toldOf(meta, mosaic) {
  if (meta.noise) return /** @type {{ a: number[], b: number[] }} */ (meta.noise);
  const W = meta.fullWidth, H = meta.fullHeight, phase = phaseOf(meta) || [0, 0];
  const own = sensorNoise(meta.iso || 100, meta.dr || 100), fit = fitNoise(mosaic, W, H, meta.black, meta.white, phase, 3);
  const n = fit.ok && fit.a > 0.15 * own.a && fit.a < 3 * own.a ? fit : own;
  return { a: [n.a, n.a, n.a], b: [n.b, n.b, n.b], floor: noiseFloor(own) };
}
/** The noise the classic noise reduction is told (denoise n2): the photo's own scale (noise-fit.js `photoNoise`).
 * @param {Record<string, any>} meta */
export const detailNoise = (meta) => photoNoise(meta);
/** The lens's colour fringing on this sensor, undone in the demosaic (lens.js `fringeOf`). @param {Record<string, any>} meta */
export const fringe = (meta) => fringeOf(meta.lens, meta.fullWidth ?? meta.width, meta.fullHeight ?? meta.height);

/** Sharpening's Amount, 0 to 100 (Process 5), as the deconvolution takes it: `amount` its strength (1 at 35, where a
 * photo starts and where it has always been; none at 0; from there to 100 four times as strong) and `wide` how far past
 * its neighbours a pixel may go (deconv.js's halo clamp: as it always was up to 35, five times as wide at 100). Until
 * Process 5 the slider ran to 300 against a clamp that never moved, so 20 and 200 looked alike.
 * @param {number} v @returns {{ amount: number, wide: number }} */
export function sharpOf(v) {
  const s = Math.max(0, Math.min(100, v || 0)), t = Math.max(0, (s - 35) / 65);
  return { amount: s <= 35 ? s / 35 : 1 + 8.25 * t, wide: 1 + 4 * t * t };   // (deconv.js `run` bends an amount over 1: 1 + 8.25 t there is 1 + 3 t in the picture)
}
/** The edit's sensor settings, as the frame block holds them (graph/params.js frameArgs → frameBlock f[96..101]). @param {any} e */
export function sensorArgs(e) {
  const S = e?.detail?.sharpen || {}, N = e?.detail?.noise || {};
  const sharp = sharpOf(S.amount || 0);
  return { amount: sharp.amount, wide: sharp.wide, radius: radiusOf(S.radius ?? 1), detail: (S.detail ?? 25) / 100, luma: 2.5 * ((N.luma || 0) / 100), color: 4 * ((N.color || 0) / 100),
    // Noise (Process 5): how much of the grain Anvil took is left out, 0 none of it (all the photo's grain) to 100 all
    // of it (Anvil alone); none set: where a photo shot at a low ISO starts
    dial: N.starfish ?? 25,
    // denoise n2's Luminance Detail and Contrast, sharpen rl2's Masking, Apex V4 XD Detail, each 0..1
    noiseDetail: (N.detail ?? 50) / 100, noiseContrast: (N.contrast || 0) / 100, masking: (S.masking || 0) / 100,
    xd: Math.max(0, Math.min(1, (N.xd || 0) / 100)), enhance: Math.max(0, Math.min(1, (N.enhance || 0) / 100)) };
}
/** The strength the network runs at for a scene. Anvil: XD Detail as the edit has it. Supercell has no such setting, and
 * runs at one end or the other, never between: the faithful one (0), or, for the drawn layer (`ctx.drawn`, scene.js
 * `DRAWN`), the second one whole (1). So its blocks depend on the photo alone, and Enhance only mixes the two pictures
 * (detail.js). @param {any} edit @param {Ctx} ctx */
export const xdOf = (edit, ctx) => (superActive ? (/** @type {any} */ (ctx).drawn ? 1 : 0) : sensorArgs(edit).xd);
/** What was planned of the drawn layer, by the context a plan is made with. */ const planned = /** @type {WeakMap<object, { edit: any, much: number }>} */ (new WeakMap());
/** Enhance: how much of the drawn layer is mixed into the scene, 0..1; none where the network has no second end or did not
 * make the scene. A plan keeps the answer it was made with (its inputs, its key and its run ask with one context): which
 * network runs is known for sure only once it has compiled, and that may be in the middle of the plan. @param {any} edit @param {Ctx} ctx */
export function drawnOf(edit, ctx) {
  const had = planned.get(ctx);
  if (had && had.edit === edit) return had.much;
  const much = secondEnd && sceneProducer(ctx.tier, ctx) === 'starfish' ? sensorArgs(edit).enhance : 0;
  planned.set(ctx, { edit, much });
  return much;
}
/** What the network is told (smooth, keep, quiet), whatever Noise says: the photo's own noise and no grain put back.
 * The grain it takes is kept beside each pixel (net-v4-bridge.js `place`) and put back by the detail node as Noise asks
 * (`grainOf`), so the blocks depend on the photo alone and moving Noise never runs the network again (until Process 5
 * the dial went into the network and every step of it made the whole view again).
 * @param {number} [_dial] @param {Record<string, any>} [_meta] @returns {[number, number, number]} */
export function asked(_dial, _meta) { return [1, 0, 0]; }
/** The grain put back for a Noise setting: `keep` its share (1 at 0: all of it, the photo as the sensor's noise left
 * it less its colour speckle; 0 at 100: none, Anvil alone), `quiet` how far it is held out of the shadows (not at all
 * at 0, in full from 25). @param {number} dial 0 to 100 @returns {{ keep: number, quiet: number }} */
export function grainOf(dial) {
  const v = Math.max(0, Math.min(100, Number.isFinite(dial) ? dial : 25));
  return { keep: 1 - v / 100, quiet: 8 * Math.min(1, v / 25) };
}
/** Where Noise starts for a photo shot at an ISO: three quarters of the grain kept up to ISO 800, less of it the higher
 * the ISO (neural.js `grainShare`: half of that from ISO 6400), so 25 to 63. @param {number} iso */
export const noiseStartAt = (iso) => Math.round(100 * (1 - 0.75 * grainShare(iso)));

/** The scene's producer at a tier (§1.4): `picture` for RGB JPEGs/PNGs, else preview/full/best for X-Trans RAWs.
 * @param {import('../node.js').Tier} tier @param {Ctx} ctx */
export function sceneProducer(tier, ctx) {
  if (ctx.photo.meta.picture) return 'picture';
  if (ctx.photo.meta.xtrans === false || (!ctx.photo.meta.xtrans && !phaseOf(ctx.photo.meta))) return 'none';
  const forced = ctx.produce?.scene;
  if (forced === 'classic1' || forced === 'classic2' || forced === 'starfish') return forced;
  // the network (Anvil) is the one finished picture at 100 %; the standard demosaics are what shows until its blocks are made
  return tier === 'best' ? 'starfish' : tier === 'full' ? 'classic2' : 'classic1';
}
/** Starfish's symmetric views (net-tta.js): an export's at the Ultra setting only (`produce.tta`: 4), else one. @param {Ctx} ctx */
export const ttaOf = (ctx) => (ctx.purpose === 'export' && /** @type {any} */ (ctx.produce)?.tta === 4 ? 4 : 1);

/** The retouch spots on the sensor (heal.js `spotRows`, placed by the photo's geometry, fitted on the decoder's copy), memoised by edit & geometry. */
const spotMemo = /** @type {WeakMap<object, Map<string, Float32Array | null>>} */ (new WeakMap());
const proxyIds = /** @type {WeakMap<object, number>} */ (new WeakMap());
let nextProxyId = 0;
const proxyIdOf = (/** @type {object} */ p) => { let id = proxyIds.get(p); if (!id) proxyIds.set(p, (id = ++nextProxyId)); return id; };
/** @param {any} edit @param {Ctx} ctx */
export function spotsOf(edit, ctx) {
  const list = edit?.retouch;
  if (!Array.isArray(list) || !list.length) return null;
  const meta = ctx.photo.meta, side = sideOf(ctx.photo.id), proxy = meta.copy?.proxy || side.bin || side.source.kept?.l1 || null;
  if (!proxy) throw new Error('retouch spots need the decoder\'s copy');
  const h = (/** @type {number} */ x) => (x || 0) / 100, o = edit.optics || {};
  const opts = { distortion: h(o.distortion), vignetting: h(o.vignetting), profile: o.profile !== false, ca: o.ca !== false, crop: edit.geometry || null };
  const key = `${ctx.photo.id}|${proxyIdOf(proxy)}|${JSON.stringify([meta.lens || null, opts])}`;
  let byKey = spotMemo.get(list);
  if (byKey?.has(key)) return /** @type {Float32Array | null} */ (byKey.get(key));
  const g = geometry({ ...meta, width: meta.copyWidth, height: meta.copyHeight }, opts);
  const rows = spotRows(list, g, { proxy, width: meta.copyWidth, height: meta.copyHeight });
  if (!byKey) spotMemo.set(list, (byKey = new Map()));
  if (byKey.size >= 8) byKey.delete(/** @type {string} */ (byKey.keys().next().value));
  byKey.set(key, rows);
  return rows;
}

/** Copies `rect` (global place) from one dense run of packed pixels to a surface, row by row (8 bytes a pixel).
 * @param {GPUCommandEncoder} enc @param {GPUBuffer} src @param {Rect} at what `src` holds (its rows `at.w` pixels from byte `off`) @param {import('../cache.js').Surface} dst @param {Rect} rect @param {number} [off] */
export function copyRect(enc, src, at, dst, rect, off = 0) {
  const W = dst.words * 4;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    enc.copyBufferToBuffer(src, off + ((y - at.y) * at.w + (rect.x - at.x)) * W, /** @type {GPUBuffer} */ (dst.store.buffer), dst.offset + ((y - dst.rect.y) * dst.stride + (rect.x - dst.rect.x)) * W, rect.w * W);
  }
}
/** A rectangle grown by `by` each way. @param {Rect} r @param {number} by @returns {Rect} */
export const grow = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
/** The overlap of two rectangles, or null. @param {Rect} a @param {Rect} b */
export function overlap(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x && y1 > y ? { x, y, w: x1 - x, h: y1 - y } : null;
}
/** The mosaic a job reads (raw.js's resident buffer), as demosaic.js and neural.js take it. @param {Job} job */
export const mosaicOf = (job) => ({ buffer: /** @type {GPUBuffer} */ (job.inputs.raw.store.buffer), width: job.meta.width, height: job.meta.height });
