// PR 6 regression tests: touch gestures, viewport margin padding, progressive RAF decode,
// hold-to-compare light ticket forwarding, and decoupled look/recipe tile events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine, openPhoto, registerNode } from '../frontend/lab/engine/graph/index.js';
import { createViewport } from '../frontend/lab/engine/graph/present.js';
import { remember, decoded, forgetPhoto, sideOf } from '../frontend/lab/engine/graph/nodes/sensor-photo.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('viewport margin pads zoomed non-draft layers and keeps draft / fitted regions exact', async () => {
  registerNode({
    id: 'pr6-src', domain: 'picture', cache: 'none', cost: 'A', words: 1, precision: 'rgba8',
    extent: (ctx) => [ctx.photo.meta.width, ctx.photo.meta.height],
    keyFields: () => ({}),
    cpu: async (job) => {
      const out = job.out.store.data;
      out.fill(0xff4080c0);
    },
  });
  const eng = createEngine({ backend: 'cpu' });
  const photo = await openPhoto({
    id: 'pr6-vp', kind: 'raf',
    kept: { meta: { width: 2000, height: 1000, copyWidth: 666, copyHeight: 333, phase: [0, 0], xtrans: false } },
  }, { engine: eng, sink: 'pr6-src' });

  const layers = [];
  const sink = { draw: (l) => layers.push(l) };
  const vp = createViewport(photo, sink, { margin: 0.25, around: false });
  const edit = { process: { version: 3 } };

  // Zoomed at 100% in middle of 2000x1000 with 400x200 viewport -> unpadded is 401x201, 25% margin pads to ~601x301
  vp.show(edit, { zoom: 1, cx: 1000, cy: 500, w: 400, h: 200 }, 'preview');
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(layers.length >= 1, 'viewport drew a padded layer');
  const padded = layers[layers.length - 1];
  assert.ok(padded.region.w > 550 && padded.region.w <= 620, `expected padded width ~601, got ${padded.region.w}`);
  assert.ok(padded.region.h > 280 && padded.region.h <= 320, `expected padded height ~301, got ${padded.region.h}`);

  // While drafting, padding is disabled so drag frames stay lean
  layers.length = 0;
  vp.draft(true);
  vp.show({ ...edit, rev: 1 }, { zoom: 1, cx: 1000, cy: 500, w: 400, h: 200 }, 'preview');
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(layers.length >= 1, 'viewport drew a draft layer');
  const draft = layers[layers.length - 1];
  assert.ok(draft.region.w <= 410 && draft.region.h <= 210, `expected unpadded draft <=410x210, got ${draft.region.w}x${draft.region.h}`);

  // Default viewport (no margin opt) stays exact
  const exactLayers = [];
  const vpExact = createViewport(photo, { draw: (l) => exactLayers.push(l) }, { around: false });
  vpExact.show(edit, { zoom: 1, cx: 1000, cy: 500, w: 400, h: 200 }, 'preview');
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(exactLayers.length >= 1);
  assert.ok(exactLayers[0].region.w <= 410 && exactLayers[0].region.h <= 210, `default margin must stay 0, got ${exactLayers[0].region.w}x${exactLayers[0].region.h}`);

  vp.dispose();
  vpExact.dispose();
  photo.close();
});

test('graph request forwards light:true to scheduler ticket so hold-to-compare runs while finger is held down', async () => {
  const eng = createEngine({ backend: 'cpu' });
  const photo = await openPhoto({
    id: 'pr6-light', kind: 'raf',
    kept: { meta: { width: 100, height: 100, phase: [0, 0], xtrans: false } },
  }, { engine: eng, sink: 'pr6-src' });
  const tLight = photo.graph.ticketOf({ edit: {}, region: 'all', level: 0, tier: 'full', purpose: 'view', light: true });
  const tNormal = photo.graph.ticketOf({ edit: {}, region: 'all', level: 0, tier: 'full', purpose: 'view' });
  assert.equal(tLight.light, true);
  assert.equal(tNormal.light, false);
  photo.close();
});

test('sensor-photo decoded(id) awaits in-flight progressive mosaic without re-reading raw()', async () => {
  const id = 'pr6-prog-photo';
  forgetPhoto(id);
  let rawCalls = 0;
  const fakeMosaic = new Uint16Array(36);
  let resolveMosaic;
  const mosaicPromise = new Promise((r) => { resolveMosaic = r; });
  const side = remember(id, {
    id,
    raw: async () => { rawCalls++; return new ArrayBuffer(8); },
  });
  side.meta = { fullWidth: 6, fullHeight: 6, black: 0, white: 16383, iso: 100, dr: 100, noise: { a: [1, 1, 1], b: [1, 1, 1] } };
  side.bin = new Uint16Array(16);
  side.mosaicPending = mosaicPromise;

  const p = decoded(id);
  resolveMosaic(fakeMosaic);
  const res = await p;
  assert.equal(res.mosaic, fakeMosaic, 'resolved progressive mosaic directly');
  assert.equal(rawCalls, 0, 'did not re-read raw() while progressive mosaic was pending');
  assert.ok(sideOf(id).told, 'populated noise model from progressive mosaic');
  forgetPhoto(id);
});

test('structural invariants: no zoom history rung, CSS pointer-events fix, decoupled tiles, crop isolation', () => {
  const viewer = read('frontend/photos/ui/viewer/viewer.js');
  assert.ok(!viewer.includes("overlay('zoom'"), 'zoom must not push history overlay rungs');
  assert.ok(viewer.includes('const active = /** @type {Set<number>} */ (new Set())'), 'longPress uses a pointer Set');

  const vcss = read('frontend/photos/ui/viewer/viewer.css');
  const lcss = read('frontend/photos/ui/layers/layers.css');
  assert.ok(vcss.includes('.vw-layers>.vw-overlay:not([data-tool="none"])'), 'viewer.css spares [data-tool="none"]');
  assert.ok(lcss.includes('.vw-layers>.vw-overlay.ly-touch[data-tool="none"]'), 'layers.css beats overlay specificity');

  const tiles = read('frontend/photos/app/tiles.js');
  assert.ok(tiles.includes('export const tileEvents = new EventTarget()'), 'tiles.js exports dedicated tileEvents');
  assert.ok(!tiles.includes("photo.events.dispatchEvent(new Event('change'))"), 'tiles.js no longer spams global photo.events change');
  assert.ok(tiles.includes('MAX_TILES = 48'), 'tiles.js bounds LRU cache');

  const offscreen = read('frontend/photos/app/session/offscreen.js');
  assert.ok(offscreen.includes("owner: 'tile'") && offscreen.includes('priority: 5'), 'small tiles render at preview tier with low background priority');

  const crop = read('frontend/photos/ui/layers/cropframe.js');
  assert.ok(crop.includes('e.stopPropagation()') && crop.includes('lostpointercapture'), 'cropframe isolates pointers and handles lostpointercapture');
});
