// The Music object (MUSIC.md §1.2, MIGRATION.md I7): the catalog of the owner's library, one row per
// track keeping the old catalog's ids, content keys and records, the catalog's change log, and its
// state. The class shipped alone in its own deploy (a Durable Object class change cannot be rolled
// back). P5 step 2 fills it from the old export (areas/import, datasets `music` and `music_log`) and
// serves it: the whole catalog without waveforms under one ETag, one track's waveform, and the
// content keys a signed link needs. P5 step 3 makes it the catalog's single writer for the upload
// tools (areas/music/writer.ts), one operation at a time. Its code layers: the listening history
// (step 5, MUSIC.md §16) music-taste.ts; the mind's tags, notes and songs by feeling music-packs.ts and
// music-mind.ts; the owner's marks and playlists (step 6) music-sync.ts; the knowledge and picks
// (step 7) music-know.ts and music-picks.ts; the catalog in changes (`?since=`) music-delta.ts.
import type { BackupOf } from '../areas/backups/ops';
import { page, type Row } from '../areas/backups/rows';
import { METER_DAYS_SQL } from '../areas/meter/migrations';
import { withAlbumId } from '../areas/music/album-id';
import { catalogTrack } from '../areas/music/catalog-delta';
import { HISTORY_SQL, HISTORY_TABLES } from '../areas/music/history-store';
import { KNOW_SQL, KNOW_TABLES } from '../areas/music/know-sql';
import { knowState } from '../areas/music/know-state';
import { LISTEN_SQL, LISTEN_TABLES } from '../areas/music/listen-store';
import { NOTES_SQL, NOTES_TABLES } from '../areas/music/notes-sql';
import * as store from '../areas/music/store';
import { clearStale, lowerCursor, staleMark } from '../areas/music/store-notes';
import { SYNC_SQL, SYNC_TABLES } from '../areas/music/sync-sql';
import { type Ctx, MusicError, OPS, type Op } from '../areas/music/writer';
import { ANALYSIS_OPS } from '../areas/music/writer-analysis';
import { EDIT_OPS } from '../areas/music/writer-edit';
import type { Migration } from './base';
import { MusicDelta } from './music-delta';
import { streamTracks } from './music-export';

export const MUSIC_MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'catalog',
    kind: 'expand',
    sql: [
      `CREATE TABLE tracks (
        ord INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        sha256 TEXT NOT NULL,
        size INTEGER NOT NULL,
        audio_key TEXT NOT NULL,
        cover_key TEXT,
        record_json TEXT NOT NULL,
        waveform TEXT,
        updated_at INTEGER NOT NULL
      )`,
      'CREATE INDEX tracks_content ON tracks (sha256, size)',
      `CREATE TABLE catalog_log (
        seq INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        op TEXT NOT NULL,
        track_id TEXT,
        before_json TEXT
      )`,
      `CREATE TABLE music_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      ) WITHOUT ROWID`,
    ],
  },
  {
    version: 2,
    name: 'meter_days',
    kind: 'expand',
    sql: [METER_DAYS_SQL],
  },
  // The listening pass's tables (cut 2026-11-04; they stay, empty: steps only add). listen-store.ts.
  { version: 3, name: 'listen', kind: 'expand', sql: LISTEN_SQL },
  // What the mind knows of each song (MUSIC.md §10.5): areas/music/notes-sql.ts.
  { version: 4, name: 'track_notes', kind: 'expand', sql: NOTES_SQL },
  // The owner's listening history (MUSIC.md §16): areas/music/history-store.ts.
  { version: 5, name: 'listens', kind: 'expand', sql: HISTORY_SQL },
  // The owner's marks and playlists on every phone (MUSIC.md §1.4): areas/music/sync-sql.ts.
  { version: 6, name: 'music_sync', kind: 'expand', sql: SYNC_SQL },
  // What the Worker knows of the music beyond the files, and picks to add (MUSIC.md §19): know-sql.ts.
  { version: 7, name: 'music_know', kind: 'expand', sql: KNOW_SQL },
];

/** Every catalog table, the listening pass's, the mind's notes and ratings, the listening history and
 * the owner's plays and playlists, in the backup and the export (DATA.md §10); `meter_days` (counts), the derived `find_packs`,
 * ListenBrainz's `similar_artists` and the knowledge's facts, names and credits (fetched again) stay out of both. */
export const MUSIC_TABLES = [
  'tracks',
  'catalog_log',
  'music_state',
  ...LISTEN_TABLES,
  ...NOTES_TABLES,
  ...HISTORY_TABLES.filter((t) => t !== 'similar_artists'),
  ...SYNC_TABLES,
  ...KNOW_TABLES,
] as const;

/** The one instance: the owner's library. */
export const MUSIC_INSTANCE = 'library';

