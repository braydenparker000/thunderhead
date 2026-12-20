// The chapel's sounds (frontend/chapel/sound.js), without a browser: a stand-in AudioContext that keeps its state and
// counts what is asked of it, and a page that may be hidden. A running AudioContext keeps the phone's audio awake,
// so with nothing to be heard (the stillness tone off, or ducked under Music or Podcasts, or the page hidden) it is
// suspended a few seconds after the last sound, and resumed with the next sound, or as a finger comes down (a tap's
// sound must not wait for the phone's audio to wake); while the stillness tone is heard it runs.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

/** An AudioParam that takes any schedule. */
const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
/** @param {object} o */
const node = (o) => Object.assign(o, { connect: (/** @type {any} */ n) => n });
/** @type {Context[]} */ let made = [];
class Context {
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  resumes = 0;
  suspends = 0;
  played = 0;
  constructor() {
    made.push(this);
  }
  resume() {
    this.resumes++;
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    this.suspends++;
    this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
  /** @param {number} _ @param {number} n */
  createBuffer(_, n) {
    const d = new Float32Array(n);
    return { getChannelData: () => d };
  }
  createBufferSource() {
    return node({ buffer: null, loop: false, start: () => this.played++, stop() {} });
  }
  createBiquadFilter() {
    return node({ type: '', frequency: param(), Q: param() });
  }
  createGain() {
    return node({ gain: param() });
  }
  createOscillator() {
    return node({ type: '', frequency: param(), start: () => this.played++, stop() {} });
  }
}
/** @type {Map<string, Set<() => void>>} */ const listeners = new Map();
const page = {
  hidden: false,
  /** @param {string} type @param {() => void} fn */
  addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)?.add(fn);
  },
  /** @param {string} type @param {() => void} fn */
  removeEventListener(type, fn) {
    listeners.get(type)?.delete(fn);
  },
};
/** @type {Map<string, string>} */ const kept = new Map();
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  AudioContext: Context,
  matchMedia: () => ({ matches: false }),
  localStorage: { getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => kept.set(k, v) },
});
const { createSound, SETTLE_MS } = await import('../frontend/chapel/sound.js');
const finger = () => listeners.get('pointerdown')?.forEach((fn) => fn());

beforeEach(() => {
  made = [];
  kept.clear();
  page.hidden = false;
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => mock.timers.reset());

test('a sound with the stillness tone off: the context is suspended a little after it, and resumed for the next', () => {
  const s = createSound();
  assert.equal(made.length, 0, 'no context before a sound');
  s.turn();
  const c = made[0];
  assert.equal(c.played, 1);
  mock.timers.tick(SETTLE_MS - 1);
  assert.equal(c.state, 'running', 'not while the sound may still be heard');
  mock.timers.tick(1);
  assert.equal(c.state, 'suspended');
  // the next sound wakes it; sounds close together keep it awake
  s.seal();
  assert.equal(c.state, 'running');
  mock.timers.tick(SETTLE_MS - 500);
  s.turn();
  mock.timers.tick(SETTLE_MS - 1);
  assert.equal(c.state, 'running', 'the wait begins again with each sound');
  mock.timers.tick(1);
  assert.deepEqual([c.state, c.suspends, c.resumes, made.length], ['suspended', 2, 1, 1]);
  s.destroy();
  assert.equal(listeners.get('pointerdown')?.size, 0, 'nothing left listening');
});

test('a finger down wakes a suspended context ahead of its sound, and it rests again if none comes', () => {
  const s = createSound();
  s.turn();
  const c = made[0];
  mock.timers.tick(SETTLE_MS);
  assert.equal(c.state, 'suspended');
  finger();
  assert.equal(c.state, 'running');
  mock.timers.tick(SETTLE_MS);
  assert.equal(c.state, 'suspended');
  // a finger on a running context does nothing to it
  s.turn();
  finger();
  assert.equal(c.resumes, 2);
  s.destroy();
});

test('the stillness tone heard keeps it running; ducked or hidden, it rests', () => {
  const s = createSound();
  s.setAmbience(true);
  const c = made[0];
  assert.equal(kept.get('th.chapel.ambience'), '1');
  mock.timers.tick(SETTLE_MS * 3);
  s.turn();
  mock.timers.tick(SETTLE_MS * 3);
  assert.equal(c.state, 'running', 'the tone is heard');
  // Music plays: the tone goes, and the context rests; Music stops: back
  s.sync(true);
  mock.timers.tick(SETTLE_MS);
  assert.equal(c.state, 'suspended');
  s.sync(false);
  assert.equal(c.state, 'running');
  mock.timers.tick(SETTLE_MS * 3);
  assert.equal(c.state, 'running');
  // the page hidden (home syncs on visibilitychange, nothing else changed): it rests; shown again: back
  page.hidden = true;
  s.sync(false);
  mock.timers.tick(SETTLE_MS);
  assert.equal(c.state, 'suspended');
  page.hidden = false;
  s.sync(false);
  assert.equal(c.state, 'running');
  // the tone turned off: it rests
  s.setAmbience(false);
  mock.timers.tick(SETTLE_MS);
  assert.equal(c.state, 'suspended');
  s.destroy();
  assert.equal(c.state, 'closed');
});
