// How the open book moves and how its words stand (docs/design/WORLDS.md "The book"; frontend/worlds/bookview.js, glide.js,
// book.js): a page scrolls without writing anything again, new words touch only their own strip, what can be touched goes
// with the words, a throw goes as far as the finger was fast, and a full line has no holes. Every example is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';

Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true });

const { HANDS, setPara, drawPara } = await import('../frontend/worlds/book.js');
const { changed } = await import('../frontend/worlds/bookview.js');
const { createGlide, throwOf } = await import('../frontend/worlds/glide.js');
const { FOOT, pastRoll, TOP } = await import('../frontend/worlds/pages.js');
const { paper, read, room } = await import('./helpers/book-page.mjs');

const SAID = [
  'The ferry leaves the northern harbour twice a day in winter, and the later one is quieter.',
  'Three of the seven chapters are finished, and the fourth only wants its conclusion.',
  'Nobody remembers how the custom of ringing the bells at midwinter began.',
];
const reply = (/** @type {string} */ id, /** @type {string} */ text) => ({ kind: 'reply', id, text, lines: [{ k: 'p', runs: [{ t: text }] }] });
/** A conversation of `n` questions and answers; each answer names its number. */
const talk = (/** @type {number} */ n) =>
  Array.from({ length: n }, (_, i) => [
    { kind: 'ask', id: `a${i}`, text: `Question ${i}` },
    reply(`r${i}`, `So answer${i}. ${SAID.join(' ')} ${SAID[i % 3]}`),
  ]).flat();
/** A calendar of `n` days. */
const past = (/** @type {number} */ n) => [
  { name: 'December', n: 12, days: Array.from({ length: n }, (_, i) => ({ n: n - i, letter: 'b', entries: [{ id: `t${i}`, title: `Day ${i}`, note: 'A few words' }] })) },
];

test('faces that come late: the book asks until the browser has them, and then sets and writes its pages again', async () => {
  // (before the stylesheet is in, the browser answers at once, with no face: the book was drawn in the browser's serif)
  let here = false;
  const { view, run, wrote, end } = room({ load: async () => (here ? [{}] : []) });
  view.setChat(/** @type {any} */ (talk(2)));
  await run(300);
  const early = wrote.filter((s) => s.includes('answer1.')).length;
  assert.ok(early > 0, 'it does not wait to show the words');
  const { ctx } = paper();
  const text = [{ text: SAID[0], hand: HANDS.body }];
  const was = setPara(ctx, text, 100, 800);
  assert.equal(setPara(ctx, text, 100, 800), was, 'set once');
  here = true;
  await new Promise((r) => setTimeout(r, 400));
  await run(300);
  assert.ok(wrote.filter((s) => s.includes('answer1.')).length > early, 'written again in the faces that came');
  assert.notEqual(setPara(ctx, text, 100, 800), was, 'and nothing measured in the other face is kept');
  end();
});

test('a page scrolls by moving its strips: none is written again, and new ones one or two to a frame, ahead of the finger', async () => {
  const { view, run, wrote, held, lies, now, end } = room();
  view.setLive(true);
  view.setChat(/** @type {any} */ (talk(30)));
  view.toEnd(true);
  await run(1500, 16);
  assert.match(lies(), /answer29\./);
  // up and down again over what is there already: not a word is written, not a texture filled
  const about = async () => {
    const n = wrote.length;
    view.grab('R', now());
    for (const d of [-60, -60, -60, -60, 60, 60, 60, 60]) {
      view.scrollBy(d, 'R', now());
      await run(16, 16);
    }
    await run(600, 16);
    return wrote.length - n;
  };
  await about();
  assert.equal(await about(), 0);
  // a long way up: never more than two to a frame, and what one comes to is there
  const n = wrote.length;
  let most = 0;
  for (let k = 0; k < 120; k++) {
    const before = wrote.length;
    view.scrollBy(-60, 'R', now());
    await run(16, 16);
    most = Math.max(most, wrote.length - before);
  }
  assert.ok(most <= 2, `${most} strips in one frame`);
  assert.ok(wrote.length - n < 40, `${wrote.length - n} strips for ${120 * 60} units`);
  assert.doesNotMatch(lies(), /answer29\./);
  assert.match(lies(), /answer1\d\./);
  assert.ok(held.size < 45, `${held.size} strips are held`);
  end();
});

test('an answer being written is followed though a finger touches the page, until the finger draws it away', async () => {
  const { view, run, lies, now, end } = room();
  view.setLive(true);
  const said = (/** @type {number} */ n) => /** @type {any} */ (talk(n));
  view.setChat(said(20));
  view.toEnd(true);
  await run(600, 16);
  view.setChat(said(24));
  view.toEnd();
  await run(48, 16); // on its way down
  assert.equal(view.grab('R', now()), false, 'so a tap there is a tap');
  view.fling(0, 'R', now());
  await run(1500, 16);
  assert.match(lies(), /answer23\./);
  view.setChat(said(26));
  view.toEnd();
  await run(48, 16);
  view.grab('R', now());
  for (let i = 0; i < 30; i++) {
    view.scrollBy(-60, 'R', now());
    await run(16, 16);
  }
  view.fling(0, 'R', now());
  await run(3000, 16);
  assert.doesNotMatch(lies(), /answer25\./);
  end();
});

