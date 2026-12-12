// @ts-check
// The GPU memory the editor holds, counted, and the budget it keeps under (the owner, 2026-11-16, after a photo opened
// over and over on a Galaxy A35: the copy made again and the zoomed-out view's full-size passes, both new that day, had
// asked more of the phone's graphics memory than it had, the device was lost, and the session opened the photo again
// into the same loss). Every buffer and texture made on the device is counted here as it is made and let go as it is
// destroyed, so `used` is what the editor holds and `peak` the most it has held. The budget is the phone's: from the
// memory it says it has (navigator.deviceMemory, in steps of 4 and 8 GB on these phones), lowered and kept lower if the
// GPU ever says it ran out (an out-of-memory error, heard without a scope: the editor's jobs run at once, and scopes are
// a stack the jobs would pop for each other). Heavy work that may wait or be left (the copy made again, Starfish, a
// zoomed view's full-size passes) asks `room` first; what the photo cannot do without (its copy, its frame) is not asked.

const KEY = 'th.editor.gpuBudget.2', MB = 1 << 20, LEARNT_MS = 86_400_000;   // (.2, 2026-12-04: what a phone learnt under the too-small caps is forgotten, and a lesson now lasts a day)
// (2026-12-02, the render graph: the graph's device and gpu.js's live side by side until G9, so each device counted is
// its own era and `used` is their sum; a device lost lets go of its own bytes only)
/** Bytes a texel, by format (those the engine makes; anything else counts 4). */
const BPP = /** @type {Record<string, number>} */ ({ r8unorm: 1, r8uint: 1, r16uint: 2, r16float: 2, r32float: 4, r32uint: 4, rg16float: 4, rgba8unorm: 4, bgra8unorm: 4, rg32float: 8, rgba16float: 8, rgba16uint: 8, rgba32float: 16, rgba32uint: 16 });

/** What is held now, the most held, the budget, how many times the GPU ran out, and what was held when the device was last lost. */
export const memory = { used: 0, peak: 0, budget: 0, oom: 0, lost: 0 };

/** The budget in bytes: `?budget=` (MB, the checks' way to hold a phone's), else one learnt here, else by the phone's memory. */
function budgetOf() {
  const asked = Number(new URLSearchParams(globalThis.location?.search || '').get('budget'));
  if (asked > 0) return asked * MB;
  let learnt = 0; try { const [b, at] = String(localStorage.getItem(KEY) || '').split('@').map(Number); learnt = b > 0 && Date.now() - at < LEARNT_MS ? b : 0; } catch { /* a private window */ }
  const ram = /** @type {any} */ (globalThis.navigator)?.deviceMemory || 4;   // GB, rounded down to 4 or 8 on these phones
  const own = (ram >= 8 ? 999 : ram >= 4 ? 480 : 240) * MB;   // (8 GB: 900 until 2026-12-12, when the owner asked for 999; 720 until 2026-12-04, when the A35's report showed the graph's caps refusing 34 MB with the chip nowhere near full)   // measured on the owner's 40 MP RAF: the photo itself about 190 MB, a zoomed view's full-size passes 130 more, Starfish's 210
  return learnt > 0 ? Math.min(learnt, own) : own;
}
memory.budget = budgetOf();
/** @type {any} */ (globalThis).thGpuMemory = memory;   // (the editor's reports say what the chip held when a fault came: th/report/watch.js)

/** Whether `bytes` more fit under the budget now. @param {number} bytes */
export const room = (bytes) => memory.used + bytes <= memory.budget;

/** A texture's bytes from how it was asked for. @param {GPUTextureDescriptor} d */
function texBytes(d) {
  const s = /** @type {any} */ (d.size), w = s.width ?? s[0] ?? 1, h = s.height ?? s[1] ?? 1, z = s.depthOrArrayLayers ?? s[2] ?? 1;
  return w * h * z * (BPP[d.format] || 4) * (d.sampleCount || 1) * ((d.mipLevelCount || 1) > 1 ? 4 / 3 : 1);
}

