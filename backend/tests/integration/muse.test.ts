// Muse's own thread (MUSE-PROTOCOL.md) and the Briefing's plain line after 6 hours without a call
// from Muse (26 until 2026-12-11), with how many songs still wait for their waveform. (The `muse.silent` watchdog that also tripped then was removed on 2026-11-02; the Daily
// Board these once shared a file with was cut on 2026-10-31.)
import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BriefingResponse } from '../../../shared/contract/briefing.ts';
import { uuidv7 } from '../../src/lib/ids';
import { HOUR } from '../../src/lib/time';
import type { Core } from '../../src/objects/core';
import { api, apiJson, core, coreSql, makeAgent } from '../helpers';
import { type Principals, principals } from '../memory-helpers';

let p: Principals;
let M = '';
const stub = () => core() as unknown as DurableObjectStub<Core>;
const watch = (now = Date.now()) => runInDurableObject(stub(), (o: Core) => o.tick(now));

beforeAll(async () => {
  p = await principals();
  M = await makeAgent(p.D, 'muse');
  await api('GET', '/v1/work/hello', { token: M });
});

describe("Muse's thread and silence", () => {
  it('notes go to its own thread, which the owner and the mind can read', async () => {
    const id = uuidv7();
    expect(
      (
        await api('POST', '/v1/work/thread/messages', {
          token: M,
          body: { id, body: 'The feed for the weather moved.' },
        })
      ).status,
    ).toBe(201);
    const t = await apiJson<{ items: { author: string; body: string }[] }>('GET', '/v1/work/thread', { token: p.D });
    expect(t.body.items.at(-1)).toMatchObject({ author: 'muse', body: 'The feed for the weather moved.' });
    expect(
      (await api('POST', '/v1/work/thread/messages', { token: M, body: { id, body: 'Something else' } })).status,
    ).toBe(409);
  });

  it('the Briefing says so after 6 hours without a call; no watchdog trips for it any more', async () => {
    const lastSeen = (ago: number) =>
      coreSql(
        "UPDATE settings SET value_json = json_set(value_json, '$.last', ?) WHERE key = 'muse.seen'",
        Date.now() - ago,
      );
    const line = async () => (await apiJson<BriefingResponse>('GET', '/v1/briefing', { token: p.D })).body.muse;
    await lastSeen(5 * HOUR);
    expect(await line()).toBeNull();
    await lastSeen(7 * HOUR);
    expect(await line()).toBe("Muse hasn't checked in for 7 hours.");
    await lastSeen(27 * HOUR);
    await watch();
    const items = (await apiJson<{ items: { name: string }[] }>('GET', '/v1/ops/watchdogs', { token: p.D })).body.items;
    expect(items.map((i) => i.name)).not.toContain('muse.silent');
    expect(await line()).toBe("Muse hasn't checked in for a day or more.");
  });

  it('the Briefing counts the songs still without a waveform, while Muse is connected', async () => {
    const said = (waves: number | null) => runInDurableObject(stub(), (o: Core) => o.briefingNow(null, waves).muse);
    await coreSql(
      "UPDATE settings SET value_json = json_set(value_json, '$.last', ?) WHERE key = 'muse.seen'",
      Date.now() - HOUR,
    );
    expect(await said(1204)).toBe('1,204 songs still need their waveform from Muse.');
    expect(await said(1)).toBe('1 song still needs its waveform from Muse.');
    expect(await said(0)).toBeNull();
    // A count the Music object couldn't give leaves it out.
    expect(await said(null)).toBeNull();
  });
});
