// Process 5's Highlights and Shadows (frontend/lab/engine/wgsl.js `relight`, mirrored in auto.js for Auto's own sums): how
// far each reaches and where, with no tone turned over. Stops of scene light against middle grey: white is 2.47 above it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { relight } = await import('../frontend/lab/engine/auto.js');
const near = (got, want, why) => assert.ok(Math.abs(got - want) < 0.02, `${why}: ${got.toFixed(3)} against ${want}`);

test('Highlights: nothing under middle grey, more the brighter, to three and a half stops; lifting is gentler', () => {
  for (const x of [-10, -5, -2, -1, 0]) assert.equal(relight(x, -1, 0), 0, `Highlights leaves ${x} stops alone`);
  near(relight(1, -1, 0), -0.59, 'one stop over grey'); near(relight(2, -1, 0), -1.48, 'two stops over');
  near(relight(2.474, -1, 0), -1.91, 'white'); near(relight(4.2, -1, 0), -3.47, 'the brightest a sensor holds');
  near(relight(2.474, 1, 0), 0.74, 'white, Highlights +100'); near(relight(2.474, -0.5, 0), -0.955, 'half the slider is half the move');
});

test('Shadows: nothing over middle grey, more the darker, to three and a half stops, easing off in the deepest black', () => {
  for (const x of [0, 1, 2.474, 5]) assert.equal(relight(x, 0, 1), 0, `Shadows leaves ${x} stops alone`);
  near(relight(-1, 0, 1), 0.59, 'one stop under grey'); near(relight(-3, 0, 1), 2.38, 'three stops under');
  near(relight(-5, 0, 1), 3.47, 'five stops under'); near(relight(-10, 0, 1), 1.73, 'the sensor\'s floor: half, so its noise is not lifted whole');
  near(relight(-3, 0, -1), -0.93, 'three stops under, Shadows -100');
});

test('no setting turns tones over: brighter in the scene is never darker in the picture', () => {
  for (const hi of [-1, -0.5, 0, 0.5, 1]) for (const sh of [-1, -0.5, 0, 0.5, 1]) {
    let last = -Infinity, least = Infinity;
    for (let x = -12; x <= 6.001; x += 0.05) { const y = x + relight(x, hi, sh); if (last > -Infinity) least = Math.min(least, (y - last) / 0.05); last = y; }
    assert.ok(least >= 0.1 - 1e-6, `Highlights ${hi * 100}, Shadows ${sh * 100}: the least slope is ${least.toFixed(3)}`);
  }
  assert.equal(relight(1, -3, 0), relight(1, -1, 0), 'a value past the slider\'s end is its end');
});
