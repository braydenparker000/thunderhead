// The month-books (docs/design/WORLDS.md "The month-books"; frontend/worlds/volume.js, binder.js): how a conversation is
// cut into leaves, that a page's number holds, how little is read to open one, and that nothing said off the record, no
// deleted conversation and no word of any is kept on the phone. Every example here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBinder, keptOf, leavesIn, numberOf, volumeOf } from '../frontend/worlds/binder.js';
import { createBookView } from '../frontend/worlds/bookview.js';
import { itemsFrom, pastOf } from '../frontend/worlds/hours.js';
import { drawPast } from '../frontend/worlds/pages.js';
import { calendarOf, cuts, drawLeaf, drawTitle, gather, leafAt, rowsOf, SET } from '../frontend/worlds/volume.js';

// what a browser has and Node does not
Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

/** A page to draw on that only remembers the words. */
const paper = () => {
  /** @type {string[]} */
  const words = [];
  const ctx = new Proxy(/** @type {any} */ ({}), {
    get: (o, k) => {
      if (k in o) return o[k];
      if (k === 'fillText') return (/** @type {string} */ t) => words.push(t);
      if (k === 'measureText') return (/** @type {string} */ t) => ({ width: t.length * 15 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => {};
    },
    set: (o, k, v) => Reflect.set(o, k, v),
  });
  return { ctx, words };
};

let seq = 0;
/** `n` words that are nowhere else. */
const words = (/** @type {string} */ tag, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => `${tag}x${i}x`).join(' ');
const message = (/** @type {string} */ thread, /** @type {string} */ author, /** @type {string} */ body, /** @type {number} */ at) => ({
  seq: ++seq, id: `m${seq}`, thread_id: thread, author, origin: author, kind: 'text', body, meta: null, attachments: [], reply_to: null, created_at: at,
});
/** A conversation of `turns` questions and answers of a day. */
const talk = (/** @type {string} */ id, /** @type {string} */ day, /** @type {number} */ turns, more = {}) => {
  const at = new Date(`${day}T08:00`).getTime();
  const messages = Array.from({ length: turns }, (_, i) => [
    message(id, 'owner', `Ask ${words(`${id}q${i}`, 4)}`, at + i * 600_000),
    message(id, 'mind', `Well, ${words(`${id}a${i}`, 30 + ((i * 37) % 90))}\n\n- ${words(`${id}b${i}`, 3)}\n- ${words(`${id}c${i}`, 14)}`, at + i * 600_000 + 1000),
  ]).flat();
  return { t: { id, day, kind: 'daily', title: `Title of ${id}`, summary: `Note of ${id}`, message_count: messages.length, started_at: at, updated_at: at + 864e5, ...more }, messages };
};

test('a conversation is cut between its lines: each word stands on one leaf, none hangs over the foot, no heading ends a leaf', () => {
  const { ctx } = paper();
  const { t, messages } = talk('t1', '2026-12-08', 40);
  const g = gather(ctx, itemsFrom(/** @type {any} */ (messages)), true);
  assert.ok(g.leaves.length > 6, `${g.leaves.length} leaves`);
  const rows = rowsOf(g.lay);
  for (const [i, r] of rows.entries()) if (i) assert.ok(r.a >= rows[i - 1].a && r.b > r.a, 'from the top down');
  for (const [i, l] of g.leaves.entries()) {
    assert.ok(l.b - l.a <= (i ? 1600 : 1350), `leaf ${i} is ${l.b - l.a} deep`);
    if (i) assert.ok(l.a >= g.leaves[i - 1].b - 8, 'each begins where the one before ends');
    const last = rows.filter((r) => r.b <= l.b).pop();
    if (i < g.leaves.length - 1) assert.ok(!last?.keep, `leaf ${i} ends with a heading or a first line alone`);
  }
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (let i = 0; i < g.leaves.length; i++) {
    const p = paper();
    const chapter = { id: t.id, day: t.day, title: t.title, named: true, note: '', n: messages.length };
    drawLeaf(p.ctx, { chapter, g, i, first: !i, last: i === g.leaves.length - 1, folio: i + 1 });
    for (const w of p.words.join(' ').split(/\s+/)) if (/^t1\w+x\d+x$/.test(w)) seen.set(w, (seen.get(w) ?? 0) + 1);
  }
  const all = messages.flatMap((m) => m.body.match(/t1\w+x\d+x/g) ?? []);
  assert.deepEqual(all.filter((w) => seen.get(w) !== 1).slice(0, 5), [], 'every word once');
});

test('what is taller than a leaf has one to itself, and a heading goes over with what it heads', () => {
  assert.deepEqual(cuts([], 100, 100).length, 1);
  assert.deepEqual(cuts([{ a: 0, b: 40, keep: false }, { a: 50, b: 400, keep: false }, { a: 410, b: 420, keep: false }], 100, 100), [
    { a: 0, b: 40 }, { a: 50, b: 400 }, { a: 410, b: 420 },
  ]);
  assert.deepEqual(cuts([{ a: 0, b: 40, keep: false }, { a: 50, b: 90, keep: true }, { a: 95, b: 140, keep: false }], 100, 100), [
    { a: 0, b: 40 }, { a: 50, b: 140 },
  ]);
});

test('the calendar has every day of its month, blank where nothing was said, and no day that has not come', () => {
  const c = (/** @type {string} */ id, /** @type {string} */ day) => ({ id, day, title: id, named: true, note: '', n: 2 });
  const feb = calendarOf('2024-02', [c('a', '2024-02-02'), c('b', '2024-02-02'), c('d', '2024-02-29')]);
  const rows = feb.flat();
  assert.equal(rows.filter((r) => r.n).length, 29);
  assert.deepEqual(rows.filter((r) => r.chapter).map((r) => [r.n, r.chapter?.id]), [[2, 'a'], [0, 'b'], [29, 'd']]);
  assert.equal(rows[28].letter, 'c', 'the leap day shares the letter of the day after it');
  assert.deepEqual(calendarOf('2026-12', [], '2026-12-03').flat().map((r) => r.n), [1, 2, 3]);
});

/** A volume's binder over an invented Worker that counts what is asked of it. */
function bind(/** @type {ReturnType<typeof talk>[]} */ talks, { counts = true, today = { id: 'now', day: '2026-12-20' }, store = new Map() } = {}) {
  /** @type {string[]} */
  const asked = [];
  /** @type {any[]} */
  const laid = [];
  let onLeaf = '';
  let most = 0;
  /** The way to the Worker: how many of the next lists fail, and those kept waiting. */
  const net = { fails: 0, slow: false, /** @type {((v?: unknown) => void)[]} */ waiting: [] };
  const p = paper();
  const convos = {
    months: async () => {
      const by = new Map();
      for (const { t } of talks) by.set(t.day.slice(0, 7), [...(by.get(t.day.slice(0, 7)) ?? []), t]);
      return [...by].map(([month, l]) => ({ month, conversations: l.length, days: l.length, messages: l.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + t.message_count, 0) })).sort((a, b) => b.month.localeCompare(a.month));
    },
    // what it answers is as it was when it was asked, however late it comes
    month: async (/** @type {string} */ m) => {
      asked.push(`month ${m}`);
      const now = talks.map((x) => x.t).filter((t) => t.day.startsWith(m));
      if (net.fails) {
        net.fails--;
        throw new Error('timeout');
      }
      if (net.slow) await new Promise((r) => net.waiting.push(r));
      return now;
    },
    thread: async (/** @type {string} */ id) => {
      const x = talks.find((y) => y.t.id === id);
      if (!x) throw new Error('not_found');
      return x.t;
    },
    onward: async (/** @type {string} */ id, /** @type {number} */ after) => {
      const l = (talks.find((x) => x.t.id === id)?.messages ?? []).filter((m) => m.seq > after);
      const items = l.slice(0, 200);
      asked.push(`messages ${id} ${items.length}`);
      most = Math.max(most, items.length);
      return { items, after: l.length > 200 ? items[items.length - 1].seq : null };
    },
  };
  const rest = counts ? () => new Promise((r) => setImmediate(r)) : () => new Promise(() => {});
  const b = createBinder({
    view: /** @type {any} */ ({
      lay: async (/** @type {any} */ leaf, /** @type {number} */ way) => {
        const page = paper();
        const hits = leaf?.draw(page.ctx, null, 0).hits ?? [];
        laid.push({ way, words: page.words.join(' '), hits, shut: !leaf });
      },
      touchLeaf: () => {},
    }),
    convos: /** @type {any} */ (convos),
    store: { get: async (/** @type {string} */ k) => structuredClone(store.get(k)), set: async (/** @type {string} */ k, /** @type {any} */ v) => store.set(k, structuredClone(v)) },
    items: (m) => itemsFrom(m),
    title: (t) => t.title ?? 'untitled',
    today: () => today,
    say: (l) => laid.push({ said: l, words: '', hits: [] }),
    on: (l) => (onLeaf = l),
    ctx: () => p.ctx,
    rest: /** @type {any} */ (rest),
  });
  const idle = async () => {
    for (let i = 0; i < 24; i++) await new Promise((r) => setImmediate(r));
  };
  /** What waits is let through, and what is asked for because of it. */
  const through = async () => {
    for (let i = 0; i < 6; i++) {
      for (const go of net.waiting.splice(0)) go();
      await idle();
    }
  };
  return { b, asked, laid, store, idle, net, through, last: () => laid[laid.length - 1], name: () => onLeaf, most: () => most };
}
const NOV = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12), talk('n3', '2026-11-19', 3)];

