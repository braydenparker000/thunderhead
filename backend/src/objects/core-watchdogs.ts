// The watchdogs' half of the Core object (P4 stage D, areas/watchdogs): each 15-minute tick gathers
// the row meter (areas/meter: every object's day, kept in meter_days), runs the built checks and,
// when a trip wakes mind-reflex, fires its task after the commit; the reflex reads every
// watchdog's state and reports what it did. Today's use against the Free plan also gives the
// owner's one push from 80% and the hold the heavy work waits on. What is wrong reaches the owner
// in the site (OPERATIONS.md §8.5): the cron's heartbeat, the mind's state, the Briefing's lines,
// the day's one bundled push and the site's state (the cron's own look and the outside watcher's
// word). The sandbox runs none of it. A code layer of the one Core class.
import type { MeterResponse } from '../../../shared/contract/api';
import type { OwnerWatch } from '../../../shared/contract/watch.ts';
import type {
  WatchdogDrillResponse,
  WatchdogHandledRequest,
  WatchdogItem,
  WatchdogName,
} from '../../../shared/contract/watchdogs.ts';
import { gather } from '../areas/meter/gather';
import { meterResponse, quotaHold, quotaLine, safeQuota } from '../areas/meter/quota';
import { type DayRow, putDay } from '../areas/meter/store';
import { fire, fireConfig } from '../areas/mind/fire';
import * as mstore from '../areas/mind/store';
import type { PushContext } from '../areas/push/rules';
import { putSetting } from '../areas/settings/store';
import { GATHER, type Gather } from '../areas/watchdogs/checks';
import * as watchdogs from '../areas/watchdogs/ops';
import { alarmPush, alarms, cronBeat, mindWatch } from '../areas/watchdogs/owner';
import { siteLook, siteWord } from '../areas/watchdogs/site';
import * as wstore from '../areas/watchdogs/store';
import type { Out } from '../lib/result';
import { MINUTE } from '../lib/time';
import type { Caller } from './caller';
import { CoreEvals } from './core-evals';

export abstract class CoreWatchdogs extends CoreEvals {
  /** The tick's watchdog pass, the meter's first; returns the reflex wake it fired, if any. */
  protected async watchdogTick(now: number, fetchImpl: typeof fetch): Promise<string | null> {
    if (this.sandboxed) return null;
    // A meter that fails this tick leaves the last rows standing; the checks and the tick go on.
    await this.meterTick(now).catch(() => undefined);
    const cfg = fireConfig(this.env, 'reflex');
    const gathered: Partial<Record<WatchdogName, unknown>> = {};
    for (const [name, gather] of Object.entries(GATHER) as [WatchdogName, Gather][])
      if (watchdogs.built(name))
        try {
          gathered[name] = await gather(this.env, this.db);
        } catch {
          // Absent: the check decides what no answer means.
        }
    const ctx = {
      tz: this.tz(),
      dbBytes: this.db.size,
      nightConfigured: this.nightConfigured(),
      gathered,
      quota: safeQuota(this.db, now),
    };
    const f = this.write((w) => watchdogs.watch(w, ctx, cfg !== null), now);
    if (f && cfg) {
      const r = await fire(cfg, fetchImpl);
      this.write((w) => mstore.recordFire(w.db, f.id, r.status, r.session_id, r.error));
    }
    return f?.id ?? null;
  }

  /** When the meter last asked the other objects (in memory: a fresh instance asks at once). */
  private gatheredAt = 0;

  /** The meter's pass (DATA.md §3): the other objects' days, kept in meter_days where they grew (four
   * rows written at most, none for a class that didn't); Core's own row follows its own rules, and
   * the quota reads it live. */
  private async meterTick(now: number): Promise<void> {
    this.gatheredAt = now;
    const rows = await gather(this.env);
    this.meter.report();
    if (rows.length)
      this.ctx.storage.transactionSync(() => {
        for (const r of rows) putDay(this.db, r, now);
      });
  }

