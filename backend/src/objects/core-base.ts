// The first half of the Core object (see core.ts): the P1 routes' data, the change feed and the
// live channel's sockets, and the helpers every area uses: `write` (commit.ts: one transaction,
// then the live channel), `run` (area failures as `{ok:false, code}`) and `schedule` (the alarm).
import type { ChangeKind, ChangesResponse, ErrorRow, PerfRequest, Settings } from '../../../shared/contract/api';
import { SANDBOX_INSTANCE } from '../../../shared/contract/evals.ts';
import { sha256Hex } from '../areas/auth/crypto';
import * as day from '../areas/conversation/day';
import { Hub } from '../areas/feed/hub';
import * as feed from '../areas/feed/store';
import { laneToday } from '../areas/jobs/lane';
import * as jobs from '../areas/jobs/store';
import { fireConfig } from '../areas/mind/fire';
import * as mstore from '../areas/mind/store';
import * as wake from '../areas/mind/wake';
import * as ops from '../areas/ops/store';
import type { PushContext } from '../areas/push/rules';
import { quietUntil, quietWindow } from '../areas/settings/quiet';
import * as settings from '../areas/settings/store';
import { nudgeWaitMs } from '../areas/surfaces/arrange';
import { attempt, Fail, type Out } from '../lib/result';
import { HOUR } from '../lib/time';
import { type ClassHealth, OwnerObject } from './base';
import { commit, type Made, type Writer } from './commit';
import { CORE_MIGRATIONS } from './core.migrations';

/** P1 (settings, errors, perf, health), the change feed and the live channel, and the write and
 * alarm helpers every area uses. `Core` adds the P2 areas on top. */
