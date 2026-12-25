// The month-books' calls of the cost suite (cost.test.ts checks every budget), over ten invented years of a
// conversation a day: the months there are, one month long past, and one of its days' forty messages, which is all that
// opening the book there reads.
import type { SignedIn } from '../../../shared/contract/api';
import { api, core, coreSql, PASSWORD } from '../helpers';

type Cost = (
  name: string,
  fn: () => Promise<Response>,
  status: number,
  stub?: ReturnType<typeof core>,
) => Promise<void>;

export async function bookCalls(cost: Cost, grant: (ip: string, password?: string) => Promise<SignedIn>) {
  const d = await grant('192.0.2.241', `${PASSWORD} new`);
  await api('GET', '/v1/auth/me', d);
  const k = core();
  await coreSql(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 3649)
     INSERT INTO threads (id, day, kind, status, started_at, updated_at, message_count)
     SELECT printf('01500000-0000-7000-8000-%012d', i), date('2010-01-01', '+' || i || ' days'), 'daily', 'filed', i, i, 40
     FROM n`,
  );
  const id = '01500000-0000-7000-8000-000000001000';
  await coreSql(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
     INSERT INTO messages (id, thread_id, created_at, author, origin, kind, body)
     SELECT printf('book-cost-%04d', i), ?, i, 'owner', 'owner_device', 'text', 'filler' FROM n`,
    id,
  );
  await cost('GET /v1/threads/months (10 years) (Core)', () => api('GET', '/v1/threads/months', d), 200, k);
  await cost(
    'GET /v1/threads?month (31 days of 10 years) (Core)',
    () => api('GET', '/v1/threads?month=2012-10&limit=200', d),
    200,
    k,
  );
  await cost(
    'GET /v1/threads/:id/messages (a day of 40, from its first) (Core)',
    () => api('GET', `/v1/threads/${id}/messages?after_seq=0&limit=200`, d),
    200,
    k,
  );
  await coreSql("DELETE FROM messages WHERE id LIKE 'book-cost-%'");
  await coreSql("DELETE FROM threads WHERE id LIKE '01500000-%'");
}
