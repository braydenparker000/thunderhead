// What the owner's conversation hears about an order (HOME.md §6.6, MUSE-PROTOCOL.md): one line per
// state it reaches, in order (asked → picked up → working → done, failed or cancelled; a step back to
// the queue says nothing and is not said again), and once "Muse has been on this 2 hours.", posted by
// the Worker in the commit that changes the order, so it works while the mind sleeps. A line goes to
// today's conversation: the order's own while that day lasts, the next one once the day has rolled,
// so the news is where the owner looks. Done is Muse's own message (author `muse`, outside text)
// with an Open chip and the files Muse uploaded to the order; the rest are system lines. An `@muse`
// order's lines answer the owner's message, and its first says its place in the queue; an order the
// mind placed (no message; the mind tells the owner it asked) has the same lines from pickup on,
// each system line naming its title (2026-12-11: before, it said nothing here).
import type { Chip } from '../../../../shared/contract/api';
import { APPS, appBuilt } from '../../../../shared/contract/feed.ts';
import type { MuseResult, TaskState } from '../../../../shared/contract/work.ts';
import { uuidv7 } from '../../lib/ids';
import type { Writer } from '../../objects/commit';
import { ownerTz } from '../conversation/day';
import { today } from '../conversation/ops';
import * as convo from '../conversation/store';
import * as files from '../files/store';
import { filesOf, type OrderRow, setSaid } from './store';

const RANK: Record<TaskState, number> = { asked: 0, picked_up: 1, working: 2, done: 3, failed: 3, cancelled: 3 };

/** The Worker's words, one per state (a failure's are Muse's own reason when it gave one). */
export const LINES = {
  asked: "Asked Muse. I'll tell you when it lands.",
  picked_up: 'Muse picked it up.',
  working: 'Muse is working on it.',
  cancelled: "Cancelled. Muse won't do it.",
  expired: "Muse didn't get to it in time.",
  lapsed: 'Muse stopped answering about it.',
  timed_out: 'Muse ran out of time on it.',
  slow: 'Muse has been on this 2 hours.',
  rejected: "Muse's answer didn't pass the checks, so I left it out.",
  /** An `@muse` whose words hold what never leaves (MEMORY.md §13): no order is made. */
  withheld: "I didn't ask Muse: that looks like a password or a key, and those stay here.",
} as const;

/** The `@muse` answer: with others ahead of it in the queue, how many. */
export const askedLine = (ahead: number) =>
  ahead > 0
    ? `Asked Muse: ${ahead === 1 ? 'one order is' : `${ahead} orders are`} ahead of it. I'll tell you when it lands.`
    : LINES.asked;

/** "Muse couldn't do it: <its reason>." */
export const failedLine = (reason: string) => {
  const r = reason.trim().replace(/\s+/g, ' ');
  return `Muse couldn't do it: ${r}${/[.!?]$/.test(r) ? '' : '.'}`;
};

const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;

/** "Muse added 41 songs from 3 artists." and Muse's note after it. */
export function doneLine(r: MuseResult): string {
  const a = r.added ?? {};
  const parts: string[] = [];
  if (a.songs) parts.push(a.artists ? `${n(a.songs, 'song')} from ${n(a.artists, 'artist')}` : n(a.songs, 'song'));
  else if (a.artists) parts.push(n(a.artists, 'artist'));
  if (a.episodes) parts.push(n(a.episodes, 'episode'));
  if (a.files) parts.push(n(a.files, 'file'));
  const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  const head = what ? `Muse added ${what}.` : 'Muse is done.';
  const note = (r.note ?? '').trim().replace(/\s+/g, ' ');
  return note ? `${head} ${note}` : head;
}

/** The Open chip: where Muse said to look, else the app the words were about (the spec's hint). */
export function chipOf(r: MuseResult, hint: unknown): Chip | null {
  const open = r.open ?? (typeof hint === 'string' && appBuilt(hint) ? { app: hint, path: APPS[hint].path } : null);
  return open ? { label: `Open in ${APPS[open.app].name}`, app: open.app, path: open.path } : null;
}

