// The sensor nodes' pure parts, without a GPU: the mosaic read from the graph's buffer (demosaic.js `mosaicCode`) swaps
// every texture read of each shader that reads one; Starfish's blocks are anchored on the sensor grid whatever is asked;
// the edit's sensor settings are read as the frame block holds them (graph/params.js frameArgs → f[96..101]); detail's
// reach follows its settings; the nodes register with the keys, halos and caches the report states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/doc.mjs';   // (resolves the site's root-absolute imports, for the editor's own values.js below)

const { mosaicCode } = await import('../frontend/lab/engine/demosaic.js');
await import('../frontend/lab/engine/graph/nodes/sensor-all.js');
const { nodeOf } = await import('../frontend/lab/engine/graph/node.js');
const { blocksOf, demosaicBytes } = await import('../frontend/lab/engine/graph/nodes/scene.js');
const { reachOf, DETAIL_HALO, DENOISE_REACH } = await import('../frontend/lab/engine/graph/nodes/detail.js');
const { WAVE_REACH } = await import('../frontend/lab/engine/denoise-wave.js');
const { sensorArgs, sceneProducer, ttaOf, sharpOf, grainOf, noiseStartAt, asked } = await import('../frontend/lab/engine/graph/nodes/sensor-photo.js');
const { detailFields } = await import('../frontend/lab/engine/graph/nodes/detail.js');
const { sceneFields } = await import('../frontend/lab/engine/graph/nodes/scene.js');
const { noiseStart } = await import('../frontend/photos/app/session/values.js');
const { sceneOf } = await import('../frontend/lab/engine/graph/nodes/warp.js'), T = await import('../frontend/lab/engine/graph/which-net.js');

test('the mosaic from a buffer: every read swapped, the rest as it was', () => {
  const m = { buffer: /** @type {any} */ ({}), width: 7725, height: 5151 };
  const code = 'var mosaic: texture_2d<u32>;\nfn a(q: vec2i) -> f32 { let n = vec2i(textureDimensions(mosaic)); return f32(textureLoad(mosaic, fold(q + vec2i(1, 2)), 0).r) + f32(textureLoad(mosaic, q, 0).r); }';
  const out = mosaicCode(code, 'mosaic', m);
  assert.ok(!out.includes('textureLoad') && !out.includes('textureDimensions') && !out.includes('texture_2d'), out);
  assert.match(out, /mosaicAt\(fold\(q \+ vec2i\(1, 2\)\)\)/); assert.match(out, /mosaicAt\(q\)/); assert.match(out, /vec2u\(7725u, 5151u\)/);
  assert.equal(mosaicCode(code, 'mosaic', /** @type {any} */ ({ createView() {}, width: 1, height: 1 })), code, 'a texture: unchanged');
});

test('Starfish blocks: anchored on the grid (960, from the pattern origin), clipped only at the far edges', () => {
  const meta = { width: 7725, height: 5151, phase: [1, 2] };   // origin (5, 4)
  const a = blocksOf({ x: 1000, y: 1000, w: 10, h: 10 }, meta), b = blocksOf({ x: 965, y: 964, w: 960, h: 960 }, meta);
  assert.deepEqual(a.map((x) => x.rect), [{ x: 965, y: 964, w: 960, h: 960 }]);
  assert.deepEqual(b.map((x) => x.rect), a.map((x) => x.rect));
  const edge = blocksOf({ x: 0, y: 0, w: 4, h: 4 }, meta)[0].rect, far = blocksOf({ x: 7720, y: 5150, w: 5, h: 1 }, meta)[0].rect;
  assert.deepEqual(edge, { x: -955, y: -956, w: 960, h: 960 }, 'the near edge: never moved');
  assert.equal(far.x + far.w, 7725); assert.equal(far.y + far.h, 5151);
  assert.ok(demosaicBytes(240, 240) > 240 * 240 * 40 && demosaicBytes(240, 240) < 240 * 240 * 80);
});

