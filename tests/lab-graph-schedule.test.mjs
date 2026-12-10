// The render graph's scheduler (frontend/lab/engine/graph/schedule.js, §1.7) on a made-up GPU with its own clock: one
// stream; priority, then rank (centre-out), then first come; a newer generation of an owner, or an aborted signal,
// cancels at the next submission without recording anything; the page gets the main thread at least every MAIN_MS
// whatever the jobs do; at most AHEAD submissions wait behind the one the GPU runs; while a finger is down only light
// work runs; background work waits for the editor's front; a device loss rejects everything waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduler, Cancelled, DeviceLost, MAIN_MS, AHEAD, MOST } from '../frontend/lab/engine/graph/schedule.js';

/** A clock that only moves when told, a GPU that takes `gpuMs` a submission, the page's yields counted. */
function rig(o = {}) {
  let now = 0, gpuFree = 0, flying = 0, mostFlying = 0;
  const log = [], yields = [];
  const backend = {
    submit(build) {
      const rec = { names: [] }; build(rec);
      now += o.cpuMs ?? 0;   // recording costs the main thread
      gpuFree = Math.max(gpuFree, now) + (o.gpuMs ?? 1); flying++; mostFlying = Math.max(mostFlying, flying);
      log.push(...rec.names);
      const end = gpuFree;
      return { done: new Promise((r) => setTimeout(() => { now = Math.max(now, end); flying--; r(); }, 0)) };
    },
  };
  const s = scheduler(backend, { now: () => now, pause: () => new Promise((r) => setTimeout(() => { yields.push(now); r(); }, 0)), busy: o.busy || (() => false), front: o.front, mainMs: o.mainMs, ahead: o.ahead });
  const job = (name, ticket) => s.submit(ticket, (rec) => rec.names.push(name));
  return { s, log, yields, job, clock: { get now() { return now; }, set now(v) { now = v; } }, get mostFlying() { return mostFlying; } };
}

test('priority first, then rank (centre-out), then first come', async () => {
  const { s, log, job } = rig({ mainMs: 0 });   // a yield before every grant: all are waiting when the first is chosen
  await Promise.all([
    job('prefetch', { priority: 5 }), job('upgrade', { priority: 50 }), job('view-far', { priority: 100, rank: 9 }),
    job('export', { priority: 60 }), job('view-centre', { priority: 100, rank: 0 }), job('view-centre-2', { priority: 100, rank: 0 }), job('look', { priority: 20 }),
  ]);
  assert.deepEqual(log, ['view-centre', 'view-centre-2', 'view-far', 'export', 'upgrade', 'look', 'prefetch']);
  await s.idle();
});

test('a newer generation of an owner cancels the older at its next submission; others are untouched; a signal aborts', async () => {
  const { s, log, job } = rig({ mainMs: 0 });
  const old = [job('v1-a', { owner: 'view', generation: 1, priority: 100 }), job('v1-b', { owner: 'view', generation: 1, priority: 100 })];
  const other = job('export', { owner: 'export', generation: 1, priority: 60 });
  s.cancel('view', 2);
  const ac = new AbortController(), aborted = job('signal', { priority: 100, signal: ac.signal });
  ac.abort();
  const fresh = job('v2', { owner: 'view', generation: 2, priority: 100 });
  for (const p of old) await assert.rejects(p, Cancelled);
  await assert.rejects(aborted, (e) => e.name === 'AbortError');
  await other; await fresh;
  assert.deepEqual(log, ['v2', 'export'], 'nothing of the cancelled was recorded');
  await assert.rejects(job('late', { owner: 'view', generation: 1 }), Cancelled, 'an old generation submitting late is refused at once');
  assert.equal(s.alive({ owner: 'view', generation: 1 }), false); assert.equal(s.alive({ owner: 'view', generation: 2 }), true);
});

test('the page gets the main thread at least every MAIN_MS, however much is queued', async () => {
  const r = rig({ cpuMs: 3, gpuMs: 0.5 });
  const all = Array.from({ length: 60 }, (_, k) => r.job(`j${k}`, { priority: 100 }));
  await Promise.all(all);
  await r.s.idle();
  assert.equal(r.log.length, 60);
  assert.ok(r.yields.length >= Math.floor((60 * 3) / (MAIN_MS + 3)), `yields ${r.yields.length}`);
  assert.ok(r.s.stats.longest <= MAIN_MS + 3 + 1e-9, `longest stretch ${r.s.stats.longest} ms (cap ${MAIN_MS} + one submission)`);
});

test('at most AHEAD submissions wait behind the one the GPU runs', async () => {
  const r = rig({ gpuMs: 20 });
  await Promise.all(Array.from({ length: 12 }, (_, k) => r.job(`j${k}`, { priority: 100 })));
  await r.s.idle();
  assert.ok(r.mostFlying <= AHEAD + 1, `in flight at most ${r.mostFlying}`);
});

test('a GPU that gets through small submissions quickly is given more of them at once, never more than MOST', async () => {
  const r = rig({ gpuMs: 1 });
  await Promise.all(Array.from({ length: 80 }, (_, k) => r.job(`j${k}`, { priority: 100 })));
  await r.s.idle();
  assert.ok(r.mostFlying > AHEAD + 1 && r.mostFlying <= MOST + 1, `in flight at most ${r.mostFlying} (the queue grew past ${AHEAD}, ${r.s.stats.ahead} now)`);
});

