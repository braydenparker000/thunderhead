// The book on the desk (frontend/worlds/hours.js, pages.js, book.js): what home's conversation becomes on the page, the
// line one writes on, the Briefing on the left page, the calendar of past days with its search, and the ribbons that
// lead between them; and the book open in the library (reading.js). Every example here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HANDS, layoutCode, PAGE, setPara } from '../frontend/worlds/book.js';
import {
  briefingFrom,
  clockOf,
  extractReplyParts,
  itemsFrom,
  pastFrom,
  plain,
  skyOf,
  studyCitePath,
} from '../frontend/worlds/hours.js';
import { answerIn, lastRead } from '../frontend/worlds/letter.js';
import { drawChatBody, drawHead, drawPast, drawWritingArea, layoutDraftLines, panelOf, RIBBONS, sundayLetter } from '../frontend/worlds/pages.js';
import { broken, newest } from '../frontend/worlds/reading.js';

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

const at = (h, m = 0, d = 15) => new Date(2026, 11, d, h, m).getTime();
/** A message as th/chat shows it. */
const msg = (id, author, body, ms, more = {}) => ({
  seq: 0,
  id,
  thread_id: 't1',
  author,
  origin: author,
  kind: 'text',
  body,
  meta: {},
  attachments: [],
  reply_to: null,
  created_at: ms,
  delivered_at: null,
  acked_at: null,
  answered_at: null,
  ...more,
});

test('a reply is written without its markup: emphasis, code, links and headings go, list items each take a line', () => {
  assert.equal(
    plain('## The plan\n\nBring the **blue** folder and the `spare key`; see [the map](https://example.invalid/x).\n\n- bread\n- 2 lemons\n3. tea'),
    'The plan\nBring the blue folder and the spare key; see the map.\nbread\n2 lemons\ntea',
  );
  // words with underscores and arithmetic are left as they are
  assert.equal(plain('Rename file_name_here, then 2 * 3 * 4.'), 'Rename file_name_here, then 2 * 3 * 4.');
  assert.equal(plain('It was _quite_ late.'), 'It was quite late.');
});

test('the conversation becomes the page: an hour\'s rubric, the asks, the replies, and the rest in red', () => {
  const shown = [
    msg('a1', 'owner', 'Is the bakery open on Sunday?', at(9, 5)),
    msg('r1', 'mind', 'Yes, from **eight** until noon.', at(9, 6)),
    msg('p1', 'mind', 'Looking at the timetable…', at(14, 9), { kind: 'progress' }),
    msg('line:x', 'system', 'The parcel came at two.', at(14, 2), { kind: 'card' }),
    msg('a2', 'owner', 'And the train back?', at(14, 10)),
    msg('r2', 'mind', 'The last one leaves at 6.40.', at(14, 11)),
    msg('e1', 'mind', 'That search failed.', at(14, 12), { kind: 'error' }),
  ];
  const items = itemsFrom(shown);
  assert.deepEqual(items, [
    { kind: 'rubric', text: 'At nine of the clock' },
    { kind: 'ask', id: 'a1', text: 'Is the bakery open on Sunday?' },
    {
      kind: 'reply',
      id: 'r1',
      text: 'Yes, from eight until noon.',
      rawBody: 'Yes, from **eight** until noon.',
      lines: [{ k: 'p', runs: [{ t: 'Yes, from ' }, { t: 'eight', b: true }, { t: ' until noon.' }] }],
    },
    { kind: 'rubric', text: 'At two of the clock' },
    { kind: 'note', text: 'The parcel came at two.' },
    { kind: 'ask', id: 'a2', text: 'And the train back?' },
    { kind: 'reply', id: 'r2', text: 'The last one leaves at 6.40.', lines: [{ k: 'p', runs: [{ t: 'The last one leaves at 6.40.' }] }] },
    { kind: 'note', text: 'That search failed.' },
  ]);
});

