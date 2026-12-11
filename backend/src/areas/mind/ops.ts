// The mind's session routes (API.md §11.8, RUNTIME.md §4): claim and brief, status (which also
// acknowledges handed-out messages and renews the lease), notes, taint, pending, and each take of
// `GET /v1/live/wait`. All inside a commit, except reads.
import type {
  BriefRequest,
  LiveEvent,
  LiveWaitResponse,
  MindNoteRequest,
  MindNoteResponse,
  MindRole,
  MindStatusRequest,
  PendingResponse,
} from '../../../../shared/contract/api';
import { MIND_STATUS_LIMITS } from '../../../../shared/contract/feed.ts';
import { uuidv7 } from '../../lib/ids';
import { Fail } from '../../lib/result';
import { HOUR, MINUTE } from '../../lib/time';
import type { Db } from '../../objects/base';
import type { Writer } from '../../objects/commit';
import { currentDay } from '../conversation/day';
import { offRecordOf, refuseHeld } from '../conversation/held';
import * as convo from '../conversation/store';
import * as feed from '../feed/store';
import * as verbs from '../verbs/store';
import { endedEvents } from '../work/store';
import { carryMark, markToCarry } from './claim-mark';
import { claimedSession, markOffRecord, sawOffRecord, taintedNow } from './guards';
import { idleCutoff } from './latency';
import { nightDayOf, nightDone } from './night';
import * as sessionNotes from './notes';
import * as stop from './stop';
import * as store from './store';
import { ACK_MS, backoff, clearBackoff, LEASE_MS, leaseLive, setPresence } from './wake';
import { liveEvents } from './watches/brief';

const RENEW_EVERY_MS = 30_000;

/** Ids compare after the last `_` (`cse_…` in the VM, `session_…` in the fire response). */
const tail = (id: string | null) => (id ? id.slice(id.lastIndexOf('_') + 1) : null);

export interface Claimed {
  wake: { id: string; reason: string; claim_match: 'exact' | 'loose' | 'manual' } | null;
}

/** `th brief --claim` (RUNTIME.md §4.3). 409 already_live when another chat session holds the
 * lease. Messages shown in the briefing count as handed out (mind Finding 4). A taint ends with
 * its session (owner, 2026-11-22, MEMORY.md §7): the session the Worker starts afterwards begins
 * clean, and any other claim takes over a recent one (claim-mark.ts), so no session sheds its mark
 * by claiming again. An older session still counts a later sibling's taint (guards.ts). */
