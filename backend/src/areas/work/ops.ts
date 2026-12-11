// Muse's side of work orders (docs/engineering/MUSE-PROTOCOL.md): Muse holds up to three at once
// (one until 2026-12-11), posts progress lines (each one keeps its lease) and returns a result the
// Worker checks against the kind's schema before anyone sees it (a result that fails is named and
// Muse may send it again, three at most), or a failure; the owner or the mind cancels; each tick
// lapses a lease with no word for 30 minutes (the order goes back to the queue, and Muse's late
// result is still taken while nobody took it again), ends a claim past its time limit, says once
// that Muse has been on one 2 hours, expires an order past its deadline and closes a quiet upload
// batch. A retry waits before it is handed out again. How an order is placed (the owner's `@muse`,
// the mind's PUT) is placed.ts; Muse's song uploads are batch.ts, its files for an order files.ts.
// Every change writes the feed (`work`), so the chat mind's `th wait` (a `work.done` event when one
// ends), the menu's Tasks and the Briefing see it; the conversation hears each state (lines.ts);
// finishing writes one ledger row.

import {
  ASKED_KINDS,
  MUSE_INSTRUCTIONS,
  type MuseResult,
  WORK_KINDS,
  WORK_LIMITS,
  type WorkClaim,
  type WorkHello,
  type WorkKind,
} from '../../../../shared/contract/work.ts';
import { Fail, invalid } from '../../lib/result';
import { HOUR, MINUTE } from '../../lib/time';
import type { Db } from '../../objects/base';
import type { Writer } from '../../objects/commit';
import { chipPath } from '../conversation/ops';
import { getSetting, putSetting } from '../settings/store';
import { closeBatch } from './batch';
import { failedLine, LINES, say, saySlow } from './lines';
import * as store from './store';
import { validate } from './validate';

const LEASE = WORK_LIMITS.lease_min * MINUTE;
const SEEN_EVERY = 10 * MINUTE;
/** How stale Muse's last call may get on empty claims, which write nothing (MUSE-PROTOCOL.md §2). */
const SEEN_IDLE = 60 * MINUTE;

export interface Seen {
  first: number;
  last: number;
}
export const seen = (db: Db) => (getSetting(db, 'muse.seen') as Seen | undefined) ?? null;

const changed = (w: Writer, id: string) => w.change('work', `work:${id}`);
const ledger = (w: Writer, what: string, id: string) =>
  w.ledger({
    kind: 'note',
    actor: 'worker',
    what: what.slice(0, 300),
    why: 'a work order for Muse (MUSE-PROTOCOL.md)',
    ref: `work:${id}`,
    undoable: false,
  });
const reread = (w: Writer, id: string) => store.order(w.db, id) as store.OrderRow;

/** POST /v1/work/orders/:id/cancel: the owner's (never gated) or the mind's taking back. */
export function cancel(w: Writer, id: string) {
  const o = store.order(w.db, id);
  if (!o) throw new Fail('not_found');
  if (!store.OPEN.includes(o.status)) throw new Fail('conflict', [{ path: 'status', issue: `it is ${o.status}` }]);
  store.setStatus(w.db, id, { status: 'cancelled', finished_at: w.at });
  changed(w, id);
  say(w, o, 'cancelled');
  return { status: 'cancelled' as const };
}

/** Each Muse call: when it was first and last seen (written at most every 10 min). */
export function touch(w: Writer): Seen {
  const s = seen(w.db);
  if (s && w.at - s.last < SEEN_EVERY) return s;
  const next = { first: s?.first ?? w.at, last: w.at };
  putSetting(w.db, 'muse.seen', next, 'muse', w.at);
  if (!s)
    w.ledger({
      kind: 'note',
      actor: 'muse',
      what: 'Muse called the new Worker for the first time',
      why: 'Muse connected to its work orders (MUSE-PROTOCOL.md)',
      ref: 'work:hello',
      undoable: false,
    });
  return next;
}

export function hello(w: Writer): WorkHello {
  touch(w);
  return {
    agent: 'muse',
    scopes: ['work.claim', 'work.result', 'work.thread', 'work.files'],
    server_time: w.at,
  };
}

/** A claim with nothing to take: no order held, none queued that may be handed out, and Muse's
 * last call already noted within the hour (so the Briefing's "hasn't checked in" stays true to it).
 * Reads only: such a claim answers without a write, and the claims after it, until an order changes,
 * a retry's wait ends or the hour is up, without a database call. */
