// The playlists the mind has a phone make in the Music player (frontend/th/music/playlists.js,
// MUSIC.md §10.2): one playlist a job, keyed on the job's (the verb's) id, so a run handed out again
// after a lost answer (a claim lasts 120 s, up to 3 times) answers with the playlist the first run
// made instead of a second one; a run with no job id (a chip) makes its own. Each playlist made or
// removed is told on the `th-music` channel, and an open player reads that one playlist again
// (with the player's real Playlists), posting it as a change so the sync sends it on. No browser:
// a Map stands in for IndexedDB and a list for the BroadcastChannel. Invented songs only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Playlists } from '../frontend/music/src/library/playlists.js';
import { CHANNEL, createPlaylist, deletePlaylist, deps, jobListId, refreshPlaylist, watchPlaylists } from '../frontend/th/music/playlists.js';
import { EXECUTORS, run } from '../frontend/th/registry/verbs.js';

const song = (i) => `r2_native_${i.toString(16).padStart(64, '0')}`;
const JOB = '0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6a7b';
let store = new Map();
let told = [];
let listener = null;

beforeEach(() => {
  store = new Map();
  told = [];
  let t = 1_800_000_000_000;
  Object.assign(deps, {
    get: async (k) => structuredClone(store.get(k)),
    put: async (k, v) => void store.set(k, structuredClone(v)),
    del: async (k) => void store.delete(k),
    now: () => (t += 1000),
    channel: () => ({
      postMessage: (m) => { told.push(m); listener?.({ data: m }); },
      close() {},
      set onmessage(fn) { listener = fn; },
    }),
  });
});

/** An open player: its real Playlists over the same store, with a bus that records each post. */
function player() {
  const posted = [];
  const bus = { subscribe() {}, post: (_b, msg, _src, d) => posted.push([msg, d?.playlist?.id ?? null]) };
  const library = { db: { getState: async (k) => structuredClone(store.get(k)), setState: async (k, v) => void store.set(k, structuredClone(v)) } };
  const ctx = { bus, library, res: { stringByName: () => 'Playlist' } };
  new Playlists(ctx, library);
  return { ctx, posted };
}

test('a job’s playlist id is its own and fits the player’s #pl= link and the sync', () => {
  const id = jobListId(JOB);
  assert.equal(id, 'th9a1b2c3d4e5f6a7b');
  assert.match(id, /^[a-z0-9]{6,24}$/);
  assert.equal(jobListId(JOB.toUpperCase()), id);
  assert.equal(jobListId(undefined), null);
  assert.equal(jobListId('short'), null);
});

test('the same job run again answers with the playlist its first run made: one playlist, not two', async () => {
  const args = { name: 'Evening Example', refs: [`music:${song(1)}`, `music:${song(2)}`] };
  const first = await createPlaylist(args, { id: JOB });
  assert.deepEqual(first, {
    ok: true,
    result: { list_id: 'th9a1b2c3d4e5f6a7b', tracks: 2 },
    undo: { verb: 'music.delete_playlist', schema: 1, args: { list_id: 'th9a1b2c3d4e5f6a7b' } },
  });
  const again = await createPlaylist(args, { id: JOB });
  const third = await run({ id: JOB, verb: 'music.create_playlist', schema: 1, args });
  assert.deepEqual(again, first);
  assert.deepEqual(third, first);
  assert.deepEqual([...store.keys()], ['pl:th9a1b2c3d4e5f6a7b']);
  const pl = store.get('pl:th9a1b2c3d4e5f6a7b');
  assert.deepEqual(pl.ids, [song(1), song(2)]);
  assert.equal(pl.made_by, 'thunderhead');
  assert.equal(pl.job, JOB);
  assert.deepEqual(told, [{ kind: 'playlist', id: 'th9a1b2c3d4e5f6a7b' }], 'told once, when it was made');
  // Another job is another playlist; a run with no job id makes its own each time.
  await createPlaylist(args, { id: '0193b2c4-5d6e-7f80-9a1b-000000000001' });
  await createPlaylist(args);
  await createPlaylist(args, undefined);
  assert.equal(store.size, 4);
  assert.equal(typeof EXECUTORS['music.create_playlist'][1], 'function');
});

test('an open player takes a playlist made or removed from home, and leaves the others alone', async () => {
  const { ctx, posted } = player();
  const mine = ctx.playlists.create('Owner Example');
  const before = ctx.playlists.items.length;
  watchPlaylists(ctx);
  assert.equal(ctx.playlists.get('th9a1b2c3d4e5f6a7b'), null);
  await createPlaylist({ name: 'Evening Example', refs: [`music:${song(3)}`] }, { id: JOB });
  await new Promise((r) => setTimeout(r, 0));
  const got = ctx.playlists.get('th9a1b2c3d4e5f6a7b');
  assert.ok(got, 'the open player has it without a reload');
  assert.deepEqual(got.ids, [song(3)]);
  assert.equal(ctx.playlists.items.length, before + 1);
  assert.equal(ctx.playlists.get(mine.id), mine, 'the owner’s own playlist is the same object');
  assert.deepEqual(posted.at(-1), ['msg_playlists_changed', 'th9a1b2c3d4e5f6a7b']);
  // Told again with nothing new: no change posted.
  const n = posted.length;
  assert.equal(await refreshPlaylist(ctx, 'th9a1b2c3d4e5f6a7b'), false);
  assert.equal(posted.length, n);
  // Its undo removes it, and the open player lets it go.
  assert.deepEqual(await deletePlaylist({ list_id: 'th9a1b2c3d4e5f6a7b' }), { ok: true, result: {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ctx.playlists.get('th9a1b2c3d4e5f6a7b'), null);
  assert.equal(ctx.playlists.items.length, before);
  assert.deepEqual(told.at(-1), { kind: 'playlist', id: 'th9a1b2c3d4e5f6a7b' });
  // Nothing that is not a playlist id is read.
  assert.equal(await refreshPlaylist(ctx, '../x'), false);
  assert.equal(CHANNEL, 'th-music');
});