test('a reply that came while the book was open is written by the pen; a wait shows the fleuron and working state', () => {
  const long = 'A'.repeat(600);
  const shown = [msg('a1', 'owner', 'Tell me a long story.', at(20)), msg('r1', 'mind', long, at(20, 1))];
  const items = itemsFrom(shown, { starts: new Map([['r1', 1234]]) });
  // a long reply is written in about ten seconds, never slower than the hand's own pace
  assert.deepEqual(items.at(-1), { kind: 'reply', id: 'r1', text: long, lines: [{ k: 'p', runs: [{ t: long }] }], start: 1234, lps: 60 });
  const short = itemsFrom([msg('r2', 'mind', 'Done.', at(20, 2))], { starts: new Map([['r2', 5]]) });
  assert.equal(/** @type {any} */ (short.at(-1)).lps, 22);
  const waiting = shown[0];
  const asked = itemsFrom([waiting], { waiting, since: 99 });
  assert.deepEqual(asked.at(-1), { kind: 'thinking', start: 99 });
  const withWork = itemsFrom([waiting], {
    waiting,
    since: 99,
    work: { title: 'Reading', note: 'Checking notes', stop: 'button', using: [{ kind: 'fact', label: 'Notes' }] },
    why: { id: 'a1', text: 'Still waking up…' },
  });
  assert.equal(/** @type {any} */ (withWork[1]).why, 'Still waking up…');
  assert.deepEqual(withWork.at(-1), {
    kind: 'thinking',
    start: 99,
    title: 'Reading',
    note: 'Checking notes',
    stop: 'button',
    using: [{ kind: 'fact', label: 'Notes' }],
  });
});

test('attachments stay inline on the page, and a failed message carries an inline retry target', () => {
  const pic = msg('a1', 'owner', '', at(8), { attachments: [{ id: 'f1', name: 'ridge.jpg', type: 'image/jpeg', bytes: 1200 }] });
  const two = msg('a2', 'owner', '  ', at(8, 1), {
    attachments: [
      { id: 'f2', name: 'notes.pdf', type: 'application/pdf', bytes: 4200 },
      { id: 'f3', name: 'memo.webm', type: 'audio/webm', bytes: 8000, seconds: 12 },
    ],
  });
  const failed = { id: 'l1', local: true, state: 'failed', author: 'owner', kind: 'text', body: 'Ring back later', created_at: at(8, 2) };
  const items = itemsFrom(/** @type {any} */ ([pic, two, failed]));
  const ask1 = /** @type {any} */ (items[1]);
  const ask2 = /** @type {any} */ (items[2]);
  assert.equal(ask1.kind, 'ask');
  assert.equal(ask1.text, '');
  assert.equal(ask1.attachments.length, 1);
  assert.equal(ask1.attachments[0].id, 'f1');
  assert.equal(ask1.attachments[0].type, 'image/jpeg');
  assert.equal(ask2.kind, 'ask');
  assert.equal(ask2.attachments.length, 2);
  assert.equal(ask2.attachments[1].seconds, 12);
  assert.deepEqual(items.slice(3), [
    { kind: 'ask', id: 'l1', text: 'Ring back later' },
    { kind: 'note', text: 'Not sent.', retryId: 'l1' },
  ]);
});

test('replies keep full normal-chat parity: code blocks, picks, blocks, citations, chips, choices, sources, cards', () => {
  const pickId = '11111111-2222-3333-4444-555555555555';
  const bookId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const parts = extractReplyParts(`Try this:\n\`\`\`js\nconst x = 1;\n\`\`\`\nAlbum (pick:${pickId}) [[book:${bookId}#p12.b3]]`);
  assert.equal(parts.codeBlocks.length, 1);
  assert.equal(parts.codeBlocks[0].lang, 'js');
  assert.equal(parts.codeBlocks[0].text, 'const x = 1;');
  assert.deepEqual(parts.picks, [pickId]);
  assert.ok(parts.text.includes('[1]') && !parts.text.includes('pick:'));
  assert.equal(studyCitePath(`book:${bookId}#p12.b3`), `/study/?book=${bookId}&page=12&block=3`);
  assert.equal(studyCitePath('javascript:alert(1)'), null);

  const shown = [
    msg('rem1', 'system', 'Water the fern', at(10, 0), { meta: { reminder: true } }),
    msg('plan1', 'system', 'Moved choir', at(10, 5), {
      kind: 'card',
      meta: { night: true, settings: 'mind', lines: [{ text: 'Moved choir', undo: true, ledger: 'led1' }] },
    }),
    msg('r1', 'mind', `Here is code:\n\`\`\`py\nprint(1)\n\`\`\`\nListen (pick:${pickId})`, at(10, 10), {
      meta: {
        blocks: [
          { type: 'callout', kind: 'context', text: 'A note' },
          { type: 'choice', options: ['Option A', 'Option B'] },
        ],
        cite: { citations: [{ ref: `book:${bookId}#p4.b1`, label: 'p. 4' }] },
        chip: { app: 'music', path: '/music/', label: 'Open Music' },
        using: [{ kind: 'fact', id: 'f1', label: 'Choir time' }],
      },
    }),
  ];
  const items = itemsFrom(shown);
  const rem = /** @type {any} */ (items[1]);
  const card = /** @type {any} */ (items[2]);
  const rep = /** @type {any} */ (items[3]);
  assert.equal(rem.reminder, true);
  assert.equal(card.night, true);
  assert.equal(card.undoId, 'led1');
  assert.equal(card.settings, 'mind');
  assert.equal(rep.codeBlocks[0].lang, 'py');
  assert.deepEqual(rep.picks, [pickId]);
  assert.equal(rep.blocks.length, 1);
  assert.equal(rep.cites[0].label, 'p. 4');
  assert.equal(rep.chip.app, 'music');
  assert.deepEqual(rep.followups, [
    { label: 'Option A', choice: true },
    { label: 'Option B', choice: true },
  ]);
  assert.equal(rep.using.length, 1);
});

