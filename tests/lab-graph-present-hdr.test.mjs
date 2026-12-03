// The live HDR preview without a screen (Settings › Rendering › HDR preview, photos/app/hdr-view.js, graph/present-hdr.js,
// graph/present.js `opts.hdr`). An HDR screen is not on hand, so what it shows is not seen here; what is checked:
// - the mapping is the Ultra HDR v1 display formula applied to app/hdr.js's own gain map (codes, GainMapMax, offsets), so
//   the preview and the HDR export agree; where the HDR rendition is the SDR picture (below the roll-off), and at a
//   headroom of 1, it gives back the SDR picture exactly;
// - the half floats written to the canvas are IEEE halves;
// - the SDR path is unchanged: with the preview off, and with it on where the canvas does not take extended range, the
//   canvas is configured and given the layer exactly as before, call for call; a viewport drawing to a sink (the readback
//   and CPU paths) never asks for the HDR mapping, and its layers are the same words with or without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainMap, STOPS } from '../frontend/photos/app/hdr.js';
import { extendedOf, encode, weightOf, mapper } from '../frontend/photos/app/hdr-view.js';
import { half, halves, toCanvas, canvasState } from '../frontend/lab/engine/graph/present-hdr.js';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';

const dec = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toEnc = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
/** A made-up SDR picture and its HDR rendition (hdr.js's convention: the scene / 4, encoded), w × h, with highlights the
 * SDR rolled off and shadows where the two agree. */
function pair(w = 64, h = 16) {
  const sdr = new Uint8ClampedArray(w * h * 4), hdr = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, t = x / (w - 1), lin = 0.02 * 2 ** (8 * t) * (1 + 0.1 * (y % 3)), c = [1, 0.9, 0.75];
    for (let k = 0; k < 3; k++) {
      const s = Math.min(1, lin * c[k] < 0.7 ? lin * c[k] : 0.7 + 0.3 * (1 - Math.exp(-(lin * c[k] - 0.7) / 0.3)));   // the SDR's roll-off
      sdr[i + k] = Math.round(toEnc(s) * 255); hdr[i + k] = Math.round(toEnc(Math.min(4, lin * c[k]) / 4) * 255);
    }
    sdr[i + 3] = hdr[i + 3] = 255;
  }
  return { sdr: { data: sdr, width: w, height: h }, hdr: { data: hdr, width: w, height: h } };
}

test('the preview is the Ultra HDR display formula over hdr.js\'s own gain map', () => {
  const { sdr, hdr } = pair(), g = gainMap(sdr, hdr), n = sdr.width * sdr.height;
  assert.ok(g.max > 1, `the made-up picture has highlights to lift (GainMapMax ${g.max.toFixed(2)})`);
  for (const headroom of [2 ** STOPS, 2, 1.5]) {
    const out = extendedOf(sdr, hdr, headroom), w = Math.max(0, Math.min(1, Math.log2(headroom) / g.max));
    assert.equal(weightOf(headroom, g.max), w);
    let worst = 0;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
      // Ultra HDR v1 §"Applying the gain map": HDR = (SDR + kSDR) * 2^(log2 gain * weight) - kHDR, log2 gain = recovery × max (gamma 1, min 0)
      const want = toEnc((dec(sdr.data[i * 4 + c]) + 1 / 64) * 2 ** ((g.data[i] / 255) * g.max * w) - 1 / 64);
      worst = Math.max(worst, Math.abs(out[i * 4 + c] - want));
    }
    assert.ok(worst < 1e-5, `headroom ${headroom}: ${worst}`);
  }
  // at full headroom the lifted highlights reach the HDR rendition's brightness (to the gain map's 8-bit step)
  const out = extendedOf(sdr, hdr), Y = (a, i, f = (v) => dec(v)) => 0.2126 * f(a[i]) + 0.7152 * f(a[i + 1]) + 0.0722 * f(a[i + 2]);
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), x = sdr.width - 3, i = (5 * sdr.width + x) * 4;
  const shown = Y(out, i, lin), meant = 4 * Y(hdr.data, i);
  assert.ok(meant > 1.5 && Math.abs(Math.log2(shown / meant)) < 0.05, `a highlight shows at ${shown.toFixed(3)}, the HDR rendition holds ${meant.toFixed(3)}`);
});

