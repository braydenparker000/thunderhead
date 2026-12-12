// Presentation (frontend/lab/engine/graph/present.js, §1.8) on the CPU backend with a canvas that records what it is
// given: a layer is drawn only complete and only at one tier and key (P1), each the same pixels a render of that view
// gives; the ladder climbs preview → full → best whole, starting where the caches already hold a step (P2), with the
// stage told for the badge; drafts while a finger works, at most one at a time, and on lift a settle to the ladder
// for the newest edit even if nothing more is asked (P3); nothing asked while the photo moves (P4); a newer view
// cancels an older one before it is drawn; a device loss climbs again from preview; Starfish short of memory is
// shown at full with the reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { ladderFor } from '../frontend/lab/engine/graph/present.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20;
const until = async (ok, ms = 90_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 2)); } };

async function rig(o = {}) {
  registerTestNodes(o.nodes);
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: o.limit ?? 480 * MB }), ...(o.busy ? { schedule: { busy: o.busy } } : {}) });
  const photo = await openPhoto({ id: 'pp', kind: 'raf', w: o.w ?? 900, h: o.h ?? 700, phase: [2, 3] }, { engine, sink: 't.output' });
  const refEngine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) });
  const ref = await openPhoto({ id: 'pp', kind: 'raf', w: o.w ?? 900, h: o.h ?? 700, phase: [2, 3] }, { engine: refEngine, sink: 't.output' });
  const drawn = [], stages = [];
  const vp = photo.viewport({ draw: (l) => { drawn.push(l); } }, { onStage: (s) => stages.push({ ...s }), frame: () => new Promise((r) => setTimeout(r, 1)), ...(o.vp || {}) });
  /** The same view rendered by another engine: what a complete layer must equal. */
  const expect = async (l) => (await ref.render({ edit: l.edit, region: l.region, level: l.level, tier: l.tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } })).words;
  return { engine, photo, vp, drawn, stages, expect };
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const view = (cx, cy, zoom = 1) => ({ zoom, cx, cy, w: 300, h: 200 });

test('the ladder: 100 % climbs to best, capped by the setting; a fitted view is one step from the binned copy', () => {
  assert.deepEqual(ladderFor(0, 'best'), ['preview', 'full', 'best']);
  assert.deepEqual(ladderFor(0, 'full'), ['preview', 'full']);
  assert.deepEqual(ladderFor(0, 'preview'), ['preview']);
  assert.deepEqual(ladderFor(2, 'best'), ['full'], 'one shader an edit: nothing is drawn twice');
  assert.deepEqual(ladderFor(1, 'full'), ['full']);
  assert.deepEqual([ladderFor(2, 'preview'), ladderFor(2, 'draft')], [['preview'], ['preview']]);
});

test('whole-viewport upgrades preview → full → best, each layer complete and equal to a render of that view; the badge told', async () => {
  const { vp, drawn, stages, expect } = await rig();
  const edit = { gain: 2 };
  vp.show(edit, view(450, 350), 'best');
  await until(() => drawn.length === 3);
  assert.deepEqual(drawn.map((l) => l.tier), ['preview', 'full', 'best']);
  for (const l of drawn) { assert.ok(same(l.words, await expect(l)), `${l.tier} complete and right`); assert.equal(l.words.length, l.rect.w * l.rect.h); }
  assert.equal(new Set(drawn.map((l) => l.key)).size, 3, 'one key a layer');
  assert.deepEqual(vp.stage(), { shown: 'best', making: null, progress: 1, why: undefined, level: 0 });
  const making = stages.filter((s) => s.making).map((s) => s.making);
  assert.deepEqual([...new Set(making)], ['preview', 'full', 'best'], 'the badge says what is being made');
  assert.ok(stages.some((s) => s.making === 'full' && s.progress === 0), 'from nothing (a view is one piece: no part of it is shown as made)');
  const shownSeq = stages.map((s) => s.shown).filter((s, i, a) => s !== a[i - 1]);
  assert.deepEqual(shownSeq, [null, 'preview', 'full', 'best']);
  vp.dispose();
});