test('while a finger is down only light work runs (drafts, class A); the rest waits for the lift', async () => {
  let finger = true;
  const r = rig({ busy: () => finger });
  const heavy = r.job('starfish', { priority: 100 }), light = r.job('draft', { priority: 100, light: true });
  await light;
  assert.deepEqual(r.log, ['draft']);
  await new Promise((res) => setTimeout(res, 5));
  assert.deepEqual(r.log, ['draft'], 'still waiting');
  assert.ok(r.s.stats.held > 0);
  finger = false;
  await heavy;
  assert.deepEqual(r.log, ['draft', 'starfish']);
});

test('background work (below 50) waits for the editor\'s front (work.js turn); a view does not', async () => {
  let open = /** @type {() => void} */ (() => {});
  const gate = new Promise((r) => { open = r; });
  const r = rig({ front: () => gate });
  const bg = r.job('prefetch', { priority: 5 });
  await new Promise((res) => setTimeout(res, 5));
  const view = r.job('view', { priority: 100 });
  await view;
  assert.deepEqual(r.log, ['view']);
  open(); await bg;
  assert.deepEqual(r.log, ['view', 'prefetch']);
});

test('a device loss rejects everything waiting with DeviceLost; what comes after runs on the new generation', async () => {
  const { s, log, job } = rig({ mainMs: 0 });
  const a = job('a', { priority: 100 }), b = job('b', { priority: 100 });
  s.lost();
  await assert.rejects(a, DeviceLost); await assert.rejects(b, DeviceLost);
  await job('c', { priority: 100 });
  assert.deepEqual(log, ['c']); assert.equal(s.gen, 1);
});

test('wanted: a long job can tell more pressing work waits (to slice finer)', async () => {
  const { s, job } = rig({ mainMs: 0 });
  const p = [job('export', { priority: 60 }), job('view', { priority: 100 })];
  assert.equal(s.wanted(60), true); assert.equal(s.wanted(100), false);
  await Promise.all(p);
  assert.equal(s.wanted(0), false);
});

test('turn: respects priority, finger pause, cancellation and device loss without submitting empty GPU work', async () => {
  let finger = true;
  const r = rig({ busy: () => finger });
  const waiting = r.s.turn({ owner: 'view', generation: 1, priority: 100 });
  await new Promise((res) => setTimeout(res, 5));
  assert.equal(r.s.stats.granted, 0, 'no GPU submission made by turn()');
  finger = false;
  await waiting;
  assert.equal(r.s.stats.granted, 0, 'still zero empty GPU submissions');
  r.s.cancel('view', 2);
  await assert.rejects(r.s.turn({ owner: 'view', generation: 1, priority: 100 }), Cancelled);
  finger = true;
  const lostTurn = r.s.turn({ owner: 'view', generation: 2, priority: 100 });
  r.s.lost();
  await assert.rejects(lostTurn, DeviceLost);
});

test('light work wakes a finger-held pump immediately instead of waiting a full 16 ms frame', async () => {
  let finger = true;
  const log = [];
  const s = scheduler({ submit(build) { const rec = []; build(rec); log.push(...rec); return { done: Promise.resolve() }; } }, { busy: () => finger });
  const heavy = s.submit({ priority: 100 }, (r) => r.push('heavy'));
  await new Promise((r) => setTimeout(r, 2));   // pump is now sleeping in the 16 ms finger wait
  const t0 = performance.now();
  for (let i = 0; i < 6; i++) await s.submit({ priority: 100, light: true }, (r) => r.push(`d${i}`));
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 45, `6 light submits should not hit 6x16ms lock-out (took ${elapsed.toFixed(1)} ms)`);
  assert.deepEqual(log, ['d0', 'd1', 'd2', 'd3', 'd4', 'd5']);
  finger = false;
  await heavy;
  assert.equal(log[6], 'heavy');
});

test('front() rejection retries background work and lost() ignores stale GPU completions', async () => {
  let calls = 0;
  let resolveOld = /** @type {() => void} */ (() => {});
  const s = scheduler({
    submit(build) {
      build({});
      if (calls === 0) { calls++; return { done: new Promise((r) => { resolveOld = () => r(undefined); }) }; }
      return { done: Promise.resolve() };
    },
  }, { front: () => (calls++ < 2 ? Promise.reject(new Error('transient')) : Promise.resolve()) });
  await s.submit({ priority: 100 }, () => {});
  s.lost();
  resolveOld();   // stale pre-loss completion arrives after lost()
  await new Promise((r) => setTimeout(r, 10));
  await s.submit({ priority: 100 }, () => {});
  const bg = s.submit({ priority: 5 }, () => {});
  await bg;
  await s.idle();
  assert.ok(s.stats.deepest >= 1 && s.stats.ahead >= AHEAD);
});

test('the stream counts its own waiting (the phone\'s reports): ms behind the GPU\'s queue, apart from ms given to the page', async () => {
  // a GPU of 5 ms a submission, one queued behind the one running: eight submissions wait behind its queue, never on the page
  const { s, job } = rig({ gpuMs: 5, ahead: 1, mainMs: 1e9 });
  for (let k = 0; k < 8; k++) await job(`j${k}`, { priority: 100 });
  await s.idle();
  assert.ok(s.stats.waitMs >= 20, `behind the GPU: ${s.stats.waitMs} ms`);
  assert.equal(s.stats.yieldMs, 0); assert.equal(s.stats.yields, 0);
  // and a stream that never waits for the GPU counts none
  const free = rig({ gpuMs: 0, ahead: 64, mainMs: 1e9 });
  for (let k = 0; k < 8; k++) await free.job(`f${k}`, { priority: 100 });
  await free.s.idle();
  assert.equal(free.s.stats.waitMs, 0);
});
