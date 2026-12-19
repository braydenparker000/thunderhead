// The Book of Hours (frontend/chapel/hours.js, book.js): what home's conversation becomes on the page, the
// Briefing on the left page, and the Table under the leaf. Every example here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atmosphereState, weatherKind } from '../frontend/chapel/atmosphere.js';
import { runOn, SEAL, tableEntryAt, tableLayout, WRITING } from '../frontend/chapel/book.js';
import {
  briefingFrom,
  clockOf,
  extractReplyParts,
  itemsFrom,
  plain,
  studyCitePath,
  tableFrom,
} from '../frontend/chapel/hours.js';
import { oledHit, SCRUB } from '../frontend/chapel/oled.js';
import { boxInFrustum, cleanDepth } from '../frontend/chapel/room.js';
import { mat4, multiply, perspective, view } from '../frontend/chapel/math.js';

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

test('the page runs paragraphs on, each after the first opened by a pilcrow', () => {
  const hand = { face: 'Hours Hand', size: 36, ink: 'iron' };
  const runs = runOn('First part.\nSecond part.\n\n  \nThird.', hand);
  assert.deepEqual(
    runs.map((r) => r.text),
    ['First part.', '¶', 'Second part.', '¶', 'Third.'],
  );
  assert.equal(runs[1].hand.face, 'EB Garamond');
  assert.deepEqual(runOn('  ', hand), [{ text: ' ', hand }]);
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
    { kind: 'ask', text: 'Is the bakery open on Sunday?' },
    { kind: 'reply', id: 'r1', text: 'Yes, from eight until noon.', rawBody: 'Yes, from **eight** until noon.' },
    { kind: 'rubric', text: 'At two of the clock' },
    { kind: 'note', text: 'The parcel came at two.' },
    { kind: 'ask', text: 'And the train back?' },
    { kind: 'reply', id: 'r2', text: 'The last one leaves at 6.40.' },
    { kind: 'note', text: 'That search failed.' },
  ]);
});

