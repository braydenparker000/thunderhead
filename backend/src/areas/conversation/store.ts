// SQL for the conversation inside Core: threads, messages, their FTS index and hand-out to the
// mind (DATA.md §4.2). The FTS table uses external content, so every write to `messages.body`
// writes `messages_fts` in the same transaction (no triggers: migrations stay plain). Stores
// never write the change feed; the caller's commit does (objects/commit.ts).
import type {
  Attachment,
  JsonObject,
  Message,
  MessageKind,
  Thread,
  ThreadMonth,
} from '../../../../shared/contract/api';
import type { Db } from '../../objects/base';

type MessageRow = Omit<Message, 'meta' | 'attachments'> & { meta_json: string | null; attachments_json: string | null };

const THREAD_COLS =
  'id, day, kind, status, title, title_source, summary, continues, message_count, started_at, updated_at, filed_at, purge_at, topic';
const MSG_COLS =
  'seq, id, thread_id, author, origin, kind, body, meta_json, attachments_json, reply_to, created_at, delivered_at, acked_at, answered_at';

export function toMessage(r: MessageRow): Message {
  const { meta_json, attachments_json, ...rest } = r;
  return {
    ...rest,
    meta: meta_json ? JSON.parse(meta_json) : null,
    attachments: attachments_json ? JSON.parse(attachments_json) : [],
  };
}

export function thread(db: Db, id: string): Thread | null {
  return db.one<Thread>(`SELECT ${THREAD_COLS} FROM threads WHERE id = ?`, id);
}

export function dailyThread(db: Db, day: string): Thread | null {
  return db.one<Thread>(`SELECT ${THREAD_COLS} FROM threads WHERE kind = 'daily' AND day = ?`, day);
}

/** The open daily thread for `day`, made on the day's first message (the owner never makes one). */
export function ensureDaily(db: Db, id: string, day: string, at: number): Thread {
  const found = dailyThread(db, day);
  if (found) return found;
  db.run(
    `INSERT INTO threads (id, day, kind, status, started_at, updated_at, message_count) VALUES (?, ?, 'daily', 'open', ?, ?, 0)`,
    id,
    day,
    at,
    at,
  );
  return thread(db, id) as Thread;
}

/** Newest `updated_at` first; `after` is the previous page's last [updated_at, id]. Held threads
 * are left out (held.ts): a deleted one always, one off the record unless `offRecord` (the owner's
 * menu lists a live one that has messages, `now` the clock its time is up by). */
export function threadsPage(
  db: Db,
  status: string | null,
  limit: number,
  after: [number, string] | null,
  offRecord: { now: number } | null = null,
): Thread[] {
  return db.all<Thread>(
    `SELECT ${THREAD_COLS} FROM threads WHERE (? IS NULL OR status = ?)
       AND (purge_at IS NULL OR (? IS NOT NULL AND kind = 'off_record' AND message_count > 0 AND purge_at > ?))
       AND (? IS NULL OR updated_at < ? OR (updated_at = ? AND id < ?))
     ORDER BY updated_at DESC, id DESC LIMIT ?`,
    status,
    status,
    offRecord?.now ?? null,
    offRecord?.now ?? null,
    after?.[0] ?? null,
    after?.[0] ?? null,
    after?.[0] ?? null,
    after?.[1] ?? null,
    limit,
  );
}

/** Never in a month's book: whatever is held (held.ts: deleted, off the record, past Keep conversations), and one
 * nobody has written in. */
const BOUND = "purge_at IS NULL AND kind <> 'off_record' AND message_count > 0";

/** Every month that has a book, newest first, and how much is in it: what the shelf and Past days go by. One read of
 * each conversation's row; they are added up here, since a GROUP BY would read every one twice. */
export function months(db: Db): ThreadMonth[] {
  const by = new Map<string, ThreadMonth & { seen: Set<string> }>();
  for (const t of db.all<{ day: string; n: number }>(`SELECT day, message_count AS n FROM threads WHERE ${BOUND}`)) {
    const month = t.day.slice(0, 7);
    const m = by.get(month) ?? { month, conversations: 0, days: 0, messages: 0, seen: new Set<string>() };
    m.conversations++;
    m.messages += t.n;
    m.days = m.seen.add(t.day).size;
    by.set(month, m);
  }
  return [...by.values()].sort((a, b) => b.month.localeCompare(a.month)).map(({ seen: _, ...m }) => m);
}

