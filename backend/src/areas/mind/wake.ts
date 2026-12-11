// When the Worker wakes the mind and what it does when a wake goes unanswered (RUNTIME.md §3,
// §4.4, §11): the fire conditions, the 120 s retry and 240 s give-up, requeues of handed-out
// messages nobody acknowledged, a session gone with messages it took unanswered (refired at most
// twice each, then tried again later all the same), one wake when a usage backoff ends with a
// message waiting, a fresh session when a busy one leaves a message untaken for 15 minutes, and the
// presence the phone shows, with why a reply hasn't come and when it tries again. Everything
// here runs inside a commit; the HTTP fire itself happens after it (fire.ts).
import type { MindPresence, MindRole, MindWhy } from '../../../../shared/contract/api';
import type { MindUse } from '../../../../shared/contract/feed.ts';
import { uuidv7 } from '../../lib/ids';
import { HOUR, MINUTE, SECOND } from '../../lib/time';
import type { Db } from '../../objects/base';
import type { Writer } from '../../objects/commit';
import { ownerTz } from '../conversation/day';
import * as lapsed from '../conversation/lapsed';
import { today } from '../conversation/ops';
import * as convo from '../conversation/store';
import * as settings from '../settings/store';
import { capFreeAt, heldText, ownerReason, recordHit } from './hold';
import * as store from './store';

export const LEASE_MS = 90 * SECOND;
export const FIRE_GAP_MS = 90 * SECOND;
export const RETRY_MS = 120 * SECOND;
export const FAIL_MS = 240 * SECOND;
export const ACK_MS = 120 * SECOND;
const FIRES_PER_HOUR = 20;
const PREWARMS_PER_DAY = 8;
const REQUEUES_IN_A_ROW = 3;
const BACKOFF_MIN = [15, 30, 60, 120];
/** While an owner message waits, a wait the platform gave no reset time for lasts at most this
 * long (owner, 2026-12-11: no dead ends): the 60 and 120 minute steps apply only when none waits. */
export const WAIT_CAP_MS = 30 * MINUTE;
/** A session holding the lease that has left an owner message untaken this long (busy, or stuck in
 * a long turn) gives way: a fresh session may claim over it (`takeover`). */
export const TAKEOVER_MS = 15 * MINUTE;
export const NOT_WAKING = "The mind isn't waking (likely a usage limit or an outage). I'll answer when it's back.";

/** `watch`: a met watch (watches/pulse.ts), which checks its budget and the live lease first.
 * `takeover`: a fresh session for a message a busy session left untaken (its claim may take the lease). */
export type WakeReason = 'prewarm' | 'message' | 'requeue' | 'watch' | 'takeover';
export interface ToFire {
  id: string;
  task: MindRole;
}

export function leaseLive(db: Db, now: number): boolean {
  const l = store.lease(db, 'chat');
  return l !== null && now - l.renewed_at < LEASE_MS;
}

interface Backoff {
  until: number;
  step: number;
  /** `until` is the reset time the platform gave. */
  reset?: boolean;
  /** What set it (the phone's status line and the chat's line say so). */
  why?: MindWhy;
}
export function backoff(db: Db): Backoff {
  const b = settings.getSetting(db, 'mind.backoff') as Backoff | undefined;
  return b && typeof b.until === 'number' ? b : { until: 0, step: -1 };
}

/** A wait with no known reset ends at most WAIT_CAP_MS from now while an owner message waits. */
function capped(db: Db, at: number, until: number): number {
  return lapsed.oldestUnanswered(db) !== null ? Math.min(until, at + WAIT_CAP_MS) : until;
}

/** What a status report says it is doing besides the note: the working card's title and chips. */
export interface Work {
  title?: string;
  using?: MindUse[];
}

/** Why a `limited` or `failed` presence holds, when it tries again, which try that is. */
export interface Held {
  why: MindWhy;
  retry_at: number | null;
  attempt: number | null;
}

