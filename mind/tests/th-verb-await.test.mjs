// th verb --await (API.md §11.11): a phone verb is only queued when `th verb` answers (pending), so
// "made" can't be said yet. With --await, th follows it (GET /v1/verbs/:id) until the phone has
// answered, at most 2 minutes, and prints what it saw: done, failed (<code>), expired, or still
// queued for your phone. A Worker-side verb is done at once and read no more. Synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {awaited, STILL_QUEUED} from '../cli/lib/act.mjs';
import {env, startFake, th} from './helpers.mjs';

const withFake = fn => async () => {
  const fake = await startFake();
  try { await fn(fake); } finally { await fake.stop(); delete fake.onVerbRead; }
};
const MIX = JSON.stringify({name: 'Evening Example', refs: ['music:r2_native_' + '1'.padStart(64, '0')]});
const WHY = 'A playlist the owner asked for';
const reads = fake => fake.state.requests.filter(r => r.method === 'GET' && /^\/v1\/verbs\/[^/]+$/.test(r.path)).length;
const quick = fake => env(fake, {TH_AWAIT_POLL_MS: '20', TH_AWAIT_MS: '2000'});

test('awaited: only a done verb reads as done', () => {
  assert.equal(awaited({status: 'done'}), 'done');
  assert.equal(awaited({status: 'failed', error: {code: 'owner_edited'}}), 'failed (owner_edited)');
  assert.equal(awaited({status: 'failed', error: null}), 'failed (failed)');
  assert.equal(awaited({status: 'expired'}), 'expired');
  assert.equal(awaited({status: 'pending'}), STILL_QUEUED);
  assert.equal(awaited({status: 'claimed'}), STILL_QUEUED);
  assert.equal(STILL_QUEUED, 'still queued for your phone');
});

test('without --await th verb answers at once with the queued status, and reads nothing back', withFake(async fake => {
  const r = await th(['verb', 'music.create_playlist', MIX, '--why', WHY], quick(fake));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.status, 'pending');
  assert.equal(r.json.awaited, undefined);
  assert.equal(reads(fake), 0);
}));

test('--await follows the phone verb until it is done, with its result', withFake(async fake => {
  let n = 0;
  fake.onVerbRead = v => { if (++n === 3) Object.assign(v, {status: 'done', result: {list_id: 'th0123456789abcdef', tracks: 1}}); };
  const r = await th(['verb', 'music.create_playlist', MIX, '--why', WHY, '--await'], quick(fake));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.awaited, 'done');
  assert.equal(r.json.status, 'done');
  assert.deepEqual(r.json.result, {list_id: 'th0123456789abcdef', tracks: 1});
  assert.equal(r.json.error, null);
  assert.equal(reads(fake), 3);
}));

test('--await names a failure, and says still queued when the phone does not answer in time', withFake(async fake => {
  fake.onVerbRead = v => Object.assign(v, {status: 'failed', error: {code: 'owner_edited'}});
  const failed = await th(['verb', 'music.create_playlist', MIX, '--why', WHY, '--await'], quick(fake));
  assert.equal(failed.code, 0, failed.stderr);
  assert.equal(failed.json.awaited, 'failed (owner_edited)');
  delete fake.onVerbRead;
  const started = Date.now();
  const waiting = await th(['verb', 'music.create_playlist', JSON.stringify({name: 'Another Example', refs: []}), '--why', WHY, '--await'],
    env(fake, {TH_AWAIT_POLL_MS: '50', TH_AWAIT_MS: '300'}));
  assert.equal(waiting.code, 0, waiting.stderr);
  assert.equal(waiting.json.awaited, 'still queued for your phone');
  assert.equal(waiting.json.status, 'pending');
  assert.ok(Date.now() - started < 5_000, 'bounded');
  assert.ok(reads(fake) >= 2);
}));

test('--await on a Worker-side verb reads nothing back; with --at it is refused before the network', withFake(async fake => {
  const before = fake.state.requests.length;
  const later = await th(['verb', 'music.create_playlist', MIX, '--why', WHY, '--await', '--at', '+2h'], quick(fake));
  assert.equal(later.code, 8);
  assert.match(later.stderr, /--await follows a verb that runs now/);
  assert.equal(fake.state.requests.length, before);
  // A watch is Worker-side in the fake: done at once, so nothing to follow.
  const done = await th(['verb', 'watch.set', JSON.stringify({kind: 'at', why: 'Check the example later today', at: Date.now() + 3_600_000}),
    '--why', 'Check the example later today', '--await'], quick(fake));
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.awaited, 'done');
  assert.equal(reads(fake), 0);
}));
