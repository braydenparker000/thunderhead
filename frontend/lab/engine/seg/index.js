// @ts-check
// AI masks (EDITOR-ARCHITECTURE.md WP11): the module the Layers tab looks for (ui/layers/deps.js `seg`) and calls when
// a Subject, Background or Sky layer is added. Open networks (nets.js) find the main subject and the sky in the picture
// as the editor shows it before crop and straightening (so the mask stays glued to the photo, in the engine's mask
// units), in a worker (worker.js: WebGPU, else the CPU); the answer is taken to the photo's own edges (pre.js `guided`)
// and comes back as an r8 raster of at most 2048 on its longer side, which the caller freezes into the document with
// the network that made it and what was asked (layer.js), and rasters.js keeps beside the photo. The networks are
// fetched the first time, after a sheet that says how big and under what licence (sheet.js `prepare`), and kept on the
// phone (files.js). Two qualities (nets.js `TIERS`): the owner's choice, kept on this phone (`setTier`).

import { BEST, DETECT, FACE, LAMA, SAM } from './best.js';
import * as files from './files.js';
import { ALL, FACE_KINDS, label, MAKERS, NETS, PARTS, SUBJECT, TIERS } from './nets.js';

export { attach, drop, forget, hold, load, onLoaded, onMissing, save } from './rasters.js';
export { modelsCard, prepare, tierCard } from './sheet.js';
export { ALL, BEST, FACE_KINDS, label, NETS, PARTS, TIERS };
/** One network: kept here, bytes still to fetch, fetch it, let it go (Settings › Storage's list). */
export const hasNet = files.has,
  missingOf = files.missing,
  dropNet = files.drop,
  bytesOf = files.bytesOf;
/** @param {Net} n @param {{ onProgress?: (d: number, t: number) => void, signal?: AbortSignal }} [o] */
export const downloadNet = (n, o = {}) => files.download({ ...o, nets: [n] });

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array }} Picture
 * @typedef {import('./nets.js').Net | import('./best.js').Best} Net
 * @typedef {{ raster: { width: number, height: number, data: Uint8Array }, model: { id: string, version: string }, label: string, ms: number, way: string, net: Net, fallback: string }} Result
 * `fallback`: '' when the best network the chosen quality has made it; else why a smaller one did (said to the owner). */

/** This phone can make AI masks (a worker that can run modules, and an off-screen canvas for the kept PNGs). */
export const available = () =>
  typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof caches !== 'undefined';

// ---- the quality (nets.js TIERS): the owner's choice for this phone (files.js keeps it) ----
/** The quality chosen on this phone: 'standard' (the default) or 'high'. */
export const tier = files.chosen;
/** Chooses the quality (Settings › Storage, the download sheet). Choosing standard again lets the larger networks go.
 * @param {'standard' | 'high'} t */
export async function setTier(t) {
  if (t === 'standard') stop();
  await files.choose(t);
}
/** Whether this phone can hold a network while the editor holds its own pictures: the larger ones (≈ 380 MB on the GPU
 * at once) want a phone of 6 GB or more (Chrome's `deviceMemory`, which says 8 at most; a browser that does not say is
 * given the benefit of the doubt, and a run that fails for memory falls back in layer.js). @param {Net} n */
export function fits(n) {
  const mem = /** @type {any} */ (navigator).deviceMemory,
    need = 'minMemory' in n ? n.minMemory : n.gpuBytes < 200e6 ? 0 : 6;
  return typeof mem === 'number' ? mem >= need : true;
}

let halfP = /** @type {Promise<boolean> | null} */ (null);
/** Whether this phone's GPU runs half-float shaders (WebGPU's shader-f16, not a software GPU): where BiRefNet's 2.6 GB
 * fits (best.js). A test may say so for its software GPU (`configure({ gpuHalf: true })`). */