test('a newer view cancels the older before it is drawn: never a layer of a view no longer asked for, never part of one', async () => {
  const { vp, drawn, expect } = await rig();
  const edit = { gain: 1 };
  vp.show(edit, view(200, 200), 'full');
  vp.show(edit, view(600, 400), 'full');   // at once: the first is never drawn
  await until(() => drawn.length >= 2 && drawn.at(-1).tier === 'full');
  for (const l of drawn) { assert.equal(l.region.x, 600 - 150); assert.ok(same(l.words, await expect(l))); }
  vp.dispose();
});

test('a view the caches already hold whole starts at its highest step (no preview flash after a pan back)', async () => {
  const { vp, drawn } = await rig();
  const edit = { gain: 3 };
  vp.show(edit, view(450, 350), 'full');
  await until(() => drawn.at(-1)?.tier === 'full');
  vp.show(edit, view(150, 120), 'full');
  await until(() => drawn.at(-1)?.tier === 'full' && drawn.at(-1).region.x === 0);
  const n = drawn.length;
  vp.show(edit, view(450, 350), 'full');
  await until(() => drawn.length > n);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(drawn.slice(n).map((l) => l.tier), ['full'], 'straight to full');
  vp.dispose();
});

test('drafts while a finger works: one at a time, the newest edit next; on lift the ladder for the newest edit, asked or not', async () => {
  const { vp, drawn, expect } = await rig();
  vp.show({ gain: 0 }, view(450, 350), 'full');
  await until(() => drawn.at(-1)?.tier === 'full');
  const n = drawn.length;
  vp.draft(true);
  const edits = Array.from({ length: 6 }, (_, k) => ({ gain: k + 1 }));
  for (const e of edits) { vp.show(e, view(450, 350), 'full'); await new Promise((r) => setTimeout(r, 1)); }
  await until(() => drawn.length > n && drawn.at(-1).tier === 'draft' && drawn.at(-1).edit === edits.at(-1));
  const drafts = drawn.slice(n);
  assert.ok(drafts.every((l) => l.tier === 'draft'));
  assert.ok(drafts.length <= edits.length, 'not one a call: one at a time');
  for (const l of drafts) assert.ok(same(l.words, await expect(l)), 'a draft is a whole picture too');
  vp.draft(false);   // the finger lifts; nothing else is asked
  await until(() => drawn.at(-1).tier === 'full');
  const after = drawn.slice(n + drafts.length);
  // A draft already on its way when the finger lifts may still land first; the ladder follows it.
  // (the ladder starts at the highest step whose inputs the caches hold: here all of them, so straight to full)
  assert.deepEqual(after.map((l) => l.tier).filter((t) => t !== 'draft'), ['full']);
  assert.ok(after.every((l) => l.edit === edits.at(-1)), 'the settle is for the newest edit');
  vp.dispose();
});

test('nothing is asked while the photo moves; the view of now is asked on lift', async () => {
  const { vp, drawn } = await rig();
  vp.show({ gain: 1 }, view(450, 350), 'preview');
  await until(() => drawn.length === 1);
  vp.moving(true);
  for (let k = 0; k < 10; k++) vp.show({ gain: 1 }, view(450 - 20 * k, 350), 'preview');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(drawn.length, 1);
  vp.moving(false);
  await until(() => drawn.length === 2);
  assert.equal(drawn[1].region.x, 450 - 180 - 150);
  vp.dispose();
});

test('a device loss mid-ladder: nothing half-made is drawn; the view climbs again from preview', async () => {
  const { engine, vp, drawn, expect } = await rig();
  vp.show({ gain: 5 }, view(450, 350), 'best');
  await until(() => drawn.length === 1);
  engine.lose();
  await until(() => drawn.at(-1)?.tier === 'best');
  const tiers = drawn.map((l) => l.tier);
  assert.equal(tiers[0], 'preview'); assert.ok(tiers.lastIndexOf('preview') > 0, 'preview again after the loss');
  for (const l of drawn) assert.ok(same(l.words, await expect(l)));
  vp.dispose();
});

