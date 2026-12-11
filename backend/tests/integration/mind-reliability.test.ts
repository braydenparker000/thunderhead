// Knowing why a reply hasn't come, and no dead ends (owner, 2026-12-11; RUNTIME.md §4.4–4.5, §9,
// §11): the presence says why, when it tries again and which try; an API error is told apart from
// the usage limit; a wait the Worker chose itself is at most 30 minutes while a message waits; the
// chat's line is amended whenever its time changes; a `limited` report lets the lease go; a busy
// session is told a message waits and gives way after 15 minutes; and the 15-minute tick wakes the
// mind for a message nothing else will.
import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BriefResponse, LiveWaitResponse, Message, MindPresence } from '../../../shared/contract/api';
import * as wake from '../../src/areas/mind/wake';
import { uuidv7 } from '../../src/lib/ids';
import { HOUR, MINUTE } from '../../src/lib/time';
import { commit, type Writer } from '../../src/objects/commit';
import type { Core } from '../../src/objects/core';
import { api, apiJson, core, coreSql, makeAgent, setupOwner } from '../helpers';

let D = '';
let C = '';
const as = (session: string) => ({ token: C, headers: { 'TH-Session': session } });
const say = async (body: string) =>
  (await apiJson<Message>('PUT', `/v1/messages/${uuidv7()}`, { token: D, body: { body } })).body;
const claim = async (session: string) =>
  apiJson<BriefResponse & { error?: { code: string } }>('POST', '/v1/mind/brief', {
    ...as(session),
    body: { claim: true, session_id: session, role: 'chat', constitution_sha256: 'none', th_version: '0.1.0' },
  });
const status = (session: string, body: object) => api('POST', '/v1/mind/status', { ...as(session), body });
const stub = () => core() as unknown as DurableObjectStub<Core>;
const dbOf = (o: Core) => (o as unknown as { db: Writer['db'] }).db;
const inCore = <T>(fn: (w: Writer) => T) =>
  runInDurableObject(stub(), (o: Core, state) => commit(state.storage, dbOf(o), fn).value);
const setting = async <T>(key: string) => {
  const [r] = await coreSql<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', key);
  return (r ? JSON.parse(r.value_json) : undefined) as T;
};
const putSetting = (key: string, value: unknown) =>
  coreSql(
    "INSERT OR REPLACE INTO settings (key, value_json, updated_at, actor) VALUES (?, ?, 0, 'worker')",
    key,
    JSON.stringify(value),
  );
const presence = () => setting<MindPresence>('mind.status');
const lines = () =>
  coreSql<{ id: string; body: string }>(
    "SELECT id, body FROM messages WHERE author = 'system' AND json_extract(meta_json, '$.line') = 'not_waking' ORDER BY seq",
  );

beforeAll(async () => {
  D = (await setupOwner()).token;
  C = await makeAgent(D, 'mind:chat');
});

beforeEach(async () => {
  await coreSql("UPDATE messages SET answered_at = 1 WHERE author = 'owner' AND answered_at IS NULL");
  await coreSql("DELETE FROM messages WHERE author = 'system'");
  await coreSql('DELETE FROM leases');
  await coreSql('DELETE FROM wakes');
  await coreSql("DELETE FROM settings WHERE key IN ('mind.backoff', 'mind.held', 'mind.status', 'mind.limit_hits')");
});

describe("why a reply hasn't come", () => {
  it('a usage limit mid-chat: the presence says usage, the time and the try; the lease is let go', async () => {
    const m = await say('What did we plan for Sunday?');
    const c = await claim('cse_rel_one');
    expect(c.body.waiting).toContain(m.id);
    await status('cse_rel_one', { state: 'working', ack: c.body.waiting });
    const reset = Date.now() + 2 * HOUR;
    const r = await status('cse_rel_one', { state: 'limited', error: 'rate_limit', resets_at: reset });
    expect(r.status).toBe(204);
    expect(await presence()).toMatchObject({ state: 'limited', why: 'usage', retry_at: reset, attempt: 2 });
    // The session's hold is gone, so the wake at the backoff's end can come.
    expect(await coreSql('SELECT session_id FROM leases')).toHaveLength(0);
    expect((await lines())[0].body).toContain("The mind hit your plan's usage limit");
  });

  it('another API error is told as an error, never as the usage limit, and is not counted as a hit', async () => {
    await say('Is the market open?');
    await inCore((w) => wake.limited(w, 'overloaded'));
    const p = await presence();
    expect(p).toMatchObject({ state: 'limited', why: 'error' });
    expect(p.retry_at).toBeLessThanOrEqual(Date.now() + 5 * MINUTE + 1000);
    const [line] = await lines();
    expect(line.body).toContain('service error (not a usage limit)');
    expect(line.body).not.toContain('usage limit.');
    expect((await setting<number[]>('mind.limit_hits')) ?? []).toHaveLength(0);
  });

  it('the chat line is amended in place whenever the time changes, never left stale', async () => {
    await say('Can you check the bus times?');
    await inCore((w) => wake.limited(w, 'overloaded'));
    const [first] = await lines();
    await inCore((w) => wake.limited(w, 'rate_limit', Date.now() + 3 * HOUR));
    const after = await lines();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(first.id);
    expect(after[0].body).not.toBe(first.body);
    expect(after[0].body).toContain('when the limit resets at');
  });
});