export function gpuHalf() {
  if (config.gpuHalf) return Promise.resolve(true);
  if (!halfP) {
    halfP = (async () => {
      try {
        const a = await /** @type {any} */ (navigator).gpu?.requestAdapter();
        const i = a?.info || {};
        return (
          !!a &&
          !a.isFallbackAdapter &&
          !/swiftshader/i.test(`${i.architecture} ${i.vendor} ${i.description}`) &&
          a.features.has('shader-f16')
        );
      } catch {
        return false;
      }
    })();
  }
  return halfP;
}
/** The networks of the chosen quality are on this phone. */
export const ready = () => files.kept(TIERS[tier()]);
/** What a quality's first use downloads, in bytes, and under what licences. @param {'standard' | 'high'} [t] */
export const downloadFor = (t = tier()) => ({
  bytes: files.bytesOf(TIERS[t]),
  nets: TIERS[t].map((n) => ({ what: n.what, bytes: n.bytes, licence: n.licence, notice: n.notice })),
});
/** The standard download (kept for callers that read it as a value). */
export const download = downloadFor('standard');
/** Bytes the networks take on this phone (Settings › Storage). */
export const size = files.size;
/** Lets the networks go (Settings › Storage); masks already made are kept with their photos. */
export async function remove() {
  stop();
  return files.remove();
}
/** Fetches and keeps the chosen quality's networks if they are not here. @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal, tier?: 'standard' | 'high' }} [o] */
export async function ensure(o = {}) {
  const nets = TIERS[o.tier || tier()];
  if (await files.kept(nets)) {
    const b = files.bytesOf(nets);
    o.onProgress?.(b, b);
    return true;
  }
  return files.download({ ...o, nets });
}
/** The network that makes a kind of mask now, and why not a better one ('' when it is the best the quality allows).
 * @param {string} kind subject, background, sky, or a part of people (nets.js PARTS) @param {{ tier?: 'standard' | 'high', model?: string }} [o] `model`: this one
 * (a mask made again from what its item recorded), when it is here @returns {Promise<{ net: Net, fallback: string }>} */
export async function pick(kind, o = {}) {
  const t = o.tier || tier(),
    makers = MAKERS[kind] || [SUBJECT];
  if (o.model) {
    const model = o.model,
      want = ALL.find((n) => label(n) === model || n.id === model.split('@')[0]);
    if (want && (await files.has(want))) return { net: want, fallback: '' };
  }
  let why = '';
  for (const n of makers) {
    if (n.tier === 'high' && t !== 'high' && !(await files.has(n))) continue; // (a best-quality network is used wherever it is kept)
    if (!(await files.has(n))) {
      why ||= `${n.short} is not downloaded`;
      continue;
    }
    if (!fits(n)) {
      why ||= `${n.short} needs more memory than this phone has`;
      continue;
    }
    if ('gpuHalf' in n && n.gpuHalf && !(await gpuHalf())) {
      why ||= `${n.short} needs a GPU that runs half floats`;
      continue;
    }
    return { net: n, fallback: why ? `${why}: made by ${n.short}` : '' };
  }
  return { net: makers[makers.length - 1], fallback: why };
}

let worker = /** @type {Worker | null} */ (null),
  seq = 0,
  config = /** @type {{ cpu: boolean, fetch: boolean, gpuHalf?: boolean }} */ ({ cpu: false, fetch: false });
