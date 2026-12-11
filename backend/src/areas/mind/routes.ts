// /v1/mind (API.md §11.8): the typing pre-warm from the phone, and the session routes the `th` CLI
// calls. The key's role is what counts; a body `role` that differs is 403 (RUNTIME.md §4.3). The
// night shift's run (`th night`) and its input, a closed day in parts (`th day`), are night-only.
import { Hono } from 'hono';
import * as z from 'zod/mini';
import type {
  BriefResponse,
  DayStats,
  MindNightRequest,
  MindNightResponse,
  MindNoteResponse,
  Page,
  PendingResponse,
  WakeItem,
} from '../../../../shared/contract/api';
import { MIND_STATUS_LIMITS, MIND_USE_KINDS } from '../../../../shared/contract/feed.ts';
import type { GrowthResponse } from '../../../../shared/contract/growth.ts';
import type { LimitedStatusRequest } from '../../../../shared/contract/limits.ts';
import {
  NIGHT_CURSOR_MAX,
  NIGHT_DAY_PARTS,
  NIGHT_PAGE_MAX,
  type NightDayPart,
} from '../../../../shared/contract/night.ts';
import { UUID7 } from '../../../../shared/contract/verb-spec.ts';
import { type AppEnv, guard } from '../../http/auth';
import { callerOf } from '../../http/caller';
import { ApiError } from '../../http/errors';
import { inSandbox } from '../../http/sandbox';
import { json, parse } from '../../http/validate';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import { value } from '../../lib/result';
import { coreObject } from '../../objects/core';
import { fresh } from '../../objects/rpc';
import { gatherGrowth } from './growth-gather';
import { fireWake } from './wakeup';

const ROLE = { C: 'chat', N: 'night', R: 'reflex' } as const;
const text = (max: number) => z.string().check(z.minLength(1), z.maxLength(max));

const briefBody = z.strictObject({
  claim: z.boolean(),
  session_id: z.string().check(z.regex(/^[A-Za-z0-9_.:-]{1,120}$/)),
  role: z.enum(['chat', 'night', 'reflex']),
  constitution_sha256: z.string().check(z.regex(/^[0-9a-f]{64}$|^none$/)),
  th_version: text(40),
});
const L = MIND_STATUS_LIMITS;
/** One thing the mind draws on (the working card's chips, HOME.md §4.13). The id is never shown;
 * a source's is its https URL (the phone shows only the host), a day's its date, a file's its id,
 * a search has none; the rest carry no spaces. */
const useItem = z
  .strictObject({
    kind: z.enum(MIND_USE_KINDS),
    id: z.optional(z.string().check(z.minLength(1), z.maxLength(L.id), z.regex(/^\S+$/))),
    label: text(L.label),
  })
  .check(
    z.refine((u) => u.kind !== 'source' || u.id === undefined || /^https:\/\/[^/\s]+/.test(u.id), 'https URL'),
    z.refine((u) => u.kind !== 'day' || u.id === undefined || /^\d{4}-\d{2}-\d{2}$/.test(u.id), 'a day: YYYY-MM-DD'),
    z.refine((u) => u.kind !== 'file' || u.id === undefined || UUID7.test(u.id), "a file's id"),
    z.refine((u) => u.kind !== 'search' || u.id === undefined, 'a search has no id: its label says what'),
  );
const statusBody = z.strictObject({
  state: z.enum(['working', 'listening', 'stopping', 'limited']),
  thread_id: z.optional(z.string().check(z.maxLength(40))),
  note: z.optional(text(L.note)),
  title: z.optional(text(L.title)),
  using: z.optional(z.array(useItem).check(z.maxLength(L.using))),
  error: z.optional(text(60)),
  resets_at: z.optional(z.number().check(z.int(), z.positive())),
  ack: z.optional(z.array(z.string().check(z.minLength(1), z.maxLength(40))).check(z.maxLength(50))),
}) satisfies z.ZodMiniType<LimitedStatusRequest>;
const noteBody = z.strictObject({
  id: z.string().check(z.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)),
  thread_id: z.optional(z.string().check(z.maxLength(40))),
  body: text(1_200).check(z.refine((b) => b.trim().split(/\s+/).length <= 120, 'at most 120 words')),
  open_items: z
    .array(z.strictObject({ text: text(200), ref: z.optional(z.string().check(z.maxLength(200))) }))
    .check(z.maxLength(10)),
});
const taintBody = z.strictObject({ source: text(40), ref_kind: z.optional(z.enum(['url', 'file', 'comment'])) });
const wakesQuery = z.object({ limit: z.optional(z.coerce.number().check(z.int(), z.gte(1), z.lte(200))) });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: the shape, and it reads back as itself (no month 00 or 31 June). */
const realDay = (d: string) => {
  const t = DAY.test(d) ? Date.parse(`${d}T12:00:00Z`) : Number.NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};
const nightBody = z.strictObject({
  day: z.string().check(z.regex(DAY), z.refine(realDay, 'a real calendar day')),
  action: z.enum(['start', 'step_done', 'through', 'cursor', 'done']),
  step: z.optional(z.number().check(z.int(), z.gte(0), z.lte(99))),
  cursor: z.optional(z.string().check(z.minLength(1), z.maxLength(NIGHT_CURSOR_MAX))),
  partial: z.optional(z.boolean()),
}) satisfies z.ZodMiniType<MindNightRequest>;
const dayQuery = z.object({
  part: z.enum(NIGHT_DAY_PARTS),
  cursor: z.optional(z.string().check(z.maxLength(400))),
  limit: z.optional(z.coerce.number().check(z.int(), z.gte(1), z.lte(NIGHT_PAGE_MAX))),
});

