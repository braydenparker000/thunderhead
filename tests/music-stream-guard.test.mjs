// The ported player's stream guard (frontend/music/src/player/stream-guard.js) with a stand-in player
// and deck: a stream that keeps failing with the network up is reloaded where it was, with growing
// pauses, asked whether its file answers past the head kept on the phone (which the service worker
// would answer even offline), and after 6 failed reloads the player pauses and says so instead of
// trying for ever; Play reloads it. Node only, with mocked clocks.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { StreamGuard } from '../frontend/music/src/player/stream-guard.js';
import { STILL_MS, TrackReader, linkOf } from '../frontend/th/music/stream/track.js';
import { longTone } from './fixtures/ogg-make.mjs';

const SRC = 'https://old.example.test/music/library/audio/r2_native_x';

function setup() {
  const el = { error: { code: 2, message: 'network' }, currentSrc: SRC, getAttribute: () => SRC, addEventListener() {} };
  const out = { reloads: [], toasts: [], probes: [], paused: 0 };
  const player = {
    audio: el,
    track: { id: 't1', src: SRC, title: 'A song' },
    playing: true,
    ctx: {
      bus: { post: (bus, msg, src, data) => out.toasts.push([msg, data]) },
      audioHeads: { kept: new Map([[SRC, { head: 300_000, tailStart: 900_000, total: 1_000_000 }]]) },
      audioCache: { has: () => false, sourceOf: () => null },
    },
    reloadAt: (pos) => out.reloads.push(pos),
    pause() { out.paused++; this.playing = false; },
    skipTrack() { throw new Error('not expected'); },
    trackAt: () => null,
  };
  const guard = new StreamGuard(player, { online: () => true, probe: async (url, from) => (out.probes.push([url, from]), 'unreachable') });
  return { el, player, guard, out };
}

test('a stream that keeps failing online: 6 reloads, probed past the head, then paused with a toast; Play reloads', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { el, player, guard, out } = setup();
    guard.pos = 42;
    for (let k = 0; k < 6; k++) {
      guard.failed(el);
      mock.timers.tick(30_000);
      // (The probe answers after a turn of the event loop.)
      for (let i = 0; i < 5; i++) await null;
    }
    assert.equal(out.reloads.length, 6, 'six reloads');
    assert.deepEqual(out.reloads, [42, 42, 42, 42, 42, 42]);
    assert.ok(out.probes.length >= 1);
    assert.deepEqual(out.probes[0], [SRC, 300_000], 'asked past the head kept on the phone');
    assert.equal(out.paused, 0);
    guard.failed(el);
    mock.timers.tick(30_000);
    assert.equal(out.reloads.length, 6, 'no seventh reload');
    assert.equal(out.paused, 1, 'the player pauses');
    assert.deepEqual(out.toasts.at(-1), ['cmd_gui_show_toast', { title: 'Lost the connection', line2: 'Tap play to try again' }]);
    assert.equal(guard.summary().gaveUp, 1);
    player.playing = true;
    assert.equal(guard.resume(), true, 'Play reloads the track where it was');
    assert.equal(out.reloads.at(-1), 42);
  } finally {
    mock.timers.reset();
  }
});

test('a song streamed through the feed is logged as the stream, not the device (its Media Source is a blob URL too)', async () => {
  const { deckSource } = await import('../frontend/music/src/player/playback-log.js');
  const cache = { sourceOf: (u) => u === 'blob:copy' };
  assert.equal(deckSource({ currentSrc: 'blob:media-source', _stream: { feed: {} } }, cache), 'stream', 'the feed: the network');
  assert.equal(deckSource({ currentSrc: 'blob:copy' }, cache), 'offline copy');
  assert.equal(deckSource({ currentSrc: 'blob:file' }, cache), 'device', 'a stored file');
  assert.equal(deckSource({ currentSrc: SRC }, cache), 'stream');
});

