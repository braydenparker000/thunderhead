// @ts-check
// The scheduler (docs/design/EDITOR-ARCHITECTURE.md §1.7): one stream of submissions per device. Every GPU submission a
// node makes goes through `submit`, which waits its turn: highest priority first (visible viewport 100, export 60,
// upgrade 50, look tiles 20, prefetch 5), then rank (centre-out within a request), then first come. A submission is
// recorded and queued in one go inside the stream, so two jobs' commands never interleave inside a submission, and the
// queue's order is the stream's order: a tile made before a gather is read after it. Between grants the page is given
// the main thread whenever MAIN_MS have gone by (a hard cap, whatever the jobs want), and at most AHEAD submissions are
// queued behind the one the GPU runs (net-pace.js's way: the GPU never waits on the page, the page never waits behind a
// long queue). While a finger is down (busy.js `busy()`: pace.js says so) only light work runs: drafts and class-A
// nodes; the rest waits until the finger lifts. Background work (priority below 50) also waits for work.js's front
// (the editor's own frames). A request is cancelled by its signal, or by a newer generation of its owner (`cancel`),
// at its next submission; a device loss rejects everything waiting with DeviceLost.
import { busy as pageBusy } from '../busy.js';
import { turn as frontClear } from '../work.js';

/** Most ms of main-thread work between yields to the page, and submissions queued ahead of the GPU. */
export const MAIN_MS = 8, AHEAD = 2;
/** The queue behind the GPU grows with how fast the GPU gets through it (2026-12-04, the owner's Galaxy A35: a 100 % view
 * took 16 s and Starfish's 55 where the classic engine takes 2 to 4, an export three times as long, a fitted draft 4 s.
 * The graph makes a picture of hundreds of small submissions, a tile's pass each, and with two queued each waited for the
 * browser to say the one before was done, which on Android comes a frame or more late however small the work). So: as
 * many queued as the GPU gets through in SPAN_MS, by the time between its completions while it had more to do, between
 * AHEAD and MOST. Heavy submissions (a Starfish block, a tenth of a second each) keep the queue at AHEAD by the same
 * rule, so a finger still gets its turn within a few of them. */
export const SPAN_MS = 48, MOST = 16;
/** Priorities by purpose (§1.3). */
export const PRIORITY = Object.freeze({ view: 100, export: 60, upgrade: 50, look: 20, thumb: 20, prefetch: 5 });

export class Cancelled extends Error { constructor(m = 'cancelled') { super(m); this.name = 'AbortError'; } }
export class DeviceLost extends Error { constructor(m = 'the GPU device was lost') { super(m); this.name = 'DeviceLost'; } }

/** @typedef {{ owner?: string, generation?: number, priority?: number, rank?: number, light?: boolean, signal?: AbortSignal | null, gone?: AbortSignal | null }} Ticket   (`gone`: its photo closed, index.js)
 * @typedef {{ ticket: Ticket, build: ((enc: any) => void) | null, resolve: (v: void) => void, reject: (e: Error) => void, seq: number, gen: number }} Waiter */

/** A stream for one backend. `o` is the test's way to hold a clock, the page's yields and its busy signal.
 * @param {{ submit(build: (enc: any) => void): { done: Promise<unknown> } }} backend
 * @param {{ now?: () => number, pause?: () => Promise<unknown>, busy?: () => boolean, front?: () => Promise<void>, mainMs?: number, ahead?: number }} [o] */