test('a month long past opens from its list alone, and a day in it from its own conversation, never the whole month', async () => {
  const x = bind(NOV, { counts: false });
  assert.equal(await x.b.open('2026-11'), true);
  assert.deepEqual(x.asked, ['month 2026-11']);
  assert.match(x.last().words, /November/);
  await x.b.openAt('n2');
  assert.deepEqual(x.asked, ['month 2026-11', 'messages n2 24'], 'only the day one opened');
  assert.match(x.last().words, /n2q0x0x/);
});

test("a page's number holds: the same whichever way one comes to it, one after another through the whole month", async () => {
  const x = bind(NOV);
  await x.b.open('2026-11');
  await x.idle();
  const names = [];
  for (let i = 0; i < 60; i++) {
    names.push(x.name());
    x.b.turn(1);
    await x.idle();
    if (x.name() === names[names.length - 1]) break;
  }
  const numbers = names.map((n) => Number(/page (\d+)/.exec(n)?.[1])).filter(Boolean);
  assert.ok(numbers.length > 6);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
  const back = [];
  for (let i = 0; i < names.length - 1; i++) {
    x.b.turn(-1);
    await x.idle();
    back.unshift(x.name());
  }
  assert.deepEqual(back, names.slice(0, -1), 'and back the same way');
  const kept = x.store.get('vol:2026-11');
  assert.equal(leavesIn(kept, /** @type {any} */ (NOV.map((n) => n.t))), numbers.length);
  // opened again, with nothing read yet, a later day already has its number
  const again = bind(NOV, { counts: false, store: x.store });
  await again.b.openAt('n3');
  assert.equal(again.name(), names.find((n) => n.startsWith('Title of n3')));
  // one more word said in an earlier day: what comes after it is not certain any more, so it is not said
  const changed = [talk('n1', '2026-11-03', 7), ...NOV.slice(1)];
  const y = bind(changed, { counts: false, store: x.store });
  await y.b.openAt('n3');
  assert.doesNotMatch(y.name(), /page/);
});

