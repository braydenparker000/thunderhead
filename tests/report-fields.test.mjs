// The editor's reports, without a browser: what a report may hold (frontend/th/report/fields.js, one list for the
// phone, its background worker and the reader) and how the reader lays out a visit (scripts/reports.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../frontend/th/report/fields.js';
import { line, timeline, visits } from '../scripts/reports.mjs';

const F = /** @type {any} */ (globalThis).thReportFields;

test('an event keeps its known fields only, and names the ones it dropped', () => {
  assert.deepEqual(F.clean({ kind: 'open', ms: 8127.4, file: 'raf', decode: 1399, name: 'DSCF0042.RAF', quick: false }), { ok: { kind: 'open', ms: 8127, file: 'raf', decode: 1399, quick: false }, dropped: ['name'] });
  assert.deepEqual(F.clean({ kind: 'lost', ms: 0, job: 'copy', since: 6012.4, mb: 231, peakMb: 254, budgetMb: 480, level: 1, again: 1, calm: 0, gpu: 'mali' }).ok, { kind: 'lost', ms: 0, job: 'copy', since: 6012, mb: 231, peakMb: 254, budgetMb: 480, level: 1, again: 1, calm: 0 });
  assert.deepEqual(F.clean({ kind: 'begin', job: 'starfish' }).ok, { kind: 'begin', job: 'starfish' });
  assert.deepEqual(F.clean({ kind: 'end', job: 'copy', outcome: 'left', ms: 912.6 }).ok, { kind: 'end', job: 'copy', outcome: 'left', ms: 913 });
  assert.deepEqual(F.clean({ kind: 'phone', model: 'SM-A155F', android: '14.0.0', cores: 8, memory: 4, dpr: 262.5 }).ok, { kind: 'phone', model: 'SM-A155F', android: '14.0.0', cores: 8, memory: 4, dpr: 263 });
  assert.deepEqual(F.clean({ kind: 'gpu', vendor: 'arm', arch: 'valhall' }).ok, { kind: 'gpu', vendor: 'arm', arch: 'valhall' });
  assert.deepEqual(F.clean({ kind: 'mark', x: 0.123456, y: 0.5, zoom: 2.25, a: 'classic', b: 'network', picked: 'network' }).ok, { kind: 'mark', x: 0.1235, y: 0.5, zoom: 2.25, a: 'classic', b: 'network', picked: 'network' });
  assert.deepEqual(F.clean({ kind: 'move', ms: 900, ran: 'tile copy long' }).ok, { kind: 'move', ms: 900, ran: 'tile copy long' });
  assert.deepEqual(F.clean({ kind: 'swipe', ms: 412.2, frames: 25, worst: 33, steps: 1, back: 0, refit: 0, rebuilt: 0, outcome: 'landed' }).ok, { kind: 'swipe', ms: 412, frames: 25, worst: 33, steps: 1, back: 0, refit: 0, rebuilt: 0, outcome: 'landed' });
  // the wider diagnostics (2026-12-04): a drag's counts are kept, and a fault's message has every name taken out, whoever wrote it
  assert.deepEqual(F.clean({ kind: 'move', ms: 900, asked: 40, drawn: 22, merged: 18, gpuWait: 31 }).ok, { kind: 'move', ms: 900, asked: 40, drawn: 22, merged: 18, gpuWait: 31 });
  assert.deepEqual(F.clean({ kind: 'pipeline', ms: 61000, from: 'graph', to: 'classic', why: 'open', step: 'source', type: 'TypeError', err: `could not read "My Holiday.RAF" (reading 'width') of DSCF1234 at blob:https://x/y`, src: '/lab/engine/graph/index.js', line: 12 }).ok,
    { kind: 'pipeline', ms: 61000, from: 'graph', to: 'classic', why: 'open', step: 'source', type: 'TypeError', err: 'could not read ~ (reading <width>) of ~ at ~', src: '/lab/engine/graph/index.js', line: 12 });
  { const e = Object.assign(new RangeError('no room for ‘Portra 400’'), { stack: 'RangeError: x\n    at f (https://th.example/lab/engine/graph/index.js?v=3:12:5)\n    at g (https://th.example/photos/app/session.js:200:1)\n    at h (https://evil.example/x.js:1:1)' });
    assert.deepEqual(F.say(e), { type: 'RangeError', err: 'no room for ~', src: '/lab/engine/graph/index.js', line: 12, col: 5, src2: '/photos/app/session.js', line2: 200, src3: '/x.js', line3: 1 });
    assert.equal(F.clean({ kind: 'fault', where: 'open', ...F.say(e) }).dropped.length, 0); }
  assert.deepEqual(F.clean({ kind: 'layout', el1: 'button.vw-key', el2: 'div.vw-badge', area: 812.4, x: 0.03, y: 0.1 }).ok, { kind: 'layout', el1: 'button.vw-key', el2: 'div.vw-badge', area: 812, x: 0.03, y: 0.1 });
  assert.deepEqual(F.clean({ kind: 'layout', el1: 'button.My Album', el2: 'x' }), { ok: { kind: 'layout', el2: 'x' }, dropped: ['el1'] });
  assert.deepEqual(F.clean({ kind: 'life', ev: 'freeze', heap: 212.7 }).ok, { kind: 'life', ev: 'freeze', heap: 213 });
  // words are fixed: anything else is dropped, never kept as written
  assert.deepEqual(F.clean({ kind: 'lost', ms: 0, job: '<script>', ran: 'tile; rm', model: '../../etc' }), { ok: { kind: 'lost', ms: 0 }, dropped: ['job', 'ran', 'model'] });
  assert.equal(F.clean({ kind: 'spy', ms: 1 }).ok, null, 'an unknown kind is no event');
  assert.equal(F.known('mb') && F.known('job') && !F.known('title'), true);
  // contraction apostrophe never flips quote redaction; long quoted strings and paths with spaces are redacted
  assert.equal(F.tidy(`can't open "My Private Trip.RAF"`), 'can t open ~');
  assert.equal(F.tidy(`failed on "${'SecretName'.repeat(25)}.RAF" now`), 'failed on ~ now');
  assert.equal(F.tidy('could not open /Users/owner/My Holiday/IMG 0042.raf here'), 'could not open ~ here');
  assert.equal(F.tidy('failed file=/Users/owner/My Holiday/shot.raf ok'), 'failed file=~ ok');
  const t0 = performance.now();
  F.tidy('a/'.repeat(2000));
  F.tidy('a.'.repeat(2500));
  assert.ok(performance.now() - t0 < 100, 'tidy() must stay linear on pathological slash/dot inputs');
  // in a browser page (where location.origin is set), third-party stack frames are dropped
  const prevLoc = globalThis.location;
  try {
    Object.defineProperty(globalThis, 'location', { value: { origin: 'https://th.example' }, configurable: true });
    const e = Object.assign(new Error('boom'), { stack: 'Error: boom\n    at a (https://th.example/photos/app/session.js:42:3)\n    at b (https://evil.example/ext.js:9:1)\n    at c (https://th.example/lab/engine/gpu.js:18:2)' });
    assert.deepEqual(F.say(e), { type: 'Error', err: 'boom', src: '/photos/app/session.js', line: 42, col: 3, src2: '/lab/engine/gpu.js', line2: 18 });
  } finally {
    if (prevLoc === undefined) delete globalThis.location;
    else Object.defineProperty(globalThis, 'location', { value: prevLoc, configurable: true });
  }
  // WebGPU/DOM API names stay readable while user text is still redacted; 320-char messages and .mjs/blob frames keep context
  assert.equal(F.tidy(`Failed to execute 'createBuffer' on 'GPUDevice': size for "Holiday.RAF"`), 'Failed to execute <createBuffer> on <GPUDevice>: size for ~');
  assert.equal(F.tidy('x'.repeat(350)).length, 320);
  const longClean = F.clean({ kind: 'fault', where: 'gpu', err: 'a'.repeat(250) });
  assert.equal(longClean.ok.err.length, 250);
  assert.deepEqual(longClean.dropped, []);
  const we = Object.assign(new Error('worker err'), { stack: 'Error: worker err\n    at run (blob:https://th.example/lab/engine/worker.mjs:77:9)' });
  assert.deepEqual(F.say(we), { type: 'Error', err: 'worker err', src: '/lab/engine/worker.mjs', line: 77, col: 9 });
});