export function claim(w: Writer, r: BriefRequest, tz: string): Claimed {
  const { db, at } = w;
  const openWakes = store.openWakes(db, r.role);
  if (r.role === 'chat') {
    const l = store.lease(db, 'chat');
    // A takeover wake (wake.ts: a busy session left a message untaken 15 minutes) lets a fresh
    // session claim over a live lease; the busy one ends here like any older one. Only while a
    // message is still untaken: once the busy session took it, the claim is refused like any other
    // over a live lease, and the busy session goes on (the alarm settles the wake to it).
    const over = openWakes.some((o) => o.reason === 'takeover') && convo.untakenSince(db) !== null;
    if (l && l.session_id !== r.session_id && at - l.renewed_at < LEASE_MS && !over) throw new Fail('already_live');
  }
  // The fire whose session id matches, else the newest; every other open wake of the role is
  // settled too, so the alarm never retries a wake this session already answers.
  const open = openWakes.find((o) => o.session_id && tail(o.session_id) === tail(r.session_id)) ?? openWakes[0] ?? null;
  let wake: Claimed['wake'];
  if (open) {
    const match = open.session_id && tail(open.session_id) === tail(r.session_id) ? 'exact' : 'loose';
    for (const o of openWakes)
      store.setWakeStatus(db, o.id, 'claimed', {
        claimed_at: at,
        claim_match: o.id === open.id ? match : 'loose',
        // Only the matched wake takes this session; the others keep their own fire's id.
        ...(o.id === open.id ? { session_id: r.session_id } : {}),
      });
    if (open.retry_of) store.setWakeStatus(db, open.retry_of, 'claimed', { claimed_at: at, claim_match: match });
    wake = { id: open.id, reason: open.reason, claim_match: match };
  } else {
    const id = uuidv7(at);
    store.insertWake(db, { id, at, task: r.role, reason: 'manual' });
    store.setWakeStatus(db, id, 'claimed', { claimed_at: at, claim_match: 'manual', session_id: r.session_id });
    wake = { id, reason: 'manual', claim_match: 'manual' };
  }
  const day = currentDay(db, tz, at);
  // A claim the Worker did not start itself takes over a recent mark (claim-mark.ts).
  const prior = markToCarry(db, r.role, at, tz, open, wake.claim_match === 'exact');
  store.putSession(db, {
    session_id: r.session_id,
    role: r.role,
    wake_id: wake.id,
    at,
    th_version: r.th_version,
    sha: r.constitution_sha256,
    day,
  });
  if (prior) carryMark(db, r.session_id, r.role, day, prior);
  if (r.role === 'chat') {
    store.putLease(db, 'chat', r.session_id, at);
    // Only the newest chat session writes: the older ones end here (they can't take the lease back).
    store.endOthers(db, 'chat', r.session_id, at);
    const waiting = convo.unanswered(db, 30);
    convo.markDelivered(
      db,
      waiting.filter((m) => m.acked_at === null).map((m) => m.id),
      at,
    );
    if (waiting.length) store.sessionSeenOwner(db, r.session_id, waiting.at(-1)?.created_at ?? at);
  }
  // A night with nothing left to do (the 06:07 fallback after the roll's run): its wake ends at
  // once and its briefing says so (`night_done`). The session stays open for `th night start`,
  // which answers done and ends it, or for a missed day's run (`th night start --day <day>`).
  if (r.role === 'night' && wake.reason !== 'checkin' && nightDone(db, nightDayOf(day)))
    store.setWakeStatus(db, wake.id, 'ended', { ended_at: at, end_reason: 'night_done' });
  // The presence light, the usage backoff and the Stop are the chat session's.
  if (r.role === 'chat') {
    clearBackoff(db, at);
    // A new chat session has no work in progress, so a Stop left standing is moot.
    stop.clear(w);
    setPresence(w, 'working');
  }
  return { wake };
}

/** Each chat session's last accepted `working` or `listening` report: the same state again within
 * 3 s changes nothing the phone sees (MIND_STATUS_LIMITS.every_ms, HOME.md §4.13). Kept in memory:
 * a Core that restarts forgets it, which only lets one more report through. */
const reported = new Map<string, { at: number; state: string }>();

/** POST /v1/mind/status. Returns whether the phone should get a typing pulse, and how many owner
 * messages wait untaken while this session holds the lease (th tells the session, `TH-Waiting`).
 * The presence light, the lease and the hand-outs are the chat session's; night and reflex report
 * through their own runs (P3, P4), so their status changes nothing here. A report inside 3 s of the
 * session's last accepted one in the same state still renews the lease and acknowledges what it
 * names (it is the session's housekeeping), but its note, title and chips are dropped. A session
 * another one has taken over (its lease live) changes nothing the phone sees. `limited` lets the
 * lease go, so a new wake can come once the backoff ends. */
export function status(
  w: Writer,
  sessionId: string | null,
  role: MindRole,
  r: MindStatusRequest,
): { typing: boolean; waiting: number; counts: boolean } {
  const { db, at } = w;
  if (role !== 'chat') return { typing: false, waiting: 0, counts: false };
  const l = store.lease(db, 'chat');
  const other = sessionId !== null && l !== null && l.session_id !== sessionId && at - l.renewed_at < LEASE_MS;
  if (r.state === 'stopping' && sessionId) {
    reported.delete(sessionId);
    store.dropLease(db, 'chat', sessionId);
    store.endSession(db, sessionId, at);
    const s = store.session(db, sessionId);
    if (s?.wake_id)
      store.setWakeStatus(db, s.wake_id, 'ended', { ended_at: at, end_reason: r.error ? 'error' : 'idle' });
    if (!other) setPresence(w, 'asleep');
    return { typing: false, waiting: 0, counts: !other };
  }
  // A session another one has taken over changes nothing the phone sees, nor the backoff, and
  // acknowledges nothing: what it names was handed out again to the session that took over.
  if (other) return { typing: false, waiting: 0, counts: false };
  // An acknowledgement is the session's own step, and names what th handed the model (RUNTIME.md
  // §4.5): the handout's presence (no session, feed/handout.ts) acknowledges nothing, so a session
  // that dies before its own `th status` is owned up to (onLapse), and a hand-out lost on the way is
  // handed out again.
  if (r.state === 'working' && sessionId && r.ack?.length) convo.ackIds(db, r.ack, at);
  if (r.state === 'limited') {
    if (sessionId) {
      store.dropLease(db, 'chat', sessionId);
      reported.delete(sessionId);
    }
    setPresence(w, 'limited', r.note ?? null);
    return { typing: false, waiting: 0, counts: true };
  }
  const holds = sessionId !== null && renew(db, sessionId, at, true);
  const waiting = holds ? convo.untakenCount(db) : 0;
  if (r.state === 'working' || r.state === 'listening') {
    const key = sessionId ?? '';
    const last = reported.get(key);
    if (last && last.state === r.state && at - last.at < MIND_STATUS_LIMITS.every_ms)
      return { typing: false, waiting, counts: true };
    if (reported.size > 64) for (const [k, v] of reported) if (at - v.at > HOUR) reported.delete(k);
    reported.set(key, { at, state: r.state });
  }
  setPresence(w, r.state, r.note ?? null, { title: r.title, using: r.using });
  return { typing: r.state === 'working', waiting, counts: true };
}