const jobs = /** @type {Map<number, { ok: (r: any) => void, no: (e: any) => void }>} */ (new Map());
const stop = () => {
  worker?.terminate();
  worker = null;
  for (const j of jobs.values()) j.no(Object.assign(new Error('stopped'), { name: 'AbortError' }));
  jobs.clear();
};
function theWorker() {
  if (worker) return worker;
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'seg' });
  worker = w;
  w.postMessage({ type: 'config', ...config });
  w.onmessage = (e) => {
    const m = e.data,
      j = jobs.get(m.id);
    if (!j) return;
    jobs.delete(m.id);
    if (m.type === 'done') j.ok(m);
    else j.no(Object.assign(new Error(m.message), { name: m.name }));
  };
  w.onerror = (e) => {
    e.preventDefault();
    const err = new Error(`the segmentation worker failed: ${e.message}`);
    try {
      w.terminate();
    } catch {
      /* gone */
    }
    if (worker === w) worker = null;
    for (const j of jobs.values()) j.no(err);
    jobs.clear();
  };
  return w;
}
/** For tests: run on the CPU even with WebGPU, and read the networks from the site when the phone has not kept them.
 * @param {{ cpu?: boolean, fetch?: boolean, gpuHalf?: boolean }} c */
export function configure(c) {
  config = { ...config, ...c };
  worker?.postMessage({ type: 'config', ...config });
}
/** Asks the render graph's page budget to evict cold/warm tile pools before a large segmentation model runs. @param {Net} net */
function makeRoom(net) {
  const need = 'gpuBytes' in net ? net.gpuBytes : 'ort' in net ? 256 << 20 : 0;
  if (need >= 200e6)
    void import('../graph/budget.js').then((m) => m.budget().shrink(need, `seg:${net.id}`)).catch(() => {});
}

