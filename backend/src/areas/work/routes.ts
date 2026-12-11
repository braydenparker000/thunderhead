// /v1/work (API.md §11.19, MUSE-PROTOCOL.md): the mind makes work orders (the owner's come from
// `@muse` in the chat, PUT /v1/messages/:id), and the owner or the mind cancels them; Muse, server
// to server with its own key, says hello, claims orders (up to three at once), posts progress lines
// in its thread naming the order (or heartbeats it), uploads files for it (file-route.ts), returns
// its result (checked against the kind's schema; 422 names each problem) or a failure. The sandbox
// has none of it.
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as z from 'zod/mini';
import type { Page, Permitted } from '../../../../shared/contract/api';
import type { Permit } from '../../../../shared/contract/permits.ts';
import {
  ASKED_KINDS,
  type MuseNote,
  WORK_APPS,
  WORK_LIMITS,
  type WorkClaim,
  type WorkOrder,
} from '../../../../shared/contract/work.ts';
import { type AppEnv, guard, principalOf, whoOf } from '../../http/auth';
import { callerOf } from '../../http/caller';
import { ApiError } from '../../http/errors';
import { inSandbox } from '../../http/sandbox';
import { json, parse } from '../../http/validate';
import { value } from '../../lib/result';
import { coreObject } from '../../objects/core';
import { fresh } from '../../objects/rpc';
import { museFile } from './file-route';
import * as poll from './poll';