/** `th note`, answered with its label (MEMORY.md §6 M11): `outside` (stored as `tainted`) when its
 * session read outside text; unlike a loose end's or a day note's, its words then stay left out of
 * every later reader, since the night writes facts from them (notes.ts). */
export function note(w: Writer, sessionId: string | null, role: MindRole, r: MindNoteRequest): MindNoteResponse {
  const body = JSON.stringify(r.open_items);
  const found = sessionNotes.note(w.db, r.id);
  if (found) {
    if (found.body !== r.body || found.open_items_json !== body) throw new Fail('conflict');
    return { id: r.id, provenance: found.tainted === 1 ? 'outside' : 'owner' };
  }
  // A session note is read by the night: never one about a conversation off the record (403
  // off_record) or a deleted one (410 gone), conversation/held.ts.
  refuseHeld(w.db, r.thread_id, w.at);
  // Nor from a session that was handed a message off the record, whatever thread it names.
  if (sawOffRecord(w.db, sessionId)) throw new Fail('off_record');
  const s = sessionId ? store.session(w.db, sessionId) : null;
  // Written after outside text (MEMORY.md §7): a clean session's briefing and the night leave it out.
  const tainted = taintedNow(w.db, sessionId, role);
  sessionNotes.putNote(w.db, {
    id: r.id,
    session_id: sessionId,
    wake_id: s?.wake_id ?? null,
    role,
    thread_id: r.thread_id ?? null,
    at: w.at,
    body: r.body,
    open: body,
    tainted,
  });
  return { id: r.id, provenance: tainted ? 'outside' : 'owner' };
}

/** Irreversible for the session (and only for it: a claim takes over none). A session that never
 * claimed gets its row here, so the mark is never lost. `songs`: no mark at all, only a night
 * session's read of songs' tags recorded (`songsRead`). */
export function taint(
  db: Db,
  sessionId: string | null,
  role: MindRole,
  source: string,
  at: number,
  tz: string,
  songs = false,
): void {
  if (songs) songsRead(db, sessionId, role, at);
  else if (!sessionId)
    throw new Fail('validation', [{ path: 'TH-Session', issue: 'required to mark a session tainted' }]);
  else store.taintSession(db, { id: sessionId, role, day: currentDay(db, tz, at), source, at, event: true });
}

/** A night session read songs' tags (areas/music/tags-read.ts): recorded for the night's web rule
 * (RUNTIME.md §6.4), only for a claimed, live session of the role (403 session_required otherwise),
 * so a made-up id can't take the record in its place. The owner's own songs mark no session
 * (owner, 2026-11-22). */
export function songsRead(db: Db, sessionId: string | null, role: MindRole, at: number): void {
  if (role !== 'night') return;
  claimedSession(db, sessionId, role);
  store.markSongs(db, sessionId as string, at);
}