/** How long a run may take before it is stopped (a large network on a phone's CPU takes a minute or two). */
export const TIMEOUT = 10 * 60_000;
/** @param {Net} net @param {Picture} pic @param {{ point?: number[], signal?: AbortSignal, long?: number, part?: string, timeout?: number }} o @param {string} [fallback] @returns {Promise<Result>} */
function job(net, pic, o, fallback = '', extra = /** @type {Record<string, any>} */ ({ type: 'run' })) {
  if (o.signal?.aborted) return Promise.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  makeRoom(net);
  const id = ++seq,
    w = theWorker(),
    data = new Uint8ClampedArray(pic.data);
  const xfer = /** @type {Transferable[]} */ ([data.buffer]);
  for (const b of [extra.emb?.e0?.buffer, extra.emb?.e1?.buffer, extra.emb?.e2?.buffer, extra.hole?.buffer])
    if (b && !xfer.includes(b)) xfer.push(b);
  return new Promise((ok, no) => {
    const abort = () => {
      clearTimeout(watch);
      w.postMessage({ type: 'cancel', id });
      jobs.delete(id);
      no(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    };
    o.signal?.addEventListener('abort', abort, { once: true });
    // A run never waits for ever: one that has not answered in its time (a network that ran out of memory in the worker
    // can stop without a word) stops the worker, whose next job starts it again, and fails with a TimeoutError.
    const limit = o.timeout ?? TIMEOUT,
      watch = setTimeout(() => {
        if (!jobs.has(id)) return;
        jobs.delete(id);
        o.signal?.removeEventListener('abort', abort);
        if (worker === w) stop();
        no(
          Object.assign(
            new Error(
              `${net.short || net.id} did not answer in ${limit >= 60_000 ? `${Math.round(limit / 60_000)} minutes` : `${Math.ceil(limit / 1000)} seconds`} and was stopped`,
            ),
            { name: 'TimeoutError' },
          ),
        );
      }, limit);
    jobs.set(id, {
      ok: (m) => {
        clearTimeout(watch);
        o.signal?.removeEventListener('abort', abort);
        ok({
          ...m,
          raster: m.mask,
          model: { id: net.id, version: net.version },
          label: label(net),
          ms: m.ms,
          way: m.way,
          net,
          fallback,
        });
      },
      no: (e) => {
        clearTimeout(watch);
        o.signal?.removeEventListener('abort', abort);
        no(e);
      },
    });
    w.postMessage(
      {
        type: 'run',
        ...extra,
        id,
        net: net.id,
        picture: { width: pic.width, height: pic.height, data },
        long: o.long || 2048,
        point: o.point || null,
        part: o.part || null,
      },
      xfer,
    );
  });
}
/** The main subject's mask, by the best network the quality has here (`pick`). `point` (0..1 across and down the
 * picture): keep only the subject there (a tap). `model`: by this network (a mask made again), when it is here.
 * @param {Picture} photo the picture as shown, upright and uncropped @param {{ point?: number[], signal?: AbortSignal, long?: number, model?: string, tier?: 'standard' | 'high' }} [o] */
export async function subject(photo, o = {}) {
  const p = await pick('subject', o);
  return job(p.net, photo, o, p.fallback);
}
/** The sky's mask. @param {Picture} photo @param {{ signal?: AbortSignal, long?: number }} [o] */
export async function sky(photo, o = {}) {
  const p = await pick('sky');
  return job(p.net, photo, o, p.fallback);
}
/** People, or a part of them (nets.js PARTS: people, hair, skin, face, body, clothes), by the people network; null when
 * it is not on this phone at the chosen quality (`pick` says why in `fallback`). @param {Picture} photo
 * @param {{ part?: string, signal?: AbortSignal, long?: number, point?: number[] }} [o] @returns {Promise<Result | null>} */
export async function people(photo, o = {}) {
  const part = o.part && (PARTS[o.part] || FACE_KINDS.includes(o.part)) ? o.part : 'people',
    p = await pick('people', { tier: 'high' });
  if (!(await files.has(p.net)) || !fits(p.net)) return null;
  const face = (await files.has(FACE)) && fits(FACE),
    detect = (await files.has(DETECT)) && fits(DETECT);
  if (FACE_KINDS.includes(part) && !face) return null;
  if (!face && !detect) return job(p.net, photo, { ...o, part });
  // each person alone (RF-DETR), their face's parts by the face parser: the mask records the network that decides it
  const by = FACE_KINDS.includes(part) || part === 'face' ? (face ? FACE : p.net) : p.net;
  return job(by, photo, { ...o, part }, '', {
    type: 'parts',
    part,
    detect,
    face: face && (FACE_KINDS.includes(part) || part === 'face'),
  });
}

// ---- tap to select (SAM 2.1): the encoding once a photo, then a mask for each change of taps ----
/** SAM's encoding of a picture (64 MB of floats: the caller keeps it for the photo). @param {Picture} photo @param {{ signal?: AbortSignal }} [o] */
export async function encode(photo, o = {}) {
  if (!(await files.has(SAM))) return null;
  const r = await job(SAM, photo, { ...o, long: 1 }, '', { type: 'sam-encode' });
  return /** @type {any} */ (r).emb;
}
/** The object under taps (u, v in 0..1; `add` false takes away) and a box, from an encoding (`encode`).
 * @param {Picture} photo @param {any} emb @param {{ u: number, v: number, add: boolean }[]} taps @param {number[] | null} [box] @param {{ signal?: AbortSignal, long?: number }} [o] */
export function select(photo, emb, taps, box = null, o = {}) {
  const copy = { e0: emb.e0.slice(), e1: emb.e1.slice(), e2: emb.e2.slice() }; // (the caller keeps its own: the worker is sent copies)
  return job(SAM, photo, o, '', { type: 'sam-decode', emb: copy, taps, box });
}
/** LaMa's fill of a picture where `hole` (0..1, the picture's size) is set: RGB planes 0..255 at the picture's size.
 * @param {Picture} pic @param {Float32Array} hole @param {{ signal?: AbortSignal, timeout?: number }} [o] @returns {Promise<{ rgb: Float32Array, ms: number, way: string, label: string }>} */
export async function fill(pic, hole, o = {}) {
  if (!(await files.has(LAMA)))
    throw Object.assign(new Error('Remove needs LaMa (Settings › Storage)'), { name: 'NotReady' });
  return /** @type {any} */ (await job(LAMA, pic, o, '', { type: 'fill', hole: hole.slice() }));
}
