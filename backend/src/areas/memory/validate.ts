// Memory's provenance rules, enforced by the Worker (MEMORY.md §6, M1–M17), each a small function
// with its own test. A broken rule throws `Reject` with its reason; the batch lists it and applies
// the other ops (API.md §11.13). M1 (origin from the principal) is how messages are written; M9–M10
// route to the owner and wait for proposals (P4), so they reject with `proposal_required`; M13's
// one-claim half is the weekly in-session review. M8 and M14 no longer refuse (owner ruling
// 2026-11-03: the mind may write anything down): a sensitive guess is stored private and never
// raised (fact-ops.ts `flags`); a guess from a clean session is kept at once (2026-11-22). M11 labels instead of refusing (2026-11-02): a
// session that read outside text writes, and what it writes is `outside` (`label` below), which
// M11a–e keep out of the profile, the briefing's first sections and the rules until the owner keeps it.
import * as z from 'zod/mini';
import {
  FACT_ABOUT,
  FACT_KIND_NAMES,
  type FactSource,
  MEMORY_LIMITS,
  type MemoryReason,
  OWNER_ONLY_TAGS,
  type Provenance,
  SENSITIVE_TAGS,
} from '../../../../shared/contract/memory.ts';
import { neverStored } from '../../../../shared/contract/never-stored.ts';
import { ownersWords } from '../../../../shared/contract/owner-words.ts';
import type { Db } from '../../objects/base';
import { messageHeld } from '../conversation/held';
import { messageOrigin } from '../conversation/store';
import { item as importItem } from '../import/store';
import { byId as ledgerRow } from '../ledger/store';
import { taintedAt } from '../mind/guards';
import { dayNote, notedBy } from './notes';
import { type FactRow, provenanceOf } from './store';

export class Reject extends Error {
  constructor(readonly reason: MemoryReason) {
    super(reason);
  }
}

/** Who is writing, as the rules need it. `selfLedger` is the op's own ledger id: from a device
 * an op without evidence cites it (MEMORY.md §12). */
export interface OpContext {
  db: Db;
  at: number;
  device: boolean;
  /** The session read outside text (its own taint, one its claim took over, or a later one of its
   * role, mind/guards.ts): what it writes is labelled `outside` (M11). */
  tainted: boolean;
  /** M12: the session's constitution file was missing (its pin cannot hold). */
  lawsBroken: boolean;
  selfLedger: string;
  /** The `rollup:` refs the batch cites, counted again by the senses before the transaction
   * (rollups.ts): ref → n. A ref not here counts nothing. */
  rollups?: Record<string, number>;
}

/** M5: an `observed` fact rests on at least this many of the owner's own events (10 until 2026-12-11). */
export const OBSERVED_EVENTS = 3;

const id = z.string().check(z.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/));
const ref = z.string().check(z.maxLength(240));
const refs = z.array(ref).check(z.maxLength(40));
const text = z.string().check(z.minLength(1), z.maxLength(4_000));
const tag = z.string().check(z.regex(/^[a-z][a-z0-9_-]{0,23}$/));
const fields = {
  kind: z.enum(FACT_KIND_NAMES),
  subject: z.optional(z.string().check(z.minLength(1), z.maxLength(64))),
  source: z.enum(['user', 'observed', 'inferred']),
  about: z.optional(z.enum(FACT_ABOUT)),
  tags: z.optional(z.array(tag).check(z.maxLength(MEMORY_LIMITS.tags_max))),
  valid_from: z.optional(z.number().check(z.int(), z.gte(0))),
  sensitivity: z.optional(z.union([z.literal(0), z.literal(1)])),
  may_raise: z.optional(z.boolean()),
};