test('a number is only said once every leaf before it is counted', () => {
  const chapters = /** @type {any} */ ([{ id: 'a', n: 4 }, { id: 'b', n: 2 }]);
  const kept = keptOf(null, chapters);
  assert.equal(numberOf(kept, chapters, 'a'), 1, 'the first leaf is the first, whatever comes');
  assert.equal(numberOf(kept, chapters, 'b'), 0);
  kept.counts.a = { n: 4, after: [0], q: [3], whole: true };
  assert.equal(numberOf(kept, chapters, 'b', 0, 1), 5);
  assert.equal(keptOf({ ...kept, set: SET + 1 }, chapters).counts.a.whole, false, 'set another way, it is counted again');
});

test('a conversation of hundreds of messages is read two hundred at a time, and a search opens at the leaf in it', async () => {
  const long = talk('n4', '2026-11-20', 260);
  const x = bind([...NOV, long], { counts: false });
  const hit = long.messages[511]; // an answer far into it
  const word = /** @type {string[]} */ (hit.body.match(/n4a255x7x/))[0];
  assert.equal(await x.b.openAt('n4', hit.id, word), true);
  assert.ok(x.last().words.includes(word), 'the word stands on the leaf that lies open');
  assert.ok(x.most() <= 200);
  assert.deepEqual(x.asked.filter((a) => a.startsWith('messages')), ['messages n4 200', 'messages n4 200', 'messages n4 120']);
});

