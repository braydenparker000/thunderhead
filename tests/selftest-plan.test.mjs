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
  assert.ok(keys.indexOf('editor-fresh-oldbackdrop') > keys.indexOf('editor-fresh-hardcaps'), 'the likeliest to reset the chip last of the editor\'s');
  assert.ok(keys.includes('engine-f32')); assert.ok(!P.planFor('full', false).some((s) => s.key === 'engine-f32'));
  assert.deepEqual(full.filter((s) => s.kind === 'engine').map((s) => s.flip.net || (s.flip.f32 ? 'f32' : 'shipped')), ['shipped', 'f32', 'v3', 'starfish']);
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
      : s.kind === 'engine' ? { first: { tier: 'best' }, model: { shipped: 'Anvil', ran: s.flip.net === 'v3' ? 'V3' : 'Anvil', fell: s.flip.net === 'v3' }, shaders: { errors: [] }, places: [{ place: 0, starfish: { pass: true }, classic: { pass: true } }], seam: { cols: { over: 1.2, at: 300 }, rows: { over: 1.1, at: 20 } }, export: { made: 3, meanMs: 4200, firstMs: 9000, wholeS: 200 }, lost: [] }
        : { nets: [{ asked: 'shipped', kind: 'f16', ran: 'Anvil', errors: [], fell: [] }] };
  }
  let j = P.judge(run);
  assert.deepEqual([j.verdict, j.failed], ['pass', []], 'V3 asked for and run is no fall-back');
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
  run.results['engine-v3'] = { died: 1, afterS: 31 };
  run.results['engine-starfish'].places = [{ place: 0, starfish: { pass: false, why: 'seams 0.40 above the export\'s' } }];
  run.results['engine-starfish'].seam = { cols: { over: 4.1, at: 448, grid: 957 }, rows: { over: 3.3, at: 9, grid: 400 } };
  delete run.results.shaders;
  j = P.judge(run);
  assert.equal(j.verdict, 'fail');
  assert.deepEqual(j.failed, [
    'editor-fresh: the graphics chip reset 2 times',
    'the shipped network Anvil did not run here; V3 did (proof failed)',
    'engine-v3: the page died 31 s in',
    'engine-starfish: place 1 starfish: seams 0.40 above the export\'s',
    'shaders: not run',
  ]);
  assert.ok(j.notes.includes('editor-fresh-oldbackdrop: the graphics chip reset 1 time'), 'a suspect stage that resets the chip is a finding, not a failure of the editor as shipped');
  assert.ok(j.notes.some((n) => /engine-starfish: a line 4.1 times.*column 448, on the network's block grid: a block border that shows/.test(n)));
  assert.ok(j.notes.some((n) => /engine-starfish: a line 3.3 times.*row 9, off the block grid/.test(n)), 'a straight edge of the picture\'s own is said to be one');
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