export const OP_SCHEMAS = {
  add: z.strictObject({ op: z.literal('add'), id, text, evidence: refs, ...fields }),
  confirm: z.strictObject({ op: z.literal('confirm'), id, evidence: z.optional(refs) }),
  supersede: z.strictObject({
    op: z.literal('supersede'),
    id,
    reason: z.optional(z.string().check(z.minLength(1), z.maxLength(140))),
    new: z.strictObject({
      id,
      text,
      evidence: refs,
      kind: z.optional(fields.kind),
      source: z.optional(fields.source),
      subject: fields.subject,
      about: fields.about,
      tags: fields.tags,
      valid_from: fields.valid_from,
      sensitivity: fields.sensitivity,
      may_raise: fields.may_raise,
    }),
  }),
  pin: z.strictObject({ op: z.literal('pin'), id, pinned: z.boolean() }),
  may_raise: z.strictObject({ op: z.literal('may_raise'), id, value: z.boolean() }),
  forget: z.strictObject({ op: z.literal('forget'), id }),
};
export type OpName = keyof typeof OP_SCHEMAS;
export type ParsedOp = { [K in OpName]: z.output<(typeof OP_SCHEMAS)[K]> }[OpName];

/** One op's shape; anything else is `bad_op`. Text is one line (so no fact can fake a briefing
 * section marker) and M13 caps it at 280 characters. */
export function parseOp(raw: unknown): ParsedOp {
  const name = (raw as { op?: unknown } | null)?.op;
  if (typeof name !== 'string' || !Object.hasOwn(OP_SCHEMAS, name)) throw new Reject('bad_op');
  const out = OP_SCHEMAS[name as OpName].safeParse(raw);
  if (!out.success) throw new Reject('bad_op');
  const op = out.data as ParsedOp;
  if (op.op === 'add') op.text = claim(op.text);
  if (op.op === 'supersede') op.new.text = claim(op.new.text);
  return op;
}

/** Whitespace folded to single spaces; other control characters refused; ≤ 280 (M13); nothing
 * MEMORY.md §13 says is never stored (keys, tokens, card or bank numbers, passwords). */
export function claim(t: string): string {
  const one = t.replace(/\s+/g, ' ').trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
  if (!one || /[\u0000-\u001f\u007f]/.test(one)) throw new Reject('bad_op');
  if (one.length > MEMORY_LIMITS.fact_text) throw new Reject('too_long');
  if (neverStored(one)) throw new Reject('never_stored');
  return one;
}

