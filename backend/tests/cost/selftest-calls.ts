// The Photos self-test's calls of the cost suite (cost.test.ts checks every budget; areas/selftest/routes.ts): a
// report and a crop go up, the list and a file are read back, the report deleted. The files live in the private bucket and no table
// holds them, so what is measured is the sign-in check beside them (the token's cache, rows of Auth).
import { exports } from 'cloudflare:workers';
import type { SignedIn } from '../../../shared/contract/api';
import { uuidv7 } from '../../src/lib/ids';
import { api, type core, PASSWORD } from '../helpers';

type Cost = (
  name: string,
  fn: () => Promise<Response>,
  status: number,
  stub?: ReturnType<typeof core>,
) => Promise<void>;

export async function selftestCalls(cost: Cost, grant: (ip: string, password?: string) => Promise<SignedIn>) {
  const d = await grant('192.0.2.248', `${PASSWORD} new`);
  const id = uuidv7();
  const put = (name: string, bytes: Uint8Array) =>
    exports.default.fetch(
      new Request(`https://api.example.test/v1/selftest/${id}/${name}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${d.token}`,
          'CF-Connecting-IP': '192.0.2.10',
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.byteLength),
        },
        body: bytes,
      }),
    );
  const report = new TextEncoder().encode(JSON.stringify({ gpu: 'made-up', pass: true }));
  await api('GET', '/v1/auth/me', d);
  await cost('PUT /v1/selftest/:id/:name (report)', () => put('report.json', report), 200);
  const crop = new Uint8Array(5_000).fill(7);
  crop.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);   // (a PNG's signature: crops are checked for it)
  await cost('PUT /v1/selftest/:id/:name (crop, 5 KB)', () => put('crop-01.png', crop), 200);
  await cost('GET /v1/selftest (1 report)', () => api('GET', '/v1/selftest', d), 200);
  await cost('GET /v1/selftest/:id/:name', () => api('GET', `/v1/selftest/${id}/crop-01.png`, d), 200);
  await cost('DELETE /v1/selftest/:id', () => api('DELETE', `/v1/selftest/${id}`, d), 204);
}
