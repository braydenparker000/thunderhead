// The bounded Stop hook (RUNTIME.md §6.2, check HK-2) and the StopFailure hook (§6.3, HK-3). Allow: closed mark, stop,
// day closed, limited, pending unreachable, 3 blocks, a listener running (th wait or th listen), past the cut-off.
// Block: an unanswered owner message, or no listener.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {env, hook, startFake, th} from './helpers.mjs';

const WAIT = [{id: 't1', type: 'shell', status: 'running', description: 'listen', command: 'th wait'}];
const input = (extra = {}) => ({hook_event_name: 'Stop', session_id: 'sess-1', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], ...extra});
const decision = r => (r.stdout.trim() ? JSON.parse(r.stdout) : null);

const withFake = (options, fn) => async () => {
  const fake = await startFake(options);
  try { await fn(fake); } finally { await fake.stop(); }
};

test('an unanswered owner message blocks, at most 3 times per session; the 4th stop is allowed', withFake({}, async fake => {
  const m = fake.addOwnerMessage('did the deploy finish?');
  const e = env(fake);
  for (let i = 1; i <= 3; i++) {
    const r = await hook('stop', input({background_tasks: WAIT, stop_hook_active: i > 1}), e);
    assert.equal(r.code, 0);
    assert.deepEqual(decision(r), {decision: 'block', reason: `Owner message ${m.id} is unanswered. Answer it: th reply.`});
  }
  const fourth = await hook('stop', input({background_tasks: WAIT, stop_hook_active: true}), e);
  assert.equal(fourth.code, 0);
  assert.equal(decision(fourth), null);
  const otherSession = await hook('stop', input({session_id: 'sess-2', background_tasks: WAIT}), e);
  assert.equal(decision(otherSession)?.decision, 'block', 'the count is per session');
}));

test('blocks are counted in a row: an allowed stop resets the count', withFake({}, async fake => {
  const e = env(fake);
  const m = fake.addOwnerMessage('one');
  for (let i = 1; i <= 2; i++) assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e))?.decision, 'block');
  await th(['say', 'today', '--reply-to', m.id, 'done'], e);
  assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e)), null, 'answered: allowed, count back to 0');
  const n = fake.addOwnerMessage('two');
  for (let i = 1; i <= 3; i++) assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e))?.decision, 'block', `block ${i} after the reset`);
  assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e)), null, 'the 4th in a row is allowed');
  assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e))?.decision, 'block', `${n.id} still waits: a new run of blocks`);
}));

test('no listener blocks; a running th wait or th listen (th or th.mjs) allows; no task list means no listener block', withFake({}, async fake => {
  const e = env(fake);
  const none = await hook('stop', input(), e);
  assert.equal(decision(none).decision, 'block');
  assert.equal(decision(none).reason, 'No listener is running. Run th listen, or th wait in the background.');
  assert.equal(decision(await hook('stop', input({background_tasks: WAIT}), e)), null);
  const viaNode = [{id: 't2', type: 'shell', status: 'running', command: 'node mind/cli/th.mjs wait'}];
  assert.equal(decision(await hook('stop', input({background_tasks: viaNode}), e)), null);
  const listening = [{id: 't3', type: 'shell', status: 'running', command: 'th listen'}];
  assert.equal(decision(await hook('stop', input({background_tasks: listening}), e)), null);
  const finished = [{...WAIT[0], status: 'completed'}];
  assert.equal(decision(await hook('stop', input({background_tasks: finished}), e)).decision, 'block');
  assert.equal(decision(await hook('stop', input({background_tasks: undefined}), e)), null);
}));

test('the closed mark (th listen, th reply or th wait closed the session) allows, even with no listener', withFake({minuteMs: 20, cutoffMin: 1}, async fake => {
  const e = {...env(fake), TH_MINUTE_MS: '20'};
  await th(['brief', '--claim'], e);
  assert.equal((await th(['listen', '--minutes', '0.2'], e)).code, 12);
  fake.addOwnerMessage('arrived after the close');
  assert.equal(decision(await hook('stop', input(), e)), null);
}));

test('stop_hook_active with nothing pending and a wait running → allowed', withFake({}, async fake => {
  assert.equal(decision(await hook('stop', input({stop_hook_active: true, background_tasks: WAIT}), env(fake))), null);
}));

test('always allowed: Stop tapped, day closed, usage limited, role ≠ chat, Worker down; TH_ROLE unset prints nothing', async () => {
  for (const setup of [f => f.tapStop(), f => f.closeDay(), f => { f.options.limited = true; }]) {
    const fake = await startFake();
    try {
      fake.addOwnerMessage('unanswered');
      setup(fake);
      assert.equal(decision(await hook('stop', input(), env(fake))), null);
    } finally { await fake.stop(); }
  }
  const fake = await startFake();
  try {
    fake.addOwnerMessage('unanswered');
    assert.equal(decision(await hook('stop', input(), env(fake, {TH_ROLE: 'night'}))), null);
    assert.equal(decision(await hook('stop', input(), env(fake, {TH_ROLE: 'reflex'}))), null);
    const unset = await hook('stop', input(), env(fake, {TH_ROLE: undefined}));
    assert.deepEqual([unset.code, unset.stdout, unset.stderr], [0, '', '']);
  } finally { await fake.stop(); }
  assert.equal(decision(await hook('stop', input(), env(null))), null);
});