test('where the HDR rendition is the SDR picture, and at a headroom of 1, the preview is the SDR picture exactly', () => {
  const { sdr, hdr } = pair();
  const flat = extendedOf(sdr, null), none = extendedOf(sdr, hdr, 1), same = extendedOf(sdr, { ...sdr, data: sdr.data.map((v, i) => (i % 4 === 3 ? 255 : Math.round(toEnc(dec(v) / 4) * 255))) });
  for (const [name, out] of [['no rendition', flat], ['headroom 1', none]]) {
    for (let i = 0; i < sdr.data.length; i++) if (i % 4 !== 3) assert.equal(Math.round(out[i] * 255), sdr.data[i], `${name}: value ${i}`);
  }
  // below the roll-off the two renditions are one picture: no gain (the ease keeps the gain map at 0 under 0.6 of white)
  let lifted = 0; for (let i = 0; i < 20 * 4; i++) if (i % 4 !== 3 && Math.round(same[i] * 255) !== sdr.data[i]) lifted++;
  assert.equal(lifted, 0, 'the dark end is not lifted');
  // the mapper the viewport is handed reads a layer's words the same way
  const words = (a) => new Uint32Array(Uint8Array.from(a).buffer);
  assert.deepEqual(mapper.map(words(sdr.data), words(hdr.data), sdr.width, sdr.height), extendedOf(sdr, hdr));
  assert.ok(Math.abs(encode(1) - 1) < 1e-12 && encode(4) > 1.8, "the sRGB curve, carried past 1");
});

test('half floats are IEEE halves', () => {
  for (const [v, h] of [[0, 0], [1, 0x3c00], [-2, 0xc000], [0.5, 0x3800], [65504, 0x7bff], [1e6, 0x7c00], [2 ** -24, 1], [2 ** -14, 0x0400], [1 / 3, 0x3555], [4.0, 0x4400], [1 + 2 ** -11, 0x3c00], [1 + 3 * 2 ** -11, 0x3c02]]) assert.equal(half(v), h, `${v}`);
  assert.deepEqual([...halves(Float32Array.of(1, 0.5, 2, 1))], [0x3c00, 0x3800, 0x4000, 0x3c00]);
});

/** A WebGPU canvas, context, device and scheduler that write down what they are asked. @param {boolean} extended whether the canvas reports extended range */
function mockGpu(extended) {
  const log = [], tex = { id: 'canvas-texture' };
  let conf = null;
  const ctx = { configure: (c) => { conf = c; log.push(['configure', { ...c, device: c.device.id }]); }, getConfiguration: () => (extended ? conf : conf && { ...conf, toneMapping: undefined }), getCurrentTexture: () => tex };
  const canvas = { width: 0, height: 0, getContext: (k) => (k === 'webgpu' ? ctx : null) };
  const device = { id: 'dev', queue: { writeTexture: (dst, data, layout, size) => log.push(['writeTexture', dst.texture.id, data, layout, size]) } };
  const eng = { backend: { device }, sched: { submit: async (_t, build) => { build({ copyBufferToTexture: (src, dst, size) => log.push(['copyBufferToTexture', { ...src, buffer: src.buffer.id }, dst.texture.id, size]) }); } } };
  return { canvas, eng, log };
}
globalThis.GPUTextureUsage ??= /** @type {any} */ ({ COPY_DST: 2, RENDER_ATTACHMENT: 16 });
const layerOf = () => ({ rect: { x: 0, y: 0, w: 3, h: 2 }, back: { store: { buffer: { id: 'back' } }, offset: 256, stride: 64 } });