test('sensor settings read as the frame holds them; producers by tier; detail reach by settings', () => {
  const e = { detail: { sharpen: { amount: 35, radius: 1.2, detail: 25 }, noise: { luma: 20, color: 25 } } };
  assert.deepEqual(sensorArgs(e), { amount: 1, wide: 1, radius: 1 + 0.2 * (1.6 / 0.7 - 1) / 2, detail: 0.25, luma: 0.5, color: 1, dial: 25, noiseDetail: 0.5, noiseContrast: 0, masking: 0, xd: 0, enhance: 0 });
  const e3 = { detail: { sharpen: { amount: 35, masking: 50 }, noise: { luma: 20, starfish: 35, detail: 10, contrast: 30, xd: 65 } } }, a3 = sensorArgs(e3);
  assert.deepEqual([a3.dial, a3.noiseDetail, a3.noiseContrast, a3.masking, a3.xd], [35, 0.1, 0.3, 0.5, 0.65], 'Noise its own dial; Detail, Contrast, Masking, XD read');
  assert.equal(sceneProducer('best', /** @type {any} */ ({ photo: { id: 'p', meta: { xtrans: true } }, edit: { detail: { noise: { method: 'classic' } } }, tier: 'best' })), 'starfish', 'a stored Method Classic: the network all the same (2026-12-11: no other finished picture)');
  const ctx = (/** @type {any} */ tier, /** @type {any} */ o = {}) => ({ photo: { id: 'p', meta: { xtrans: true, phase: [0, 0], width: 7725, height: 5151 } }, edit: e, level: 0, tier, purpose: 'view', process: 3, output: null, produce: null, aids: null, ...o });
  assert.deepEqual(['draft', 'preview', 'full', 'best'].map((t) => sceneProducer(/** @type {any} */ (t), /** @type {any} */ (ctx(t)))), ['classic1', 'classic1', 'classic2', 'starfish']);
  assert.equal(sceneProducer('best', /** @type {any} */ (ctx('best', { produce: { scene: 'classic2' } }))), 'classic2');
  assert.equal(ttaOf(/** @type {any} */ (ctx('best', { purpose: 'export', produce: { tta: 4 } }))), 4);
  assert.equal(ttaOf(/** @type {any} */ (ctx('best', { produce: { tta: 4 } }))), 1, 'TTA only for an export');
  assert.equal(reachOf(e, /** @type {any} */ (ctx('full'))), 36, 'sharpening alone: the wavelet denoiser is gone (2026-12-11)');
  assert.equal(reachOf(e, /** @type {any} */ (ctx('best'))), 36, 'Starfish: no noise reduction');
  assert.equal(reachOf({}, /** @type {any} */ (ctx('full'))), 0);
  assert.equal(reachOf({ detail: { noise: { color: 25 } } }, /** @type {any} */ (ctx('full'))), 0, 'noise sliders alone: nothing to do here');
});

test('Sharpening 0 to 100: none, where a photo starts, unmistakable; each step more than the last', () => {
  assert.deepEqual(sharpOf(0), { amount: 0, wide: 1 }); assert.deepEqual(sharpOf(35), { amount: 1, wide: 1 }, 'where a photo starts: the deconvolution as measured, its halo clamp as it was');
  assert.deepEqual(sharpOf(100), { amount: 9.25, wide: 5 }, 'the top: over nine times the step, the clamp five times as wide (it was what made 20 and 200 look alike)');
  assert.deepEqual(sharpOf(250), sharpOf(100)); assert.deepEqual(sharpOf(-5), sharpOf(0)); assert.deepEqual(sharpOf(NaN), sharpOf(0));
  let last = sharpOf(0);
  for (let v = 1; v <= 100; v++) { const now = sharpOf(v); assert.ok(now.amount > last.amount && now.wide >= last.wide, `Sharpening ${v}`); last = now; }
});

test('Noise 0 to 100: all the grain to none of it, the network never asked again; where a photo starts by its ISO', () => {
  assert.deepEqual(grainOf(0), { keep: 1, quiet: 0 }, '0: every bit of the grain the network took is put back, in the shadows too');
  assert.deepEqual(grainOf(25), { keep: 0.75, quiet: 8 }, '25, where a low-ISO photo starts: three quarters, less of it in the dark');
  assert.deepEqual(grainOf(100), { keep: 0, quiet: 8 }); assert.deepEqual(grainOf(NaN), grainOf(25)); assert.deepEqual(grainOf(400), grainOf(100));
  for (let v = 1; v <= 100; v++) assert.ok(grainOf(v).keep < grainOf(v - 1).keep, `Noise ${v} keeps less grain than ${v - 1}`);
  assert.deepEqual([100, 400, 800, 1600, 3200, 6400, 12800, 51200].map(noiseStartAt), [25, 25, 25, 38, 50, 63, 63, 63]);
  for (const iso of [0, 80, 100, 160, 400, 640, 800, 1000, 1600, 2500, 3200, 5000, 6400, 12800, 25600]) assert.equal(noiseStart(iso), noiseStartAt(iso), `the editor's start and the engine's agree at ISO ${iso}`);
  // the network is told the same whatever Noise says, and Noise is no part of what its blocks are made from: only the detail node's key moves
  assert.deepEqual(asked(0, { iso: 6400 }), asked(100, { iso: 200 })); assert.deepEqual(asked(60, {}), [1, 0, 0]);
  const ctx = (/** @type {number} */ noise) => /** @type {any} */ ({ photo: { id: 'p', meta: { xtrans: true, phase: [0, 0], width: 7725, height: 5151, iso: 3200 } }, edit: { detail: { sharpen: { amount: 35 }, noise: { starfish: noise } } }, level: 0, tier: 'best', purpose: 'view', process: 5, output: null, produce: null, aids: null });
  assert.deepEqual(sceneFields(ctx(10).edit, ctx(10)), sceneFields(ctx(90).edit, ctx(90)), 'the scene (the network\'s blocks) is the same at Noise 10 and 90');
  assert.notDeepEqual(detailFields(ctx(10).edit, ctx(10)), detailFields(ctx(90).edit, ctx(90)), 'the detail node is what Noise moves');
  assert.deepEqual(detailFields(ctx(10).edit, ctx(10)).grain, [0.9, 3.2]); assert.equal(detailFields(ctx(100).edit, ctx(100)).grain, undefined, '100: nothing put back, no grain pass');
});

