// The 15-minute cron: Core's tick (the day roll after 60 quiet minutes and the night shift's fire
// it starts, expiring verbs and decision cards, and the daily prune pass over every table's
// retention), the Auth object's tidy-up (old sessions, spent counters, old notices, a new
// AUTH_RESET_FP), approvals whose Auth step never reported (a crash between the decision and
// the step), run again, and the pushes that may go now (a nudge waiting for a pause, a sign-in
// notice held by quiet hours), the music knowledge's job when its time has come, and the mind's check-ins (a due slot, fired on the night routine). On the day roll, the owner's calendar links are fetched again
// (areas/briefing/calendar.ts), so the morning's Briefing and brief start from this day's.
// Each step runs on its own: one that fails no longer stops the rest, and the run ends with the
// cron's heartbeat (Core's `ops.cron`: when it ran, which steps failed), which deep health and the
// Briefing read (OPERATIONS.md §8.5); a cron not seen for 45 minutes is itself a line there.
// Before the pushes go, the cron looks at the site itself (areas/watchdogs/site-check.ts: one GET of
// its release.json): two misses in a row push the owner once that it isn't loading, and once when it
// is back, on the same path as the live watch's word (POST /v1/ops/site).

import { SITE_WORDS } from '../../../../shared/contract/watch.ts';
import { scrubMessage } from '../../http/scrub';
import { authObject } from '../../objects/auth';
import { coreObject } from '../../objects/core';
import { missingMethod } from '../../objects/rpc';
import { refreshCalendars } from '../briefing/calendar';
import { runAfter } from '../proposals/after';
import { deliver } from '../push/routes';
import { pruneSelftest } from '../selftest/routes';
import { lookAtSite, siteUrl } from '../watchdogs/site-check';

export async function runCron(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const core = coreObject(env);
  const failed: string[] = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      console.error(
        JSON.stringify({
          evt: 'cron_step_error',
          step: name,
          err: scrubMessage((err as Error)?.message ?? err),
        }),
      );
      failed.push(name);
    }
  };
  let rolled = false;
  await Promise.all([
    step('auth', async () => {
      const pruned = await authObject(env).prune();
      // The GitHub path's reset ticket opened: an open home shows its card at once (SIGN-IN.md §10.1).
      if (pruned.reset_opened) await core.noticeChanged().catch(() => {});
      if (pruned.sessions || pruned.counters || pruned.notices || pruned.pushes)
        console.log(JSON.stringify({ evt: 'cron', ...pruned }));
    }),
    step('tick', async () => {
      const tick = await core.tick();
      rolled = Boolean(tick.rolled);
      // `night` is the night wake's id (a Core still on the release before P3's night shift has none).
      const night = tick.night ?? null;
      if (tick.rolled || tick.pruned || night)
        console.log(JSON.stringify({ evt: 'cron', rolled: tick.rolled, core_pruned: tick.pruned, night }));
    }),
  ]);
  if (rolled) await step('calendars', () => rollCalendars(core));
  // the Photos self-test's reports past their 14 days (areas/selftest/routes.ts), once a day
  if (rolled) await step('selftest', () => pruneSelftest(env, now));
  await step('checkin', () => checkinStep(core));
  await step('approvals', () => retryApprovals(env, core));
  await step('site', () => siteStep(env, core, now, fetchImpl));
  await step('pushes', () => sendPushes(env));
  await step('music', () => knowStep(core));
  if (failed.length) console.log(JSON.stringify({ evt: 'cron_failed', failed }));
  // A Core still on the release before the heartbeat (a deploy in progress) records nothing.
  await core.cronBeat(now, failed).catch(() => {});
  return failed;
}

/** The mind's check-ins (areas/mind/checkin.ts): a due slot fired on the night routine. */
async function checkinStep(core: ReturnType<typeof coreObject>): Promise<void> {
  try {
    const wake = await core.checkinTick();
    if (wake) console.log(JSON.stringify({ evt: 'cron_checkin', wake }));
  } catch (e) {
    // A Core still on the release before check-ins (a deploy in progress).
    if (!missingMethod(e)) throw e;
  }
}

/** The cron's own look at the site: one subrequest, and Core's state (one row read; a row written
 * only when it changes). A push it calls for is queued in Auth's outbox, which the pushes step after
 * this one delivers. A failed look is the site's state, not a failed step. */
async function siteStep(
  env: Env,
  core: ReturnType<typeof coreObject>,
  now: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = siteUrl(env.SITE_ORIGINS);
  if (!url) return;
  const seen = await lookAtSite(url, now, fetchImpl);
  if (!seen.ok) console.log(JSON.stringify({ evt: 'cron_site', ok: false, why: seen.why }));
  let word: 'down' | 'up' | null;
  try {
    word = await core.siteLook(seen.ok, now);
  } catch (e) {
    // A Core still on the release before the cron's look (a deploy in progress).
    if (missingMethod(e)) return;
    throw e;
  }
  if (!word) return;
  await authObject(env).queueSite(word, SITE_WORDS[word]);
  console.log(JSON.stringify({ evt: 'cron_site', pushed: word }));
}

/** The music knowledge's job queued when its time has come, or it is missing or failed
 * (areas/music/know-queue.ts). */
async function knowStep(core: ReturnType<typeof coreObject>): Promise<void> {
  try {
    await core.knowTick();
  } catch (e) {
    // A Core still on the release before the music knowledge (a deploy in progress).
    if (!missingMethod(e)) throw e;
  }
}

/** Every calendar link, fetched on the day roll; a failure is kept on its link, never thrown. */
async function rollCalendars(core: ReturnType<typeof coreObject>): Promise<void> {
  try {
    const plan = await core.calendarPlan(true);
    if (plan.links.length) await refreshCalendars(core, plan.links, plan.tz, Date.now());
  } catch (e) {
    // A Core still on the release before the calendar (a deploy in progress).
    if (!missingMethod(e)) throw e;
  }
}

async function sendPushes(env: Env): Promise<void> {
  try {
    const out = await deliver(env);
    if (out.sent.length || out.dropped || out.gone)
      console.log(JSON.stringify({ evt: 'cron_push', sent: out.sent.length, dropped: out.dropped, gone: out.gone }));
  } catch (e) {
    // A Core or Auth still on the release before pushes (a deploy in progress).
    if (!missingMethod(e)) throw e;
  }
}

async function retryApprovals(env: Env, core: ReturnType<typeof coreObject>): Promise<void> {
  let stale: Awaited<ReturnType<typeof core.staleApprovals>>;
  try {
    stale = await core.staleApprovals();
  } catch (e) {
    // A Core still on the release before proposals (a deploy in progress).
    if (missingMethod(e)) return;
    throw e;
  }
  for (const a of stale) {
    const out = await runAfter(env, a);
    if (out) await core.proposalRan(a.id, out);
  }
  if (stale.length) console.log(JSON.stringify({ evt: 'cron_approvals', ran: stale.length }));
}