export function scheduler(backend, o = {}) {
  const now = o.now || (() => performance.now()), isBusy = o.busy || pageBusy, front = o.front || frontClear;
  const mainMs = o.mainMs ?? MAIN_MS;
  let gap = SPAN_MS / AHEAD, lastDone = now(), out = 0, deepest = 0;   // ms between the GPU's completions while it had more queued (smoothed); submissions not yet done
  /** How many may be queued behind the one the GPU runs now (a test's `ahead` is kept as given). */
  const aheadNow = () => o.ahead ?? Math.max(AHEAD, Math.min(MOST, Math.round(SPAN_MS / Math.max(1, gap))));
  const doneOne = (/** @type {number} */ g) => { if (g !== gen) return; const t = now(); out = Math.max(0, out - 1); if (out > 0) gap += (Math.min(t - lastDone, 250) - gap) * 0.25; lastDone = t; };
  const pause = o.pause || (() => new Promise((r) => {
    const y = /** @type {any} */ (globalThis).scheduler?.yield;
    if (typeof y === 'function') y.call(/** @type {any} */ (globalThis).scheduler).then(r); else setTimeout(r, 0);
  }));
  const waiting = /** @type {Waiter[]} */ ([]), inflight = /** @type {Promise<unknown>[]} */ ([]);
  const floor = /** @type {Map<string, number>} */ (new Map());
  const idleWaiters = /** @type {(() => void)[]} */ ([]);
  let seq = 0, gen = 0, pumping = false, since = now(), longest = 0, yields = 0, granted = 0, held = 0;
  let yieldMs = 0, waitMs = 0;   // where the stream's own waiting went (the phone's reports): given to the page, and behind the GPU's queue
  let frontOk = false, asking = /** @type {Promise<void> | null} */ (null);   // background may go: the editor's front was clear when last asked
  let fingerWake = /** @type {(() => void) | null} */ (null), retryT = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
  const clearRetry = () => { if (retryT) { clearTimeout(retryT); retryT = null; } };
  const wakePump = () => { if (fingerWake) { const w = fingerWake; fingerWake = null; w(); } void pump(); };
  const flushIdle = () => { if (!pumping && !waiting.length) for (const r of idleWaiters.splice(0)) r(); };

  /** Why a ticket may not run any more, or null. @param {Ticket} t @param {number} g */
  const dead = (t, g) => {
    if (g !== gen) return new DeviceLost();
    if (t.signal?.aborted) return new Cancelled('the request was aborted');
    if (t.gone?.aborted) return new Cancelled('the photo closed');
    if (t.owner != null && (t.generation ?? 0) < (floor.get(t.owner) ?? -Infinity)) return new Cancelled(`a newer view of ${t.owner}`);
    return null;
  };
  const better = (/** @type {Waiter} */ a, /** @type {Waiter} */ b) => (b.ticket.priority ?? 0) - (a.ticket.priority ?? 0) || (a.ticket.rank ?? 0) - (b.ticket.rank ?? 0) || a.seq - b.seq;

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (waiting.length) {
        if (now() - since >= mainMs) { longest = Math.max(longest, now() - since); const t = now(); await pause(); yields++; since = now(); yieldMs += since - t; }
        if (inflight.length > aheadNow()) { const t = now(); while (inflight.length > aheadNow()) await inflight.shift(); waitMs += now() - t; }
        for (let k = waiting.length - 1; k >= 0; k--) { const w = waiting[k], why = dead(w.ticket, w.gen); if (why) { waiting.splice(k, 1); w.reject(why); } }
        if (!waiting.length) break;
        const fingers = isBusy(), back = (/** @type {Waiter} */ w) => (w.ticket.priority ?? 0) < 50;
        const ok = waiting.filter((w) => (!fingers || w.ticket.light) && (frontOk || !back(w))).sort(better);
        if (!frontOk && !asking && waiting.some((w) => back(w) && (!fingers || w.ticket.light))) {
          // background waits for work.js's front (the editor's own frames) without holding the stream for the rest
          clearRetry();
          asking = front().then(
            () => { frontOk = true; asking = null; clearRetry(); wakePump(); },
            () => { asking = null; clearRetry(); if (waiting.length) retryT = setTimeout(() => { retryT = null; if (waiting.length) wakePump(); }, 50); },
          );
        }
        if (!ok.length) {
          if (fingers) {
            held++;
            // a finger is down: only light work runs, so wait up to one frame for the lift — but wake immediately if light work arrives
            if (o.pause) await pause();
            else await new Promise((r) => {
              let done = false;
              const finish = () => { if (done) return; done = true; clearTimeout(t); if (fingerWake === finish) fingerWake = null; r(undefined); };
              const t = setTimeout(finish, 16);
              fingerWake = finish;
            });
            yields++; since = now(); continue;
          }
          break;   // only background is left, and the front is asked: it pumps again when clear
        }
        const w = ok[0];
        if (back(w)) frontOk = false;   // asked again before the next
        waiting.splice(waiting.indexOf(w), 1);
        try {
          if (w.build) {
            const s = backend.submit(w.build), g = gen;
            granted++;
            if (!out) lastDone = now();
            out++; deepest = Math.max(deepest, out);
            inflight.push(s.done.catch(() => {}).then(() => doneOne(g)));
          }
          w.resolve();
        } catch (e) { w.reject(/** @type {Error} */ (e)); }
      }
    } finally {
      longest = Math.max(longest, now() - since);
      pumping = false;
      flushIdle();
    }
  }

  const s = {
    /** One submission in turn: `build` records it (synchronously) when the turn comes; resolves once it is queued, or
     * rejects (Cancelled, DeviceLost) without recording anything. @param {Ticket} ticket @param {(enc: any) => void} build @returns {Promise<void>} */
    submit(ticket, build) {
      const why = dead(ticket, gen);
      if (why) return Promise.reject(why);
      return new Promise((resolve, reject) => { waiting.push({ ticket, build, resolve, reject, seq: seq++, gen }); if (ticket.light) wakePump(); else void pump(); });
    },
    /** Waits its scheduler turn (priority, finger-busy pause, main-thread yield, cancellation, device loss) without
     * recording or submitting an empty GPU command buffer (used by paced multi-submission loops like Starfish and HQ copy).
     * @param {Ticket} ticket @returns {Promise<void>} */
    turn(ticket) {
      const why = dead(ticket, gen);
      if (why) return Promise.reject(why);
      return new Promise((resolve, reject) => { waiting.push({ ticket, build: null, resolve, reject, seq: seq++, gen }); if (ticket.light) wakePump(); else void pump(); });
    },
    /** Waits for everything queued so far to be done on the GPU (a readback, a test). */
    async idle() {
      while (pumping || waiting.length) await new Promise((r) => idleWaiters.push(() => r(undefined)));
      await Promise.all(inflight.splice(0));
    },
    /** Cancels `owner`'s work of generations below `below` at its next submission. @param {string} owner @param {number} below */
    cancel(owner, below) {
      floor.set(owner, Math.max(floor.get(owner) ?? -Infinity, below));
      for (let k = waiting.length - 1; k >= 0; k--) { const w = waiting[k], why = dead(w.ticket, w.gen); if (why) { waiting.splice(k, 1); w.reject(why); } }
      if (!waiting.length) { clearRetry(); wakePump(); }
    },
    /** Rejects what waits and may not run any more (a photo closed: its tickets are `gone`). */
    sweep() { for (let k = waiting.length - 1; k >= 0; k--) { const w = waiting[k], why = dead(w.ticket, w.gen); if (why) { waiting.splice(k, 1); w.reject(why); } } if (!waiting.length) { clearRetry(); wakePump(); } },
    /** Whether a ticket may still run. @param {Ticket} t */ alive: (t) => !dead(t, gen),
    /** Throws if a ticket may not run any more. @param {Ticket} t */ check(t) { const why = dead(t, gen); if (why) throw why; },
    /** The device is gone: everything waiting rejects, and everything after is a new generation. */
    lost() { gen++; inflight.length = 0; out = 0; clearRetry(); for (const w of waiting.splice(0)) w.reject(new DeviceLost()); wakePump(); flushIdle(); },
    /** Whether work of at least `priority` waits (a long job's slices let it in: net-pace.js `busy`). @param {number} priority */
    wanted: (priority) => waiting.some((w) => (w.ticket.priority ?? 0) > priority),
    get stats() { return { waiting: waiting.length, inflight: inflight.length, granted, yields, held, longest, ahead: aheadNow(), gap, deepest, yieldMs, waitMs }; },
    get gen() { return gen; },
  };
  return s;
}
/** @typedef {ReturnType<typeof scheduler>} Scheduler */
