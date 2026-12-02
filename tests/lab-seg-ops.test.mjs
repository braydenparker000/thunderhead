// The segmentation runner's newer pieces against sums done by hand, with no browser: half floats (f16.js) round to
// nearest even and come back exactly; an ONNX file rewritten to half weights (onnxToHalf, what scripts/seg-model.mjs
// does to IS-Net) runs to the same answer as its float32 source within half-float rounding; and the CPU kernels added
// for the people network (tflite.js: the transposed convolution, nearest resize, broadcast arithmetic and the patch
// attention's softmax and sum) do what ir.js says. The GPU kernels are held to these by tests/lab-seg-browser.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { half, unhalf, widen, onnxToHalf } from '../frontend/lab/engine/seg/f16.js';
import { onnxGraph } from '../frontend/lab/engine/seg/onnx.js';
import { run, runCpu } from '../frontend/lab/engine/seg/cpu.js';
import { node } from '../frontend/lab/engine/seg/ir.js';

test('half floats: exact where representable, nearest-even between, saturating to infinity, subnormals kept', () => {
  for (const v of [0, 1, -2, 0.5, 65504, -65504, 2 ** -14, 2 ** -24, 1.5, 1023.5]) assert.equal(unhalf(half(v)), v, String(v));
  assert.equal(unhalf(half(1 + 2 ** -11)), 1, 'halfway rounds to even (down)');
  assert.equal(unhalf(half(1 + 3 * 2 ** -11)), 1 + 2 ** -9, 'halfway rounds to even (up)');
  assert.equal(unhalf(half(1e6)), Infinity); assert.ok(Number.isNaN(unhalf(half(NaN))));
  for (let k = 0; k < 2000; k++) { const v = (Math.random() - 0.5) * 20; assert.ok(Math.abs(unhalf(half(v)) - v) <= Math.abs(v) * 2 ** -11 + 2 ** -25, String(v)); }
  assert.deepEqual([...widen(Uint16Array.from([half(3), half(-0.25)]))], [3, -0.25]);
});

// a tiny ONNX file written by hand: input x [2, 3, 3] → Conv 1×1 (2 → 2, with bias) → y
const vb = (v) => { const b = []; do { let x = v % 128; v = Math.floor(v / 128); if (v) x |= 128; b.push(x); } while (v); return b; };
const len = (f, body) => Uint8Array.from([...vb(f * 8 + 2), ...vb(body.length), ...body]);
const num = (f, v) => Uint8Array.from([...vb(f * 8), ...vb(v)]);
const str = (f, s) => len(f, [...new TextEncoder().encode(s)]);
const cat = (...p) => Uint8Array.from(p.flatMap((x) => [...x]));
const tensor = (name, dims, vals) => len(5, cat(...dims.map((d) => num(1, d)), num(2, 1), str(8, name), len(9, [...new Uint8Array(Float32Array.from(vals).buffer)])));
const W = [0.1234567, -1.75, 2.0001, 0.3333333], B = [0.5, -0.0625];
const model = len(7, cat(len(1, cat(str(1, 'x'), str(1, 'w'), str(1, 'b'), str(2, 'y'), str(4, 'Conv'))), tensor('w', [2, 2, 1, 1], W), tensor('b', [2], B), len(11, str(1, 'x')), len(12, str(1, 'y'))));

