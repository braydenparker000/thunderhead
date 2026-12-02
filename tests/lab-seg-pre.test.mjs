// AI masks (frontend/lab/engine/seg/): the maths around the networks, with no browser. Resampling keeps means and
// interpolates; the networks' inputs are normalised as they were trained; the guided filter puts a coarse map's edge
// on the photo's own edge; "tap the subject" keeps the part tapped; the CPU kernels compute what a hand sum does; and,
// where scripts/seg-model.mjs has fetched them, both networks read and the sky network finds a synthetic sky, the
// same bytes every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resample, u2Input, deeplabInput, softmaxOf, guided, bytes, keepAt, maskSize, box } from '../frontend/lab/engine/seg/pre.js';
import { run } from '../frontend/lab/engine/seg/cpu.js';
import { node } from '../frontend/lab/engine/seg/ir.js';
import { NETS, SKY, SUBJECT, ISNET, PEOPLE, SKYHIGH } from '../frontend/lab/engine/seg/nets.js';
import { graphOf, mask } from '../frontend/lab/engine/seg/pipeline.js';
import { runCpu } from '../frontend/lab/engine/seg/cpu.js';
import { present, fileOf } from '../scripts/seg-model.mjs';

test('resampling: a shrink averages what each pixel covers, an enlargement interpolates, a flat picture stays flat', () => {
  assert.deepEqual(Array.from(resample(Float32Array.from([1, 3, 5, 7]), 1, 2, 2, 1, 1)), [4]);
  const up = resample(Float32Array.from([0, 1]), 1, 2, 1, 4, 1);
  assert.deepEqual(Array.from(up), [0, 0.25, 0.75, 1]);
  const flat = resample(new Float32Array(3 * 37 * 23).fill(0.5), 3, 37, 23, 320, 320);
  assert.ok(flat.every((v) => Math.abs(v - 0.5) < 1e-6));
  const odd = resample(Float32Array.from({ length: 7 * 5 }, (_, i) => i), 1, 7, 5, 3, 2), mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(Math.abs(mean(odd) - 17) < 1e-4, 'a shrink keeps the mean');
  assert.deepEqual(maskSize(4000, 3000), [2048, 1536]);
  assert.deepEqual(maskSize(800, 600), [800, 600]);
});

test('inputs: U²-Netp over the brightest value less ImageNet\'s mean over its deviation; the sky network (p − 127) / 127.5', () => {
  const rgb = Float32Array.from([255, 0, 255, 0, 255, 0]), x = u2Input(rgb);
  assert.ok(Math.abs(x[0] - (1 - 0.485) / 0.229) < 1e-5 && Math.abs(x[1] - (0 - 0.485) / 0.229) < 1e-5 && Math.abs(x[4] - (1 - 0.406) / 0.225) < 1e-5);
  assert.deepEqual(Array.from(deeplabInput(Float32Array.from([0, 127, 255]))).map((v) => +v.toFixed(4)), [-0.9961, 0, 1.0039]);
  const p = softmaxOf(Float32Array.from([0, 1, 2, 3, 0, 1]), 3, 1);
  assert.ok(Math.abs(p[0] - Math.exp(2) / (1 + Math.exp(2) + Math.exp(0))) < 1e-6);
});

test('box means: clipped at the edges, exact inside', () => {
  const b = box(Float32Array.from([1, 2, 3, 4, 5]), 5, 1, 1);
  assert.deepEqual(Array.from(b).map((v) => +v.toFixed(5)), [1.5, 2, 3, 4, 4.5]);
});

