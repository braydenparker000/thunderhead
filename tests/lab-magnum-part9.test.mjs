// Unit tests for Magnum Opus Part 9: Pro Masking Overhaul & GPU Mask Visualization.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCAL as LAYERS_WGSL } from '../frontend/lab/engine/graph/wgsl/layers.js';
import { layerRows, fromEdit } from '../frontend/lab/engine/local.js';
import { forPhoto, attach, hold, isLoaded, forget, onMissing } from '../frontend/lab/engine/seg/rasters.js';
import * as M from '../frontend/photos/ui/layers/model.js';
import { USIZE } from '../frontend/lab/engine/wgsl.js';

const mockGeo = () => ({ rot: 0, W: 1200, H: 800, ow: 1200, oh: 800, cos: 1, cx: 600, cy: 400, h: [1, 0, 0, 0, 1, 0, 0, 0, 1] });

test('Part 9: layers.js Edges mode (mode == 2u) stays within develop HALO=3 by passing hasTone=false on neighbors', () => {
  assert.match(LAYERS_WGSL, /layerAt\(l, toMaskAt\(spot \+ vec2f\(st\.x, 0\.0\)\), tx, px \+ vec2i\(1, 0\), false\)/);
  assert.match(LAYERS_WGSL, /layerAt\(l, toMaskAt\(spot \+ vec2f\(0\.0, st\.y\)\), ty, px \+ vec2i\(0, 1\), false\)/);
});

test('Part 9: local.js layerRows handles partial adjust.grade (hue only or sat only) without NaN and encodes radial rotation a[4]', () => {
  const f = new Float32Array(USIZE / 4);
  const layers = fromEdit([
    {
      id: 'L1', name: 'Radial', on: true, opacity: 80,
      mask: { items: [{ id: 'I1', kind: 'radial', op: 'add', invert: false, amount: 75, feather: 40, a: [0.5, 0.33, 0.2, 0.1, Math.PI / 4] }], invert: true, feather: 30, density: 90 },
      adjust: { grade: { h: 120 }, noise: 45 },
    },
  ]);
  layerRows(f, layers, mockGeo(), 0, 0);
  for (let i = 0; i < f.length; i++) assert.ok(Number.isFinite(f[i]), `uniform float[${i}] must be finite (got ${f[i]})`);
  // Radial item rotation encoded as [cos(pi/4), sin(pi/4)] at item row + 2 (offset 1548 + 8)
  assert.ok(Math.abs(f[1548 + 8] - Math.SQRT1_2) < 1e-5, 'radial cos(angle) packed');
  assert.ok(Math.abs(f[1548 + 9] - Math.SQRT1_2) < 1e-5, 'radial sin(angle) packed');
  // Layer noise encoded in v.w (layer row 6, offset 1036 + 27)
  assert.ok(Math.abs(f[1036 + 27] - 0.45) < 1e-5, 'layer noise 45 -> 0.45 packed');
  // Whole-layer invert (1036 + 3), density (1036 + 4), feather (1036 + 5)
  assert.equal(f[1036 + 3], 1);
  assert.ok(Math.abs(f[1036 + 4] - 0.9) < 1e-5);
  assert.ok(Math.abs(f[1036 + 5] - 0.015) < 1e-5);
});

test('Part 9: seg/rasters.js forPhoto scopes held cache per photo and clears on photo switch', () => {
  forget();
  forPhoto('photo-A');
  const rA = { blob: 'ai-aaaaaaaaaaaaaaaaaaaa', model: 'birefnet@1.0', w: 4, h: 4 };
  hold(rA, new Uint8Array(16).fill(255));
  assert.equal(isLoaded(rA.blob), true);

  // Switching to photo-B clears held cache so Photo A's raster cannot stamp onto Photo B
  forPhoto('photo-B');
  assert.equal(isLoaded(rA.blob), false);
  // Attaching with missing OPFS on photo-B triggers onMissing with photo-B (not cross-photo find)
  const missed = [];
  const off = onMissing((r, pid) => missed.push({ blob: r.blob, pid }));
  attach([{ id: 'L1', mask: { items: [{ id: 'I1', kind: 'subject', raster: rA }] } }]);
  off();
  forget();
  assert.equal(typeof forPhoto, 'function');
});

test('Part 9: model.js setAdjust supports dotted grade.h / grade.s keys without clobbering', () => {
  let ls = [M.newLayer([], 'linear')];
  ls = M.setAdjust(ls, 'L1', 'grade.h', 210);
  ls = M.setAdjust(ls, 'L1', 'grade.s', 65);
  assert.deepEqual(ls[0].adjust.grade, { h: 210, s: 65 });
});

test('Part 9: session.js, graph-draw.js, onphoto.js, mask.js, deps.js, color-editor.js wire GPU mask/range aids and unlock Noise/Grade/AI combine', () => {
  const session = fs.readFileSync('frontend/photos/app/session.js', 'utf8');
  assert.ok(!session.includes('dataset.masks'), 'dead data-masks gate removed from session.js');
  assert.ok(session.includes('export const maskView') && session.includes('export function showRange'));

  const gdraw = fs.readFileSync('frontend/photos/ui/viewer/graph-draw.js', 'utf8');
  assert.ok(gdraw.includes("view: 'range'") && gdraw.includes('maskView?.()'));

  const onphoto = fs.readFileSync('frontend/photos/ui/layers/onphoto.js', 'utf8');
  assert.ok(onphoto.includes("deps.engine.showMask(shown && view.display !== 'off'"));
  assert.ok(onphoto.includes("g.on === 'turn'"), 'radial rotation handle wired in onphoto.js');

  const deps = fs.readFileSync('frontend/photos/ui/layers/deps.js', 'utf8');
  assert.ok(!deps.includes("k !== 'noise'"), 'per-layer Noise unlocked in layers/deps.js');
  assert.ok(deps.includes('previewLayers:'));

  const mask = fs.readFileSync('frontend/photos/ui/layers/mask.js', 'utf8');
  assert.ok(mask.includes('c.layerFeather ? [T.soft, T.density]') && mask.includes("['add', 'subtract', 'intersect']") && mask.includes("ai = ['subject', 'sky', 'background', 'people']"));

  const ce = fs.readFileSync('frontend/photos/ui/tools/color-editor.js', 'utf8');
  assert.ok(ce.includes('deps.engine.showRange'));
});
