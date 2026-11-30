// net-pace.js on a made-up GPU with its own clock: a 1056 window of Starfish v0.2.0 as the Winograd path lays it out
// (cut, prep, 11 layers x 44 strips of [in, gemm, out], head, place), each workgroup costing what it might on a phone.
// Whole Winograd strips go together, several to a submission, so a window takes a small share of the submissions it
// took a pass or two at a time (1020); every pass is still dispatched once, in order, each sliced pass's blocks once
// each with the right first block named (so the sums are the sums of a window made in one go); the GPU is kept busy;
// the page is still let draw during the window; and a stop is honoured.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { paced, SLICE_MS } from '../frontend/lab/engine/net-pace.js';

// the clock: things happen in the order of their time, and the clock is at the time of what happens
let now = 0, pumping = false;
const events = /** @type {{ t: number, fn: () => void }[]} */ ([]);
const at = (t, fn) => { events.push({ t, fn }); events.sort((a, b) => a.t - b.t); if (!pumping) { pumping = true; setImmediate(pump); } };
function pump() { const e = events.shift(); if (!e) { pumping = false; return; } now = Math.max(now, e.t); e.fn(); setImmediate(pump); }
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true, writable: true });
let frames = /** @type {number[]} */ ([]);
globalThis.requestAnimationFrame = (cb) => { at(Math.ceil((now + 0.001) / 16.667) * 16.667, () => { frames.push(now); cb(now); }); return 0; };
beforeEach(() => { frames = []; });

// a window's passes, with pipelines made objects (as GPUComputePipelines are), and what each one's workgroup costs, ms
const P = Object.fromEntries(['cut', 'prep', 'wIn', 'wGemm', 'wOut', 'head', 'place'].map((n) => [n, { name: n }]));
const COST = new Map([[P.cut, 0.0003], [P.prep, 0.0004], [P.wIn, 0.0004], [P.wGemm, 0.0021], [P.wOut, 0.0004], [P.head, 0.0115], [P.place, 0.0006]]);
function window1056() {
  const passes = [[P.cut, 'cut', 132, 132, 1, false, 0], [P.prep, 'prep', 44, 44, 1, false, 1]];
  for (let li = 0; li < 11; li++) {
    const ci4 = li === 0 ? 4 : li >= 8 ? 32 : 16, co4 = li >= 7 && li < 10 ? 32 : li === 10 ? 7 : 16;
    for (let s = 0; s < 44; s++) passes.push([P.wIn, `in${li}.${s}`, 22, 1, ci4, false, 2 + li], [P.wGemm, `gm${li}.${s}`, 22, Math.ceil(co4 / 8), 16, true, 2 + li], [P.wOut, `ou${li}.${s}`, 22, 1, co4, false, 2 + li]);
  }
  passes.push([P.head, 'head', 22, 22, 36, true, 13], [P.place, 'place', 123, 123, 1, false, 14]);
  return passes;
}

/** The made-up GPU: one submission after another, each as long as its workgroups cost; `subs` what it was given,
 * each dispatch with the first block its window's settings named when it was submitted. */
function gpu() {
  let free = 0, z0 = 0;
  const subs = [];
  const device = {
    queue: {
      writeBuffer(_b, off, data) { if (off === 8) z0 = data[0]; },
      submit([list]) { const ms = list.reduce((s, d) => s + COST.get(d.pipe) * d.a * d.b * d.c, 0); free = Math.max(free, now) + ms; subs.push({ list: list.map((d) => ({ ...d, z0 })), ms }); },
      onSubmittedWorkDone() { const end = free; return new Promise((r) => at(end, r)); },
    },
    createCommandEncoder() {
      const list = [];
      let pipe = null;
      return { beginComputePass: () => ({ setPipeline(p) { pipe = p; }, setBindGroup() {}, dispatchWorkgroups(a, b, c) { list.push({ pipe, a, b, c }); }, end() {} }), finish: () => list };
    },
  };
  return { device, subs };
}

