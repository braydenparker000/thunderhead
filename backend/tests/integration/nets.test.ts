// The owner's own networks for Photos (API.md §11.32): their weights, read from the private bucket under
// nets/<release>/ by the owner's device only, whole or a byte range. Any other name is not found, and an agent
// gets nothing. The bytes here are made up.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { netFile } from '../../src/areas/photos/nets';
import { api } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
const NET = Uint8Array.from({ length: 4_000 }, (_, i) => (i * 7) % 253);
const PATH = '/v1/photos/nets/s1/supercell.bin';

beforeAll(async () => {
  p = await principals();
  await env.VAULT.put('nets/s1/supercell.bin', NET);
  await env.VAULT.put('nets/s1/notes.txt', 'not a network');
});

describe('the owner’s own networks', () => {
  it('names only a release’s .bin files', () => {
    expect(netFile('s1', 'supercell.bin')).toBe('nets/s1/supercell.bin');
    for (const [release, file] of [
      ['s1', 'notes.txt'],
      ['s1', '../supercell.bin'],
      ['s1', 'Supercell.bin'],
      ['s1', 'a.b.bin'],
      ['s1', '.bin'],
      ['S1', 'supercell.bin'],
      ['../library', 'supercell.bin'],
      ['', 'supercell.bin'],
      ['s'.repeat(33), 'supercell.bin'],
    ] as const)
      expect(netFile(release, file)).toBeNull();
  });

  it('serves them to the device, whole or a range; nothing else, and nothing to an agent or a stranger', async () => {
    const res = await api('GET', PATH, { token: p.D });
    expect([res.status, res.headers.get('Content-Type'), res.headers.get('Content-Length')]).toEqual([
      200,
      'application/octet-stream',
      '4000',
    ]);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(NET);
    const part = await api('GET', PATH, { token: p.D, headers: { Range: 'bytes=3900-' } });
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, 'bytes 3900-3999/4000']);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(NET.slice(3900));
    for (const path of [
      '/v1/photos/nets/s1/notes.txt',
      '/v1/photos/nets/s1/other.bin',
      '/v1/photos/nets/s2/supercell.bin',
      '/v1/photos/nets/s1/..%2Fs1%2Fsupercell.bin',
    ])
      expect([path, (await api('GET', path, { token: p.D })).status]).toEqual([path, 404]);
    expect((await api('GET', PATH, { token: p.N })).status).toBe(403);
    expect((await api('GET', PATH, { token: p.C })).status).toBe(403);
    expect((await api('GET', PATH)).status).toBe(401);
  });
});
