// The drill with a song note in Music's backup (OPERATIONS.md §4.4): restoring `track_notes` fires
// its triggers (areas/music/notes-sql.ts), which mark find's packs stale in `music_state`. That mark is
// the restore's own, not the backup's, so the scratch copy drops it again and the counts match; a
// mark the backup itself holds (a failed rebuild's) is restored and counted as any row. Made-up songs.
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BackupItem, DrillReport, DrillRunResponse } from '../../../shared/contract/backups.ts';
import type { Core } from '../../src/objects/core';
import type { Music } from '../../src/objects/music';
import { api, apiJson, core, coreSql } from '../helpers';
import { type Principals, principals } from '../memory-helpers';
import { music, note, putNotes, seedCatalog } from '../music-helpers';

let p: Principals;
let ids: string[] = [];
const alarm = () => runInDurableObject(core() as unknown as DurableObjectStub<Core>, (o: Core) => o.alarm());
const musicSql = (q: string) => runInDurableObject(music(), (_o, s) => s.storage.sql.exec(q).toArray());

async function until(done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 60 && !(await done()); i++) await alarm();
}

beforeAll(async () => {
  p = await principals();
  ids = await seedCatalog([{ title: 'Slow Example', artist: 'The Example Trio', genre: 'Ambient' }]);
  const r = await putNotes(p.N, [note(ids[0], { moods: { calm: 0.8 } })]);
  expect(r.status).toBe(200);
  // A batch clears its own mark as it ends: the backup holds the note and no mark.
  expect(await musicSql("SELECT key FROM music_state WHERE key = 'notes.stale'")).toEqual([]);
  expect(await musicSql('SELECT count(*) AS n FROM track_notes')).toEqual([{ n: 1 }]);
  await api('POST', '/v1/ops/backups/run', { token: p.N, body: {} });
  await until(async () =>
    (await apiJson<{ items: BackupItem[] }>('GET', '/v1/ops/backups', { token: p.D })).body.items.every(
      (b) => b.complete,
    ),
  );
});

describe('the drill with a song note in the backup', () => {
  it('passes: the restore’s own stale mark is not counted as a restored row', async () => {
    const r = await apiJson<DrillRunResponse>('POST', '/v1/ops/drill/run', { token: p.N, body: {} });
    expect(r.status).toBe(202);
    const row = async () =>
      (await coreSql<{ state: string; report_key: string }>('SELECT state, report_key FROM drills'))[0];
    await until(async () => (await row())?.state !== 'running');
    const report = (await (await env.VAULT.get((await row()).report_key))?.json()) as DrillReport;
    expect(report.problems).toEqual([]);
    expect(report.passed).toBe(true);
    const line = (name: string) => report.tables.find((t) => t.name === name);
    expect(line('music.track_notes')).toMatchObject({ rows: 1, restored: 1 });
    const state = line('music.music_state');
    expect(state?.restored).toBe(state?.expected);
  });

  it('keeps a mark the backup holds, in either order, and still counts a real shortfall', async () => {
    const scratch = env.MUSIC.get(env.MUSIC.idFromName('drill-209902')) as unknown as DurableObjectStub<Music>;
    const noteRow = {
      track_id: ids[0],
      known: 1,
      note_json: '{}',
      by: 'mind:night',
      v: 1,
      at: 1,
      pack: 0,
    };
    const mark = { key: 'notes.stale', value_json: '{"failed_at":5}' };
    const other = { key: 'example.key', value_json: '1' };
    await runInDurableObject(scratch, async (o: Music) => {
      const counts = () => o.drillCounts(['music_state', 'track_notes']);
      // No mark in the backup: the restore's own is dropped.
      await o.drillReset();
      await o.drillPut('music_state', [other]);
      await o.drillPut('track_notes', [noteRow]);
      expect(await counts()).toEqual({ music_state: 1, track_notes: 1 });
      // The backup's mark, restored before the notes: kept as it was.
      await o.drillReset();
      await o.drillPut('music_state', [other, mark]);
      await o.drillPut('track_notes', [noteRow]);
      expect(await counts()).toEqual({ music_state: 2, track_notes: 1 });
      // The backup's mark, restored after the notes: still one row, the backup's.
      await o.drillReset();
      await o.drillPut('track_notes', [noteRow]);
      await o.drillPut('music_state', [other, mark]);
      expect(await counts()).toEqual({ music_state: 2, track_notes: 1 });
      // A row the backup has and the restore lost is still a mismatch the drill would see.
      await o.drillReset();
      await o.drillPut('track_notes', [noteRow]);
      expect(await counts()).toEqual({ music_state: 0, track_notes: 1 });
      await o.drillEmpty();
    });
  });
});
