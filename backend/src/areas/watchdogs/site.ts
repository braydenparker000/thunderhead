// The site's state (OPERATIONS.md §8.5), from two lookers. The Worker's own cron looks every 15
// minutes (site-check.ts: the site's release.json answers with a commit) and calls `siteLook`; the
// live watch on GitHub runs the deeper checks when GitHub schedules it (a few times a day) and says
// so on POST /v1/ops/site (`siteWord`). Both keep one setting, `ops.site`, with when it went down and
// who said so, so the owner gets one push when it goes down and one when it is back, however often
// either repeats itself. The cron's `up` closes only a down it opened: while the deeper check still
// fails, the release file loading is no reason to say all is well; the deeper check's own `up`
// closes either.

import type { Writer } from '../../objects/commit';
import { getSetting, putSetting } from '../settings/store';

/** Looks in a row that fail before the cron calls the site down (one 15-minute miss is no outage). */
export const SITE_FAILS = 2;

interface SiteState {
  down_since: number | null;
  /** Who opened the down: the live watch (`ci`, also a row from before this field) or the cron. */
  by: 'ci' | 'worker';
  /** The cron's failed looks in a row while the site is not down. */
  fails: number;
}

function read(w: Writer): SiteState {
  const v = getSetting(w.db, 'ops.site') as Record<string, unknown> | undefined;
  return {
    down_since: typeof v?.down_since === 'number' ? v.down_since : null,
    by: v?.by === 'worker' ? 'worker' : 'ci',
    fails: typeof v?.fails === 'number' ? v.fails : 0,
  };
}

const put = (w: Writer, s: Partial<SiteState>, actor: 'ci' | 'worker') =>
  putSetting(w.db, 'ops.site', { down_since: null, ...s }, actor, w.at);

/** Records the live watch's word; returns the push it calls for, or null when nothing changed. */
export function siteWord(w: Writer, state: 'down' | 'up'): 'down' | 'up' | null {
  const s = read(w);
  const down = s.down_since !== null;
  if (state === 'down' && !down) {
    put(w, { down_since: w.at, by: 'ci' }, 'ci');
    return 'down';
  }
  // Down already, by the cron: the deeper check takes it over, so the cron's next good look
  // doesn't say "loading again" while this one still fails (one row, once an incident).
  if (state === 'down' && s.by === 'worker') put(w, { down_since: s.down_since, by: 'ci' }, 'ci');
  if (state === 'up' && down) {
    put(w, {}, 'ci');
    return 'up';
  }
  return null;
}

/** Records the cron's look (`ok`: the release file answered with a commit); returns the push it
 * calls for, or null. Writes nothing while the site keeps loading: one row on a first miss, one when
 * it goes down, one when it is back. */
export function siteLook(w: Writer, ok: boolean): 'down' | 'up' | null {
  const s = read(w);
  const down = s.down_since !== null;
  if (ok) {
    if (down && s.by === 'worker') {
      put(w, {}, 'worker');
      return 'up';
    }
    if (!down && s.fails > 0) put(w, {}, 'worker');
    return null;
  }
  if (down) return null;
  const fails = s.fails + 1;
  if (fails < SITE_FAILS) {
    put(w, { fails }, 'worker');
    return null;
  }
  put(w, { down_since: w.at, by: 'worker' }, 'worker');
  return 'down';
}
