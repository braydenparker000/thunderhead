// The look Evening Chapel's renders (API.md §11.31): read from the private bucket under
// chapel/<release>/, for the owner's device only, byte for byte with each file's own type, or a byte
// range of it, and listed with each file's size and the bucket's etag (the same bytes, the same etag), so
// the phone can keep across releases what did not change. A name a release does not hold is not found (or
// listed), whatever the bucket keeps under it, and an agent gets nothing. Every file here is synthetic.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChapelReleaseResponse, ErrorBody } from '../../../shared/contract/api';
import { chapelFile } from '../../src/areas/look/routes';
import { api, apiJson } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
const FACE = Uint8Array.from({ length: 3_000 }, (_, i) => i % 251);

beforeAll(async () => {
  p = await principals();
  await env.VAULT.put('chapel/r1/room/px.jpg', FACE);
  await env.VAULT.put('chapel/r1/scene.json', '{"v":1}');
  await env.VAULT.put('chapel/r1/video/glide.mp4', FACE.subarray(0, 100));
  await env.VAULT.put('chapel/r1/notes.txt', 'not one of a release’s files');
  await env.VAULT.put('chapel/r1/room/old/px.jpg', FACE);
  await env.VAULT.put('chapel/r1/room/px.JPG', FACE);
  // the next release: one face the same bytes, one new; another release whose name begins the same
  await env.VAULT.put('chapel/r2/room/px.jpg', FACE);
  await env.VAULT.put('chapel/r2/room/pz.jpg', FACE.subarray(0, 2_999));
  await env.VAULT.put('chapel/r10/room/py.jpg', FACE);
  // a release of nothing a release holds
  await env.VAULT.put('chapel/r3/notes.txt', 'nothing of a release');
});