test('idle cutoff from th pending: past it → no listener needed, no session note needed; an unanswered message still blocks', async () => {
  const fake = await startFake({pendingExtra: {idle_min: 130}});
  try {
    const e = env(fake);
    assert.equal(decision(await hook('stop', input(), e)), null, 'past the cutoff: no listener needed, no note');
    fake.addOwnerMessage('one more thing');
    assert.equal(decision(await hook('stop', input(), e)).decision, 'block', 'still must answer');
  } finally { await fake.stop(); }
  for (const [lean, expected] of [[false, 'block'], [true, undefined]]) {
    const f = await startFake({lean, pendingExtra: {idle_min: 45}});
    try {
      assert.equal((await th(['pending'], env(f))).json.idle_cutoff_min, lean ? 30 : 120);
      assert.equal(decision(await hook('stop', input(), env(f)))?.decision, expected, `lean=${lean}: 45 min idle`);
    } finally { await f.stop(); }
  }
  const prewarm = await startFake();
  try {
    prewarm.fireWake('chat', 'prewarm');
    const e = env(prewarm);
    await th(['brief', '--claim'], e);
    assert.equal((await th(['pending'], e)).json.idle_cutoff_min, 10, 'a pre-warm with no message yet');
  } finally { await prewarm.stop(); }
});

test('StopFailure reports th status limited and the Stop hook then allows', withFake({}, async fake => {
  const e = env(fake);
  const r = await hook('stop-failure', {hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 Too Many Requests'}, e);
  assert.equal(r.code, 0);
  assert.deepEqual({state: fake.state.statuses.at(-1).state, error: fake.state.statuses.at(-1).error}, {state: 'limited', error: 'rate_limit'});
  fake.addOwnerMessage('unanswered');
  assert.equal(decision(await hook('stop', input(), e)), null);
  const odd = await hook('stop-failure', {error: 'weird; rm -rf /'}, env(fake));
  assert.equal(odd.code, 0);
  assert.equal(fake.state.statuses.at(-1).error, 'unknown');
  const before = fake.state.requests.length;
  const unset = await hook('stop-failure', {error: 'rate_limit'}, env(fake, {TH_ROLE: undefined}));
  assert.deepEqual([unset.code, unset.stdout, fake.state.requests.length], [0, '', before], 'TH_ROLE unset: nothing at all');
}));

test('StopFailure passes the limit\'s reset time when the error gives one, and nothing it cannot read', withFake({}, async fake => {
  const e = env(fake);
  const at = Math.floor(Date.now() / 1000) + 2 * 3600;
  await hook('stop-failure', {error: 'rate_limit', error_details: `Claude usage limit reached|${at}`}, e);
  assert.equal(fake.state.statuses.at(-1).resets_at, at * 1000);
  await hook('stop-failure', {error: 'rate_limit', error_details: '429 Too Many Requests'}, e);
  assert.equal(fake.state.statuses.at(-1).resets_at, undefined);
}));

test('a usage-limit mark lasts until its reset time when it has one, else 6 hours; another error 5 minutes', withFake({}, async fake => {
  const {mkdirSync, writeFileSync} = await import('node:fs');
  const {join} = await import('node:path');
  const e = env(fake);
  fake.addOwnerMessage('unanswered');
  const mark = value => {
    mkdirSync(join(e.TMPDIR, 'th', 'state'), {recursive: true});
    writeFileSync(join(e.TMPDIR, 'th', 'state', 'limited.json'), JSON.stringify(value));
  };
  const allowed = async () => decision(await hook('stop', input(), e)) === null;
  const now = Date.now();
  mark({error: 'rate_limit', at: now - 7 * 3_600_000, until: now + 3_600_000});
  assert.equal(await allowed(), true, 'past 6 h, still before its reset time');
  mark({error: 'rate_limit', at: now - 60_000, until: now - 1_000});
  assert.equal(await allowed(), false, 'its reset time has passed');
  mark({error: 'rate_limit', at: now - 3_600_000});
  assert.equal(await allowed(), true, 'no reset time: 6 hours');
  mark({error: 'rate_limit', at: now - 7 * 3_600_000});
  assert.equal(await allowed(), false, 'no reset time, past 6 hours');
  mark({error: 'overloaded', at: now - 10 * 60_000, until: now + 3_600_000});
  assert.equal(await allowed(), false, 'another error: 5 minutes, whatever it says');
}));

test('resetAt reads an epoch, an ISO time and a clock time with its zone, only within 7 days', async () => {
  const {resetAt} = await import('../hooks/lib/reset.mjs');
  const now = Date.UTC(2026, 10, 22, 10, 0);
  assert.equal(resetAt('limit reached|1795438800', now), 1795438800000 > now + 7 * 86_400_000 ? null : 1795438800000);
  assert.equal(resetAt('resets 2026-11-22T15:40:00Z', now), Date.UTC(2026, 10, 22, 15, 40));
  assert.equal(resetAt("You've hit your limit · resets 3pm (UTC)", now), Date.UTC(2026, 10, 22, 15, 0));
  assert.equal(resetAt('resets at 9:30 (Europe/Lisbon)', now), Date.UTC(2026, 10, 23, 9, 30)); // Lisbon is UTC in winter; 9:30 has passed
  assert.equal(resetAt('resets 3pm (America/New_York)', now), Date.UTC(2026, 10, 22, 20, 0));
  assert.equal(resetAt('resets 2027-03-01T00:00:00Z', now), null, 'past a week');
  assert.equal(resetAt('429 Too Many Requests', now), null);
});
