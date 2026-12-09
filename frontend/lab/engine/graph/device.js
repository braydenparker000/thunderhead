// @ts-check
// The graph's GPU device (docs/design/EDITOR-ARCHITECTURE.md §1.6 "Device loss", §1.9): the adapter and device asked
// for once, their limits and features read once and kept, and a loss heard once. The device asks for the adapter's
// own largest storage binding and buffer (Mali reports 128 MB and 256 MB; the default would cap a chunk lower than the
// chip allows), half floats where `shader-f16` (Starfish's f16 path), and timestamps where offered (timings only). A
// lost device is never reused: `acquire` makes a new one, and its generation is one more, so anything holding the old
// (tiles, pipelines, requests) can tell it is gone. Until the graph's device is the editor's only one (G9), gpu.js keeps
// its own: this one says `th-graph-lost`, not `th-gpu-lost`, so the editor's reopen logic is not set off by it. Its
// buffers and textures are counted in gpu-memory.js beside gpu.js's (each device its own era there).
import { count } from '../gpu-memory.js';

/** @typedef {{ maxStorageBufferBindingSize: number, maxBufferSize: number, maxStorageBuffersPerShaderStage: number,
 *   maxComputeWorkgroupStorageSize: number, maxComputeInvocationsPerWorkgroup: number, maxTextureDimension2D: number,
 *   minStorageBufferOffsetAlignment: number, minUniformBufferOffsetAlignment: number }} Limits
 * @typedef {{ adapter: GPUAdapter | null, device: GPUDevice, limits: Limits, f16: boolean, timestamps: boolean, subgroups: boolean,
 *   vendor: string, arch: string, generation: number, lost: Promise<{ reason: string, message: string }> }} Gpu */

const LIMITS = /** @type {(keyof Limits)[]} */ (['maxStorageBufferBindingSize', 'maxBufferSize', 'maxStorageBuffersPerShaderStage', 'maxComputeWorkgroupStorageSize',
  'maxComputeInvocationsPerWorkgroup', 'maxTextureDimension2D', 'minStorageBufferOffsetAlignment', 'minUniformBufferOffsetAlignment']);

let generation = 0;
let current = /** @type {Promise<Gpu> | null} */ (null);
const heard = /** @type {Set<(g: Gpu, why: { reason: string, message: string }) => void>} */ (new Set());

/** The limits a device has, as numbers. @param {GPUSupportedLimits | Record<string, number>} l @returns {Limits} */
export const limitsOf = (l) => /** @type {Limits} */ (Object.fromEntries(LIMITS.map((k) => [k, Number(/** @type {any} */ (l)[k]) || 0])));

/** Wraps a device made elsewhere (a test's mock, the editor's own during migration) as the graph's.
 * @param {GPUDevice} device @param {{ adapter?: GPUAdapter | null, vendor?: string, arch?: string }} [o] @returns {Gpu} */
export function adopt(device, o = {}) {
  const g = /** @type {Gpu} */ ({ adapter: o.adapter ?? null, device, limits: limitsOf(device.limits), f16: device.features.has('shader-f16'),
    timestamps: device.features.has('timestamp-query'), subgroups: device.features.has('subgroups'), vendor: o.vendor || '', arch: o.arch || '', generation: ++generation,
    lost: device.lost.then((l) => ({ reason: String(l.reason), message: l.message })) });
  device.addEventListener?.('uncapturederror', (e) => { globalThis.dispatchEvent?.(new CustomEvent('th-fault', { detail: { where: 'gpu', err: /** @type {any} */ (e).error } })); });   // an error of the chip's nothing asked about, for the editor's reports (th/report/watch.js)
  g.lost.then((why) => {
    if (why.reason !== 'destroyed') globalThis.dispatchEvent?.(new CustomEvent('th-fault', { detail: { where: 'gpu', err: { name: 'DeviceLost', message: why.message } } }));
    if (generation === g.generation) current = null;   // the next acquire makes a new device
    for (const f of heard) { try { f(g, why); } catch (e) { console.error(e); } }
    if (why.reason !== 'destroyed') globalThis.dispatchEvent?.(new CustomEvent('th-graph-lost', { detail: { generation: g.generation, message: why.message } }));
  });
  return g;
}

/** The graph's device: made once, made again after a loss. Rejects where there is no WebGPU or adapter. */
export function acquire() {
  current ??= (async () => {
    const gpu = /** @type {any} */ (globalThis.navigator)?.gpu;
    if (!gpu) throw new Error('This browser has no WebGPU.');
    const adapter = /** @type {GPUAdapter | null} */ (await gpu.requestAdapter({ powerPreference: 'high-performance' }));
    if (!adapter) throw new Error('No GPU adapter.');
    const want = /** @type {GPUFeatureName[]} */ (/** @type {any} */ (['shader-f16', 'timestamp-query', 'subgroups'].filter((f) => adapter.features.has(f))));
    const device = await adapter.requestDevice({ requiredFeatures: want, requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage } });
    count(device);
    return adopt(device, { adapter, vendor: adapter.info?.vendor || '', arch: adapter.info?.architecture || '' });
  })();
  current.catch(() => { current = null; });
  return current;
}

/** Hears every loss of a graph device (the engine drops its caches; viewports show again). Returns the way to stop. @param {(g: Gpu, why: { reason: string, message: string }) => void} f */
export function onLost(f) { heard.add(f); return () => { heard.delete(f); }; }
/** The generation of the newest device made (a loss and a new device make it one more). */
export const deviceGeneration = () => generation;