describe('the chapel look’s files', () => {
  it('names only a release’s own shapes', () => {
    expect(chapelFile('r1', null, 'scene.json')).toEqual({ key: 'chapel/r1/scene.json', type: 'application/json' });
    expect(chapelFile('r1', 'still', 'T_a.png')).toEqual({ key: 'chapel/r1/still/T_a.png', type: 'image/png' });
    expect(chapelFile('r1', 'room', 'depth.bin')?.type).toBe('application/octet-stream');
    expect(chapelFile('r1', 'sprites', 'moon_07.webp')?.type).toBe('image/webp');
    for (const [release, dir, file] of [
      ['r1', null, 'notes.txt'],
      ['r1', null, 'px.jpg'],
      ['r1', 'room', 'scene.json'],
      ['r1', 'other', 'px.jpg'],
      ['r1', 'room', '../scene.json'],
      ['r1', 'room', 'px.exe'],
      ['R1', 'room', 'px.jpg'],
      ['../library', 'room', 'px.jpg'],
      ['', null, 'scene.json'],
      ['r1', 'room', '..\\scene.json'],
      ['r1/..', 'room', 'px.jpg'],
      ['r1', 'room', 'px.JPG'],
      ['r1', 'room', 'a.b.jpg'],
      ['r1', 'room', `${'a'.repeat(41)}.jpg`],
      ['r'.repeat(33), null, 'scene.json'],
    ] as const)
      expect(chapelFile(release, dir, file)).toBeNull();
  });

  it('serves them to the device, whole or a range, typed; nothing else, and nothing to an agent', async () => {
    const res = await api('GET', '/v1/look/chapel/r1/room/px.jpg', { token: p.D });
    expect([res.status, res.headers.get('Content-Type'), res.headers.get('Content-Length')]).toEqual([
      200,
      'image/jpeg',
      '3000',
    ]);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(FACE);
    const part = await api('GET', '/v1/look/chapel/r1/room/px.jpg', {
      token: p.D,
      headers: { Range: 'bytes=100-199' },
    });
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, 'bytes 100-199/3000']);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(FACE.slice(100, 200));
    const past = await api('GET', '/v1/look/chapel/r1/room/px.jpg', {
      token: p.D,
      headers: { Range: 'bytes=5000-5999' },
    });
    expect([past.status, past.headers.get('Content-Range'), past.headers.get('Cache-Control')]).toEqual([
      416,
      'bytes */3000',
      'private, no-store',
    ]);
    const scene = await api('GET', '/v1/look/chapel/r1/scene.json', { token: p.D });
    expect([scene.status, scene.headers.get('Content-Type'), await scene.text()]).toEqual([
      200,
      'application/json',
      '{"v":1}',
    ]);
    const move = await api('GET', '/v1/look/chapel/r1/video/glide.mp4', { token: p.D });
    expect([move.status, move.headers.get('Content-Type')]).toEqual([200, 'video/mp4']);
    await move.arrayBuffer();
    for (const path of [
      '/v1/look/chapel/r1/notes.txt',
      '/v1/look/chapel/r1/room/nx.jpg',
      '/v1/look/chapel/r1/other/px.jpg',
      '/v1/look/chapel/r1/room/..%2Fscene.json',
      '/v1/look/chapel/r1%2Froom/px.jpg',
      '/v1/look/chapel/r1/room/px.JPG',
      '/v1/look/chapel/r2/scene.json',
    ])
      expect([path, (await api('GET', path, { token: p.D })).status]).toEqual([path, 404]);
    expect((await api('GET', '/v1/look/chapel/r1/scene.json', { token: p.N })).status).toBe(403);
    expect((await api('GET', '/v1/look/chapel/r1/scene.json', { token: p.C })).status).toBe(403);
    expect((await api('GET', '/v1/look/chapel/r1/scene.json')).status).toBe(401);
  });

  it('lists a release’s own files with their sizes and etags, to the device only; the same bytes, the same etag', async () => {
    const res = await api('GET', '/v1/look/chapel/r1', { token: p.D });
    expect([res.status, res.headers.get('Content-Type'), res.headers.get('Cache-Control')]).toEqual([
      200,
      'application/json',
      'no-store',
    ]);
    const r1 = (await res.json()) as ChapelReleaseResponse;
    // none of what the bucket keeps beside them (notes.txt, a folder deeper, a name of another case), nor r10's
    expect(r1.release).toBe('r1');
    expect(r1.files.map((f) => [f.path, f.size])).toEqual([
      ['room/px.jpg', 3_000],
      ['scene.json', 7],
      ['video/glide.mp4', 100],
    ]);
    for (const f of r1.files) expect(f.etag).toMatch(/^\S+$/);
    const r2 = (await apiJson<ChapelReleaseResponse>('GET', '/v1/look/chapel/r2', { token: p.D })).body;
    const etag = (l: ChapelReleaseResponse, path: string) => l.files.find((f) => f.path === path)?.etag;
    expect(r2.files.map((f) => f.path)).toEqual(['room/px.jpg', 'room/pz.jpg']);
    expect(etag(r2, 'room/px.jpg')).toBe(etag(r1, 'room/px.jpg'));
    expect(etag(r2, 'room/pz.jpg')).not.toBe(etag(r1, 'room/px.jpg'));
    // r1 is not r10, nor r10 r1
    expect((await apiJson<ChapelReleaseResponse>('GET', '/v1/look/chapel/r10', { token: p.D })).body.files).toEqual([
      expect.objectContaining({ path: 'room/py.jpg', size: 3_000 }),
    ]);
    // a release the bucket holds nothing of (or nothing a release holds), and names a release never has
    for (const path of [
      '/v1/look/chapel/r9',
      '/v1/look/chapel/r3',
      '/v1/look/chapel/R1',
      '/v1/look/chapel/r1%2Froom',
      '/v1/look/chapel/-r1',
      `/v1/look/chapel/${'r'.repeat(33)}`,
    ]) {
      const { status, body } = await apiJson<ErrorBody>('GET', path, { token: p.D });
      expect([path, status, body?.error.code]).toEqual([path, 404, 'not_found']);
    }
    expect((await api('GET', '/v1/look/chapel/r1', { token: p.N })).status).toBe(403);
    expect((await api('GET', '/v1/look/chapel/r1', { token: p.C })).status).toBe(403);
    expect((await api('GET', '/v1/look/chapel/r1')).status).toBe(401);
  });

  it('lists a release whole past one page of the bucket’s list', async () => {
    // the bucket lists 1,000 keys a page: a release of more files than that is still listed whole
    const names = Array.from({ length: 1_005 }, (_, i) => `f${String(i).padStart(4, '0')}.webp`);
    for (const n of names) await env.VAULT.put(`chapel/big/sprites/${n}`, FACE.subarray(0, 10));
    expect((await env.VAULT.list({ prefix: 'chapel/big/' })).truncated).toBe(true);
    const { status, body } = await apiJson<ChapelReleaseResponse>('GET', '/v1/look/chapel/big', { token: p.D });
    expect([status, body.files.length, new Set(body.files.map((f) => f.path)).size]).toEqual([200, 1_005, 1_005]);
    expect(body.files.map((f) => f.path)).toEqual(names.map((n) => `sprites/${n}`));
  });
});
