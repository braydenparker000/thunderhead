// The open photo's mosaic and L1 copy under a tight budget (graph/cache.js `residents`, budget.js `shrink`; §1.6): views
// that make other wholes (coarser levels) and Starfish-like reservations push the residents to give memory back, and the
// photo's mosaic (t.raw, like raw.js) and L1 copy (t.proxy at level 1, like proxy.js) are let go only after every other
// unpinned whole and the pools' tiles, so they are never made again while the photo is open ('copy' jobs on the phone).
// Closing the photo still frees them, and the pictures are the same as a roomy engine's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget, NoRoom } from '../frontend/lab/engine/graph/budget.js';
import { residents, Pins } from '../frontend/lab/engine/graph/cache.js';
import { cpuBackend } from '../frontend/lab/engine/graph/cpu.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const MB = 1 << 20, OUT = { space: 'srgb', depth: 8, dither: true };

test('tight memory: views and reservations that force the residents to shrink never let the open photo\'s mosaic or L1 copy go', { timeout: 120_000 }, async () => {
  registerTestNodes({ reserve: 9 * MB });   // (a Starfish-like working set at best)
  const W = 900, H = 700, budget = createBudget({ limit: 30 * MB }), engine = createEngine({ backend: 'cpu', budget });
  const photo = await openPhoto({ id: 'tight', kind: 'raf', w: W, h: H, phase: [4, 1] }, { engine, sink: 't.output' });
  const ref = await openPhoto({ id: 'roomy', kind: 'raf', w: W, h: H, phase: [4, 1] }, { engine: createEngine({ backend: 'cpu', budget: createBudget({ limit: 1024 * MB }) }), sink: 't.output' });
  const edit = { gain: 3 }, runs = (/** @type {string} */ id) => engine.timing[id]?.runs ?? 0;
  const ask = async (/** @type {any} */ region, /** @type {number} */ level, /** @type {any} */ tier) => {
    const r = await photo.render({ edit, region, level: /** @type {any} */ (level), tier, purpose: 'view', output: OUT });
    const want = await ref.render({ edit, region, level: /** @type {any} */ (r.level), tier: r.tier, purpose: 'view', output: OUT });
    assert.ok(r.words.every((w, i) => w === want.words[i]), `a ${tier} picture at level ${level} is not the roomy engine's`);
    return r;
  };
  // the fitted view (L1: the copy) once, then what a session does: 100 % here and there at full and best, other levels, back to fitted
  await ask('all', 1, 'full');
  const raw0 = runs('t.raw'), copy0 = engine.timing['t.proxy']?.runs ?? 0;
  assert.equal(raw0, 1); assert.equal(copy0, 1);
  const places = [[100, 80], [500, 380], [60, 360], [520, 40], [300, 200]];
  for (const [x, y] of places) {
    await ask({ x, y, w: 360, h: 300 }, 0, 'full');
    await ask({ x, y, w: 360, h: 300 }, 0, 'best');
    await ask('all', 2, 'full'); await ask('all', 3, 'full');
    await ask('all', 1, 'full');
  }
  const res = engine.residents.stats, rebuilds = { mosaic: runs('t.raw') - raw0, copy: (engine.timing['t.proxy']?.runs ?? 0) - copy0 - 2 };   // (L2 and L3 each made once: two runs of t.proxy that are not the copy)
  console.log(JSON.stringify({ rebuilds, residents: res, budget: { peak: budget.stats.peak, refusedBy: budget.stats.refusedBy, refusedMost: budget.stats.refusedMost } }));
  assert.ok(budget.stats.peak <= 30 * MB, 'never over the limit');
  assert.ok(res.evicted > 0 || budget.stats.refused > 0, 'the budget was tight enough to make the residents or the pools give memory back');
  assert.equal(rebuilds.mosaic, 0, 'the open photo\'s mosaic was not made again');
  assert.equal(rebuilds.copy, 0, 'the open photo\'s L1 copy was not made again');
  assert.equal(res.evictedHeld, 0);
  // closing the photo lets them go
  photo.close();
  assert.equal(engine.residents.stats.entries, 0, 'closed: its wholes are gone');
});

test('held wholes go last, and only when the room is still short; an older key at the same place is not held; drop and clear free them', () => {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { resident: 10 * MB } }), res = residents(be, budget);
  const one = { x: 0, y: 0, w: 512, h: 512 };   // (1 MB at one word)
  const make = (/** @type {string} */ key, /** @type {string} */ base, held = false) => { const p = new Pins(); const e = res.make(key, base, one, 1, p, { held }); res.ready(e); p.release(); return e; };
  make('mosaic', 'p/raw@0', true); make('copy', 'p/proxy@1', true);
  for (let k = 0; k < 8; k++) make(`l${k}`, `p/other@${k}`);
  assert.equal(res.stats.entries, 10);
  make('big', 'p/big@0');   // 1 MB more: the least recently used unheld whole goes, not the older held ones
  assert.ok(res.get('mosaic') && res.get('copy'), 'held kept'); assert.equal(res.get('l0'), null);
  const p = new Pins(); res.make('huge', 'p/huge@0', { x: 0, y: 0, w: 1024, h: 2304 }, 1, p);   // 9 MB: everything else, then the held
  assert.equal(res.stats.evictedHeld, 1, 'a held whole went only once every other whole was gone, and only as many as were still short (1 MB)');
  assert.ok(res.get('copy'), 'the more recently used held whole stays');
  p.release();
  // an older key at a held place is not held (a changed Hot pixels decodes again)
  const r2 = residents(cpuBackend(), createBudget({ limit: 1024 * MB, caps: { resident: 3 * MB } }));
  const mk = (/** @type {string} */ key, /** @type {string} */ base, held = false) => { const q = new Pins(); const e = r2.make(key, base, one, 1, q, { held }); r2.ready(e); q.release(); };
  mk('raw-auto', 'p/raw@0', true); mk('raw-off', 'p/raw@0', true); mk('x', 'p/x@0');
  mk('y', 'p/y@0');
  assert.equal(r2.get('raw-auto'), null, 'the older key at the held place went first'); assert.ok(r2.get('raw-off'));
  r2.drop('p/'); assert.equal(r2.stats.entries, 0, 'drop frees held ones');
  res.clear(); assert.equal(res.stats.entries, 0);
  assert.throws(() => { const q = new Pins(); res.make('toolarge', 'p/t@0', { x: 0, y: 0, w: 1024, h: 2816 }, 1, q); }, NoRoom);
  assert.equal(budget.stats.refusedMost.resident, 11 * MB, 'the largest refusal\'s bytes are kept per part');
});