/** A month's conversations (`YYYY-MM`) as its book binds them, the first day first; `after` is the previous page's last
 * [day, id], and one of an earlier month starts this one at its first day. Only that month's rows are read (threads_day). */
export function monthPage(db: Db, month: string, limit: number, after: [string, string] | null): Thread[] {
  const first = `${month}-01`;
  return db.all<Thread>(
    `SELECT ${THREAD_COLS} FROM threads WHERE day BETWEEN ? AND ? AND (day, id) > (?, ?) AND ${BOUND}
     ORDER BY day, id LIMIT ?`,
    after && after[0] > first ? after[0] : first,
    `${month}-31`,
    after?.[0] ?? '',
    after?.[1] ?? '',
    limit,
  );
}

/** Files the open daily threads of days before `day` (the roll). Returns how many. */
export function fileBefore(db: Db, day: string, at: number): number {
  return db.all(
    `UPDATE threads SET status = 'filed', filed_at = ?, updated_at = ? WHERE kind = 'daily' AND status = 'open' AND day < ? RETURNING id`,
    at,
    at,
    day,
  ).length;
}

export interface NewMessage {
  id: string;
  thread_id: string;
  author: Message['author'];
  origin: Message['origin'];
  kind: MessageKind;
  body: string;
  meta: JsonObject | null;
  reply_to: string | null;
  created_at: number;
  device_id: string | null;
  session_id: string | null;
  req_sha256: string;
  /** Its files in order, as checked by areas/files/ops.ts `attach` (none when left out). */
  attachments?: Attachment[];
  /** Off the record (held.ts): no FTS entry, so no search can ever find it. */
  unindexed?: boolean;
}

export function messageById(
  db: Db,
  id: string,
): (Message & { req_sha256: string | null; session_id: string | null }) | null {
  const r = db.one<MessageRow & { req_sha256: string | null; session_id: string | null }>(
    `SELECT ${MSG_COLS}, req_sha256, session_id FROM messages WHERE id = ?`,
    id,
  );
  return r ? { ...toMessage(r), req_sha256: r.req_sha256, session_id: r.session_id } : null;
}

/** Who wrote a message, through what and when, and what it says: what memory's provenance rules read (MEMORY.md §6). */
type Origin = Pick<Message, 'author' | 'origin' | 'kind' | 'created_at' | 'body'>;
export function messageOrigin(db: Db, id: string): Origin | null {
  return db.one('SELECT author, origin, kind, created_at, body FROM messages WHERE id = ?', id);
}

export function insertMessage(db: Db, m: NewMessage): Message {
  db.run(
    `INSERT INTO messages (id, thread_id, created_at, author, origin, kind, body, reply_to, meta_json, attachments_json,
       device_id, session_id, req_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.id,
    m.thread_id,
    m.created_at,
    m.author,
    m.origin,
    m.kind,
    m.body,
    m.reply_to,
    m.meta ? JSON.stringify(m.meta) : null,
    m.attachments?.length ? JSON.stringify(m.attachments) : null,
    m.device_id,
    m.session_id,
    m.req_sha256,
  );
  // last_insert_rowid() reads no rows (RETURNING would bill one).
  const row = db.one<{ seq: number }>('SELECT last_insert_rowid() AS seq') as { seq: number };
  if (!m.unindexed) db.run('INSERT INTO messages_fts (rowid, body) VALUES (?, ?)', row.seq, m.body);
  db.run(
    'UPDATE threads SET message_count = message_count + 1, updated_at = ? WHERE id = ?',
    m.created_at,
    m.thread_id,
  );
  return messageById(db, m.id) as Message;
}

export function patchMessage(
  db: Db,
  seq: number,
  oldBody: string,
  body: string | undefined,
  meta: unknown,
  at: number,
  indexed = true,
) {
  if (indexed && body !== undefined && body !== oldBody) {
    db.run("INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', ?, ?)", seq, oldBody);
    db.run('INSERT INTO messages_fts (rowid, body) VALUES (?, ?)', seq, body);
  }
  db.run(
    'UPDATE messages SET body = coalesce(?, body), meta_json = CASE WHEN ? IS NULL THEN meta_json ELSE ? END WHERE seq = ?',
    body ?? null,
    meta === undefined ? null : 1,
    meta === undefined ? null : JSON.stringify(meta),
    seq,
  );
  db.run(`UPDATE threads SET updated_at = ? WHERE id = (SELECT thread_id FROM messages WHERE seq = ?)`, at, seq);
}

/** The last `limit` messages of a thread, oldest first. */
export function lastMessages(db: Db, threadId: string, limit: number): Message[] {
  return db
    .all<MessageRow>(`SELECT ${MSG_COLS} FROM messages WHERE thread_id = ? ORDER BY seq DESC LIMIT ?`, threadId, limit)
    .reverse()
    .map(toMessage);
}

/** A page of one thread: before `before` (newest first) or after `after` (oldest first). */
export function messagesPage(db: Db, threadId: string, before: number | null, after: number | null, limit: number) {
  const rows =
    after !== null
      ? db.all<MessageRow>(
          `SELECT ${MSG_COLS} FROM messages WHERE thread_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
          threadId,
          after,
          limit,
        )
      : db.all<MessageRow>(
          `SELECT ${MSG_COLS} FROM messages WHERE thread_id = ? AND (? IS NULL OR seq < ?) ORDER BY seq DESC LIMIT ?`,
          threadId,
          before,
          before,
          limit,
        );
  return rows.map(toMessage);
}

