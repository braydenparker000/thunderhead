// The self-test's speed run fed with known times (frontend/lab/selftest/clock.js, shapes.js, speed.js): what its stopwatch
// says of a chip that is slow to wake, whose clock stands still or that is reset; which way of a layer it calls the best;
// and what it makes of a shape beside the shipped one while the chip warms. No graphics chip and no waiting: the clock is
// the test's. What the shaders compute is lab-selftest-speed.test.mjs's and lab-selftest-speed-browser.test.mjs's to say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve: (spec, ctx, next) => (/^\/(lab|th|photos)\//.test(spec) ? next(new URL(`.${spec}`, FRONTEND).href, ctx) : next(spec, ctx)) });
const G = /** @type {any} */ (globalThis);
G.GPUBufferUsage ||= { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, QUERY_RESOLVE: 512 };
G.GPUMapMode ||= { READ: 1 }; G.GPUTextureUsage ||= { TEXTURE_BINDING: 4, COPY_DST: 2 };
const C = await import('../frontend/lab/selftest/clock.js'), H = await import('../frontend/lab/selftest/shapes.js'), S = await import('../frontend/lab/selftest/speed.js'), W = await import('../frontend/lab/selftest/ways.js');
const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ by, /** @type {string} */ why) => assert.ok(Math.abs(a / b - 1) <= by, `${why}: ${a}, not ${b}`);

/** A chip whose passes take the ms they are named by. `clock`: its own ('chip', in steps of 0.1 ms), one that stands still, one that
 * misses every third submission, or none. `sleepy`: four times slower while its last three submissions took less than 30 ms together. `dies`: reset at that submission. */
function chip({ clock = 'chip', sleepy = false, dies = Infinity } = {}) {
  let t = 0, free = 0, count = 0, dead = false, lose = () => {};
  const work = /** @type {number[]} */ ([]), ticks = new BigUint64Array(128), lost = new Promise((r) => { lose = () => r({ reason: 'unknown' }); });
  const device = /** @type {any} */ ({
    features: new Set(clock === 'none' ? [] : ['timestamp-query']), lost,
    createQuerySet: () => ({ destroy() {} }),
    createBuffer: () => { const kept = ticks; return { destroy() {}, mapAsync: async () => { if (dead) throw new Error('the device is lost'); }, getMappedRange: () => kept.slice().buffer }; },
    createCommandEncoder: () => {
      const e = { ms: 0, at: /** @type {any} */ (null) };
      return { beginComputePass: (/** @type {any} */ d) => { e.at = d.timestampWrites; let ms = 0; return { setPipeline: (/** @type {number} */ v) => { ms = v; }, setBindGroup() {}, dispatchWorkgroups: () => { e.ms += ms; }, end() {} }; }, resolveQuerySet() {}, copyBufferToBuffer() {}, finish: () => e };
    },
    queue: {
      submit: ([e]) => {
        if (++count >= dies) { dead = true; lose(); }
        const awake = !sleepy || (work.length >= 3 && work.slice(-3).reduce((a, b) => a + b) >= 30), from = Math.max(free, t + 0.5);
        free = dead ? t : from + e.ms * (awake ? 1 : 4); work.push(free - from);
        if (e.at && clock !== 'still') for (const [i, at] of [[e.at.beginningOfPassWriteIndex, from], [e.at.endOfPassWriteIndex, clock === 'misses' && count % 3 === 0 ? from : free]]) ticks[i] = BigInt(Math.round(at * 10)) * 100_000n;
      },
      onSubmittedWorkDone: () => { const at = free; return Promise.resolve().then(() => { t = Math.max(t, at); }); },
    },
  });
  return { work, watch: C.stopwatch(device, () => t) };
}
const pass = (/** @type {number} */ ms) => /** @type {any} */ ([ms, null, 1, 1, 1]);

