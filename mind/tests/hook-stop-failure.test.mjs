// The StopFailure hook marks the session limited locally before it reports, and ends th's keep-alive,
// so the lease lapses even when the report never reaches the Worker (RUNTIME.md §6.3).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {env, hook, startFake} from './helpers.mjs';

const mark = (e, key) => { try { return JSON.parse(readFileSync(join(e.TMPDIR, 'th', 'state', `${key}.json`), 'utf8')); } catch { return null; } };

test('StopFailure: the local limited mark and the keep-alive\'s end come first, even with the Worker unreachable', async () => {
  const e = env(null, {TH_API: 'http://127.0.0.1:9'});
  mkdirSync(join(e.TMPDIR, 'th', 'state'), {recursive: true});
  writeFileSync(join(e.TMPDIR, 'th', 'state', 'keepalive.json'), '"123-abc"');
  writeFileSync(join(e.TMPDIR, 'th', 'state', 'status.json'), JSON.stringify({state: 'working', at: 1}));
  const r = await hook('stop-failure', {error: 'overloaded'}, e);
  assert.equal(r.code, 0);
  assert.equal(mark(e, 'keepalive'), null);
  assert.equal(mark(e, 'status')?.state, 'limited');
  assert.equal(mark(e, 'limited')?.error, 'overloaded');
});

test('StopFailure: a reachable Worker gets the error as given, a usage limit or another API error', async () => {
  const fake = await startFake();
  try {
    for (const error of ['rate_limit', 'overloaded']) {
      const e = env(fake);
      await hook('stop-failure', {error}, e);
      assert.deepEqual([fake.state.statuses.at(-1).state, fake.state.statuses.at(-1).error], ['limited', error]);
      assert.equal(mark(e, 'status')?.state, 'limited');
    }
  } finally { await fake.stop(); }
});