/** A line about an order the mind placed names it, since it answers no message. */
const named = (o: OrderRow, line: string) =>
  o.message_id ? line : `“${o.title.replace(/\s+/g, ' ').trim()}”: ${line}`;

/** One line about `o` in today's conversation (answering its message when it has one). */
function post(
  w: Writer,
  o: OrderRow,
  body: string,
  state: TaskState,
  extra: { chip?: Chip | null; muse?: boolean; files?: string[] } = {},
) {
  const id = uuidv7(w.at);
  // In the order given (the ones the result names first, ops.ts `shown`).
  const all = extra.files?.length ? filesOf(o) : [];
  const attachments = (extra.files ?? []).flatMap((ref) => all.filter((f) => f.ref === ref));
  convo.insertMessage(w.db, {
    id,
    thread_id: today(w, ownerTz(w.db, 'UTC')).id,
    author: extra.muse ? 'muse' : 'system',
    origin: extra.muse ? 'muse' : 'system',
    kind: 'text',
    body,
    meta: { work: { id: o.id, state }, ...(extra.chip ? { chip: { ...extra.chip } } : {}) },
    reply_to: o.message_id,
    created_at: w.at,
    device_id: null,
    session_id: null,
    req_sha256: '',
    ...(attachments.length ? { attachments } : {}),
  });
  // Muse's files go to its done line (a file is on one message, then never moves).
  if (attachments.length)
    files.attach(
      w.db,
      attachments.map((f) => f.ref.slice('file:'.length)),
      id,
    );
  w.change('message', `msg:${id}`);
}

/** Posts the line for `state` if the order's conversation hasn't heard it or a later one. `detail`
 * is a failure's words; `result` the done one's, with `files` the refs of Muse's files it shows. */
export function say(
  w: Writer,
  o: OrderRow,
  state: TaskState,
  extra: { detail?: string; result?: MuseResult; files?: string[] } = {},
) {
  if (o.said && RANK[o.said] >= RANK[state]) return;
  // The mind says that it asked; the Worker says the rest.
  if (state === 'asked' && !o.message_id) return;
  const done = state === 'done' && extra.result ? extra.result : null;
  const spec = JSON.parse(o.spec_json) as { app?: unknown };
  if (done)
    post(w, o, named(o, doneLine(done)), state, { chip: chipOf(done, spec.app), muse: true, files: extra.files });
  else {
    const line =
      state === 'failed' ? (extra.detail ?? LINES.expired) : state === 'done' ? 'Muse is done.' : LINES[state];
    post(w, o, named(o, line), state);
  }
  setSaid(w.db, o.id, state);
  o.said = state;
}

/** "Muse has been on this 2 hours.": once per order (the tick marks it). */
export function saySlow(w: Writer, o: OrderRow) {
  post(w, o, named(o, LINES.slow), 'working');
}

/** The `@muse` order's first line, with its place in the queue. */
export function sayAsked(w: Writer, o: OrderRow, ahead: number) {
  post(w, o, askedLine(ahead), 'asked');
  setSaid(w.db, o.id, 'asked');
  o.said = 'asked';
}

/** A line about an `@muse` that made no order (withheld words): it answers that message. */
export function sayOnly(w: Writer, messageId: string, body: string): void {
  const id = uuidv7(w.at);
  convo.insertMessage(w.db, {
    id,
    thread_id: today(w, ownerTz(w.db, 'UTC')).id,
    author: 'system',
    origin: 'system',
    kind: 'text',
    body,
    meta: { line: 'muse_withheld' },
    reply_to: messageId,
    created_at: w.at,
    device_id: null,
    session_id: null,
    req_sha256: '',
  });
  w.change('message', `msg:${id}`);
}
