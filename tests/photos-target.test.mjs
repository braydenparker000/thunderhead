// Drag on the photo (frontend/photos/ui/editor/part.js, used by target.js): which control a part of the photo answers to. Dark to light the tones
// go Blacks, Shadows, Brightness, Highlights, Whites; a colour belongs to the two bands it lies between, in shares that
// add to one; a grey has none.
//   node --test tests/photos-target.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { bandsAt, toneAt } from '../frontend/photos/ui/editor/part.js';
import { controlAt } from '../frontend/photos/app/doc/controls.js';

test('a tone is moved by the control made for it', () => {
  const seen = [];
  for (let l = 0; l <= 1; l += 0.02) { const c = toneAt(l); if (seen.at(-1) !== c) seen.push(c); }
  assert.deepEqual(seen, ['light.blacks', 'light.shadows', 'light.brightness', 'light.highlights', 'light.whites']);
  for (const p of seen) assert.ok(controlAt(p), p);
});

test('a color is moved by the one or two bands it lies between', () => {
  assert.equal(bandsAt([0.9, 0.1, 0.1])[0][0], 'red');
  assert.equal(bandsAt([0.1, 0.2, 0.9])[0][0], 'blue');
  assert.equal(bandsAt([0.9, 0.55, 0.1])[0][0], 'orange');
  assert.equal(bandsAt([0.2, 0.8, 0.2])[0][0], 'green');
  assert.deepEqual(bandsAt([0.5, 0.5, 0.51]), []);
  for (let h = 0; h < 360; h += 3) {
    const f = (/** @type {number} */ n) => { const k = (n + h / 60) % 6; return 0.8 - 0.6 * Math.max(0, Math.min(k, 4 - k, 1)); }, b = bandsAt([f(5), f(3), f(1)]);
    assert.ok(b.length === 1 || b.length === 2, `${h}: ${b.length}`);
    const sum = b.reduce((a, [, w]) => a + w, 0);
    assert.ok(sum > 0.87 && sum < 1.0001, `${h}: ${sum}`);
    for (const [name] of b) assert.ok(controlAt(`color.mixer.${name}.s`) && controlAt(`color.bw.mix.${name}`), name);
  }
});