test('Enhance is Supercell\'s alone: a layer beside the scene, never part of it; XD Detail is Anvil\'s alone', () => {
  const ctx = (/** @type {any} */ noise, tier = 'best') => /** @type {any} */ ({ photo: { id: 'p', meta: { xtrans: true, phase: [0, 0], width: 7725, height: 5151, iso: 200 } }, edit: { detail: { sharpen: { amount: 0 }, noise: { starfish: 100, ...noise } } }, level: 0, tier, purpose: 'view' });
  const scene = (/** @type {any} */ n) => sceneFields(ctx(n).edit, ctx(n)), detail = nodeOf('detail.l0'), drawn = nodeOf('drawn.l0'), R = { x: 0, y: 0, w: 240, h: 240 };
  const reads = (/** @type {any} */ c) => [detail.inputs(c), Object.keys(detail.need(R, c))];
  try {
    T.noteModel({ isV4: true, modelName: 'Supercell', second: true });
    assert.deepEqual(scene({ enhance: 80, xd: 60 }), scene({}), 'the faithful scene is one for every value of either');
    assert.deepEqual(drawn.keyFields(ctx({ enhance: 80 }).edit, ctx({ enhance: 80 })), drawn.keyFields(ctx({ enhance: 5 }).edit, ctx({ enhance: 5 })), 'and so is the layer');
    assert.notDeepEqual(drawn.keyFields(ctx({}).edit, ctx({})), scene({}), 'which is never taken for the scene');
    assert.deepEqual(reads(ctx({})), [['scene.l0'], ['scene.l0']], 'at 0 the layer is not made'); assert.deepEqual(reads(ctx({ enhance: 1 })), [['scene.l0', 'drawn.l0'], ['scene.l0', 'drawn.l0']]);
    assert.deepEqual(reads(ctx({ enhance: 80 }, 'full')), [['scene.l0'], ['scene.l0']], 'nor over a scene the network did not make');
    assert.equal(detailFields(ctx({ enhance: 80 }).edit, ctx({ enhance: 80 })).drawn, 0.8); assert.ok(!('drawn' in detailFields(ctx({ xd: 80 }).edit, ctx({ xd: 80 }))));
    assert.deepEqual(sceneOf(ctx({}).photo.meta, 0, ctx({})), { id: 'scene.l0', level: 0 }); assert.deepEqual(sceneOf(ctx({}).photo.meta, 0, ctx({ enhance: 1 })), { id: 'detail.l0', level: 0 }, 'without sharpening it is still mixed in');
    const begun = ctx({ enhance: 80 }); detail.inputs(begun);
    T.noteModel({ isV4: true, modelName: 'Supercell', second: false });
    assert.deepEqual(reads(ctx({ enhance: 80 })), [['scene.l0'], ['scene.l0']], 'a Supercell without its second end');
    assert.deepEqual(reads(begun), [['scene.l0', 'drawn.l0'], ['scene.l0', 'drawn.l0']], 'a plan begun before that was known runs as it was made'); const without = ctx({ enhance: 80 }); detail.inputs(without);
    T.noteModel({ isV4: true, modelName: 'Supercell', second: true });
    assert.deepEqual([Object.keys(detail.need(R, without)), detail.keyFields(without.edit, without).drawn], [['scene.l0'], undefined], 'and so does one made without it');
    T.noteModel({ isV4: true, modelName: 'Anvil' });
    assert.deepEqual(reads(ctx({ enhance: 80 })), [['scene.l0'], ['scene.l0']]); assert.notDeepEqual(scene({ xd: 60 }), scene({}), 'XD Detail is what Anvil\'s blocks are made with'); assert.deepEqual(scene({ enhance: 60 }), scene({}));
  } finally { T.forgetModel(); }
});

