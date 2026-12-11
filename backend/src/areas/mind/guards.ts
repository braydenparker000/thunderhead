// What memory's rules read about a mind session (MEMORY.md §6–7, API.md §3). A mind may write
// memory only from a session that claimed its briefing in its own role and has not ended:
// otherwise 403 `session_required`, so a fresh or made-up TH-Session can't shed a taint. The claim
// records the constitution hash (M12; `none` when the file was missing); `th taint` marks the
// session for good, and from then on what it writes is labelled `outside` (M11).
//
// DORMANT since 2026-12-11 (owner: "Full capability"). Nothing in the mind's normal work marks a
// session any more: the hooks send no taint, a reader answer marks nothing, songs' tags only record
// the night's read (`songsRead`, kept), and asking for outside memory (`outside=1`) marks nothing.
// A mark comes only from a `th taint` typed by hand and the eval sandbox (`th eval begin`), whose
// injection twins still exercise these checks. So every `tainted` read below, and the
// `session_tainted` refusals across reminders, issues, voice, briefing, insight, proposals, memory,
// watches and work, is false for a real session; they are left in place, not removed, until a
// follow-up takes them out with their tests.
import type { MindRole } from '../../../../shared/contract/api';
import { Fail } from '../../lib/result';
import type { Db } from '../../objects/base';
import { taintedSince } from './store';

export interface Guards {
  tainted: boolean;
  /** It was handed a message off the record (conversation/held.ts): no memory from it. */
  offRecord: boolean;
  constitution: string;
}

interface Row {
  role: string;
  wake_id: string | null;
  claimed_at: number;
  ended_at: number | null;
  tainted_at: number | null;
  off_record_at: number | null;
  constitution_sha256: string | null;
}

const read = (db: Db, id: string) =>
  db.one<Row>(
    'SELECT role, wake_id, claimed_at, ended_at, tainted_at, off_record_at, constitution_sha256 FROM mind_sessions WHERE session_id = ?',
    id,
  );

/** The session a mind write comes from: claimed (a claim binds a wake), live, and of its role; for
 * chat, also the session that holds the lease (the newest claim). It counts as tainted when it
 * read outside text, and also when any session of its role was tainted after it claimed: an older
 * session id can't be borrowed to step around a newer session's taint. */
export function claimedSession(db: Db, sessionId: string | null, role: MindRole): Guards {
  const s = sessionId ? read(db, sessionId) : null;
  if (!s || s.wake_id === null || s.ended_at !== null || s.role !== role) throw new Fail('session_required');
  if (
    role === 'chat' &&
    db.one<{ session_id: string }>("SELECT session_id FROM leases WHERE task = 'chat'")?.session_id !== sessionId
  )
    throw new Fail('session_required');
  const later = taintedSince(db, role, s.claimed_at);
  return {
    tainted: s.tainted_at !== null || (later !== null && later.session_id !== sessionId),
    offRecord: s.off_record_at !== null,
    constitution: s.constitution_sha256 ?? 'none',
  };
}

/** Whether text a session writes now carries outside text: its own taint, or a later taint event
 * of its role (as for memory writes); a session the Worker doesn't know counts as tainted. */
export function taintedNow(db: Db, sessionId: string | null, role: MindRole): boolean {
  const s = sessionId ? read(db, sessionId) : null;
  if (!s) return true;
  const later = taintedSince(db, role, s.claimed_at);
  return s.tainted_at !== null || (later !== null && later.session_id !== sessionId);
}

/** Whether the Worker handed this session a message off the record (it writes no memory). */
export const sawOffRecord = (db: Db, sessionId: string | null): boolean =>
  sessionId !== null && (read(db, sessionId)?.off_record_at ?? null) !== null;

/** When a session was marked tainted (null: never, or no such session). */
export function taintedAt(db: Db, sessionId: string): number | null {
  return read(db, sessionId)?.tainted_at ?? null;
}

/** The Worker handed this chat session a message off the record (conversation/held.ts): from then
 * on it writes no memory, whatever evidence it names (below). Makes the row if the session never
 * claimed, so a later claim keeps the mark; the first time stands. */
export function markOffRecord(db: Db, s: { id: string; role: MindRole; day: string; at: number }): void {
  db.run(
    `INSERT INTO mind_sessions (session_id, role, claimed_at, day, off_record_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (session_id) DO UPDATE SET off_record_at = coalesce(off_record_at, excluded.off_record_at)
     WHERE mind_sessions.off_record_at IS NULL`,
    s.id,
    s.role,
    s.at,
    s.day,
    s.at,
  );
}