test('SDR is unchanged: off, and on where the canvas does not take extended range, the canvas gets the same calls', async () => {
  const off = mockGpu(true), st = canvasState();
  await toCanvas(off.canvas, layerOf(), {}, off.eng, st); await toCanvas(off.canvas, layerOf(), {}, off.eng, st);
  assert.deepEqual(off.log, [
    ['configure', { device: 'dev', format: 'rgba8unorm', alphaMode: 'opaque', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }],
    ['copyBufferToTexture', { buffer: 'back', offset: 256, bytesPerRow: 256, rowsPerImage: 2 }, 'canvas-texture', [3, 2]],
    ['copyBufferToTexture', { buffer: 'back', offset: 256, bytesPerRow: 256, rowsPerImage: 2 }, 'canvas-texture', [3, 2]],
  ], 'as present.js always drew: configured once, the back buffer copied');
  const no = mockGpu(false), st2 = canvasState(), ext = new Float32Array(3 * 2 * 4).fill(1.5);
  await toCanvas(no.canvas, { ...layerOf(), extended: ext }, {}, no.eng, st2); await toCanvas(no.canvas, { ...layerOf(), extended: ext }, {}, no.eng, st2);
  assert.equal(no.log[0][0], 'configure'); assert.equal(no.log[0][1].format, 'rgba16float', 'extended range was tried once');
  assert.deepEqual(no.log.slice(1), off.log, 'then the SDR calls, exactly');
  assert.ok(st2.broken, 'and not tried again');
});

test('on, where the canvas takes it: rgba16float, extended tone mapping, the layer\'s values as halves', async () => {
  const on = mockGpu(true), st = canvasState(), ext = Float32Array.from({ length: 24 }, (_, i) => (i % 4 === 3 ? 1 : 0.25 * (i % 7)));
  await toCanvas(on.canvas, { ...layerOf(), extended: ext }, {}, on.eng, st);
  assert.deepEqual(on.log[0], ['configure', { device: 'dev', format: 'rgba16float', colorSpace: 'srgb', toneMapping: { mode: 'extended' }, alphaMode: 'opaque', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }]);
  assert.equal(on.log[1][0], 'writeTexture'); assert.deepEqual([...on.log[1][2]], [...halves(ext)]); assert.deepEqual(on.log[1][3], { bytesPerRow: 24, rowsPerImage: 2 });
  // turned off again: back to the SDR canvas
  await toCanvas(on.canvas, layerOf(), {}, on.eng, st);
  assert.equal(on.log[2][1].format, 'rgba8unorm'); assert.equal(on.log[3][0], 'copyBufferToTexture');
});

test('a viewport drawing to a sink (readback, the CPU backend) never asks for the HDR mapping, and draws the same words', async () => {
  registerTestNodes();
  const run = async (hdr) => {
    const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 << 20 }) });
    const photo = await openPhoto({ id: 'hdrp', kind: 'raf', w: 600, h: 400, phase: [2, 3] }, { engine, sink: 't.output' });
    const drawn = [], asked = { n: 0 };
    const vp = photo.viewport({ draw: (l) => { drawn.push(l); } }, { frame: () => new Promise((r) => setTimeout(r, 1)), ...(hdr ? { hdr: () => ({ map: (...m) => { asked.n++; return mapper.map(...m); } }) } : {}) });
    vp.show({ gain: 2 }, { zoom: 1, cx: 300, cy: 200, w: 200, h: 150 }, 'full');
    const end = Date.now() + 60_000; while (drawn.length < 2) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 2)); }
    vp.dispose();
    return { words: drawn.map((l) => [...l.words]), tiers: drawn.map((l) => l.tier), asked: asked.n, extended: drawn.some((l) => 'extended' in l) };
  };
  const a = await run(false), b = await run(true);
  assert.deepEqual(b.tiers, a.tiers); assert.deepEqual(b.words, a.words, 'the same words');
  assert.equal(b.extended, false, 'no extended values on a sink\'s layer');
  assert.equal(b.asked, 0, 'the mapping is never run for a sink');
});