test("a stream's stall waits on its request while it is alive, and acts 2 s after it goes idle (the lab's 15 s tunnel)", () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { el, player, out } = setup();
    let clock = 0, link = { busy: true, quietMs: 0 };
    const guard = new StreamGuard(player, { online: () => true, now: () => clock });
    Object.assign(el, { error: null, paused: false, readyState: 2, _stream: { feed: { link: () => link } } });
    guard.pos = 5;
    const tick = (ms) => { for (let t = 0; t < ms; t += 1000) { clock += 1000; if (link.busy) link.quietMs += 1000; mock.timers.tick(1000); } };
    guard.waiting(el);
    // In the lab a dead link 3 s into a song: the reload at 10 s re-sought the file and played 7 s after
    // the link came back; the request under way would have played on as soon as its bytes came.
    tick(20_000);
    assert.deepEqual(out.reloads, [], 'no reload while its request is under way');
    // The request ends with nothing more under way (the feed stuck): 2 s later, a reload where it was.
    link = { busy: false, quietMs: Infinity };
    tick(1000);
    assert.deepEqual(out.reloads, []);
    tick(2000);
    mock.timers.tick(0);
    assert.deepEqual(out.reloads, [5]);
    // A request that hangs (no byte for linkOf's STILL_MS) counts as gone.
    const g2 = setup();
    let c2 = 0;
    const guard2 = new StreamGuard(g2.player, { online: () => true, now: () => c2 });
    Object.assign(g2.el, { error: null, paused: false, readyState: 2, _stream: { feed: { link: () => ({ busy: c2 < STILL_MS, quietMs: c2 }) } } });
    guard2.waiting(g2.el);
    for (let t = 0; t < STILL_MS; t += 1000) { c2 += 1000; mock.timers.tick(1000); }
    assert.deepEqual(g2.out.reloads, []);
    for (let t = 0; t < 2000; t += 1000) { c2 += 1000; mock.timers.tick(1000); }
    mock.timers.tick(0);
    assert.equal(g2.out.reloads.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("a seek on a slow link (6 s of probes) is the link alive: no reload; a dead request is not; one reload per stall, then a wait", async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const SONG = longTone(20);
    let clock = 0, dead = false;
    // A slow link: each request answers after 1.5 s; dead, it never answers.
    const fetch = (url, init) => new Promise((resolve, reject) => {
      if (dead) { init.signal?.addEventListener('abort', () => reject(init.signal.reason)); return; }
      setTimeout(() => {
        const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range), a = Number(m[1]), b = Math.min(Number(m[2]), SONG.length - 1);
        resolve(new Response(SONG.subarray(a, b + 1), { status: 206, headers: { 'Content-Range': `bytes ${a}-${b}/${SONG.length}` } }));
      }, 1500);
    });
    const reader = new TrackReader({ url: () => 'https://old.example.test/a', durationMs: 60_000, bytes: SONG.length }, { fetch, now: () => clock });
    const { el, player, out } = setup();
    const guard = new StreamGuard(player, { online: () => true, now: () => clock });
    Object.assign(el, { error: null, paused: false, readyState: 2, _stream: { feed: { link: () => linkOf([reader], clock) } } });
    const step = async (ms) => { for (let t = 0; t < ms; t += 250) { clock += 250; mock.timers.tick(250); for (let i = 0; i < 20; i++) await null; } };
    const ctrl = new AbortController();
    const first = reader.fill(16 * 1024, () => {}, ctrl.signal);
    await step(2000);
    await first;
    guard.pos = 40;
    guard.waiting(el);
    let seeking = true;
    const seek = reader.seek(reader.origin + 312 + 40 * 48000, ctrl.signal).finally(() => { seeking = false; });
    const t0 = clock;
    while (seeking && clock - t0 < 20_000) await step(250);
    await seek;
    assert.ok(clock - t0 >= 4000, `the seek took ${clock - t0} ms`);
    assert.deepEqual(out.reloads, [], 'no reload while the seek probes the file');
    // Now a request that never answers: STILL_MS (25 s, past the worker's own 24 s for a slow answer) without
    // life, then idle, then one reload.
    dead = true;
    const hung = reader.fill(16 * 1024, () => {}, ctrl.signal).catch(() => {});
    await step(STILL_MS + 1000);
    assert.deepEqual(out.reloads, []);
    await step(3000);
    assert.deepEqual(out.reloads, [40], 'one reload');
    // The reloaded deck waits again at once: no second reload before the gap.
    guard.waiting(el);
    await step(10_000);
    assert.deepEqual(out.reloads, [40], 'one reload per stall: the next waits');
    ctrl.abort();
    await hung;
  } finally {
    mock.timers.reset();
  }
});