/** Which try the next wake is for the owner's waiting message: one more than the chat wakes since
 * it was sent (a pre-warm a moment before counts), and at least 2 once a session had it. */
export function attemptOf(db: Db): number | null {
  const since = lapsed.oldestUnanswered(db);
  if (since === null) return null;
  const fired = store.fireCount(db, 'chat', since - 2 * MINUTE);
  return Math.max(fired + 1, convo.anyHadBefore(db) ? 2 : 1);
}

/** The presence light's state, written to the setting `mind.status` on every transition. A status
 * report (`work`) that leaves out the title or the chips keeps the ones the session gave while it
 * stays `working`, so the note is the live line under them (HOME.md §4.13); any other state, and
 * the Worker's own transitions (no `work`), drop them. */
export function setPresence(
  w: Writer,
  state: MindPresence['state'],
  note: string | null = null,
  work: Work | null = null,
  held: Held | null = null,
): void {
  const cur = settings.getSetting(w.db, 'mind.status') as MindPresence | undefined;
  const keep = work !== null && state === 'working' && cur?.state === 'working';
  const given = work !== null && (work.title !== undefined || work.using !== undefined);
  const title = work?.title ?? (keep ? (cur?.title ?? null) : null);
  const using = work?.using ?? (keep ? (cur?.using ?? []) : []);
  const titleAt = given ? w.at : keep ? (cur?.title_at ?? null) : null;
  const same = (cur?.title ?? null) === title && JSON.stringify(cur?.using ?? []) === JSON.stringify(using);
  const sameHeld =
    (cur?.why ?? null) === (held?.why ?? null) &&
    (cur?.retry_at ?? null) === (held?.retry_at ?? null) &&
    (cur?.attempt ?? null) === (held?.attempt ?? null);
  if (cur && cur.state === state && cur.note === note && same && sameHeld && !given) return;
  // Only a presence with a title or chips carries the fields, so every other one stays as it was;
  // only a held one carries why, the retry time and the try.
  const extra = title !== null || using.length ? { title, using, title_at: titleAt } : {};
  const why = held ? { why: held.why, retry_at: held.retry_at, attempt: held.attempt } : {};
  // Only why, the retry time or the try changed: still the same spell, so `since` stays.
  const since = cur && cur.state === state && cur.note === note && same && !given ? cur.since : w.at;
  const next: MindPresence = { state, note, since, ...extra, ...why };
  settings.putSetting(w.db, 'mind.status', next, 'worker', w.at);
  w.change('mind_status', 'setting:mind.status');
}

/** A chat wake, if every condition of RUNTIME.md §3 holds. `configured` = the mind-chat task's
 * URL and token are set (they hold `none` until SETUP.md K). An owner's message a backoff or the
 * hour's cap refuses is held to the time they lift (one wake then), and the chat says until when. */
export function maybeWake(
  w: Writer,
  reason: WakeReason,
  configured: boolean,
  tz = ownerTz(w.db, 'UTC'),
): ToFire | null {
  const { db, at } = w;
  // A live session (even one the owner started by hand) needs no wake and keeps its presence, unless
  // it left a message untaken for TAKEOVER_MS (onAlarm's `takeover`).
  if (reason !== 'takeover' && leaseLive(db, at)) return null;
  if (!configured) {
    if (reason !== 'takeover') setPresence(w, 'unconfigured');
    return null;
  }
  const held = (until: number, why: MindWhy, reset = false) => {
    if (ownerReason(reason)) hold(w, until, why, reset, tz);
    return null;
  };
  let b = backoff(db);
  // A message never waits longer than WAIT_CAP_MS on a time the Worker chose itself.
  if (ownerReason(reason) && !b.reset && b.why !== 'cap' && b.until > at + WAIT_CAP_MS) {
    b = { ...b, until: at + WAIT_CAP_MS };
    settings.putSetting(db, 'mind.backoff', b, 'worker', at);
  }
  if (b.until > at) return held(b.until, b.why ?? (b.reset ? 'usage' : 'unclaimed'), b.reset === true);
  const free = capFreeAt(db, at, FIRES_PER_HOUR);
  if (free !== null) return held(free, 'cap');
  const last = store.lastFireAt(db, 'chat', reason !== 'prewarm');
  if (last !== null && at - last < FIRE_GAP_MS) return null;
  if (reason === 'prewarm' && store.fireCount(db, 'chat', at - 24 * HOUR, 'prewarm') >= PREWARMS_PER_DAY) return null;
  if (reason === 'requeue' && store.fireCount(db, 'chat', at - HOUR, 'requeue') >= REQUEUES_IN_A_ROW) return null;
  const id = uuidv7(at);
  store.insertWake(db, { id, at, task: 'chat', reason });
  setPresence(w, 'waking');
  return { id, task: 'chat' };
}