test('a volume shut while a leaf is still on its way stays shut, and the silk goes where one read last', async () => {
  const x = bind(NOV, { counts: false });
  const reading = x.b.openAt('n1');
  x.b.close(true);
  await reading;
  await x.idle();
  assert.equal(x.b.month, '');
  assert.ok(!x.laid.some((l) => /n1q0x0x/.test(l.words)), 'nothing is laid on the desk after');
  // shut from the calendar: the silk lies in the conversation one read before
  await x.b.openAt('n2');
  x.b.go({ k: 'days', i: 0 });
  await x.idle();
  x.b.close();
  await x.idle();
  assert.equal(x.store.get('vol:2026-11').stopped.id, 'n2');
});

test('the silk lies where one stopped, and leads there again', async () => {
  const x = bind(NOV);
  await x.b.openAt('n2');
  x.b.turn(1);
  await x.idle();
  const at = x.name();
  assert.match(at, /page/);
  x.b.close();
  await x.idle();
  assert.equal(x.b.month, '');
  assert.ok(x.last().shut);
  const y = bind(NOV, { store: x.store });
  await y.b.open('2026-11');
  assert.match(y.last().words, /where you stopped/);
  const silk = y.last().hits.find((/** @type {any} */ h) => h.kind === 'leaf' && h.to.k === 'stopped');
  y.b.go(silk.to);
  await y.idle();
  assert.equal(y.name(), at);
});

test('today, what was said off the record and what was deleted are in no volume, and the phone keeps no word of any', async () => {
  const now = talk('now', '2026-12-20', 3);
  const secret = talk('hush', '2026-12-05', 3, { kind: 'off_record' });
  const talks = [talk('d1', '2026-12-04', 4), secret, talk('d2', '2026-12-06', 4), now];
  const x = bind(talks);
  await x.b.open('2026-12');
  await x.idle();
  let all = '';
  for (let i = 0; i < 40; i++) {
    all += x.last().words;
    const was = x.name();
    x.b.turn(1);
    await x.idle();
    if (x.name() === was) break;
  }
  assert.match(all, /d1q0x0x/);
  assert.match(all, /d2q0x0x/);
  assert.doesNotMatch(all, /hush|now[qa]\d/);
  assert.equal(await x.b.openAt('hush'), false, 'the plain page shows it instead');
  // one of them is deleted while one reads it
  await x.b.openAt('d2');
  talks.splice(2, 1);
  await x.b.changed();
  assert.equal(x.b.place.k, 'days', 'its leaf is left for the calendar');
  assert.doesNotMatch(x.last().words, /d2/);
  x.b.close();
  await x.idle();
  const kept = JSON.stringify([...x.store]);
  assert.doesNotMatch(kept, /Title|Note|hush|x\d+x/, 'numbers and ids alone');
  assert.doesNotMatch(kept, /d2/, 'and none of one that is gone');
});

