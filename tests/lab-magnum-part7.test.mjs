import test from 'node:test';
import assert from 'node:assert/strict';

import '../frontend/lab/engine/graph/nodes/finish.js';
import '../frontend/lab/engine/graph/nodes/analysis.js';
import { DETAIL, reachOf } from '../frontend/lab/engine/graph/nodes/detail.js';
import { nodeOf } from '../frontend/lab/engine/graph/node.js';
import { developParams, lutKey } from '../frontend/lab/engine/graph/params.js';
import { extraRows, XA } from '../frontend/lab/engine/graph/wgsl/extras.js';
import { neutralFor } from '../frontend/lab/engine/dcp.js';
import { fuseBurst, burstSummer } from '../frontend/lab/engine/burst.js';
import { outOfSrgb, lab } from '../frontend/photos/ui/viewer/scope-math.js';
import { v4Ours, hasApexV4 } from '../frontend/lab/engine/net-v4-bridge.js';
import { WAVE } from '../frontend/lab/engine/denoise-wave.js';
import { emptyEdit as fresh, validateEdit } from '../frontend/photos/app/doc/schema.js';

const mockState = {
  m: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  u: { flags: 0, cube: 0, hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], offset: 0 },
  wb: [1, 1, 1],
  chroma: [0, 0, 0],
};

const mockMeta = {
  fullWidth: 180, fullHeight: 120, width: 180, height: 120, copyWidth: 60, copyHeight: 40,
  iso: 6400, ev: 0, shotEv: 0,
  wb: [1.5, 1.0, 1.5],
  black: 1024, white: 16383,
  colour: () => ({ state: mockState, picture: false, air: [1, 1, 1], stops: () => [1, 1, 1] }),
};

test('Part 7: finish.js activates Purple Defringe halo (HALO=4) on fitted levels via optics.defringe.amount', () => {
  const fin = nodeOf('finish');
  const rect = { x: 10, y: 10, w: 32, h: 32 };
  const e0 = fresh();
  const baseNeed = fin.need(rect, { level: 1, meta: mockMeta, photo: { meta: mockMeta }, edit: e0, output: {} });
  assert.equal(baseNeed.develop.x, 10, 'no halo without defringe or layer kernel on fitted level');

  const e1 = fresh();
  e1.optics.defringe.amount = 65;
  const frNeed = fin.need(rect, { level: 1, meta: mockMeta, photo: { meta: mockMeta }, edit: e1, output: {} });
  assert.equal(frNeed.develop.x, 6, 'purple defringe must request HALO=4 on fitted level');
  assert.equal(frNeed.develop.w, 40);
});

test('Part 7: detail.js reserves 28 B/px when wavelet denoise is active vs 16 B/px for sharpen-only', () => {
  const eSharp = fresh();
  eSharp.detail.noise.luma = 0;
  eSharp.detail.noise.color = 0;
  eSharp.detail.sharpen.amount = 40;
  const eNoise = fresh();
  eNoise.detail.noise.luma = 35;
  eNoise.detail.noise.color = 25;
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  const ctxSharp = { level: 0, meta: mockMeta, photo: { meta: mockMeta }, edit: eSharp, output: {} };
  const ctxNoise = { level: 0, meta: mockMeta, photo: { meta: mockMeta }, edit: eNoise, output: {} };
  const rSharp = reachOf(eSharp, ctxSharp);
  const rNoise = reachOf(eNoise, ctxNoise);
  assert.equal(DETAIL.reserve(rect, ctxSharp), (100 + 2 * rSharp) ** 2 * 16 + 64 * 1024);
  assert.equal(DETAIL.reserve(rect, ctxNoise), (100 + 2 * rNoise) ** 2 * 28 + 64 * 1024);
});

