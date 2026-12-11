// How a work order is placed (MUSE-PROTOCOL.md): the owner's `@muse` in the chat, with their message
// (core.ts), under their own authority, never gated; or the mind's PUT /v1/work/orders/:id, under
// the standing permission `muse.order` (Tell by default) from a clean session, or from one that read
// outside text when its words are the owner's own from the message it names (owner, 2026-11-22).
// Neither sends on what MEMORY.md §13 says is never stored.

import type { Message } from '../../../../shared/contract/api';
import { neverStored } from '../../../../shared/contract/never-stored.ts';
import { ownersWords } from '../../../../shared/contract/owner-words.ts';
import type { Permit } from '../../../../shared/contract/permits.ts';
import {
  ASKED_KINDS,
  hintOf,
  WORK_KINDS,
  WORK_LIMITS,
  type WorkKind,
  type WorkOrder,
  type WorkOrderPut,
} from '../../../../shared/contract/work.ts';
import { uuidv7 } from '../../lib/ids';
import { Fail, invalid } from '../../lib/result';
import { DAY, MINUTE } from '../../lib/time';
import { type Caller, isMind } from '../../objects/caller';
import type { Writer } from '../../objects/commit';
import { messageById, messageOrigin } from '../conversation/store';
import { answerOne } from '../conversation/store-threads';
import { claimedSession } from '../mind/guards';
import { gate, positionFor, withPermit } from '../mind/permit';
import { SOURCE_MS } from '../reminders/ops';
import { LINES, sayAsked, sayOnly } from './lines';
import { mentionWords } from './mention';
import * as store from './store';

const changed = (w: Writer, id: string) => w.change('work', `work:${id}`);
const reread = (w: Writer, id: string) => store.order(w.db, id) as store.OrderRow;

/** What a mind may send towards Muse: only from a claimed session of its role that has read no
 * outside content (an order reaches another agent), or, from one that has, when `said` holds only
 * the owner's own words from the message it names (the reminders' test); and nothing MEMORY.md §13
 * says is never stored. The owner's device may always. */
export function toMuse(
  w: Writer,
  c: Caller,
  path: string,
  value: unknown,
  said?: { texts: string[]; from?: string },
): void {
  if (
    c.who !== 'D' &&
    claimedSession(w.db, c.session_id, c.who === 'N' ? 'night' : 'chat').tainted &&
    !ownOrder(w, said)
  )
    throw new Fail('session_tainted');
  if (neverStored(JSON.stringify(value))) throw invalid(path, 'never_stored');
}

/** Every text is the owner's own words from `from`: an owner-device message of the last 48 hours. */
function ownOrder(w: Writer, said?: { texts: string[]; from?: string }): boolean {
  const m = said?.from ? messageOrigin(w.db, said.from) : null;
  if (!m || m.author !== 'owner' || m.origin !== 'owner_device' || m.created_at < w.at - SOURCE_MS) return false;
  return (said?.texts ?? []).every((t) => ownersWords(t, m.body));
}

/** The standing permission an order of `kind` is taken under: Muse orders, or, for a kind that
 * carries the owner's data, the reach-people floor (marked on the kind, `personal`). */
const orderAction = (kind: string) => (WORK_KINDS[kind as WorkKind]?.personal ? 'muse.order_personal' : 'muse.order');

/** The order as placed, with its place in the queue (the open orders, oldest first). */
function placed(w: Writer, id: string): WorkOrder {
  return store.toOrder(reread(w, id), store.queuePlaces(store.open(w.db), w.at).get(id) ?? null);
}