test('the stopwatch: a short pass is repeated until it can be told, a long one is not, and the chip is awake first', async () => {
  for (const [ms, by] of [[0.02, 0.05], [0.4, 0.02], [6, 0.01], [70, 0.01], [900, 0.01]]) {
    const c = chip(); near((await c.watch.time([pass(ms)])).ms, ms, by, 'by the chip\'s clock'); assert.equal(c.watch.how(), 'chip');
    assert.ok(Math.max(...c.work) <= Math.max(C.SUBMIT_MS, ms), `${ms} ms: a submission of ${Math.max(...c.work)} ms`);
    const page = chip({ clock: 'none' }); near((await page.watch.time([pass(ms)])).ms, ms, 0.15, 'by the page\'s'); assert.equal(page.watch.how(), 'clock');
  }
  // a layer of 1 ms three times over would leave a sleepy chip asleep: woken by 30 ms a submission, it is told at its own speed
  const c = chip({ sleepy: true }); near((await c.watch.time([pass(1)], { wake: 200 })).ms, 1, 0.01, 'awake');
  const d = chip({ sleepy: true }); await d.watch.wake([pass(1)], 500);
  assert.ok(d.work.slice(-6).every((v) => v >= 20 && v <= 45), `woken by ${d.work.slice(-6)} ms a submission`);
});

test('a chip whose clock stands still is told by the page\'s, never as 0 ms, and is given no long submission on its word', async () => {
  for (const ms of [0.05, 2, 40, 900]) {
    const c = chip({ clock: 'still' });
    near((await c.watch.time([pass(ms)], { wake: 300 })).ms, ms, 0.15, 'told by the page\'s clock');
    assert.equal(c.watch.how(), 'clock');
    assert.ok(Math.max(...c.work) <= Math.max(1.1 * C.SUBMIT_MS, ms), `${ms} ms: a submission of ${Math.max(...c.work)} ms`);
  }
  await assert.rejects(chip({ clock: 'misses' }).watch.time([pass(20)]), /told no time/, 'a go it did not tell is an error, not the quickest');
  // layers whose own times read 0 are not put together as if they were nothing
  assert.deepEqual(C.spread([0, 0, 0, 0], 1200), [300, 300, 300, 300]); assert.deepEqual(C.spread([100, 0, 200], 600), [200, 0, 400]); assert.deepEqual(C.spread([100, 200], 250), [100, 200]);
});

test('a chip reset while it is timed is an error, with its own clock and without', async () => {
  for (const clock of ['chip', 'none', 'still']) for (const dies of [1, 3, 5]) await assert.rejects(chip({ clock, dies }).watch.time([pass(20)], { wake: 100 }), /lost|reset/, `${clock}, at submission ${dies}`);
});

// ── the ways of a layer, and the shapes, with every time known ───────────────────────────────────────────────────────

/** What the parts measure with, on a chip that is a sum: `cost` says a layer's ms at a moment (seconds). */
function tools(/** @type {(l: any, s: number) => number} */ cost, off = (/** @type {any} */ _l) => 0.001) {
  let t = 0;
  const of = (/** @type {any[]} */ passes) => passes.reduce((a, p) => a + cost(p.l, t / 1000) / p.n, 0);
  const layer = async (/** @type {any} */ l) => { const n = /^f[24]3$/.test(l.way) ? 3 : 1; return Array.from({ length: n }, () => ({ l, n })); };
  const kit = () => ({ wide: 2, f16: true, layer, buf: (/** @type {number} */ size) => ({ size }), room: () => [0, 0], reserve() {}, clear() {} });
  const stopwatch = () => ({ how: () => 'chip', destroy() {}, wake: async (/** @type {any} */ _p, /** @type {number} */ ms) => { t += ms; }, time: async (/** @type {any[]} */ p) => { const ms = of(p); t += 400; return { ms, mid: ms }; },
    run: async (/** @type {any[][]} */ groups) => { const each = groups.map((g) => { const ms = of(g); t += ms; return ms; }), all = each.reduce((a, b) => a + b, 0); return { each, all, wall: all }; } });
  return /** @type {any} */ ({ now: () => t, kit, stopwatch, check: async (/** @type {any} */ _d, /** @type {any} */ K, /** @type {any} */ l) => ({ off: off(l), size: 1, passes: await K.layer(l) }) });
}
const g = { f16: true, device: { pushErrorScope() {}, popErrorScope: async () => null } }, heard = () => /** @type {any} */ ({ lost: [], faults: [] }), quiet = () => {};
const ways = (/** @type {any} */ kit, more = {}) => S.waysPart({ budgetMs: 1e9, ...more }, g, heard(), quiet, quiet, kit);
/** A layer's ms if every lane had work. */
const work = (/** @type {any} */ l) => W.multiplies(l) / 5e7;