test('one deleted while its month lies open goes from it, though the list cannot be read at first', async () => {
  const talks = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12), talk('n3', '2026-11-19', 3)];
  const x = bind(talks);
  await x.b.openAt('n2');
  assert.match(x.last().words, /n2q0x0x/);
  talks.splice(1, 1);
  x.net.fails = 1;
  await x.b.changed();
  await x.idle();
  assert.equal(x.b.month, '2026-11', 'the volume stays open');
  assert.equal(x.b.place.k, 'days');
  assert.deepEqual(x.b.items, []);
  assert.doesNotMatch(x.last().words, /n2/);
  assert.doesNotMatch(JSON.stringify([...x.store]), /n2/, 'its id goes from what the phone keeps at once');
});

test('an open month that cannot be read again after a change is shut, not shown as it was', async () => {
  const talks = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12)];
  const x = bind(talks);
  await x.b.openAt('n2');
  talks.splice(1, 1);
  x.net.fails = 99;
  await x.b.changed();
  await x.idle();
  assert.equal(x.b.month, '');
  assert.deepEqual(x.b.items, []);
  assert.ok(x.last().shut, 'the past days lie there');
  assert.ok(x.laid.some((l) => /Couldn't read this book again/.test(l.said ?? '')));
  assert.equal(x.asked.filter((a) => a.startsWith('month')).length, 4, 'asked for three times more, then no more');
  x.net.fails = 0;
  await x.b.open('2026-11');
  x.b.go({ k: 'days' });
  await x.idle();
  assert.doesNotMatch(x.last().words, /n2/);
});

test('one deleted here leaves the open book at once, however long its list takes to come', async () => {
  const talks = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12), talk('n3', '2026-11-09', 3)];
  const x = bind(talks);
  await x.b.openAt('n2');
  assert.match(x.last().words, /n2q0x0x/);
  const [n2] = talks.splice(1, 1);
  x.net.slow = true;
  void x.b.changed('n2');
  await x.idle();
  assert.ok(x.net.waiting.length, 'its list is still on its way');
  assert.equal(x.b.month, '2026-11');
  assert.equal(x.b.place.k, 'days');
  assert.match(x.last().words, /Title of n1.*Title of n3/);
  assert.doesNotMatch(x.last().words, /n2/);
  assert.doesNotMatch(JSON.stringify([...x.store]), /n2/);
  await x.through();
  assert.match(x.last().words, /Title of n1.*Title of n3/);
  // one more, while a list is on its way that then cannot be had: it goes all the same
  void x.b.changed();
  await x.idle();
  const [n3] = talks.splice(1, 1);
  x.net.fails = 1;
  void x.b.changed('n3');
  await x.through();
  assert.match(x.last().words, /Title of n1/);
  assert.doesNotMatch(x.last().words, /n3/);
  talks.push(n3);
  // given back, it lies in the book again
  talks.splice(1, 0, n2);
  void x.b.changed();
  await x.through();
  assert.match(x.last().words, /Title of n1.*Title of n2.*Title of n3/);
});

test('two deleted close together both go, though the second is heard of before the first list is there', async () => {
  const talks = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12), talk('n3', '2026-11-09', 3)];
  const x = bind(talks);
  await x.b.open('2026-11');
  x.b.go({ k: 'days' });
  await x.idle();
  assert.match(x.last().words, /Title of n1.*Title of n2.*Title of n3/);
  x.net.slow = true;
  for (let i = 0; i < 2; i++) {
    talks.splice(0, 1);
    void x.b.changed();
    await x.idle();
  }
  await x.through();
  assert.doesNotMatch(x.last().words, /n1|n2/);
  assert.match(x.last().words, /Title of n3/);
});