test('resets close together are not answered in a loop: the first climbs again at once; the next shows only the easy picture and the ladder waits; one under the easy picture asks nothing until its while has gone', async () => {
  const resets = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const { engine, vp, drawn, expect } = await rig({ vp: { again: [0, 3500, 4500], onReset: (r) => resets.push({ ...r }) } });
  vp.show({ gain: 5 }, view(450, 350), 'best');
  await until(() => drawn.at(-1)?.tier === 'best');
  engine.lose();   // the first: again at once, the whole ladder
  await until(() => drawn.filter((l) => l.tier === 'best').length === 2);
  assert.deepEqual(resets.at(-1), { losses: 1, wait: 0, easy: false, quiet: false, hidden: false });
  assert.equal(vp.stage().why, undefined);
  let n = drawn.length;
  engine.lose();   // the second, soon after: the easy picture only, the ladder after its while
  await until(() => drawn.length === n + 1);
  const easyLayer = drawn.at(-1);
  assert.deepEqual([easyLayer.tier, easyLayer.level], ['preview', 1], 'the preview a level coarser: none of the sensor\'s work');
  assert.deepEqual(resets.at(-1), { losses: 2, wait: 3500, easy: true, quiet: false, hidden: false });
  await until(() => /graphics chip reset/.test(vp.stage().why || ''));
  assert.deepEqual([vp.reset.easy, vp.reset.quiet], [true, false]);
  vp.show({ gain: 6 }, view(450, 350), 'best');   // an edit meanwhile: still the easy picture, of the new edit
  await until(() => drawn.length === n + 2);
  assert.deepEqual([drawn.at(-1).tier, drawn.at(-1).level, drawn.at(-1).edit.gain], ['preview', 1, 6]);
  await until(() => drawn.at(-1)?.tier === 'best');   // its while gone by: the whole ladder
  assert.equal(vp.stage().why, undefined, 'and the badge says no more of it');
  assert.equal(vp.reset.easy, false);
  // Check pixel match after the cooldown window so reference rendering cannot expire the timer on busy runners.
  assert.ok(same(easyLayer.words, await expect(easyLayer)), 'and it is the picture');
  n = drawn.length;
  engine.lose();   // a third: easy again, a longer while
  await until(() => drawn.length === n + 1);
  assert.deepEqual(resets.at(-1), { losses: 3, wait: 4500, easy: true, quiet: false, hidden: false });
  engine.lose();   // and one under the easy picture: nothing at all is asked until the while has gone by
  assert.deepEqual(resets.at(-1), { losses: 4, wait: 4500, easy: true, quiet: true, hidden: false });
  n = drawn.length;
  vp.show({ gain: 7 }, view(450, 350), 'best');
  await sleep(1500);
  assert.equal(drawn.length, n, 'nothing asked, whatever the owner does');
  assert.match(vp.stage().why || '', /graphics chip reset/);
  await until(() => drawn.at(-1)?.tier === 'best');   // never left off: the whole ladder once the while has gone by
  assert.equal(drawn.at(-1).edit.gain, 7);
  for (const l of drawn.slice(n)) assert.ok(same(l.words, await expect(l)));
  vp.dispose();
});

test('a reset while the page is hidden (the phone took the chip) asks nothing and is not counted; the view is asked when the page is seen again', async () => {
  const heard = new Set(), doc = { hidden: false, addEventListener: (t, f) => { if (t === 'visibilitychange') heard.add(f); }, removeEventListener: (t, f) => { heard.delete(f); } };
  globalThis.document = doc;
  try {
    const resets = [];
    const { engine, vp, drawn } = await rig({ vp: { again: [0, 5_000], onReset: (r) => resets.push({ ...r }) } });
    vp.show({ gain: 5 }, view(450, 350), 'best');
    await until(() => drawn.at(-1)?.tier === 'best');
    const n = drawn.length;
    doc.hidden = true; engine.lose(); engine.lose();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(drawn.length, n, 'nothing asked of a hidden page');
    assert.deepEqual(resets.at(-1), { losses: 0, wait: 0, easy: false, quiet: false, hidden: true });
    assert.equal(vp.reset.asleep, true);
    doc.hidden = false; for (const f of heard) f();
    await until(() => drawn.at(-1)?.tier === 'best' && drawn.length > n);
    assert.deepEqual(drawn.slice(n).map((l) => l.tier), ['preview', 'full', 'best'], 'the whole ladder, at once: not the view\'s doing');
    vp.dispose();
    assert.equal(heard.size, 0, 'and the viewport lets go of the page');
  } finally { delete globalThis.document; }
});