export function musicObject(env: Env): DurableObjectStub<Music> {
  return env.MUSIC.getByName(MUSIC_INSTANCE);
}

/** The upload tools' operations (POST /v1/music/uploads/:op). */
export const WRITE_OPS: Readonly<Record<string, Op>> = { ...OPS, ...ANALYSIS_OPS, ...EDIT_OPS };

/** An operation's answer: the old writer's own body, or its status and why not. */
export interface WriteResult {
  status: number;
  body: Record<string, unknown>;
}

/** What an import step wrote: rows (index entries included), tracks or log rows changed, and the
 * tracks skipped because another track holds their place. */
export interface PutResult {
  written: number;
  changed: number;
  clashes?: string[];
}

export class Music extends MusicDelta {
  /** The catalog as last built, by its ETag: built once per change, not per phone. */
  private built: { etag: string; text: string } | null = null;
  /** The records' total length, read once per start and grown by each new track. */
  private recordBytes: number | null = null;
  /** How many tracks, counted once per start and kept as tracks come and go: a count reads every
   * row, and the free plan meters rows read (2026-10-31: per-song counts read 4.4M in a day). */
  private trackTotal: number | null = null;

  /** What a write or an import may have changed: read again when next needed. */
  private forget(): void {
    this.recordBytes = null;
    this.trackTotal = null;
    this.dropIndex();
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env, MUSIC_MIGRATIONS, 'music');
  }

  /** Puts imported tracks in one transaction; the catalog's version moves only if one changed. */
  importTracks(rows: store.TrackRow[], at: number): PutResult {
    return this.ctx.storage.transactionSync(() => {
      let written = 0;
      let changed = 0;
      let low = Number.POSITIVE_INFINITY;
      const clashes: string[] = [];
      for (const r of rows) {
        const n = store.putTrack(this.db, r);
        if (n < 0) clashes.push(r.id);
        else written += n;
        if (n > 0) {
          changed++;
          low = Math.min(low, r.ord);
        }
      }
      if (changed) {
        // Not in the change log: a phone's copy from before is sent whole (catalog-delta.ts).
        store.bump(this.db, at, { unlogged: true });
        // An imported song keeps its old place, maybe below the night's: the night offers it.
        lowerCursor(this.db, low);
        this.forget();
      }
      return { written, changed, clashes };
    });
  }

  importLog(rows: store.LogRow[]): PutResult {
    return this.ctx.storage.transactionSync(() => {
      let written = 0;
      let changed = 0;
      for (const r of rows) {
        const n = store.putLog(this.db, r);
        written += n;
        if (n > 0) changed++;
      }
      return { written, changed };
    });
  }

  /** The import's spot checks read back what was written. */
  tracks(ids: string[]): store.TrackRow[] {
    return store.tracksById(this.db, ids);
  }

  log(seqs: number[]): store.LogRow[] {
    return store.logBySeq(this.db, seqs);
  }

  /** The catalog's ETag (one row read): what a phone's revalidation costs. */
  catalogTag(): string {
    return store.etagOf(store.version(this.db));
  }

  /** The whole catalog without waveforms, in the old published file's shape (`r2-library`, the
   * ported player's format): each track's record as the old catalog kept it, `waveformBars` and
   * `waveformAt` (the row's last change) on the ones with a waveform to fetch. */
  catalog(): { etag: string; text: string } {
    const v = store.version(this.db);
    const etag = store.etagOf(v);
    if (this.built?.etag === etag) return this.built;
    const rows = store.catalogRows(this.db);
    // `waveformAt`: the row's last change, so a phone fetches a waveform registered again.
    const tracks = rows.map(catalogTrack);
    const head = { version: 1, kind: 'r2-library', complete: true, count: rows.length };
    const generatedAt = new Date(v.changed_at).toISOString();
    const text = `${JSON.stringify({ ...head, generatedAt }).slice(0, -1)},"tracks":[${tracks.join(',')}]}`;
    this.built = { etag, text };
    return this.built;
  }

  /** The catalog for the route, as an answer whose body streams: one RPC answer holds 32 MiB at most,
   * which the text as a string passed at about 14,200 songs (500s from 2026-11-25 02:20 UTC). */
  catalogAnswer(): Response {
    const c = this.catalog();
    return new Response(c.text, { headers: { ETag: c.etag } });
  }

  waveform(id: string): string | null {
    return store.waveform(this.db, id);
  }

  keys(ids: string[]): { id: string; audio_key: string; cover_key: string | null }[] {
    return store.keys(this.db, ids);
  }

  counts(): { tracks: number; waveforms: number; log: number } {
    return store.counts(this.db);
  }

  /** Songs added since `since`, counted to 100 (GET /v1/briefing's line of the day). */
  addedSince(since: number): number {
    return store.addedSince(this.db, since);
  }

  /** Songs whose waveform Muse still has to measure (MUSE-WAVEFORMS.md: none, or not `rms`), as the
   * knowledge's seed last counted them (one row read), or null before it has (the Briefing's line). */
  wavesToDo(): number | null {
    const w = knowState(this.db).waveforms;
    return w ? w.none + w.peak : null;
  }

  /** One upload-tool operation. Its R2 checks run first; its writes are one transaction. */
  async write(op: string, body: Record<string, unknown>, now = Date.now()): Promise<WriteResult> {
    const fn = Object.hasOwn(WRITE_OPS, op) ? WRITE_OPS[op] : undefined;
    if (!fn) return { status: 404, body: { error: 'Unknown music operation' } };
    const media = this.env.MEDIA;
    if (!media) return { status: 503, body: { error: 'Music storage is not configured' } };
    const c: Ctx = {
      db: this.db,
      // Each commit's time is after the last one's (writes interleave across their bucket checks).
      tx: (f) =>
        this.ctx.storage.transactionSync(() => {
          c.now = Math.max(c.now, store.version(this.db).changed_at + 1);
          return f();
        }),
      media,
      now,
      bytes: () => {
        this.recordBytes ??= store.recordBytes(this.db);
        return this.recordBytes;
      },
      grow: (n) => {
        if (this.recordBytes !== null) this.recordBytes += n;
      },
      tracks: () => {
        this.trackTotal ??= store.trackCount(this.db);
        return this.trackTotal;
      },
      counted: (n) => {
        if (this.trackTotal !== null) this.trackTotal += n;
      },
    };
    try {
      const out = { status: 200, body: await fn(c, body) };
      this.dropIndex();
      return out;
    } catch (e) {
      // A failed operation's transaction rolled back: what was kept in memory may not match.
      this.forget();
      if (e instanceof MusicError) return { status: e.status, body: { error: e.message, ...e.extra } };
      throw e;
    }
  }

  /** What the weekly backup of this object needs when it starts (areas/backups). */
  async backupOf(): Promise<BackupOf> {
    const bookmark = await this.ctx.storage.getCurrentBookmark().catch(() => null);
    return { tables: [...MUSIC_TABLES], schema_version: this.migration, bookmark };
  }

  /** One page of a table in key order, for the backup and the export. */
  page(table: string, after: unknown[] | null, limit: number): { rows: Row[]; last: unknown[] | null } {
    if (!(MUSIC_TABLES as readonly string[]).includes(table)) throw new Error('not a Music table');
    return page(this.db, table, after, limit);
  }

  /** The drill's restore of a table (base.ts; refused anywhere but a drill scratch). Restoring
   * `track_notes` fires its triggers (notes-sql.ts), which mark find's packs stale in `music_state`:
   * that mark is the restore's, not the backup's, so it goes again unless one was there before (the
   * backup's own, a failed rebuild's). Without this the drill counts one `music_state` row too many. */
  override async drillPut(table: string, rows: Row[]): Promise<number> {
    if (table !== 'track_notes') return super.drillPut(table, rows);
    const marked = staleMark(this.db) !== null;
    const written = await super.drillPut(table, rows);
    if (!marked) clearStale(this.db);
    return written;
  }

  /** The whole catalog with each waveform inline, for the tools (the old writer's `export`). */
  exportCatalog(): string {
    const v = store.version(this.db);
    const tracks = store.exportRows(this.db).map((r) => {
      if (!r.waveform) return withAlbumId(r.record_json);
      const t = JSON.parse(withAlbumId(r.record_json)) as { metadata: Record<string, unknown> };
      t.metadata.waveform = r.waveform;
      return JSON.stringify(t);
    });
    const head = { version: 1, kind: 'r2-library', complete: true, count: tracks.length };
    const generatedAt = new Date(v.changed_at || Date.now()).toISOString();
    return `${JSON.stringify({ ...head, generatedAt }).slice(0, -1)},"tracks":[${tracks.join(',')}]}`;
  }

  /** Streaming form of exportCatalog(), avoiding Cloudflare's 32 MiB DO RPC string limit and double-buffering. */
  exportCatalogAnswer(): Response {
    const v = store.version(this.db);
    const rows = store.exportRows(this.db);
    const head = { version: 1, kind: 'r2-library', complete: true, count: rows.length };
    const generatedAt = new Date(v.changed_at || Date.now()).toISOString();
    const prefix = `${JSON.stringify({ ...head, generatedAt }).slice(0, -1)},"tracks":[`;
    return streamTracks(prefix, rows, (r) => {
      if (!r.waveform) return withAlbumId(r.record_json);
      const t = JSON.parse(withAlbumId(r.record_json)) as { metadata: Record<string, unknown> };
      t.metadata.waveform = r.waveform;
      return JSON.stringify(t);
    });
  }
}