describe('no dead ends', () => {
  it('without a reset time the wait is at most 30 minutes while a message waits', async () => {
    await putSetting('mind.backoff', { until: 0, step: 3 });
    await say('Where did I park?');
    await inCore((w) => wake.limited(w, 'rate_limit')); // step 3: 120 minutes, but a message waits
    const b = await setting<{ until: number }>('mind.backoff');
    expect(b.until).toBeLessThanOrEqual(Date.now() + wake.WAIT_CAP_MS);
    expect(b.until).toBeGreaterThan(Date.now() + wake.WAIT_CAP_MS - MINUTE);
  });

  it('a long backoff set while nothing waited is cut to 30 minutes when a message comes', async () => {
    await putSetting('mind.backoff', { until: Date.now() + 2 * HOUR, step: 3, why: 'unclaimed' });
    await say('Is the pharmacy open late?');
    expect(await inCore((w) => wake.maybeWake(w, 'message', true, 'UTC'))).toBeNull();
    const b = await setting<{ until: number }>('mind.backoff');
    expect(b.until).toBeLessThanOrEqual(Date.now() + wake.WAIT_CAP_MS);
    expect(await presence()).toMatchObject({ state: 'limited', why: 'unclaimed', retry_at: b.until });
  });

  it('a 429 without a reset time holds for at most 30 minutes, said as refused', async () => {
    await say('What time is choir?');
    const f = await inCore((w) => wake.maybeWake(w, 'message', true, 'UTC'));
    await inCore((w) => wake.fired(w, f?.id ?? '', { status: 429, session_id: null, error: 'http_429' }));
    const b = await setting<{ until: number }>('mind.backoff');
    expect(b.until).toBeLessThanOrEqual(Date.now() + wake.WAIT_CAP_MS);
    expect(await presence()).toMatchObject({ state: 'limited', why: 'refused', attempt: 2 });
  });

  it('the 15-minute tick wakes the mind for a message waiting over 30 minutes with nothing on its way', async () => {
    const m = await say('Did the parcel come?');
    expect(await inCore((w) => wake.lateWake(w, true, 30 * MINUTE, 'UTC'))).toBeNull(); // not late yet
    await coreSql('UPDATE messages SET created_at = created_at - ? WHERE id = ?', 31 * MINUTE, m.id);
    expect(await inCore((w) => wake.lateWake(w, false, 30 * MINUTE, 'UTC'))).toBeNull(); // no routine
    expect(await inCore((w) => wake.lateWake(w, true, 30 * MINUTE, 'UTC'))).not.toBeNull();
    // One on its way: no second.
    expect(await inCore((w) => wake.lateWake(w, true, 30 * MINUTE, 'UTC'))).toBeNull();
  });
});