/** Every pass dispatched once and in order, a sliced pass's blocks each once, in order, with its first block named. */
function sameWork(passes, subs) {
  const done = subs.flatMap((s) => s.list);
  let k = 0;
  for (const [pipe, bind, a, b, c, can] of passes) {
    let z = 0;
    while (z < c) {
      const d = done[k++];
      assert.ok(d && d.pipe === pipe && d.a === a && d.b === b, `pass ${bind} at ${k - 1}`);
      if (!can) { assert.equal(d.c, c, `${bind} whole`); z = c; continue; }
      assert.equal(d.z0, z, `${bind}: its first block is named (${z})`);
      z += d.c;
    }
    assert.equal(z, c, `${bind}: each block once`);
  }
  assert.equal(k, done.length, 'nothing more');
}

test('whole Winograd strips go together: a window in a small share of the submissions, the same work, the page still drawn', async () => {
  const { device, subs } = gpu(), passes = window1056();
  for (const turn of ['first', 'second', 'third']) {
    subs.length = 0; frames = [];
    const t0 = now;
    assert.equal(await paced(/** @type {any} */ (device), passes, /** @type {any} */ ({}), { aim: SLICE_MS }), true);
    const took = now - t0, work = subs.reduce((s, x) => s + x.ms, 0), longest = subs.reduce((m, x) => Math.max(m, x.ms), 0);
    sameWork(passes, subs);
    const fused = subs.filter((s) => [P.wIn, P.wGemm, P.wOut].every((p) => s.list.some((d) => d.pipe === p && (p !== P.wGemm || d.c === 16)))).length;
    const gaps = frames.map((r, j) => r - (frames[j - 1] ?? t0));
    console.log(`# ${turn} window: ${subs.length} submissions (${passes.length} passes; 1020 a pass or two at a time), ${fused} with whole strips, GPU ${Math.round(work)} ms of work in ${Math.round(took)} ms, ${frames.length} frames let through (longest between ${Math.max(...gaps).toFixed(1)} ms), longest submission ${longest.toFixed(1)} ms`);
    assert.ok(subs.length * 5 < 1020, `submissions cut by more than five times (${subs.length})`);
    if (turn !== 'first') assert.ok(subs.length * 8 < 1020, `and more once it has learnt the window (${subs.length})`);
    assert.ok(fused > 50, `whole strips go together (${fused})`);
    assert.ok(took < work * 1.1 + 20, `the GPU is kept busy: ${Math.round(took)} ms for ${Math.round(work)} ms of work`);
    assert.ok(frames.length >= Math.floor(took / (2 * SLICE_MS + 34)), `the page is let draw during it (${frames.length} frames in ${Math.round(took)} ms)`);
    assert.ok(Math.max(...gaps) < 2 * SLICE_MS + 2 * longest + 17, `never long without a frame (${Math.max(...gaps).toFixed(1)} ms)`);
    assert.ok(longest < 2 * SLICE_MS, `each submission near the aim (${longest.toFixed(1)} ms)`);
  }
});

test('input waiting lets a frame through at once; a stop leaves the rest undone', async () => {
  const { device, subs } = gpu(), passes = window1056();
  let asked = 0;
  Object.defineProperty(globalThis, 'navigator', { value: { scheduling: { isInputPending: () => ++asked % 5 === 0 } }, configurable: true, writable: true });
  try {
    assert.equal(await paced(/** @type {any} */ (device), passes, /** @type {any} */ ({}), {}), true);
    sameWork(passes, subs);
    assert.ok(asked > 0 && frames.length >= Math.floor(asked / 5) - 1, `a frame each time input waited (${frames.length} for ${asked} asked)`);
  } finally { Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true, writable: true }); }
  subs.length = 0;
  let n = 0;
  assert.equal(await paced(/** @type {any} */ (device), passes, /** @type {any} */ ({}), { stop: () => ++n >= 3 }), false);
  assert.ok(subs.length <= 4, `stopped after the third (${subs.length} submitted)`);
});
