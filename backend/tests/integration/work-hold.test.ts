// Muse on several orders at once (MUSE-PROTOCOL.md §2–§4, owner 2026-12-11): it holds up to three,
// a claim past that answers the oldest it holds with the list, and the fourth waits with its place
// in the queue, which an `@muse` behind others says. A result after the lease lapsed still counts
// while nobody took the order again. A claim's time limit ends it with a line; two hours in, one
// line says Muse is still on it, once. An order that ends wakes `th wait` with `work.done`.
import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LiveWaitResponse, TodayResponse } from '../../../shared/contract/api';
import type { WorkClaim, WorkOrder } from '../../../shared/contract/work.ts';
import { forgetPolls } from '../../src/areas/work/poll';
import { uuidv7 } from '../../src/lib/ids';
import { HOUR, MINUTE } from '../../src/lib/time';
import type { Core } from '../../src/objects/core';
import { api, apiJson, core, coreSql, makeAgent } from '../helpers';
import { as, CHAT_SESSION, type Principals, principals } from '../memory-helpers';

let p: Principals;
let M = '';
const stub = () => core() as unknown as DurableObjectStub<Core>;
const watch = (now = Date.now()) => runInDurableObject(stub(), (o: Core) => o.tick(now));
const place = async (title: string, extra: object = {}) => {
  const id = uuidv7();
  const body = {
    kind: 'muse.request',
    title,
    spec: { v: 1, words: `${title}: three invented things.`, app: 'music' },
    deadline_at: Date.now() + 6 * HOUR,
    ...extra,
  };
  const r = await apiJson<WorkOrder>('PUT', `/v1/work/orders/${id}`, { ...as(p.C, CHAT_SESSION), body });
  expect(r.status).toBe(201);
  return id;
};
const claim = async () => {
  forgetPolls();
  return apiJson<WorkClaim>('POST', '/v1/work/claim', { token: M, body: {} });
};
const order = async (id: string) => (await apiJson<WorkOrder>('GET', `/v1/work/orders/${id}`, { token: p.D })).body;
const RESULT = { added: { songs: 3 }, ids: [], note: '' };
const finish = (id: string) => api('PUT', `/v1/work/orders/${id}/result`, { token: M, body: { result: RESULT } });
const lines = async (id: string) =>
  (await apiJson<TodayResponse>('GET', '/v1/threads/today', { token: p.D })).body.messages
    .filter((m) => (m.meta as { work?: { id: string } } | null)?.work?.id === id)
    .map((m) => m.body);

beforeAll(async () => {
  p = await principals();
  M = await makeAgent(p.D, 'muse');
  await api('PATCH', '/v1/settings', { token: p.D, body: { 'mind.permit.muse': 'tell' } });
});
// Each case starts with nothing open.
beforeEach(async () => {
  await coreSql("UPDATE work_orders SET status = 'cancelled' WHERE status IN ('queued', 'claimed')");
  await watch();
});

describe('several at once', () => {
  it('holds up to three; the fourth waits with its place; a finished one makes room', async () => {
    const ids = [await place('First'), await place('Second'), await place('Third'), await place('Fourth')];
    expect((await order(ids[3])).queue_position).toBe(4);
    for (let n = 0; n < 3; n++) {
      const c = (await claim()).body;
      expect([c.order.id, c.new, c.held.length]).toEqual([ids[n], true, n + 1]);
    }
    const full = (await claim()).body;
    expect([full.order.id, full.new, full.held.map((o) => o.id)]).toEqual([ids[0], false, ids.slice(0, 3)]);
    expect(await order(ids[3])).toMatchObject({ status: 'queued', queue_position: 1 });
    expect((await finish(ids[1])).status).toBe(200);
    const next = (await claim()).body;
    expect([next.order.id, next.new, next.held.map((o) => o.id)]).toEqual([ids[3], true, [ids[0], ids[2], ids[3]]]);
  });

  it('an @muse behind other orders says its place in the queue', async () => {
    await place('Waiting first');
    const msg = uuidv7();
    await api('PUT', `/v1/messages/${msg}`, {
      token: p.D,
      body: { body: '@muse find three invented tabs', mention: 'muse' },
    });
    const o = (
      await apiJson<{ items: WorkOrder[] }>('GET', '/v1/work/orders?status=all&limit=50', { token: p.D })
    ).body.items.find((x) => x.message_id === msg) as WorkOrder;
    expect(await lines(o.id)).toEqual(["Asked Muse: one order is ahead of it. I'll tell you when it lands."]);
  });
});

describe('late, slow and out of time', () => {
  it('a result after the lease lapsed still counts while nobody took it again', async () => {
    const id = await place('Lapsing');
    await claim();
    await watch(Date.now() + 31 * MINUTE);
    expect(await order(id)).toMatchObject({ status: 'queued', attempts: 1 });
    expect((await finish(id)).status).toBe(200);
    expect(await order(id)).toMatchObject({ status: 'done', result_valid: true });
    const notes = await coreSql<{ what: string }>('SELECT what FROM ledger WHERE ref = ? ORDER BY seq', `work:${id}`);
    expect(notes.at(-1)?.what).toMatch(/a late result/);
  });

  it('two hours in, one line says so; past its time limit the order ends with a line', async () => {
    const id = await place('Slow', { time_limit_min: 180 });
    expect((await order(id)).time_limit_ms).toBe(180 * MINUTE);
    await claim();
    const back = (ms: number) => coreSql('UPDATE work_orders SET claimed_at = ? WHERE id = ?', Date.now() - ms, id);
    await back(2 * HOUR + MINUTE);
    await watch();
    await watch();
    expect((await lines(id)).filter((l) => l.endsWith('Muse has been on this 2 hours.'))).toHaveLength(1);
    await back(3 * HOUR + MINUTE);
    await watch();
    expect(await order(id)).toMatchObject({ status: 'expired', state: 'failed' });
    expect((await lines(id)).at(-1)).toBe('“Slow”: Muse ran out of time on it.');
    // Out of the range: under 10 minutes, or past the deadline.
    const short = await api('PUT', `/v1/work/orders/${uuidv7()}`, {
      ...as(p.C, CHAT_SESSION),
      body: {
        kind: 'muse.request',
        title: 'Short',
        spec: { v: 1, words: 'x' },
        deadline_at: Date.now() + HOUR,
        time_limit_min: 5,
      },
    });
    expect(short.status).toBe(422);
    const long = await api('PUT', `/v1/work/orders/${uuidv7()}`, {
      ...as(p.C, CHAT_SESSION),
      body: {
        kind: 'muse.request',
        title: 'Long',
        spec: { v: 1, words: 'x' },
        deadline_at: Date.now() + HOUR,
        time_limit_min: 120,
      },
    });
    expect(long.status).toBe(422);
  });

  it('an order that ends wakes th wait with work.done', async () => {
    const start = (await apiJson<LiveWaitResponse>('GET', '/v1/live/wait?after=0&timeout=1', as(p.C, CHAT_SESSION)))
      .body;
    const id = await place('Waking');
    await claim();
    expect((await finish(id)).status).toBe(200);
    const waited = await apiJson<LiveWaitResponse>(
      'GET',
      `/v1/live/wait?after=${start.seq}&timeout=1`,
      as(p.C, CHAT_SESSION),
    );
    expect(waited.body.events.filter((e) => e.type === 'work.done').map((e) => e.ref)).toEqual([`work:${id}`]);
  });
});
