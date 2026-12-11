// Music's fades with a time left nobody knows yet (frontend/music/src/player/fades.js): Next or
// Previous pressed before a streamed song has loaded reads its time left as NaN (its duration is NaN).
// That counts as long, and a fade's length or level that is not a number never reaches the volume:
// the old code set it to NaN. No browser: a plain object stands in for the media element.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECLICK_MS, DeckFader, fadeLength, leftMs, level } from '../frontend/music/src/player/fades.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A media element as the fader uses it, with a volume that, like the browser's, refuses NaN. */
function element(volume = 1) {
  let v = volume;
  return {
    get volume() { return v; },
    set volume(x) {
      if (!Number.isFinite(x)) throw new TypeError(`volume: ${x} is not a finite number`);
      v = x;
    },
    removeEventListener() {},
  };
}

test('a time left that is unknown counts as long; known ones are kept', () => {
  assert.equal(leftMs(Number.NaN), Infinity);
  assert.equal(leftMs(12.5), 12_500);
  assert.equal(leftMs(0), 0);
  assert.equal(leftMs(Infinity), Infinity);
  // The player's manual-change fade with it (player.js load): its usual length, not NaN.
  const fadeMs = 400;
  const outMs = Math.max(DECLICK_MS, Math.min(fadeMs, leftMs(Number.NaN)));
  assert.equal(outMs, fadeMs);
  assert.equal(leftMs(Number.NaN) < fadeMs, false, 'not mistaken for a song about to end');
});

test('a fade length and a level that are not numbers are held to safe values', () => {
  assert.equal(fadeLength(Number.NaN), DECLICK_MS);
  assert.equal(fadeLength(Infinity), DECLICK_MS);
  assert.equal(fadeLength(-5), 0);
  assert.equal(fadeLength(250), 250);
  assert.equal(level(Number.NaN, 0.4), 0.4);
  assert.equal(level(Number.NaN, Number.NaN), 1);
  assert.equal(level(1.7), 1);
  assert.equal(level(-0.2), 0);
  assert.equal(level(0.25), 0.25);
});

test('the element-volume ramp never sets NaN: a NaN length is a declick, a NaN level keeps the volume', async () => {
  const fader = new DeckFader({});
  const el = element(1);
  let done = 0;
  fader.ramp(el, 0, Number.NaN, () => done++);
  await wait(DECLICK_MS + 40);
  assert.equal(done, 1);
  assert.equal(el.volume, 0);
  fader.ramp(el, Number.NaN, 20, () => done++);
  await wait(60);
  assert.equal(done, 2);
  assert.equal(el.volume, 0, 'a level that is not a number leaves the volume where it was');
  fader.set(el, Number.NaN);
  assert.equal(el.volume, 0);
  fader.set(el, 0.6);
  assert.equal(el.volume, 0.6);
});

test('through the audio engine, the fade it is sent has a finite length and level', () => {
  const sent = [];
  const dsp = { hasDeck: () => true, fade: (...a) => sent.push(a), fadeSet: (...a) => sent.push(['set', ...a]) };
  const fader = new DeckFader({ dsp });
  const el = element(1);
  fader.ramp(el, 0, Number.NaN, null, { curve: 'equal', timeoutMs: Number.NaN });
  fader.set(el, Number.NaN);
  fader.cancel(el);
  const [[, to, ms], [, , value]] = sent;
  assert.equal(to, 0);
  assert.equal(ms, DECLICK_MS);
  assert.equal(value, 1);
});
