// @ts-check
// The network made for the screen a little at a time. An export gives the GPU a whole window in one submission and
// waits; on the slower phone that is two seconds, and its two heavy passes are each one dispatch of 0.6 s that
// nothing can interrupt. While it ran, a pan or a pinch could not be shown: the GPU that draws the page was busy.
// For what shows on the screen, the passes are given to the GPU in submissions of about SLICE_MS each: as many
// whole passes as fit (a Winograd strip's three, or several strips, go together), and a pass too long for one
// a few of its output blocks at a time (a way's workgroups along z are its output blocks, and a sliced way starts
// at the block its window's settings name). How long a pass takes is learnt from the submissions as they finish,
// per pass and layer, and kept from one window to the next. One submission is queued behind the one running, so
// the GPU never waits on the page; the page is let draw (a frame waited for, with the GPU still busy) when input
// is waiting, the page says it is animating, or a while has gone by, and the rest can be left undone the moment a
// finger comes down. The sums are the same sums in the same order: the picture is the same to the last bit as the
// window made in one go.
import { busy } from './busy.js';

/** A way's code, able to start at any of its output blocks: its window's settings gain `z0`, added to the
 * workgroup's place along z (`wg.z`, or `g.z` where a way goes by the invocation's own place: its workgroups are
 * one deep). (A pass as exported has no such place in its code and is run whole.) @param {string} code */
export const sliced = (code) => code.replace('struct Valid { h: u32, w: u32 }', 'struct Valid { h: u32, w: u32, z0: u32 }').replace(/\b(wg|g)\.z\b/g, '($1.z + valid.z0)');
/** Whether a pass's code can be run a part at a time. @param {string} code */
export const canSlice = (code) => code.includes('valid.z0');

/** About how long a submission should take, ms: under a frame at 60 a second, so one is never missed for it. */
export const SLICE_MS = 12;
/** The most dispatches put in one submission, however cheap they are learnt to be. */
const MOST = 512;
/** @typedef {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean?, number?]} Paced a pass, its bindings, its workgroups, whether sliceable, and optional layer key */

/** What a pass's workgroup is learnt to take, ms, by pipeline and layer key: kept from window to window. @type {WeakMap<object, Map<number, number>>} */
const cost = new WeakMap(), named = /** @type {Map<any, Map<number, number>>} */ (new Map());   // (named: a test's pipelines, which are not objects)
const of = (/** @type {any} */ k) => (k !== null && typeof k === 'object' ? cost : named);
/** How many dispatches a submission held when last it went well, by device (a submission grows to twice the last). @type {WeakMap<object, number>} */
const grown = new WeakMap();
const perWg = (/** @type {Paced} */ p) => of(p[0]).get(p[0])?.get(p[6] || 0);
const learn = (/** @type {Paced} */ p, /** @type {number} */ v) => { let m = of(p[0]).get(p[0]); if (!m) { m = new Map(); of(p[0]).set(p[0], m); } const was = m.get(p[6] || 0); m.set(p[6] || 0, was === undefined ? v : 0.5 * was + 0.5 * v); };
/** Forgets what was learnt of a pipeline's passes (a test). @param {GPUComputePipeline} [pipe] */
export const unlearn = (pipe) => { if (pipe) of(pipe).delete(pipe); else named.clear(); };

/** Whether input is waiting to be handled (where the browser can say). */
const pending = () => { try { return /** @type {any} */ (globalThis.navigator)?.scheduling?.isInputPending?.() === true; } catch { return false; } };
const canTell = () => typeof /** @type {any} */ (globalThis.navigator)?.scheduling?.isInputPending === 'function';

/** Runs the passes in order, in submissions of about `aim` ms each. `stop` is asked after each: when it says yes,
 * the rest is left undone and false is given (what was written so far is of no use).
 * @param {GPUDevice} device @param {Paced[]} passes @param {GPUBuffer} valid the window's settings (z0 is its third word)
 * @param {{ stop?: () => boolean, note?: (ms: number) => void, aim?: number, busy?: () => boolean, turn?: () => Promise<unknown> }} [o] `note`: told how long each submission took; `aim`: ms a submission
 *   should take (SLICE_MS; less on a phone whose chip reset making it: gentle.js); `busy`: says when the page is animating, so a frame is let through after every submission
 *   (busy.js's, what the page says there, when not given); `turn`: waited for before each submission (the render graph's scheduler: a
 *   Starfish block's slices take their turns among the other jobs, and a cancelled request stops there, its rejection thrown)
 * @returns {Promise<boolean>} whether all of it was made */
