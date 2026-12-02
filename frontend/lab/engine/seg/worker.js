// @ts-check
// The segmentation worker: off the editor's thread, it reads a network from this phone's cache (files.js put it
// there), runs it on WebGPU where the phone has it and on the CPU where not, and makes the mask (pipeline.js). A
// network is read and compiled once and kept while the worker lives (a large one, nets.js `gpuBytes`, only while it
// runs). Messages: { type: 'run', id, net, picture, long, point?, part? } → { type: 'done', id, mask, ms, way } or { type: 'error', id, name, message }; { type: 'cancel', id }.
import { NETS, servedAt } from './nets.js';
import { graphOf, inputOf, probability, refine } from './pipeline.js';
import { runCpu } from './cpu.js';
import { gpuRunner } from './gpu.js';
import { keepAt } from './pre.js';
import { CACHE } from './files.js';

const cancelled = new Set();
/** @type {Map<string, Promise<{ g: import('./ir.js').Graph, run: (x: Float32Array, tick: () => Promise<void>) => Promise<Float32Array>, way: string, dispose: () => void }>>} */
const ready = new Map();
let device = /** @type {Promise<GPUDevice | null> | null} */ (null);
const gpu = () => (device ||= (async () => {
  if (/** @type {any} */ (self).SEG_CPU || !navigator.gpu) return null;
  try { const a = await navigator.gpu.requestAdapter(); if (!a) return null; const d = await a.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(a.limits.maxStorageBufferBindingSize, 256 << 20), maxBufferSize: Math.min(a.limits.maxBufferSize, 256 << 20) } }); d.lost.then(() => { device = null; ready.clear(); }); return d; } catch { return null; }
})());
/** The network's bytes: this phone's kept copy, else (a test page, `fetchModels`) the site. @param {import('./nets.js').Net} net */
async function bytesOf(net) {
  const url = servedAt(net), hit = await (await caches.open(CACHE)).match(url);
  const res = hit || (/** @type {any} */ (self).SEG_FETCH ? await fetch(url) : null);
  if (!res?.ok) throw Object.assign(new Error(`${net.file} is not on this phone yet`), { name: 'NotReady' });
  return new Uint8Array(await res.arrayBuffer());
}
/** @param {import('./nets.js').Net} net */
const prepared = (net) => {
  let p = ready.get(net.id);
  if (!p) {
    p = (async () => {
      const g = graphOf(net, await bytesOf(net)), d = await gpu();
      if (d) { const r = gpuRunner(d, g); return { g, run: r.run, way: 'webgpu', dispose: r.dispose }; }
      return { g, run: (/** @type {Float32Array} */ x, /** @type {() => Promise<void>} */ tick) => runCpu(g, x, tick), way: 'cpu', dispose: () => {} };
    })();
    p.catch(() => ready.delete(net.id));
    ready.set(net.id, p);
  }
  return p;
};

self.onmessage = async (/** @type {MessageEvent} */ e) => {
  const m = e.data;
  if (m.type === 'cancel') { cancelled.add(m.id); return; }
  if (m.type === 'config') { Object.assign(self, { SEG_CPU: !!m.cpu, SEG_FETCH: !!m.fetch }); device = null; ready.clear(); return; }
  if (m.type !== 'run') return;
  const t0 = performance.now();
  let n = 0;
  const tick = async () => { if (++n % 4 === 0) await new Promise((r) => setTimeout(r, 0)); if (cancelled.has(m.id)) throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
  try {
    const net = NETS.find((x) => x.id === m.net);
    if (!net) throw new Error(`no such network: ${m.net}`);
    const p = await prepared(net);
    await tick();
    let out;
    // a large network (nets.js `gpuBytes`) lets its weights and buffers go once its answer is read: the editor needs the room
    try { out = await p.run(inputOf(net, m.picture), tick); } finally { if (net.gpuBytes >= 100e6) { p.dispose(); ready.delete(net.id); } }
    const [prob, pw, ph] = probability(net, out, /** @type {number[]} */ (p.g.shapes.get(p.g.output)), m.part || 'people');
    await tick();
    const mask = refine(net, m.picture, prob, pw, ph, m.long || 2048);
    if (m.point) keepAt(mask, m.point[0], m.point[1]);
    /** @type {any} */ (self).postMessage({ type: 'done', id: m.id, mask, ms: Math.round(performance.now() - t0), way: p.way }, [mask.data.buffer]);
  } catch (err) {
    const x = /** @type {any} */ (err);
    /** @type {any} */ (self).postMessage({ type: 'error', id: m.id, name: x?.name || 'Error', message: String(x?.message || x) });
  } finally { cancelled.delete(m.id); }
};
