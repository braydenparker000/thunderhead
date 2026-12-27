// The geometry pass has two programs (graph/nodes/warp.js, 2026-12-27): one that looks for the retouch spots near each of
// its hundred reads a pixel, and one without that look, for every picture that has none to lay in. The look alone was
// nearly all of the pass's time, on every export and every view of a photo with no spot. Here: both compile on Chrome's own
// WebGPU front end (Dawn's null backend), and the right one is asked for. That they give the same numbers to the bit is
// tests/lab-graph-warp-plain-browser.test.mjs, on a software GPU.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nullDevice } from './helpers/dawn-null.mjs';
import { CODE, PLAIN, warpInto } from '../frontend/lab/engine/graph/nodes/warp.js';
import { emptyEdit } from '../frontend/photos/app/doc/schema.js';

test('the program without spots reads the source and nothing else; both compile without an error or a warning', async (t) => {
  assert.match(CODE, /near == 0u/);
  assert.doesNotMatch(PLAIN, /near == 0u|  nearby\(/);
  assert.match(PLAIN, /fn one\(q: vec2i, colour: u32\) -> f32 \{ return own\(q, colour\); \}/);
  assert.match(PLAIN, /fn one3\(q: vec2i\) -> vec3f \{ return own3\(q\); \}/);
  const nd = await nullDevice();
  if (!nd) return t.skip('dawn.node has no build for this platform');
  for (const code of [CODE, PLAIN]) await nd.device.createComputePipelineAsync({ layout: 'auto', compute: { module: nd.device.createShaderModule({ code }), entryPoint: 'warp' } });
  assert.deepEqual(await nd.diagnostics(), []);
  assert.deepEqual(nd.errors, []);
});

test('a picture with a spot to lay in asks for the one with spots; one without, and every one at L0, for the plain one', async (t) => {
  const nd = await nullDevice();
  if (!nd) return t.skip('dawn.node has no build for this platform');
  const W = 480, H = 480, cw = 160, meta = { width: W, height: H, fullWidth: W, fullHeight: H, copyWidth: cw, copyHeight: cw, orientation: 'Horizontal', lens: null, copy: { proxy: new Uint16Array(cw * cw * 4).fill(900), width: cw, height: cw } };
  const spot = { id: 'S1', on: true, kind: 'heal', x: 0.4, y: 0.4, r: 0.06, feather: 0.5, opacity: 1, sx: 0.6, sy: 0.6, dx: 0.2, dy: 0.2 };
  const asked = async (/** @type {any} */ retouch, /** @type {number} */ level) => {
    const names = /** @type {string[]} */ ([]), n = level ? cw : W, edit = { ...emptyEdit(), retouch };
    const buf = (/** @type {number} */ bytes) => nd.device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const job = { device: nd.device, meta, edit, tier: 'full', uniform: (/** @type {ArrayBuffer} */ b) => { const u = nd.device.createBuffer({ size: b.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); nd.device.queue.writeBuffer(u, 0, b); return u; },
      pipeline: (/** @type {string} */ name, /** @type {any} */ make) => { names.push(name); return make(nd.device); },
      submit: async (/** @type {any} */ build) => { const e = nd.device.createCommandEncoder(); build(e); nd.device.queue.submit([e.finish()]); } };
    await warpInto(/** @type {any} */ (job), /** @type {any} */ ({ store: { buffer: buf(n * n * 8) }, offset: 0, rect: { x: 0, y: 0, w: n, h: n } }), buf(64 * 64 * 8), 0, 64, { x: 0, y: 0, w: 64, h: 64 }, level);
    return names.join();
  };
  assert.equal(await asked([], 1), 'warp');
  assert.equal(await asked([spot], 1), 'warp.spots');
  assert.equal(await asked([spot], 0), 'warp', 'the demosaic has mended them at L0');
  assert.deepEqual(nd.errors, []);
});