test('a song refused for want of a session (401) stops the player and asks for sign-in, instead of reloading again and again', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { el, player, out } = setup();
    let signedOut = 0;
    player.ctx.access = { signedOut: () => { signedOut++; player.playing = false; } };
    el.error = { code: 4, message: 'format' };
    const guard = new StreamGuard(player, { online: () => true, probe: async () => 'signed-out' });
    for (let k = 0; k < 4; k++) {
      guard.failed(el);
      mock.timers.tick(30_000);
      for (let i = 0; i < 5; i++) await null;
    }
    assert.equal(signedOut, 1, 'asked once, when the file answered 401');
    assert.equal(out.reloads.length, 1, 'one reload, then the probe, then none');
  } finally {
    mock.timers.reset();
  }
});

test('the probe tells a 401 apart and treats 416 past a short track head as reachable', async () => {
  const { probeFile } = await import('../frontend/music/src/player/stream-guard.js');
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{}', { status: 401 });
    assert.equal(await probeFile(SRC), 'signed-out');
    globalThis.fetch = async () => new Response('', { status: 416 });
    assert.equal(await probeFile(SRC, 65536), 'answers');
    assert.equal(await probeFile(SRC, 0), 'error');
  } finally {
    globalThis.fetch = real;
  }
});

test('during a seek not landed yet the guard keeps its target, not the element\'s old place; with none pending, the element\'s', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { el, player, out } = setup();
    const on = {};
    Object.assign(el, { error: null, paused: false, seeking: false, readyState: 4, currentTime: 30, addEventListener: (type, f) => { on[type] = f; } });
    const guard = new StreamGuard(player, { online: () => true });
    guard.watch(el);
    on.timeupdate();
    assert.equal(guard.pos, 30, 'no seek pending: where the element is');
    // The player's own seek, fading out before the jump (player.js seek: seekTarget, in ms past the range's start).
    player.track.startMs = 1000;
    player.seekTarget = 90_000;
    on.timeupdate();
    assert.equal(guard.pos, 91, 'the seek\'s target, not the element still at 30 s');
    guard.failed(Object.assign(el, { error: { code: 2, message: 'network' } }));
    mock.timers.tick(30_000);
    assert.deepEqual(out.reloads, [91], 'a reload meanwhile goes where the seek was going');
    player.seekTarget = null;
    delete player.track.startMs;
    // A streamed song's seek past what is buffered: the element stays where it was, no 'seeking' comes.
    el.error = null;
    el._stream = { feed: { seekTo: 120 } };
    on.timeupdate();
    assert.equal(guard.pos, 120);
    on.seeking();
    assert.equal(guard.pos, 120, 'a transient place in \'seeking\' does not win');
    el._stream.feed.seekTo = null;
    el.currentTime = 120.5;
    on.timeupdate();
    assert.equal(guard.pos, 120.5, 'landed: the element again');
  } finally {
    mock.timers.reset();
  }
});

