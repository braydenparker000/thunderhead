// @ts-check
// AI masks (EDITOR-ARCHITECTURE.md WP11): the module the Layers tab looks for (ui/layers/deps.js `seg`) and calls when
// a Subject, Background or Sky layer is added. Open networks (nets.js) find the main subject and the sky in the picture
// as the editor shows it before crop and straightening (so the mask stays glued to the photo, in the engine's mask
// units), in a worker (worker.js: WebGPU, else the CPU); the answer is taken to the photo's own edges (pre.js `guided`)
// and comes back as an r8 raster of at most 2048 on its longer side, which the caller freezes into the document with
// the network that made it and what was asked (layer.js), and rasters.js keeps beside the photo. The networks are
// fetched the first time, after a sheet that says how big and under what licence (sheet.js `prepare`), and kept on the
// phone (files.js). Two qualities (nets.js `TIERS`): the owner's choice, kept on this phone (`setTier`).
import { SUBJECT, SKY, NETS, TIERS, MAKERS, PARTS, label } from './nets.js';
import * as files from './files.js';
export { save, load, attach, onLoaded, onMissing, drop, hold, forget } from './rasters.js';
export { prepare, tierCard } from './sheet.js';
export { NETS, TIERS, PARTS, label };

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array }} Picture
 * @typedef {import('./nets.js').Net} Net
 * @typedef {{ raster: { width: number, height: number, data: Uint8Array }, model: { id: string, version: string }, label: string, ms: number, way: string, net: Net, fallback: string }} Result
 * `fallback`: '' when the best network the chosen quality has made it; else why a smaller one did (said to the owner). */

/** This phone can make AI masks (a worker that can run modules, and an off-screen canvas for the kept PNGs). */
export const available = () => typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof caches !== 'undefined';

// ---- the quality (nets.js TIERS): the owner's choice for this phone (files.js keeps it) ----
/** The quality chosen on this phone: 'standard' (the default) or 'high'. */
export const tier = files.chosen;
/** Chooses the quality (Settings › Storage, the download sheet). Choosing standard again lets the larger networks go.
 * @param {'standard' | 'high'} t */
export async function setTier(t) { if (t === 'standard') stop(); await files.choose(t); }
/** Whether this phone can hold a network while the editor holds its own pictures: the larger ones (≈ 380 MB on the GPU
 * at once) want a phone of 6 GB or more (Chrome's `deviceMemory`, which says 8 at most; a browser that does not say is
 * given the benefit of the doubt, and a run that fails for memory falls back in layer.js). @param {Net} n */
export function fits(n) {
  if (n.gpuBytes < 200e6) return true;
  const mem = /** @type {any} */ (navigator).deviceMemory;
  return typeof mem === 'number' ? mem >= 6 : true;
}

/** The networks of the chosen quality are on this phone. */
export const ready = () => files.kept(TIERS[tier()]);
/** What a quality's first use downloads, in bytes, and under what licences. @param {'standard' | 'high'} [t] */
export const downloadFor = (t = tier()) => ({ bytes: files.bytesOf(TIERS[t]), nets: TIERS[t].map((n) => ({ what: n.what, bytes: n.bytes, licence: n.licence, notice: n.notice })) });
/** The standard download (kept for callers that read it as a value). */
export const download = downloadFor('standard');
/** Bytes the networks take on this phone (Settings › Storage). */
export const size = files.size;
/** Lets the networks go (Settings › Storage); masks already made are kept with their photos. */
export async function remove() { stop(); return files.remove(); }
/** Fetches and keeps the chosen quality's networks if they are not here. @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal, tier?: 'standard' | 'high' }} [o] */
export async function ensure(o = {}) {
  const nets = TIERS[o.tier || tier()];
  if (await files.kept(nets)) { const b = files.bytesOf(nets); o.onProgress?.(b, b); return true; }
  return files.download({ ...o, nets });
}
/** The network that makes a kind of mask now, and why not a better one ('' when it is the best the quality allows).
 * @param {string} kind subject, background, sky, or a part of people (nets.js PARTS) @param {{ tier?: 'standard' | 'high', model?: string }} [o] `model`: this one
 * (a mask made again from what its item recorded), when it is here @returns {Promise<{ net: Net, fallback: string }>} */
