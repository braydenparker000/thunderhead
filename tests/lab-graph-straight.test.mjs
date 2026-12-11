// Straight to Starfish at 100 % (frontend/lab/engine/graph/present.js, present-spread.js; §1.8): where a picture already
// covers a new 100 % view (the fitted one, after a double tap), Starfish wanted and to be had, no standard layer is made
// first: Starfish's parts come up over the shown picture spread to 100 %, each part the finished picture there, the whole
// a render of the view. Not to be had (its memory): the standard full layer, the badge saying why. A photo that is not
// X-Trans, Starfish capped off (a cap of full) and the Method Classic climb the ladder as before. CPU backend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { SCALE } from '../frontend/lab/engine/graph/grid.js';
import { soonest } from '../frontend/lab/engine/graph/present.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20, OUT = { space: 'srgb', depth: 8, dither: true };
const until = async (ok, ms = 90_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 2)); } };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

async function rig(o = {}) {
  registerTestNodes(o.nodes);
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) });
  const src = { id: 'sf', kind: 'raf', w: 1500, h: 1100, phase: [2, 3] };
  const photo = await openPhoto(src, { engine, sink: 't.output' });
  photo.meta.xtrans = o.xtrans ?? true;   // (the test chain's own photo: as an X-Trans RAF says)
  const ref = await openPhoto(src, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) }), sink: 't.output' });
  const drawn = [], parts = [], stages = [];
  const vp = photo.viewport({ draw: (l) => { drawn.push(l); }, part: async (p) => { parts.push({ cell: p.cell, rect: p.rect, words: await engine.backend.read(p.back), after: drawn.length }); } },
    { onStage: (s) => stages.push({ ...s }), frame: () => new Promise((r) => setTimeout(r, 1)), around: false, ...(o.again ? { again: o.again } : {}) });
  const render = async (edit, region, level, tier) => (await ref.render({ edit, region, level, tier, purpose: 'view', output: OUT })).words;
  return { engine, photo, vp, drawn, parts, stages, render };
}
const FIT = { zoom: 1 / 3, cx: 750, cy: 550, w: 500, h: 367 }, ONE = { zoom: 1, cx: 750, cy: 550, w: 1100, h: 700 };

test('a double tap from the fitted view goes straight to Starfish, part by part over the fitted picture spread; no standard layer first', async () => {
  const { engine, vp, drawn, parts, render } = await rig();
  const edit = { gain: 2 };
  vp.show(edit, FIT, 'best');
  await until(() => drawn.at(-1)?.tier === 'full');
  const fitted = drawn.at(-1), n = drawn.length, block0 = engine.timing['t.block']?.runs ?? 0;
  vp.show(edit, ONE, 'best');
  await until(() => drawn.length > n && drawn.at(-1).level === 0);
  assert.deepEqual(drawn.slice(n).map((l) => `${l.tier}@${l.level}`), ['best@0'], 'no preview or full layer at 100 % first');
  const best = drawn.at(-1);
  assert.ok(same(best.words, await render(edit, best.region, 0, 'best')), 'the whole is a render of the view');
  assert.ok(parts.length >= 4, `parts (${parts.length})`); assert.ok(parts.every((p) => p.after === n), 'between the fitted layer and the whole Starfish one');
  const W = best.rect.w, s = SCALE[fitted.level], fw = fitted.rect.w, last = parts.at(-1).cell;
  for (const [k, p] of parts.entries()) {
    const c = p.cell, at = (x, y) => (y - p.rect.y) * W + (x - p.rect.x);
    for (const [x, y] of [[c.x, c.y], [c.x + c.w - 1, c.y + c.h - 1], [c.x + (c.w >> 1), c.y + (c.h >> 1)]]) assert.equal(p.words[at(x, y)], best.words[at(x, y)], `part ${k} is the finished picture`);
    if (k === 0) {   // what is not made yet is the fitted picture, spread (nearest)
      const fx = Math.floor(last.x / s) - fitted.rect.x, fy = Math.floor(last.y / s) - fitted.rect.y;
      assert.equal(p.words[at(last.x, last.y)], fitted.words[fy * fw + fx], 'not made yet: the fitted picture there');
    }
  }
  assert.ok((engine.timing['t.block']?.runs ?? 0) > block0);
  vp.dispose();
});