test('large tiles have rows of their own, found on the fine layer and on the coarse one; a narrow layer\'s lanes are filled', async () => {
  // the lanes as they are, and on the fine layer more than 8 rows of large tiles (4 of small) fall out of the chip's near memory
  const cost = (/** @type {any} */ l) => (l.rows ? (work(l) / W.lanes(l, l.rows).mul) * (l.w === 352 && l.rows > (l.way === 'f43' ? 8 : 4) ? 1.5 : 1) * (l.w === 352 && l.way === 'f43' && l.rows < 8 ? 1.2 : 1) * (l.w === 88 && l.rows < 20 ? 1.1 : 1) : 2 * work(l));
  const { best, ways: rows } = await ways(tools(cost));
  assert.deepEqual([best.way, best.rows.f43, best.rows.f23], ['f43', [[352, 64, 8], [88, 160, 16]], [[352, 64, 4], [88, 160, 4]]]);
  const l = (/** @type {number} */ s, /** @type {number} */ c, way = 'f43') => H.dress(/** @type {any} */ ({ way, w: s, h: s, ci: c, co: c }), /** @type {any} */ (way), best).rows;
  assert.deepEqual([l(352, 64), l(176, 96), l(88, 160), l(44, 256), l(352, 64, 'f23')], [8, 8, 22, 11, 4], 'a layer takes after the timed one most like it; all its rows where it is small');
  assert.ok([4, 8, 16, 88].every((n) => rows.some((/** @type {any} */ r) => r.way === 'f43' && r.s === 352 && r.rows === n)), 'large tiles are tried 4, 8, 16 and all rows at a time');
  // before anything is found: no shape's layer is left with half its lanes idle
  for (const name of Object.keys(H.DESIGNS)) for (const way of /** @type {const} */ (['f43', 'f23'])) for (const x of H.layersOf(name).filter((y) => y.way !== 'pw')) {
    const d = H.dress(x, way, H.PLAIN), busy = W.lanes(d, Number(d.rows)).mul;
    assert.ok(busy > 0.9, `${name} ${x.name}, ${way}: ${x.w} px, ${d.rows} rows: ${Math.round(busy * 100)} % of the lanes`);
  }
});

test('the quickest way of a layer is by rows made with the cut that is used, not by one another cut made', async () => {
  // 16 outputs at once suit large tiles and ruin small ones, which were the quicker on the coarse layer with 8
  const cost = (/** @type {any} */ l) => { if (!l.rows) return 3 * work(l); const big = l.way === 'f43', wide = l.N === 4 ? (big ? 0.6 : 2) : 1; return work({ ...l, way: 'f23' }) * wide * (l.w === 352 ? (big ? 0.5 : 1) : big ? 1 : 0.55); };
  const { best, ways: rows } = await ways(tools(cost)), at = (/** @type {string} */ way, /** @type {(r: any) => boolean} */ is) => Math.min(...rows.filter((/** @type {any} */ r) => r.way === way && r.s === 88 && r.c === 160 && is(r)).map((/** @type {any} */ r) => r.ms));
  assert.equal(best.N, 4);
  assert.ok(at('f23', (r) => r.N === 2) < at('f43', () => true), 'the trap: small tiles were the quickest there once, 8 outputs at once');
  assert.deepEqual([best.way, best.per], ['f43', undefined], 'made 16 at once they are not');
  const last = rows.filter((/** @type {any} */ r) => r.last);
  assert.ok(last.length >= 15 && last.filter((/** @type {any} */ r) => r.rows).every((/** @type {any} */ r) => r.N === 4), 'only rows of that cut are compared');
  // each layer its own way, where the same cut leaves them apart
  const apart = await ways(tools((l) => work({ ...l, way: 'f23' }) * (l.way === 'flat' ? (l.w === 352 ? 0.5 : 4) : l.way === 'f43' ? (l.w === 88 ? 0.6 : 1.2) : 1)));
  assert.deepEqual(apart.best.per, [[352, 64, 'flat'], [88, 160, 'f43'], [176, 96, 'f23'], [176, 128, 'f23'], [88, 256, 'f43']]);
});

test('0 ms, a wrong way and a refused one are never the best; a run out of time keeps what it had', async () => {
  const { best, ways: rows } = await ways(tools((l) => (l.way === 'f43' ? 0 : work(l) * (l.tex ? 0.01 : 1)), (l) => (l.tex ? 0.4 : 0.001)));
  assert.deepEqual([best.way, best.tex, best.per], ['f23', false, undefined]);
  assert.ok(rows.filter((/** @type {any} */ r) => r.way === 'f43').every((/** @type {any} */ r) => /no time/.test(r.err) && !r.last)); assert.ok(rows.some((/** @type {any} */ r) => r.tex && r.wrong));
  const cut = await ways(tools((l) => work(l) * (l.way === 'f43' ? 0.5 : 1)), { budgetMs: 6000 });
  assert.equal(cut.cut, 1); assert.deepEqual([cut.ways.slice(0, 6).map((/** @type {any} */ r) => r.way), cut.best.way, cut.best.per, cut.drift], [['now', 'now', 'f43', 'f43', 'f23', 'f23'], 'f43', undefined, undefined]);
});

