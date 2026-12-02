// /v1/selftest (shared/contract/selftest.ts): the Photos self-test's reports from the owner's phone
// (frontend/lab/selftest/, docs/engineering/TRUTH.md): a JSON report and up to 12 PNG crops, each streamed
// straight into the private bucket as `selftest/<day>/<id>/<name>`, the day read from the id (a UUIDv7). The
// bucket is the only record (no table, no rows). The crops are of the owner's photos: nothing here logs a name
// or a byte of them. `pruneSelftest` (the cron, on the day roll) removes the days older than `keep_days`; the owner
// removes one report at once with DELETE (its own 13 keys, nothing else). At most `reports_per_day` reports a day.
// Files are served as downloads (`attachment`, `nosniff`): the bucket's bytes are never rendered as a page.
import { Hono } from 'hono';
import {
  SELFTEST_LIMITS as L,
  SELFTEST_NAME,
  type SelftestItem,
  type SelftestListResponse,
  type SelftestPutResponse,
} from '../../../../shared/contract/selftest.ts';
import { type AppEnv, guard } from '../../http/auth';
import { idParam } from '../../http/caller';
import { ApiError } from '../../http/errors';
import { uuidv7Time } from '../../lib/ids';

const PREFIX = 'selftest/';
const DAY = 86_400_000;
const vaultOf = (env: Env): R2Bucket => {
  const v = (env as { VAULT?: R2Bucket }).VAULT;
  if (!v) throw new ApiError('not_configured');
  return v;
};
const bad = (path: string, issue: string) => new ApiError('validation', [{ path, issue }]);
/** The UTC day a time falls on, YYYY-MM-DD. */
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const nameParam = (c: { req: { param: (k: string) => string | undefined } }) => {
  const name = c.req.param('name') ?? '';
  if (!SELFTEST_NAME.test(name)) throw bad('name', 'report.json or crop-01.png … crop-12.png');
  return name;
};

/** Every key a report may have: its report and its crops. */
export const reportNames = (): string[] => [
  'report.json',
  ...Array.from({ length: L.crops }, (_, i) => `crop-${String(i + 1).padStart(2, '0')}.png`),
];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Why a streamed put failed: the body (its length was not the one said, or a crop is no PNG: 422), or the
 * bucket (5xx: nothing the phone sent was wrong, it may try again). */
export type PutFault = 'length' | 'not_png' | 'store';

/** Streams `body` into `key`, exactly `size` bytes (never held whole), a crop checked for the PNG signature as its
 * first bytes pass. Resolves on success; rejects with an ApiError: 422 when the body was the cause, 503 when the
 * bucket failed. */
export async function putExact(
  vault: R2Bucket,
  key: string,
  body: ReadableStream<Uint8Array>,
  size: number,
  o: { png: boolean; contentType: string },
): Promise<void> {
  let seen = 0;
  let ended = false;
  let notPng = false;
  const head: number[] = [];
  const held: Uint8Array[] = []; // a crop's first chunks, passed on once its first bytes are a PNG's
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      seen += chunk.byteLength;
      if (!o.png) return ctl.enqueue(chunk);
      if (notPng) return; // (dropped: the bucket gets fewer bytes than said, so nothing of it is kept)
      if (head.length >= PNG.length) return ctl.enqueue(chunk);
      for (let i = 0; head.length < PNG.length && i < chunk.byteLength; i++) head.push(chunk[i] as number);
      held.push(chunk);
      if (head.length < PNG.length) return;
      if (PNG.some((b, i) => head[i] !== b)) notPng = true;
      else for (const c of held.splice(0)) ctl.enqueue(c);
      held.length = 0;
    },
    flush() {
      ended = true;
      if (o.png && head.length < PNG.length) notPng = true; // (held back: never passed on)
    },
  });
  const { readable, writable } = new FixedLengthStream(size);
  const piped = body.pipeThrough(count).pipeTo(writable);
  try {
    await vault.put(key, readable, { httpMetadata: { contentType: o.contentType } });
    await piped;
  } catch {
    await readable.cancel().catch(() => undefined); // (a bucket that gave up without reading: the pipe settles)
    await piped.catch(() => undefined);
    throw new ApiError(
      ...faultError(notPng ? 'not_png' : seen > size || (ended && seen !== size) ? 'length' : 'store'),
    );
  }
}
const faultError = (f: PutFault): ConstructorParameters<typeof ApiError> =>
  f === 'not_png'
    ? ['validation', [{ path: 'body', issue: 'a PNG file' }]]
    : f === 'length'
      ? ['validation', [{ path: 'Content-Length', issue: 'the body was not the size it said' }]]
      : ['unavailable'];

