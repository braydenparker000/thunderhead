// The Core object: the owner's data. It only composes the areas (areas/<name>/): every RPC is a thin call into an
// area, every write runs through `write` (commit.ts: area mutation + ledger + change feed in one transaction, then the
// live channel), and area failures come back as `{ok:false, code}` (lib/result.ts). No timers: wake retries and
// requeues use the alarm. The P1 data, the feed and the sockets are in core-base.ts; memory (P3) is in core-memory.ts,
// the night shift's run and input in core-night.ts, the import in core-import.ts and proposals (P4) in
// core-proposals.ts, the evals in core-evals.ts, the watchdogs (each tick) in core-watchdogs.ts and backups, the drill
// and exports in core-backups.ts, Muse's work orders and the Briefing in core-work.ts, the predictions (P9) in
// core-predictions.ts, the reminders in core-reminders.ts, the phone's reports in core-reports.ts, Podcasts'
// positions and follows in core-podcasts.ts, reading threads, off the record, Delete, Restore and the prune
// pass in core-held.ts, the verbs, plans and scheduled actions in core-verbs.ts, and the watches (the day pulse)
// under them all, in core-watches.ts. The alarm also runs the chunked jobs (areas/jobs).
import type {
  BriefRequest,
  JsonObject,
  LiveWaitResponse,
  MindNoteRequest,
  MindStatusRequest,
  PendingResponse,
  PutLedgerRequest,
  PutSurfaceRequest,
  TodayResponse,
} from '../../../shared/contract/api';
import { WATCHDOG_LIMITS } from '../../../shared/contract/watchdogs.ts';
import { drillJob } from '../areas/backups/drill';
import { exportJob } from '../areas/backups/export-job';
import { backupJob } from '../areas/backups/job';
import * as day from '../areas/conversation/day';
import * as convo from '../areas/conversation/ops';
import { searchMessages } from '../areas/conversation/search';
import * as cstore from '../areas/conversation/store';
import { importJob } from '../areas/import/job';
import { type JobHandler, runJobs } from '../areas/jobs/runner';
import * as ledger from '../areas/ledger/ops';
import { type LedgerFilter, page as ledgerPage } from '../areas/ledger/store';
import { assemble } from '../areas/mind/assemble';
import { type FireResult, fire, fireConfig } from '../areas/mind/fire';
import { nightDayOf, nightWake } from '../areas/mind/night';
import * as mind from '../areas/mind/ops';
import * as stop from '../areas/mind/stop';
import * as mstore from '../areas/mind/store';
import * as wake from '../areas/mind/wake';
import { onClaim } from '../areas/mind/watches/pulse';
import { historyJob } from '../areas/music/history-job';
import { MUSIC_JOBS } from '../areas/music/know-job';
import { lawsAtClaim, settle as settleProposals } from '../areas/proposals/ops';
import { embedJob } from '../areas/search/embed-job';
import type { BriefReports } from '../areas/senses/brief';
import * as surfaces from '../areas/surfaces/ops';
import { list as listSurfaces } from '../areas/surfaces/store';
import { dropUnasked } from '../areas/verbs/follow';
import * as verbs from '../areas/verbs/ops';
import * as placed from '../areas/work/placed';
import { coreInstance } from '../http/sandbox';
import { scrubMessage } from '../http/scrub';
import { attempt } from '../lib/result';
import { dayBefore, MINUTE } from '../lib/time';
import type { Caller } from './caller';
import { CoreDiag } from './core-diag';
import { sensesObject } from './senses';

/** Every job kind Core runs, by kind (JOBS.md §4.4). */
const JOB_HANDLERS: Record<string, JobHandler> = {
  [importJob.kind]: importJob,
  [backupJob.kind]: backupJob,
  [drillJob.kind]: drillJob,
  [exportJob.kind]: exportJob,
  [historyJob.kind]: historyJob,
  ...MUSIC_JOBS,
  [embedJob.kind]: embedJob,
};

export class Core extends CoreDiag {
  // --- the conversation ------------------------------------------------------------------------

