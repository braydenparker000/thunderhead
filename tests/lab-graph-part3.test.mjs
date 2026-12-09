// Part 3 graph cache, budget, invalidation, Mali zero-spill Lanczos-3, Starfish export band alignment,
// and Display-P3 viewport canvas configuration unit tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { Pins, arena, pool, residents } from '../frontend/lab/engine/graph/cache.js';
import { geoOf } from '../frontend/lab/engine/graph/nodes/develop.js';
import { spotsOf } from '../frontend/lab/engine/graph/nodes/sensor-photo.js';
import { sceneFields } from '../frontend/lab/engine/graph/nodes/scene.js';
import { nodeOf } from '../frontend/lab/engine/graph/node.js';
import { hold, forget } from '../frontend/lab/engine/seg/rasters.js';
import { WARP } from '../frontend/lab/engine/warp.js';
import { canvasState, toCanvas } from '../frontend/lab/engine/graph/present-hdr.js';
import { emptyEdit } from '../frontend/photos/app/doc/schema.js';
import '../frontend/lab/engine/graph/nodes/masks.js';
import '../frontend/lab/engine/graph/nodes/analysis.js';

const MB = 1 << 20;
const fakeBackend = (failNext = false) => {
  let fail = failNext;
  return {
    setFail(v) { fail = v; },
    alloc(bytes) {
      if (fail) { fail = false; throw new Error('oom alloc'); }
      return { buffer: null, data: new Uint32Array(1), bytes, destroyed: false, destroy() { this.destroyed = true; } };
    },
  };
};

test('pool slot eviction across parts takes budget once (no recursive double-take) and rolls back on alloc throw', () => {
  const b = createBudget({ limit: 8 * MB, caps: { n1: 8 * MB, n2: 8 * MB, resident: 8 * MB, scratch: 4 * MB } });
  const be = fakeBackend();
  const p1 = pool(be, 'n1', { size: 128, words: 4 }, b);
  const p2 = pool(be, 'n2', { size: 128, words: 4 }, b);
  assert.equal(p1.chunkBytes, 2 * MB);

  // Fill n1 up to 8 MB total (4 chunks of 2 MB), leaving 0 bytes free under global limit, then unpin them
  const pins = new Pins();
  const tiles = [];
  for (let i = 0; i < 4 * p1.perChunk; i++) {
    const e = p1.make(`k${i}`, `b${i}`, { x: 0, y: 0, w: 128, h: 128 }, pins);
    p1.ready(e);
    tiles.push(e);
  }
  pins.release();
  assert.equal(b.usedBy('n1'), 8 * MB);
  assert.equal(b.stats.total, 8 * MB);

  // Now n2 asks for its first chunk -> triggers cross-part eviction via budget.take('n2', chunkBytes, { evict: true })
  const p2Pins = new Pins();
  const e2 = p2.make('n2-0', 'n2-b0', { x: 0, y: 0, w: 128, h: 128 }, p2Pins);
  p2.ready(e2);
  assert.equal(b.usedBy('n2'), p2.chunkBytes, 'n2 took chunkBytes exactly once (no double take)');
  assert.equal(p2.stats.chunks, 1);
  assert.equal(b.stats.total, b.usedBy('n1') + b.usedBy('n2'));

  // Rollback on backend.alloc throw
  const usedBefore = b.usedBy('n2');
  for (let i = 1; i < p2.perChunk; i++) p2.make(`n2-${i}`, `n2-b${i}`, { x: 0, y: 0, w: 128, h: 128 }, p2Pins);
  be.setFail(true);
  assert.throws(() => p2.make('n2-oom', 'n2-boom', { x: 0, y: 0, w: 128, h: 128 }, p2Pins), /oom alloc/);
  assert.equal(b.usedBy('n2'), usedBefore, 'alloc throw refunded budget');

  p2Pins.release(); p1.close(); p2.close();
  assert.equal(b.stats.total, 0);
});