test('once nothing moves nothing is drawn', async () => {
  const book = room();
  book.view.setChat(/** @type {any} */ (talk(6)));
  await book.run(3000, 16);
  assert.equal(book.busy, false);
  book.end();
});

test('new words of an answer are written on their own strip, and the rest of the page is left alone', async () => {
  const { view, run, wrote, lies, end } = room();
  view.setLive(true);
  const before = talk(12);
  view.setChat(/** @type {any} */ ([...before, { kind: 'ask', id: 'q', text: 'And then?' }]));
  await run(3000, 16);
  let said = 'It';
  for (const w of ['goes', 'on', 'for', 'a', 'little', 'while']) {
    said += ` ${w}`;
    const n = wrote.length;
    view.setChat(/** @type {any} */ ([...before, { kind: 'ask', id: 'q', text: 'And then?' }, reply('q1', said)]));
    await run(400, 16);
    const now = wrote.slice(n);
    assert.ok(now.length <= 3, `${now.length} strips for one word`);
    assert.ok(now.every((s) => !/answer(\d|10)\./.test(s)), 'none of what was said long before');
  }
  assert.match(lies(), /while/);
  end();
});

test('what of a roll is old is only what lies between the first and the last thing that changed', () => {
  const roll = (/** @type {[number, string][]} */ marks) => /** @type {any} */ ({ marks: marks.map(([y, key]) => ({ y, key })) });
  const was = roll([[0, 'a'], [500, 'b'], [900, 'c'], [1400, '']]);
  assert.equal(changed(was, roll([[0, 'a'], [500, 'b'], [900, 'c'], [1400, '']])), null);
  const [from, to] = /** @type {number[]} */ (changed(was, roll([[0, 'a'], [500, 'B'], [900, 'c'], [1400, '']])));
  assert.ok(from <= 500 && from > 300 && to >= 900 && to < 1000, `${from} to ${to}`);
  assert.equal(/** @type {number[]} */ (changed(was, roll([[0, 'a'], [500, 'B'], [960, 'c'], [1460, '']])))[1], Infinity, 'what it pushes down is written again');
});

