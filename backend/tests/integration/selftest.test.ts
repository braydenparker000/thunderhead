// The Photos self-test's reports (shared/contract/selftest.ts): the owner's phone sends a JSON report and up to 12 PNG
// crops, each kept as its own object under `selftest/<day>/<id>/` in the private bucket; the list and each file are read
// back; a file over its limit, a 13th crop, a name that is not a report's or a crop's and an id not made today are
// refused; a crop that is no PNG is refused; a 21st report a day is refused (429); a file is served as a download
// (nosniff, attachment); the owner deletes one report (its own keys only); a body shorter than it said is 422, the
// bucket failing is 503; mind keys are refused and ci is read-only; the daily prune removes days past 14 and keeps the rest.
import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SELFTEST_LIMITS as L,
  type SelftestListResponse,
  type SelftestPutResponse,
} from '../../../shared/contract/selftest.ts';
import { dayOf, pruneSelftest, putExact } from '../../src/areas/selftest/routes';
import { ApiError } from '../../src/http/errors';
import { uuidv7 } from '../../src/lib/ids';
import { apiJson, makeAgent } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
let ciToken = '';
const ID = uuidv7();
const put = (name: string, bytes: Uint8Array, o: { id?: string; token?: string } = {}) =>
  exports.default.fetch(
    new Request(`https://api.example.test/v1/selftest/${o.id ?? ID}/${name}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${o.token ?? p.D}`,
        'CF-Connecting-IP': '192.0.2.10',
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
      },
      body: bytes,
    }),
  );
const get = (path: string, token?: string) =>
  exports.default.fetch(
    new Request(`https://api.example.test${path}`, {
      headers: { Authorization: `Bearer ${token ?? p.D}`, 'CF-Connecting-IP': '192.0.2.10' },
    }),
  );
const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A made-up crop of `n` bytes that starts as a PNG does. */
const png = (n: number, fill = 7) => {
  const b = new Uint8Array(n).fill(fill);
  b.set(SIG.slice(0, Math.min(n, SIG.length)));
  return b;
};
const del = (id: string, token?: string) =>
  exports.default.fetch(
    new Request(`https://api.example.test/v1/selftest/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token ?? p.D}`, 'CF-Connecting-IP': '192.0.2.10' },
    }),
  );
const stream = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(ctl) {
      for (const c of chunks) ctl.enqueue(c);
      ctl.close();
    },
  });

beforeAll(async () => {
  p = await principals();
  ciToken = await makeAgent(p.D, 'ci');
});