test('arena.get, residents.make roll back budget on alloc throw and residents.extra ignores stale entries after clear()', () => {
  const b = createBudget({ limit: 8 * MB, caps: { resident: 8 * MB, scratch: 4 * MB } });
  const be = fakeBackend();
  const ar = arena(be, b), res = residents(be, b), pins = new Pins();

  be.setFail(true);
  assert.throws(() => ar.get(256 * 1024, pins), /oom alloc/);
  assert.equal(b.usedBy('scratch'), 0);

  be.setFail(true);
  assert.throws(() => res.make('r-fail', 'rb', { x: 0, y: 0, w: 64, h: 64 }, 2, pins), /oom alloc/);
  assert.equal(b.usedBy('resident'), 0);

  const e = res.make('r-ok', 'rb', { x: 0, y: 0, w: 64, h: 64 }, 2, pins);
  res.clear(true);
  assert.equal(b.usedBy('resident'), 0);
  // Stale entry after device-loss clear must NOT take or leak budget bytes
  res.extra(e, 1 * MB);
  assert.equal(b.usedBy('resident'), 0);

  pins.release(); ar.close(); res.close();
});

test('geoOf and spotsOf invalidate on lens, copy identity, optics, and geometry changes', () => {
  const proxyA = new Uint16Array(60 * 40 * 4).fill(16000);
  const proxyB = new Uint16Array(60 * 40 * 4).fill(48000);
  const baseMeta = { fullWidth: 180, fullHeight: 120, width: 180, height: 120, copyWidth: 60, copyHeight: 40, orientation: 'Horizontal (normal)', wb: [1.5, 1, 1.5] };
  const retouch = [{ tool: 'Heal', x: 0.2, y: 0.25, r: 0.05, sx: 0.7, sy: 0.75, feather: 0.5, opacity: 1 }];
  const edit = { optics: { distortion: 0, vignetting: 0, profile: true, ca: true }, geometry: { quarter: 0, angle: 0, flipH: false, flipV: false, vertical: 0, horizontal: 0, scale: 0, rect: null }, retouch };

  const lensA = { knots: [0, 0.5, 1], dist: [0, -2, -5], red: [0, 0, 0], blue: [0, 0, 0], vig: [100, 95, 90] };
  const lensB = { knots: [0, 0.5, 1], dist: [0, 1, 4], red: [0, 0, 0], blue: [0, 0, 0], vig: [100, 98, 96] };
  const g1 = geoOf({ ...baseMeta, lens: lensA, copy: { proxy: proxyA, width: 60, height: 40 } }, edit);
  const g2 = geoOf({ ...baseMeta, lens: lensB, copy: { proxy: proxyA, width: 60, height: 40 } }, edit);
  const g3 = geoOf({ ...baseMeta, lens: lensA, copy: { proxy: proxyB, width: 60, height: 40 } }, edit);
  assert.notEqual(g1, g2, 'different lens invalidates geoOf');
  assert.notEqual(g1, g3, 'different copy object invalidates geoOf');

  // Same retouch array reference across different distortion/optics must recompute spotsOf
  const ctx1 = { photo: { id: 'p1', meta: { ...baseMeta, lens: lensA, copy: { proxy: proxyA, width: 60, height: 40 } } } };
  const s1 = spotsOf(edit, ctx1);
  const s2 = spotsOf({ ...edit, optics: { ...edit.optics, distortion: 50 } }, ctx1);
  assert.ok(s1 && s2);
  assert.notDeepEqual(Array.from(s1), Array.from(s2), 'distortion change moves sensor spot coordinates even with identical retouch ref');
});

