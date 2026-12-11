// Starfish at every level (Settings › Rendering `render.starfishAt`, graph/reach.js; docs/design/EDITOR-ARCHITECTURE.md
// §5.2, §9.2): by default a view at L1 and up climbs preview → full and the L1 copy is the classic one; set to "always", it
// climbs to best, whose L1 copy is the network's (proxy.js producer `starfish`), keyed by the Starfish dial so moving it
// makes the copy again; the photo's own Method (Classic), a sensor that is not X-Trans and the lower tiers are as before.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ladderFor } from '../frontend/lab/engine/graph/present.js';
import { reach, setStarfishAt } from '../frontend/lab/engine/graph/reach.js';
import { PROXY, proxyProducer } from '../frontend/lab/engine/graph/nodes/proxy.js';

afterEach(() => setStarfishAt('100'));
const ctx = (/** @type {any} */ o = {}) => ({ level: 1, tier: 'best', process: 3, photo: { id: `sf-${Math.random()}`, meta: { xtrans: true, iso: 3200, ...(o.meta || {}) } }, edit: o.edit || { process: { v: 3 }, detail: { noise: { starfish: 60 } } }, ...o.ctx });

test('the ladder: best at L1 and up only when Starfish is set to every level', () => {
  assert.deepEqual(ladderFor(1, 'best'), ['preview', 'full']);
  setStarfishAt('always');
  assert.equal(reach.starfish, 'always');
  assert.deepEqual(ladderFor(1, 'best'), ['preview', 'full', 'best']);
  assert.deepEqual(ladderFor(3, 'best'), ['preview', 'full', 'best']);
  assert.deepEqual(ladderFor(1, 'full'), ['preview', 'full'], 'a cap of full (Starfish off) stays at full');
  setStarfishAt('nonsense'); assert.equal(reach.starfish, '100', 'anything else is the default');
});

test('the L1 copy: the network\'s at best when set, keyed by the dial; classic otherwise', () => {
  assert.equal(proxyProducer('best', ctx()), 'hq', 'by default best at L1 is the classic copy');
  setStarfishAt('always');
  assert.equal(proxyProducer('best', ctx()), 'starfish');
  assert.equal(proxyProducer('full', ctx()), 'hq', 'full is still the classic copy');
  assert.equal(proxyProducer('preview', ctx()), 'bin');
  assert.equal(proxyProducer('best', ctx({ edit: { detail: { noise: { method: 'classic' } } } })), 'starfish', 'a stored Method Classic no longer keeps the network off it (2026-12-11)');
  assert.equal(proxyProducer('best', ctx({ meta: { xtrans: false } })), 'bin', 'no network for a Bayer sensor');
  assert.equal(proxyProducer('best', ctx({ meta: { copyKept: true } })), 'starfish', 'a kept classic copy does not stand in for the network\'s');
  const a = ctx(), k1 = PROXY.keyFields?.(a.edit, a), k2 = PROXY.keyFields?.({ process: { v: 3 }, detail: { noise: { starfish: 20 } } }, a);
  assert.ok(k1?.starfish, 'the dial is in the key');
  assert.notDeepEqual(k1, k2, 'another dial: another copy');
  assert.deepEqual(PROXY.inputs?.(a), [{ id: 'raw', level: 0 }], 'made from the mosaic');
  assert.equal(PROXY.keyFields?.(a.edit, { ...a, level: 2 }).starfish, undefined, 'L2 and up follow from L1');
});