  /** GET /v1/ops/meter: the other objects asked at most once a minute (so a run of calls doesn't
   * wake and write them all each time), then each class's days and today's use. */
  async meterDays(days: number, now = Date.now()): Promise<MeterResponse> {
    if (!this.sandboxed && Math.abs(now - this.gatheredAt) >= MINUTE) await this.meterTick(now).catch(() => undefined);
    return meterResponse(this.db, days, now);
  }

  /** While today is past 80% of the day's budget, when the heavy work may run again (00:00 UTC);
   * `live`: a class's day fresher than Core's row for it (the upload tools' check brings Music's). */
  quotaHold(now = Date.now(), live: DayRow[] = []): number | null {
    return quotaHold(this.db, now, live);
  }

  /** From 80%, the day's one quota push rides along with every delivery run: Auth's outbox keeps it
   * once by its id, and it waits only for quiet hours, as a sign-in notice does. */
  override pushContext(): PushContext {
    const ctx = super.pushContext();
    if (this.sandboxed) return ctx;
    const q = safeQuota(this.db, ctx.now);
    const body = quotaLine(q, ctx.tz);
    const withQuota =
      q?.hold_until && body ? { ...ctx, quota: { id: `quota-${q.day}`, at: ctx.now, until: q.hold_until, body } } : ctx;
    const alarm = alarmPush(this.db, ctx.now, ctx.tz);
    return alarm ? { ...withQuota, alarm } : withQuota;
  }

  /** The cron's heartbeat (areas/ops/cron.ts): when it last ran and the steps that failed in it. */
  cronBeat(at: number, failed: string[]): void {
    this.ctx.storage.transactionSync(() => putSetting(this.db, 'ops.cron', { at, failed }, 'worker', at));
  }

  /** Deep health's `watch`: the heartbeat, the mind's state and the owner's lines; `push` and
   * `missing` come from the Auth object and every object's health. */
  ownerWatch(push: boolean, missing: string[], now = Date.now()): OwnerWatch {
    const tz = this.tz();
    const lines = this.sandboxed ? [] : alarms(this.db, now, tz).lines;
    return {
      cron: cronBeat(this.db),
      roll_at: wstore.dayStartedAt(this.db)?.at ?? null,
      mind: mindWatch(this.db, now, tz),
      push,
      missing,
      lines,
    };
  }

  /** POST /v1/ops/site: the outside watcher's word; the push it calls for, or null. */
  siteWord(state: 'down' | 'up'): 'down' | 'up' | null {
    return this.write((w) => siteWord(w, state));
  }

  /** The cron's own look at the site (areas/watchdogs/site-check.ts): the push it calls for, or null. */
  siteLook(ok: boolean, at = Date.now()): 'down' | 'up' | null {
    return this.write((w) => siteLook(w, ok), at);
  }

  watchdogs(): WatchdogItem[] {
    return watchdogs.list(this.db);
  }

  watchdogHandled(c: Caller, name: WatchdogName, r: WatchdogHandledRequest): Out<WatchdogItem> {
    return this.run((w) => watchdogs.handled(w, c, name, r));
  }

  /** A drill: trips the watchdog by hand and fires the reflex after the commit, when connected. */
  async watchdogDrill(
    c: Caller,
    name: WatchdogName,
    fetchImpl: typeof fetch = fetch,
  ): Promise<Out<WatchdogDrillResponse>> {
    const cfg = fireConfig(this.env, 'reflex');
    const out = this.run((w) => watchdogs.drill(w, c, name, cfg !== null));
    if (!out.ok) return out;
    const { item, wake } = out.value;
    if (!wake || !cfg) return { ok: true, value: { item, wake_id: null, fired: cfg ? 'limited' : 'not_connected' } };
    const r = await fire(cfg, fetchImpl);
    this.write((w) => mstore.recordFire(w.db, wake.id, r.status, r.session_id, r.error));
    return { ok: true, value: { item, wake_id: wake.id, fired: r.status === 200 ? 'fired' : 'failed' } };
  }
}