/** Owner messages not yet answered, oldest first (the briefing's "Waiting"). */
export function unanswered(db: Db, limit: number): Message[] {
  return db
    .all<MessageRow>(
      `SELECT ${MSG_COLS} FROM messages WHERE author = 'owner' AND answered_at IS NULL ORDER BY seq LIMIT ?`,
      limit,
    )
    .map(toMessage);
}

/** Marks owner messages handed out (shown in a claimed briefing counts as handed out). */
export function markDelivered(db: Db, ids: string[], at: number): void {
  if (ids.length)
    db.run(`UPDATE messages SET delivered_at = ? WHERE id IN (${ids.map(() => '?').join(',')})`, at, ...ids);
}

/** Handed-out owner messages never acknowledged within `ms`: their hand-out is undone, so the
 * next wait or session gets them again (RUNTIME.md §4.5). Returns how many. */
export function requeueUnacked(db: Db, now: number, ms: number): number {
  return db.run(
    `UPDATE messages SET delivered_at = NULL WHERE author = 'owner' AND answered_at IS NULL AND acked_at IS NULL
       AND delivered_at IS NOT NULL AND delivered_at < ?`,
    now - ms,
  );
}

/** The newest system message with `meta.line` = `line`, for the once-an-hour rule. Reads only
 * system messages (the `messages_system` index), newest first. */
export function lastSystemLine(db: Db, line: string): number | null {
  return (
    db.one<{ at: number }>(
      `SELECT created_at AS at FROM messages WHERE author = 'system' AND json_extract(meta_json, '$.line') = ?
       ORDER BY seq DESC LIMIT 1`,
      line,
    )?.at ?? null
  );
}

/** Owner messages that still need answering (acknowledged or not), ids only, oldest first. */
export function unansweredIds(db: Db): string[] {
  return db
    .all<{ id: string }>(`SELECT id FROM messages WHERE author = 'owner' AND answered_at IS NULL ORDER BY seq LIMIT 50`)
    .map((r) => r.id);
}

/** Hands out owner messages to a waiting mind: new ones, and handed-out ones never acknowledged
 * within `requeueMs` (RUNTIME.md §4.5). Sets `delivered_at`. */
export function takeOwnerMessages(db: Db, now: number, requeueMs: number, limit: number): Message[] {
  const rows = db.all<MessageRow>(
    `SELECT ${MSG_COLS} FROM messages WHERE author = 'owner' AND acked_at IS NULL AND answered_at IS NULL
       AND (delivered_at IS NULL OR delivered_at < ?) ORDER BY seq LIMIT ?`,
    now - requeueMs,
    limit,
  );
  if (rows.length)
    db.run(
      `UPDATE messages SET delivered_at = ? WHERE seq IN (${rows.map(() => '?').join(',')})`,
      now,
      ...rows.map((r) => r.seq),
    );
  return rows.map((r) => toMessage({ ...r, delivered_at: now }));
}

/** The handed-out owner messages th confirms it gave the chat model (`POST /v1/mind/status` `ack`,
 * RUNTIME.md §4.5): only those count as acknowledged. A hand-out lost on the way is never confirmed,
 * so the requeue hands it out again. Returns how many. */
