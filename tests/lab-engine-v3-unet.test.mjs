// Node unit verification for X-Trans V3 Model B bundle integrity, weight pre-transform, and offline staging rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildV3Weights, isV3Manifest } from '../frontend/lab/engine/net-wino-v3.js';
import { unhalf } from '../frontend/lab/engine/net-wino.js';
import { keptLab, precached } from '../scripts/site-config.mjs';

const ROOT = new URL('../frontend/lab/engine/nets/xtrans-v3/', import.meta.url);

test('xtrans-v3 f16 and f32 bundles are valid, finite, and build cleanly into Winograd U + packed down_proj + head36', async () => {
  for (const kind of /** @type {const} */ (['f16', 'f32'])) {
    const manifest = JSON.parse(readFileSync(new URL(`${kind}/manifest.json`, ROOT), 'utf8'));
    const bytes = readFileSync(new URL(`${kind}/weights.bin`, ROOT));
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    assert.equal(isV3Manifest(manifest), true);
    assert.equal(manifest.storage, kind);
    assert.equal(manifest.headroom, false);
    assert.equal(ab.byteLength, manifest.weights_bytes);

    const built = await buildV3Weights(manifest, ab);
    assert.equal(built.c14, 16);
    assert.equal(built.c24, 32);
    assert.equal(built.steps.length, 14);
    assert.deepEqual(built.head, { nw0: 736, w1Rel: 36 * 736, nw1: 49, residualUp: true });
    assert.equal(built.headSlice.byteLength, (36 * 736 + (kind === 'f16' ? 50 : 49)) * 4 * (kind === 'f16' ? 2 : 4));
    for (const st of built.steps) {
      if (st.kind === 'wino3x3') { assert.equal(st.uOff % 2, 0); assert.equal(st.bOff % 2, 0); }
      else { assert.equal(st.wOff % 2, 0); assert.equal(st.bOff % 2, 0); }
    }

    if (kind === 'f16') {
      const u16 = new Uint16Array(built.data);
      let maxAbs = 0;
      for (let i = 0; i < u16.length; i++) {
        const v = unhalf(u16[i]);
        assert.ok(Number.isFinite(v), `non-finite transformed f16 weight at ${i}`);
        maxAbs = Math.max(maxAbs, Math.abs(v));
      }
      assert.ok(maxAbs > 0.1 && maxAbs < 20, `sane transformed f16 weight peak (${maxAbs})`);
    } else {
      const f32 = new Float32Array(built.data);
      let maxAbs = 0;
      for (let i = 0; i < f32.length; i++) {
        assert.ok(Number.isFinite(f32[i]), `non-finite transformed f32 weight at ${i}`);
        maxAbs = Math.max(maxAbs, Math.abs(f32[i]));
      }
      assert.ok(maxAbs > 0.1 && maxAbs < 20, `sane transformed f32 weight peak (${maxAbs})`);
    }
  }
});

test('xtrans-v3 f16 is cached offline in lab/offline.json while f32 stays out of offline precache', () => {
  assert.equal(keptLab('lab/engine/nets/xtrans-v3/f16/weights.bin'), true);
  assert.equal(keptLab('lab/engine/nets/xtrans-v3/f16/manifest.json'), true);
  assert.equal(keptLab('lab/engine/nets/xtrans-v3/f32/weights.bin'), false);
  assert.equal(keptLab('lab/engine/nets/xtrans-v3/f32/manifest.json'), false);
  assert.equal(precached('lab/engine/nets/xtrans-v3/f16/weights.bin'), false);
  assert.equal(precached('lab/engine/nets/xtrans-v3/f32/weights.bin'), false);
});
