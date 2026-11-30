// The Photos self-test's reports (shared/contract/selftest.ts): the owner's phone sends a JSON report and up to 12 PNG
// crops, each kept as its own object under `selftest/<day>/<id>/` in the private bucket; the list and each file are read
// back; a file over its limit, a 13th crop, a name that is not a report's or a crop's and an id not made today are
// refused; an agent's key is refused; the daily prune removes days past 14 and keeps the rest.
import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SELFTEST_LIMITS as L,
  type SelftestListResponse,
  type SelftestPutResponse,
} from '../../../shared/contract/selftest.ts';
import { dayOf, pruneSelftest } from '../../src/areas/selftest/routes';
import { uuidv7 } from '../../src/lib/ids';
import { apiJson } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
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
const png = (n: number, fill = 7) => new Uint8Array(n).fill(fill);

beforeAll(async () => {
  p = await principals();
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
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(report);
    expect((await get(`/v1/selftest/${ID}/crop-02.png`)).status).toBe(404);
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

  it("is the owner's phone's only: an agent's key is refused", async () => {
    expect((await put('report.json', png(10), { token: p.C })).status).toBe(403);
    expect((await get('/v1/selftest', p.C)).status).toBe(403);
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