export async function pick(kind, o = {}) {
  const t = o.tier || tier(), makers = MAKERS[kind] || [SUBJECT];
  if (o.model) { const want = NETS.find((n) => label(n) === o.model || n.id === o.model.split('@')[0]); if (want && (await files.has(want))) return { net: want, fallback: '' }; }
  let why = '';
  for (const n of makers) {
    if (n.tier === 'high' && t !== 'high') continue;
    if (!(await files.has(n))) { why ||= `${n.short} is not downloaded`; continue; }
    if (!fits(n)) { why ||= `${n.short} needs more memory than this phone has`; continue; }
    return { net: n, fallback: why ? `${why}: made by ${n.short}` : '' };
  }
  return { net: makers[makers.length - 1], fallback: why };
}

let worker = /** @type {Worker | null} */ (null), seq = 0, config = { cpu: false, fetch: false };
const jobs = /** @type {Map<number, { ok: (r: any) => void, no: (e: any) => void }>} */ (new Map());
const stop = () => { worker?.terminate(); worker = null; for (const j of jobs.values()) j.no(Object.assign(new Error('stopped'), { name: 'AbortError' })); jobs.clear(); };
function theWorker() {
  if (worker) return worker;
  const w = (worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'seg' }));
  w.postMessage({ type: 'config', ...config });
  w.onmessage = (e) => {
    const m = e.data, j = jobs.get(m.id);
    if (!j) return;
    jobs.delete(m.id);
    if (m.type === 'done') j.ok(m); else j.no(Object.assign(new Error(m.message), { name: m.name }));
  };
  w.onerror = (e) => { e.preventDefault(); const err = new Error(`the segmentation worker failed: ${e.message}`); worker = null; for (const j of jobs.values()) j.no(err); jobs.clear(); };
  return w;
}
/** For tests: run on the CPU even with WebGPU, and read the networks from the site when the phone has not kept them.
 * @param {{ cpu?: boolean, fetch?: boolean }} c */
export function configure(c) { config = { ...config, ...c }; worker?.postMessage({ type: 'config', ...config }); }

/** @param {Net} net @param {Picture} pic @param {{ point?: number[], signal?: AbortSignal, long?: number, part?: string }} o @param {string} [fallback] @returns {Promise<Result>} */
function job(net, pic, o, fallback = '') {
  if (o.signal?.aborted) return Promise.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  const id = ++seq, w = theWorker(), data = new Uint8ClampedArray(pic.data);
  return new Promise((ok, no) => {
    const abort = () => { w.postMessage({ type: 'cancel', id }); jobs.delete(id); no(Object.assign(new Error('cancelled'), { name: 'AbortError' })); };
    o.signal?.addEventListener('abort', abort, { once: true });
    jobs.set(id, {
      ok: (m) => { o.signal?.removeEventListener('abort', abort); ok({ raster: m.mask, model: { id: net.id, version: net.version }, label: label(net), ms: m.ms, way: m.way, net, fallback }); },
      no: (e) => { o.signal?.removeEventListener('abort', abort); no(e); },
    });
    w.postMessage({ type: 'run', id, net: net.id, picture: { width: pic.width, height: pic.height, data }, long: o.long || 2048, point: o.point || null, part: o.part || null }, [data.buffer]);
  });
}
/** The main subject's mask, by the best network the quality has here (`pick`). `point` (0..1 across and down the
 * picture): keep only the subject there (a tap). `model`: by this network (a mask made again), when it is here.
 * @param {Picture} photo the picture as shown, upright and uncropped @param {{ point?: number[], signal?: AbortSignal, long?: number, model?: string, tier?: 'standard' | 'high' }} [o] */
export async function subject(photo, o = {}) { const p = await pick('subject', o); return job(p.net, photo, o, p.fallback); }
/** The sky's mask. @param {Picture} photo @param {{ signal?: AbortSignal, long?: number }} [o] */
export const sky = (photo, o = {}) => job(SKY, photo, o);
/** People, or a part of them (nets.js PARTS: people, hair, skin, face, body, clothes), by the people network; null when
 * it is not on this phone at the chosen quality (`pick` says why in `fallback`). @param {Picture} photo
 * @param {{ part?: string, signal?: AbortSignal, long?: number, point?: number[] }} [o] @returns {Promise<Result | null>} */
export async function people(photo, o = {}) {
  const part = o.part && PARTS[o.part] ? o.part : 'people', p = await pick(part, { tier: 'high' });
  if (!(await files.has(p.net)) || !fits(p.net) || tier() !== 'high') return null;
  return job(p.net, photo, { ...o, part });
}
