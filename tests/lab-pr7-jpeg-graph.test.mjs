// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { sceneProducer, remember, sideOf, forgetPhoto, decoded } = await import(
  '../frontend/lab/engine/graph/nodes/sensor-photo.js'
);
const { SCENE, sceneFields } = await import('../frontend/lab/engine/graph/nodes/scene.js');
const { proxyProducer } = await import('../frontend/lab/engine/graph/nodes/proxy.js');
const { sceneOf } = await import('../frontend/lab/engine/graph/nodes/warp.js');

test('PR 7: RGB pictures route through picture scene producer without requiring RAW mosaic input', () => {
  const ctx = /** @type {any} */ ({
    tier: 'best',
    level: 0,
    edit: {},
    photo: { id: 'pic-1', meta: { picture: true, xtrans: false, width: 3000, height: 2000, colorSpace: 'srgb' } },
  });
  assert.equal(sceneProducer('preview', ctx), 'picture');
  assert.equal(sceneProducer('full', ctx), 'picture');
  assert.equal(sceneProducer('best', ctx), 'picture');
  assert.deepEqual(SCENE.inputs(ctx), []);
  assert.deepEqual(SCENE.need({ x: 0, y: 0, w: 240, h: 240 }, ctx), {});
  assert.deepEqual(sceneFields({}, ctx), { picture: 1, spots: null });

  const l1Ctx = { ...ctx, level: 1 };
  assert.equal(proxyProducer('full', l1Ctx), 'bin');
  assert.equal(proxyProducer('best', l1Ctx), 'bin');
});

test('PR 7: warp bypasses no-op detail.l0 when sharpening and noise reduction are off', () => {
  const meta = { picture: true, xtrans: false, width: 1200, height: 800 };
  const idle = /** @type {any} */ ({ tier: 'full', level: 0, edit: { detail: { sharpen: { amount: 0 }, noise: { luma: 0, color: 0 } } }, photo: { id: 'p', meta } });
  assert.deepEqual(sceneOf(meta, 0, idle), { id: 'scene.l0', level: 0 });
  const sharp = { ...idle, edit: { detail: { sharpen: { amount: 25 }, noise: { luma: 0, color: 0 } } } };
  assert.deepEqual(sceneOf(meta, 0, sharp), { id: 'detail.l0', level: 0 });
  const nr = { ...idle, edit: { detail: { sharpen: { amount: 0 }, noise: { luma: 20, color: 0 } } } };
  assert.deepEqual(sceneOf(meta, 0, nr), { id: 'scene.l0', level: 0 }, 'noise sliders alone do nothing here since the wavelet denoiser went');
  assert.deepEqual(sceneOf(meta, 1, idle), { id: 'proxy', level: 1 });
});

test('PR 7: forgetPhoto releases picture ImageBitmap and GPU picTex cleanly', async () => {
  let closed = false;
  let destroyed = false;
  const side = remember('pic-cleanup', { kind: 'jpeg' });
  side.meta = { picture: true, width: 600, height: 400 };
  side.bin = new Uint16Array(4);
  side.picture = /** @type {any} */ ({ close() { closed = true; } });
  side.picTex = /** @type {any} */ ({ device: {}, tex: { destroy() { destroyed = true; } } });

  const got = await decoded('pic-cleanup');
  assert.equal(got.mosaic, null);
  assert.equal(got.proxy, side.bin);
  assert.equal(got.picture, side.picture);

  forgetPhoto('pic-cleanup');
  assert.equal(closed, true);
  assert.equal(destroyed, true);
  assert.equal(sideOf('pic-cleanup').picture, null);
  assert.equal(sideOf('pic-cleanup').picTex, null);
  forgetPhoto('pic-cleanup');
});

test('PR 7: dead maskview.js and duplicate layers/slider.js are removed and unreferenced', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'frontend/photos/ui/layers/maskview.js')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'frontend/photos/ui/layers/slider.js')), false);
  const layersDir = path.join(ROOT, 'frontend/photos/ui/layers');
  for (const name of fs.readdirSync(layersDir)) {
    const src = fs.readFileSync(path.join(layersDir, name), 'utf8');
    assert.equal(src.includes('maskview.js'), false, `${name} still references maskview.js`);
    assert.equal(src.includes('./slider.js'), false, `${name} still references layers/slider.js`);
  }
});

test('PR 7: session/graph.js routes jpeg onto render graph unless classic is explicitly forced', () => {
  const src = fs.readFileSync(path.join(ROOT, 'frontend/photos/app/session/graph.js'), 'utf8');
  assert.match(src, /pipelineFor = \(_id, _kind\) => 'graph'/);
});