/** The alarm's work: requeue unacknowledged hand-outs, retry an unclaimed wake once at 120 s,
 * give up at 240 s with the honest line and a backoff. Returns the wakes to fire now. */
export function onAlarm(w: Writer, configured: boolean, tz: string): ToFire[] {
  const { db, at } = w;
  const fires: ToFire[] = [];
  const again = onLapse(w, configured, tz) ?? backoffEnd(w, configured, tz) ?? takeover(w, configured, tz);
  if (again) fires.push(again);
  if (convo.requeueUnacked(db, at, ACK_MS) > 0 && !leaseLive(db, at)) {
    const f = maybeWake(w, 'requeue', configured, tz);
    if (f) fires.push(f);
  }
  let open = store.openWakes(db, 'chat');
  // A live session already answers: no retry, no give-up, no honest line. Its holder takes them,
  // except a takeover's, which is for a fresh session and is retried and given up as any other
  // while a message is still untaken (once the busy session took it, the holder takes that too).
  const lease = store.lease(db, 'chat');
  if (lease && at - lease.renewed_at < LEASE_MS) {
    const untaken = convo.untakenSince(db) !== null;
    for (const wk of open)
      if (wk.reason !== 'takeover' || !untaken)
        store.setWakeStatus(db, wk.id, 'claimed', {
          claimed_at: at,
          claim_match: 'loose',
          session_id: lease.session_id,
        });
    open = untaken ? open.filter((wk) => wk.reason === 'takeover') : [];
  }
  const retried = new Set(open.map((wk) => wk.retry_of));
  for (const wk of open) {
    if (wk.status !== 'fired') continue;
    const age = at - wk.at;
    if (!wk.retry_of && age >= RETRY_MS && !retried.has(wk.id)) {
      store.setWakeStatus(db, wk.id, 'unclaimed');
      if (store.fireCount(db, 'chat', at - HOUR) < FIRES_PER_HOUR) {
        const id = uuidv7(at);
        store.insertWake(db, { id, at, task: 'chat', reason: wk.reason, retry_of: wk.id });
        fires.push({ id, task: 'chat' });
      } else giveUp(w, wk.id, tz);
    } else if (wk.retry_of && age >= FAIL_MS - RETRY_MS) giveUp(w, wk.id, tz, wk.retry_of);
  }
  return fires;
}

function giveUp(w: Writer, id: string, tz: string, original?: string): void {
  store.setWakeStatus(w.db, id, 'failed');
  if (original) store.setWakeStatus(w.db, original, 'failed');
  // A takeover nobody claimed leaves the busy session as it was; the backoff still holds.
  const busy = leaseLive(w.db, w.at);
  retryLater(w, 'unclaimed', tz, busy);
  if (!busy && lapsed.oldestUnanswered(w.db) === null) systemLine(w, 'not_waking', NOT_WAKING, tz);
}