export function nothingToClaim(db: Db, now: number): boolean {
  // A claim since found nothing and no order changed: no database call (store.ts `idle`).
  if (now < store.idleUntil(db)) return true;
  const s = seen(db);
  const none = !!s && now - s.last < SEEN_IDLE && !store.heldOrders(db).length && !store.nextQueued(db, now);
  // It holds until the last call noted needs noting again (the Briefing's "hasn't checked in"), or
  // until the first retry waiting may be handed out.
  if (none && s)
    store.markIdle(db, Math.min(s.last + SEEN_IDLE, store.nextRetryAt(db, now) ?? Number.MAX_SAFE_INTEGER));
  return none;
}

/** POST /v1/work/claim: the oldest queued order while Muse holds fewer than three (`new`), else the
 * oldest it holds, with every one it holds; null when it holds none and none waits. */
export function claim(w: Writer): WorkClaim | null {
  touch(w);
  const holding = store.heldOrders(w.db);
  const o = holding.length < WORK_LIMITS.hold ? store.nextQueued(w.db, w.at) : null;
  if (o) {
    store.setStatus(w.db, o.id, {
      status: 'claimed',
      claimed_at: w.at,
      heartbeat_at: w.at,
      heartbeat_note: null,
      attempts: o.attempts + 1,
      invalid: 0,
      not_before: null,
    });
    changed(w, o.id);
    say(w, o, 'picked_up');
    holding.push(reread(w, o.id));
  }
  if (!holding.length) return null;
  const order = o ? (holding.at(-1) as store.OrderRow) : holding[0];
  return {
    order: { ...store.toOrder(order), instructions: MUSE_INSTRUCTIONS },
    held: holding.map((h) => store.toOrder(h)),
    new: o !== null,
  };
}

/** Lapsed back to the queue (or sent back by a retry) and not handed out again since: Muse's late
 * word on it still counts. */
const late = (o: store.OrderRow) => o.status === 'queued' && o.attempts > 0;

/** The order Muse holds: its own, of a kind it claims, and claimed, or late (above); a finished one
 * answers 409. */
export const held = (db: Db, id: string) => {
  const o = store.order(db, id);
  if (o?.assignee !== 'muse' || !(ASKED_KINDS as string[]).includes(o.kind)) throw new Fail('not_found');
  if (o.status !== 'claimed' && !late(o))
    throw new Fail('conflict', [{ path: 'status', issue: `it is ${o.status}, not claimed` }]);
  return o;
};

/** A late order Muse speaks of again is its own again, if it has room (else 409: finish one first). */
function retake(w: Writer, o: store.OrderRow): void {
  if (!late(o)) return;
  if (store.heldOrders(w.db).length >= WORK_LIMITS.hold)
    throw new Fail('conflict', [{ path: 'status', issue: `it went back to the queue; you hold ${WORK_LIMITS.hold}` }]);
  store.setStatus(w.db, o.id, { status: 'claimed', claimed_at: w.at, heartbeat_at: w.at, not_before: null });
  o.status = 'claimed';
  o.claimed_at = w.at;
}

/** A heartbeat, or a progress line (`note` from Muse's thread): the lease runs 30 minutes from now,
 * and the order is working. */
export function heartbeat(w: Writer, id: string, note: string | null) {
  touch(w);
  const o = held(w.db, id);
  retake(w, o);
  store.setStatus(w.db, id, {
    status: 'claimed',
    heartbeat_at: w.at,
    heartbeat_note: note === null ? o.heartbeat_note : note.slice(0, WORK_LIMITS.heartbeat_note),
  });
  changed(w, id);
  say(w, o, 'working');
  return { lease_until: w.at + LEASE };
}

/** What the schema can't say: an `open` path stays inside its app's folder (as a chip's must). */
function kindProblems(value: unknown): string[] {
  const open = (value as MuseResult).open;
  return open && chipPath(open.app, open.path) === null ? [`open.path: a path inside ${open.app}'s folder`] : [];
}

/** The refs of Muse's files its done line shows: those the result names (each one uploaded to this
 * order) first, then the rest it uploaded; every one when it names none. */
function shown(o: store.OrderRow, refs: string[] | undefined): string[] {
  const have = store.filesOf(o).map((f) => f.ref);
  if (refs === undefined) return have;
  const wrong = refs.flatMap((r, i) => (have.includes(r) && refs.indexOf(r) === i ? [] : [`files[${i}]`]));
  if (wrong.length) throw invalid(wrong[0], 'a file:<id> uploaded to this order, once');
  // The ones it names first, then every other file of the order: a file Muse uploaded is never left
  // on no message (a file is on one message, and only the done line carries Muse's).
  return [...refs, ...have.filter((r) => !refs.includes(r))];
}

