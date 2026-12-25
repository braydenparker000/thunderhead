// The month-books (WORLDS.md "The month-books"; conversation/store.ts `months`, `monthPage`): one month's
// conversations by their own days, the first day first, in pages; how much each month holds; and that what is held, off
// the record, deleted, past Keep conversations or never written in, is in neither, for any caller. All of it invented.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Page, Thread, ThreadMonthsResponse } from '../../../shared/contract/api';
import { encodeCursor } from '../../src/lib/cursor';
import { uuidv7 } from '../../src/lib/ids';
import { offRecord, say } from '../held-helpers';
import { api, apiJson, coreSql } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
/** Puts an invented conversation into the store. */
async function put(day: string, o: { kind?: string; count?: number; purge_at?: number; title?: string } = {}) {
  const id = uuidv7();
  const at = Date.parse(`${day}T12:00:00Z`);
  await coreSql(
    `INSERT INTO threads (id, day, kind, status, title, started_at, updated_at, message_count, purge_at)
     VALUES (?, ?, ?, 'filed', ?, ?, ?, ?, ?)`,
    id,
    day,
    o.kind ?? 'daily',
    o.title ?? null,
    at,
    at + 86_400_000,
    o.count ?? 4,
    o.purge_at ?? null,
  );
  return id;
}
const months = async () =>
  (await apiJson<ThreadMonthsResponse>('GET', '/v1/threads/months', { token: p.D })).body.items;
const month = (m: string, more = '', token = p.D) =>
  apiJson<Page<Thread>>('GET', `/v1/threads?month=${m}${more}`, { token });

beforeAll(async () => {
  p = await principals();
});

describe('a month and its book', () => {
  it('holds the conversations of its own days, the first first, whenever they were last touched', async () => {
    const third = await put('2025-03-03', { title: 'Third' });
    const first = await put('2025-03-01', { count: 7 });
    const last = await put('2025-03-31', { kind: 'imported' });
    const twin = await put('2025-03-03', { kind: 'imported' });
    await put('2025-02-28');
    await put('2025-04-01');
    const { status, body } = await month('2025-03');
    expect(status).toBe(200);
    expect(body.next).toBeNull();
    expect(body.items.map((t) => t.id)).toEqual([first, third, twin, last]);
    expect(await months()).toEqual([
      { month: '2025-04', conversations: 1, days: 1, messages: 4 },
      { month: '2025-03', conversations: 4, days: 3, messages: 19 },
      { month: '2025-02', conversations: 1, days: 1, messages: 4 },
    ]);
  });

  it('comes in pages that neither skip nor repeat a conversation of the same day', async () => {
    const seen: string[] = [];
    let cursor = '';
    for (let i = 0; i < 9; i++) {
      const { body } = await month('2025-03', `&limit=1${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
      seen.push(...body.items.map((t) => t.id));
      if (!body.next) break;
      cursor = body.next;
    }
    expect(seen).toEqual((await month('2025-03')).body.items.map((t) => t.id));
  });

  it('never holds one off the record, deleted, due to go, or empty, whoever asks', async () => {
    const before = await months();
    const kept = await put('2025-05-02');
    const gone = await put('2025-05-03', { title: 'Taken out' });
    await put('2025-05-04', { count: 0 });
    await put('2025-05-05', { purge_at: Date.now() + 1e9 });
    const secret = await offRecord(p.D);
    await say({ token: p.D }, 'an invented secret', { thread_id: secret.id });
    await coreSql("UPDATE threads SET day = '2025-05-06' WHERE id = ?", secret.id);
    // (one off the record whose purge was somehow never set would still not be there)
    await put('2025-05-07', { kind: 'off_record' });
    expect((await api('DELETE', `/v1/threads/${gone}`, { token: p.D })).status).toBe(200);
    for (const token of [p.D, p.C, p.N])
      expect((await month('2025-05', '', token)).body.items.map((t) => t.id)).toEqual([kept]);
    expect(await months()).toEqual([{ month: '2025-05', conversations: 1, days: 1, messages: 4 }, ...before]);
    // given back from Recently deleted, it stands in its month again
    expect((await api('POST', `/v1/threads/${gone}/restore`, { token: p.D })).status).toBe(200);
    expect((await month('2025-05')).body.items.map((t) => t.id)).toEqual([kept, gone]);
  });

  it('refuses what is no month, and a cursor of another list; the months are the owner’s device’s', async () => {
    for (const m of ['2025-13', '2025-3', '2025', "2025-01' OR 1"])
      expect((await month(encodeURIComponent(m))).status).toBe(422);
    const { body } = await apiJson<Page<Thread>>('GET', '/v1/threads?limit=1', { token: p.D });
    expect((await month('2025-03', `&cursor=${body.next}`)).status).toBe(400);
    expect((await api('GET', '/v1/threads/months', { token: p.C })).status).toBe(403);
    expect((await api('GET', '/v1/threads/months')).status).toBe(401);
  });

  it('stays inside its month, whatever day a cursor made by hand says', async () => {
    const all = (await month('2025-03')).body.items.map((t) => t.id);
    const from = async (day: string) => {
      const cursor = encodeURIComponent(encodeCursor('threads.month', [day, '']));
      const { status, body } = await month('2025-03', `&cursor=${cursor}`);
      expect(status).toBe(200);
      return body.items.map((t) => t.id);
    };
    expect(await from('2025-02-01')).toEqual(all);
    expect(await from('2025-04-01')).toEqual([]);
  });

  it('finds a month by its days alone, not by reading every conversation', async () => {
    const plan = await coreSql<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT id FROM threads WHERE day BETWEEN '2025-03-01' AND '2025-03-31'
       AND (day, id) > ('', '') AND purge_at IS NULL ORDER BY day, id LIMIT 50`,
    );
    expect(plan.map((r) => r.detail).join('\n')).toContain('threads_day');
    expect(plan.map((r) => r.detail).join('\n')).not.toContain('TEMP B-TREE');
  });
});