test('a reply that came while the book was open is written by the pen; a wait shows the fleuron and working state', () => {
  const long = 'A'.repeat(600);
  const shown = [msg('a1', 'owner', 'Tell me a long story.', at(20)), msg('r1', 'mind', long, at(20, 1))];
  const items = itemsFrom(shown, { starts: new Map([['r1', 1234]]) });
  // a long reply is written in about ten seconds, never slower than the hand's own pace
  assert.deepEqual(items.at(-1), { kind: 'reply', id: 'r1', text: long, start: 1234, lps: 60 });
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
    { kind: 'ask', text: 'Ring back later' },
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

test('foot tools (attach, voice, find) and compact seal never overlap', () => {
  assert.ok(SEAL.d < 200, `seal diameter compact: ${SEAL.d}`);
  assert.ok(WRITING.attach.x1 < WRITING.voice.x0);
  assert.ok(WRITING.voice.x1 < WRITING.find.x0);
  assert.ok(WRITING.find.x1 < WRITING.seal.x - WRITING.seal.r);
});

test('boxInFrustum culls faces completely behind the camera and keeps visible faces', () => {
  const V = mat4();
  const P = mat4();
  const VP = mat4();
  view(V, [0, 0, 0], [0, 0, 0, 1]);
  perspective(P, Math.tan((42 * Math.PI) / 180), 0.5, 0.05, 50);
  multiply(VP, P, V);
  assert.equal(
    boxInFrustum(VP, [
      [-1, -1, -3],
      [1, -1, -3],
      [1, 1, -3],
      [-1, 1, -3],
    ]),
    true,
  );
  assert.equal(
    boxInFrustum(VP, [
      [-1, -1, 3],
      [1, -1, 3],
      [1, 1, 3],
      [-1, 1, 3],
    ]),
    false,
  );
});

test('cleanDepth removes 1-texel parallax spikes and caps extreme sky cliffs', () => {
  const n = 9;
  const raw = new Uint16Array(n * n).fill(4200);
  raw[4 * n + 4] = 1600; // isolated chandelier-chain spike (mm)
  raw[1 * n + 1] = 28000; // far sky beyond gothic window tracery (mm)
  const out = cleanDepth(raw, n);
  assert.ok(out[4 * n + 4] > 3800, `isolated spike healed: ${out[4 * n + 4]}`);
  assert.ok(out[1 * n + 1] <= 5450, `extreme sky cliff capped: ${out[1 * n + 1]}`);
});

test('atmosphere classifies weather and computes bounded sky state', () => {
  assert.equal(weatherKind('Light rain through evening'), 'rain');
  assert.equal(weatherKind('Snow flurries overnight'), 'snow');
  assert.equal(weatherKind('Overcast skies'), 'cloudy');
  assert.equal(weatherKind('Clear until dawn'), 'clear');
  const rain = atmosphereState(new Date(2026, 11, 18, 21, 0), 'Heavy rain');
  assert.equal(rain.precipKind, 1);
  assert.equal(rain.kind, 'rain');
  assert.ok(rain.precipAmount > 0.5 && rain.skyGain >= -0.45 && rain.skyGain <= 0.65);
});

test('oledHit routes unified OLED cover, scrub bar, transport keys, and idle buttons', () => {
  assert.equal(oledHit(200, 200, true).kind, 'open');
  const seekMid = oledHit((SCRUB.x0 + SCRUB.x1) / 2, SCRUB.y, true);
  assert.equal(seekMid.kind, 'seek');
  assert.ok(Math.abs(/** @type {any} */ (seekMid).frac - 0.5) < 0.02);
  assert.equal(oledHit(560, 360, true).kind, 'prev');
  assert.equal(oledHit(890, 360, true).kind, 'toggle');
  assert.equal(oledHit(1240, 360, true).kind, 'next');
  assert.equal(oledHit(650, 330, false).kind, 'music');
  assert.equal(oledHit(1150, 330, false).kind, 'podcasts');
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
    ['The weather', 'Waiting on you', 'This day', 'Things due', 'Holidays', 'Not working right'],
  );
  assert.equal(page.sections[0].text, '3°. Clear until evening. Tomorrow 5° and -2°.');
  assert.deepEqual(page.sections[2].rows, [
    ['All day', 'Bins out'],
    ['18.00', 'Choir'],
    ['Tomorrow', '09.00 Dentist'],
  ]);
  assert.deepEqual(page.sections[3].rows, [['17.30', 'Water the fern']]);
  assert.equal(page.sections[5].text, 'Backups have not run since Sunday.');
  // with nothing current, the weather is left out rather than drawn empty
  assert.equal(briefingFrom({ ...b, weather: { ...b.weather, temp: null, detail: '' }, tiles: [], alarms: [] }, new Date()).sections.length, 0);
});

test('the Table lists the conversations by day, newest first, without those off the record, and finds a tapped one', () => {
  const today = new Date(at(12));
  const t = (id, title, ms, kind = 'live') => ({ id, title, kind, updated_at: ms });
  const groups = tableFrom(
    /** @type {any} */ ([
      t('a', 'The garden fence', at(9, 0, 13)),
      t('b', 'Packing list', at(11)),
      t('c', '', at(8, 0, 14), 'off_record'),
      t('d', 'Soup for six', at(10, 0, 14)),
    ]),
    today,
    (x) => x.title || 'Untitled',
  );
  assert.equal(groups[0].head, 'This day');
  assert.deepEqual(
    groups.flatMap((g) => g.entries.map((e) => [e.id, e.title])),
    [
      ['b', 'Packing list'],
      ['d', 'Soup for six'],
      ['a', 'The garden fence'],
    ],
  );
  const lay = tableLayout(groups);
  assert.equal(lay.rows.length, 3);
  for (const r of lay.rows) assert.equal(tableEntryAt(groups, r.y - 10)?.id, r.entry.id);
  assert.equal(tableEntryAt(groups, lay.heads[0].y), null);
});

test('a long Table stops before the foot of its page', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, title: `Thread ${i}`, kind: 'live', updated_at: at(12) - i * 3_600_000 }));
  const lay = tableLayout(tableFrom(/** @type {any} */ (many), new Date(at(12)), (x) => x.title));
  assert.ok(lay.rows.length < 80 && lay.rows.length > 10);
  assert.ok(lay.rows.every((r) => r.y <= 1960 - 200));
});