test('every field the editor and the engine record is on the list', async () => {
  const { readFileSync } = await import('node:fs'), { execSync } = await import('node:child_process');
  const files = execSync('git ls-files frontend/lab frontend/photos', { encoding: 'utf8' }).split('\n').filter((f) => /\.js$/.test(f));
  const missing = new Set();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bnote\('(\w+)',[^,]+,\s*\{([^}]*)\}/g)) {
      if (!F.KINDS.includes(m[1])) missing.add(`${f}: kind ${m[1]}`);
      for (const k of m[2].matchAll(/(?:^\s*|[,{]\s*)(\w+)\s*:/g)) if (!F.known(k[1])) missing.add(`${f}: ${m[1]}.${k[1]}`);
    }
  }
  assert.deepEqual([...missing], [], 'a field not on the list would be dropped (th/report/fields.js)');
});

test('the reader: each visit in order, an event sent twice once, a reset and a death said plainly', () => {
  const at = Date.UTC(2026, 10, 17, 0, 39, 21), s = { id: 'mh3x2k1abcd', at, build: 'cd59347', closed: 0, died: 1 };
  const doc = { v: 2, day: '2026-11-17', phone: { model: 'SM-A155F' }, sessions: [s], events: [
    { s: s.id, n: 1, at, kind: 'begin', job: 'open' }, { s: s.id, n: 2, at: at + 5384, kind: 'end', job: 'open', outcome: 'done', ms: 5384 },
    { s: s.id, n: 3, at: at + 6000, kind: 'begin', job: 'copy' }, { s: s.id, n: 4, at: at + 9000, kind: 'lost', ms: 0, job: 'copy', mb: 231, peakMb: 282, budgetMb: 480 },
    { s: s.id, n: 5, at: at + 9001, kind: 'died', job: 'copy', hidden: 0 }] };
  const v = visits([doc, { ...doc, events: doc.events.slice(0, 2) }]);
  assert.equal(v.length, 1);
  assert.equal(v[0].events.length, 5, 'the same event twice is kept once');
  const text = timeline(v[0]);
  assert.match(text, /^SM-A155F · 2026-11-17 00:39:21 UTC · build cd59347 · DIED/);
  assert.match(text, /9\.0 s {2}✖ RESET \(blamed copy, 231 MB held, peak 282, budget 480\)/);
  assert.match(text, /✖ DIED while copy/);
  assert.equal(line({ kind: 'end', job: 'open', outcome: 'done', ms: 5384 }), '■ open done 5384 ms');
});