test('the guided filter moves a coarse map\'s soft, misplaced edge onto the photo\'s own sharp edge', () => {
  // a photo: sky blue left of x = 151, dark green right; the network's map: a 32 × 20 blur, its middle 4 px off
  const W = 300, H = 200, G = new Float32Array(3 * W * H), edge = 151;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, sky = x < edge; G[k] = sky ? 0.35 : 0.1; G[W * H + k] = sky ? 0.55 : 0.3; G[2 * W * H + k] = sky ? 0.95 : 0.12; }
  const mw = 30, mh = 20, m = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) m[y * mw + x] = 1 / (1 + Math.exp(((x + 0.5) * 10 - (edge + 4)) / 8));
  const q = guided(G, W, H, m, mw, mh, { work: 300, steps: [[24, 4e-3, 0, 1], [6, 5e-4, 0.25, 0.75]], final: [0.1, 0.9] });
  const row = Array.from(q.subarray(100 * W, 101 * W));
  assert.ok(row.slice(0, edge - 2).every((v) => v > 0.9), `sky side: ${row.slice(edge - 8, edge).map((v) => v.toFixed(2))}`);
  assert.ok(row.slice(edge + 2).every((v) => v < 0.1), `ground side: ${row.slice(edge, edge + 8).map((v) => v.toFixed(2))}`);
  const again = guided(G, W, H, m, mw, mh, { work: 300, steps: [[24, 4e-3, 0, 1], [6, 5e-4, 0.25, 0.75]], final: [0.1, 0.9] });
  assert.deepEqual(bytes(again), bytes(q), 'deterministic');
});

test('mask bytes and "tap the subject"', () => {
  assert.deepEqual(Array.from(bytes(Float32Array.from([-1, 0, 0.5, 1, 2]))), [0, 0, 128, 255, 255]);
  const W = 40, H = 10, data = new Uint8Array(W * H);
  for (let y = 2; y < 8; y++) { for (let x = 2; x < 10; x++) data[y * W + x] = 255; for (let x = 25; x < 35; x++) data[y * W + x] = 200; }
  const m = keepAt({ width: W, height: H, data: data.slice() }, 30 / W, 5 / H);
  assert.equal(m.data[5 * W + 5], 0, 'the other part goes'); assert.equal(m.data[5 * W + 30], 200, 'the tapped part stays');
  assert.deepEqual(keepAt({ width: W, height: H, data: data.slice() }, 0.5, 0.05).data, data, 'a tap on nothing keeps all');
});

test('the CPU kernels: a dilated, strided, grouped convolution, pools and resizes as by hand', () => {
  const x = Float32Array.from({ length: 2 * 5 * 5 }, (_, i) => (i % 7) - 3);
  // depthwise 3 × 3, dilation 2, padding 2, stride 2: output (c, oy, ox) = Σ w · x(c, 2oy − 2 + 2ky, 2ox − 2 + 2kx)
  const w = Float32Array.from({ length: 2 * 9 }, (_, i) => (i % 5) - 2), n = node('conv', ['x'], 'y', [2, 3, 3], { w, b: Float32Array.from([0.5, -1]), O: 2, I: 1, kh: 3, kw: 3, sh: 2, sw: 2, dh: 2, dw: 2, pt: 2, pl: 2, groups: 2, lo: -4, hi: 6 });
  const y = run(n, [x], [[2, 5, 5]]);
  for (let c = 0; c < 2; c++) for (let oy = 0; oy < 3; oy++) for (let ox = 0; ox < 3; ox++) {
    let s = c ? -1 : 0.5;
    for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) { const iy = oy * 2 - 2 + ky * 2, ix = ox * 2 - 2 + kx * 2; if (iy >= 0 && iy < 5 && ix >= 0 && ix < 5) s += w[c * 9 + ky * 3 + kx] * x[(c * 5 + iy) * 5 + ix]; }
    assert.ok(Math.abs(y[(c * 3 + oy) * 3 + ox] - Math.min(6, Math.max(-4, s))) < 1e-5);
  }
  const mp = run(node('maxpool', ['x'], 'y', [1, 2, 2], { kh: 2, kw: 2, sh: 2, sw: 2, pt: 0, pl: 0 }), [Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])], [[1, 3, 3]]);
  assert.deepEqual(Array.from(mp), [5, 6, 8, 9], 'ceil-mode windows clipped at the edge');
  const half = run(node('resize', ['x'], 'y', [1, 1, 4], { mode: 'half' }), [Float32Array.from([0, 1])], [[1, 1, 2]]), align = run(node('resize', ['x'], 'y', [1, 1, 3], { mode: 'align' }), [Float32Array.from([0, 1])], [[1, 1, 2]]);
  assert.deepEqual(Array.from(half), [0, 0.25, 0.75, 1]); assert.deepEqual(Array.from(align), [0, 0.5, 1]);
});

