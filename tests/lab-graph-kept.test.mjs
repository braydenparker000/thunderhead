// A dragged control's drafts do no work twice (frontend/lab/engine/graph/eval.js `steady`, `through`, `dest`; the
// phone's run of 2026-12-10: 5 pictures a second, each of seven submissions). The geometry a tone control leaves alone
// is made once and kept from one draft to the next: until the geometry or the view changes, the caches below hold
// something new, a settled view is asked for, or the device is lost. A fused node with nothing to do for an edit hands
// its input on (no copy of it), and a layer made as one piece is written straight into the asker's surface. None of it
// changes a pixel: every picture here equals the one made the long way. CPU backend, the synthetic chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { nodeOf, registerNode } from '../frontend/lab/engine/graph/node.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20, OUT = { space: 'srgb', depth: 8, dither: true };
const until = async (ok, ms = 90_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 2)); } };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const SRC = { id: 'kp', kind: 'raf', w: 1500, h: 1100, phase: [2, 3] };
const FIT = { zoom: 1 / 3, cx: 750, cy: 550, w: 500, h: 367 }, ONE = { zoom: 1, cx: 750, cy: 550, w: 600, h: 400 };
const runs = (engine, id) => engine.timing[id]?.runs ?? 0;

/** The chain as it always was (the long way), or with the geometry `steady` (its key by `edit.turn`) and the finishing
 * pass handing its input on where `edit.sharp` is 0. */
function chain(o = {}) {
  registerTestNodes();
  registerNode({ ...nodeOf('t.warp'), keyFields: (edit) => ({ geometry: edit?.turn ?? 0 }), ...(o.kept ? { steady: true } : {}) });
  if (o.kept) registerNode({ ...nodeOf('t.finish'), through: (ctx) => (ctx.edit?.sharp === 0 ? 't.develop' : null) });
}
async function rig(scratch = 96) {
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB, caps: { scratch: scratch * MB } }) });
  const photo = await openPhoto(SRC, { engine, sink: 't.output' });
  const drawn = [];
  const vp = photo.viewport({ draw: (l) => { drawn.push(l); } }, { frame: () => new Promise((r) => setTimeout(r, 1)), around: false });
  /** One draft of `edit` at `view`, finger down. */
  const draft = async (edit, view) => { vp.draft(true); vp.show(edit, view, 'full'); await until(() => drawn.at(-1)?.tier === 'draft' && drawn.at(-1).edit === edit); return drawn.at(-1); };
  /** The settled picture of `edit` at `view`, finger up. */
  const settle = async (edit, view) => { vp.draft(false); vp.show(edit, view, 'full'); await until(() => drawn.at(-1)?.tier === 'full' && drawn.at(-1).edit === edit && !vp.busy()); return drawn.at(-1); };
  return { engine, photo, vp, drawn, draft, settle };
}
/** The pictures made the long way: a settled one, then a drag's drafts, for each view. @param {any[]} edits */
async function longWay(edits) {
  chain();
  const out = {};
  for (const [name, view] of [['fit', FIT], ['one', ONE]]) {
    const r = await rig();
    const first = await r.settle(edits[0], view), drafts = [];
    for (const e of edits.slice(1)) drafts.push((await r.draft(e, view)).words);
    out[name] = { first: first.words, drafts, warp: runs(r.engine, 't.warp'), finish: runs(r.engine, 't.finish') };
    r.vp.dispose();
  }
  return out;
}