  today(): TodayResponse {
    const d = day.currentDay(this.db, this.tz(), Date.now());
    const thread = cstore.dailyThread(this.db, d);
    return { thread, messages: thread ? cstore.lastMessages(this.db, thread.id, 50) : [], seq: this.lastSeq(), day: d };
  }

  putMessage(c: Caller, p: convo.PutMessage) {
    const out = this.run((w) => {
      let r = convo.putMessage(w, c, p, this.tz());
      // "@muse …" asks Muse, not the mind: its order and line answer it here (areas/work); no wake.
      const asked = r.created && p.mention === 'muse';
      if (asked) r = { ...r, message: placed.fromMention(w, r.message) };
      const ownerNew = r.created && r.message.author === 'owner' && !asked;
      if (r.created && c.who === 'C' && r.message.kind === 'text') {
        // The chat mind's reply after a Stop ("Stopped. Done: … Not done: …") clears it, and once
        // nothing waits the mind is listening again, so the edge stops pulsing.
        stop.clear(w);
        if (cstore.unansweredIds(w.db).length === 0) wake.setPresence(w, 'listening');
      }
      return {
        ...r,
        wake: ownerNew ? wake.maybeWake(w, 'message', this.configured()) : null,
        stop: c.who === 'C' && stop.standing(w.db) !== null,
        // Owner messages waiting untaken while the chat mind posts: th tells it (TH-Waiting).
        waiting: c.who === 'C' && wake.leaseLive(w.db, w.at) ? cstore.untakenCount(w.db) : 0,
      };
    });
    this.schedule();
    return out;
  }

  patchMessage(id: string, body: string | undefined, meta: JsonObject | undefined) {
    return this.run((w) => convo.patchMessage(w, id, body, meta));
  }

  searchMessages(match: string, since: number | null, until: number | null, thread: string | null, limit: number) {
    return searchMessages(this.db, match, since, until, thread, limit);
  }

  // --- the mind ---------------------------------------------------------------------------------

  typing() {
    const f = this.write((w) => wake.maybeWake(w, 'prewarm', this.configured()));
    this.schedule();
    return f;
  }

  async brief(_c: Caller, r: BriefRequest) {
    const reports = await this.briefReports(r.role);
    return attempt(() => {
      // The claim also checks the session's laws file against the pin (a card when it differs).
      const claimed = r.claim
        ? this.write((w) => {
            const out = mind.claim(w, r, this.tz());
            lawsAtClaim(w, r.constitution_sha256, this.tz());
            // The chat takes the watches that woke it, and the queue the night or a backoff held.
            if (r.role === 'chat' && out.wake) onClaim(w, r.session_id, out.wake.id);
            return out;
          }).wake
        : null;
      // A claim hands out what the briefing shows: the requeue alarm must cover it.
      if (r.claim) this.schedule();
      let offRecord = false;
      const out = assemble(this.db, r.role, this.tz(), Date.now(), claimed, r.constitution_sha256, r.session_id, {
        nightConfigured: this.nightConfigured(),
        offRecordSeen: () => {
          offRecord = true;
        },
        reports,
      });
      // A briefing that hands out a message off the record marks the session: it writes no memory.
      if (offRecord) this.markOffRecord(r.session_id, r.role);
      return out;
    });
  }

  /** What the briefing reads of the phone's reports (areas/senses/brief.ts): the day's song events
   * and the rollups that say how its arrangements were met. Reflex and the sandbox read none; a
   * Senses object that can't answer leaves them out (the briefing says "not known"). */
  private async briefReports(role: BriefRequest['role']): Promise<BriefReports | null> {
    if (role === 'reflex' || this.sandboxed) return null;
    const open = day.currentDay(this.db, this.tz(), Date.now());
    const on = role === 'night' && !this.checkinNear() ? nightDayOf(open) : open;
    return sensesObject(this.env)
      .briefReports({ day: open, from: on, to: dayBefore(on, -1), music: role === 'chat' })
      .catch(() => null);
  }