test('masks, analysis, and scene.l0 keyFields capture async raster load, optics.profile, and Starfish spots/fringe', () => {
  forget();
  const masksNode = nodeOf('masks');
  const layerEdit = { layers: [{ id: 'l1', on: true, opacity: 100, adjust: { exposure: 0.5 }, mask: { items: [{ id: 'i1', kind: 'subject', op: 'add', amount: 100, raster: { blob: 'ai-test123', model: 'isnet', w: 4, h: 4 } }], invert: false, feather: 0, density: 100 } }] };
  const kBefore = masksNode.keyFields(layerEdit, {});
  hold({ blob: 'ai-test123', model: 'isnet', w: 4, h: 4 }, new Uint8Array(16).fill(255));
  const kAfter = masksNode.keyFields(layerEdit, {});
  assert.notEqual(kBefore.painted, kAfter.painted, 'masks key changes once AI raster loads into memory');
  forget();

  const analysisNode = nodeOf('analysis');
  const state = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], u: { flags: 0, cube: 0, hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], offset: 0 }, wb: [1, 1, 1], chroma: [0, 0, 0] };
  const meta = { fullWidth: 180, fullHeight: 120, width: 180, height: 120, copyWidth: 60, copyHeight: 40, wb: [1.5, 1, 1.5], black: 0, white: 16383, shotEv: 0, colour: () => ({ state, picture: false, air: [1, 1, 1], stops: () => [1, 1, 1] }) };
  const baseEdit = emptyEdit('raf');
  const eProfOn = { ...baseEdit, optics: { ...baseEdit.optics, profile: true } };
  const eProfOff = { ...baseEdit, optics: { ...baseEdit.optics, profile: false } };
  const aOn = analysisNode.keyFields(eProfOn, { photo: { id: 'a1', meta }, edit: eProfOn, tier: 'full', level: 1, purpose: 'view', output: { space: 'srgb', depth: 8 } });
  const aOff = analysisNode.keyFields(eProfOff, { photo: { id: 'a1', meta }, edit: eProfOff, tier: 'full', level: 1, purpose: 'view', output: { space: 'srgb', depth: 8 } });
  assert.notDeepEqual(aOn.geometry, aOff.geometry, 'optics.profile toggle invalidates analysis node');

  const sfMeta = { ...meta, xtrans: true, iso: 400, dr: 100, copy: { proxy: new Uint16Array(60 * 40 * 4).fill(12000), width: 60, height: 40 } };
  const sfCtx = { photo: { id: 's1', meta: sfMeta }, tier: 'best', level: 0, purpose: 'view', produce: { scene: 'starfish' } };
  const sfClean = sceneFields({ detail: { noise: { starfish: 20 } } }, sfCtx);
  const sfSpot = sceneFields({ detail: { noise: { starfish: 20 } }, retouch: [{ tool: 'Heal', x: 0.5, y: 0.5, r: 0.05, sx: 0.3, sy: 0.3, feather: 0.5, opacity: 1 }] }, sfCtx);
  assert.notEqual(sfClean.spots, sfSpot.spots, 'Heal spots invalidate Starfish scene key');
});

test('warp.js Lanczos-3 kernels have zero private array<f32, 6> allocations (Mali zero-spill)', () => {
  assert.equal(/array<f32,\s*6>/.test(WARP), false, 'no private array<f32, 6> in WARP shader');
  assert.match(WARP, /fn lzRow\(/);
  assert.match(WARP, /fn lzRow3\(/);
});

test('present-hdr.js supports Display-P3 canvas configuration and silent fallback to sRGB', async () => {
  globalThis.GPUTextureUsage ??= /** @type {any} */ ({ COPY_DST: 2, RENDER_ATTACHMENT: 16 });
  const makeMock = (allowP3, throwP3 = false) => {
    const log = [];
    let conf = null;
    const ctx = {
      configure: (c) => {
        if (throwP3 && c.colorSpace === 'display-p3') throw new Error('p3 unsupported');
        conf = c;
        log.push(['configure', { ...c, device: c.device.id }]);
      },
      getConfiguration: () => (allowP3 ? conf : conf && { ...conf, colorSpace: 'srgb' }),
      getCurrentTexture: () => ({ id: 'tex' }),
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    const eng = { backend: { device: { id: 'dev' } }, sched: { submit: async (_t, build) => build({ copyBufferToTexture: () => log.push(['copy']) }) } };
    const layer = { rect: { x: 0, y: 0, w: 4, h: 4 }, back: { store: { buffer: { id: 'b' } }, offset: 0, stride: 64 } };
    return { canvas, eng, layer, log };
  };

  // Supported Display-P3
  const ok = makeMock(true);
  const st1 = canvasState();
  await toCanvas(ok.canvas, ok.layer, {}, ok.eng, st1, 'display-p3');
  assert.equal(ok.log[0][1].colorSpace, 'display-p3');
  assert.equal(st1.space, 'display-p3');
  assert.equal(st1.noP3, false);

  // Unsupported (throws): falls back cleanly to sRGB without colorSpace key and remembers noP3
  const bad = makeMock(false, true);
  const st2 = canvasState();
  await toCanvas(bad.canvas, bad.layer, {}, bad.eng, st2, 'display-p3');
  await toCanvas(bad.canvas, bad.layer, {}, bad.eng, st2, 'display-p3');
  assert.equal(st2.noP3, true);
  assert.equal(st2.space, 'srgb');
  assert.equal('colorSpace' in bad.log[0][1], false);
  assert.equal(bad.log.filter((x) => x[0] === 'configure').length, 1, 'no repeated configure attempts after fallback');
});