test('four ribbons hang at the head of every page, each its own way and none over another', () => {
  assert.deepEqual(RIBBONS.map((r) => r.name), ['Today', 'Briefing', 'Past days', 'Search']);
  for (const on of ['R', 'L', 'T', 'S']) {
    const hits = drawHead(paper().ctx, /** @type {any} */ (on));
    const ways = hits.filter((h) => h.kind === 'go');
    assert.deepEqual(ways.map((h) => h.to).sort(), ['L', 'R', 'S', 'T', 'desk'], `${on}: and a way back to the desk`);
    const row = ways.filter((h) => h.to !== 'desk').sort((a, b) => a.x0 - b.x0);
    for (const [k, h] of row.entries()) {
      assert.ok(h.x0 >= 0 && h.x1 <= PAGE.W && h.y1 - h.y0 >= 100, `${on}: a finger finds ${h.to}`);
      if (k) assert.ok(h.x0 >= row[k - 1].x1, `${on}: ${h.to} beside the one before it`);
    }
  }
});

test('one writes at the foot of the page: it grows with the words, and moves up over a keyboard', () => {
  const { ctx } = paper();
  const bare = panelOf(ctx, {});
  assert.equal(bare.lines.length, 1);
  const long = panelOf(ctx, { draft: 'Some words to fill the line. '.repeat(8) });
  assert.ok(long.lines.length > 2 && long.top < bare.top, 'more lines, and the bar over them higher');
  assert.ok(long.lines.every((l) => l.y <= bare.base), 'the last line stays where the first was');
  const up = panelOf(ctx, { foot: 1100 });
  assert.ok(up.base < 1100 && up.top > 700, 'over the keys');
  const kinds = (/** @type {object} */ page) => drawWritingArea(ctx, /** @type {any} */ (page)).hits;
  // the seal listens while nothing is written, sends once something is, and stops the mind while it works
  assert.deepEqual(kinds({}).map((h) => h.kind), ['draft', 'attach', 'voice']);
  assert.deepEqual(kinds({ draft: 'Two eggs', ready: 1 }).map((h) => h.kind), ['draft', 'attach', 'seal']);
  assert.deepEqual(kinds({ working: true }).map((h) => h.kind), ['draft', 'attach', 'stop']);
  for (const h of kinds({ draft: 'Two eggs', foot: 1100 })) assert.ok(h.y1 <= 1160, `${h.kind} is over the keys`);
});

test('a conversation not begun opens with where to write; one still loading, or off the record, says nothing', () => {
  /** @param {object} page */
  const written = (page) => {
    const { ctx, words } = paper();
    drawChatBody(ctx, /** @type {any} */ ({ date: new Date(2026, 11, 22), items: [], ...page }));
    return words.join(' ');
  };
  const open = written({ empty: true });
  for (const w of ['foot', 'page,', 'speak.', 'kept.']) assert.ok(open.includes(w), open);
  assert.ok(!written({}).includes('speak.'));
  assert.ok(!written({ empty: true, otr: true }).includes('speak.'));
});

test('a new day starts a new rubric even at the same hour', () => {
  const items = itemsFrom([msg('a1', 'owner', 'Yesterday', at(7, 0, 14)), msg('a2', 'owner', 'Today', at(7, 0, 15))]);
  assert.equal(items.filter((i) => i.kind === 'rubric').length, 2);
});

test('the times on the left page follow the owner\'s clock', () => {
  assert.equal(clockOf(at(18, 5), false), '18.05');
  assert.equal(clockOf(at(18, 5), true), '6.05 pm');
  assert.equal(clockOf(at(0, 30), true), '12.30 am');
});