  mindStatus(
    c: Caller,
    r: MindStatusRequest & { resets_at?: number },
  ): { typing: boolean; stop: boolean; waiting: number } {
    const out = this.write((w) => mind.status(w, c.session_id, roleOf(c), r));
    if (r.state === 'limited' && out.counts) this.write((w) => wake.limited(w, r.error ?? null, r.resets_at ?? null));
    if (out.typing) this.hub.typing(Date.now() + 60_000);
    // The lease it let go, the backoff's end: the alarm follows.
    if (r.state === 'limited' && out.counts) this.schedule();
    return { typing: out.typing, waiting: out.waiting, stop: roleOf(c) === 'chat' && stop.standing(this.db) !== null };
  }

  /** The owner tapped Stop (POST /v1/mind/stop). */
  stop(): void {
    this.write((w) => stop.request(w));
  }

  mindNote(c: Caller, r: MindNoteRequest) {
    return this.run((w) => mind.note(w, c.session_id, roleOf(c), r));
  }

  mindTaint(c: Caller, source: string, songs = false) {
    return attempt(() =>
      this.ctx.storage.transactionSync(() =>
        mind.taint(this.db, c.session_id, roleOf(c), source, Date.now(), this.tz(), songs),
      ),
    );
  }

  mindPending(c: Caller): PendingResponse {
    return mind.pending(this.db, c.session_id, roleOf(c), Date.now(), this.tz());
  }

  wakes(limit: number, before: number | null) {
    return mstore.wakesPage(this.db, limit, before);
  }

  liveTake(c: Caller, after: number): LiveWaitResponse {
    const r = this.write((w) => mind.take(w, after, roleOf(c), c.session_id, this.tz()));
    this.schedule();
    return r;
  }

  recordFire(id: string, result: FireResult): void {
    this.write((w) => wake.fired(w, id, result));
    this.schedule();
  }

  /** Wake retries, give-ups, requeues (RUNTIME.md §4.4–4.5), then due reminders (after any wake) and
   * scheduled verbs, then jobs, then watches. Always re-schedules in finally so one failure never halts alarms. */
  override async alarm(): Promise<void> {
    this.alarmAt = null;
    const step = async (name: string, fn: () => unknown) => {
      try {
        await fn();
      } catch (e) {
        console.error(
          JSON.stringify({
            evt: 'core_alarm_error',
            step: name,
            err: scrubMessage((e as Error)?.message ?? e),
          }),
        );
      }
    };
    try {
      await step('wakes', async () => {
        const fires = this.write((w) => wake.onAlarm(w, this.configured(), this.tz()));
        const cfg = this.sandboxed ? null : fireConfig(this.env, 'chat');
        if (cfg) for (const f of fires) this.recordFire(f.id, await fire(cfg));
      });
      await step('reminders', () => this.deliverReminders(Date.now()));
      await step('verbs', () => this.fireVerbs(Date.now()));
      await step('jobs', () =>
        runJobs({ env: this.env, db: this.db, write: (fn, at) => this.write(fn, at) }, JOB_HANDLERS),
      );
      // Only while a watch waits: an alarm with none does no more than before.
      await step('watches', async () => {
        if (this.watchesWaiting()) await this.watchesTick(Date.now());
      });
    } finally {
      this.schedule();
    }
  }