/** PUT /v1/work/orders/:id/result: valid → done (and its conversation hears it, with the files);
 * invalid → 422 with every problem named, and the order stays Muse's to send again, until the third.
 * Taken late too: an order whose lease lapsed and that nobody took again. */
export function result(w: Writer, id: string, raw: unknown, refs?: string[]) {
  touch(w);
  const o = held(w.db, id);
  const files = shown(o, refs);
  const checked = validate(raw, WORK_KINDS[o.kind as WorkKind].schema);
  const problems = checked.problems.length ? checked.problems : kindProblems(checked.value);
  if (problems.length) {
    const tries = o.invalid + 1;
    const last = tries >= WORK_LIMITS.results;
    store.setStatus(w.db, id, {
      status: last ? 'rejected' : o.status,
      invalid: tries,
      result_valid: 0,
      result_errors_json: JSON.stringify(problems),
      ...(last ? { finished_at: w.at } : o.status === 'claimed' ? { heartbeat_at: w.at } : {}),
    });
    changed(w, id);
    if (last) {
      ledger(w, `Muse's result for "${o.title}" was rejected: ${problems.length} problems (${problems[0]})`, id);
      say(w, o, 'failed', { detail: LINES.rejected });
    }
    return { ok: false as const, problems, left: WORK_LIMITS.results - tries };
  }
  store.setStatus(w.db, id, {
    status: 'done',
    result_json: JSON.stringify(checked.value),
    result_valid: 1,
    result_errors_json: null,
    finished_at: w.at,
    not_before: null,
  });
  changed(w, id);
  ledger(w, `Muse finished "${o.title}"${late(o) ? ' (a late result)' : ''}`, id);
  say(w, o, 'done', { result: checked.value as MuseResult, files });
  return { ok: true as const };
}

/** POST /v1/work/orders/:id/fail: final, with Muse's reason in its conversation; with `retry`
 * (something that may work later) back to the queue while it has tries left. */
export function fail(w: Writer, id: string, reason: string, retry = false) {
  touch(w);
  const o = held(w.db, id);
  const status = retry && o.attempts < WORK_LIMITS.attempts ? 'queued' : 'failed';
  store.setStatus(w.db, id, {
    status,
    claimed_at: null,
    heartbeat_at: null,
    heartbeat_note: reason.slice(0, WORK_LIMITS.heartbeat_note),
    // A retry waits 15 minutes for each claim it has had, so a passing trouble can pass.
    ...(status === 'failed'
      ? { finished_at: w.at, not_before: null }
      : { not_before: w.at + WORK_LIMITS.retry_wait_min * MINUTE * Math.max(1, o.attempts) }),
  });
  changed(w, id);
  if (status === 'failed') {
    ledger(w, `"${o.title}" failed after ${o.attempts} tries: ${reason}`, id);
    say(w, o, 'failed', { detail: failedLine(reason) });
  }
  return { status };
}

const ended = (w: Writer, o: store.OrderRow, status: 'expired' | 'failed', what: string, line: string) => {
  store.setStatus(w.db, o.id, { status, finished_at: w.at });
  changed(w, o.id);
  ledger(w, `"${o.title}" ${what}`, o.id);
  say(w, o, 'failed', { detail: line });
};

/** The tick: upload batches 30 minutes quiet close as done; deadlines; claims past their time
 * limit; the "2 hours" line; lapsed leases. */
export function tick(w: Writer): void {
  for (const o of store.open(w.db)) {
    if (o.kind === 'muse.upload_batch') closeBatch(w, o);
    else if (o.deadline_at <= w.at) ended(w, o, 'expired', 'expired: not finished by its deadline', LINES.expired);
    else if (o.status !== 'claimed') continue;
    else if ((o.claimed_at ?? w.at) + store.limitOf(o) <= w.at)
      ended(w, o, 'expired', 'ran past its time limit', LINES.timed_out);
    else if ((o.heartbeat_at ?? 0) + LEASE <= w.at) {
      const status = o.attempts >= WORK_LIMITS.attempts ? 'failed' : 'queued';
      store.setStatus(w.db, o.id, {
        status,
        claimed_at: null,
        heartbeat_at: null,
        ...(status === 'failed' ? { finished_at: w.at } : {}),
      });
      changed(w, o.id);
      if (status === 'failed') say(w, o, 'failed', { detail: LINES.lapsed });
    } else if (o.slow_at === null && (o.claimed_at ?? w.at) + WORK_LIMITS.slow_h * HOUR <= w.at) {
      store.setStatus(w.db, o.id, { status: 'claimed', slow_at: w.at });
      saySlow(w, o);
    }
  }
}
