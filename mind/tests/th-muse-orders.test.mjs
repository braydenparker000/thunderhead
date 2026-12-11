// th order's two whole orders against the fake Worker (MUSE-PROTOCOL.md, mind/skills/muse.md): the
// songs missing from the playlists as one `muse.order_personal` (words within 4,000 characters, the
// count said when some are left out; nothing placed when none are missing), and the waveform
// backfill as a plain order with a 30-day deadline and a time limit inside it; `--time-limit` on a
// plain order. Synthetic labels only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {missingWords, WAVEFORM_WORDS, WORDS_MAX} from '../cli/lib/muse-orders.mjs';
import {env, startFake, th} from './helpers.mjs';

const withFake = fn => async () => {
  const fake = await startFake();
  try { await fn(fake); } finally { await fake.stop(); }
};
const label = i => `Artist ${i} / Album ${i} / Song number ${i}`;

test('missingWords: the head, one song a line, never past 4,000 characters, the rest counted', () => {
  const few = missingWords({items: [{label: label(1), playlists: 2}], total: 1, playlists: 2});
  assert.equal(few.listed, 1);
  assert.match(few.words, /^Find and upload these songs\./);
  assert.match(few.words, /\n- Artist 1 \/ Album 1 \/ Song number 1$/);
  const many = missingWords({items: Array.from({length: 400}, (_, i) => ({label: label(i), playlists: 1})), total: 400, playlists: 3});
  assert.ok(many.words.length <= WORDS_MAX, `${many.words.length} characters`);
  assert.ok(many.listed > 50 && many.listed < 400);
  assert.match(many.words, new RegExp(`The first ${many.listed} of 400 missing songs`));
  assert.ok(WAVEFORM_WORDS.length <= WORDS_MAX);
});

test('th order missing-songs: one muse.order_personal with the songs; none missing places nothing', withFake(async fake => {
  const e = env(fake);
  const none = await th(['order', 'missing-songs', '--why', 'The owner asked for the missing songs'], e);
  assert.equal(none.code, 0, none.stderr);
  assert.deepEqual(none.json, {placed: false, total: 0, playlists: 0});
  assert.equal([...fake.state.verbs.values()].length, 0);

  fake.state.missing = {items: [{label: label(1), playlists: 3}, {label: label(2), playlists: 1}], total: 2, playlists: 3};
  assert.equal((await th(['order', 'missing-songs'], e)).code, 8, '--why is required');
  const r = await th(['order', 'missing-songs', '--why', 'The owner asked for the missing songs'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.placed, true);
  assert.equal(r.json.listed, 2);
  const verb = fake.state.verbs.get(r.json.order_id).value;
  assert.equal(verb.verb, 'muse.order_personal');
  assert.equal(verb.args.app, 'music');
  assert.equal(verb.args.title, 'Songs missing from the playlists');
  assert.match(verb.args.words, /- Artist 2 \/ Album 2 \/ Song number 2/);
}));

test('th order waveforms: a plain order on the owner\'s word, 30 days, a time limit inside the deadline', withFake(async fake => {
  const e = env(fake);
  assert.equal((await th(['order', 'waveforms'], e)).code, 8, '--from is required');
  const r = await th(['order', 'waveforms', '--from', '01900000-0000-7000-8000-000000000001'], e);
  assert.equal(r.code, 0, r.stderr);
  const o = fake.state.orders.get(r.json.id).value;
  assert.equal(o.kind, 'muse.request');
  assert.equal(o.spec.app, 'music');
  assert.equal(o.spec.words, WAVEFORM_WORDS);
  assert.equal(o.source_message_id, '01900000-0000-7000-8000-000000000001');
  const days = (o.deadline_at - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30, `${days} days`);
  assert.ok(o.time_limit_min * 60_000 < o.deadline_at - Date.now());
}));

test('th order new --time-limit: whole minutes, sent as time_limit_min', withFake(async fake => {
  const e = env(fake);
  const r = await th(['order', 'new', '--words', 'Make a short catalog of three feeds.', '--time-limit', '90'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.state.orders.get(r.json.id).value.time_limit_min, 90);
  assert.equal((await th(['order', 'new', '--words', 'x', '--time-limit', '1.5'], e)).code, 8);
}));
