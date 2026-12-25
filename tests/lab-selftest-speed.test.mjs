// The self-test's speed run (frontend/lab/selftest/speed.js, ways.js) with no GPU: the yardstick shape is the shipped
// network's, and every way of a layer, with every option, compiles with half floats and makes passes Chrome would accept
// (Dawn's null backend, tests/helpers/dawn-null.mjs: the software GPU of the browser test has no half floats, the phone
// does), as do the run's four parts at the sizes the phone is given, within its limits. The null backend computes
// nothing: that each way's numbers are right is lab-selftest-speed-browser.test.mjs's to say, how long it takes the phone's,
// and what is made of known times selftest-clock.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { loadDawn, nullDevice } from './helpers/dawn-null.mjs';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve: (spec, ctx, next) => (/^\/(lab|th|photos)\//.test(spec) ? next(new URL(`.${spec}`, FRONTEND).href, ctx) : next(spec, ctx)) });
const dawn = await loadDawn();
const opts = { skip: !dawn && (process.env.CI ? false : 'dawn.node did not load on this machine'), timeout: 180_000 };
if (!dawn && process.env.CI) test('dawn.node loads in CI', () => assert.fail('the webgpu package (dawn.node) did not load: the speed run\'s shaders were not checked'));
globalThis.addEventListener ||= () => {};
const W = await import('../frontend/lab/selftest/ways.js'), S = await import('../frontend/lab/selftest/speed.js'), C = await import('../frontend/lab/selftest/clock.js'), H = await import('../frontend/lab/selftest/shapes.js');
const { planV4Convs } = await import('../frontend/lab/engine/net-wino-v4.js');
const MB = 1048576, up4 = (/** @type {number} */ n) => Math.ceil(n / 4) * 4;

test('the yardstick is the shipped network: the same layers, in order, on the same scales', async () => {
  const manifest = JSON.parse(await readFile(new URL('lab/engine/nets/apex-v4/pure_f16/manifest.json', FRONTEND), 'utf8')), p = planV4Convs(manifest), list = H.layersOf('anvil');
  assert.deepEqual(list.filter((l) => l.way !== 'pw').map((l) => [l.ci, l.co]), p.convPlans.map((c) => [up4(c.cin), up4(c.cout)]), 'the 3 × 3 layers');
  assert.deepEqual(list.filter((l) => l.way === 'pw').map((l) => [l.ci, l.co]), p.downPlans.map((c) => [c.cin4x, c.cout]), 'the 1 × 1 ones');
  assert.deepEqual([...new Set(list.map((l) => l.w))], [352, 176, 88]);
  const names = H.layerNames(p.arch);
  assert.deepEqual([names.length, names.filter((n) => n === 'enc1').length, names.filter((n) => n === 'mid3').length, names.at(-1)], [p.convPlans.length + p.downPlans.length + 5, 3, 4, 'head'], 'a name for every layer the runner numbers');
  for (const name of Object.keys(H.DESIGNS)) for (const l of H.layersOf(name)) assert.ok(l.w % 4 === 0 && l.ci % 4 === 0 && l.co % 4 === 0, `${name} ${l.name}: ${l.w} px, ${l.ci} to ${l.co}`);
});

test('a number as a half float and back; made-up numbers of any length', () => {
  for (let h = 0; h < 65536; h++) if (((h >> 10) & 31) !== 31) assert.equal(W.half(W.unhalf(h)), h);
  assert.deepEqual([W.half(1e9), W.half(-1e9), W.half(1e-12), W.unhalf(W.half(0.1)).toFixed(4)], [31744, 64512, 0, '0.1000']);
  const long = W.madeUp(200_001, 2, false);
  assert.equal(long.length, 200_001); assert.ok(long.every((v) => Math.abs(v) <= 1)); assert.ok(long[200_000] !== 0 && long[65536] === long[0]);
});