test('the Briefing becomes the left page: the weather, then its tiles in order, what is wrong last', () => {
  const b = /** @type {any} */ ({
    day: '2026-12-15',
    title: "Here's your day.",
    weather: { place: 'Somewhere', temp: '3°', detail: 'Clear until evening.', as_of: 0, hours: [], tomorrow: { high: 5, low: -2 } },
    tiles: [
      { kind: 'waiting', label: 'Waiting on you', value: 'Book the hall?', detail: '1 to decide', count: 1 },
      {
        kind: 'calendar',
        label: 'Today',
        value: '18:00 Choir',
        detail: '2 things on today',
        today: [
          { uid: 'u1', start: at(0), end: at(0, 0, 16), all_day: true, title: 'Bins out', location: null, source: 'owner', time: null },
          { uid: 'u2', start: at(18), end: at(19), all_day: false, title: 'Choir', location: null, source: 'owner', time: '18:00' },
        ],
        tomorrow: { uid: 'u3', start: at(9, 0, 16), end: at(10, 0, 16), all_day: false, title: 'Dentist', location: null, source: 'owner', time: '09:00' },
        notice: null,
      },
      { kind: 'due', label: 'Due', value: '1 today', detail: 'Next at 17:30', today: 1, tomorrow: 0, items: [{ id: 'd1', text: 'Water the fern', at: at(17, 30) }] },
      { kind: 'holiday', label: 'Holidays', value: 'Christmas Day', detail: 'Friday 25 December · in 10 days', date: '2026-12-25', in_days: 10 },
    ],
    muse: null,
    night: null,
    quota: null,
    alarms: ['Backups have not run since Sunday.'],
  });
  const page = briefingFrom(b, new Date(at(10)));
  assert.deepEqual(
    page.sections.map((s) => s.head),
    ['Waiting on you', 'This day', 'Things due', 'Holidays', 'Not working right'],
  );
  assert.deepEqual(page.weather, { temp: '3°', detail: 'Clear until evening.', sky: 'sun', night: false, tomorrow: '5° / -2°', hours: [] });
  assert.deepEqual(page.sections[1].rows, [
    ['All day', 'Bins out'],
    ['18.00', 'Choir'],
    ['Tomorrow', '09.00 Dentist'],
  ]);
  assert.deepEqual(page.sections[2].rows, [['17.30', 'Water the fern']]);
  assert.equal(page.sections[4].text, 'Backups have not run since Sunday.');
  // with nothing current, the weather is left out rather than drawn empty
  assert.equal(briefingFrom({ ...b, weather: { ...b.weather, temp: null, detail: '' }, tiles: [], alarms: [] }, new Date()).sections.length, 0);
});

test('the sky over the Briefing is the one there is now', () => {
  const w = (/** @type {string} */ detail, rain = 0) => /** @type {any} */ ({ detail, hours: [{ at: 0, temp: 1, rain }] });
  assert.deepEqual(skyOf(w('Rain until 18:00.'), 12), { sky: 'rain', night: false });
  assert.deepEqual(skyOf(w('Clear until evening.'), 12), { sky: 'sun', night: false });
  assert.deepEqual(skyOf(w('Clear.'), 23), { sky: 'moon', night: true });
  assert.equal(skyOf(w('Dry for now.', 60), 12).sky, 'cloud');
});

/** A conversation of the day it was begun; `updated_at` is the nightly close's, a day later. */
const thread = (id, title, ms, kind = 'daily', summary = '') => {
  const d = new Date(ms);
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return { id, title, kind, day, started_at: ms, updated_at: ms + 864e5, summary };
};

test('past days are a calendar, newest first, without those off the record; a tapped one is found again', () => {
  const months = pastFrom(
    /** @type {any} */ ([
      thread('a', 'The garden fence', at(9, 0, 13)),
      thread('b', 'Packing list', at(11), 'daily', 'Socks,  mostly.\n'),
      thread('c', '', at(8, 0, 14), 'off_record'),
      thread('d', 'Soup for six', at(10, 0, 13)),
      thread('e', 'Last winter', new Date(2025, 0, 4, 9).getTime()),
    ]),
    new Date(at(12)),
    (x) => x.title || 'Untitled',
  );
  assert.deepEqual(months.map((m) => m.name), ['December', 'January 2025']);
  assert.deepEqual(
    months[0].days.map((d) => [d.n, d.entries.map((e) => e.title)]),
    [
      [15, ['Packing list']],
      [13, ['Soup for six', 'The garden fence']],
    ],
  );
  assert.equal(months[0].days[0].entries[0].note, 'Socks, mostly.');
  const { hits } = drawPast(paper().ctx, { months });
  assert.deepEqual(hits.filter((h) => h.kind === 'thread').map((h) => h.id), ['b', 'd', 'a', 'e']);
});