test('one deleted while its month is on its way to the desk is not in it when it comes', async () => {
  const talks = [talk('n1', '2026-11-03', 6), talk('n2', '2026-11-04', 12)];
  const x = bind(talks);
  x.net.slow = true;
  const opening = x.b.open('2026-11');
  await x.idle();
  talks.splice(1, 1);
  void x.b.changed();
  await x.through();
  assert.equal(await opening, true);
  x.b.go({ k: 'days' });
  await x.idle();
  assert.match(x.last().words, /Title of n1/);
  assert.ok(!x.laid.some((l) => /n2/.test(l.words)), 'never laid');
  // the one that is being opened itself: no volume holds it any more
  const [n6, n7] = [talk('n6', '2026-11-20', 4), talk('n7', '2026-11-21', 4)];
  const two = [n6, n7];
  const y = bind(two);
  y.net.slow = true;
  const last = y.b.openAt('n7');
  await y.idle();
  two.pop();
  void y.b.changed();
  await y.through();
  assert.equal(await last, false);
  assert.ok(!y.laid.some((l) => /n7/.test(l.words)));
});

test('of one that is gone nothing stays held, whichever leaf is up', async () => {
  const talks = [talk('n1', '2026-11-03', 3), talk('n2', '2026-11-04', 3), talk('n3', '2026-11-19', 3)];
  const x = bind(talks, { counts: false });
  await x.b.openAt('n2');
  await x.b.openAt('n1');
  const [n2] = talks.splice(1, 1);
  await x.b.changed();
  assert.equal(x.b.id, 'n1', 'one reads on');
  const read = () => x.asked.filter((a) => a.startsWith('messages n2')).length;
  assert.equal(read(), 1);
  // given back, it is read again: the leaves that were held of it are not there any more
  talks.splice(1, 0, n2);
  await x.b.changed();
  await x.b.openAt('n2');
  assert.equal(read(), 2);
});

test('a Worker that knows of no months leaves a past day to the plain page', async () => {
  const x = bind(NOV);
  const none = Object.assign(new Error('no months'), { code: 'no_months' });
  Object.defineProperty(x.net, 'fails', { get: () => { throw none; } });
  assert.equal(await x.b.openAt('n1'), false);
  assert.equal(x.b.month, '');
  assert.equal(x.laid.length, 0, 'and says nothing of it');
});