test('a drag of a tone control makes the geometry once: every draft the same picture as the long way, fitted and at 100 %', async () => {
  const edits = [{ gain: 0 }, { gain: 1 }, { gain: 2 }, { gain: 3 }, { gain: 4 }];
  const long = await longWay(edits);
  chain({ kept: true });
  for (const [name, view] of [['fit', FIT], ['one', ONE]]) {
    const r = await rig();
    const first = await r.settle(edits[0], view);
    assert.ok(same(first.words, long[name].first), `${name}: the settled picture`);
    assert.equal(r.engine.kept, null, 'nothing is kept for a settled picture');
    const before = runs(r.engine, 't.warp');
    for (const [k, e] of edits.slice(1).entries()) assert.ok(same((await r.draft(e, view)).words, long[name].drafts[k]), `${name}: draft ${k + 1} is the picture made the long way`);
    assert.equal(runs(r.engine, 't.warp') - before, 1, `${name}: the geometry once for four drafts`);
    assert.ok(r.engine.kept && r.engine.kept.uses === 0, 'kept, and read by no job now');
    // the finger lifts: the ladder's settled view lets it go
    const last = await r.settle(edits.at(-1), view);
    assert.equal(r.engine.kept, null, 'let go when the settled view is asked for');
    assert.equal(last.tier, 'full');
    r.vp.dispose();
  }
  assert.ok(long.one.warp >= 4, 'the long way made it for every draft');
});

test('the kept geometry is made again when the geometry changes, when the caches hold something new, and after the device is lost', async () => {
  chain({ kept: true });
  const r = await rig(), e0 = { gain: 0 };
  await r.settle(e0, ONE);
  await r.draft({ gain: 1 }, ONE);
  const kept = r.engine.kept, n0 = runs(r.engine, 't.warp');
  assert.ok(kept);
  await r.draft({ gain: 2 }, ONE);
  assert.equal(r.engine.kept, kept); assert.equal(runs(r.engine, 't.warp'), n0, 'a tone change: the same one');
  // the geometry itself dragged: made for each frame, the last kept
  const turned = await r.draft({ gain: 2, turn: 1 }, ONE);
  assert.notEqual(r.engine.kept, kept); assert.equal(runs(r.engine, 't.warp'), n0 + 1);
  assert.equal(kept.dead, true, 'the one before was let go');
  // another view (a pan with the finger down): made over the new rectangle
  const k1 = r.engine.kept;
  await r.draft({ gain: 2, turn: 1 }, { ...ONE, cx: 700 });
  assert.notEqual(r.engine.kept, k1); assert.equal(runs(r.engine, 't.warp'), n0 + 2);
  // the caches below given something new by another request (a thumbnail's tiles elsewhere): a draft made afresh would read them
  const k2 = r.engine.kept, made = r.engine.made;
  await r.photo.render({ edit: { gain: 0 }, region: { x: 0, y: 0, w: 240, h: 240 }, level: 0, tier: 'full', purpose: 'thumb', output: OUT });
  assert.ok(r.engine.made > made, 'tiles were made');
  assert.equal(r.engine.kept, k2, 'a thumbnail is no settled view: nothing let go by it');
  await r.draft({ gain: 3, turn: 1 }, { ...ONE, cx: 700 });
  assert.notEqual(r.engine.kept, k2); assert.equal(runs(r.engine, 't.warp') >= n0 + 3, true, 'made again over the new tiles');
  // the device lost: nothing kept is ever handed out again
  r.engine.lose();
  assert.equal(r.engine.kept, null);
  const after = await r.draft({ gain: 4, turn: 1 }, { ...ONE, cx: 700 });
  chain();
  const ref = await rig();
  await ref.settle({ gain: 0 }, { ...ONE, cx: 700 });
  assert.ok(same(after.words, (await ref.draft({ gain: 4, turn: 1 }, { ...ONE, cx: 700 })).words), 'after the loss: the picture made the long way');
  assert.equal(turned.tier, 'draft');
  r.vp.dispose(); ref.vp.dispose();
});