test('plain sums, a patch at a time: what each way is held against', () => {
  let s = 7; const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  for (const way of /** @type {const} */ (['f23', 'pw', 'dw'])) for (const skip of [true, false]) {
    const w = 9, h = 7, ci = 4, co = way === 'dw' || skip ? 4 : 8, l = { way, w, h, ci, co, skip }, x = Array.from({ length: w * h * ci }, rnd), X = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ c) => x[(j * w + i) * ci + c];
    const taps = way === 'pw' ? 1 : 9, k = { w: Float32Array.from({ length: co * (way === 'dw' ? 1 : ci) * taps }, rnd), b: Float32Array.from({ length: co }, rnd) };
    const lr = (/** @type {number} */ v) => (v > 0 ? v : v / 10), got = W.reference(l, k, X, 4, 2, 5);
    for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) for (let o = 0; o < co; o++) {
      let want = k.b[o] + (skip ? X(4 + i, 2 + j, o) : 0);
      for (let c = 0; c < ci; c++) for (let t = 0; t < 9; t++) {
        const px = 4 + i + (t % 3) - 1, py = 2 + j + Math.floor(t / 3) - 1;
        if ((way === 'pw' && t !== 4) || (way === 'dw' && c !== o) || px < 0 || py < 0 || px >= w || py >= h) continue;
        want += lr(X(px, py, c)) * k.w[way === 'pw' ? o * ci + c : way === 'dw' ? o * 9 + t : (o * ci + c) * 9 + t];
      }
      assert.ok(Math.abs(want - got[(j * 5 + i) * co + o]) < 1e-5, `${way} at ${i}, ${j}, ${o}`);
    }
  }
});

test('layers go together into submissions of a bounded size, in order; a long one goes alone', () => {
  const layer = (/** @type {number} */ i) => /** @type {any} */ ([[i], [i]]);
  assert.deepEqual(C.together([0, 1, 2, 3, 4].map(layer), [100, 250, 100, 900, 10], 400).map((g) => g.map((p) => p[0])), [[0, 0, 1, 1], [2, 2], [3, 3], [4, 4]]);
  assert.ok(C.SUBMIT_MS <= 500);
});

test('a layer is dressed the way asked, and the way quickest on the timed layer most like it', () => {
  const best = /** @type {any} */ ({ way: 'f23', N: 4, tex: true, rows: { f23: [[352, 64, 8]], f43: [[352, 64, 4], [88, 160, 8]] }, bake: true, flatN: 1, per: [[352, 64, 'flat'], [176, 96, 'f23'], [88, 160, 'f43']] }), l = (/** @type {number} */ s, /** @type {number} */ ci, co = ci) => /** @type {any} */ ({ way: 'f23', w: s, h: s, ci, co });
  assert.deepEqual([l(352, 32, 64), l(176, 96, 256), l(88, 160, 384), l(44, 256)].map((x) => H.dress(x, 'best', best).way), ['flat', 'f23', 'f43', 'f43']);
  assert.deepEqual(H.dress(l(352, 64), 'flat', best), { ...l(352, 64), way: 'flat', N: 1 });
  assert.deepEqual(H.dress(l(88, 160), 'f43', best), { ...l(88, 160), way: 'f43', N: 4, tex: true, bake: true, rows: 11 }, 'half its 22 rows: about the 8 that were quickest, and no lane left idle');
  assert.deepEqual([H.dress(l(352, 64), 'f43', best).rows, H.dress(l(352, 64), 'f23', best).rows, H.dress(l(88, 160), 'f23', best).rows], [4, 8, 8], 'each Winograd by its own rows');
  assert.deepEqual(H.dress(l(88, 160), 'now', best), { ...l(88, 160), way: 'now' });
});