  /** The 15-minute cron: the day roll after 60 quiet minutes (then what lands, counted, and the
   * night shift fired for the day it closed, after the roll's commit), verbs, the prune pass (held conversations each tick, then
   * DATA.md §10 daily, core-held.ts), each area's pass, and reminders and scheduled verbs the
   * alarm missed. Independent passes are isolated so one failure never blocks the rest. */
  async tick(
    now = Date.now(),
    fetchImpl: typeof fetch = fetch,
  ): Promise<Record<'rolled' | 'night' | 'reflex' | 'watch', string | null> & { pruned: number }> {
    const run = async <T>(name: string, fallback: T, fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (e) {
        console.error(
          JSON.stringify({ evt: 'core_tick_error', step: name, err: scrubMessage((e as Error)?.message ?? e) }),
        );
        return fallback;
      }
    };
    const tz = this.tz();
    const d = day.currentDay(this.db, tz, now);
    const due = day.rollDue(d, now, tz, this.lastSpokeAt(cstore.dailyThread(this.db, d)?.id ?? null));
    const wakeNight = due
      ? this.write((w) => {
          convo.roll(w, due);
          return nightWake(w, due, this.nightConfigured());
        }, now)
      : null;
    // What lands, counted on the roll, so the night arranges the new day knowing what rests; the
    // recall index catches up on the day closed.
    if (due) await run('lands', undefined, () => this.landsTick(now).then(() => this.queueRecall(now)));
    await run('settle', undefined, () => {
      this.write((w) => {
        verbs.settle(w);
        settleProposals(w);
        // The verbs' follow-ups the mind never asked about, 3 days on (verbs/follow.ts).
        dropUnasked(w);
      }, now);
    });
    const pruned = await run('prune', 0, () => this.pruneDaily(now, day.logicalDay(now, tz)));
    const cfg = wakeNight && !this.sandboxed ? fireConfig(this.env, 'night') : null;
    // Recorded without the chat back-off (wake.fired): a 429 on the night fire must not hold the
    // owner's chat wakes for an hour; a chat fire that meets the same limit sets it itself.
    if (wakeNight && cfg) {
      await run('night', undefined, async () => {
        const r = await fire(cfg, fetchImpl);
        this.write((w) => mstore.recordFire(w.db, wakeNight.id, r.status, r.session_id, r.error));
        this.schedule();
      });
    }
    // An owner message unanswered past reply.late's 30 minutes with nothing on its way: one wake.
    await run('late', undefined, async () => {
      const lateMs = WATCHDOG_LIMITS.reply_late_min * MINUTE;
      if (!wake.lateDue(this.db, this.configured(), lateMs, now)) return;
      const f = this.write((w) => wake.lateWake(w, this.configured(), lateMs, tz), now);
      const chat = f && !this.sandboxed ? fireConfig(this.env, 'chat') : null;
      if (f && chat) this.recordFire(f.id, await fire(chat, fetchImpl));
      else if (f) this.schedule();
    });
    const reflex = await run('watchdog', null, () => this.watchdogTick(now, fetchImpl));
    await run('backups', undefined, () => this.backupsTick(now));
    await run('work', undefined, () => this.workTick(now));
    await run('predictions', undefined, () => this.predictionsTick(now, tz, due ?? d));
    await run('reminders', undefined, () => this.deliverReminders(now));
    await run('verbs', undefined, () => this.fireVerbs(now));
    const watch = await run('watches', null, () => this.watchesTick(now, fetchImpl));
    return { rolled: due, pruned, night: wakeNight?.id ?? null, reflex, watch };
  }

  // --- the ledger, verbs and surfaces ------------------------------------------------------------

  ledger(before: number | null, limit: number, filter: LedgerFilter) {
    return ledgerPage(this.db, before, limit, filter);
  }

  putLedger(c: Caller, id: string, r: PutLedgerRequest, hash: string) {
    return this.run((w) => ledger.put(w, c, id, r, hash));
  }

  undo(c: Caller, id: string) {
    const out = this.run((w) => ledger.undo(w, c, id, () => this.tz()));
    // An undo may have moved a reminder back (verbs/undo.ts): the alarm follows the soonest.
    if (out.ok) this.changed();
    return out;
  }
  // The verbs, plans and scheduled actions are in core-verbs.ts.

  surfaces(since: number) {
    return { items: listSurfaces(this.db, since, Date.now()), seq: this.lastSeq() };
  }

  putSurface(c: Caller, app: string, slot: string, r: PutSurfaceRequest) {
    return this.run((w) => surfaces.put(w, c, app, slot, r, this.tz()));
  }

  deleteSurface(c: Caller, app: string, slot: string) {
    return this.run((w) => surfaces.remove(w, c, app, slot));
  }
}

const roleOf = (c: Caller) => (c.who === 'N' ? 'night' : c.who === 'R' ? 'reflex' : 'chat');

/** The owner's Core, or the eval sandbox's while a request runs in its scope (http/sandbox.ts). */
export function coreObject(env: Env): DurableObjectStub<Core> {
  return env.CORE.getByName(coreInstance());
}
