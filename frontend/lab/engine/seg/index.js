// @ts-check
// AI masks (EDITOR-ARCHITECTURE.md WP11): the module the Layers tab looks for (ui/layers/deps.js `seg`) and calls when
// Subject or Sky is added. Two open networks (nets.js) find the main subject and the sky in the picture as the editor
// shows it before crop and straightening (so the mask stays glued to the photo, in the engine's mask units), in a
// worker (worker.js: WebGPU, else the CPU); the answer is taken to the photo's own edges (pre.js `guided`) and comes
// back as an r8 raster of at most 2048 on its longer side, which the caller freezes into the document with the
// network that made it (rasters.js keeps the pixels beside the photo). The networks are fetched the first time, after
// a sheet that says how big and under what licence (sheet.js `prepare`), and kept on the phone (files.js).
import { SUBJECT, SKY, NETS, label } from './nets.js';
import * as files from './files.js';
export { save, load, attach, onLoaded, drop, hold, forget } from './rasters.js';
export { prepare } from './sheet.js';
export { NETS, label };

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array }} Picture
 * @typedef {{ raster: { width: number, height: number, data: Uint8Array }, model: { id: string, version: string }, label: string, ms: number, way: string }} Result */

/** This phone can make AI masks (a worker that can run modules, and an off-screen canvas for the kept PNGs). */
export const available = () => typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof caches !== 'undefined';
/** The networks are on this phone. */
export const ready = files.kept;
/** What the first use downloads, in bytes, and under what licences. */
export const download = { bytes: files.TOTAL, nets: NETS.map((n) => ({ what: n.what, bytes: n.bytes, licence: n.licence, notice: n.notice })) };
/** Bytes the networks take on this phone (Settings › Storage). */
export const size = files.size;
/** Lets the networks go (Settings › Storage); masks already made are kept with their photos. */
export async function remove() { stop(); return files.remove(); }
/** Fetches and keeps the networks if they are not here. @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal }} [o] */
export async function ensure(o = {}) { if (await files.kept()) { o.onProgress?.(files.TOTAL, files.TOTAL); return true; } return files.download(o); }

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

/** @param {import('./nets.js').Net} net @param {Picture} pic @param {{ point?: number[], signal?: AbortSignal, long?: number }} o @returns {Promise<Result>} */
function job(net, pic, o) {
  if (o.signal?.aborted) return Promise.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  const id = ++seq, w = theWorker(), data = new Uint8ClampedArray(pic.data);
  return new Promise((ok, no) => {
    const abort = () => { w.postMessage({ type: 'cancel', id }); jobs.delete(id); no(Object.assign(new Error('cancelled'), { name: 'AbortError' })); };
    o.signal?.addEventListener('abort', abort, { once: true });
    jobs.set(id, {
      ok: (m) => { o.signal?.removeEventListener('abort', abort); ok({ raster: m.mask, model: { id: net.id, version: net.version }, label: label(net), ms: m.ms, way: m.way }); },
      no: (e) => { o.signal?.removeEventListener('abort', abort); no(e); },
    });
    w.postMessage({ type: 'run', id, net: net.id, picture: { width: pic.width, height: pic.height, data }, long: o.long || 2048, point: o.point || null }, [data.buffer]);
  });
}
/** The main subject's mask. `point` (0..1 across and down the picture): keep only the subject there (a tap).
 * @param {Picture} photo the picture as shown, upright and uncropped @param {{ point?: number[], signal?: AbortSignal, long?: number }} [o] */
export const subject = (photo, o = {}) => job(SUBJECT, photo, o);
/** The sky's mask. @param {Picture} photo @param {{ signal?: AbortSignal, long?: number }} [o] */
export const sky = (photo, o = {}) => job(SKY, photo, o);