describe('a busy session', () => {
  it('is told a message waits, and after 15 minutes a fresh session may take over', async () => {
    await say('First, the plan for today.');
    const c = await claim('cse_busy_old');
    await status('cse_busy_old', { state: 'working', ack: c.body.waiting });
    const m = await say('And one more thing while you work.');
    // Not handed out: the session is in a long turn, not listening.
    const told = await status('cse_busy_old', { state: 'working', note: 'still on the plan' });
    expect(told.headers.get('TH-Waiting')).toBe('1');
    expect(await inCore((w) => wake.onAlarm(w, true, 'UTC'))).toEqual([]); // not 15 minutes yet
    const due = await runInDurableObject(stub(), (o: Core) => wake.nextAlarmAt(dbOf(o)));
    expect(due).not.toBeNull();
    await coreSql('UPDATE messages SET created_at = created_at - ? WHERE id = ?', wake.TAKEOVER_MS + 1000, m.id);
    await coreSql('UPDATE wakes SET at = at - ?', 2 * HOUR);
    const fires = await inCore((w) => wake.onAlarm(w, true, 'UTC'));
    expect(fires).toHaveLength(1);
    const [w] = await coreSql<{ reason: string; status: string }>(
      "SELECT reason, status FROM wakes WHERE status = 'fired'",
    );
    expect(w.reason).toBe('takeover');
    // The alarm doesn't hand the takeover's wake to the busy session, and no second goes out.
    expect(await inCore((w2) => wake.onAlarm(w2, true, 'UTC'))).toEqual([]);
    expect((await coreSql<{ status: string }>("SELECT status FROM wakes WHERE reason = 'takeover'"))[0].status).toBe(
      'fired',
    );
    // The fresh session claims over the live lease and gets the message.
    const fresh = await claim('cse_busy_new');
    expect(fresh.status).toBe(200);
    expect(fresh.body.waiting).toContain(m.id);
    const [lease] = await coreSql<{ session_id: string }>('SELECT session_id FROM leases');
    expect(lease.session_id).toBe('cse_busy_new');
    // The busy one's reports change nothing the phone sees now.
    await status('cse_busy_new', { state: 'working', note: 'on the new one', ack: fresh.body.waiting });
    await status('cse_busy_old', { state: 'listening' });
    expect(await presence()).toMatchObject({ state: 'working', note: 'on the new one' });
  });

  // A takeover wake for `session`, which holds the lease and left message `id` untaken 15 minutes.
  async function takeoverFor(session: string, id: string) {
    await coreSql('UPDATE messages SET created_at = created_at - ? WHERE id = ?', wake.TAKEOVER_MS + 1000, id);
    await coreSql('UPDATE wakes SET at = at - ?', 2 * HOUR);
    expect(await inCore((w) => wake.onAlarm(w, true, 'UTC'))).toHaveLength(1);
    await status(session, { state: 'working', note: 'still busy' }); // the lease stays live
  }
  const acked = async (id: string) =>
    (await coreSql<{ acked_at: number | null }>('SELECT acked_at FROM messages WHERE id = ?', id))[0].acked_at;

  it('a session that was taken over acknowledges nothing; the one that took over does', async () => {
    await say('Start on the list.');
    const c = await claim('cse_ack_old');
    await status('cse_ack_old', { state: 'working', ack: c.body.waiting });
    const m = await say('Also this.');
    await takeoverFor('cse_ack_old', m.id);
    const fresh = await claim('cse_ack_new');
    expect(fresh.status).toBe(200);
    expect(fresh.body.waiting).toContain(m.id);
    // The old session names the message it never had: nothing is acknowledged for it.
    await status('cse_ack_old', { state: 'working', ack: [m.id] });
    expect(await acked(m.id)).toBeNull();
    await status('cse_ack_new', { state: 'working', ack: [m.id] });
    expect(await acked(m.id)).not.toBeNull();
  });

  it('a takeover wake no longer ends the busy session once it took the message: the claim is refused', async () => {
    await say('Start on the plan.');
    const c = await claim('cse_late_old');
    await status('cse_late_old', { state: 'working', ack: c.body.waiting });
    const { body: start } = await apiJson<LiveWaitResponse>(
      'GET',
      '/v1/live/wait?after=0&timeout=1',
      as('cse_late_old'),
    );
    const m = await say('One more thing.');
    await takeoverFor('cse_late_old', m.id);
    // The busy session takes the message after all, before the fresh one claims.
    const { body } = await apiJson<LiveWaitResponse>(
      'GET',
      `/v1/live/wait?after=${start.seq}&timeout=1`,
      as('cse_late_old'),
    );
    expect(body.messages.map((x) => x.id)).toContain(m.id);
    const fresh = await claim('cse_late_new');
    expect(fresh.status).toBe(409);
    expect(fresh.body.error?.code).toBe('already_live');
    const [lease] = await coreSql<{ session_id: string }>('SELECT session_id FROM leases');
    expect(lease.session_id).toBe('cse_late_old');
    const [old] = await coreSql<{ ended_at: number | null }>(
      'SELECT ended_at FROM mind_sessions WHERE session_id = ?',
      'cse_late_old',
    );
    expect(old.ended_at).toBeNull();
    // The alarm settles the takeover's wake to the busy session: no retry, no give-up.
    expect(await inCore((w) => wake.onAlarm(w, true, 'UTC'))).toEqual([]);
    const [tw] = await coreSql<{ status: string; session_id: string }>(
      "SELECT status, session_id FROM wakes WHERE reason = 'takeover'",
    );
    expect(tw).toEqual({ status: 'claimed', session_id: 'cse_late_old' });
  });

  it('without a takeover wake a second session is still refused while the lease is live', async () => {
    await say('Hello again.');
    expect((await claim('cse_busy_a')).status).toBe(200);
    const second = await claim('cse_busy_b');
    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('already_live');
  });

  it('a take that hands a message out tells the phone (a message change), so it shows it was taken', async () => {
    const c = await claim('cse_take_one');
    const { body: start } = await apiJson<LiveWaitResponse>(
      'GET',
      '/v1/live/wait?after=0&timeout=1',
      as('cse_take_one'),
    );
    await status('cse_take_one', { state: 'listening', ack: c.body.waiting });
    const m = await say('Is it raining at home?');
    const { body } = await apiJson<LiveWaitResponse>(
      'GET',
      `/v1/live/wait?after=${start.seq}&timeout=1`,
      as('cse_take_one'),
    );
    expect(body.messages.map((x) => x.id)).toContain(m.id);
    const changes = await coreSql<{ ref: string }>(
      "SELECT ref FROM changes WHERE kind = 'message' AND ref = ?",
      `msg:${m.id}`,
    );
    expect(changes.length).toBeGreaterThanOrEqual(2); // its post, and its hand-out
  });
});