/** The reports (ids) a day holds (one listing by delimiter). */
async function idsOf(vault: R2Bucket, day: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await vault.list({ prefix: `${PREFIX}${day}/`, delimiter: '/', cursor });
    out.push(...page.delimitedPrefixes);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** Every object under a prefix (paged). */
async function listAll(vault: R2Bucket, prefix: string): Promise<R2Object[]> {
  const out: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await vault.list({ prefix, cursor });
    out.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** The days kept, oldest first (one listing by delimiter). */
async function days(vault: R2Bucket): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await vault.list({ prefix: PREFIX, delimiter: '/', cursor });
    for (const p of page.delimitedPrefixes) {
      const d = p.slice(PREFIX.length, -1);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out.push(d);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort();
}

/** Removes every report from a day before the last `keep_days` days. Returns how many objects went. */
export async function pruneSelftest(env: Env, now = Date.now()): Promise<number> {
  const vault = (env as { VAULT?: R2Bucket }).VAULT;
  if (!vault) return 0;
  const oldest = dayOf(now - L.keep_days * DAY);
  let removed = 0;
  for (const d of await days(vault)) {
    if (d >= oldest) break;
    const keys = (await listAll(vault, `${PREFIX}${d}/`)).map((o) => o.key);
    for (let i = 0; i < keys.length; i += 1000) await vault.delete(keys.slice(i, i + 1000));
    removed += keys.length;
  }
  return removed;
}

export const selftestRoutes = new Hono<AppEnv>()
  .get('/selftest', guard('GET /v1/selftest'), async (c) => {
    const all = await listAll(vaultOf(c.env), PREFIX);
    const items = new Map<string, SelftestItem>();
    for (const o of all) {
      const [day, id, name] = o.key.slice(PREFIX.length).split('/');
      if (!day || !id || !name) continue;
      const it = items.get(id) ?? { id, day, files: [], at: o.uploaded.getTime() };
      it.files.push({ name, bytes: o.size });
      it.at = Math.min(it.at, o.uploaded.getTime());
      items.set(id, it);
    }
    const out: SelftestListResponse = {
      items: [...items.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)),
    };
    for (const it of out.items) it.files.sort((a, b) => (a.name < b.name ? -1 : 1));
    return c.json(out);
  })
  .get('/selftest/:id/:name', guard('GET /v1/selftest/:id/:name'), async (c) => {
    const id = idParam(c);
    const name = nameParam(c);
    const o = await vaultOf(c.env).get(`${PREFIX}${dayOf(uuidv7Time(id))}/${id}/${name}`);
    if (!o) throw new ApiError('not_found');
    return new Response(o.body, {
      headers: {
        'Content-Type': name.endsWith('.png') ? 'image/png' : 'application/json',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="${name}"`,
      },
    });
  })
  // One report removed at once by the owner: only its own keys (report.json, crop-01 … crop-12) under its day.
  .delete('/selftest/:id', guard('DELETE /v1/selftest/:id'), async (c) => {
    const id = idParam(c);
    const dir = `${PREFIX}${dayOf(uuidv7Time(id))}/${id}/`;
    await vaultOf(c.env).delete(reportNames().map((n) => dir + n));
    return c.body(null, 204);
  })
  // One file of a report, exactly its Content-Length, streamed into the bucket (never held whole).
  .put('/selftest/:id/:name', guard('PUT /v1/selftest/:id/:name'), async (c) => {
    const id = idParam(c);
    const name = nameParam(c);
    const at = uuidv7Time(id);
    if (!(at > Date.now() - DAY && at < Date.now() + DAY)) throw bad('id', 'a UUIDv7 made today');
    const size = Number(c.req.header('Content-Length'));
    const max = name.endsWith('.png') ? L.crop_bytes : L.report_bytes;
    if (!Number.isInteger(size) || size < 1) throw bad('Content-Length', 'the size of the file');
    if (size > max) throw new ApiError('too_large');
    const body = c.req.raw.body;
    if (!body) throw bad('body', 'the file');
    const vault = vaultOf(c.env);
    const day = dayOf(at);
    const dir = `${PREFIX}${day}/${id}/`;
    const have = await listAll(vault, dir);
    if (!have.length) {
      const today = await idsOf(vault, day);
      if (!today.includes(dir) && today.length >= L.reports_per_day)
        throw new ApiError(
          'rate_limited',
          [{ path: 'id', issue: `${L.reports_per_day} reports a day at most; send again tomorrow` }],
          {
            retry_after: Math.max(1, Math.ceil((Date.parse(`${day}T00:00:00Z`) + DAY - Date.now()) / 1000)),
            scope: 'account',
          },
        );
    }
    const crops = have.filter((o) => o.key.endsWith('.png') && o.key !== dir + name).length;
    if (name.endsWith('.png') && crops >= L.crops) throw bad('name', `at most ${L.crops} crops a report`);
    await putExact(vault, dir + name, body, size, {
      png: name.endsWith('.png'),
      contentType: name.endsWith('.png') ? 'image/png' : 'application/json',
    });
    const out: SelftestPutResponse = { id, name, files: have.filter((o) => o.key !== dir + name).length + 1 };
    return c.json(out);
  });