const REF = /^([a-z][a-z0-9]{1,15}):([A-Za-z0-9._:/-]{1,160})(#[A-Za-z0-9._:-]{1,64})?$/;

interface Cited {
  ref: string;
  /** When a cited message was written (null for other refs). */
  at: number | null;
  /** The owner's own words: an owner-device or imported owner message, or an owner ledger row
   * from a device op. */
  owner: boolean;
  /** A message (or the device's own ledger row), the kind M3 needs at least one of. */
  words: boolean;
  /** The owner's events it stands for (M5): a rollup's recount; 0 for anything else. */
  events: number;
}

/** M2 and M6: every cited id exists (else `bad_evidence`), is a kind memory may cite, and is not
 * Muse or outside text. `unknown_ref` is kept for the fact an op names. */
function cite(ctx: OpContext, r: string): Cited {
  const m = REF.exec(r);
  if (!m) throw new Reject('bad_evidence');
  const [, kind, key] = m;
  if (kind === 'msg') {
    const msg = messageOrigin(ctx.db, key);
    if (!msg) throw new Reject('bad_evidence');
    if (msg.author === 'muse' || msg.origin === 'muse') throw new Reject('tainted_evidence');
    // M17: nothing from a conversation off the record, or a deleted one, ever becomes memory
    // (conversation/held.ts): not a fact, a rule, a confirm or a supersede, from anyone.
    const held = messageHeld(ctx.db, key, ctx.at);
    if (held === 'off_record') throw new Reject('off_record_evidence');
    if (held === 'deleted') throw new Reject('deleted_evidence');
    const owner = msg.author === 'owner' && (msg.origin === 'owner_device' || msg.origin === 'import');
    return { ref: r, at: msg.created_at, owner, words: owner, events: 0 };
  }
  if (kind === 'day') {
    const note = dayNote(ctx.db, key);
    if (!note) throw new Reject('bad_evidence');
    // M11d: a note a session that read outside text wrote is shown, marked, but is never evidence
    // (M6). By its own label (the session's record is pruned 90 days after it ends); a note with
    // none (an older Worker's) by that record, as before Core step 32.
    if (notedBy(note) === 'outside') throw new Reject('tainted_evidence');
    const taint = note.provenance || note.written_by === 'owner' ? null : taintedAt(ctx.db, note.written_by);
    if (taint !== null && taint <= note.written_at) throw new Reject('tainted_evidence');
    return { ref: r, at: null, owner: false, words: false, events: 0 };
  }
  if (kind === 'ledger') {
    if (!ctx.device) throw new Reject('bad_evidence');
    if (key === ctx.selfLedger) return { ref: r, at: ctx.at, owner: true, words: true, events: 0 };
    const row = ledgerRow(ctx.db, key);
    if (!row) throw new Reject('bad_evidence');
    return { ref: r, at: null, owner: row.actor === 'owner', words: row.actor === 'owner', events: 0 };
  }
  if (kind === 'import') {
    // A raw imported document (the old notebook, MEMORY.md §14): evidence of what the old system
    // held, never the owner's own words, so a fact citing only it is not `user`.
    if (!importItem(ctx.db, key)) throw new Reject('bad_evidence');
    return { ref: r, at: null, owner: false, words: false, events: 0 };
  }
  if (kind === 'rollup') {
    // M5 (MEMORY.md §4): a routine of the senses, counted again before the batch (rollups.ts); one
    // the senses don't know, or that counts fewer than 10 events, is no evidence at all.
    const n = ctx.rollups?.[r];
    if (n === undefined || n < OBSERVED_EVENTS) throw new Reject('bad_evidence');
    return { ref: r, at: null, owner: false, words: false, events: n };
  }
  // Single events live in the Senses object and can't be checked inside Core's transaction, so they
  // aren't accepted; their counts come as `rollup:` refs.
  throw new Reject('bad_evidence');
}

/** The newest of the owner's own messages among checked refs (null: none). */
export function newestOwnerWords(ctx: OpContext, refs: string[]): number | null {
  let newest: number | null = null;
  for (const r of refs) {
    if (!r.startsWith('msg:')) continue;
    const c = cite(ctx, r);
    if (c.owner && c.at !== null && (newest === null || c.at > newest)) newest = c.at;
  }
  return newest;
}

/** The evidence of one op, checked against its source (M2, M3, M5, M6). From a device, no
 * evidence means the op's own ledger row. Returns the refs to store. */
export function evidence(ctx: OpContext, given: string[] | undefined, source: FactSource): string[] {
  let list = [...new Set((given ?? []).map((r) => r.trim()).filter(Boolean))];
  if (!list.length && ctx.device) list = [`ledger:${ctx.selfLedger}`];
  if (list.length < 1 || list.length > MEMORY_LIMITS.evidence_max) throw new Reject('bad_evidence');
  const cited = list.map((r) => cite(ctx, r));
  if (source === 'user' && !(cited.every((c) => c.owner) && cited.some((c) => c.words)))
    throw new Reject('not_owner_evidence');
  if (source === 'observed' && cited.reduce((n, c) => n + c.events, 0) < OBSERVED_EVENTS)
    throw new Reject('too_little_evidence');
  // M2 / MEMORY.md §4: an inferred fact rests on the owner's words, day notes or imports, never
  // on the mind's or the system's own messages.
  if (source === 'inferred' && cited.some((c) => c.ref.startsWith('msg:') && !c.owner))
    throw new Reject('bad_evidence');
  return list;
}

export interface FactShape {
  kind: string;
  source: FactSource;
  about: string;
  tags: string[];
  sensitivity: 0 | 1;
  provenance: Provenance;
}

/** M11, the label a new version gets: the owner's own (device) writes are `owner`; a session that
 * read outside text writes `outside`, unless `own` (a `user` fact in the owner's own words from the
 * owner-device message it cites, `ownWords`); otherwise `observed` for an observed or an inferred
 * fact (what the mind worked out is kept at once, at its lower confidence: owner, 2026-11-22;
 * a sensitive guess, `sensitive`, stays `outside`),
 * `owner` for a `user` one (whose evidence M3 holds to the owner's own words). M11e: a new version
 * of an `outside` fact stays `outside` from the mind, clean or not; only the owner's tap makes it
 * `owner`. */
export function label(
  ctx: OpContext,
  source: FactSource,
  old: FactRow | null,
  own = false,
  sensitive = false,
): Provenance {
  if (ctx.device) return 'owner';
  if (ctx.tainted && !own) return 'outside';
  // A sensitive guess (M14) still waits for the owner's keep: faith, health and people only from their words.
  if (source === 'inferred' && sensitive) return 'outside';
  if (old && provenanceOf(old) === 'outside') return 'outside';
  return source === 'user' ? 'owner' : 'observed';
}

/** Whether a new `user` fact is the owner's own words from an owner-device message it cites
 * (shared/contract/owner-words.ts, the owner's decisions of 2026-11-11 and 2026-11-22): what a
 * session that read outside text may still keep, and `label` then calls it `owner`. */
export function ownWords(ctx: OpContext, source: FactSource, text: string, given?: string[]): boolean {
  if (source !== 'user') return false;
  return (given ?? []).some((r) => {
    const m = REF.exec(r.trim());
    if (m?.[1] !== 'msg') return false;
    const from = messageOrigin(ctx.db, m[2]);
    return from?.author === 'owner' && from.origin === 'owner_device' && ownersWords(text, from.body);
  });
}

/** The content rules: M4 and M12 for rules, M11c for outside text, M7 for faith and people. */
export function content(ctx: OpContext, f: FactShape): void {
  if (f.kind === 'rule' && f.source !== 'user') throw new Reject('rule_needs_owner');
  if (f.kind === 'rule' && f.provenance === 'outside') throw new Reject('outside_rule');
  if (f.kind === 'rule' && ctx.lawsBroken && !ctx.device) throw new Reject('laws_unpinned');
  const ownerOnly = f.about === 'person' || f.tags.some((t) => (OWNER_ONLY_TAGS as readonly string[]).includes(t));
  if (ownerOnly && f.source !== 'user') throw new Reject('needs_owner_words');
}

/** M11c's second half: an `outside` version never replaces an `owner` or `observed` one (the
 * owner's words would leave the profile on outside say-so, and the owner's Forget of the change
 * would take the lineage with it). The mind adds it as a new fact instead, which waits for the
 * owner's keep; replacing an `outside` version (its own, or one still waiting) is allowed. Superseding
 * a rule is M11c's first half (fact-ops.ts). */
export function noDisplace(old: FactRow, provenance: Provenance): void {
  if (provenance === 'outside' && provenanceOf(old) !== 'outside') throw new Reject('outside_supersede');
}

/** pin, may_raise and forget are the owner's alone. */
export function owner(ctx: OpContext): void {
  if (!ctx.device) throw new Reject('device_only');
}

/** M14 (2026-11-03): a guess about something sensitive (a sensitive tag, or sensitivity 1) is kept
 * private and never raised unprompted; the owner may lift either on the Memory page. */
export const sensitiveGuess = (source: FactSource, tags: string[], sensitivity: 0 | 1): boolean =>
  source === 'inferred' && (sensitivity === 1 || tags.some((t) => (SENSITIVE_TAGS as readonly string[]).includes(t)));
