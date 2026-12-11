// The cron's own look at the site (OPERATIONS.md §8.5, areas/watchdogs/site-check.ts): one GET of the
// site's release.json each run, two misses in a row push the owner once that it isn't loading and
// once when it is back, on the same state as the live watch's word (POST /v1/ops/site); the cron's
// "back" closes only what it opened. A fake fetch answers as the site; the addresses are invented.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { runCron } from '../../src/areas/ops/cron';
import { lookAtSite, siteUrl } from '../../src/areas/watchdogs/site-check';
import { authSql, coreSql } from '../helpers';
import { stub } from '../watchdog-helpers';

const SITE = 'https://thunderhead.z99.web.core.windows.net';
const COMMIT = 'a'.repeat(40);
const T = Date.UTC(2026, 9, 21, 10, 0);
const RUN = 15 * 60_000;

/** A fake site: each call takes the next answer (the last repeats) and is counted. */
function fakeSite(...answers: (() => Response | Promise<Response>)[]) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    return next();
  }) as typeof fetch;
  return { impl, calls };
}
const loads = () => Response.json({ commit: COMMIT, at: '2026-10-21T09:00:00Z' });
const missing = () => new Response('not here', { status: 404 });
const unreachable = () => Promise.reject(new TypeError('network connection lost'));

const withSite = { ...env, SITE_ORIGINS: `${SITE},https://other.example.test` } as Env;
const sitePushes = () => authSql<{ body: string }>("SELECT body FROM pushes WHERE kind = 'site' ORDER BY created_at");
const state = async () => {
  const [r] = await coreSql<{ value_json: string; actor: string }>(
    "SELECT value_json, actor FROM settings WHERE key = 'ops.site'",
  );
  return r ? { ...JSON.parse(r.value_json), actor: r.actor } : null;
};
const say = (word: 'down' | 'up') => stub().siteWord(word);

beforeEach(async () => {
  await coreSql("DELETE FROM settings WHERE key = 'ops.site'");
  await authSql("DELETE FROM pushes WHERE kind = 'site'");
});

describe('where the cron looks', () => {
  it('the first of SITE_ORIGINS; none for a placeholder, a reserved name or plain http', () => {
    expect(siteUrl(`${SITE}, https://b.example.org`)).toBe(`${SITE}/release.json`);
    expect(siteUrl(`${SITE}/`)).toBe(`${SITE}/release.json`);
    expect(siteUrl('https://thunderhead.zNN.web.core.windows.net')).toBeNull();
    expect(siteUrl('https://site.example.test')).toBeNull();
    expect(siteUrl('https://example')).toBeNull();
    expect(siteUrl('https://a.invalid')).toBeNull();
    expect(siteUrl('http://thunderhead.z99.web.core.windows.net')).toBeNull();
    expect(siteUrl('')).toBeNull();
    expect(siteUrl(undefined)).toBeNull();
  });

  it('the tests’ own SITE_ORIGINS is reserved, so other cron tests never reach out', () => {
    expect(siteUrl(env.SITE_ORIGINS)).toBeNull();
  });
});

describe('one look', () => {
  const url = `${SITE}/release.json`;
  it('passes on 200 with a 40-hex commit, past any cache', async () => {
    const f = fakeSite(loads);
    expect(await lookAtSite(url, T, f.impl)).toEqual({ ok: true, why: null });
    expect(f.calls).toEqual([`${url}?t=${T}`]);
  });

  it('fails on a status, a body without a commit, no JSON, no answer or a timeout, and never throws', async () => {
    const look = (a: () => Response | Promise<Response>) => lookAtSite(url, T, fakeSite(a).impl);
    expect(await look(missing)).toEqual({ ok: false, why: 'status 404' });
    expect(await look(() => new Response(null, { status: 301, headers: { location: '/x' } }))).toEqual({
      ok: false,
      why: 'status 301',
    });
    expect(await look(() => Response.json({ commit: 'main' }))).toEqual({ ok: false, why: 'no commit' });
    expect(await look(() => Response.json(null))).toEqual({ ok: false, why: 'no commit' });
    expect(await look(() => new Response('<html>'))).toEqual({ ok: false, why: 'not json' });
    expect(await look(() => new Response('x'.repeat(20_000)))).toEqual({ ok: false, why: 'too large' });
    expect(await look(unreachable)).toEqual({ ok: false, why: 'unreachable' });
    const timeout = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
    expect(await look(timeout)).toEqual({ ok: false, why: 'timeout' });
  });
});

