// A WebGPU device with no GPU behind it: Dawn's null backend (the `webgpu` package, dawn.node). It is Chrome's own
// WebGPU front end, so a shader is parsed and type-checked by Tint exactly as the phone's Chrome does it, and pipelines,
// bind groups and passes are validated; nothing is computed. It offers every feature (`shader-f16`, `subgroups`), which
// the software GPU the browser tests draw on does not, so the half-float shaders the phone compiles are compiled here.
// (2026-12-10: a `vec4<f16>(f32, f32, f32, 0.0)` in net-delta.js left the phone without its shipped network for a week;
// no check had ever compiled that variant.)
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

let dawn = /** @type {Promise<any> | null} */ (null);
/** dawn.node, or null where it cannot load (a platform it has no build for). */
export function loadDawn() {
  dawn ||= import('webgpu').then((m) => { Object.assign(globalThis, m.globals); return m; }, () => null);
  return dawn;
}

let fetchPatched = false;
/** The engine reads its weights with `fetch(new URL(…, import.meta.url))`: from a file, in Node. */
function fileFetch() {
  if (fetchPatched) return;
  fetchPatched = true;
  const real = globalThis.fetch;
  globalThis.fetch = async (/** @type {any} */ input, /** @type {any} */ init) => {
    const url = new URL(String(input?.url || input));
    if (url.protocol !== 'file:') return real(input, init);
    try { return new Response(await readFile(fileURLToPath(url)), { status: 200 }); } catch { return new Response(null, { status: 404 }); }
  };
}

const half = (/** @type {number} */ v) => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? 0 : e >= 31 ? 31744 : (e << 10) | m; };
/** The grey slope a network's proof shows it (neural.js `proof`: 96 wide; net-wino-v3.js `proofV3Unet`: 120), as its
 * middle row read back: what a right network returns. @param {number} N @param {number} wide bytes a number */
function slopeRow(N, wide) {
  const of = (/** @type {number} */ x) => 0.15 + 0.5 * (x / N) + 0.2 * 0.5;
  const row = wide === 2 ? Uint16Array.from({ length: 3 * N }, (_, i) => half(of(i % N))) : Float32Array.from({ length: 3 * N }, (_, i) => of(i % N));
  return row.buffer;
}
/** A proof's read-back buffer by its size: three rows of N numbers. */
const PROOFS = new Map([96, 120].flatMap((N) => [2, 4].map((wide) => /** @type {[number, [number, number]]} */ ([3 * N * wide, [N, wide]]))));

/** dawn.node's instance and adapter must outlive their device: let go, they are collected and the device's next call
 * crashes the process (a mutex assertion, at whatever moment the collector ran). Held for the life of the process. */
const alive = /** @type {unknown[]} */ ([]);

/** What a proof's read-back buffer answers with (by buffer), and `getMappedRange` taught to give it: once, on the
 * prototype (a method set on one dawn.node buffer itself crashed a later pipeline compile, 2026-12-10). */
const answers = /** @type {WeakMap<object, ArrayBuffer>} */ (new WeakMap());
let mappedPatched = false;
function patchMapped() {
  if (mappedPatched) return;
  mappedPatched = true;
  const proto = /** @type {any} */ (globalThis).GPUBuffer.prototype, real = proto.getMappedRange;
  proto.getMappedRange = function (/** @type {any[]} */ ...a) { const r = real.apply(this, a), fake = answers.get(this); return fake || r; };
}

/**
 * A device on the null backend. Every shader module made on it is recorded with its diagnostics (`modules`), and every
 * validation error nobody asked about (`errors`).
 *
 * `proofs`: the null backend computes nothing, so a network's proof (a grey slope run through it and read back) would
 * always fail. Each proof's read-back is answered here instead: `true` with the right picture, `false` with a wrong one,
 * in the order the proofs are made (then `true`). So a test says which networks "work on this GPU" and sees the engine
 * choose among them as a phone does.
 * @param {{ f16?: boolean, subgroups?: boolean, timestamps?: boolean, proofs?: boolean[] }} [o] `timestamps`: with timestamp queries, 1 ms from each to the next as the speed run's stopwatch reads them back (nothing is computed, so nothing takes time)
 */
export async function nullDevice(o = {}) {
  const m = await loadDawn();
  if (!m) return null;
  fileFetch();
  const gpu = m.create(['backend=null']), adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  const features = [o.f16 !== false && 'shader-f16', o.subgroups !== false && 'subgroups', o.timestamps && 'timestamp-query'].filter((f) => f && adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredFeatures: features, requiredLimits: {
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize,
    maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage } });
  const modules = /** @type {{ code: string, info: Promise<GPUCompilationInfo> }[]} */ ([]), errors = /** @type {string[]} */ ([]);
  const makeModule = device.createShaderModule.bind(device);
  device.createShaderModule = (/** @type {GPUShaderModuleDescriptor} */ d) => { const mod = makeModule(d); modules.push({ code: d.code, info: mod.getCompilationInfo() }); return mod; };
  device.addEventListener('uncapturederror', (/** @type {any} */ e) => { errors.push(String(e.error?.message || e.error).split('\n').slice(0, 4).join(' | ')); });
  const proofs = [...(o.proofs || [])], asked = /** @type {boolean[]} */ ([]);
  const makeBuffer = device.createBuffer.bind(device), ticks = BigUint64Array.from({ length: 128 }, (_, i) => BigInt((i + 1) * 1_000_000)).buffer;
  device.createBuffer = (/** @type {GPUBufferDescriptor} */ d) => {
    const b = makeBuffer(d), proof = d.usage & GPUBufferUsage.MAP_READ ? PROOFS.get(d.size) : undefined;
    if (proof) {
      const pass = proofs.length ? /** @type {boolean} */ (proofs.shift()) : true;
      asked.push(pass);
      answers.set(b, pass ? slopeRow(proof[0], proof[1]) : new ArrayBuffer(d.size));
    }
    if (o.timestamps && d.usage & GPUBufferUsage.MAP_READ && d.size === ticks.byteLength) answers.set(b, ticks);
    return b;
  };
  patchMapped();
  alive.push(gpu, adapter);
  return {
    device, modules, errors, features, asked,
    /** Every error and warning of the shaders made so far, each with its line of code. */
    async diagnostics() {
      const out = /** @type {{ type: string, message: string, line: string, head: string }[]} */ ([]);
      for (const mod of modules) {
        const info = await mod.info, lines = mod.code.split('\n');
        for (const x of info.messages) if (x.type !== 'info') out.push({ type: x.type, message: `${x.lineNum}:${x.linePos} ${x.message.split('\n')[0]}`, line: (lines[x.lineNum - 1] || '').trim().slice(0, 200), head: lines.slice(0, 3).join(' ').trim().slice(0, 80) });
      }
      return out;
    },
  };
}