export function pending(db: Db, sessionId: string | null, role: MindRole, now: number, tz: string): PendingResponse {
  const s = sessionId ? store.session(db, sessionId) : null;
  const since = s?.last_owner_at ?? s?.claimed_at ?? now;
  const prewarmOnly = store.wake(db, s?.wake_id ?? '')?.reason === 'prewarm' && s?.last_owner_at === null;
  return {
    unanswered: role === 'chat' ? convo.unansweredIds(db) : [],
    stop: role === 'chat' && stop.standing(db) !== null,
    day_closed: s !== null && s.day < currentDay(db, tz, now),
    limited: backoff(db).until > now,
    idle_min: Math.floor((now - since) / MINUTE),
    // A pre-warm nobody follows closes at 8 minutes: inside the first 9-minute `th listen`, which then
    // closes the session itself, with no second listener.
    idle_cutoff_min: prewarmOnly ? 8 : idleCutoff(db, now, tz),
    // The night (RUNTIME.md §6.4): closed once any night session read songs' tags since this one
    // claimed, and for a night call that names no session the Worker knows (fails closed).
    songs: role === 'night' && (s === null || store.songsSince(db, s.claimed_at)),
  };
}

/** Renews the chat lease for this session, writing at most every 30 s (DATA.md §4.1). */
function renew(db: Db, sessionId: string, at: number, takeIfFree: boolean): boolean {
  const l = store.lease(db, 'chat');
  if (l && l.session_id === sessionId) {
    if (at - l.renewed_at >= RENEW_EVERY_MS) store.renewLease(db, 'chat', at);
    return true;
  }
  // Only a session still open may take a lapsed lease back (one a newer claim ended may not).
  if (takeIfFree && !leaseLive(db, at) && store.sessionOpen(db, sessionId)) {
    store.putLease(db, 'chat', sessionId, at);
    return true;
  }
  return false;
}

/** One take of GET /v1/live/wait: what changed after `after`, owner messages handed out to the
 * chat session that holds the lease, verb results, and the day-closed signal. */
export function take(w: Writer, since: number, role: MindRole, sessionId: string | null, tz: string): LiveWaitResponse {
  const { db, at } = w;
  // A cursor past the newest change (a restored store, stale local state) would wait forever.
  const last = feed.lastSeq(db);
  const after = Math.min(since, last);
  const holds = role === 'chat' && sessionId !== null && renew(db, sessionId, at, true);
  const changes = feed.changesAfter(db, after, 500);
  const kinds = [...new Set(changes.map((c) => c.kind))];
  const messages = holds ? convo.takeOwnerMessages(db, at, ACK_MS, 20) : [];
  if (messages.length && sessionId) store.sessionSeenOwner(db, sessionId, messages.at(-1)?.created_at ?? at);
  // The phone reads `delivered_at` to tell "on its way to the mind" from "waiting behind a busy one".
  if (messages.length) w.change('message', `msg:${messages.at(-1)?.id}`);
  const events: LiveEvent[] = [];
  for (const c of changes)
    if (c.kind === 'verb' && c.ref) {
      const st = verbs.statusOf(db, c.ref.slice('verb:'.length));
      if (st === 'done' || st === 'failed') events.push({ type: 'verb.result', ref: c.ref, at: c.at });
    }
  // A Muse order that ended (MUSE-PROTOCOL.md): `work.done`, so `th wait` wakes on it.
  events.push(...endedEvents(db, changes));
  // A watch met while this session lives is its event, not a new wake (watches/pulse.ts).
  events.push(...liveEvents(db, changes, holds ? sessionId : null, () => taintedNow(db, sessionId, role)));
  const s = sessionId ? store.session(db, sessionId) : null;
  const signals: LiveWaitResponse['signals'] = s && s.day < currentDay(db, tz, at) ? ['day_closed'] : [];
  const st = role === 'chat' ? stop.standing(db) : null;
  if (st && st.seq > after) signals.push('stop');
  // Messages off the record are handed out and named, so it remembers none.
  const offRecord = messages.length ? offRecordOf(db, messages, at) : [];
  // The Worker marks the session it hands them to: from now on it writes no memory (guards.ts).
  if (offRecord.length && sessionId) markOffRecord(db, { id: sessionId, role, day: currentDay(db, tz, at), at });
  return {
    seq: changes.at(-1)?.seq ?? last,
    changed: changes.length > 0 || messages.length > 0,
    kinds,
    messages,
    events,
    signals,
    ...(offRecord.length ? { off_record: offRecord } : {}),
  };
}