test('the letter on the desk is the last answer nobody has read, kept while home is closed', () => {
  const said = (author, created_at, kind = 'text') => ({ author, kind, created_at });
  assert.equal(answerIn([said('owner', 1), said('mind', 5)]), 5);
  assert.equal(answerIn([said('mind', 5), said('system', 6, 'card'), said('mind', 7, 'progress')]), 5, 'what the house writes is no answer, nor hides one');
  assert.equal(answerIn([said('mind', 5), said('owner', 9)]), 0, 'whoever writes on has read it');
  assert.equal(answerIn([]), 0);
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.equal(lastRead(store, 100).at, 100, 'the first time all of it counts as read');
  lastRead(store, 200).read(150);
  const later = lastRead(store, 900);
  assert.equal(later.at, 150, 'and what came since is still unread when home is opened again');
  later.read(120);
  assert.equal(later.at, 150);
  // a phone whose clock was a month ahead the first time: put right, it is held to the time it is now, and so from then on
  const month = 30 * 864e5;
  kept.clear();
  lastRead(store, month);
  assert.equal(lastRead(store, 1000).at, 1000);
  assert.equal(lastRead(store, 1500).at, 1000, 'an answer written after that is a letter');
  // a phone whose clock is a little behind the Worker's: what was read stays read, though it is dated ahead
  kept.clear();
  lastRead(store, 1000).read(61_000);
  assert.equal(lastRead(store, 2000).at, 61_000);
});

test('a long calendar is read by drawing it up, and nothing under the ribbons or the foot can be tapped', () => {
  const many = Array.from({ length: 80 }, (_, i) => thread(`t${i}`, `Thread ${i}`, at(12) - i * 36e5));
  const months = pastFrom(/** @type {any} */ (many), new Date(at(12)), (x) => x.title);
  const top = drawPast(paper().ctx, { months });
  const down = drawPast(paper().ctx, { months, scroll: 3000 });
  assert.ok(top.height > 80 * 90, 'as tall as what it holds');
  const ids = (/** @type {any} */ p) => p.hits.filter((/** @type {any} */ h) => h.kind === 'thread').map((/** @type {any} */ h) => h.id);
  assert.ok(ids(top).includes('t0') && !ids(down).includes('t0') && ids(down).length > 5);
  for (const h of [...top.hits, ...down.hits]) assert.ok(h.y0 >= 0 && h.y1 <= PAGE.H, JSON.stringify(h));
});

test('each day has the letter old calendars gave it, a for the first of January', () => {
  assert.equal(sundayLetter(new Date(2026, 0, 1)), 'A');
  assert.equal(sundayLetter(new Date(2026, 0, 2)), 'b');
  assert.equal(sundayLetter(new Date(2026, 11, 25)), 'b', 'as Christmas always has');
  assert.equal(sundayLetter(new Date(2028, 11, 25)), 'b', 'in a leap year too');
});

test('the book open in the library is the one last read, on this phone or another', () => {
  const book = (/** @type {string} */ id, /** @type {number} */ ms, page = 3, state = 'ready') =>
    /** @type {any} */ ({ id, title: `Book ${id}`, author: null, state, pdf_pages: 90, position: ms ? { pdf_page: page, scroll_frac: 0, at: ms, device: 'x' } : null });
  assert.equal(newest([]), null);
  assert.equal(newest([book('a', 0)]), null, 'none begun');
  assert.deepEqual(newest([book('a', 5), book('b', 9, 12), book('c', 20, 1, 'processing')]), { id: 'b', title: 'Book b', author: '', page: 12, pages: 90 });
  const here = { a: { pdf_page: 40, at: 30 }, b: { pdf_page: 1, at: 2 } };
  assert.deepEqual([newest([book('a', 5), book('b', 9)], here)?.id, newest([book('a', 5), book('b', 9)], here)?.page], ['a', 40]);
});