export abstract class CoreBase extends OwnerObject {
  protected readonly hub: Hub;
  protected alarmAt: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env, CORE_MIGRATIONS, 'core');
    this.hub = new Hub(ctx);
    // Pings are answered by the runtime without waking the object (API.md §12).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  protected tz(): string {
    return day.ownerTz(this.db, this.env.OWNER_TZ);
  }

  protected write<T>(fn: (w: Writer) => T, at = Date.now()): T {
    const r = commit(this.ctx.storage, this.db, fn, at);
    if (r.kinds.length) {
      this.hub.changed(r.seq, r.kinds);
      this.committed(r.kinds, r.made, at);
    }
    return r.value;
  }

  /** After a commit that changed something: what a watch waits on (core-watches.ts). */
  protected abstract committed(kinds: ChangeKind[], made: Made[], at: number): void;

  protected run<T>(fn: (w: Writer) => T): Out<T> {
    return attempt(() => this.write(fn));
  }

  /** This is the eval sandbox (`core-eval`, EVALS.md §1.1): it never fires a routine, and only it
   * may be reset. Read from the object's own name, never from anything stored in it. */
  protected get sandboxed(): boolean {
    return this.ctx.id.name === SANDBOX_INSTANCE;
  }

  protected configured(): boolean {
    return !this.sandboxed && fireConfig(this.env, 'chat') !== null;
  }

  /** When the soonest set reminder is due, or null (core-reminders.ts keeps it in memory). */
  protected abstract reminderDue(): number | null;
  /** When the watches next need the alarm: the soonest `at`, or now for a queue just met (core-watches.ts). */
  protected abstract watchDue(): number | null;

  /** When the soonest scheduled verb or plan is due, or null (core-verbs.ts keeps it in memory). */
  protected abstract verbsDue(): number | null;

  /** Sets the alarm to the next due wake retry, requeue, job, reminder, scheduled verb or watch,
   * writing only when it moves. */
  protected schedule(): void {
    const due = [this.reminderDue(), this.verbsDue(), this.watchDue()];
    const times = [wake.nextAlarmAt(this.db), jobs.nextDue(this.db), ...due].filter((x): x is number => x !== null);
    const t = times.length ? Math.min(...times) : null;
    if (t !== null && t !== this.alarmAt) {
      this.alarmAt = t;
      void this.ctx.storage.setAlarm(t);
    }
  }

  // --- P1: settings, errors, perf, health ------------------------------------------------------

  settings(): Settings {
    return { 'owner.tz': this.env.OWNER_TZ || 'UTC', min_client: 0, ...settings.allSettings(this.db) };
  }

  minClient(): number {
    const v = settings.getSetting(this.db, 'min_client');
    return typeof v === 'number' ? v : 0;
  }

  patchSettings(patch: Record<string, unknown>, actor: string): Record<string, unknown> {
    return this.write((w) => {
      for (const [key, value] of Object.entries(patch)) {
        settings.putSetting(w.db, key, value, actor, w.at);
        w.change('setting', `setting:${key}`);
      }
      return patch;
    });
  }

  reportErrors(items: ops.StoredError[]): void {
    this.write((w) => {
      for (const e of items)
        ops.upsertError(
          w.db,
          e.fingerprint ?? sha256Hex(`${e.source}|${e.code}|${e.route ?? ''}`).slice(0, 32),
          e,
          w.at,
        );
      w.change('error');
    });
  }

  listErrors(open: boolean, limit: number, after: [number, string] | null, since: number | null = null): ErrorRow[] {
    return ops.listErrors(this.db, open, limit, after, since);
  }

  resolveError(fingerprint: string): number {
    return this.write((w) => {
      const n = ops.resolveError(w.db, fingerprint, w.at);
      if (n) w.change('error');
      return n;
    });
  }

  putPerf(p: PerfRequest): void {
    this.ctx.storage.transactionSync(() => ops.putPerf(this.db, p));
  }

  /** Deep health's Core part; `bulk_lane`: today's bulk lane (areas/jobs/lane.ts). */
  deepHealth(): ClassHealth & {
    errors_open: number;
    min_client: number;
    wakes_today: number;
    jobs_backlog: number;
    bulk_lane: { day: string; rows: number; cap: number };
  } {
    const { day, rows, cap } = laneToday(this.db, Date.now());
    return {
      ...this.health(),
      jobs_backlog: jobs.backlog(this.db),
      bulk_lane: { day, rows, cap },
      errors_open: ops.countOpenErrors(this.db),
      min_client: this.minClient(),
      wakes_today: mstore.wakesToday(this.db, Date.now() - 24 * HOUR),
    };
  }

  // --- the change feed and the live channel ----------------------------------------------------

  lastSeq(): number {
    return feed.lastSeq(this.db);
  }

  changes(after: number, limit: number): Out<ChangesResponse> {
    return attempt(() => {
      const oldest = feed.oldestSeq(this.db);
      const last = feed.lastSeq(this.db);
      // Older than the oldest kept row, or past the newest (the store was restored to an earlier
      // point): either way the client must reload instead of trusting its cursor.
      if (after > last || (after > 0 && oldest > 0 && after < oldest - 1)) throw new Fail('resync_required');
      const items = after === last ? [] : feed.changesAfter(this.db, after, limit + 1);
      const more = items.length > limit;
      const page = items.slice(0, limit);
      return { items: page, next_after: page.at(-1)?.seq ?? Math.max(after, last), more };
    });
  }

  liveTicket(hash: string, sessionId: string, expiresAt: number): void {
    this.ctx.storage.transactionSync(() => feed.putTicket(this.db, hash, sessionId, expiresAt));
  }

  consumeTicket(hash: string): string | null {
    return this.ctx.storage.transactionSync(() => feed.consumeTicket(this.db, hash, Date.now()));
  }

  liveRevoke(sessionIds: string[]): number {
    return this.hub.revoke(sessionIds);
  }

  /** The Auth object created or cleared a notice: one `notice` change, so an open home reloads
   * /v1/auth/me and shows or folds its card (SIGN-IN.md §11.4). */
  noticeChanged(): void {
    this.write((w) => w.change('notice'));
  }

  /** What a push waits on (BEHAVIOR.md §3.4): the owner's zone and quiet hours, whether a phone shows
   * Thunderhead, when the owner last wrote, and their `mind.pushes`. */
  pushContext(): PushContext {
    const now = Date.now();
    const last = this.db.one<{ at: number }>(
      `SELECT created_at AS at FROM messages WHERE author = 'owner' ORDER BY seq DESC LIMIT 1`,
    );
    return {
      now,
      tz: this.tz(),
      quiet: quietWindow(this.db),
      quiet_until: quietUntil(this.db, now),
      looking: this.hub.looking(now),
      owner_at: last?.at ?? null,
      pushes: String(settings.getSetting(this.db, 'mind.pushes') ?? 'never'),
      nudge_wait_ms: nudgeWaitMs(this.db),
    };
  }

  /** WebSocket upgrades from the Worker only: `/live` for a phone whose ticket the Worker already
   * consumed (TH-Live-Session), `/wait` for a waiting mind. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 400 });
    const path = new URL(request.url).pathname;
    const session = request.headers.get('TH-Live-Session');
    if (path !== '/wait' && !(path === '/live' && session)) return new Response(null, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.hub.accept(
      server,
      path === '/wait' ? 'wait' : { session_id: session as string },
      this.lastSeq(),
      this.minClient(),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(): void {
    // Clients never send data (API.md §12); pings are auto-answered.
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    try {
      ws.close(code === 1005 ? 1000 : code, 'bye');
    } catch {
      // already closed
    }
  }
}