test('where scratch is short the geometry is not kept (a sixth of it at most): made for each draft, as before', async () => {
  chain({ kept: true });
  const r = await rig(8);   // (a 600 × 400 view of one word a pixel is about 1 MB; a sixth of 8 MB is more: kept)
  await r.settle({ gain: 0 }, ONE);
  await r.draft({ gain: 1 }, ONE);
  assert.ok(r.engine.kept, 'small enough: kept');
  r.vp.dispose();
  const s = await rig(5);   // (a sixth of 5 MB is less than the megabyte the view's geometry takes; the draft itself still fits as one piece)
  await s.settle({ gain: 0 }, ONE);
  const n0 = runs(s.engine, 't.warp');
  await s.draft({ gain: 1 }, ONE); await s.draft({ gain: 2 }, ONE);
  assert.equal(s.engine.kept, null); assert.equal(runs(s.engine, 't.warp') - n0, 2, 'made for each draft');
  s.vp.dispose();
});

test('a finishing pass with nothing to do hands its input on: the same pictures, the pass never run; with an effect on it runs', async () => {
  const off = [{ gain: 1, sharp: 0 }, { gain: 2, sharp: 0 }, { gain: 3, sharp: 0 }];
  const long = await longWay(off);
  assert.ok(long.one.finish > 0, 'the long way ran it for every picture');
  chain({ kept: true });
  for (const [name, view] of [['fit', FIT], ['one', ONE]]) {
    const r = await rig();
    assert.ok(same((await r.settle(off[0], view)).words, long[name].first), `${name}: the settled picture`);
    for (const [k, e] of off.slice(1).entries()) assert.ok(same((await r.draft(e, view)).words, long[name].drafts[k]), `${name}: draft ${k + 1}`);
    assert.equal(runs(r.engine, 't.finish'), 0, `${name}: never run`);
    const on = await r.settle({ gain: 1, sharp: 2 }, view);
    assert.ok(runs(r.engine, 't.finish') > 0, 'an effect on: it runs');
    assert.equal(on.tier, 'full');
    r.vp.dispose();
  }
  // view = export still: a render for export of an edit whose finishing pass is off equals the long way's
  const region = { x: 300, y: 200, w: 480, h: 360 }, req = { edit: off[0], region, level: 0, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } };
  const a = await (await openPhoto(SRC, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) }), sink: 't.output' })).render(req);
  chain();
  const b = await (await openPhoto(SRC, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) }), sink: 't.output' })).render(req);
  assert.ok(same(a.words, b.words), 'the export');
});

test('a request made as one piece is written straight into the asker\'s surface (rows of its own stride); no copy is handed over', async () => {
  chain({ kept: true });
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) });
  const photo = await openPhoto(SRC, { engine, sink: 't.output' });
  const region = { x: 310, y: 205, w: 437, h: 301 }, req = { edit: { gain: 2 }, region, level: 0, tier: 'full', purpose: 'compare', output: OUT };
  const { eng, ev } = await photo.graph.current(), stride = Math.ceil(region.w / 64) * 64;
  const mine = { store: eng.backend.alloc(stride * region.h * 4), offset: 0, rect: region, stride, words: 1 };
  const got = [];
  await ev.evaluate({ node: 't.output', ctx: photo.graph.ctxOf(req), region, ticket: photo.graph.ticketOf(req), whole: true, dest: () => mine }, async (cell, srcs) => { got.push([cell, srcs]); });
  assert.equal(got.length, 1); assert.equal(got[0][1][0], mine, 'the asker\'s own surface, not a copy to gather');
  assert.ok(same(await eng.backend.read(mine), (await photo.render(req)).words), 'the same picture as a render');
  // a surface that does not hold the piece (another size) is not written: the piece comes as before
  const small = { store: eng.backend.alloc(64 * 64 * 4), offset: 0, rect: { x: region.x, y: region.y, w: 64, h: 64 }, stride: 64, words: 1 };
  const got2 = [];
  await ev.evaluate({ node: 't.output', ctx: photo.graph.ctxOf(req), region, ticket: photo.graph.ticketOf(req), whole: true, dest: () => small }, async (cell, srcs) => { got2.push(srcs[0]); });
  assert.notEqual(got2[0], small); assert.equal(got2[0].rect.w, region.w);
});