describe('a Photos self-test report', () => {
  it('goes up file by file and is read back: the list, and each file as sent', async () => {
    const report = new TextEncoder().encode(JSON.stringify({ gpu: 'made-up', pass: true }));
    const r = await put('report.json', report);
    expect(r.status).toBe(200);
    expect((await r.json()) as SelftestPutResponse).toEqual({ id: ID, name: 'report.json', files: 1 });
    expect(((await (await put('crop-01.png', png(5_000))).json()) as SelftestPutResponse).files).toBe(2);
    const list = (await apiJson<SelftestListResponse>('GET', '/v1/selftest', { token: p.D })).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      id: ID,
      day: dayOf(Date.now()),
      files: [
        { name: 'crop-01.png', bytes: 5_000 },
        { name: 'report.json', bytes: report.byteLength },
      ],
    });
    const back = await get(`/v1/selftest/${ID}/report.json`);
    expect(back.headers.get('Cache-Control')).toBe('private, no-store');
    expect(back.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(back.headers.get('Content-Disposition')).toBe('attachment; filename="report.json"');
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(report);
    expect((await get(`/v1/selftest/${ID}/crop-02.png`)).status).toBe(404);
    // A read-only CI diagnostics key reads the list and files, without write or delete access.
    expect((await apiJson<SelftestListResponse>('GET', '/v1/selftest', { token: ciToken })).status).toBe(200);
    const ciReport = await get(`/v1/selftest/${ID}/report.json`, ciToken);
    expect(ciReport.status).toBe(200);
    expect(new Uint8Array(await ciReport.arrayBuffer())).toEqual(report);
    expect((await get(`/v1/selftest/${ID}/crop-01.png`, ciToken)).status).toBe(200);
  });

  it('refuses a file over its limit, a 13th crop, another name and an id not made today', async () => {
    expect((await put('crop-02.png', png(L.crop_bytes + 1))).status).toBe(413);
    expect((await put('report.json', png(L.report_bytes + 1))).status).toBe(413);
    expect((await put('photo.jpg', png(10))).status).toBe(422);
    expect((await put('crop-13.png', png(10))).status).toBe(422);
    expect((await put('report.json', png(10), { id: uuidv7(Date.now() - 3 * 86_400_000) })).status).toBe(422);
    const many = uuidv7();
    for (let i = 1; i <= L.crops; i++)
      expect((await put(`crop-${String(i).padStart(2, '0')}.png`, png(100), { id: many })).status).toBe(200);
    // the same crop sent again replaces it; all twelve there, no other name is free
    expect((await put('crop-12.png', png(120), { id: many })).status).toBe(200);
    const list = (await apiJson<SelftestListResponse>('GET', '/v1/selftest', { token: p.D })).body;
    expect(list.items.find((i) => i.id === many)?.files).toHaveLength(L.crops);
  });

  it('refuses a crop that is not a PNG, and keeps nothing of it', async () => {
    const id = uuidv7();
    expect((await put('crop-01.png', new Uint8Array(500).fill(7), { id })).status).toBe(422);
    expect((await put('crop-02.png', png(4), { id })).status).toBe(422);
    expect((await env.VAULT.list({ prefix: `selftest/${dayOf(Date.now())}/${id}/` })).objects).toHaveLength(0);
  });

  it('is deleted by the owner: that report only, every file of it', async () => {
    const a = uuidv7(),
      b = uuidv7();
    for (const id of [a, b]) {
      expect((await put('report.json', png(10), { id })).status).toBe(200);
      expect((await put('crop-03.png', png(100), { id })).status).toBe(200);
    }
    expect((await del(a, p.C)).status).toBe(403);
    expect((await del(a, ciToken)).status).toBe(403);
    expect((await del(a)).status).toBe(204);
    const day = `selftest/${dayOf(Date.now())}/`;
    expect((await env.VAULT.list({ prefix: `${day}${a}/` })).objects).toHaveLength(0);
    expect((await env.VAULT.list({ prefix: `${day}${b}/` })).objects).toHaveLength(2);
    expect((await del(a)).status).toBe(204);
  });

  it('refuses a new report once a day holds 20, said plainly; one already begun still takes its files', async () => {
    const day = dayOf(Date.now());
    const listed = await env.VAULT.list({ prefix: `selftest/${day}/`, delimiter: '/' });
    const begun = listed.delimitedPrefixes[0]?.split('/')[2] as string;
    for (let i = listed.delimitedPrefixes.length; i < L.reports_per_day; i++)
      await env.VAULT.put(`selftest/${day}/${uuidv7()}/report.json`, '{}');
    const r = await put('report.json', png(10), { id: uuidv7() });
    expect(r.status).toBe(429);
    const body = (await r.json()) as { error: { code: string; details: { issue: string }[] } };
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.details[0]?.issue).toMatch(/20 reports a day/);
    expect(Number(r.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await put('crop-11.png', png(100), { id: begun })).status).toBe(200);
    // (back to what the later tests expect: the reports made here removed)
    for (const o of (await env.VAULT.list({ prefix: `selftest/${day}/` })).objects)
      if (!o.key.startsWith(`selftest/${day}/${begun}/`)) await env.VAULT.delete(o.key);
  });

  it('tells a body shorter than it said (422) from the bucket failing (503)', async () => {
    const short = putExact(env.VAULT, 'selftest/x/short', stream([new Uint8Array(10)]), 20, {
      png: false,
      contentType: 'application/json',
    });
    await expect(short).rejects.toMatchObject({ code: 'validation' });
    const long = putExact(env.VAULT, 'selftest/x/long', stream([new Uint8Array(30)]), 20, {
      png: false,
      contentType: 'application/json',
    });
    await expect(long).rejects.toMatchObject({ code: 'validation' });
    const failing = {
      put: async () => {
        throw new Error('bucket down');
      },
    } as unknown as R2Bucket;
    const down = putExact(failing, 'selftest/x/down', stream([new Uint8Array(20)]), 20, {
      png: false,
      contentType: 'application/json',
    });
    await expect(down).rejects.toBeInstanceOf(ApiError);
    await expect(down).rejects.toMatchObject({ code: 'unavailable' });
    expect((await env.VAULT.list({ prefix: 'selftest/x/' })).objects).toHaveLength(0);
  });

  it('refuses mind keys everywhere and keeps writes and deletes device-only', async () => {
    expect((await put('report.json', png(10), { token: p.C })).status).toBe(403);
    expect((await put('report.json', png(10), { token: ciToken })).status).toBe(403);
    expect((await get('/v1/selftest', p.C)).status).toBe(403);
    expect((await get(`/v1/selftest/${ID}/report.json`, p.C)).status).toBe(403);
    expect((await del(ID, ciToken)).status).toBe(403);
  });

  it('is kept 14 days: the prune removes older days and keeps the rest', async () => {
    const now = Date.now(),
      old = dayOf(now - 20 * 86_400_000),
      recent = dayOf(now - 3 * 86_400_000);
    await env.VAULT.put(`selftest/${old}/${uuidv7(now - 20 * 86_400_000)}/report.json`, '{}');
    await env.VAULT.put(`selftest/${recent}/${uuidv7(now - 3 * 86_400_000)}/report.json`, '{}');
    expect(await pruneSelftest(env, now)).toBe(1);
    expect((await env.VAULT.list({ prefix: `selftest/${old}/` })).objects).toHaveLength(0);
    expect((await env.VAULT.list({ prefix: `selftest/${recent}/` })).objects).toHaveLength(1);
    expect((await env.VAULT.list({ prefix: `selftest/${dayOf(now)}/` })).objects.length).toBeGreaterThan(0);
  });
});
