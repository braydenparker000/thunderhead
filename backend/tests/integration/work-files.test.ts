// Muse's files (MUSE-PROTOCOL.md §3a, API.md §11.19): PUT /v1/work/orders/:id/files/:file takes a
// picture, PDF, CSV or text for an order Muse holds, as raw bytes kept like a chat file (uploader
// `muse`), listed on the order; the same bytes again are the same file, an id taken by another file
// is 409, an order Muse doesn't hold is 409, a type outside the list is 422, a wrong hash stores
// nothing, ten to an order; only Muse's key may call it. The result's `files` names which of them
// its done line carries first (the rest follow; all of them when left out), the owner's phone draws
// them on that line, and the mind reads one as it reads any chat file. Bytes whose row could not be
// made are taken out of the bucket again, unless they were there before. Invented bytes only.
import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Attachment, Message, TodayResponse } from '../../../shared/contract/api';
import type { WorkOrder } from '../../../shared/contract/work.ts';
import { fileKey } from '../../src/areas/files/wire';
import { forgetPolls } from '../../src/areas/work/poll';
import { uuidv7 } from '../../src/lib/ids';
import { HOUR } from '../../src/lib/time';
import type { Core } from '../../src/objects/core';
import { bytesOf, download, shaOf, uploaded } from '../files-helpers';
import { api, apiJson, core, coreSql, makeAgent } from '../helpers';
import { as, CHAT_SESSION, type Principals, principals } from '../memory-helpers';

let p: Principals;
let M = '';

/** PUT /v1/work/orders/:order/files/:file as `token`. */
async function put(
  order: string,
  bytes: Uint8Array,
  o: { token?: string; id?: string; type?: string; sha?: string; name?: string } = {},
) {
  const id = o.id ?? uuidv7();
  const headers = new Headers({
    Authorization: `Bearer ${o.token ?? M}`,
    'CF-Connecting-IP': '192.0.2.41',
    'Content-Type': o.type ?? 'image/png',
    'TH-File-Name': encodeURIComponent(o.name ?? 'invented chart.png'),
    'TH-Sha256': o.sha ?? (await shaOf(bytes)),
  });
  const res = await exports.default.fetch(
    new Request(`https://api.example.test/v1/work/orders/${order}/files/${id}`, {
      method: 'PUT',
      headers,
      body: bytes,
    }),
  );
  const text = await res.text();
  return {
    id,
    status: res.status,
    body: (text ? JSON.parse(text) : null) as Attachment & { error?: { code: string } },
  };
}

const place = async (title = 'A chart of the week') => {
  const id = uuidv7();
  const body = {
    kind: 'muse.request',
    title,
    spec: { v: 1, words: 'Draw a chart of the invented numbers and send it as a picture.', app: 'music' },
    deadline_at: Date.now() + 6 * HOUR,
  };
  expect((await api('PUT', `/v1/work/orders/${id}`, { ...as(p.C, CHAT_SESSION), body })).status).toBe(201);
  return id;
};
const claim = () => apiJson<{ order: WorkOrder }>('POST', '/v1/work/claim', { token: M, body: {} });
const order = (id: string) => apiJson<WorkOrder>('GET', `/v1/work/orders/${id}`, { token: p.D });
const RESULT = { added: { files: 2 }, ids: [], note: 'The chart and its numbers.' };

beforeAll(async () => {
  p = await principals();
  M = await makeAgent(p.D, 'muse');
  await api('PATCH', '/v1/settings', { token: p.D, body: { 'mind.permit.muse': 'tell' } });
});
beforeEach(() => forgetPolls());

