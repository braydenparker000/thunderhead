// Photos Part 4 AI segmentation & LaMa unit tests (no browser):
//   - onnx.js: multi-consumer Conv does NOT fold downstream Relu in place (preserves pre-ReLU skip branches)
//   - bestrun.js: crop() clamps out-of-bounds rectangles safely without RangeError
//   - ortrun.js: run() copies output buffers and disposes both outputs and input feeds (even on error)
//   - gpu.js / bestrun.js / worker.js static invariants: f16 bias flag (hasB), try/finally release, strided max, job serialization
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onnxGraph } from '../frontend/lab/engine/seg/onnx.js';
import { crop } from '../frontend/lab/engine/seg/bestrun.js';
import { run as ortRun } from '../frontend/lab/engine/seg/ortrun.js';

// Minimal ONNX protobuf encoder for single-conv + relu + optional skip-add graph
const varint = (n) => { const out = []; let v = BigInt(n); do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; out.push(b); } while (v); return out; };
const bytesField = (tag, arr) => [...varint((tag << 3) | 2), ...varint(arr.length), ...arr];
const strField = (tag, s) => bytesField(tag, [...new TextEncoder().encode(s)]);
const intField = (tag, n) => [...varint((tag << 3) | 0), ...varint(n)];
const floatsBytes = (arr) => [...new Uint8Array(new Float32Array(arr).buffer)];
const tensorProto = (name, dims, vals) => [
  ...dims.flatMap((d) => intField(1, d)),
  ...intField(2, 1), // FLOAT
  ...strField(8, name),
  ...bytesField(9, floatsBytes(vals)),
];
const valInfo = (name) => strField(1, name);
const nodeProto = (op, ins, outs) => [
  ...ins.flatMap((i) => strField(1, i)),
  ...outs.flatMap((o) => strField(2, o)),
  ...strField(4, op),
];
const makeModel = (nodes, inits, input, output) => {
  const graph = [
    ...nodes.flatMap((n) => bytesField(1, n)),
    ...inits.flatMap((t) => bytesField(5, t)),
    ...bytesField(11, valInfo(input)),
    ...bytesField(12, valInfo(output)),
  ];
  return new Uint8Array(bytesField(7, graph));
};

test('onnx.js folds single-use Conv->Relu but preserves pre-Relu Conv when forked to another consumer', () => {
  const w = tensorProto('W', [1, 1, 1, 1], [1]);
  // Case 1: linear Conv -> Relu (single consumer of c0) => folded into conv with lo = 0
  const m1 = makeModel([nodeProto('Conv', ['x', 'W'], ['c0']), nodeProto('Relu', ['c0'], ['y'])], [w], 'x', 'y');
  const g1 = onnxGraph(m1, [1, 4, 4]);
  assert.equal(g1.nodes.length, 1);
  assert.equal(g1.nodes[0].op, 'conv');
  assert.equal(g1.nodes[0].lo, 0);

  // Case 2: forked Conv -> Relu AND Add(c0, r0) => Conv has 2 consumers, MUST NOT fold Relu into Conv!
  const m2 = makeModel(
    [nodeProto('Conv', ['x', 'W'], ['c0']), nodeProto('Relu', ['c0'], ['r0']), nodeProto('Add', ['c0', 'r0'], ['y'])],
    [w], 'x', 'y',
  );
  const g2 = onnxGraph(m2, [1, 4, 4]);
  assert.equal(g2.nodes.length, 3);
  assert.equal(g2.nodes[0].op, 'conv');
  assert.equal(g2.nodes[0].lo, -Infinity, 'forked conv must keep unclamped output for skip consumer');
  assert.equal(g2.nodes[1].op, 'add0');
  assert.equal(g2.nodes[1].lo, 0);
  assert.deepEqual(g2.nodes[2].inputs, ['c0', 'r0']);
});

test('bestrun.js crop() clamps out-of-bounds, negative, and zero-area boxes cleanly', () => {
  const pic = { width: 8, height: 6, data: new Uint8ClampedArray(8 * 6 * 4).fill(128) };
  for (const r of [[-10, -10, 5, 5], [100, 100, 10, 10], [8, 6, 4, 4], [7.9, 5.9, 0, 0], [2, 2, 100, 100]]) {
    const c = crop(pic, r);
    assert.ok(c.width >= 1 && c.height >= 1);
    assert.ok(c.x >= 0 && c.x < pic.width && c.y >= 0 && c.y < pic.height);
    assert.ok(c.x + c.width <= pic.width && c.y + c.height <= pic.height);
    assert.equal(c.data.length, c.width * c.height * 4);
  }
});

test('ortrun.js run() clones output data and disposes feeds and outputs on both success and failure', async () => {
  const disposed = [];
  const makeT = (name, vals) => ({ data: new Float32Array(vals), dims: [vals.length], dispose() { disposed.push(name); this.data = null; } });
  const inA = makeT('inA', [1, 2]), outY = makeT('outY', [3, 4]);
  const res = await ortRun({ s: { run: async () => ({ y: outY }) } }, { a: inA });
  assert.deepEqual(Array.from(res.y.data), [3, 4], 'cloned data survives output dispose');
  assert.deepEqual(disposed.sort(), ['inA', 'outY']);

  disposed.length = 0;
  const inB = makeT('inB', [5]);
  await assert.rejects(() => ortRun({ s: { run: async () => { throw new Error('ort boom'); } } }, { b: inB }), /ort boom/);
  assert.deepEqual(disposed, ['inB'], 'input feeds are disposed even when session.run throws');
});

