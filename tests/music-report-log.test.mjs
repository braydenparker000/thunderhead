// Music's background-play events in the flight recorder (frontend/music/src/player/report-log.js): what the player
// and the playback log tell is written as `music` events the recorder keeps whole (th/report/fields.js drops nothing
// of them), events before the recorder loads wait for it, a burst is cut short and counted, and the events that
// matter most ask the background worker to send at once, at most every ten minutes. Node, with a stand-in recorder.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './fixtures/site-imports.mjs';

await import('../frontend/th/report/fields.js');
const F = /** @type {any} */ (globalThis).thReportFields;
globalThis.document ??= /** @type {any} */ ({ hidden: false, addEventListener() {} });
const { installReportLog, fromPlaybackLog, word } = await import('../frontend/music/src/player/report-log.js');

/** The recorder as report-log.js uses it: what it was asked to keep, and how often to send. */
function recorder() {
  const r = { started: 0, kept: [], sends: 0 };
  return Object.assign(r, { start: () => { r.started++; }, log: async (kind, f) => { r.kept.push({ kind, ...f }); return true; }, sendSoon: () => { r.sends++; } });
}
const turn = async () => { for (let i = 0; i < 5; i++) await null; };
function setup() {
  const rec = recorder(), subs = [], plain = [];
  const ctx = { bus: { subscribe: (b, f) => subs.push([b, f]) }, playbackLog: { log: (type, d) => plain.push([type, d]) } };
  const out = installReportLog(ctx, { load: async () => rec });
  return { ctx, rec, plain, out };
}

test('events before the recorder loads wait for it; each one is kept whole by the recorder', async () => {
  const { ctx, rec } = setup();
  ctx.report('media', { reason: 'pause', by: 'media', state: 1, rs: 4, hidden: true, song: undefined, pos: null });
  await turn();
  assert.equal(rec.started, 1);
  assert.deepEqual(rec.kept, [{ kind: 'music', act: 'media', reason: 'pause', by: 'media', state: 1, rs: 4, hidden: 1 }]);
  for (const e of rec.kept) assert.deepEqual(F.clean(e).dropped, [], 'nothing the recorder would drop');
});

test('the playback log\'s events that tell of background play are written too, and the log keeps its own', async () => {
  const { ctx, rec, plain } = setup();
  await turn();
  ctx.playbackLog.log('gave_up', { after: 6, atMs: 61000 });
  ctx.playbackLog.log('meters', { peak: 1 });
  ctx.playbackLog.log('stream retry', { track: 'a song id', code: 'http 503', attempt: 2 });
  assert.equal(plain.length, 3, 'the diagnostics screen keeps every event');
  assert.deepEqual(rec.kept.map((e) => [e.act, e.reason]), [['give-up', undefined], ['stream-retry', 'http-503']]);
  assert.ok(!JSON.stringify(rec.kept).includes('a song id'), 'never a song\'s id, title or address');
  for (const e of rec.kept) assert.deepEqual(F.clean(e).dropped, []);
});

test('each playback log event maps to a known act, or to none', () => {
  const cases = [
    ['stream fallback', { reason: 'Gave Up' }, false, { act: 'stream-fallback', reason: 'gave-up' }],
    ['auto_resume_off', { why: 'over' }, false, { act: 'auto-resume', reason: 'off-over' }],
    ['error', { kind: 'decode', deck: 1 }, false, { act: 'error', reason: 'media-3', deck: 1 }],
    ['waiting', { deck: 0, at: 12.5 }, true, { act: 'stall', reason: 'waiting', pos: 12500 }],
  ];
  for (const [type, d, playing, want] of cases) {
    const got = fromPlaybackLog(type, d, playing);
    for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${type} ${k}`);
    assert.deepEqual(F.clean({ kind: 'music', ...got }).dropped, [], type);
  }
  assert.equal(fromPlaybackLog('waiting', { deck: 0, at: 1 }, false), null, 'a load\'s own waiting is no stall');
  assert.equal(fromPlaybackLog('stream retry', { attempt: 7 }), null, 'a long run of tries: the first six, then each fifth');
  assert.ok(fromPlaybackLog('stream retry', { attempt: 10 }));
  assert.equal(fromPlaybackLog('long task', { ms: 300 }), null);
  assert.equal(word('NotAllowedError'), 'notallowederror');
  assert.equal(word(''), 'unknown');
});

test('what matters most is sent at once, at most every ten minutes; the rest waits for the page to go', async () => {
  mock.timers.enable({ apis: ['Date'] });
  try {
    const { ctx, rec } = setup();
    await turn();
    ctx.report('state', { state: 2 });
    ctx.report('keeper-off', { reason: 'deck' });
    assert.equal(rec.sends, 0);
    ctx.report('give-up', { attempt: 6 });
    ctx.report('signin-held', { by: 'media' });
    assert.equal(rec.sends, 1);
    mock.timers.tick(10 * 60_000);
    ctx.report('keeper-off', { reason: 'refused' });
    assert.equal(rec.sends, 2);
  } finally { mock.timers.reset(); }
});

test('a burst is cut short and counted, not kept whole', async () => {
  mock.timers.enable({ apis: ['Date'] });
  try {
    const { ctx, rec } = setup();
    await turn();
    for (let i = 0; i < 450; i++) ctx.report('media', { reason: 'seekto' });
    assert.equal(rec.kept.length, 400);
    mock.timers.tick(5 * 60_000);
    ctx.report('state', { state: 2 });
    assert.deepEqual(rec.kept.slice(-2).map((e) => [e.act, e.reason, e.count]), [['snapshot', 'flood', 50], ['state', undefined, undefined]]);
  } finally { mock.timers.reset(); }
});
