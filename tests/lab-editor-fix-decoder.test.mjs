// The editor's decoder thread, page side (frontend/lab/editor/app/decoder.js), with a made-up Worker: a thread that
// stops answering is let go and its requests told (the watchdog); one thread's fall tells only its own requests;
// flipping through photos decodes only the newest asked for; a thread that has worked goes once it rests; a thread
// whose pool did not start is started again as one thread, its requests waiting for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const made = [];
class FakeWorker {
  constructor(url, opts) { this.url = String(url); this.name = opts?.name; this.posted = []; this.dead = false; this.on = { message: [], error: [] }; made.push(this); }
  addEventListener(type, f) { this.on[type].push(f); }
  postMessage(data) { assert.ok(!this.dead, 'nothing is posted to a thread let go'); this.posted.push(data); }
  terminate() { this.dead = true; }
  say(data) { for (const f of this.on.message) f({ data }); }
  fall() { for (const f of this.on.error) f({ message: 'out of memory' }); }
}
globalThis.Worker = FakeWorker;
let n = 0;
/** A fresh copy of the module (its threads and requests are its own), with short limits. */
const load = async () => { made.length = 0; const m = await import(`../frontend/lab/editor/app/decoder.js?fresh=${++n}`); Object.assign(m.limits, { watch: 60, idle: 40, away: 40 }); return m; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A request whose answers are kept; `last(d)` says when it has heard all. */
const asker = (m, msg, kind, last = (d) => !!d.error || !!d.done) => { const heard = []; m.ask(msg, [], (d) => { heard.push(d); return last(d); }, kind); return heard; };

test('a thread that stops answering is let go after the watchdog, its request told, and the next request gets a new thread', async () => {
  const m = await load();
  const heard = asker(m, { buf: 1 }, 'open');
  assert.equal(made.length, 1);
  assert.equal(made[0].posted.length, 0, 'held until the thread says it is up');
  made[0].say({ up: true, threads: 1 });
  assert.equal(made[0].posted.length, 1);
  await sleep(30);
  made[0].say({ preview: true, tag: made[0].posted[0].tag });   // a word from it sets the watchdog again
  await sleep(40);
  assert.equal(heard.length, 1, 'not yet: it spoke 40 ms ago');
  await sleep(60);
  assert.equal(made[0].dead, true, 'the silent thread is let go');
  assert.match(heard.at(-1).error, /stopped answering/);
  const next = asker(m, { buf: 2 }, 'open');
  assert.equal(made.length, 2, 'a fresh thread for the next request');
  made[1].say({ up: true });
  made[1].say({ done: true, tag: made[1].posted[0].tag });
  assert.equal(next.at(-1).done, true);
});

test('a thread that never comes up fails what waits for it once, not again and again', async () => {
  const m = await load();
  const heard = asker(m, { buf: 1 }, 'open');
  await sleep(100);
  assert.equal(made[0].dead, true);
  assert.match(heard.at(-1).error, /stopped answering/);
  assert.equal(made.length, 1, 'no thread is started for nothing');
});

test("one thread's fall tells only its own requests, not those on the newer thread", async () => {
  const m = await load();
  const band = asker(m, { jpeg: [1] }, '', () => true), open1 = asker(m, { buf: 1 }, 'open');
  const w1 = made[0]; w1.say({ up: true });
  const [bandTag, openTag] = w1.posted.map((p) => p.tag);
  w1.say({ error: 'a trap', tag: openTag });   // a failed decode: the next request goes to a new thread
  assert.match(open1.at(-1).error, /a trap/);
  const open2 = asker(m, { buf: 2 }, 'open');
  assert.equal(made.length, 2);
  const w2 = made[1]; w2.say({ up: true });
  assert.equal(w2.posted.length, 1);
  w1.fall();
  assert.match(band.at(-1)?.error || '', /decoder stopped/, "the old thread's request is told");
  assert.equal(open2.length, 0, 'the newer thread\'s request hears nothing of it');
  assert.equal(w2.dead, false);
  w2.say({ done: true, tag: w2.posted[0].tag });
  assert.equal(open2.at(-1).done, true);
  assert.ok(bandTag);
});

test('flipping through photos decodes only the newest asked for; the ones passed over hear so', async () => {
  const m = await load();
  const a = asker(m, { buf: 'A' }, 'open');
  const w = made[0]; w.say({ up: true });
  assert.deepEqual(w.posted.map((p) => p.buf), ['A']);
  const b = asker(m, { buf: 'B' }, 'open'), c = asker(m, { buf: 'C' }, 'open'), band = asker(m, { jpeg: [1] }, '', () => true);
  assert.deepEqual(w.posted.map((p) => p.buf ?? 'band'), ['A', 'band'], 'an open waits while one is in hand; other work does not');
  assert.equal(b.at(-1)?.superseded, true, 'B was passed over before it was decoded');
  assert.equal(c.length, 0);
  const d = asker(m, { buf: 'D' }, 'open');
  assert.equal(c.at(-1)?.superseded, true);
  w.say({ done: true, tag: w.posted[0].tag });   // A answered in full
  assert.equal(a.at(-1).done, true);
  assert.deepEqual(w.posted.map((p) => p.buf ?? 'band'), ['A', 'band', 'D'], 'then only the newest');
  w.say({ done: true, tag: w.posted[2].tag });
  assert.equal(d.at(-1).done, true);
  assert.ok(band);
});

test('a thread that has worked goes once it rests, and comes again when asked; a warm one that has not stays', async () => {
  const m = await load();
  m.warm();
  const w0 = made[0]; w0.say({ up: true });
  await sleep(80);
  assert.equal(w0.dead, false, 'warmed for the first open: kept');
  const a = asker(m, { buf: 'A' }, 'open');
  w0.say({ done: true, tag: w0.posted[0].tag });
  assert.equal(a.at(-1).done, true);
  await sleep(80);
  assert.equal(w0.dead, true, 'let go after resting');
  const b = asker(m, { buf: 'B' }, 'open');
  assert.equal(made.length, 2, 'made again when next asked');
  made[1].say({ up: true });
  // asked again before it rested long enough: kept
  made[1].say({ done: true, tag: made[1].posted[0].tag });
  await sleep(10);
  asker(m, { jpeg: [1] }, '', () => true);
  assert.equal(made[1].posted.length, 2);
  assert.equal(made[1].dead, false);
  assert.ok(b.length);
});

test('a thread whose pool did not start is started again as one thread, its requests waiting for it', async () => {
  const m = await load();
  const a = asker(m, { buf: 'A' }, 'open');
  const w1 = made[0];
  assert.equal(w1.name, 'decoder');
  w1.say({ restart: true, why: 'the decode threads did not start' });
  assert.equal(w1.dead, true, 'the half-started one is let go, pool and all');
  assert.equal(a.length, 0, 'its request was never given to it, so it is not failed');
  assert.equal(made.length, 2);
  assert.equal(made[1].name, 'one-thread');
  made[1].say({ up: true, threads: 1 });
  assert.deepEqual(made[1].posted.map((p) => p.buf), ['A']);
  made[1].say({ done: true, tag: made[1].posted[0].tag });
  assert.equal(a.at(-1).done, true);
  await sleep(80);
  asker(m, { buf: 'B' }, 'open');
  assert.equal(made.at(-1).name, 'one-thread', 'and every thread after it');
});