test('music and shell events keep their acts, codes and numbers, never a title (2026-12-15)', () => {
  assert.deepEqual(F.clean({ kind: 'music', act: 'anchor', by: 'media', reason: 'nexttrack', deck: 1, pos: 61234.4, dur: 200000, state: 2, song: '0a1b2c3d', route: 'stream', ac: 'running' }).ok,
    { kind: 'music', act: 'anchor', by: 'media', reason: 'nexttrack', deck: 1, pos: 61234, dur: 200000, state: 2, song: '0a1b2c3d', route: 'stream', ac: 'running' });
  assert.deepEqual(F.clean({ kind: 'shell', act: 'update-wait', app: 'music', resumable: 1, playing: 0, hidden: 1 }).ok, { kind: 'shell', act: 'update-wait', app: 'music', resumable: 1, playing: 0, hidden: 1 });
  // a song's title, a path, an unknown act or a hash of the wrong shape is dropped, never kept as written
  assert.deepEqual(F.clean({ kind: 'music', act: 'load', song: 'My Song', reason: 'a/b', title: 'x' }), { ok: { kind: 'music', act: 'load' }, dropped: ['song', 'reason', 'title'] });
  assert.deepEqual(F.clean({ kind: 'music', act: 'rm -rf' }), { ok: { kind: 'music' }, dropped: ['act'] });
});
