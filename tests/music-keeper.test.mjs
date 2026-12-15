// The keeper of the phone's media session (frontend/music/src/player/keeper.js): a silent element that plays while
// the player has no deck holding the session (a song's end, a reload), holds it paused when the player pauses, gives
// it back when a deck sounds, stops after its cap, and hands the system's own pause and resume (a call) to the
// player. Node, with a stand-in element whose events come later, as a browser's do.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const { Keeper, silentWav, CAP_MS } = await import('../frontend/music/src/player/keeper.js');

/** An audio element as far as the keeper uses it: play() and pause(), and their events queued. */
class FakeAudio extends EventTarget {
  constructor() { super(); this.paused = true; this.loop = false; this.preload = ''; this.src = ''; this.refuse = ''; }
  play() {
    if (this.refuse) return Promise.reject(Object.assign(new Error('refused'), { name: this.refuse }));
    if (this.paused) { this.paused = false; queueMicrotask(() => { this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); }); }
    return Promise.resolve();
  }
  pause() { if (this.paused) return; this.paused = true; queueMicrotask(() => this.dispatchEvent(new Event('pause'))); }
}
const turn = async () => { for (let i = 0; i < 5; i++) await null; };
function setup(o = {}) {
  const logs = [], calls = { pause: 0, play: 0 };
  // (a short cap, so no test leaves a long timer behind)
  const k = new Keeper({ make: () => new FakeAudio(), url: () => 'blob:silence', log: (act, f) => logs.push([act, f?.reason ?? f?.by]), onSystemPause: () => calls.pause++, onSystemPlay: () => calls.play++, capMs: 200, ...o });
  return { k, logs, calls };
}

test('its silence is a WAV longer than five seconds (Chrome counts shorter sounds as no music)', async () => {
  const b = silentWav();
  const v = new DataView(await b.arrayBuffer());
  const text = (at, n) => String.fromCharCode(...new Uint8Array(v.buffer, at, n));
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(v.getUint16(22, true), 1, 'mono');
  const rate = v.getUint32(24, true), bytes = v.getUint32(40, true);
  assert.ok(bytes / (rate * 2) > 5, 'more than 5 s');
  assert.equal(b.size, 44 + bytes);
  assert.equal(b.type, 'audio/wav');
});

test('cover plays until a deck sounds; release stops it and says so', async () => {
  const { k, logs } = setup();
  assert.equal(k.cover('end'), true);
  await turn();
  assert.equal(k.on, true);
  assert.equal(k.el.loop, true, 'looped: it lasts as long as it is needed');
  k.release('deck');
  await turn();
  assert.equal(k.on, false);
  assert.equal(k.anchored, false);
  assert.deepEqual(logs, [['keeper-on', 'end'], ['keeper-off', 'deck']]);
});

test('past its cap it pauses and holds the session paused, and covers again only after a deck played', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { k, logs, calls } = setup({ capMs: CAP_MS });
    k.cover('error');
    await turn();
    mock.timers.tick(CAP_MS);
    await turn();
    assert.equal(k.on, false);
    assert.equal(k.anchored, true, 'paused, it still holds the session');
    assert.equal(calls.pause, 0, 'its own pause is not the system\'s');
    assert.equal(k.cover('error'), false, 'no flip between playing and paused');
    k.release('deck');
    assert.equal(k.cover('end'), true);
    assert.deepEqual(logs.map((l) => l[0]), ['keeper-on', 'keeper-pause', 'keeper-off', 'keeper-on']);
  } finally { mock.timers.reset(); }
});

test('a song\'s end it covers (a lead) is not capped away', async () => {
  const { k } = setup();
  const deck = {};
  k.capped = true;
  assert.equal(k.cover('lead', deck), true);
  assert.equal(k.coverFor, deck);
});

test('the player paused: it pauses too and holds the session; nothing playing, it holds nothing', async () => {
  const { k, logs, calls } = setup();
  assert.equal(k.hold('pause'), false);
  k.cover('reload');
  await turn();
  assert.equal(k.hold('pause'), true);
  await turn();
  assert.equal(k.on, false);
  assert.equal(k.anchored, true);
  assert.equal(calls.pause, 0);
  assert.deepEqual(logs.at(-1), ['keeper-pause', 'pause']);
});

test('the system pauses or resumes it (a call): the player is told, once each', async () => {
  const { k, logs, calls } = setup();
  k.cover('end');
  await turn();
  k.el.paused = true;
  k.el.dispatchEvent(new Event('pause'));   // the system, not the keeper
  assert.equal(calls.pause, 1);
  assert.equal(k.anchored, true);
  k.el.paused = false;
  k.el.dispatchEvent(new Event('play'));
  assert.equal(calls.play, 1);
  assert.deepEqual(logs.slice(-2), [['sys-pause', 'keeper'], ['sys-resume', 'keeper']]);
});

test('anchorNow plays a moment and pauses: the session is the page\'s again, paused', async () => {
  const { k, logs, calls } = setup();
  assert.equal(k.anchorNow('preview'), true);
  await turn();
  assert.equal(k.on, false);
  assert.equal(k.anchored, true);
  assert.equal(calls.pause + calls.play, 0, 'none of it is the system\'s');
  assert.deepEqual(logs, [['keeper-on', 'preview'], ['keeper-pause', 'preview']]);
});

test('a play the phone refuses leaves nothing held, and says why', async () => {
  const { k, logs } = setup();
  k.element().refuse = 'NotAllowedError';
  k.cover('end');
  await turn();
  assert.equal(k.on, false);
  assert.equal(k.want, 'pause');
  assert.deepEqual(logs.at(-1), ['keeper-off', 'refused']);
});
