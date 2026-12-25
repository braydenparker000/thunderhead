// The phone self-test's plan and memory (frontend/lab/selftest/plan.js): the stages of a run, a run kept across the
// page's reloads, a stage that killed the page marked and passed over (never tried twice), and the run judged in
// plain words: the shipped network not running, a reset in the editor as shipped, squares that disagree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../frontend/lab/selftest/plan.js';
import { seamScan } from '../frontend/lab/selftest/metrics.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

test('the plan: the editor as shipped first, then each suspect a stage, then a network a stage; full floats only beside half floats', () => {
  const full = P.planFor('full', true), keys = full.map((s) => s.key);
  assert.deepEqual(keys.slice(0, 2), ['editor-kept', 'editor-fresh'], 'the surest first: a later stage may kill the page');
  assert.ok(keys.indexOf('editor-fresh-oldbackdrop') > keys.indexOf('editor-fresh-nowarm'), 'the likeliest to reset the chip last of the editor\'s');
  assert.ok(keys.includes('engine-f32')); assert.ok(!P.planFor('full', false).some((s) => s.key === 'engine-f32'));
  assert.deepEqual(full.filter((s) => s.kind === 'engine').map((s) => s.flip.net || (s.flip.f32 ? 'f32' : 'shipped')), ['shipped', 'f32']);
  assert.equal(new Set(keys).size, keys.length);
  for (const s of full) { assert.ok(s.most >= 120_000 && s.most <= 600_000, `${s.key} is boxed`); if (s.kind === 'editor' && s.key !== 'editor-kept') assert.equal(s.flip.noKept, true, `${s.key} opens as if for the first time`); }
  assert.ok(full.reduce((t, s) => t + s.most, 0) / 60_000 < 60, 'even with every stage at its limit the run ends');
  assert.deepEqual(P.planFor('quick', true).map((s) => s.kind), ['editor', 'engine']);
});

test('a run is kept across reloads; a stage running when the page went is marked died and never tried again', () => {
  const st = mem(), run = P.begin('photo-1', 'full', true, 1000);
  P.save(run, st);
  assert.equal(P.load(st).id, 'photo-1'); assert.ok(P.going(run));
  assert.equal(P.start(run, 2000).key, 'editor-kept'); P.save(run, st);
  P.finish(run, { losses: [] }, 9000); P.save(run, st);
  assert.deepEqual([run.i, run.running, run.results['editor-kept'].stageS], [1, '', 7]);
  P.start(run, 10_000); P.save(run, st);   // the second stage begins... and the page dies
  const next = P.load(st);
  assert.equal(P.recover(next, 55_000), true);
  assert.deepEqual(next.results['editor-fresh'], { died: 1, afterS: 45 });
  assert.deepEqual([next.i, next.running, next.loads], [2, '', 1]);
  assert.equal(P.recover(next, 56_000), false, 'an ordinary reload between stages marks nothing');
  P.save(null, st); assert.equal(P.load(st), null);
  st.setItem(P.KEY, '{"v":1,"plan":[]}'); assert.equal(P.load(st), null, 'a run of an older page is not taken up');
});