test('seg gpu.js, bestrun.js, and worker.js preserve f16 bias, release-in-finally, strided fill scan, and job queue', () => {
  const gpu = readFileSync(new URL('../frontend/lab/engine/seg/gpu.js', import.meta.url), 'utf8');
  assert.match(gpu, /hasB:\s*!!B/, 'gpu.js records hasB from half/f32 bias B');
  assert.match(gpu, /wt\.hasB\s*\?\s*1\s*:\s*0/, 'gpu.js passes wt.hasB for conv/deconv');
  assert.doesNotMatch(gpu, /wt\.bias,\s*n\.b\s*\?\s*1\s*:\s*0/, 'no legacy n.b check that breaks f16 bias');

  const best = readFileSync(new URL('../frontend/lab/engine/seg/bestrun.js', import.meta.url), 'utf8');
  assert.match(best, /finally\s*\{\s*await\s+release\(net\);?\s*\}/, 'subject() releases net in finally');
  assert.doesNotMatch(best, /Math\.max\(\.\.\.y\.subarray/, 'fill() avoids stack-blowing spread on partial subarray');

  const worker = readFileSync(new URL('../frontend/lab/engine/seg/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /chain\s*=\s*chain\.then/, 'worker serializes inference jobs on a promise chain');
  assert.match(worker, /oldDev\)\?\.destroy\?\.\(\)/, 'worker config reset destroys old GPUDevice');
  assert.match(worker, /oldReady[\s\S]*dispose\?\.\(\)/, 'worker config reset disposes old runners');

  assert.match(best, /finally\s*\{\s*await\s+release\(SAM\);?\s*\}/, 'samEncode releases SAM encoder in finally');
  assert.match(best, /finally\s*\{\s*await\s+release\(DETECT\);?\s*\}/, 'people releases RF-DETR in finally');
  assert.match(best, /finally\s*\{\s*await\s+release\(FACE\);?\s*\}/, 'faceClasses releases face parser in finally');
  assert.match(best, /finally\s*\{\s*await\s+release\(LAMA\);?\s*\}/, 'fill releases LaMa in finally');

  const ort = readFileSync(new URL('../frontend/lab/engine/seg/ortrun.js', import.meta.url), 'utf8');
  assert.match(ort, /if\s*\(k\s*!==\s*key\)/, 'ortrun evicts any different graph session including SAM encoder->decoder');
  assert.match(ort, /URL\.revokeObjectURL\(mod\)/, 'ortrun revokes runtime module blob URL');

  const idx = readFileSync(new URL('../frontend/lab/engine/seg/index.js', import.meta.url), 'utf8');
  assert.match(idx, /w\.terminate\(\)/, 'seg index terminates failed worker in onerror');
  assert.match(idx, /extra\.emb\?\.e0\?\.buffer/, 'seg index transfers SAM embedding buffers');
  assert.match(idx, /extra\.hole\?\.buffer/, 'seg index transfers LaMa hole buffer');
  assert.match(idx, /budget\(\)\.shrink\(/, 'seg index shrinks graph budget before heavy seg jobs');

  const sess = readFileSync(new URL('../frontend/photos/app/session.js', import.meta.url), 'utf8');
  assert.match(sess, /segObj\(\)\.then\(\(m\)\s*=>\s*m\?\.forget\?\.\(\)\)/, 'session releases SAM embedding on photo switch/shut');
});

test('files.js read() pre-allocates and reassembles multi-piece cache entries accurately', async () => {
  const { read } = await import('../frontend/lab/engine/seg/files.js');
  const p0 = new Uint8Array([1, 2, 3, 4]), p1 = new Uint8Array([5, 6, 7]);
  const map = new Map([
    ['/m/x', new Response('', { headers: { 'x-th-pieces': '2', 'x-th-bytes': '7' } })],
    ['/m/x?piece=0', new Response(p0)],
    ['/m/x?piece=1', new Response(p1)],
  ]);
  const fakeCache = /** @type {any} */ ({ match: async (u) => map.get(u)?.clone() });
  const got = await read(fakeCache, '/m/x');
  assert.deepEqual(Array.from(got), [1, 2, 3, 4, 5, 6, 7]);
});

test('rasters.js attach() ignores async load completion after photo switch', async () => {
  const rasters = await import('../frontend/lab/engine/seg/rasters.js');
  const src = readFileSync(new URL('../frontend/lab/engine/seg/rasters.js', import.meta.url), 'utf8');
  assert.match(src, /const\s+expected\s*=\s*active[\s\S]*if\s*\(active\s*!==\s*expected\)\s*return;/, 'rasters guards async load against photo switch');
  rasters.forPhoto('p1');
  assert.equal(rasters.isLoaded('nonexistent'), false);
  rasters.forget();
});
