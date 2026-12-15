// frontend/th/island/island.js with Music and Podcasts as fakes in home's layer: one sound at a time
// (PODCASTS.md rule 1), the one starting pausing the other through its own pause call; and the island's
// play on Podcasts goes through the app's own togglePlay (which loads a restored episode's audio) and
// answers with what really happened, so the chat never says "Playing." over silence. No page.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
const island = await import('../frontend/th/island/island.js');
const { frames } = await import('../frontend/th/island/frames.js');

/** A media element: an EventTarget with `paused`, as the players use it. */
function deck() {
  const el = new EventTarget();
  Object.assign(el, { paused: true, ended: false, currentTime: 0, duration: 600 });
  el.play = () => { el.paused = false; el.dispatchEvent(new Event('play')); return Promise.resolve(); };
  el.pause = () => { el.paused = true; };
  return el;
}
let music, podcasts, calls;
beforeEach(() => {
  calls = [];
  frames.clear();
  const decks = [deck(), deck()];
  const player = { decks, audio: decks[0], pause() { calls.push('music.pause'); decks[0].pause(); }, play() { decks[0].play(); } };
  music = { id: 'music', frame: { contentWindow: { __cp: { player } } } };
  const audio = deck();
  const app = {
    togglePlay: async () => { calls.push('podcasts.togglePlay'); },
    skip: (n) => calls.push(`podcasts.skip ${n}`),
    pause: () => { calls.push('podcasts.pause'); audio.pause(); },
  };
  podcasts = { id: 'podcasts', frame: { contentWindow: { document: { querySelectorAll: () => [audio], querySelector: () => audio }, __podcasts: app } }, audio, app };
  frames.set('music', /** @type {any} */ (music));
  frames.set('podcasts', /** @type {any} */ (podcasts));
  island.oneSound(/** @type {any} */ (music), music.frame.contentWindow);
  island.oneSound(/** @type {any} */ (podcasts), podcasts.frame.contentWindow);
  island.st.layer = /** @type {any} */ (podcasts);
});

test('Podcasts starting pauses Music through its own pause', () => {
  music.frame.contentWindow.__cp.player.play();
  assert.deepEqual(calls, ['podcasts.pause'], 'Music starting asks Podcasts to pause');
  calls = [];
  podcasts.audio.play();
  assert.deepEqual(calls, ['music.pause']);
  assert.equal(music.frame.contentWindow.__cp.player.audio.paused, true);
});

test('Music starting on its other deck pauses Podcasts; a quiet Music is left alone', () => {
  podcasts.audio.play();
  assert.deepEqual(calls, [], 'Music was not playing: no pause call');
  music.frame.contentWindow.__cp.player.decks[1].play();
  assert.deepEqual(calls, ['podcasts.pause']);
  assert.equal(podcasts.audio.paused, true);
});

test('the island’s play on a restored episode that does not start says so', async () => {
  const r = island.control('play');
  assert.notEqual(r.text, 'Playing.');
  assert.deepEqual(await r.outcome, { ok: false, text: "Podcasts didn't start. Open it and tap Play." });
  assert.deepEqual(calls, ['podcasts.togglePlay'], 'through the app’s own togglePlay');
});

test('the island’s play answers "Playing." once the app really plays; skips go through the app', async () => {
  podcasts.app.togglePlay = async () => { calls.push('podcasts.togglePlay'); podcasts.audio.paused = false; };
  const r = island.control('play');
  assert.deepEqual(await r.outcome, { ok: true, text: 'Playing.' });
  assert.deepEqual(island.control('play'), { ok: true, text: 'Playing.' }, 'already playing: no second call');
  island.control('next');
  island.control('previous');
  assert.deepEqual(calls, ['podcasts.togglePlay', 'podcasts.skip 30', 'podcasts.skip -15']);
});

test('Music between two songs still plays (its player says so): a podcast starting then pauses it', () => {
  const p = music.frame.contentWindow.__cp.player;
  p.state = 1;   // playing, the next deck not started yet: no deck sounds
  assert.equal(island.sounding('music', music.frame.contentWindow), true);
  podcasts.audio.play();
  assert.deepEqual(calls, ['music.pause'], 'the next song would have played over the podcast');
  p.state = 2;
  assert.equal(island.sounding('music', music.frame.contentWindow), false, 'paused, and no deck sounding');
  assert.equal(island.sounding('podcasts', podcasts.frame.contentWindow), true);
});

test('the island’s Previous on Music is the headset’s: Music’s own command (its start after 5 seconds)', () => {
  island.st.layer = /** @type {any} */ (music);
  const p = music.frame.contentWindow.__cp.player;
  p.command = (name, d) => calls.push(`music.command ${name} ${JSON.stringify(d)}`);
  p.step = (n) => calls.push(`music.step ${n}`);
  assert.equal(island.control('previous').ok, true);
  assert.deepEqual(calls, ['music.command cmd_player_play_prev_track {}']);
  calls = [];
  delete p.command;
  island.control('previous');
  assert.deepEqual(calls, ['music.step -1'], 'a player without commands steps back');
});

test('when a frame’s player last stopped is kept on its frame, for the update’s wait', () => {
  const p = music.frame.contentWindow.__cp.player;
  const dataset = {};
  const l = { id: 'music', frame: { dataset, contentWindow: music.frame.contentWindow } };
  island.oneSound(/** @type {any} */ (l), l.frame.contentWindow);
  p.decks[0].play();
  assert.equal(dataset.idleSince, undefined, 'playing: not quiet');
  p.decks[1].play();
  p.decks[0].pause(); p.decks[0].dispatchEvent(new Event('pause'));
  assert.equal(dataset.idleSince, undefined, 'its other deck still sounds');
  const before = Date.now();
  p.decks[1].pause(); p.decks[1].dispatchEvent(new Event('pause'));
  assert.ok(Number(dataset.idleSince) >= before && Number(dataset.idleSince) <= Date.now(), 'quiet since now');
  const since = dataset.idleSince;
  p.decks[0].dispatchEvent(new Event('ended'));
  assert.equal(dataset.idleSince, since, 'the first time it went quiet stands');
  p.decks[0].play();
  assert.equal(dataset.idleSince, undefined, 'playing again');
});