test('judged: a pass says nothing failed; the shipped network not running, a reset as shipped and a page that died each fail in plain words', () => {
  const run = P.begin('p', 'full', true, 0), ok = { steps: { open: { ok: 1, ms: 900 } }, losses: [], pipeline: 'graph', model: { shipped: 'Anvil', ran: 'Anvil', fell: false } };
  for (const s of run.plan) {
    run.results[s.key] = s.kind === 'editor' ? ok
      : s.kind === 'engine' ? { first: { tier: 'best' }, model: { shipped: 'Anvil', ran: 'Anvil', fell: false }, shaders: { errors: [] }, places: [{ place: 0, starfish: { pass: true }, classic: { pass: true } }], seam: { cols: { over: 1.2, at: 300 }, rows: { over: 1.1, at: 20 } }, export: { made: 3, meanMs: 4200, firstMs: 9000, wholeS: 200 }, lost: [] }
        : { nets: [{ asked: 'shipped', kind: 'f16', ran: 'Anvil', errors: [], fell: [] }] };
  }
  let j = P.judge(run);
  assert.deepEqual([j.verdict, j.failed], ['pass', []]);
  assert.ok(j.notes.some((n) => /engine-auto: an export piece 4200 ms.*about 200 s/.test(n)));
  // the editor's own times and its slowest program, in words
  run.results['editor-kept'] = { ...ok, steps: { drag100: { sched: { ms: 2000, granted: 60, waitMs: 900, yieldMs: 300 }, nodes: { develop: [20, 400], output: [20, 150] } }, drag100long: { sched: { ms: 2000, granted: 80, waitMs: 1200, yieldMs: 300 }, nodes: { warp: [11, 300], output: [11, 150] } } }, timings: [{ kind: 'settle', stage: 'preview', ms: 9698 }, { kind: 'fine', first: 1, ms: 8402 }, { kind: 'fine', ms: 17814 }], shaders: { slow: [{ entry: 'warp', kb: 22.1, at: 3400, ms: 5406 }], devices: 3, ended: [{ at: 21252, why: 'destroyed' }, { at: 42370, why: 'destroyed' }] } };
  j = P.judge(run);
  assert.ok(j.notes.includes('editor-kept: a control dragged at 100 % drew 10.0 pictures a second; made the long way 5.5 (60 submissions, 900 ms behind the chip, 300 ms given to the page)'), j.notes.join(' | '));
  assert.ok(j.notes.includes('editor-kept: 3 graphics devices were made; one ended 21.3 s in (destroyed), 2 in all'), j.notes.join(' | '));
  assert.ok(j.notes.includes("editor-kept: the first fitted picture 9.7 s after it was asked; Starfish's first part 8.4 s after the zoom, all of the view 17.8 s"), j.notes.join(' | '));
  assert.ok(j.notes.includes('editor-kept: the slowest program to compile, warp (22.1 kB), took 5.4 s, asked 3.4 s in'), j.notes.join(' | '));
  run.results['editor-kept'] = ok;
  run.results['engine-auto'].model = { shipped: 'Anvil', ran: 'V3', fell: true, why: 'proof failed' };
  run.results['editor-fresh'] = { ...ok, losses: [{ t: 1 }, { t: 2 }] };
  run.results['editor-fresh-oldbackdrop'] = { ...ok, losses: [{ t: 1 }] };
  run.results['engine-f32'] = { died: 1, afterS: 31 };
  run.results['engine-auto'].places = [{ place: 0, starfish: { pass: false, why: 'seams 0.40 above the export\'s' } }];
  run.results['engine-auto'].seam = { cols: { over: 4.1, at: 448, grid: 957 }, rows: { over: 3.3, at: 9, grid: 400 } };
  delete run.results.shaders;
  j = P.judge(run);
  assert.equal(j.verdict, 'fail');
  assert.deepEqual(j.failed, [
    'editor-fresh: the graphics chip reset 2 times',
    'the shipped network Anvil did not run here; V3 did (proof failed)',
    'engine-auto: place 1 starfish: seams 0.40 above the export\'s',
    'engine-f32: the page died 31 s in',
    'shaders: not run',
  ]);
  assert.ok(j.notes.includes('editor-fresh-oldbackdrop: the graphics chip reset 1 time'), 'a suspect stage that resets the chip is a finding, not a failure of the editor as shipped');
  assert.ok(j.notes.some((n) => /engine-auto: a line 4.1 times.*column 448, on the network's block grid: a block border that shows/.test(n)));
  assert.ok(j.notes.some((n) => /engine-auto: a line 3.3 times.*row 9, off the block grid/.test(n)), 'a straight edge of the picture\'s own is said to be one');
});

test('the speed test: four stages with no photo, the shipped network first, each boxed; a page that dies keeps its rows', () => {
  const plan = P.planFor('speed', true);
  assert.deepEqual(plan.map((s) => [s.key, s.kind, s.part]), [['speed-anvil', 'speed', 'anvil'], ['speed-super', 'speed', 'super'], ['speed-ways', 'speed', 'ways'], ['speed-designs', 'speed', 'designs']], 'the shapes after the ways they are made by');
  for (const s of plan) assert.ok(s.budgetMs + 60_000 <= s.most && s.most <= 600_000, `${s.key}: time for the row under way when its budget ends`);
  assert.ok(plan[0].soakMs >= 45_000 && plan[0].soakMs < plan[0].budgetMs, 'long enough for a phone to warm');
  const run = P.begin('', 'speed', true, 0), st = mem();
  P.start(run, 0); run.results['speed-anvil'] = { windowMs: 1200, layers: [['stem', 60, 61]] }; P.save(run, st);   // (kept row by row)
  const next = P.load(st); P.recover(next, 20_000);
  assert.deepEqual(next.results['speed-anvil'], { windowMs: 1200, layers: [['stem', 60, 61]], died: 1, afterS: 20 });
  assert.equal(P.start(next, 21_000).key, 'speed-super', 'and the run goes on');
  const j = P.judge(next);
  assert.deepEqual(j.failed, ['speed-anvil: the page died 20 s in', 'speed-super: not run', 'speed-ways: not run', 'speed-designs: not run']);
  assert.ok(j.notes.includes('speed-anvil: the shipped network takes 1200 ms a window at first'), j.notes.join(' | '));
});

test('the speed test judged: the window cool and warm, the quickest way of each layer, each shape beside the shipped one; resets and errors fail it', () => {
  const run = P.begin('', 'speed', true, 0), row = (way, s, c, ms, more = {}) => ({ way, s, c, ms, mid: ms, off: 0.001, ...more });
  run.results = {
    'speed-anvil': { windowMs: 1201, firstMs: 1214, lastMs: 1480, soakS: 60, layers: [['stem', 60, 61], ['enc1', 100, 101], ['enc1', 102, 103], ['head', 0.4, 0.5]], lost: [], faults: [], timed: 'chip' },
    'speed-super': { lost: [], faults: [], supers: [{ name: 'anvil', at: 5, ms: 1200 }, { name: 'small', at: 10, ms: 610, share: 0.5 }, { name: 'large', at: 15, ms: 1000, share: 0.8 }, { name: 'small', at: 20, ms: 650, share: 0.52 }, { name: 'anvil', at: 25, ms: 1300 }] },
    'speed-ways': { peak: { gmacs: 210.4, buf: [80, 60, 21], tex: [90, 50, 25] }, best: { way: 'f43', N: 2, tex: true, rows: { f23: [[352, 64, 4], [88, 160, 8]], f43: [[352, 64, 8], [88, 160, 999]] }, bake: false, flatN: 2 }, lost: [], faults: [], drift: 1.12, ways: [
      row('f43', 352, 64, 30, { N: 4 }),
      row('now', 352, 64, 98.42, { last: 1 }), row('f23', 352, 64, 60, { N: 2, last: 1 }), row('f43', 352, 64, 41.3, { N: 2, rows: 8, off: 0.0123, last: 1 }), row('flat', 352, 64, 20, { N: 2, wrong: 1, off: 0.4 }), row('pw', 352, 64, 3.2), row('now', 88, 160, 7.5, { last: 1 }), row('f43', 88, 160, 9.1, { off: 0.02, rows: 22, last: 1 }), row('now', 176, 96, 20), row('f43', 176, 96, 10)] },
    'speed-designs': { lost: [], faults: [], cut: 1, drift: 0.9, head: { ms: 180, of: 1000 }, designs: [{ name: 'anvil', way: 'now', ms: 1100, full: 1298 }, { name: 'anvil', way: 'f43', ms: 660, full: 850, share: 0.66 },
      { name: 'slim', way: 'f43', ms: 440.4, full: 630, share: 0.502 }, { name: 'half', way: 'f43', ms: 300, full: 300, share: 0.24 }, { name: 'anvil', way: 'now', ms: 990, full: 1168 }, { name: 'slim', way: 'f23', ms: 430, full: 608, share: 0.52 }] },
  };
  let j = P.judge(run);
  assert.deepEqual([j.verdict, j.failed], ['pass', []]);
  assert.deepEqual(j.notes, [
    'speed-anvil: the shipped network takes 1214 ms a window at first, 1480 ms after 60 s without a rest (22 % slower)',
    'speed-anvil: most of its time: enc1 202 ms, stem 60 ms, head 0.4 ms',
    'speed-super: the shipped network\'s window: 1200 ms at first, 1300 ms at the end',
    "speed-super: Supercell, the small shape: 51 % of the shipped network's time (630 ms a window)",
    "speed-super: Supercell, the large shape: 80 % of the shipped network's time (1000 ms a window)",
    'speed-ways: the chip does at most 210 thousand million multiply-adds a second and reads 21 GB a second (25 from a texture)',
    'speed-ways: 64 channels at 352 px: quickest with large tiles, 41 ms against 98 ms as shipped (2.4 times as quick)',
    'speed-ways: 160 channels at 88 px: nothing beat the shipped way (7.5 ms)',
    'speed-ways: 96 channels at 176 px: quickest with large tiles, 10 ms against 20 ms as shipped (2.0 times as quick)',
    'speed-ways: best made 8 outputs at once, the weights in a texture, large tiles 8 rows at a time at 352 px, 22 rows at a time at 88 px',
    'speed-ways: large tiles are off by at most 2.00 % of what a layer gives',
    'speed-ways: 1 way not exact enough to use (no tiles at 352 px)',
    'speed-ways: the chip was 12 % slower at the end than at the start',
    'speed-designs: the shipped network, with its head: 1298 ms at first, 1168 ms at the end',
    "speed-designs: the shipped shape, with its head: 66 % of the shipped network's time with large tiles (850 ms)",
    "speed-designs: shape slim, with its head: 50 % of the shipped network's time with large tiles (630 ms), 52 % with small tiles (608 ms)",
    "speed-designs: shape half, with its head: 24 % of the shipped network's time with large tiles (300 ms)",
    'speed-designs: the chip was 10 % quicker at the end than at the start',
    'speed-designs: out of time before everything was tried',
  ]);
  // with no time for the head the words say it is left out
  run.results['speed-designs'] = { designs: [{ name: 'anvil', way: 'now', ms: 1100 }, { name: 'slim', way: 'best', ms: 440, share: 0.4 }], head: null, drift: 1.02 };
  assert.deepEqual(P.judge(run).notes.filter((n) => n.startsWith('speed-designs')), ['speed-designs: the shipped network, its head left out: 1100 ms', "speed-designs: shape slim, its head left out: 40 % of the shipped network's time each layer its quickest way (440 ms)"]);
  run.results['speed-ways'].ways.push(row('dw', 352, 64, undefined, { err: 'out-of-memory: no room' }));
  run.results['speed-designs'] = { lost: ['the chip reset'], faults: [{ where: 'gpu', err: 'a pass was refused' }], hidden: 1, timed: 'clock', designs: [{ name: 'six', way: 'f43', err: 'mapping failed' }] };
  delete run.results['speed-anvil'];
  j = P.judge(run);
  assert.deepEqual(j.failed, [
    'speed-anvil: not run',
    'speed-ways: 64 channels at 352 px, each channel by itself: out-of-memory: no room',
    'speed-designs: the graphics chip reset 1 time',
    'speed-designs: six, large tiles: mapping failed',
    'speed-designs: the graphics chip said 1 error (a pass was refused)',
  ]);
  assert.deepEqual(j.notes.filter((n) => n.startsWith('speed-designs')), ['speed-designs: the page was not in front all the while, so its times say little', "speed-designs: timed by the page's clock: this browser does not tell the chip's own"]);
});

test('a block border that shows is found where it is; a picture\'s own texture is not taken for one', () => {
  const W = 1024, H = 640, make = (/** @type {(x: number, y: number) => number} */ add) => {
    const d = new Uint8ClampedArray(W * H * 4); let r = 12345;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { r = (r * 1664525 + 1013904223) >>> 0; const v = 120 + 30 * Math.sin(x / 90) * Math.cos(y / 70) + ((r >>> 16) % 5) - 2 + add(x, y), i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    return { data: d, width: W, height: H };
  };
  const clean = seamScan(make(() => 0));
  assert.ok(clean.cols.over < 1.6 && clean.rows.over < 1.6, `texture alone reads ${clean.cols.over} and ${clean.rows.over}`);
  const col = seamScan(make((x) => (x >= 448 ? 6 : 0)));
  assert.equal(col.cols.at, 448); assert.ok(col.cols.over > 2.5, `a six-level step down column 448 reads ${col.cols.over}`); assert.ok(col.rows.over < 1.6);
  const row = seamScan(make((x, y) => (y >= 300 ? -5 : 0)));
  assert.equal(row.rows.at, 300); assert.ok(row.rows.over > 2.5); assert.ok(row.cols.over < 1.6);
});
