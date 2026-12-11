// The Worker's own look at the site (OPERATIONS.md §8.5), on the 15-minute cron (areas/ops/cron.ts):
// one GET of the site's release.json, which must answer 200 with a commit, the cheap half of the live
// watch (tests/live.test.mjs "the expected commit is live"). GitHub drops scheduled runs, so its
// live watch ran 1 to 4 times a day; the cron runs every 15 minutes. One subrequest a run, no row
// written while the site loads (site.ts). The site is the first of SITE_ORIGINS; a placeholder or a
// reserved name (RFC 2606: .test, .example, .invalid, .localhost) means no site to look at, as in
// tests and local runs.

/** Longest wait for the site's answer. */
export const SITE_TIMEOUT_MS = 10_000;
/** A release.json is a few hundred bytes; anything far past that is not ours. */
const MAX_BYTES = 16 * 1024;
const COMMIT = /^[0-9a-f]{40}$/;
const RESERVED = /(^|\.)(test|example|invalid|localhost)$/i;

/** The release file's address, or null when there is no real site to look at. */
export function siteUrl(origins: string | undefined): string | null {
  const first = (origins ?? '').split(',')[0]?.trim() ?? '';
  let u: URL;
  try {
    u = new URL(first);
  } catch {
    return null;
  }
  // wrangler.jsonc's placeholder (`thunderhead.zNN.web.core.windows.net`) matches nothing real.
  if (u.protocol !== 'https:' || RESERVED.test(u.hostname) || /(^|\.)znn\./i.test(u.hostname)) return null;
  return `${u.origin}/release.json`;
}

export interface SiteSeen {
  ok: boolean;
  /** Why not, in a word or two (never an address or a body): for the log. */
  why: string | null;
}

/** One look: 200, a small JSON body and a 40-hex `commit`. Never throws. */
export async function lookAtSite(url: string, now: number, fetchImpl: typeof fetch = fetch): Promise<SiteSeen> {
  try {
    const res = await fetchImpl(`${url}?t=${now}`, {
      headers: { 'cache-control': 'no-cache' },
      redirect: 'manual',
      signal: AbortSignal.timeout(SITE_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, why: `status ${res.status}` };
    }
    const text = await res.text();
    if (text.length > MAX_BYTES) return { ok: false, why: 'too large' };
    const commit = (JSON.parse(text) as { commit?: unknown } | null)?.commit;
    return typeof commit === 'string' && COMMIT.test(commit)
      ? { ok: true, why: null }
      : { ok: false, why: 'no commit' };
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, why: 'timeout' };
    if (e instanceof SyntaxError) return { ok: false, why: 'not json' };
    return { ok: false, why: 'unreachable' };
  }
}