export async function paced(device, passes, valid, o = {}) {
  const aim = o.aim || SLICE_MS, guess = aim / 3, isBusy = o.busy || busy;
  // the page is let draw at least this often, ms (more often where the browser cannot say whether input waits)
  const most = canTell() ? 8 * aim : 2 * aim;
  let zNow = -1;
  const z0 = (/** @type {number} */ z) => { if (z !== zNow) { device.queue.writeBuffer(valid, 8, new Uint32Array([z])); zNow = z; } };
  const breathe = () => (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || document.visibilityState === 'visible')
    ? new Promise((r) => requestAnimationFrame(() => r(undefined))) : null);
  let limit = Math.max(6, Math.min(MOST, grown.get(device) || 6)), frameAt = performance.now(), lastDone = 0;
  let i = 0, z = 0;   // the next pass, and (a pass being sliced) its next block
  /** One submission: whole passes while they fit the aim, else the next blocks of a pass too long for one. */
  const next = () => {
    /** @type {[Paced, number][]} the passes and the workgroups of each given */
    const took = [];
    let sum = 0;
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    while (i < passes.length && took.length < limit) {
      const p = passes[i], [pipe, bind, a, b, c, can] = p, wg = a * b * c, per = perWg(p), whole = per === undefined ? guess : per * wg;
      if (can && (z > 0 || whole > aim || per === undefined)) {
        if (took.length) break;   // a pass sliced goes alone, with its own first block named
        const left = c - z, blocks = per === undefined ? (c > 24 ? 1 : Math.min(left, 4)) : Math.max(1, Math.min(left, Math.floor(aim / Math.max(per * a * b, 1e-6))));
        if (blocks < left || z > 0) {
          z0(z); pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(a, b, blocks);
          took.push([p, a * b * blocks]); sum += per === undefined ? guess : per * a * b * blocks;
          z += blocks; if (z >= c) { z = 0; i++; }
          break;
        }
      }
      if (took.length && sum + whole > aim) break;
      if (can) z0(0);
      pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(a, b, c);
      took.push([p, wg]); sum += whole; i++;
    }
    pass.end();
    const t = performance.now();
    device.queue.submit([enc.finish()]);
    const done = device.queue.onSubmittedWorkDone().then(() => performance.now());
    return { took, sum, t, done };
  };
  /** Waits for a submission and learns from it. @param {ReturnType<typeof next>} s */
  const settle = async (s) => {
    const end = await s.done, ms = Math.max(0, end - Math.max(s.t, lastDone));
    lastDone = end;
    o.note?.(ms);
    // what it took is shared among its passes as they were expected to take
    // (once for each pass and layer, however many of its strips were in it; never more than four times over at once)
    const f = Math.min(4, Math.max(0.25, ms / Math.max(s.sum, 1e-6))), seen = new Map();
    for (const [p, wg] of s.took) {
      const keys = seen.get(p[0]) || new Set(), per = perWg(p);
      if (keys.has(p[6] || 0)) continue;
      keys.add(p[6] || 0); seen.set(p[0], keys);
      learn(p, (per === undefined ? guess / wg : per) * f);
    }
    limit = ms > aim * 1.5 ? Math.max(3, limit >> 1) : ms < aim ? Math.min(MOST, Math.max(limit, s.took.length) * 2) : limit;
    grown.set(device, limit);
  };
  try {
    const inFlight = (/** @type {ReturnType<typeof next>} */ s, /** @type {Paced} */ p) => s.took.some(([q]) => q[0] === p[0] && (q[6] || 0) === (p[6] || 0));
    let running = /** @type {ReturnType<typeof next> | null} */ (null);
    while (i < passes.length) {
      // Only drain before queueing an unlearned pass when the in-flight submission actually teaches that (pipe, layer);
      // otherwise pipeline the next distinct layer immediately to eliminate ~45 cold-start GPU idle bubbles on Block 1.
      if (running && perWg(passes[i]) === undefined && inFlight(running, passes[i])) { await settle(running); running = null; if (o.stop?.()) return false; }
      if (o.turn) await o.turn();   // (the graph's turn: rejects when the request was cancelled or the device lost)
      const now = next();   // queued behind the one the GPU is on
      if (running) { await settle(running); if (o.stop?.()) return false; }
      running = now;
      if (i < passes.length && (pending() || isBusy() || performance.now() - frameAt >= most)) {
        const y = breathe();
        if (y) { await y; if (o.stop?.()) return false; }
        frameAt = performance.now();
      }
    }
    if (running) { await settle(running); if (o.stop?.()) return false; }
    return true;
  } finally { if (zNow !== 0) device.queue.writeBuffer(valid, 8, new Uint32Array([0])); }   // the window's settings are as a whole run needs them again
}
