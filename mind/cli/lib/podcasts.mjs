// `th podcasts new` (RUNTIME.md §12.1, NEXT-BATCH.md part 7): the night's look for new episodes of
// the shows the owner follows (the phone syncs the follows to the Worker). At most 20 shows a night
// (`night_feeds`), each at most once in 20 hours (`check_gap_ms`; a show whose feed failed waits
// 20 h × 2^fails, up to about a week), the longest unchecked first; the rest wait for the next
// night. Its follows come with each show's title as the phone sent it (GET /v1/podcasts/follows), and
// each feed as numbers only (GET /v1/podcasts/feed in counts mode, `&since=&count=1`: the Worker reads
// the feed, takes only followed shows and counts the night's reads). An episode is new when it was
// published after the newest one seen at the show's last check (the first time: in the last day, and
// after the follow) and no phone has started it (the Worker leaves those out). The checks go back to
// the Worker (POST /v1/podcasts/follows/checked), a failed feed's too.
//
// The home line names the shows (owner, 2026-12-11: the title ban is cut): "2 new episodes of Show."
// for one show, "3 new episodes: Show, Other Show." for more, cut to a home line's length. This
// command places it itself (PUT /v1/surfaces/home/line.4, ref app:podcasts, so a tap opens Podcasts)
// and prints the counts with each show's title. The line counts every show checked in the last 20
// hours, so a refired night still places it.
//
//   → {"checked","failed","waiting","shows_with_new","new_episodes","shows","placed","slot","reason"}
import {parseArgs} from './args.mjs';
import {CONTRACT} from './contract.mjs';
import {request} from './http.mjs';
import {EXIT, ThError, invalid, out} from './io.mjs';

const L = CONTRACT.podcasts?.limits ?? {night_feeds: 20, check_gap_ms: 72_000_000, page_max: 500, fail_backoff_max: 3};
/** The home line's slot: the night's own lines take line.1–3 (mind/ROLES.md step 7). */
export const SLOT = 'line.4';
const DAY = 86_400_000;
const PAGES = 10;
/** Step 7 has 4 minutes: no new show is started after 3. */
const STOP_MS = 180_000;

/** Every row a paged podcasts route has since `since`. @param {string} path @param {number} since */
async function rows(path, since) {
  const all = [];
  let query = {since, limit: L.page_max};
  for (let page = 0; page < PAGES; page++) {
    const {data} = await request('GET', path, {query});
    all.push(...(data.items ?? []));
    if (!data.next) break;
    query = {cursor: data.next, limit: L.page_max};
  }
  return all;
}

/** How long a show waits after its last check: `check_gap_ms`, doubled for each failed check in a
 * row (up to `fail_backoff_max` doublings). @param {{fails?: number}} f */
export const gapOf = f => L.check_gap_ms * 2 ** Math.min(Math.max(0, f.fails ?? 0), L.fail_backoff_max);

/** The followed shows due a check: never checked, or not for their gap; the longest unchecked
 * first. @param {any[]} follows @param {number} now */
export function due(follows, now) {
  return follows
    .filter(f => f.followed && (f.checked_at === null || f.checked_at === undefined || f.checked_at <= now - gapOf(f)))
    .sort((a, b) => (a.checked_at ?? 0) - (b.checked_at ?? 0) || (a.show_id < b.show_id ? -1 : 1));
}

/** Since when a show's episodes are new: after the newest one its last check saw; the first time,
 * the last day (and after the follow). @param {{latest_at: number|null, updated_at: number}} f @param {number} now */
export const sinceOf = (f, now) => f.latest_at ?? Math.max(f.updated_at ?? 0, now - DAY);

/** A home line's longest text (shared/contract/surfaces.ts). */
export const LINE_MAX = 80;

const episodes = n => `${n} new episode${n === 1 ? '' : 's'}`;
const plain = t => String(t ?? '').replace(/\s+/g, ' ').trim().replace(/[.!?…]+$/, '');

/** The home line for the shows with new episodes ({title, new}), ending with a full stop and within
 * LINE_MAX, or null for none. With no title known, or titles too long to fit, the counts alone.
 * @param {{title?: string, new: number}[] | number} shows */