/** A half-float device on the null backend, its buffers' sizes watched. */
async function phone() {
  const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ timestamps: true })), held = new Map(), seen = { most: 0, now: 0, largest: 0 };
  const make = g.device.createBuffer;
  g.device.createBuffer = (/** @type {any} */ d) => {
    const b = make(d), destroy = b.destroy.bind(b);
    held.set(b, d.size); seen.now += d.size; seen.most = Math.max(seen.most, seen.now); seen.largest = Math.max(seen.largest, d.size);
    b.destroy = () => { seen.now -= held.get(b) || 0; held.delete(b); destroy(); };
    return b;
  };
  return { ...g, seen };
}
const clean = async (/** @type {any} */ g) => {
  assert.deepEqual((await g.diagnostics()).filter((/** @type {any} */ d) => d.type === 'error'), [], 'no shader fails to compile');
  assert.deepEqual(g.errors, [], 'nothing the GPU would refuse');
};

test('every way of a layer, with every option, compiles with half floats and its passes are valid', opts, async () => {
  const g = await phone(), K = W.kit(g.device, true), enc = g.device.createCommandEncoder(), pass = enc.beginComputePass();
  const base = { w: 48, h: 32, ci: 24, co: 24, skip: true }, all = /** @type {any[]} */ ([{ way: 'now' }, { way: 'dw' }]);
  for (const N of [1, 2, 4]) {
    all.push({ way: 'flat', N });
    for (const tex of [false, true]) for (const bake of [false, true]) { all.push({ way: 'pw', N, tex, bake }); for (const way of ['f23', 'f43']) for (const rows of [2, 16]) all.push({ way, N, tex, bake, rows }); }
  }
  let made = 0;
  for (const o of all) for (const shape of o.way === 'dw' ? [{}] : [{}, { ci: 16, co: 40, skip: false }]) {
    const l = { ...base, ...shape, ...o }, side = l.w * l.h * 8, src = K.buf(side * Math.ceil(l.ci / 4)), dst = K.buf(side * Math.ceil(l.co / 4));
    for (const [pipe, bind, x, y, z] of await K.layer(l, null, src, dst)) { assert.ok(x > 0 && y > 0 && z > 0); pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(x, y, z); }
    made++;
  }
  pass.end(); g.device.queue.submit([enc.finish()]);
  await g.device.queue.onSubmittedWorkDone();
  assert.equal(made, 2 * all.length - 1);
  // how busy a strip keeps the lanes (what the rows are chosen by) is what the passes ask the chip for
  for (const way of /** @type {const} */ (['f23', 'f43'])) for (const [side, rows] of [[176, 4], [88, 2], [88, 11], [44, 4]]) {
    const l = /** @type {any} */ ({ way, w: side, h: side, ci: 8, co: 8, skip: true, N: 1, rows }), b = K.buf(side * side * 16), p = await K.layer(l, null, b, K.buf(side * side * 16)), tiles = (side / (way === 'f43' ? 4 : 2)) ** 2;
    const asked = (/** @type {number} */ k, /** @type {(x: number, y: number) => number} */ of) => p.filter((_, i) => i % 3 === k).reduce((a, q) => a + of(q[2], q[3]), 0), busy = W.lanes(l, rows);
    assert.deepEqual([busy.mul, busy.side, busy.side], [tiles / 4 / asked(1, (x) => 16 * x), tiles / asked(0, (x, y) => 64 * x * y), tiles / asked(2, (x, y) => 64 * x * y)], `${way}, ${side} px, ${rows} rows`);
  }
  await clean(g);
  g.device.destroy();
});

