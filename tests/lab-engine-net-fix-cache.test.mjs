// Two of the network's keepings, in node. neural.js `compile`: a compile that failed is not kept (one transient
// failure used to leave Starfish lost until a reload), the next ask tries again. net-cpu.js `helper`: each piece the
// CPU made keeps its own settings until it is laid in (a slot shared round four was overwritten by the fifth piece
// while the first still waited), and a slot is used again once its piece is in. And how many workers a phone gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../frontend/lab/engine/neural.js';
import { helper, workers } from '../frontend/lab/engine/net-cpu.js';

test('a compile that failed is asked again, not kept', async () => {
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked++; throw new Error('offline'); };
  try {
    const device = /** @type {any} */ ({ features: new Set() });
    const a = compile(device, 'f32');
    await assert.rejects(a);
    const seen = asked;
    assert.ok(seen > 0);
    const b = compile(device, 'f32');
    assert.notEqual(a, b, 'a new compile');
    await assert.rejects(b);
    assert.ok(asked > seen, 'the network was fetched again');
    // while one is on its way, it is the one given
    globalThis.fetch = () => new Promise(() => {});
    const c = compile(device, 'f32');
    assert.equal(compile(device, 'f32'), c);
  } finally { globalThis.fetch = real; }
});

test('each piece the CPU made keeps its own settings until it is laid in', async () => {
  globalThis.GPUBufferUsage ??= { COPY_DST: 8, MAP_READ: 1, COPY_SRC: 4, MAP_WRITE: 2, STORAGE: 128, UNIFORM: 64 };
  globalThis.GPUMapMode ??= { READ: 1, WRITE: 2 };
  const win = 12, slots = [];
  let done = () => {};
  const device = {
    createBuffer: ({ size }) => ({ size, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size), unmap() {}, destroy() {} }),
    createCommandEncoder: () => ({ beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }), copyBufferToBuffer() {}, finish: () => ({}) }),
    queue: { submit() {}, onSubmittedWorkDone: () => new Promise((r) => { done = r; }) },
  };
  const net = { core: 100, parts: { g: { kind: 'f32', win, mosaic: 1, sigma: 2, output: 3 }, bufs: [{}, {}, {}, {}],
    at: (slot) => { slots.push(slot); return Object.assign([['cut', `cut${slot}`, 1, 1, 1], ['place', `place${slot}`, 1, 1, 1]], { vw: 12, vh: 12, pre: 1 }); } } };
  const cpu = { n: 1, run: async () => new Float32Array(3 * win * win), end() {} };
  const help = helper(/** @type {any} */ (device), net, /** @type {any} */ (cpu));
  const made = [];
  for (let k = 0; k < 6; k++) made.push(await help(0, 0, 12, 12, null, 1, 0, 0));
  assert.equal(new Set(slots).size, 6, `six pieces waiting, six slots (${slots})`);
  // the first laid in: its place pass uses its own settings, and its slot is free once the GPU has done it
  const binds = [];
  const enc = { copyBufferToBuffer() {}, beginComputePass: () => ({ setPipeline() {}, setBindGroup(_, b) { binds.push(b); }, dispatchWorkgroups() {}, end() {} }) };
  made[0](enc);
  assert.deepEqual(binds, [`place${slots[0]}`]);
  await new Promise((r) => setImmediate(r));
  done();
  await new Promise((r) => setImmediate(r));
  await help(0, 0, 12, 12, null, 1, 0, 0);
  assert.equal(slots.at(-1), slots[0], 'its slot is used again');
  assert.equal(await help(0, 0, 200, 12, null, 1, 0, 0), null, 'a piece too large for a window is not the CPU\'s');
});

test('the CPU helps with fewer workers where memory is short', () => {
  assert.equal(workers(8, 4), 2);
  assert.equal(workers(8, 3), 2);
  assert.equal(workers(8, 6), 4);
  assert.equal(workers(8, 8), 6);
  assert.equal(workers(12, undefined), 6);
  assert.equal(workers(4, 8), 2);
  assert.equal(workers(2, 2), 1);
});