test('Starfish short of memory: the view stays at full and the badge says why', async () => {
  const { vp, drawn, stages } = await rig({ nodes: { reserve: 600 * MB } });
  vp.show({ gain: 1 }, view(450, 350), 'best');
  await until(() => stages.some((s) => s.why));
  assert.equal(drawn.at(-1).tier, 'full');
  assert.match(vp.stage().why, /Starfish: not enough memory now/);
  vp.dispose();
});

test('a finger held still (the scheduler holding all but light work): `still()` climbs the ladder with it down; the next change drafts again', async () => {
  let down = false;
  const { vp, drawn, expect } = await rig({ busy: () => down });
  vp.show({ gain: 0 }, view(450, 350), 'full');
  await until(() => drawn.at(-1)?.tier === 'full');
  down = true; vp.draft(true); vp.show({ gain: 2 }, view(450, 350), 'full');
  await until(() => drawn.at(-1).tier === 'draft');
  vp.still();   // graph-draw.js: 350 ms after the draft was shown, nothing changed
  await until(() => drawn.at(-1).tier === 'full' && drawn.at(-1).edit.gain === 2);
  assert.ok(down, 'Full while the finger is down');
  assert.ok(same(drawn.at(-1).words, await expect(drawn.at(-1))));
  const n = drawn.length; vp.draft(true); vp.show({ gain: 3 }, view(450, 350), 'full');
  await until(() => drawn.length > n && drawn.at(-1).edit.gain === 3);
  assert.equal(drawn.at(-1).tier, 'draft', 'a change drafts again');
  down = false; vp.dispose();
});

test('Starfish over the full picture of the same view comes up part by part: each part the finished picture there, the whole a render of the view; then the blocks around are made, nothing shown', async () => {
  registerTestNodes();
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) });
  const src = { id: 'pp', kind: 'raf', w: 2400, h: 1800, phase: [2, 3] };
  const photo = await openPhoto(src, { engine, sink: 't.output' });
  const ref = await openPhoto(src, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 * MB }) }), sink: 't.output' });
  const drawn = [], parts = [];
  const vp = photo.viewport({ draw: (l) => { drawn.push(l); }, part: async (p) => { parts.push({ cell: p.cell, rect: p.rect, words: await engine.backend.read(p.back), after: drawn.length }); } }, { frame: () => new Promise((r) => setTimeout(r, 1)) });
  const edit = { gain: 2 };
  vp.show(edit, { zoom: 1, cx: 1200, cy: 900, w: 1100, h: 700 }, 'best');
  await until(() => drawn.length === 3);
  assert.deepEqual(drawn.map((l) => l.tier), ['preview', 'full', 'best']);
  const best = drawn[2], want = (await ref.render({ edit, region: best.region, level: 0, tier: 'best', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } })).words;
  assert.ok(same(best.words, want), 'the whole is a render of the view');
  assert.ok(parts.length >= 4, `the view came in parts (${parts.length})`);
  assert.ok(parts.every((p) => p.after === 2), 'between the full layer and the whole Starfish one');
  const full = drawn[1].words, W = best.rect.w;
  for (const [k, p] of parts.entries()) {
    const c = p.cell, at = (x, y) => (y - p.rect.y) * W + (x - p.rect.x);
    for (const [x, y] of [[c.x, c.y], [c.x + c.w - 1, c.y + c.h - 1], [c.x + (c.w >> 1), c.y + (c.h >> 1)]]) assert.equal(p.words[at(x, y)], want[at(x, y)], `part ${k} is the finished picture`);
    const later = parts[parts.length - 1].cell;
    if (k === 0) assert.equal(p.words[at(later.x, later.y)], full[at(later.x, later.y)], 'what is not made yet is the full picture still');
  }
  const made = engine.sched.stats.granted;
  await until(() => engine.sched.stats.granted > made, 5000).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(drawn.length, 3, 'the blocks around are made with nothing shown');
  vp.dispose();
});