test('Part 7: analysis.js keyFields invalidates on optics.ca and retouch spots', () => {
  const an = nodeOf('analysis');
  const ctx = { level: 1, tier: 'full', purpose: 'view', photo: { id: 'p7', meta: mockMeta }, output: { space: 'srgb', depth: 8 } };
  const e0 = fresh();
  const k0 = JSON.stringify(an.keyFields(e0, ctx));
  const eCa = fresh();
  eCa.optics.ca = !e0.optics.ca;
  const kCa = JSON.stringify(an.keyFields(eCa, ctx));
  assert.notEqual(k0, kCa, 'optics.ca must invalidate analysis cache');

  const eSpot = fresh();
  eSpot.retouch = [{ tool: 'Heal', x: 0.4, y: 0.5, r: 0.02, sx: 0.3, sy: 0.4, feather: 0.5, opacity: 1 }];
  const kSpot = JSON.stringify(an.keyFields(eSpot, ctx));
  assert.notEqual(k0, kSpot, 'retouch spots must invalidate analysis cache');
});

test('Part 7: params.js lutKey ignores per-pixel flags (512, 1048576, 2097152, 8388608) while preserving Display P3 (4194304)', () => {
  const b1 = new ArrayBuffer(10288);
  const b2 = new ArrayBuffer(10288);
  new Uint32Array(b1)[55] = 0;
  new Uint32Array(b2)[55] = 512 | 1048576 | 2097152 | 8388608;
  assert.equal(lutKey(b1, false), lutKey(b2, false), 'per-pixel flags must not invalidate the 3D LUT cache');

  const bP3 = new ArrayBuffer(10288);
  new Uint32Array(bP3)[55] = 4194304;
  assert.notEqual(lutKey(b1, false), lutKey(bP3, false), 'Display P3 (4194304) must still key the 3D LUT');
});

test('Part 7: extras.js clamps Vignette inner edge lo >= 0 so high midpoint + feather never darkens center', () => {
  const buf = new ArrayBuffer(10288);
  const f = new Float32Array(buf);
  extraRows(f, {
    vignetteShape: { midpoint: 100, feather: 100, roundness: 0, highlights: 0 },
  });
  const lo = f[684 + XA.vignette * 4];
  const hi = f[684 + XA.vignette * 4 + 1];
  assert.ok(lo >= 0, `expected lo >= 0, got ${lo}`);
  assert.ok(hi > lo, `expected hi > lo, got lo=${lo}, hi=${hi}`);
});

test('Part 7: extras.js packs picked skin lightness L when pick has 3 elements', () => {
  const buf = new ArrayBuffer(10288);
  const f = new Float32Array(buf);
  extraRows(f, {
    skin: { hue: 0, sat: 0, lum: 0, uniformity: { hue: 0, sat: 0, lum: 40 }, pick: [0.06, 0.05, 0.42] },
  });
  assert.ok(Math.abs(f[684 + XA.skin * 4 + 3] - 0.42) < 1e-5, 'skin lightness L should be packed from pick[2]');
});

test('Part 7: dcp.js neutralFor supports high color temperatures up to 50000 K (not clamped at 15000 K)', () => {
  const prof = {
    illum1: 17, illum2: 21,
    cm1: [0.6, -0.1, -0.05, -0.3, 1.1, 0.2, 0.0, 0.1, 0.7],
    cm2: [0.55, -0.08, -0.04, -0.28, 1.08, 0.2, 0.01, 0.09, 0.72],
  };
  const n15 = neutralFor(prof, 15000, 0);
  const n40 = neutralFor(prof, 40000, 0);
  assert.notDeepEqual(n15, n40, '40000 K must not clamp to 15000 K');
});

test('Part 7: scope-math.js outOfSrgb and lab are Display-P3 vs sRGB aware', () => {
  const im = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 128, 128, 128, 255]) };
  const gSrgb = outOfSrgb(im, 0.004, false);
  const gP3 = outOfSrgb(im, 0.004, true);
  assert.equal(gSrgb.out, 0, 'sRGB canvas must report 0 out-of-sRGB pixels');
  assert.equal(gP3.out, 1, 'Display-P3 pure red (255,0,0) lies outside sRGB');

  const labSrgb = lab(255, 0, 0, false);
  const labP3 = lab(255, 0, 0, true);
  assert.ok(labP3.a > labSrgb.a + 5, `P3 red should have higher CIE a* (${labP3.a.toFixed(1)}) than sRGB red (${labSrgb.a.toFixed(1)})`);
});