export function lineFor(shows) {
  const list = typeof shows === 'number' ? (shows > 0 ? [{title: '', new: shows}] : []) : shows.filter(s => s.new > 0);
  const total = list.reduce((a, s) => a + s.new, 0);
  if (total <= 0) return null;
  const counts = `${episodes(total)} in Podcasts.`;
  const titles = list.map(s => plain(s.title)).filter(Boolean);
  if (titles.length !== list.length) return counts;
  if (list.length === 1) {
    const one = `${episodes(total)} of ${titles[0]}.`;
    return one.length <= LINE_MAX ? one : counts;
  }
  const head = `${episodes(total)}: `;
  let named = '';
  for (let i = 0; i < titles.length; i++) {
    const more = titles.length - i - 1;
    const next = named ? `${named}, ${titles[i]}` : titles[i];
    const tail = more ? ` and ${more} more.` : '.';
    if ((head + next + tail).length > LINE_MAX) return named ? `${head}${named} and ${titles.length - i} more.` : counts;
    named = next;
  }
  return `${head}${named}.`;
}

/** Places the line on home (line.4) through the Worker; why it couldn't, as an error code, or null.
 * @param {string} text */
async function place(text) {
  try {
    await request('PUT', `/v1/surfaces/home/${SLOT}`, {body: {
      kind: 'line', schema: 1, payload: {text},
      why: 'New episodes of the shows the owner follows, found by the night.',
      topic_key: 'podcasts-new', ref: 'app:podcasts',
    }});
    return null;
  } catch (e) {
    if (e instanceof ThError) return e.code;
    throw e;
  }
}

/** @param {string[]} argv */
export async function podcasts(argv) {
  const {rest} = parseArgs(argv);
  if (rest[0] !== 'new' || rest.length !== 1) throw invalid('usage: th podcasts new');
  const now = Date.now();
  // The shows by their ids and titles: the night never sees a feed's address (sync-routes.ts).
  const follows = await rows('/v1/podcasts/follows', 0);
  const todo = due(follows, now);
  const checked = [];
  let failed = 0;
  for (const f of todo.slice(0, L.night_feeds)) {
    // Within step 7's budget: no new show is started after STOP_MS.
    if (Date.now() - now > STOP_MS) break;
    try {
      const {data} = await request('GET', '/v1/podcasts/feed', {
        query: {show: f.show_id, since: sinceOf(f, now), count: 1}, retry: false, timeoutMs: 12_000,
      });
      const at = Number(data.latest_at);
      const latest = Number.isFinite(at) && at > 0 ? Math.max(at, f.latest_at ?? 0) : f.latest_at ?? null;
      const n = Math.min(L.new_max, Math.max(0, Math.floor(Number(data.new_n) || 0)));
      checked.push({show_id: f.show_id, latest_at: latest, new_n: n});
    } catch (e) {
      // The night's reads are over for the day, or this key may not: the rest wait. Any other
      // failure is recorded, so the show waits longer instead of taking a slot every night.
      if (e instanceof ThError && (e.exit === EXIT.budget || e.exit === EXIT.unauthorized)) break;
      if (e instanceof ThError && e.exit === EXIT.forbidden && e.details?.reason !== 'not_followed') break;
      checked.push({show_id: f.show_id, latest_at: null, new_n: 0, failed: true});
      failed++;
    }
  }
  if (checked.length) await request('POST', '/v1/podcasts/follows/checked', {body: {items: checked}});
  const found = new Map(checked.map(c => [c.show_id, c.new_n]));
  const shows = follows
    .filter(f => f.followed)
    .map(f => ({title: typeof f.title === 'string' ? f.title : '', new: found.has(f.show_id) ? found.get(f.show_id) : f.checked_at > now - L.check_gap_ms ? f.new_n : 0}))
    .filter(s => s.new > 0)
    .sort((a, b) => b.new - a.new);
  const total = shows.reduce((a, s) => a + s.new, 0);
  const line = lineFor(shows);
  const reason = line ? await place(line) : 'nothing_new';
  out({
    checked: checked.length - failed,
    failed,
    waiting: Math.max(0, todo.length - checked.length),
    shows_with_new: shows.length,
    new_episodes: total,
    shows,
    placed: reason === null,
    slot: reason === null ? SLOT : null,
    reason,
  });
}