test('a long name is broken where its words are, and cut only when it must be', () => {
  const wide = (/** @type {string} */ s) => s.length * 10;
  assert.deepEqual(broken(wide, 'A History of the Moon', 120, 4), ['A History of', 'the Moon']);
  assert.deepEqual(broken(wide, 'One two three four five six', 60, 2), ['One', 'two…']);
  for (const l of broken(wide, 'Incomprehensibilities of all things', 90, 3)) assert.ok(wide(l) <= 100, l);
});

test('what an update brought is written at the end of the day, to be folded', () => {
  assert.deepEqual(itemsFrom([], { news: ['Tap a thing to walk to it.', 'Hold it to open it.'] }), [
    { kind: 'rubric', text: 'New in this update' },
    { kind: 'note', text: 'Tap a thing to walk to it.\nHold it to open it.', news: true },
  ]);
  assert.deepEqual(itemsFrom([], { news: [] }), []);
});

test('the Briefing says where a waiting decision is answered', () => {
  const waiting = (/** @type {number} */ count) =>
    briefingFrom(
      /** @type {any} */ ({ tiles: [{ kind: 'waiting', label: 'Waiting on you', value: 'Forget the old address?', detail: 'One tap on home', count }] }),
      new Date(2026, 9, 28),
    ).sections[0]?.text;
  assert.equal(waiting(1), 'Forget the old address? It can be answered below.');
  assert.equal(waiting(3), 'Forget the old address? And 2 more can be answered below.');
});

test('a Briefing kept from another day says so at its head', () => {
  const b = /** @type {any} */ ({ tiles: [{ kind: 'night', label: 'Overnight', value: 'All quiet', detail: '' }] });
  assert.deepEqual(briefingFrom(b, new Date(2026, 9, 28), false, 'From yesterday').sections.map((s) => s.head), ['From yesterday', 'Overnight']);
  assert.deepEqual(briefingFrom(b, new Date(2026, 9, 28)).sections.map((s) => s.head), ['Overnight']);
});

test('a link longer than the page is wide is broken inside it, and no letter of it is lost', () => {
  const { ctx } = paper();
  const url = `https://example.org/${'a-long-way/'.repeat(9)}${'x'.repeat(120)}`;
  const p = setPara(ctx, [{ text: `See ${url} for more`, hand: HANDS.body }], 100, 800, { noCache: true });
  assert.ok(p.lines > 2 && p.words.every((w) => w.x >= 99 && w.x + w.w <= 830), 'every piece lies within the column');
  assert.equal(p.words.map((w) => (w.glue ? '' : ' ') + w.s).join('').trim(), `See ${url} for more`);
  assert.equal(p.chars, `See ${url} for more`.length + 1, 'the pen counts it as it was written');
});

test('Hebrew in an English line reads from the right, and a Hebrew line is set from the right', () => {
  const { ctx } = paper();
  const order = (/** @type {string} */ text) =>
    [...setPara(ctx, [{ text, hand: HANDS.body }], 100, 1000, { noCache: true }).words].sort((a, b) => a.x - b.x).map((w) => w.s);
  assert.deepEqual(order('the words חסד ואמת are two'), ['the', 'words', 'ואמת', 'חסד', 'are', 'two']);
  assert.deepEqual(order('חסד ואמת are two נפגשו'), ['נפגשו', 'are', 'two', 'ואמת', 'חסד']);
});

test('a long draft is set in few measurements, and the same draft not again', () => {
  const { ctx } = paper();
  let asked = 0;
  const counted = new Proxy(ctx, {
    get: (o, k) => (k === 'measureText' ? (/** @type {string} */ t) => (asked++, { width: t.length * 15 }) : o[k]),
    set: (o, k, v) => Reflect.set(o, k, v),
  });
  const draft = 'Some words to fill the page. '.repeat(70);
  const first = layoutDraftLines(counted, draft);
  assert.ok(asked < draft.length * 4, `${asked} for ${draft.length} letters`);
  asked = 0;
  assert.equal(layoutDraftLines(counted, draft), first);
  assert.ok(asked <= 1);
});

test('a box of code that is cut says so, also when a few long lines fill it', () => {
  const { ctx } = paper();
  const cut = (/** @type {string} */ text) => layoutCode(ctx, /** @type {any} */ ({ text }), 100, 800).truncated;
  assert.equal(cut('let a = 1;\nlet b = 2;'), false);
  assert.equal(cut('x\n'.repeat(20)), true);
  assert.equal(cut(`${'y'.repeat(900)}\nthe end`), true, 'two lines, the first of them longer than the box');
});