test('an ONNX file with half weights runs as its float32 source does, within the halves\' rounding', async () => {
  const x = Float32Array.from({ length: 18 }, (_, i) => Math.sin(i) * 3);
  const want = Array.from({ length: 18 }, (_, i) => { const c = Math.floor(i / 9), p = i % 9; return B[c] + W[c * 2] * x[p] + W[c * 2 + 1] * x[9 + p]; });
  const g32 = onnxGraph(model, [2, 3, 3]), y32 = await runCpu(g32, x);
  want.forEach((v, i) => assert.ok(Math.abs(y32[i] - v) < 1e-5, `float32 ${i}`));
  const h = onnxToHalf(model);
  assert.ok(h.length < model.length, 'smaller');
  const g16 = onnxGraph(h, [2, 3, 3]), n = g16.nodes[0];
  assert.ok(n.w16 instanceof Uint16Array && !n.w, 'the weights stay half until run');
  assert.deepEqual([...n.w16], W.map(half));
  const y16 = await runCpu(g16, x);
  want.forEach((v, i) => assert.ok(Math.abs(y16[i] - v) < 1e-2 * (1 + Math.abs(v)), `half ${i}: ${y16[i]} vs ${v}`));
});

test('the people network\'s kernels: transposed convolution, nearest resize, broadcasts, patch softmax and sum', () => {
  // transposed convolution, stride 2, kernel 2 × 2: each input pixel spreads its weights over its own 2 × 2 block
  const dc = node('deconv', ['x'], 'y', [1, 4, 4], { I: 1, kh: 2, kw: 2, sh: 2, sw: 2, w: Float32Array.from([1, 2, 3, 4]), b: Float32Array.from([10]) });
  const yd = run(dc, [Float32Array.from([1, 2, 3, 4])], [[1, 2, 2]]);
  assert.deepEqual([...yd], [11, 12, 12, 14, 13, 14, 16, 18, 13, 16, 14, 18, 19, 22, 22, 26]);
  // nearest resize 2 → 4 (TensorFlow's legacy, src = floor(dst · in / out))
  const nr = node('resize', ['x'], 'y', [1, 1, 4], { nearest: true, mode: 'asym' });
  assert.deepEqual([...run(nr, [Float32Array.from([5, 7])], [[1, 1, 2]])], [5, 5, 7, 7]);
  // broadcast: one channel over two ('chan'); a 1 × 2 tile over a 2 × 4 picture ('tile')
  const x = Float32Array.from({ length: 16 }, (_, i) => i);
  const ch = run(node('add', ['x', 'b'], 'y', [2, 2, 4], { bc: 'chan' }), [x, Float32Array.from([100, 200, 300, 400, 500, 600, 700, 800])], [[2, 2, 4], [1, 2, 4]]);
  assert.deepEqual([...ch], [...x].map((v, i) => v + 100 * ((i % 8) + 1)));
  const tl = run(node('mul', ['x', 'b'], 'y', [2, 2, 4], { bc: 'tile' }), [x, Float32Array.from([1, -1, 2, -2])], [[2, 2, 4], [2, 1, 2]]);
  assert.deepEqual([...tl], [...x].map((v, i) => v * [[1, -1], [2, -2]][Math.floor(i / 8)][i % 2]));
  // patches 1 × 2 over a 2 × 4 picture: 4 patches; each of the 2 places' softmax over them, and their sum
  const ps = run(node('psoftmax', ['x'], 'y', [1, 2, 4], { bh: 1, bw: 2 }), [Float32Array.from([0, 1, Math.log(3), 0, 0, 0, 0, 0])], [[1, 2, 4]]);
  const at = (k, p) => ps[Math.floor(k / 2) * 4 + (k % 2) * 2 + p];
  assert.ok(Math.abs(at(0, 0) - 1 / 6) < 1e-6 && Math.abs(at(1, 0) - 3 / 6) < 1e-6 && Math.abs(at(2, 0) - 1 / 6) < 1e-6, 'place 0: e^0, e^ln3, e^0, e^0');
  for (let p = 0; p < 2; p++) assert.ok(Math.abs([0, 1, 2, 3].reduce((s, k) => s + at(k, p), 0) - 1) < 1e-6, `place ${p} sums to one`);
  const pu = run(node('psum', ['x'], 'y', [1, 1, 2], { bh: 1, bw: 2 }), [Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8])], [[1, 2, 4]]);
  assert.deepEqual([...pu], [1 + 3 + 5 + 7, 2 + 4 + 6 + 8]);
});