/** No wake goes out now: the backoff's next step (at most WAIT_CAP_MS while a message waits) ends
 * in one wake (backoffEnd), and the phone and the chat say why and when. `quiet`: a live session
 * keeps its presence. */
function retryLater(w: Writer, why: MindWhy, tz: string, quiet = false): void {
  const b = backoff(w.db);
  const step = Math.min(b.step + 1, BACKOFF_MIN.length - 1);
  const until = capped(w.db, w.at, w.at + BACKOFF_MIN[step] * MINUTE);
  settings.putSetting(w.db, 'mind.backoff', { until, step, why }, 'worker', w.at);
  if (!quiet) tell(w, 'failed', why, until, false, tz);
}

/** A system line in today's thread, at most once an hour per kind of line (RUNTIME.md §4.4). */
export function systemLine(w: Writer, line: string, body: string, tz: string): void {
  const last = convo.lastSystemLine(w.db, line);
  if (last !== null && w.at - last < HOUR) return;
  postLine(w, line, body, tz);
}

/** An owner's message waits until `until` (the plan's limit or its caps). The back-off holds
 * every fire till then and ends in one wake (backoffEnd); the presence and the chat say so. */
function hold(w: Writer, until: number, why: MindWhy, reset: boolean, tz: string): void {
  const b = backoff(w.db);
  if (b.until < until) settings.putSetting(w.db, 'mind.backoff', { ...b, until, why }, 'worker', w.at);
  tell(w, 'limited', why, until, reset, tz);
}

/** The presence says why and until when (with the try), and, while an owner message waits, the
 * chat's line says it too: one line for each wait, amended whenever the time or the reason
 * changes, so it never goes stale (owner, 2026-12-11). */
function tell(w: Writer, state: 'limited' | 'failed', why: MindWhy, until: number, reset: boolean, tz: string): void {
  setPresence(w, state, null, null, { why, retry_at: until, attempt: attemptOf(w.db) });
  if (lapsed.oldestUnanswered(w.db) === null) return;
  const was = settings.getSetting(w.db, 'mind.held') as { until?: number; why?: string } | undefined;
  if (was?.until === until && (was.why ?? why) === why) return;
  settings.putSetting(w.db, 'mind.held', { until, why }, 'worker', w.at);
  postLine(w, 'not_waking', heldText(why, reset, until, w.at, tz), tz, true);
}

/** A system line in today's thread. `amend`: the newest line of its kind is amended in place
 * instead, when it was posted for the message still waiting (after it was sent) in today's thread. */
function postLine(w: Writer, line: string, body: string, tz: string, amend = false): void {
  const thread = today(w, tz);
  const last = amend ? convo.lastSystemLineRow(w.db, line) : null;
  const since = amend ? lapsed.oldestUnanswered(w.db) : null;
  if (last && since !== null && last.thread_id === thread.id && last.created_at >= since) {
    if (last.body !== body) {
      convo.patchMessage(w.db, last.seq, last.body, body, undefined, w.at);
      w.change('message', `msg:${last.id}`);
    }
    return;
  }
  const m = convo.insertMessage(w.db, {
    id: uuidv7(w.at),
    thread_id: thread.id,
    author: 'system',
    origin: 'system',
    kind: 'text',
    body,
    meta: { line },
    reply_to: null,
    created_at: w.at,
    device_id: null,
    session_id: null,
    req_sha256: '',
  });
  w.change('message', `msg:${m.id}`);
}

/** The fire call's outcome (RUNTIME.md §9 F2): a 429 means no fire until the next hour, or until
 * the reset time the platform gave (`retry_at`) when it gave one; a message waiting is told until
 * when, and the hit is counted for the meter. */