test('the four parts at the phone\'s own sizes: valid, within its limits, a row for everything asked', opts, async () => {
  const g = await phone(), said = /** @type {string[]} */ ([]), kept = /** @type {any[]} */ ([]);
  Object.defineProperty(globalThis.navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: g.device.features, limits: g.device.limits, info: {}, requestDevice: async () => g.device }) } });
  const gpu = /** @type {any} */ ({ lost: [], faults: [], modules: 0, errors: [], warnings: 0, pipelines: 0, pipeMs: 0, pipeWorst: 0, slow: [], devices: 0, ended: [] });
  // (nothing is computed, so what is read back is wrong: called right here, or no way would ever be timed as the best)
  const tools = { ...S.TOOLS, check: async (/** @type {any[]} */ ...a) => ({ ...await S.check(.../** @type {[any, any, any]} */ (a)), off: 0, size: 1 }) };
  const run = async (/** @type {any} */ cfg) => (await S.speedStage({ budgetMs: 120_000, wakeMs: 1, ...cfg }, gpu, (s) => said.push(s), (o) => kept.push(JSON.stringify(o)), tools)).out;
  try {
    const anvil = await run({ part: 'anvil', soakMs: 50 });
    assert.equal(anvil.err, undefined); assert.equal(anvil.f16, 1); assert.equal(anvil.layers.length, 25); assert.equal(anvil.split.length, 2); assert.ok(anvil.soak.length >= 1 && anvil.soak.length <= 120);
    assert.deepEqual(H.headOf(anvil.layers), { ms: 2, of: 20 }, 'a clock that says 1 ms a layer: the bank and what it reads, beside the 18 layers of 3 × 3 and the two of 1 × 1');
    const next = await run({ part: 'super' });
    assert.deepEqual([next.err, next.cut, next.supers.filter((/** @type {any} */ r) => r.err)], [undefined, undefined, []]);
    assert.deepEqual(next.supers.map((/** @type {any} */ r) => [r.name, r.share > 0]), [['anvil', false], ['small', true], ['large', true], ['anvil', false], ['lean', true], ['small', true], ['large', true], ['anvil', false]]);
    const ways = await run({ part: 'ways', aimMs: 0.01, peakGroups: 1 });
    assert.deepEqual(ways.ways.filter((/** @type {any} */ r) => r.err), []);
    assert.equal(ways.cut, undefined); assert.ok(ways.peak.gmacs > 0, JSON.stringify(ways.peak));
    for (const way of ['now', 'f23', 'f43', 'flat', 'pw', 'dw']) assert.ok(ways.ways.some((/** @type {any} */ r) => r.way === way), way);
    assert.deepEqual([ways.ways.some((/** @type {any} */ r) => r.bake), ways.ways.filter((/** @type {any} */ r) => r.way === 'f43').every((/** @type {any} */ r) => r.parts?.length === 3 || r.last)], [true, true]);
    assert.ok(ways.ways.filter((/** @type {any} */ r) => r.last).length >= 15, 'each way as it is best cut, on all five layers');
    // every option at once, and each layer its own way: the most programs and the largest weights
    const per = [[352, 64, 'flat'], [176, 96, 'f23'], [88, 160, 'f43']];
    for (const best of [null, { way: 'f43', N: 4, tex: true, rows: { f23: [[352, 64, 16]], f43: [[352, 64, H.ALL]] }, bake: true, flatN: 1, per }, { way: 'f23', N: 1, tex: false, bake: true }]) {
      const d = await run({ part: 'designs', best, layers: anvil.layers }), passes = best?.per ? 3 : 2, names = Object.keys(H.DESIGNS).length;
      assert.deepEqual(d.designs.filter((/** @type {any} */ r) => r.err), []);
      assert.equal(d.designs.length, 1 + (names + 1) * passes); assert.ok(d.designs.every((/** @type {any} */ r) => r.full > 0 && (r.share > 0 || r.way === 'now'))); assert.deepEqual([d.designs[0].name, d.designs[0].way], ['anvil', 'now']);
    }
    await clean(g);
    assert.ok(g.seen.largest <= 128 * MB, `the largest buffer is ${Math.round(g.seen.largest / MB)} MB`);
    assert.ok(g.seen.most <= 256 * MB, `the most held at once is ${Math.round(g.seen.most / MB)} MB`);
    console.log(`# the largest buffer ${Math.round(g.seen.largest / MB)} MB, the most held at once ${Math.round(g.seen.most / MB)} MB, ${g.modules.length} programs`);
    assert.ok(kept.length > 60 && said.length > 60); assert.ok(kept.at(-1)?.length < 20_000, 'a stage\'s report is small');
  } finally { g.device.destroy(); }
});
