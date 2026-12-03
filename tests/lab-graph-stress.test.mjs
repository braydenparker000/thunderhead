// The graph under a tiny budget (frontend/lab/engine/graph/, §1.6, §1.8): long random pans, zooms across levels, edits,
// drafts, moves and device losses on the CPU backend with a budget a few tiles deep. Every layer drawn is complete and
// equal to the same view rendered by a roomy engine (never part of a picture, never tiles of two edits or tiers), the
// graph never holds more than its limit (by its own ledger and by what the backend allocated), and the view settles at
// the top of its ladder for the last thing asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20, LIMIT = 30 * MB;
const until = async (ok, ms = 60_000, say = () => '') => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error(`timed out: ${say()}`); await new Promise((r) => setTimeout(r, 2)); } };
let seed = Number(process.env.GRAPH_SEED) || 20261130;   // (GRAPH_SEED=n tries another walk)
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };

test('random pans, zooms, edits, drafts and losses under a tiny budget: only complete, right layers; never over the limit; settles', { timeout: 600_000 }, async () => {
  registerTestNodes();
  const W = 900, H = 700, src = { id: 'stress', kind: 'raf', w: W, h: H, phase: [4, 1] };
  const budget = createBudget({ limit: LIMIT }), engine = createEngine({ backend: 'cpu', budget });
  const photo = await openPhoto(src, { engine, sink: 't.output' });
  const ref = await openPhoto(src, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 1024 * MB }) }), sink: 't.output' });
  const drawn = [], why = [];
  const vp = photo.viewport({ draw: (l) => { drawn.push(l); } }, { onStage: (s) => { if (s.why) why.push(s.why); }, frame: () => new Promise((r) => setTimeout(r, 1)) });
  const edits = Array.from({ length: 5 }, (_, k) => ({ gain: k * 3, sharp: k % 3 }));
  let edit = edits[0], v = { zoom: 1, cx: 450, cy: 350, w: 300, h: 200 }, drafting = false, moving = false, losses = 0;
  for (let step = 0; step < 120; step++) {
    const r = rnd();
    if (r < 0.35) v = { ...v, cx: Math.round(rnd() * W), cy: Math.round(rnd() * H) };
    else if (r < 0.5) v = { ...v, zoom: [1, 2, 0.5, 0.3, 0.15][Math.floor(rnd() * 5)] };
    else if (r < 0.7) edit = edits[Math.floor(rnd() * edits.length)];
    else if (r < 0.8) { drafting = !drafting; vp.draft(drafting); }
    else if (r < 0.9) { moving = !moving; vp.moving(moving); }
    else if (r < 0.93) { engine.lose(); losses++; }
    vp.show(edit, v, rnd() < 0.5 ? 'best' : 'full');
    assert.ok(budget.stats.total <= LIMIT, `step ${step}: ${budget.stats.total} held`);
    await new Promise((res) => setTimeout(res, Math.floor(rnd() * 40)));
  }
  vp.draft(false); vp.moving(false); vp.show(edit, v, 'full');
  const x0 = Math.max(0, Math.floor(v.cx - 150 / v.zoom));
  await until(() => vp.stage().making === null && drawn.at(-1)?.tier === 'full' && drawn.at(-1).edit === edit && drawn.at(-1).region.x === x0, 60_000,
    () => JSON.stringify({ stage: vp.stage(), last: drawn.at(-1) && { tier: drawn.at(-1).tier, x: drawn.at(-1).region.x, same: drawn.at(-1).edit === edit }, x0, v, why: why.slice(-3), sched: engine.sched.stats, held: budget.stats.total }));
  const last = drawn.at(-1);
  assert.ok(drawn.length >= 5, `${drawn.length} layers drawn`);
  assert.ok(losses > 0);
  // every layer drawn: whole, one tier and key, the pixels a roomy render of that view gives
  for (const l of drawn) {
    assert.equal(l.words.length, l.rect.w * l.rect.h);
    const want = await ref.render({ edit: l.edit, region: l.region, level: l.level, tier: l.tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    assert.ok(want.words.every((w, i) => w === l.words[i]), `a ${l.tier} layer at level ${l.level} differs`);
  }
  assert.ok(budget.stats.peak <= LIMIT, `the ledger's peak ${budget.stats.peak}`);
  assert.ok(engine.backend.peak <= LIMIT, `allocated at most ${engine.backend.peak}`);
  assert.equal(last.region.x, x0);
  vp.dispose();
});

test('two requests of overlapping regions at once (the Export screen while the view climbs, 2026-12-02): neither makes a tile the other is making', { timeout: 120_000 }, async () => {
  registerTestNodes({ group: 2 });   // (blocks of two tiles: a request makes its blocks one after another, the other may begin one meanwhile)
  // roomy, and with scratch too small for a block (made tile by tile, each awaited: the other request's chance to begin one)
  for (const caps of [{}, { scratch: 8 * MB }]) {
  const W = 1500, H = 1100, photo = await openPhoto({ id: `overlap${Object.keys(caps).length}`, kind: 'raf', w: W, h: H, phase: [4, 1] }, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 1024 * MB, caps }) }), sink: 't.output' });
  const edit = { gain: 2 }, req = (region, owner) => ({ edit, region, level: 0, tier: 'full', purpose: owner === 'export' ? 'export' : 'view', owner, output: { space: 'srgb', depth: 8, dither: false } });
  const rows = Array.from({ length: 5 }, (_, k) => ({ x: 0, y: k * 220, w: W, h: 220 }));
  const rowsInTurn = async () => { for (const r of rows) await photo.render(req(r, 'export')); };   // (the export's driver asks a piece at a time)
  const got = await Promise.allSettled([rowsInTurn(), photo.render(req({ x: 300, y: 200, w: 900, h: 700 }, 'view'))]);
  assert.deepEqual(got.filter((g) => g.status === 'rejected').map((g) => String(g.reason?.message)), [], JSON.stringify(caps));
  }
});