const have = (await Promise.all(NETS.map(present))).every((s) => s === 'ok');
const opts = { skip: !have && 'the networks are not fetched (node scripts/seg-model.mjs)', timeout: 300_000 };

test('both networks read: U²-Netp to one 320 × 320 map, the sky network to 32 class scores', opts, async () => {
  const u = graphOf(SUBJECT, new Uint8Array(await readFile(fileOf(SUBJECT)))), s = graphOf(SKY, new Uint8Array(await readFile(fileOf(SKY))));
  assert.deepEqual(u.shapes.get(u.output), [1, 320, 320]); assert.ok(u.macs() > 1e10 && u.macs() < 3e10, `${u.macs()}`);
  assert.deepEqual(s.shapes.get(s.output), [32, 32, 32]); assert.ok(s.macs() > 3e9 && s.macs() < 5e9);
});

test('the sky network finds a synthetic sky over a synthetic ground, the same bytes twice', opts, async () => {
  const g = graphOf(SKY, new Uint8Array(await readFile(fileOf(SKY)))), W = 192, H = 128, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, sky = y < H * 0.55 - 6 * Math.sin(x / 9), n = ((x * 7 + y * 13) % 11) * 3;
    data.set(sky ? [90 + y / 2, 150 + y / 3, 235, 255] : [40 + n, 90 + n, 30 + n, 255], i);
  }
  const pic = { width: W, height: H, data }, a = await mask(SKY, g, pic, (x) => runCpu(g, x)), b = await mask(SKY, g, pic, (x) => runCpu(g, x));
  assert.equal(a.width, W); assert.equal(a.height, H); assert.deepEqual(a.data, b.data);
  const mean = (y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) { s += a.data[y * W + x]; n++; } return s / n; };
  assert.ok(mean(0, 40) > 200, `sky: ${mean(0, 40)}`); assert.ok(mean(100, H) < 30, `ground: ${mean(100, H)}`);
});

/** The most a run holds at once, in bytes: the weights (half where half) and the live tensors as plan() lets them go. */
function peak(g) {
  const { nodes, last } = g.plan(), size = (t) => g.shapes.get(t).reduce((a, b) => a * b, 4), live = new Map([[g.input, size(g.input)]]);
  let w = 0, most = 0;
  for (const n of nodes) w += (n.w?.byteLength || 0) + (n.w16?.byteLength || 0) + (n.b?.byteLength || 0) + (n.b16?.byteLength || 0);
  nodes.forEach((n, k) => { live.set(n.output, size(n.output)); most = Math.max(most, [...live.values()].reduce((a, b) => a + b, 0)); for (const i of n.inputs) if ((last.get(i) ?? -1) <= k) live.delete(i); });
  return { w, most, total: w + most };
}
test('the high quality\'s networks read: IS-Net to one 1024 × 1024 map with half weights, the people network to six classes; each within its GPU budget', opts, async () => {
  const i = graphOf(ISNET, new Uint8Array(await readFile(fileOf(ISNET)))), p = graphOf(PEOPLE, new Uint8Array(await readFile(fileOf(PEOPLE))));
  assert.deepEqual(i.shapes.get(i.output), [1, 1024, 1024]); assert.ok(i.macs() > 1.2e11 && i.macs() < 2e11, `IS-Net: ${i.macs()}`);
  assert.ok(i.nodes.filter((n) => n.op === 'conv').every((n) => n.w16 && !n.w), 'IS-Net\'s weights stay half');
  assert.equal(p.shapes.get(p.output)[0], 6, 'background, hair, body skin, face skin, clothes, others');
  for (const [n, g] of [[ISNET, i], [PEOPLE, p], [SKYHIGH, graphOf(SKYHIGH, new Uint8Array(await readFile(fileOf(SKYHIGH))))], [SUBJECT, graphOf(SUBJECT, new Uint8Array(await readFile(fileOf(SUBJECT))))]]) {
    const m = peak(g);
    assert.ok(m.total <= n.gpuBytes, `${n.id}: ${(m.w / 1e6).toFixed(0)} MB weights + ${(m.most / 1e6).toFixed(0)} MB live = ${(m.total / 1e6).toFixed(0)} MB, over its ${n.gpuBytes / 1e6} MB`);
  }
});
