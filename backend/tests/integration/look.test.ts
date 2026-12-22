// The look Worlds Without Number's pictures (API.md §11.31): read from the private bucket under
// chapel/<release>/ (the folder of the look it replaced), for the owner's device only, byte for byte with each file's own type, or a byte
// range of it. A name a release does not hold is not found, whatever the bucket keeps under it, and an
// agent gets nothing. Every file here is synthetic.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { chapelFile } from '../../src/areas/look/routes';
import { api } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
const FACE = Uint8Array.from({ length: 3_000 }, (_, i) => i % 251);

beforeAll(async () => {
  p = await principals();
  await env.VAULT.put('chapel/r1/room/px.jpg', FACE);
  await env.VAULT.put('chapel/r1/scene.json', '{"v":1}');
  await env.VAULT.put('chapel/r1/video/glide.mp4', FACE.subarray(0, 100));
  await env.VAULT.put('chapel/r1/still/desk.bin', FACE.subarray(0, 50));
  await env.VAULT.put('chapel/r1/notes.txt', 'not one of a release’s files');
});

describe('the look’s files', () => {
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
});