describe("Muse's files", () => {
  it('go to an order Muse holds, are listed on it, and its done line carries the ones the result names', async () => {
    const id = await place();
    const png = bytesOf('invented picture bytes');
    // Not held yet: nothing is stored.
    expect((await put(id, png)).status).toBe(409);
    expect((await claim()).body.order.id).toBe(id);
    // Only Muse's key.
    expect((await put(id, png, { token: p.D })).status).toBe(403);
    const pic = await put(id, png);
    expect(pic.status).toBe(201);
    expect(pic.body).toMatchObject({ ref: `file:${pic.id}`, type: 'image/png', name: 'invented chart.png' });
    // The same bytes again are the same file.
    expect((await put(id, png, { id: pic.id })).status).toBe(200);
    // Another file's bytes under that id, or an owner's file's id, are refused.
    expect((await put(id, bytesOf('other bytes'), { id: pic.id })).status).toBe(409);
    const owners = (await uploaded({ token: p.D, bytes: bytesOf('an owner photo') })).slice('file:'.length);
    expect((await put(id, bytesOf('an owner photo'), { id: owners, type: 'image/jpeg' })).status).toBe(409);
    // A type outside the list, a hash that doesn't match: nothing stored.
    expect((await put(id, bytesOf('<svg/>'), { type: 'image/svg+xml' })).status).toBe(422);
    expect((await put(id, png, { sha: '0'.repeat(64) })).status).toBe(422);
    const csv = await put(id, bytesOf('week,plays\n1,12\n'), { type: 'text/csv', name: 'numbers.csv' });
    expect(csv.status).toBe(201);
    const stray = await put(id, bytesOf('%PDF-1.4 invented'), { type: 'application/pdf', name: 'extra.pdf' });
    expect(stray.status).toBe(201);
    expect((await order(id)).body.files.map((f) => f.ref)).toEqual([pic.body.ref, csv.body.ref, stray.body.ref]);
    const rows = await coreSql<{ uploaded_by: string }>('SELECT uploaded_by FROM files WHERE id = ?', pic.id);
    expect(rows).toEqual([{ uploaded_by: 'muse' }]);
    // A ref that isn't this order's is named, and the order stays Muse's.
    const wrong = await api('PUT', `/v1/work/orders/${id}/result`, {
      token: M,
      body: { result: RESULT, files: [pic.body.ref, `file:${uuidv7()}`] },
    });
    expect(wrong.status).toBe(422);
    const done = await api('PUT', `/v1/work/orders/${id}/result`, {
      token: M,
      body: { result: RESULT, files: [pic.body.ref, csv.body.ref] },
    });
    expect(done.status).toBe(200);
    const today = await apiJson<TodayResponse>('GET', '/v1/threads/today', { token: p.D });
    const line = today.body.messages.find(
      (m) => (m.meta as { work?: { id: string; state: string } } | null)?.work?.id === id && m.author === 'muse',
    ) as Message;
    // The ones the result names, then the one it left out: no file of Muse's is left on no message.
    expect(line.attachments.map((a) => a.ref)).toEqual([pic.body.ref, csv.body.ref, stray.body.ref]);
    const [onLine] = await coreSql<{ message_id: string | null }>(
      'SELECT message_id FROM files WHERE id = ?',
      stray.id,
    );
    expect(onLine.message_id).toBe(line.id);
    // The owner opens it; the mind reads it as any chat file.
    expect((await download(p.D, pic.id)).status).toBe(200);
    const read = await download(p.C, csv.id, { 'TH-Session': CHAT_SESSION });
    expect([read.status, await read.text()]).toEqual([200, 'week,plays\n1,12\n']);
    // Finished: no more files.
    expect((await put(id, bytesOf('late bytes'))).status).toBe(409);
  });

  it('a result that names none carries all of them; ten to an order at most', async () => {
    const id = await place('Ten pictures');
    await claim();
    for (let i = 0; i < 10; i++) expect((await put(id, bytesOf(`invented picture ${i}`))).status).toBe(201);
    expect((await put(id, bytesOf('the eleventh'))).status).toBe(422);
    expect((await api('PUT', `/v1/work/orders/${id}/result`, { token: M, body: { result: RESULT } })).status).toBe(200);
    const today = await apiJson<TodayResponse>('GET', '/v1/threads/today', { token: p.D });
    const line = today.body.messages.find(
      (m) => (m.meta as { work?: { id: string } } | null)?.work?.id === id && m.author === 'muse',
    ) as Message;
    expect(line.attachments).toHaveLength(10);
    expect(line.body).toBe('“Ten pictures”: Muse added 2 files. The chart and its numbers.');
  });

  it('the done line carries the named files first, then the rest', async () => {
    const id = await place('Two pictures');
    await claim();
    const a = await put(id, bytesOf('invented first picture'));
    const b = await put(id, bytesOf('invented second picture'));
    const done = await api('PUT', `/v1/work/orders/${id}/result`, {
      token: M,
      body: { result: RESULT, files: [b.body.ref] },
    });
    expect(done.status).toBe(200);
    const today = await apiJson<TodayResponse>('GET', '/v1/threads/today', { token: p.D });
    const line = today.body.messages.find(
      (m) => (m.meta as { work?: { id: string } } | null)?.work?.id === id && m.author === 'muse',
    ) as Message;
    expect(line.attachments.map((x) => x.ref)).toEqual([b.body.ref, a.body.ref]);
  });

  it('bytes whose row could not be made are deleted, but never bytes that were there before', async () => {
    const id = await place('A refused row');
    await claim();
    // Core refuses the row after the bytes went up (as an order finished between the check and the row).
    const refuse = () =>
      runInDurableObject(core() as unknown as DurableObjectStub<Core>, (o: Core) => {
        Object.getPrototypeOf(o).workFile = () => ({ ok: false, code: 'conflict' });
      });
    const restore = () =>
      runInDurableObject(core() as unknown as DurableObjectStub<Core>, (o: Core) => {
        delete Object.getPrototypeOf(o).workFile;
      });
    const kept = await put(id, bytesOf('invented kept picture'));
    expect(kept.status).toBe(201);
    const key = fileKey(kept.id, 'image/png');
    await refuse();
    try {
      // New bytes: refused, and nothing is left in the bucket.
      const fresh = await put(id, bytesOf('invented refused picture'));
      expect(fresh.status).toBe(409);
      expect(await env.VAULT.head(fileKey(fresh.id, 'image/png'))).toBeNull();
      // Bytes already in the bucket under an id with no row yet are kept when the row fails.
      const before = uuidv7();
      const there = bytesOf('invented bytes already there');
      await env.VAULT.put(fileKey(before, 'image/png'), there, { customMetadata: { sha256: await shaOf(there) } });
      expect((await put(id, there, { id: before })).status).toBe(409);
      expect(await env.VAULT.head(fileKey(before, 'image/png'))).not.toBeNull();
    } finally {
      await restore();
    }
    expect(await env.VAULT.head(key)).not.toBeNull();
    expect((await put(id, bytesOf('invented after picture'))).status).toBe(201);
  });
});