test('a leaf that cannot be read says so, and one stays where one was', async () => {
  const x = bind(NOV, { counts: false });
  await x.b.open('2026-11');
  const at = x.name();
  const { n1 } = { n1: NOV[0] };
  const was = n1.messages;
  Object.defineProperty(n1, 'messages', { get: () => { throw new Error('offline'); }, configurable: true });
  x.b.go({ k: 'chapter', id: 'n1' });
  await x.idle();
  assert.match(x.last().said, /Couldn't read|offline/i);
  assert.equal(x.name(), at);
  Object.defineProperty(n1, 'messages', { value: was, configurable: true });
  x.b.go({ k: 'chapter', id: 'n1' });
  await x.idle();
  assert.match(x.last().words, /n1q0x0x/);
});

test('the shelf is told each volume: its year and month, what its spine says, and how thick it is', async () => {
  const x = bind([...NOV, talk('d1', '2026-12-04', 4)]);
  await x.b.open('2026-11');
  await x.idle();
  x.b.close();
  await x.idle();
  const [dec, nov] = await x.b.volumes();
  assert.deepEqual([dec.month, dec.open, dec.sure], ['2026-12', true, false]);
  assert.deepEqual([nov.year, nov.n, nov.spine, nov.open, nov.sure], [2026, 11, 'November mmxxvi', false, true]);
  assert.ok(nov.leaves > dec.leaves, 'by its leaves');
  assert.equal(volumeOf({ month: '2025-01', conversations: 3, days: 3, messages: 100 }, null, '2026-12-20').leaves, 23, 'guessed until they are counted');
});

test('the past days list every month there is, and ask for its days as one comes to them', () => {
  const months = [
    { month: '2026-12', conversations: 3, days: 3, messages: 9 },
    { month: '2026-11', conversations: 20, days: 20, messages: 90 },
    { month: '2019-03', conversations: 2, days: 2, messages: 9 },
  ];
  const t = (/** @type {string} */ id, /** @type {string} */ day) => /** @type {any} */ (talk(id, day, 1).t);
  const now = t('now', '2026-12-20');
  const list = pastOf(months, new Map([['2026-11', [t('a', '2026-11-02')]]]), [now, t('b', '2026-12-19')], { id: 'now', date: new Date(2026, 11, 20) }, (x) => x.title);
  assert.deepEqual(list.map((m) => [m.name, m.book, m.bound, m.far ?? 0]), [['December', '2026-12', 2, 3], ['November', '2026-11', 20, 0], ['March 2019', '2019-03', 2, 2]]);
  const p = paper();
  const r = drawPast(p.ctx, { months: list, scroll: 0 });
  assert.deepEqual(r.wants, ['2026-12', '2019-03']);
  assert.ok(r.hits.some((h) => h.kind === 'volume' && h.month === '2026-12'));
  assert.match(p.words.join(' '), /a book of ii conversations/);
  // offline: a month whose days are not here says so, in the room kept for them
  const off = pastOf(months, new Map(), [], { id: 'now', date: new Date(2026, 11, 20) }, (x) => x.title, 'Not here yet.');
  const q = paper();
  drawPast(q.ctx, { months: off, scroll: 0 });
  assert.match(q.words.join(' '), /Not here yet\./);
  assert.doesNotMatch(p.words.join(' '), /Not here yet/);
});

test('a title leaf says what is in the book', () => {
  const p = paper();
  const chapters = NOV.map(({ t }) => ({ id: t.id, day: t.day, title: t.title, named: true, note: '', n: t.message_count }));
  const hits = drawTitle(p.ctx, { month: '2026-11', chapters, leaves: 12, open: false, stopped: null });
  assert.match(p.words.join(' '), /November/);
  assert.match(p.words.join(' '), /iii conversations, of iii days, on xii leaves\./);
  assert.ok(hits.some((h) => h.kind === 'leaf' && h.to.k === 'days'));
});

test('a word that is found stands on the leaf that opens, however long the answer is', () => {
  const { ctx } = paper();
  const m = [message('t', 'owner', 'Tell me', 0), message('t', 'mind', `${words('p', 400)}\n\nHere is the needle in it.\n\n${words('r', 200)}`, 1000)];
  const g = gather(ctx, itemsFrom(/** @type {any} */ (m)), true);
  const i = leafAt(g, g.items.findIndex((it) => 'id' in it && it.id === m[1].id), 'needle');
  const p = paper();
  drawLeaf(p.ctx, { chapter: { id: 't', day: '2026-11-03', title: '', named: false, note: '', n: 2 }, g, i, first: !i, last: false, folio: 0 });
  assert.match(p.words.join(' '), /needle/);
  assert.ok(i > 0);
});

// ---------------------------------------------------------------- the sheets they are painted on (bookview.js)

/** The book's pages over a room that only remembers what was last put on each texture. */
function room() {
  /** @type {(() => void)[]} */
  let frames = [];
  let clock = 1000;
  globalThis.requestAnimationFrame = /** @type {any} */ ((/** @type {(t: number) => void} */ f) => frames.push(() => f(clock)));
  globalThis.cancelAnimationFrame = (/** @type {number} */ n) => {
    if (n) frames[n - 1] = () => {};
  };
  Object.assign(globalThis.document, {
    createElement: () => {
      const p = paper();
      p.ctx.clearRect = () => {
        p.words.length = 0;
      };
      p.ctx.drawImage = () => {};
      return { width: 0, height: 0, getContext: () => p.ctx, page: p };
    },
  });
  globalThis.addEventListener ??= /** @type {any} */ (() => {});
  globalThis.removeEventListener ??= /** @type {any} */ (() => {});
  const now = performance.now;
  performance.now = () => clock;
  /** @type {{ tex: any, t: number }} */
  const leaf = { tex: null, t: -1 };
  /** @type {any[]} */
  const added = [];
  const surfaces = {
    canvasTexture: () => ({ words: '', dots: 0 }),
    fill: (/** @type {any} */ t, /** @type {any} */ c) => Object.assign(t, { words: c.width > 1 ? c.page.words.join(' ') : '', dots: c.width }),
    refreshMips: () => {},
    add: (/** @type {any} */ _def, /** @type {any} */ tex) => {
      const s = { tex, show: true };
      added.push(s);
      return s;
    },
    setLeaf: (/** @type {any} */ tex, /** @type {number} */ t) => Object.assign(leaf, { tex, t }),
  };
  const def = { pos: [], uv: [], idx: [] };
  const view = createBookView({ space: /** @type {any} */ ({ surfaces, changed() {}, toScreen: () => [0, 0], look: { live: { pageL: def, pageR: def } } }), date: () => new Date(2026, 11, 20) });
  /** Frames go by. */
  const run = async (/** @type {number} */ ms) => {
    for (const end = clock + ms; clock < end; ) {
      clock += 50;
      const f = frames;
      frames = [];
      for (const g of f) g();
      await Promise.resolve();
    }
    await new Promise((r) => setImmediate(r));
  };
  return { view, leaf, run, lies: () => added[1].tex, end: () => (performance.now = now) };
}

const written = (/** @type {string} */ words) => ({
  draw: (/** @type {any} */ ctx) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillText(words, 0, 0);
    return { hits: [] };
  },
});