/** A day part's cursor key, checked: `[seq]` (messages), `[at, seq]` (ledger), `[created_at, id]`
 * (notes). The stats have none. */
function cursorKey(part: NightDayPart, k: unknown[] | null): (number | string)[] | null {
  if (!k) return null;
  const n = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
  const ok =
    part === 'messages'
      ? k.length === 1 && n(k[0])
      : part === 'ledger'
        ? k.length === 2 && n(k[0]) && n(k[1])
        : part === 'notes' && k.length === 2 && n(k[0]) && typeof k[1] === 'string' && k[1].length <= 64;
  if (!ok) throw new ApiError('bad_request');
  return k as (number | string)[];
}

export const mindRoutes = new Hono<AppEnv>()
  .post('/mind/typing', guard('POST /v1/mind/typing'), async (c) => {
    const wake = await coreObject(c.env).typing();
    if (wake) c.executionCtx.waitUntil(fireWake(c.env, wake));
    return c.body(null, 204);
  })
  .get('/mind/wakes', guard('GET /v1/mind/wakes'), async (c) => {
    const q = parse(wakesQuery, c.req.query());
    const items = await coreObject(c.env).wakes(q.limit ?? 50, null);
    return c.json({ items, next: null } satisfies Page<WakeItem>);
  })
  .post('/mind/brief', guard('POST /v1/mind/brief'), async (c) => {
    const who = callerOf(c);
    const body = await json(c, briefBody);
    if (ROLE[who.who as keyof typeof ROLE] !== body.role) throw new ApiError('forbidden');
    const out = value(await coreObject(c.env).brief({ ...who, session_id: body.session_id }, body));
    // How the claim met the wake the Worker fired (exact, loose, manual) and whether it starts
    // marked: the one place this shows, counts only (claim-mark.ts).
    if (body.claim)
      console.log(
        JSON.stringify({
          evt: 'mind_claim',
          role: body.role,
          match: out.wake?.claim_match ?? null,
          marked: out.tainted,
        }),
      );
    return c.json(out satisfies BriefResponse);
  })
  .post('/mind/status', guard('POST /v1/mind/status'), async (c) => {
    const out = await coreObject(c.env).mindStatus(callerOf(c), await json(c, statusBody));
    if (out.stop) c.header('TH-Stop', '1');
    if (out.waiting > 0) c.header('TH-Waiting', String(out.waiting));
    return c.body(null, 204);
  })
  .post('/mind/stop', guard('POST /v1/mind/stop'), async (c) => {
    await coreObject(c.env).stop();
    return c.body(null, 204);
  })
  .post('/mind/notes', guard('POST /v1/mind/notes'), async (c) => {
    // The note's id and its label (MEMORY.md §6 M11): `th note` prints it.
    const out = value(await coreObject(c.env).mindNote(callerOf(c), await json(c, noteBody)));
    return c.json(out satisfies MindNoteResponse, 201);
  })
  .post('/mind/taint', guard('POST /v1/mind/taint'), async (c) => {
    const { source } = await json(c, taintBody);
    value(await coreObject(c.env).mindTaint(callerOf(c), source));
    return c.json({ tainted: true });
  })
  .get('/mind/pending', guard('GET /v1/mind/pending'), async (c) => {
    return c.json((await coreObject(c.env).mindPending(callerOf(c))) satisfies PendingResponse);
  })
  .post('/mind/night', guard('POST /v1/mind/night'), async (c) => {
    const body = await json(c, nightBody);
    return c.json(value(await fresh(coreObject(c.env).night(callerOf(c), body))) satisfies MindNightResponse);
  })
  .get('/mind/day/:day', guard('GET /v1/mind/day/:day'), async (c) => {
    const day = c.req.param('day') ?? '';
    if (!realDay(day)) throw new ApiError('validation', [{ path: 'day', issue: 'YYYY-MM-DD' }]);
    const q = parse(dayQuery, c.req.query());
    // A cursor names its day and part, so one from another day or part is refused (400).
    const route = `day:${day}:${q.part}`;
    const after = cursorKey(q.part, decodeCursor(route, q.cursor));
    const out = value(
      await fresh(coreObject(c.env).nightDay({ day, part: q.part, after, limit: q.limit ?? NIGHT_PAGE_MAX })),
    );
    if (!('items' in out)) return c.json(out satisfies DayStats);
    return c.json({ items: out.items, next: out.last ? encodeCursor(route, out.last) : null } satisfies Page<unknown>);
  })
  // Night step 13, the week's growth (growth.ts): the week's counts read first, then Core places.
  .put('/mind/growth/:day', guard('PUT /v1/mind/growth/:day'), async (c) => {
    if (inSandbox()) throw new ApiError('validation', [{ path: 'TH-Sandbox', issue: 'the sandbox has no senses' }]);
    const day = c.req.param('day') ?? '';
    if (!realDay(day)) throw new ApiError('validation', [{ path: 'day', issue: 'YYYY-MM-DD' }]);
    const x = await gatherGrowth(c.env, day);
    return c.json(value(await fresh(coreObject(c.env).growth(callerOf(c), day, x))) satisfies GrowthResponse);
  });