/** The GPU ran out (heard here without a scope, or by the render graph in its own scope: graph/backend.js): the budget
 * comes down to below what was held when it happened, and stays down on this phone. */
export function outOfMemory() {
  memory.oom++;
  memory.budget = Math.max(96 * MB, Math.min(memory.budget, Math.round(memory.used * 0.85)));
  try { localStorage.setItem(KEY, `${memory.budget}@${Date.now()}`); } catch { /* a private window */ }
  globalThis.dispatchEvent?.(new Event('th-gpu-oom'));
}

/** Whether the GPU is getting on with something (2026-12-02, the graph's watchdog: graph-draw.js): `at` the last time a
 * pipeline was made or submitted work finished, `compiling` the pipelines being made now (asynchronously), `working` the
 * submissions not yet done. A phone's first open compiles every pipeline on first use, many seconds on a Mali, and a
 * software GPU runs one pass for seconds: neither is a stall while either count is above zero or `at` keeps moving. */
export const activity = { at: 0, compiling: 0, working: 0 };
const busy = () => { activity.at = performance.now(); };
/** The device's pipeline making and its queue's work, heard for `activity`. @param {GPUDevice} device */
function heard(device) {
  const d = /** @type {any} */ (device);
  for (const k of ['createComputePipeline', 'createRenderPipeline', 'createShaderModule']) {
    const f = d[k]?.bind(device); if (!f) continue;
    d[k] = (/** @type {any} */ x) => { try { return f(x); } finally { busy(); } };
  }
  for (const k of ['createComputePipelineAsync', 'createRenderPipelineAsync']) {
    const f = d[k]?.bind(device); if (!f) continue;
    d[k] = (/** @type {any} */ x) => { activity.compiling++; busy(); const p = f(x); p.then(() => {}, () => {}).finally(() => { activity.compiling--; busy(); }); return p; };
  }
  const q = device.queue, submit = q?.submit?.bind(q);
  let mine = 0, gone = false;   // (a lost device's waits may never end: what it still owed is let go with it)
  if (submit && typeof q.onSubmittedWorkDone === 'function') {
    q.submit = (/** @type {any} */ list) => { submit(list); if (gone) return; activity.working++; mine++; busy(); q.onSubmittedWorkDone().then(() => {}, () => {}).finally(() => { if (!gone) { activity.working--; mine--; } busy(); }); };
  }
  device.lost?.then(() => { gone = true; activity.working = Math.max(0, activity.working - mine); mine = 0; });
}

/** Counts what `device` makes from now on, and hears it run out. A lost device's memory is gone with it (and only its). @param {GPUDevice} device */
export function count(device) {
  let mine = 0;   // what this device holds (its late destroys after a loss count for nothing)
  const buffer = device.createBuffer.bind(device), texture = device.createTexture.bind(device);
  /** @template {GPUBuffer | GPUTexture} T @param {T} o @param {number} bytes @returns {T} */
  const held = (o, bytes) => {
    if (lost) return o;
    memory.used += bytes; mine += bytes; memory.peak = Math.max(memory.peak, memory.used);
    const destroy = o.destroy.bind(o); let gone = false;
    o.destroy = () => { if (!gone) { gone = true; if (!lost) { memory.used -= bytes; mine -= bytes; } } destroy(); };
    return o;
  };
  device.createBuffer = (d) => held(buffer(d), d.size);
  device.createTexture = (d) => held(texture(d), texBytes(d));
  heard(device);
  device.addEventListener('uncapturederror', (e) => {
    if (/** @type {GPUUncapturedErrorEvent} */ (e).error instanceof GPUOutOfMemoryError) outOfMemory();
  });
  let lost = false;
  device.lost.then(() => { lost = true; memory.lost = mine; memory.used = Math.max(0, memory.used - mine); mine = 0; });
}

/** The numbers in MB, for the timings. */
export const inMB = () => ({ mb: Math.round(memory.used / MB), peakMb: Math.round(memory.peak / MB), budgetMb: Math.round(memory.budget / MB) });
