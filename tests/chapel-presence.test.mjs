// The Liahona's glow in Evening Chapel (frontend/chapel/home.js) follows home's edge light, read from #edge's
// data-state: what edge() gives (frontend/th/chat/model.js: 'think' while the mind works, 'error', 'offline',
// 'calm'). Until 2026-12 it looked for 'thinking', a state the edge never has, so the Liahona never glowed while the
// mind worked. Checked without a browser: the states home.js compares the edge with are the ones edge() gives.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { edge } from '../frontend/th/chat/model.js';

test("the Liahona reads the edge light's own states", () => {
  const now = 1_000_000;
  /** @param {any} o */
  const at = (o) => edge({ presence: null, waiting: false, typingUntil: 0, offline: false, now, ...o });
  assert.deepEqual(
    {
      working: at({ presence: { state: 'working', since: now } }),
      failed: at({ presence: { state: 'failed', since: now } }),
      offline: at({ offline: true }),
      calm: at({}),
    },
    { working: 'think', failed: 'error', offline: 'offline', calm: 'calm' },
  );
  const home = readFileSync(new URL('../frontend/chapel/home.js', import.meta.url), 'utf8');
  const sync = home.slice(home.indexOf('const syncMindPresence'), home.indexOf('c.atmosphere.setPresence('));
  assert.deepEqual(
    [...sync.matchAll(/st === '(\w+)' \? '(\w+)'/g)].map((m) => [m[1], m[2]]),
    [
      ['think', 'working'],
      ['error', 'error'],
      ['offline', 'waiting'],
    ],
  );
});