export function fired(
  w: Writer,
  id: string,
  r: { status: number; session_id: string | null; error: string | null; retry_at?: number | null },
  tz = ownerTz(w.db, 'UTC'),
): void {
  store.recordFire(w.db, id, r.status, r.session_id, r.error);
  if (r.status !== 429) return;
  const reset = typeof r.retry_at === 'number' && r.retry_at > w.at;
  const until = reset ? (r.retry_at as number) : capped(w.db, w.at, w.at + HOUR);
  const why: MindWhy = 'refused';
  const next = { until, step: Math.max(backoff(w.db).step, 0), why, ...(reset ? { reset } : {}) };
  settings.putSetting(w.db, 'mind.backoff', next, 'worker', w.at);
  recordHit(w.db, w.at);
  if (lapsed.oldestUnanswered(w.db) !== null) hold(w, until, why, reset, tz);
}

/** The usage limit's error codes; any other code a turn ends on is an API error (`error`). */
export const USAGE_ERRORS = new Set(['rate_limit', 'billing_error']);

/** The StopFailure hook's `th status limited` (RUNTIME.md §6.3): the usage backoff for a rate or
 * billing limit, five minutes for any other API error, which is told as an error, never as the
 * usage limit. A reset time the platform gave (the hook reads it from the error) is the backoff's
 * end, and a message waiting is told until when (at most WAIT_CAP_MS without a reset). */
export function limited(w: Writer, error: string | null, resetsAt: number | null = null): void {
  const b = backoff(w.db);
  const usage = USAGE_ERRORS.has(error ?? '');
  const why: MindWhy = usage ? 'usage' : 'error';
  const step = usage ? Math.min(b.step + 1, BACKOFF_MIN.length - 1) : b.step;
  const reset = usage && resetsAt !== null && resetsAt > w.at && resetsAt <= w.at + 7 * 24 * HOUR;
  const until = reset
    ? (resetsAt as number)
    : capped(w.db, w.at, Math.max(w.at + (usage ? BACKOFF_MIN[Math.max(step, 0)] : 5) * MINUTE, b.until));
  settings.putSetting(w.db, 'mind.backoff', { until, step, why, ...(reset ? { reset } : {}) }, 'worker', w.at);
  if (usage) recordHit(w.db, w.at);
  tell(w, 'limited', why, until, reset, ownerTz(w.db, 'UTC'));
}

/** A claimed wake (or any owner-facing sign of life) ends the backoff. */
export function clearBackoff(db: Db, at: number): void {
  if (backoff(db).step >= 0) settings.putSetting(db, 'mind.backoff', { until: 0, step: -1 }, 'worker', at);
}

const LIVE = new Set(['working', 'listening', 'stopping']);
const presenceOf = (db: Db) => (settings.getSetting(db, 'mind.status') as MindPresence | undefined)?.state ?? '';

/** The chat session is gone (its lease lapsed) while the presence still says it is there and an
 * owner message waits: what it took and acknowledged is handed out again (at most twice per
 * message) and the mind woken through the usual path. When no wake goes out, the presence says the
 * reply isn't coming just now (`failed`), so home stops showing "thinking", and unless a hold
 * already said until when, another try is scheduled all the same (no dead end). */
function onLapse(w: Writer, configured: boolean, tz: string): ToFire | null {
  const { db, at } = w;
  if (leaseLive(db, at) || !LIVE.has(presenceOf(db)) || lapsed.oldestUnanswered(db) === null) return null;
  if (!configured) {
    setPresence(w, 'unconfigured');
    return null;
  }
  const f = lapsed.releaseAcked(db) > 0 ? maybeWake(w, 'requeue', configured, tz) : null;
  if (f || presenceOf(db) === 'limited') return f;
  // A hand-out it never confirmed goes back at its 120 s (requeueUnacked, with its own wake);
  // otherwise the next step of the backoff.
  const unacked = convo.oldestUnacked(db);
  if (unacked !== null) tell(w, 'failed', 'retries', Math.max(at, unacked + ACK_MS), false, tz);
  else retryLater(w, 'retries', tz);
  return null;
}