test('the grain put back at 100 % does not wait for Sharpening', () => {
  const at = (/** @type {number} */ noise, tier = 'best') => /** @type {any} */ ({ photo: { id: 'p', meta: { xtrans: true, phase: [0, 0], width: 7725, height: 5151, iso: 3200 } }, edit: { detail: { sharpen: { amount: 0 }, noise: { starfish: noise } } }, level: 0, tier, purpose: 'view' });
  assert.deepEqual(sceneOf(at(0).photo.meta, 0, at(30)), { id: 'detail.l0', level: 0 }, 'Noise under 100 puts grain back, which detail.l0 does');
  assert.deepEqual(sceneOf(at(0).photo.meta, 0, at(100)), { id: 'scene.l0', level: 0 }, 'at 100 there is nothing to do');
  assert.deepEqual([30, 100].map((n) => sceneOf(at(0).photo.meta, 0, at(n, 'draft')).id), ['detail.l0', 'scene.l0'], 'and while a finger moves the same tiles are read, so the grain stays');
  assert.equal(sceneOf(at(0).photo.meta, 0, at(30, 'full')).id, 'scene.l0', 'the quick demosaic has no grain kept beside it');
});

test('the nodes as declared', () => {
  const raw = nodeOf('raw'), scene = nodeOf('scene.l0'), detail = nodeOf('detail.l0'), proxy = nodeOf('proxy');
  assert.deepEqual([raw.cache, scene.cache, detail.cache, proxy.cache], ['resident', 'n1', 'n2', 'resident']);
  assert.deepEqual([scene.words, detail.words, proxy.words], [2, 2, 2]);
  assert.equal(scene.group, 4); assert.equal(scene.fallback, 'full'); assert.equal(detail.halo, DETAIL_HALO);
  assert.equal(DETAIL_HALO % 6, 0); assert.equal(DENOISE_REACH % 6, 0);
});

test('blockStore: indexes once, returns instant misses without OPFS IPC, and serves pending writes from RAM', async () => {
  const { blockStore } = await import('../frontend/lab/engine/graph/nodes/block-store.js');
  const files = new Map();
  let entriesCalls = 0, getHandleCalls = 0;
  let releaseWrite = () => {};
  const writeGate = new Promise((r) => { releaseWrite = r; });
  const fakeDir = {
    async *entries() { entriesCalls++; for (const [k, v] of files) yield [k, { kind: 'file', getFile: async () => ({ size: v.byteLength, lastModified: 1, arrayBuffer: async () => v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) }) }]; },
    async getFileHandle(name, opts) {
      getHandleCalls++;
      if (opts?.create) return { createWritable: async () => ({ write: async (b) => { await writeGate; files.set(name, new Uint8Array(b)); }, close: async () => {} }) };
      const v = files.get(name);
      if (!v) throw new Error('NotFoundError');
      return { getFile: async () => ({ arrayBuffer: async () => v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) }) };
    },
    async removeEntry(name) { files.delete(name); },
  };
  const origNav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => fakeDir }) } }, configurable: true });
  try {
    const store = /** @type {NonNullable<ReturnType<typeof blockStore>>} */ (blockStore());
    // Instant miss: indexes once, never calls getFileHandle for absent key
    assert.equal(await store.get('missing-block'), null);
    assert.equal(entriesCalls, 1);
    assert.equal(getHandleCalls, 0);
    // Write-through pending hit while write is still in flight
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const putting = store.put('b1', payload);
    const hitDuringWrite = await store.get('b1');
    assert.deepEqual(new Uint8Array(/** @type {ArrayBuffer} */ (hitDuringWrite)), payload);
    assert.ok(getHandleCalls <= 1, `served from pending RAM without extra disk read (${getHandleCalls})`);
    releaseWrite();
    await putting;
    assert.equal(entriesCalls, 1, 'no directory rescan on put()');
    const hitAfterWrite = await store.get('b1');
    assert.deepEqual(new Uint8Array(/** @type {ArrayBuffer} */ (hitAfterWrite)), payload);
    assert.equal(getHandleCalls, 2, 'exactly 1 write handle + 1 post-flush read handle');
  } finally { Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true }); }
});