const ID = z.string().check(z.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
const line = (max: number, min = 1) => z.string().check(z.minLength(min), z.maxLength(max));
const putBody = z.strictObject({
  kind: z.enum(ASKED_KINDS as [string, ...string[]]),
  title: line(WORK_LIMITS.title),
  spec: z.strictObject({
    v: z.literal(1),
    words: line(WORK_LIMITS.words),
    app: z.optional(z.enum(WORK_APPS as [string, ...string[]])),
  }),
  deadline_at: z.number().check(z.int()),
  time_limit_min: z.optional(z.number().check(z.int(), z.minimum(1))),
  source_message_id: z.optional(ID),
});
const FILE_REF = z
  .string()
  .check(z.regex(/^file:[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
const listQuery = z.object({
  status: z.optional(z.enum(['queued', 'claimed', 'done', 'rejected', 'failed', 'expired', 'cancelled', 'all'])),
  limit: z.optional(z.coerce.number().check(z.int(), z.minimum(1), z.maximum(100))),
});
const noteBody = z.strictObject({ id: ID, body: line(WORK_LIMITS.note_body), order_id: z.optional(ID) });
const tooLarge = (): never => {
  throw new ApiError('too_large');
};

/** Nothing to do: `204`, and how many seconds to wait before claiming again. */
const quiet = (c: Context, seconds: number) => {
  c.header('Retry-After', String(seconds));
  return c.body(null, 204);
};
/** The agent a Muse call comes from, for the poll's wait (poll.ts). */
const agentOf = (c: Context<AppEnv>) => {
  const p = principalOf(c);
  return p.kind === 'agent' ? p.agent_id : p.session_id;
};
const noSandbox = () => {
  if (inSandbox()) throw new ApiError('validation', [{ path: 'TH-Sandbox', issue: 'the sandbox has no work orders' }]);
};
const idOf = (raw: string) => {
  const r = ID.safeParse(raw);
  if (!r.success) throw new ApiError('not_found');
  return r.data;
};

export const workRoutes = new Hono<AppEnv>()
  // --- the mind and the owner ---------------------------------------------------------------
  .put('/work/orders/:id', guard('PUT /v1/work/orders/:id'), async (c) => {
    noSandbox();
    const id = idOf(c.req.param('id'));
    const body = await json(c, putBody);
    const r = value(await fresh(coreObject(c.env).workCreate(callerOf(c), id, body as never))) as {
      order: WorkOrder;
      created: boolean;
      permit?: Permit;
    };
    const answer: Permitted<WorkOrder> = r.permit ? { ...r.order, permit: r.permit } : r.order;
    return c.json(answer, r.created ? 201 : 200);
  })
  .post('/work/orders/:id/cancel', guard('POST /v1/work/orders/:id/cancel'), async (c) => {
    noSandbox();
    const id = idOf(c.req.param('id'));
    await json(c, z.strictObject({ why: line(140, 8) }));
    return c.json(value(await fresh(coreObject(c.env).workCancel(callerOf(c), id))));
  })
  .get('/work/orders', guard('GET /v1/work/orders'), async (c) => {
    noSandbox();
    const q = parse(listQuery, c.req.query());
    const items = (await fresh(
      coreObject(c.env).workList(q.limit ?? 30, q.status === 'all' ? undefined : q.status),
    )) as WorkOrder[];
    return c.json({ items, next: null } satisfies Page<WorkOrder>);
  })
  .get('/work/orders/:id', guard('GET /v1/work/orders/:id'), async (c) => {
    noSandbox();
    const o = (await fresh(coreObject(c.env).workOrder(idOf(c.req.param('id'))))) as WorkOrder | null;
    if (!o) throw new ApiError('not_found');
    return c.json(o);
  })
  // --- Muse ---------------------------------------------------------------------------------
  .get('/work/hello', guard('GET /v1/work/hello'), async (c) => c.json(await fresh(coreObject(c.env).workHello())))
  .post('/work/claim', guard('POST /v1/work/claim'), async (c) => {
    await json(c, z.strictObject({}));
    // Held to the protocol's period (poll.ts): an early claim waits out its 5 minutes without Core.
    const agent = agentOf(c);
    const now = Date.now();
    const early = poll.waitLeft(agent, now);
    if (early) return quiet(c, early);
    const r = (await fresh(coreObject(c.env).workClaim())) as WorkClaim | null;
    if (!r) {
      poll.answeredEmpty(agent, now);
      return quiet(c, poll.POLL_S);
    }
    // Nothing new while Muse holds what it may: the next claim waits its 5 minutes too (a result or
    // a failure ends the wait).
    if (r.new) poll.answeredOrder(agent);
    else poll.answeredEmpty(agent, now);
    return c.json(r);
  })
  .post('/work/orders/:id/heartbeat', guard('POST /v1/work/orders/:id/heartbeat'), async (c) => {
    const { note } = await json(c, z.strictObject({ note: z.optional(line(WORK_LIMITS.heartbeat_note, 0)) }));
    return c.json(value(await fresh(coreObject(c.env).workHeartbeat(idOf(c.req.param('id')), note ?? null))));
  })
  .put(
    '/work/orders/:id/result',
    guard('PUT /v1/work/orders/:id/result'),
    bodyLimit({ maxSize: WORK_LIMITS.result_bytes + 1_024, onError: tooLarge }),
    async (c) => {
      const { result, files } = await json(
        c,
        z.strictObject({
          result: z.unknown(),
          files: z.optional(z.array(FILE_REF).check(z.maxLength(WORK_LIMITS.files))),
        }),
      );
      const r = value(await fresh(coreObject(c.env).workResult(idOf(c.req.param('id')), result, files))) as
        | { ok: true }
        | { ok: false; problems: string[]; left: number };
      // Each problem by its path. The order stays Muse's to send again, until the third result that
      // fails, which rejects it (MUSE-PROTOCOL.md: a 409 then says so).
      if (!r.ok)
        throw new ApiError(
          'invalid_result',
          r.problems.map((issue) => ({ path: issue.split(':')[0], issue })),
        );
      poll.answeredOrder(agentOf(c));
      return c.json({ status: 'done' });
    },
  )
  .post('/work/orders/:id/fail', guard('POST /v1/work/orders/:id/fail'), async (c) => {
    const { reason, retry } = await json(
      c,
      z.strictObject({ reason: line(WORK_LIMITS.fail_reason), retry: z.optional(z.boolean()) }),
    );
    const out = value(await fresh(coreObject(c.env).workFail(idOf(c.req.param('id')), reason, retry ?? false)));
    poll.answeredOrder(agentOf(c));
    return c.json(out);
  })
  .put('/work/orders/:id/files/:file', guard('PUT /v1/work/orders/:id/files/:file'), museFile)
  .get('/work/thread', guard('GET /v1/work/thread'), async (c) => {
    const after = Number(c.req.query('after') ?? 0);
    if (!Number.isInteger(after) || after < 0) throw new ApiError('validation', [{ path: 'after', issue: 'a seq' }]);
    // `?order=<id>`: that order's progress lines only (the menu's task sheet).
    const order = c.req.query('order');
    const items = (await fresh(
      coreObject(c.env).museNotes(after, 100, order === undefined ? null : idOf(order)),
    )) as MuseNote[];
    return c.json({ items, next: items.length === 100 ? String(items.at(-1)?.seq) : null } satisfies Page<MuseNote>);
  })
  .post('/work/thread/messages', guard('POST /v1/work/thread/messages'), async (c) => {
    const { id, body, order_id } = await json(c, noteBody);
    const who = whoOf(principalOf(c));
    const author = who === 'M' ? 'muse' : who === 'D' ? 'owner' : 'mind';
    return c.json(value(await fresh(coreObject(c.env).museNote(id, author, body, order_id ?? null))), 201);
  });