test('a leaf goes over the next, and comes back over the one read; shut, the past days lie there again, and a sheet is let go', async () => {
  const { view, leaf, run, lies, end } = room();
  view.setPast(/** @type {any} */ ([{ name: 'December', n: 12, days: [{ n: 4, letter: 'b', entries: [{ id: 'a', title: 'Past' }] }] }]));
  await run(200);
  void view.turnLeaf(true);
  await run(2500);
  assert.match(lies().words, /December.*Past/);
  void view.lay(written('one'), 1);
  await run(100);
  assert.match(leaf.tex.words, /December/, 'what was read goes over');
  assert.equal(lies().words, 'one', 'the next lies under it');
  await run(2500);
  assert.equal(leaf.t, 1);
  void view.lay(written('two'), 1);
  await run(100);
  assert.deepEqual([leaf.tex.words, lies().words], ['one', 'two']);
  await run(2500);
  void view.lay(written('one'), -1);
  await run(100);
  assert.deepEqual([leaf.tex.words, lies().words], ['one', 'two'], 'back: it comes over the one read');
  await run(2500);
  assert.equal(lies().words, 'one');
  assert.equal(leaf.t, 1, 'and today stays turned over, so that what is written there can be touched');
  void view.lay(null, -1);
  await run(100);
  assert.match(leaf.tex.words, /December/);
  assert.equal(lies().words, 'one');
  await run(2500);
  assert.match(lies().words, /December.*Past/, 'the past days, written, not an empty page');
  view.scrollBy(10, 'T');
  await run(200);
  assert.match(lies().words, /December/);
  // shut at once, and open again
  void view.lay(written('three'), 0);
  assert.equal(lies().words, 'three');
  void view.lay(null, 0);
  assert.match(lies().words, /December/);
  // today is turned back to straight from a volume
  void view.lay(written('four'), 0);
  void view.turnLeaf(false);
  await run(1);
  assert.equal(lies().words, 'four', 'it lies there until today is over it');
  await run(2500);
  assert.equal(leaf.tex, null);
  end();
});