test("a reload's target holds through a 'seeking' that reports another place (iOS Safari, a reloaded source) until the deck plays", () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { el, player, out } = setup();
    const on = {};
    Object.assign(el, { addEventListener: (type, f) => { on[type] = f; } });
    const guard = new StreamGuard(player, { online: () => true });
    guard.watch(el);
    guard.pos = 42;
    guard.failed(el);
    mock.timers.tick(30_000);
    assert.deepEqual(out.reloads, [42]);
    // The reloaded source reports 0 in 'seeking', and has no data yet.
    Object.assign(el, { error: null, paused: false, seeking: true, readyState: 1, currentTime: 0 });
    on.seeking();
    on.timeupdate();
    assert.equal(guard.pos, 42, 'still where the reload was going');
    // It fails again before playing: the next reload goes to the same place, not to 0.
    el.error = { code: 2, message: 'network' };
    guard.failed(el);
    mock.timers.tick(30_000);
    assert.deepEqual(out.reloads, [42, 42]);
    // The deck plays at last: from here, where it is.
    Object.assign(el, { error: null, seeking: false, readyState: 4, currentTime: 42.3 });
    on.timeupdate();
    assert.equal(guard.pos, 42.3);
    el.currentTime = 50;
    on.seeking();
    assert.equal(guard.pos, 50, 'a seek with nothing pending: where the element says');
  } finally {
    mock.timers.reset();
  }
});

test('after the pause for a lost connection, the network back within 10 min plays on by itself; a press or a sleep timer that ran out ends that (2026-12-15)', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const turn = async () => { for (let i = 0; i < 8; i++) await null; };
  /** A player that has given up, its guard asking the file with `answer()`. */
  const gaveUp = async (answer) => {
    const s = setup();
    s.plays = [];
    s.player.play = (by) => { s.plays.push(by); s.player.playing = true; };
    s.guard = new StreamGuard(s.player, { online: () => true, probe: async () => answer() });
    s.guard.pos = 42;
    for (let k = 0; k < 6; k++) { s.guard.failed(s.el); mock.timers.tick(30_000); await turn(); }
    s.guard.failed(s.el);
    assert.equal(s.out.paused, 1, 'given up: paused');
    return s;
  };
  try {
    let answer = 'unreachable';
    const a = await gaveUp(() => answer);
    // Still nothing through: asked every 20 s, nothing plays.
    mock.timers.tick(20_000); await turn();
    assert.deepEqual(a.plays, []);
    // The network back: the next ask plays on, and the toast goes.
    answer = 'answers';
    mock.timers.tick(20_000); await turn();
    assert.deepEqual(a.plays, ['auto']);
    assert.equal(a.guard.summary().autoResumed, 1);
    assert.equal(a.out.toasts.at(-1)[0], 'cmd_gui_close_toast');
    // A press meanwhile (the player's play and pause call cancelAuto): it stays paused.
    const b = await gaveUp(() => 'answers');
    b.guard.cancelAuto();
    mock.timers.tick(60_000); await turn();
    assert.deepEqual(b.plays, []);
    // A sleep timer that ran out meanwhile: it stays paused.
    const c = setup();
    c.player.sleep = { seconds: 60 };
    const plays = [];
    c.player.play = (by) => plays.push(by);
    const guard = new StreamGuard(c.player, { online: () => true, probe: async () => 'unreachable' });
    for (let k = 0; k < 6; k++) { guard.failed(c.el); mock.timers.tick(30_000); await turn(); }
    guard.failed(c.el);
    c.player.sleep = null;
    guard.probe = async () => 'answers';
    mock.timers.tick(20_000); await turn();
    assert.deepEqual(plays, []);
    assert.equal(guard.summary().autoResume, false);
  } finally {
    mock.timers.reset();
  }
});

test('Play pressed while it plays and nothing is heard (the lock screen reads paused): the guard tries now', async () => {
  const { el, guard, out } = setup();
  Object.assign(el, { paused: false, readyState: 1, ended: false });
  guard.attempts = 3;
  assert.equal(guard.kick(), true);
  for (let i = 0; i < 8; i++) await null;
  assert.equal(out.reloads.length, 1, 'reloaded at once, no wait');
  // Sounding: nothing to do.
  Object.assign(el, { error: null, readyState: 4 });
  assert.equal(guard.kick(), false);
});