/** PUT /v1/work/orders/:id from the mind. The same id with the same order again is fine. */
export function create(
  w: Writer,
  c: Caller,
  id: string,
  r: WorkOrderPut,
): { order: WorkOrder; created: boolean; permit?: Permit } {
  const had = store.order(w.db, id);
  if (had) {
    if (had.kind !== r.kind || had.title !== r.title) throw new Fail('conflict');
    // No ledger row keeps an order's permit: the position as it stands now.
    const action = orderAction(had.kind);
    const permit: Permit | null = isMind(c) ? { action, class: 'muse', position: positionFor(w.db, action) } : null;
    return { order: placed(w, id), created: false, ...(permit ? { permit } : {}) };
  }
  if (!(ASKED_KINDS as string[]).includes(r.kind)) throw invalid('kind', `one of ${ASKED_KINDS.join(', ')}`);
  toMuse(w, c, 'spec', [r.title, r.spec], { texts: [r.title, r.spec.words], from: r.source_message_id });
  if (JSON.stringify(r.spec).length > WORK_LIMITS.spec_bytes)
    throw invalid('spec', `at most ${WORK_LIMITS.spec_bytes} bytes`);
  if (r.deadline_at <= w.at + 5 * MINUTE || r.deadline_at > w.at + WORK_LIMITS.deadline_days * DAY)
    throw invalid('deadline_at', `from 5 minutes to ${WORK_LIMITS.deadline_days} days from now`);
  const limit = r.time_limit_min === undefined ? null : r.time_limit_min * MINUTE;
  if (limit !== null && (limit < WORK_LIMITS.time_limit_min * MINUTE || limit > r.deadline_at - w.at))
    throw invalid('time_limit_min', `from ${WORK_LIMITS.time_limit_min} minutes to the deadline`);
  // A card approves the kind, title and spec; the deadline is left out, so an order approved a
  // day later can still be sent with a deadline that is in the future then.
  const g = gate(w, c, orderAction(r.kind), { kind: r.kind, title: r.title, spec: r.spec }, `work:${id}`);
  store.insertOrder(w.db, {
    id,
    kind: r.kind,
    title: r.title,
    spec: r.spec,
    deadline_at: r.deadline_at,
    created_by: c.session_id ?? c.actor,
    at: w.at,
    time_limit_ms: limit,
  });
  changed(w, id);
  return withPermit({ order: placed(w, id), created: true }, g);
}

/** `muse.order_personal` (shared/contract/verbs-mind.ts), after its reach-people card: a
 * `muse.request` marked `personal`, by the same rules as the mind's other orders (a clean session,
 * nothing never stored), with the verb's id and the owner's deadline (7 days). */
export function placePersonal(w: Writer, c: Caller, id: string, a: { title: string; words: string; app?: string }) {
  const spec = { v: 1, words: a.words, ...(a.app ? { app: a.app } : {}) };
  toMuse(w, c, 'args', [a.title, spec]);
  if (store.order(w.db, id)) throw new Fail('conflict');
  store.insertOrder(w.db, {
    id,
    kind: 'muse.request',
    title: a.title,
    spec,
    deadline_at: w.at + WORK_LIMITS.owner_deadline_days * DAY,
    created_by: c.session_id ?? c.actor,
    at: w.at,
    personal: true,
  });
  changed(w, id);
}

/** The owner's first 60 characters of words, as the task's title. */
export function titleOf(words: string): string {
  const one = words.replace(/\s+/g, ' ').trim();
  return one.length <= WORK_LIMITS.title_words ? one : `${one.slice(0, WORK_LIMITS.title_words).trimEnd()}…`;
}

/** The owner's `@muse` (PUT /v1/messages/:id with `mention: 'muse'`, already stored and checked):
 * a `muse.request` with their words, made under their own authority (the owner's writes are never
 * gated), linked to the message, which this answers with the first line and its place in the queue
 * (lines.ts). Words holding what never leaves make no order, and a line says why. Returns the
 * message as it now stands. */
export function fromMention(w: Writer, m: Message): Message {
  const words = (mentionWords(m.body) ?? m.body.trim()).slice(0, WORK_LIMITS.words);
  answerOne(w.db, m.id, w.at);
  if (neverStored(words)) sayOnly(w, m.id, LINES.withheld);
  else {
    const id = uuidv7(w.at);
    const app = hintOf(words);
    store.insertOrder(w.db, {
      id,
      kind: 'muse.request',
      title: titleOf(words),
      spec: { v: 1, words, ...(app ? { app } : {}) },
      deadline_at: w.at + WORK_LIMITS.owner_deadline_days * DAY,
      created_by: 'owner',
      at: w.at,
      message_id: m.id,
    });
    changed(w, id);
    const place = store.queuePlaces(store.open(w.db), w.at).get(id) ?? 1;
    sayAsked(w, reread(w, id), place - 1);
  }
  const {
    req_sha256: _h,
    session_id: _s,
    ...now
  } = messageById(w.db, m.id) as NonNullable<ReturnType<typeof messageById>>;
  return now;
}