export function ackIds(db: Db, ids: string[], at: number): number {
  const some = [...new Set(ids)].slice(0, 50);
  if (!some.length) return 0;
  // An IN list, so each id is one lookup in the id index (a json_each join scans instead).
  return db.run(
    `UPDATE messages SET acked_at = ? WHERE id IN (${some.map(() => '?').join(',')}) AND author = 'owner'
       AND answered_at IS NULL AND acked_at IS NULL AND delivered_at IS NOT NULL`,
    at,
    ...some,
  );
}

/** Marks the replied-to owner message answered, and every earlier unanswered one the mind confirmed
 * it got (acknowledged): the chat is one conversation, so a reply to a later message has seen those
 * (API.md §11.7 rule 3). One never handed over (or whose hand-out was lost) still waits. A
 * conversation off the record is its own: a reply there settles only its own messages, and a reply
 * elsewhere never settles one of it. */
export function answer(db: Db, replyTo: string, at: number, offRecord: string | null, held: string[]): void {
  const only = offRecord
    ? 'AND thread_id = ?'
    : held.length
      ? 'AND thread_id NOT IN (SELECT value FROM json_each(?))'
      : '';
  db.run(
    `UPDATE messages SET answered_at = ?, acked_at = coalesce(acked_at, ?) WHERE author = 'owner'
       AND answered_at IS NULL AND (id = ? OR (acked_at IS NOT NULL AND seq < (SELECT seq FROM messages WHERE id = ?)))
       ${only}`,
    at,
    at,
    replyTo,
    replyTo,
    ...(offRecord ? [offRecord] : held.length ? [JSON.stringify(held)] : []),
  );
}

type Edge = { at: number; delivered_at: number | null };
/** The oldest or the newest owner message still waiting (one row each). */
const edge = (db: Db, order: 'ASC' | 'DESC') =>
  db.one<Edge>(
    `SELECT created_at AS at, delivered_at FROM messages WHERE author = 'owner' AND answered_at IS NULL
       ORDER BY seq ${order} LIMIT 1`,
  );

/** Since when an owner message waits that no session has been handed (a busy session holds the lease
 * and isn't listening), or null: what lets a fresh one take over (wake.ts `takeover`). Two rows at
 * most, never a scan: the oldest waiting message if it is untaken, else the newest if that is (a
 * message requeued between them counts from the newer one, a little later, never sooner). */
export function untakenSince(db: Db): number | null {
  const first = edge(db, 'ASC');
  if (!first) return null;
  if (first.delivered_at === null) return first.at;
  const last = edge(db, 'DESC');
  return last && last.delivered_at === null ? last.at : null;
}

/** How many owner messages wait untaken (what a busy session is told, `TH-Waiting`): one row when
 * none does (the newest waiting one was handed out), the waiting ones only when one does. */
export function untakenCount(db: Db): number {
  const last = edge(db, 'DESC');
  if (!last || last.delivered_at !== null) return 0;
  return (
    db.one<{ n: number }>(
      `SELECT count(*) AS n FROM messages WHERE author = 'owner' AND answered_at IS NULL AND delivered_at IS NULL`,
    )?.n ?? 0
  );
}

/** Whether an owner message still waiting was handed out before (handed, acknowledged or refired). */
export function anyHadBefore(db: Db): boolean {
  return (
    db.one(
      `SELECT 1 FROM messages WHERE author = 'owner' AND answered_at IS NULL
         AND (delivered_at IS NOT NULL OR acked_at IS NOT NULL OR refires > 0) LIMIT 1`,
    ) !== null
  );
}

/** The newest system line of a kind (`meta.line`), for amending it in place. */
export function lastSystemLineRow(
  db: Db,
  line: string,
): { id: string; seq: number; body: string; thread_id: string; created_at: number } | null {
  return db.one(
    `SELECT id, seq, body, thread_id, created_at FROM messages WHERE author = 'system'
       AND json_extract(meta_json, '$.line') = ? ORDER BY seq DESC LIMIT 1`,
    line,
  );
}

/** The oldest owner message handed out and still unacknowledged (for the requeue alarm). */
export function oldestUnacked(db: Db): number | null {
  return (
    db.one<{ at: number | null }>(
      `SELECT min(delivered_at) AS at FROM messages WHERE author = 'owner' AND delivered_at IS NOT NULL AND acked_at IS NULL AND answered_at IS NULL`,
    )?.at ?? null
  );
}