/** A message sent during a usage backoff was refused a wake: once the backoff ends, one wake for
 * it, unless something has fired since. */
function backoffEnd(w: Writer, configured: boolean, tz: string): ToFire | null {
  const b = backoff(w.db);
  if (b.until <= 0 || b.until > w.at || lapsed.oldestUnanswered(w.db) === null) return null;
  if ((store.lastFireAt(w.db, 'chat', false) ?? 0) >= b.until) return null;
  // What a session the limit stopped took and acknowledged is handed out again, first.
  lapsed.releaseAcked(w.db);
  return maybeWake(w, 'message', configured, tz);
}

/** A session holds the lease but has left an owner message untaken for TAKEOVER_MS (a long turn,
 * or stuck): one wake for a fresh session, whose claim takes the lease over (ops.ts `claim`). */
function takeover(w: Writer, configured: boolean, tz: string): ToFire | null {
  const { db, at } = w;
  if (!leaseLive(db, at)) return null;
  const since = convo.untakenSince(db);
  if (since === null || at - since < TAKEOVER_MS) return null;
  if (store.openWakes(db, 'chat').some((wk) => wk.reason === 'takeover')) return null;
  return maybeWake(w, 'takeover', configured, tz);
}

/** Core's 15-minute tick, the catch-all behind the alarm: an owner message unanswered for more than
 * 30 minutes (`reply.late`'s threshold) with no session, no wake on its way and no backoff gets one
 * wake. Null when none goes out. */
export function lateWake(w: Writer, configured: boolean, lateMs: number, tz = ownerTz(w.db, 'UTC')): ToFire | null {
  if (!lateDue(w.db, configured, lateMs, w.at)) return null;
  const f = maybeWake(w, 'message', configured, tz);
  // What a session took and acknowledged is handed out again with it.
  if (f) lapsed.releaseAcked(w.db);
  return f;
}

/** Whether `lateWake` has anything to do: read-only, so the tick opens no write for nothing. */
export function lateDue(db: Db, configured: boolean, lateMs: number, at: number): boolean {
  if (!configured) return false;
  const since = lapsed.oldestUnanswered(db);
  if (since === null || at - since <= lateMs || leaseLive(db, at) || backoff(db).until > at) return false;
  return !store.openWakes(db, 'chat').some((wk) => wk.status === 'fired');
}

/** When the alarm must next run: the oldest unacknowledged hand-out, an open wake's retry or
 * give-up time, the chat lease's end while a message it took waits, or a backoff's end while an
 * owner message waits. Null when nothing waits. */
export function nextAlarmAt(db: Db, now = Date.now()): number | null {
  const times: number[] = [];
  // While a session holds the lease and an owner message waits: the lease's end, should it die.
  // Without one (or past its end), while the presence still says a session is there and one waits:
  // then or now (onLapse).
  // While it says the mind isn't coming (failed or limited: a backoff is on) and one waits: the
  // backoff's end. Cheapest reads first.
  const l = store.lease(db, 'chat');
  const end = l ? l.renewed_at + LEASE_MS : now;
  const state = end > now ? 'held' : presenceOf(db);
  if (state === 'held' || LIVE.has(state)) {
    // The lease's end is also when a busy session that left a message untaken is looked at again
    // (`takeover`, within one lease of TAKEOVER_MS): a live session renews it every 25 s.
    if (lapsed.oldestUnanswered(db) !== null) times.push(end);
  } else {
    const b = backoff(db);
    if (b.until > now && lapsed.oldestUnanswered(db) !== null) times.push(b.until);
  }
  const unacked = convo.oldestUnacked(db);
  if (unacked !== null) times.push(unacked + ACK_MS);
  for (const wk of store.openWakes(db, 'chat'))
    if (wk.status === 'fired') times.push(wk.at + (wk.retry_of ? FAIL_MS - RETRY_MS : RETRY_MS));
  return times.length ? Math.min(...times) : null;
}
