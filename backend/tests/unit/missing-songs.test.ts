// The songs a playlist names that the library lacks (areas/music/sync-store.ts): an imported file's
// path read as artist / album / song (its last three parts, no extension, Windows separators too,
// at most 200 characters), each once however many lists name it, most listed first, at most the
// number asked for. Invented paths only.
import { describe, expect, it } from 'vitest';
import { missingLabel, missingOf, type PlaylistRow } from '../../src/areas/music/sync-store';

const row = (id: string, ids: string[], deleted = 0): PlaylistRow => ({
  id,
  body: deleted ? '{}' : JSON.stringify({ name: id, ids, created: 1, path: null }),
  deleted,
  updated_at: 1,
  synced_at: 1,
});

describe('missing songs', () => {
  it('reads a path as the song it names', () => {
    expect(missingLabel('/home/x/Music/Invented Band/First Album/01 Opening.mp3')).toBe(
      'Invented Band / First Album / 01 Opening',
    );
    expect(missingLabel('C:\\Music\\Duo\\Song.flac')).toBe('Music / Duo / Song');
    expect(missingLabel('Song only.m4a')).toBe('Song only');
    expect(missingLabel(`/a/b/${'x'.repeat(300)}.mp3`).length).toBe(200);
  });

  it('counts each song once per list, most listed first, deleted lists left out', () => {
    const a = 'path:/M/Band/Album/One.mp3';
    const b = 'path:/M/Band/Album/Two.mp3';
    const m = missingOf(
      [
        row('l1', [a, a, b, 'r2_native_x']),
        row('l2', [a.replace('One', 'ONE')]),
        row('l3', [b], 1),
        row('l4', ['r2_native_y']),
      ],
      1,
    );
    expect(m).toEqual({ items: [{ label: 'Band / Album / One', playlists: 2 }], total: 2, playlists: 2 });
  });
});