test('a shape\'s part of the shipped network\'s time is by the yardstick at that moment, with the head where it was measured', async () => {
  // a chip that takes twice as long when a minute and a half is over
  const cold = (/** @type {any} */ l) => work(l) * (l.way === 'now' ? 1 : 0.8), cost = (/** @type {any} */ l, /** @type {number} */ s) => cold(l) * (1 + s / 90);
  const layers = /** @type {any} */ ([['prep', 5, 5], ['stem', 100, 100], ['enc1', 500, 500], ['sca', 3, 3], ['to_up', 100, 100], ['prepSafe', 20, 20], ['head', 120, 121]]);
  assert.deepEqual(H.headOf(layers), { ms: 140, of: 700 }, 'the bank and what lays its numbers out; `to_up` is a layer of the shape');
  const whole = (/** @type {string} */ name, /** @type {string} */ way) => H.layersOf(name).reduce((a, l) => a + cold(H.dress(l, l.way === 'pw' ? 'pw' : /** @type {any} */ (way), H.PLAIN)), 0), names = Object.keys(H.DESIGNS), base = whole('anvil', 'now');
  for (const known of [true, false]) {
    const out = await S.designsPart({ budgetMs: 1e9, layers: known ? layers : undefined }, g, heard(), quiet, quiet, tools(cost)), rows = out.designs;
    assert.deepEqual(rows.map((/** @type {any} */ r) => `${r.name} ${r.way}`), ['anvil now', ...names.map((n) => `${n} f23`), 'anvil now', ...names.map((n) => `${n} f43`), 'anvil now'], 'the yardstick first, between the ways and last');
    assert.ok(rows.every((/** @type {any} */ r, /** @type {number} */ i) => !i || r.at > rows[i - 1].at)); assert.ok(out.drift > 1.2, `${out.drift}`);
    for (const r of rows.filter((/** @type {any} */ x) => x.way !== 'now')) {
      const head = known ? base * 0.2 : 0, want = (whole(r.name, r.way) + (r.head === 'bank' ? head : 0)) / (base + head);
      near(r.share, want, 0.012, `${r.name} ${r.way}, ${known ? 'with its head' : 'without'}`);
    }
    assert.equal(rows.some((/** @type {any} */ r) => r.full), known);
    assert.ok(rows.at(-2).ms / rows[0].ms / (whole(rows.at(-2).name, 'f43') / base) > 1.25, 'held against the first reading it would be a quarter off or more');
  }
  assert.deepEqual([H.DESIGNS.slimd, 'bank', 'bank'], [{ ...H.DESIGNS.slim, end: 28, head: 'direct' }, H.DESIGNS.slim.head, H.DESIGNS.full.head]);
  // out of time: the yardstick still closes what was begun; a yardstick that failed leaves no share
  const cut = await S.designsPart({ budgetMs: 20_000 }, g, heard(), quiet, quiet, tools(cost));
  assert.equal(cut.cut, 1); assert.equal(`${cut.designs.at(-1).name} ${cut.designs.at(-1).way}`, 'anvil now');
  const none = await S.designsPart({ budgetMs: 1e9 }, g, heard(), quiet, quiet, tools((l) => (l.way === 'now' || l.way === 'pw' ? 0 : 1)));
  assert.ok(none.designs.every((/** @type {any} */ r) => r.share === undefined) && /no time/.test(none.designs[0].err));
});

test('the yardstick at a moment: between its readings a line, outside them the nearest', () => {
  const yard = (/** @type {number} */ at, /** @type {number | undefined} */ ms) => ({ name: 'anvil', way: 'now', at, ms }), rows = [yard(10, 100), { name: 'slim', way: 'f43', at: 20, ms: 1 }, yard(25, undefined), yard(30, 140)];
  assert.deepEqual([0, 10, 15, 20, 30, 99].map((at) => H.yardAt(rows, at)), [100, 100, 110, 120, 140, 140]);
  assert.equal(H.yardAt([rows[1]], 20), null);
});
