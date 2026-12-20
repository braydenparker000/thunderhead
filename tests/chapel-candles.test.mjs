// The candles' light (frontend/chapel/shaders.js, dust.js), without a browser: the quality the room had before it was
// cut for a speed it no longer needs (2026-12). Each flame is marched in 14 steps through its body (10 showed as
// stepping on a near flame: the desk candle beside the book), and the dust hangs 14 motes around each small flame of
// the horos and 70 around each other (halving them saved no GPU to speak of, a mote being 1-4 pixels, and only
// thinned the air). The flames are invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapelClouds } from '../frontend/chapel/dust.js';
import { FLAME_FRAG } from '../frontend/chapel/shaders.js';

test('a flame is marched in 14 steps', () => {
  assert.deepEqual(FLAME_FRAG.match(/const int N = (\d+);/)?.[1], '14');
});

test('the dust: 14 motes around each flame of the horos, 70 around each other, none around a lantern', () => {
  /** @param {string} name @param {string} group @param {boolean} home */
  const flame = (name, group, home = true) => ({ name, group, base: /** @type {[number, number, number]} */ ([0, 1, 0]), h: 0.05, w: 0.02, home });
  const clouds = chapelClouds(
    [flame('a', 'horos'), flame('b', 'horos'), flame('c', 'desk'), flame('d', 'altar'), flame('e', 'south', false)],
    ['desk', 'altar', 'horos', 'south'],
  );
  assert.deepEqual(
    clouds.map((c) => c.count),
    [14, 14, 70, 70],
  );
});