test('Part 7: burst.js uses photoNoise (no high-ISO false ghost rejection) and streaming burstSummer matches fuseBurst', () => {
  let seed = 1337;
  const randn = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const u1 = Math.max(1e-7, seed / 4294967296);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const u2 = seed / 4294967296;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const width = 96, height = 96, proxyWidth = 32, proxyHeight = 32;
  const black = 1024, white = 16383, span = white - black;
  const base = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      base[y * width + x] = 0.25 + 0.15 * Math.sin(x * 0.23) * Math.cos(y * 0.19);
    }
  }
  // Realistic ISO 6400 14-bit raw shot noise (~0.025 of full scale at mid-gray)
  const sigma = 0.025;
  const makeFrame = () => {
    const mosaic = new Uint16Array(width * height);
    for (let i = 0; i < mosaic.length; i++) {
      const v = Math.max(0, Math.min(1, base[i] + randn() * sigma));
      mosaic[i] = Math.round(black + v * span);
    }
    const proxy = new Uint16Array(proxyWidth * proxyHeight * 4);
    for (let py = 0; py < proxyHeight; py++) {
      for (let px = 0; px < proxyWidth; px++) {
        let s = 0;
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) s += mosaic[(py * 3 + dy) * width + (px * 3 + dx)];
        const v = Math.round(s / 9);
        const o = (py * proxyWidth + px) * 4;
        proxy[o] = v; proxy[o + 1] = v; proxy[o + 2] = v; proxy[o + 3] = 65535;
      }
    }
    return { mosaic, width, height, proxy, proxyWidth, proxyHeight, exposure: 1 };
  };
  const frames = [makeFrame(), makeFrame(), makeFrame(), makeFrame()];
  const meta = { black, white, iso: 6400, dr: 100, fullWidth: 7728, fullHeight: 5152 };
  const batch = fuseBurst(frames, meta);
  assert.ok(batch.effectiveFrames > 3.5, `expected high effectiveFrames on static ISO 6400 burst, got ${batch.effectiveFrames}`);
  assert.ok(batch.ghostFraction < 0.05, `expected low ghostFraction on static ISO 6400 burst, got ${batch.ghostFraction}`);

  const s = burstSummer(frames[0], meta);
  for (let i = 1; i < frames.length; i++) s.add(frames[i]);
  const stream = s.done();
  assert.deepEqual(stream.alignments, batch.alignments);
  assert.deepEqual(stream.mosaic, batch.mosaic);
});

test('Part 7: net-v4-bridge.js WGSL masks rawClip with sat so neural highlight synthesis <1.0 is preserved', () => {
  const wgsl = v4Ours('f32');
  assert.match(wgsl, /let sat = select\(0u, 1u, c3\.x >= 0\.999\)/);
  assert.match(wgsl, /let clip = rawClip & sat;/);
  assert.equal(typeof hasApexV4, 'function');
});

test('Part 7: denoise-wave.js skips 9x9 luma Wiener loop when keep>=0.9999 and skips fine split when luma==0', () => {
  assert.match(WAVE, /if \(keep < 0\.9999 && kk > 0\.0\)/);
  assert.match(WAVE, /let split = d\.g\[2\]\.w > 0\.0;/);
  assert.match(WAVE, /let lim = min\(min\(res\.x \/ max\(ratio\.x, 1e-9\)/);
});

test('Part 7: developParams and validateEdit accept skin 3-tuple pick [a, b, L]', () => {
  const e = fresh();
  e.color.skin = { hue: 5, sat: 0, lum: 0, uniformity: { hue: 0, sat: 0, lum: 30 }, pick: [0.05, 0.04, 0.55] };
  const v = validateEdit(e);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.edit.color.skin.pick, [0.05, 0.04, 0.55]);
  const dp = developParams(v.edit, { state: mockState, geo: { head: 0 }, ow: 64, oh: 64, air: [1, 1, 1], stops: () => [1, 1, 1], shotEv: 0 });
  assert.equal(dp.buffer.byteLength, 10288);
  assert.ok(Math.abs(new Float32Array(dp.buffer)[684 + XA.skin * 4 + 3] - 0.55) < 1e-5);
});