describe('the cron’s look, run by run', () => {
  it('one subrequest a run; nothing written while the site loads', async () => {
    const f = fakeSite(loads);
    expect(await runCron(withSite, T, f.impl)).toEqual([]);
    expect(await runCron(withSite, T + RUN, f.impl)).toEqual([]);
    expect(f.calls).toEqual([`${SITE}/release.json?t=${T}`, `${SITE}/release.json?t=${T + RUN}`]);
    expect(await state()).toBeNull();
    expect(await sitePushes()).toEqual([]);
  });

  it('no site to look at: no subrequest at all', async () => {
    const f = fakeSite(loads);
    expect(await runCron(env, T, f.impl)).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it('one miss is no outage; two in a row push once; more misses push nothing; back pushes once', async () => {
    const f = fakeSite(missing, loads, unreachable, missing, missing, missing, loads, loads);
    const run = async (i: number) => expect(await runCron(withSite, T + i * RUN, f.impl)).toEqual([]);
    await run(0);
    expect(await state()).toMatchObject({ down_since: null, fails: 1, actor: 'worker' });
    await run(1); // loads: the count starts again
    expect(await state()).toMatchObject({ down_since: null });
    expect((await state()).fails).toBeUndefined();
    await run(2);
    await run(3); // the second miss in a row
    expect(await state()).toMatchObject({ down_since: T + 3 * RUN, by: 'worker' });
    await run(4);
    await run(5);
    expect(await state()).toMatchObject({ down_since: T + 3 * RUN });
    await run(6); // back
    await run(7);
    expect(await state()).toMatchObject({ down_since: null });
    expect((await sitePushes()).map((r) => r.body)).toEqual([
      "The site isn't loading. Your data is safe.",
      'The site is loading again.',
    ]);
    expect(f.calls).toHaveLength(8);
  });

  it('the live watch said down first: the cron adds no push, and its good look does not close it', async () => {
    expect(await say('down')).toBe('down');
    const f = fakeSite(missing, missing, loads);
    for (let i = 0; i < 3; i++) await runCron(withSite, T + i * RUN, f.impl);
    expect(await state()).toMatchObject({ by: 'ci' });
    expect((await state()).down_since).not.toBeNull();
    expect(await say('up')).toBe('up');
    // `say` is Core's half alone (the route queues its own push), so any push here would be the cron's.
    expect(await sitePushes()).toEqual([]);
  });

  it('the cron said down first: the live watch’s down takes it over, so only its up closes it', async () => {
    const f = fakeSite(missing, missing, loads);
    await runCron(withSite, T, f.impl);
    await runCron(withSite, T + RUN, f.impl);
    expect(await state()).toMatchObject({ by: 'worker' });
    expect(await say('down')).toBeNull(); // no second push for the same outage
    expect(await state()).toMatchObject({ by: 'ci', down_since: T + RUN });
    await runCron(withSite, T + 2 * RUN, f.impl); // the release file loads; the deeper check still fails
    expect(await state()).toMatchObject({ by: 'ci', down_since: T + RUN });
    expect(await say('up')).toBe('up');
    expect((await sitePushes()).map((r) => r.body)).toEqual(["The site isn't loading. Your data is safe."]);
  });

  it('the live watch’s up also closes a down the cron opened', async () => {
    const f = fakeSite(missing);
    await runCron(withSite, T, f.impl);
    await runCron(withSite, T + RUN, f.impl);
    expect(await say('up')).toBe('up');
    expect(await state()).toMatchObject({ down_since: null });
  });
});
