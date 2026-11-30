// /v1/selftest (shared/contract/selftest.ts): the Photos self-test's reports from the owner's phone
// (frontend/lab/selftest/, docs/engineering/TRUTH.md): a JSON report and up to 12 PNG crops, each streamed
// straight into the private bucket as `selftest/<day>/<id>/<name>`, the day read from the id (a UUIDv7). The
// bucket is the only record (no table, no rows). The crops are of the owner's photos: nothing here logs a name
// or a byte of them. `pruneSelftest` (the cron, on the day roll) removes the days older than `keep_days`.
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
      },
    });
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
    const dir = `${PREFIX}${dayOf(at)}/${id}/`;
    const have = await listAll(vault, dir);
    const crops = have.filter((o) => o.key.endsWith('.png') && o.key !== dir + name).length;
    if (name.endsWith('.png') && crops >= L.crops) throw bad('name', `at most ${L.crops} crops a report`);
    const { readable, writable } = new FixedLengthStream(size);
    const piped = body.pipeTo(writable);
    try {
      await vault.put(dir + name, readable, {
        httpMetadata: { contentType: name.endsWith('.png') ? 'image/png' : 'application/json' },
      });
      await piped;
    } catch {
      await piped.catch(() => undefined);
      throw bad('Content-Length', 'the body was not the size it said');
    }
    const out: SelftestPutResponse = { id, name, files: have.filter((o) => o.key !== dir + name).length + 1 };
    return c.json(out);
  });