test('what can be touched goes with the words, and nothing under the ribbons or the foot can be', async () => {
  const { view, run, now, end } = room();
  const months = /** @type {any} */ (past(28));
  view.setPast(months);
  await view.turnLeaf(true, true);
  await run(300);
  const roll = pastRoll(paper().ctx, { months });
  const days = read(roll, 0, roll.height).hits.filter((/** @type {any} */ h) => h.kind === 'thread');
  const mid = (/** @type {any} */ h) => [(h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2];
  for (const scroll of [0, 700]) {
    if (scroll) {
      view.grab('T', now());
      view.scrollBy(scroll, 'T', now());
      await run(400, 16);
    }
    let found = 0;
    for (const h of days) {
      const [x, y] = mid(h);
      const at = roll.top + y - scroll;
      const got = view.hitTarget('table', x, at);
      if (at < roll.top || at > FOOT) assert.notEqual(got?.kind, 'thread', `${h.id} at ${at} is out of sight`);
      else {
        assert.equal(got?.kind === 'thread' && got.id, h.id);
        assert.ok(got && got.y0 <= at && got.y1 >= at, 'and it says where it is now');
        assert.ok(got.moves, 'and that it goes with the page: a finger that only stopped it does not touch it');
        found++;
      }
    }
    assert.ok(found > 6, `${found} days in sight`);
  }
  assert.ok(roll.top > TOP, 'the search lies over them');
  end();
});

test('a throw goes on as fast as the finger was, by the finger\'s own clock, and slows as a list on the phone does', () => {
  const swipe = (/** @type {number} */ speed, late = 0, rest = 0) => {
    const g = createGlide(() => 100_000);
    g.put(50_000);
    g.grab(0);
    let t = 0;
    for (; t < 80; t += 8) g.by(speed * 8, t); // (pu a ms)
    g.let(0, t - 8 + rest, t + late);
    const from = g.at;
    const ways = [];
    for (let k = 1; g.moving; k++) {
      const was = g.at;
      g.step(t + late + k * 8);
      ways.push(g.at - was);
      assert.ok(k < 2000, 'it comes to rest');
    }
    return { far: g.at - from, ways, ms: ways.length * 8 };
  };
  const slow = swipe(2);
  const fast = swipe(6);
  assert.ok(Math.abs(slow.ways[0] - 16) < 1.5, `it leaves at the finger's own speed: ${slow.ways[0]} for 16`);
  assert.ok(slow.ways.every((w, i) => !i || w <= slow.ways[i - 1] + 1e-6), 'and only ever slows');
  assert.ok(fast.far > 3 * slow.far && fast.ms > slow.ms, 'faster, much farther');
  assert.ok(fast.ms > 900, `a long, soft end: ${fast.ms} ms`);
  assert.deepEqual(swipe(2, 60).far, slow.far, 'events that come late change nothing');
  assert.equal(swipe(2, 0, 90).far, 0, 'a finger that lay still did not throw');
  assert.ok(throwOf(-1500).far < 0 && throwOf(-1500).ms === throwOf(1500).ms);
});

test('past its end a page gives a little and comes back, and a finger laid on it stops it', () => {
  const g = createGlide(() => 1000);
  g.put(980);
  g.grab(0);
  for (let t = 0; t < 160; t += 16) g.by(60, t);
  assert.ok(g.at > 1000 && g.at < 1000 + 500, `${g.at}: less than the finger drew`);
  g.let(0, 160, 160);
  for (let t = 160; t < 1500 && g.moving; t += 16) g.step(t);
  assert.deepEqual([g.at, g.moving], [1000, false]);
  // thrown at its end it runs a little past, never far, and rests there
  g.put(700);
  g.grab(2000);
  for (let t = 2000; t < 2080; t += 8) g.by(24, t);
  g.let(0, 2072, 2080);
  let far = 0;
  for (let t = 2080; t < 6000 && g.moving; t += 16) {
    g.step(t);
    far = Math.max(far, g.at);
  }
  assert.ok(far > 1000 && far < 1100, `${far}`);
  assert.equal(g.at, 1000);
  g.put(500);
  g.grab(7000);
  for (let t = 7000; t < 7080; t += 8) g.by(-16, t);
  g.let(0, 7072, 7080);
  g.step(7100);
  assert.equal(g.grab(7110), true, 'it says that it was moving, so that the tap is no more than that');
  assert.equal(g.step(7200), false);
  // a page with nothing to scroll does not move
  const still = createGlide(() => 0);
  still.grab(0);
  assert.equal(still.by(80, 8), false);
});

test('a full line ends at the margin or is left short: no space in it wider than one and a half', () => {
  const { ctx } = paper();
  ctx.measureText = (/** @type {string} */ s) => ({ width: [...s].reduce((w, c) => w + ('iljt.,'.includes(c) ? 8 : 'mw'.includes(c) ? 25 : 16), 0) });
  const text = Array.from({ length: 12 }, (_, i) => SAID[(i * 2) % 3]).join(' ');
  for (const [x1, drop] of /** @type {[number, any][]} */ ([[894, null], [820, null], [894, { letter: 'T', ground: 'blue', lines: 2 }]])) {
    const p = setPara(ctx, [{ text, hand: HANDS.body }], 76, x1, { full: true, drop, noCache: true });
    /** @type {Map<number, any[]>} */
    const lines = new Map();
    for (const w of p.words) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
    let full = 0;
    for (const [n, l] of lines) {
      for (const [i, w] of l.entries()) if (i) assert.ok(w.x - (l[i - 1].x + l[i - 1].w) <= w.gap * 1.5 + 0.01, `line ${n}: "${l[i - 1].s} ${w.s}"`);
      const at = l.at(-1).x + l.at(-1).w;
      assert.ok(at <= x1 + 0.5, `line ${n} keeps to its margin`);
      if (Math.abs(at - x1) < 0.5) full++;
    }
    assert.ok(full >= (lines.size - 1) * 0.7, `${full} of ${lines.size} lines are full`);
    assert.equal(p.words.map((w) => (w.glue ? '' : ' ') + w.s).join('').trim(), text, 'every word, in its order');
  }
});

test('what is printed stands straight on its line; what is written by hand does not', () => {
  const { ctx } = paper();
  /** @type {any[][]} */
  const moves = [];
  ctx.setTransform = ctx.transform = (/** @type {any[]} */ ...m) => moves.push(m);
  ctx.rotate = (/** @type {number} */ a) => moves.push([1, a]);
  const slants = (/** @type {any} */ hand) => {
    moves.length = 0;
    drawPara(ctx, setPara(ctx, [{ text: SAID[0], hand }], 76, 894, { noCache: true }), 300);
    return moves.some((m) => Math.abs(m[1]) > 1e-6);
  };
  for (const h of [HANDS.body, HANDS.strong, HANDS.red, HANDS.italic]) assert.equal(slants(h), false);
  assert.equal(slants(HANDS.asker), true);
});

test('a passage quoted has one mark, at its start', async () => {
  const { chatRoll } = await import('../frontend/worlds/pages.js');
  const { ctx } = paper();
  let marks = 0;
  const q = SAID.join(' ');
  const items = [{ kind: 'reply', id: 'q', text: q, lines: [{ k: 'q', runs: [{ t: q }] }] }];
  const roll = chatRoll(ctx, /** @type {any} */ ({ date: new Date(2026, 11, 22), items }));
  const on = paper().ctx;
  let moved = 0;
  on.beginPath = () => {
    moved = 0;
  };
  on.moveTo = () => moved++;
  on.stroke = () => {
    if (moved === 2) marks++; // (its two strokes)
  };
  roll.draw(on, null, 0, 1790);
  assert.ok(roll.height > 158 + 4 * 49, 'it runs over several lines');
  assert.equal(marks, 1);
});