test('Starfish not to be had (its memory): straight from the fitted view to the standard full layer, the badge saying why', async () => {
  const { vp, drawn, render } = await rig({ nodes: { reserve: 600 * MB } });
  const edit = { gain: 1 };
  vp.show(edit, FIT, 'best');
  await until(() => drawn.at(-1)?.tier === 'full');
  const n = drawn.length;
  vp.show(edit, ONE, 'best');
  await until(() => drawn.length > n && drawn.at(-1).level === 0 && vp.stage().making === null);
  assert.deepEqual(drawn.slice(n).map((l) => `${l.tier}@${l.level}`), ['full@0']);
  assert.ok(same(drawn.at(-1).words, await render(edit, drawn.at(-1).region, 0, 'full')));
  assert.match(vp.stage().why || '', /not enough memory now/);
  vp.dispose();
});

test('no straight Starfish for a cap of full (Starfish off), a photo that is not X-Trans: full first (no preview under the fitted picture); nothing shown yet: the whole ladder', async () => {
  // (under the fitted picture no preview at 100 %: the full layer is the first, item D)
  for (const c of [{ cap: 'full', want: ['full@0'] }, { xtrans: false, want: ['full@0', 'best@0'] }]) {
    const { vp, drawn } = await rig({ xtrans: c.xtrans });
    const edit = c.edit || { gain: 1 }, cap = c.cap || 'best';
    vp.show(edit, FIT, cap);
    await until(() => drawn.at(-1)?.tier === 'full');
    const n = drawn.length;
    vp.show(edit, ONE, cap);
    await until(() => drawn.at(-1)?.level === 0 && `${drawn.at(-1).tier}@0` === c.want.at(-1) && vp.stage().making === null, 20_000).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify({ c, drawn: drawn.map((l) => `${l.tier}@${l.level}`), stage: vp.stage() })}`); });
    assert.deepEqual(drawn.slice(n).map((l) => `${l.tier}@${l.level}`), c.want, JSON.stringify(c));
    vp.dispose();
  }
  // nothing shown yet and Starfish not to be had part by part (not X-Trans): the whole ladder, as ever
  const { vp, drawn } = await rig({ xtrans: false });
  vp.show({ gain: 1 }, ONE, 'best');
  await until(() => drawn.at(-1)?.tier === 'best');
  assert.deepEqual(drawn.map((l) => l.tier), ['preview', 'full', 'best'], 'nothing shown yet: the ladder');
  vp.dispose();
});

test('a 100 % view no picture covers (a pan, a jump): the preview, then Starfish over it part by part; no standard full layer between', async () => {
  const { engine, vp, drawn, parts, render } = await rig({ nodes: { producers: true } });
  const edit = { gain: 2 };
  vp.show(edit, ONE, 'best');   // (nothing shown yet)
  await until(() => drawn.at(-1)?.tier === 'best' && vp.stage().making === null);
  assert.deepEqual(drawn.map((l) => `${l.tier}@${l.level}`), ['preview@0', 'best@0']);
  const pre = drawn[0], best = drawn[1], W = best.rect.w, last = parts.at(-1).cell;
  assert.ok(same(best.words, await render(edit, best.region, 0, 'best')), 'the whole is a render of the view');
  assert.ok(parts.length >= 4, `parts (${parts.length})`); assert.ok(parts.every((p) => p.after === 1), 'between the preview and the whole Starfish layer');
  for (const [k, p] of parts.entries()) {
    const c = p.cell, at = (x, y) => (y - p.rect.y) * W + (x - p.rect.x);
    for (const [x, y] of [[c.x, c.y], [c.x + c.w - 1, c.y + c.h - 1], [c.x + (c.w >> 1), c.y + (c.h >> 1)]]) assert.equal(p.words[at(x, y)], best.words[at(x, y)], `part ${k} is the finished picture`);
    if (k === 0) assert.equal(p.words[at(last.x, last.y)], pre.words[at(last.x, last.y)], 'not made yet: the preview there');
  }
  // a pan: never a full layer (this small photo's caches hold most of the panned view: Starfish at once, or over a preview)
  const n = drawn.length;
  vp.moving(true); vp.show(edit, { ...ONE, cx: 400, cy: 380 }, 'best'); vp.moving(false);
  await until(() => drawn.length > n && drawn.at(-1).tier === 'best' && vp.stage().making === null);
  assert.ok(!drawn.slice(n).some((l) => l.tier === 'full'), `after a pan: ${drawn.slice(n).map((l) => l.tier)}`);
  assert.ok(same(drawn.at(-1).words, await render(edit, drawn.at(-1).region, 0, 'best')), 'the panned view is a render of it');
  assert.ok((engine.timing['t.block']?.runs ?? 0) > 0);
  vp.dispose();
});

test('the preview, then Starfish not to be had (its memory): the standard full layer after all, the badge saying why', async () => {
  const { vp, drawn, render } = await rig({ nodes: { reserve: 600 * MB } });
  const edit = { gain: 1 };
  vp.show(edit, ONE, 'best');
  await until(() => drawn.at(-1)?.tier === 'full' && vp.stage().making === null && !!vp.stage().why);
  assert.deepEqual(drawn.map((l) => `${l.tier}@${l.level}`), ['preview@0', 'full@0']);
  assert.ok(same(drawn.at(-1).words, await render(edit, drawn.at(-1).region, 0, 'full')));
  assert.match(String(vp.stage().why || ''), /memory|fit|room/i, 'the badge says why (and goes on saying it, however long this took: the next test)');
  vp.dispose();
});

test('asked again while Starfish is not to be had: the standard layer shown anew, the badge saying why throughout', async () => {
  // The network is never given up on: it is asked for again after a wait, and each asking shows the standard layer
  // anew before it tries. The reason went blank from that layer until the network failed again (most of a second),
  // which the test above read as no reason on a slow machine (CI, 2026-12-11). A small view, so each layer is quick.
  const { vp, drawn, stages } = await rig({ nodes: { reserve: 600 * MB }, again: [0, 1500, 3000, 100_000] });
  vp.show({ gain: 1 }, { zoom: 1, cx: 750, cy: 550, w: 240, h: 160 }, 'best');
  await until(() => drawn.at(-1)?.tier === 'full' && vp.stage().making === null && !!vp.stage().why);
  const said = stages.findIndex((s) => s.why), n = stages.length, layers = drawn.length;
  await until(() => stages.slice(n).some((s) => s.making === 'best') && vp.stage().making === null);
  assert.ok(drawn.length > layers && drawn.at(-1).tier === 'full', 'asked again: the standard layer shown anew');
  assert.ok(stages.slice(said).every((s) => /memory|fit|room/i.test(String(s.why || ''))), `once said, the reason stands: ${JSON.stringify(stages.slice(said).map((s) => [s.shown, s.making, s.why ? 1 : 0]))}`);
  vp.dispose();
});

test('blocksFor: the blocks a part still needs (a dry walk: nothing made); none once they are in the caches', async () => {
  const { engine, photo } = await rig();
  const { ev } = await photo.graph.current(), edit = { gain: 2 }, cell = { x: 480, y: 480, w: 480, h: 480 };
  const ctx = photo.graph.ctxOf({ edit, region: cell, level: 0, tier: 'best', purpose: 'view', output: OUT });
  const runs = () => Object.values(engine.timing).reduce((a, t) => a + t.runs, 0), r0 = runs();
  const [before, whole, outside] = ev.blocksFor(photo.sink, ctx, [cell, { x: 0, y: 0, w: 1500, h: 1100 }, { x: 5000, y: 5000, w: 10, h: 10 }]);
  assert.ok(before.length >= 1 && before.every((b) => /^t\.\w+:-?\d+,-?\d+$/.test(b)), JSON.stringify(before));
  assert.equal(runs(), r0, 'nothing was made');
  assert.ok(whole.length >= before.length, 'the whole picture needs at least as many');
  assert.deepEqual(outside, [], 'outside the picture: none');
  await photo.render({ edit, region: cell, level: 0, tier: 'best', purpose: 'view', output: OUT });
  assert.deepEqual(ev.blocksFor(photo.sink, ctx, [cell]), [[]], 'made: none left');
});

test('soonest: the part needing the fewest blocks not yet made comes first, the nearest the middle among equals; nothing to make: the order as given', () => {
  const cells = ['a', 'b', 'c', 'd'].map((id, k) => ({ id, x: k, y: 0, w: 1, h: 1 }));
  const need = { a: ['1', '2', '3', '4'], b: ['2'], c: ['2', '5'], d: ['9'] };
  assert.deepEqual(soonest(cells, (c) => need[c.id]).map((c) => c.id), ['b', 'c', 'd', 'a'], 'b needs one; then c one more (2 is counted); d one; a two');
  assert.deepEqual(soonest(cells, () => []).map((c) => c.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(soonest(cells, (c) => (c.id === 'c' ? [] : ['7'])).map((c) => c.id), ['c', 'a', 'b', 'd'], 'what needs nothing is shown at once');
});

test('one settle at 100 % runs the sensor chain once (item D): under the fitted picture no preview, so the scene is made at one tier; and the settle stays under a stated count of node runs', async () => {
  const settle = async (fitted, cap) => {
    const { engine, vp, drawn } = await rig({ nodes: { producers: true } });
    const edit = { gain: 2 };
    if (fitted) { vp.show(edit, FIT, cap); await until(() => drawn.at(-1)?.tier === 'full'); }
    const before = Object.fromEntries(Object.entries(engine.timing).map(([k, v]) => [k, v.runs])), n = drawn.length;
    vp.show(edit, ONE, cap);
    await until(() => drawn.at(-1)?.level === 0 && drawn.at(-1).tier === cap && vp.stage().making === null);
    const runs = Object.fromEntries(Object.entries(engine.timing).map(([k, v]) => [k, v.runs - (before[k] || 0)]));
    vp.dispose();
    return { runs, layers: drawn.slice(n).map((l) => `${l.tier}@${l.level}`), all: Object.values(runs).reduce((a, b) => a + b, 0) };
  };
  const ladder = await settle(false, 'full'), under = await settle(true, 'full'), sf = await settle(true, 'best');
  console.log(JSON.stringify({ ladder, under, sf }));
  assert.deepEqual(ladder.layers, ['preview@0', 'full@0']); assert.deepEqual(under.layers, ['full@0']); assert.deepEqual(sf.layers, ['best@0']);
  assert.ok(under.runs['t.block'] > 0);
  assert.equal(under.runs['t.block'] * 2, ladder.runs['t.block'], 'the scene made at one tier, not two');
  assert.ok(sf.runs['t.block'] > 0, 'straight to Starfish: the scene at its one tier (no standard layer was asked)');
  // the cost limit: node runs for one settle at 100 % on this synthetic photo (a 1100 × 700 view), measured 2026-12-05 at
  // 131 (full under the fitted picture; the ladder with its preview took 349) and 44 (straight to Starfish, in parts of 512)
  assert.ok(under.all <= 145, `full: ${under.all} node runs`); assert.ok(sf.all <= 50, `Starfish: ${sf.all} node runs`);
  assert.ok(ladder.all > under.all);
});
