// @ts-check
// A month bound as a book of its own, leaf by leaf (docs/design/WORLDS.md "The month-books"): a title leaf, a calendar of
// its days, each conversation a chapter under its day's heading, and a last leaf that closes it. Same hands, inks and
// painted things as today's page (pages.js, book.js), and the same setting: a chapter's words are laid out once, then cut
// into leaves where a scribe would turn the page. Which leaf is open, and what is read for it, is binder.js.
// Page units (pu) throughout, as in book.js.

import {
  clipText,
  css,
  drawPara,
  FRAME,
  filler,
  fontOf,
  goldDot,
  HANDS,
  headRule,
  INKS,
  line,
  MONTHS,
  PAGE,
  RECTO,
  RULE,
  roman,
  ruled,
  runningHead,
  setPara,
  silk,
  stamp,
  widthOf,
} from './book.js';
import { dayHead, drawHead, drawItems, layoutChat, NOTE, SUB, sundayLetter, TOP, tail } from './pages.js';

/** @typedef {CanvasRenderingContext2D} Ctx */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').PageHit} PageHit */
/** @typedef {ReturnType<typeof layoutChat>} Lay */
/** A stretch of a chapter's setting: from `a` down to `b`. @typedef {{ a: number, b: number }} Cut */
/** A conversation, as its month's book binds it. `n`: its messages.
 * @typedef {{ id: string, day: string, title: string, named: boolean, note: string, n: number }} Chapter */

/** How the words are set decides where the leaves fall: a change to that is a new number, and the leaves are counted
 * again (binder.js keeps the counts). */
export const SET = 2; // 1 was written in another hand, on lines a little closer

/** Where the words begin on a chapter's first leaf and on its others, and the last line they come down to. */
const AREA = { first: TOP + 336, rest: TOP + 116, foot: FRAME.R.y1 - 100 };
const FOLIO = FRAME.R.y1 - 40;

/** A month's name and year as its book bears them. @param {string} month `YYYY-MM` */
export function nameOf(month) {
  const [y, m] = month.split('-').map(Number);
  return { year: y, n: m, name: MONTHS[m - 1], roman: roman(y) };
}
/** @param {string} day `YYYY-MM-DD` */
export const dateOf = (day) => new Date(`${day}T12:00`);

// ---------------------------------------------------------------- where a chapter's leaves fall

/**
 * Every line and thing of a conversation that must not be cut, from the top down; `keep`: it stands on the same leaf as
 * the next (a heading, a paragraph's first line and its last but one).
 * @param {Lay} lay @returns {{ a: number, b: number, keep: boolean }[]}
 */
export function rowsOf(lay) {
  /** @type {{ a: number, b: number, keep: boolean }[]} */
  const rows = [];
  const put = (/** @type {number} */ a, /** @type {number} */ b, keep = false) => {
    const was = rows[rows.length - 1];
    // two pictures side by side are one row
    if (was && a < was.b - 4) Object.assign(was, { b: Math.max(was.b, b), keep });
    else rows.push({ a, b, keep });
  };
  /** A paragraph's lines, first baseline `y`. @param {import('./book.js').Para} p @param {number} y @param {boolean} [on] */
  const lines = (p, y, on = false) => {
    const n = p.lines;
    const cap = p.cap ? 2 : 1; // the great letter and the lines beside it
    for (let i = cap - 1; i < Math.max(n, cap); i++)
      put(
        y + (i < cap ? 0 : i) * p.lead - p.lead + 18,
        y + i * p.lead + 16,
        i >= n - 1 ? on : (i === cap - 1 && cap === 1) || i === n - 2,
      );
  };
  for (const e of lay.at) {
    const { item: it, y } = e;
    if (it.kind === 'rubric') {
      put(y - 36, y + 14, true);
      continue;
    }
    for (const b of e.att?.boxes ?? []) {
      const top = (e.attY ?? 0) + b.y;
      put(top, top + b.h + 8);
      if (b.transcript) lines(b.transcript, top + b.h + 46);
    }
    if (it.kind === 'note' && it.night) put(y - 30, y + 8, true);
    const heads = it.kind === 'ask' || it.kind === 'reply' ? it.kind : '';
    for (const [i, p] of e.paras.entries()) {
      const line_ = heads === 'reply' ? /** @type {Extract<Item, { kind: 'reply' }>} */ (it).lines?.[i] : undefined;
      lines(p.para, y + p.dy, (heads === 'ask' && i === e.paras.length - 1) || line_?.k === 'h');
    }
    if (e.whyPara) lines(e.whyPara.para, y + e.whyPara.dy, true);
    if (it.kind !== 'reply') continue;
    for (const c of e.codes ?? []) put(y + c.dy - 8, y + c.dy + c.box.h + 10);
    const pills = (/** @type {typeof e.picks} */ g, over = 8) => {
      for (const p of g?.pills ?? []) put(y + (g?.dy ?? 0) + p.y - (p.y ? 6 : over), y + (g?.dy ?? 0) + p.y + p.h + 6);
    };
    pills(e.picks);
    for (const b of e.blocks ?? []) {
      const top = y + b.dy;
      if (b.box.h < 900 || !b.box.paras.length) put(top - 8, top + b.box.h + 8);
      else {
        if (b.box.title) put(top - 8, top + 50, true);
        for (const p of b.box.paras) lines(p.para, top + p.dy);
      }
    }
    pills(e.cites, 48);
    if (e.chip) put(y + e.chip.dy - 7, y + e.chip.dy + e.chip.h + 7);
    if (e.usingDy !== undefined) put(y + e.usingDy - 30, y + e.usingDy + 14);
  }
  return rows;
}

/** Cuts a chapter into leaves: as many whole rows as a leaf holds, and never a heading left alone at its foot.
 * @param {{ a: number, b: number, keep: boolean }[]} rows @param {number} first how much the first leaf holds
 * @param {number} rest how much every other does @returns {Cut[]} */
export function cuts(rows, first, rest) {
  /** @type {Cut[]} */
  const out = [];
  for (let i = 0; i < rows.length; ) {
    const room = out.length ? rest : first;
    const { a } = rows[i];
    let j = i + 1; // (what is taller than a leaf has one to itself)
    while (j < rows.length && rows[j].b - a <= room) j++;
    if (j < rows.length) {
      let k = j;
      while (k > i && rows[k - 1].keep) k--;
      if (k > i) j = k;
    }
    out.push({ a, b: rows[j - 1].b });
    i = j;
  }
  return out.length ? out : [{ a: -38, b: 16 }];
}

/** A gathering: as much of a conversation as is read at once, set and cut. The chapter's first begins under its heading.
 * @param {Ctx} ctx @param {Item[]} items @param {boolean} first */
export function gather(ctx, items, first) {
  const lay = layoutChat(ctx, items);
  const { foot } = AREA;
  return { items, lay, leaves: cuts(rowsOf(lay), foot - (first ? AREA.first : AREA.rest), foot - AREA.rest) };
}
/** @typedef {ReturnType<typeof gather>} Gathering */

/** Which leaf of a gathering a message stands on; where in it a word was found, if it goes on over several.
 * @param {Gathering} g @param {number} index the message's place among the items @param {string} [word] */
export function leafAt(g, index, word = '') {
  const e = g.lay.at.find((x) => x.index === index);
  if (!e) return 0;
  let y = e.y;
  const w = word.trim().toLowerCase().split(/\s+/)[0];
  if (w)
    for (const p of e.paras) {
      const hit = p.para.words.find((x) => (x.of ?? x.s).toLowerCase().includes(w));
      if (!hit) continue;
      y = e.y + p.dy + hit.line * p.para.lead;
      break;
    }
  const i = g.leaves.findIndex((l) => y - 30 < l.b);
  return i < 0 ? g.leaves.length - 1 : i;
}

// ---------------------------------------------------------------- the leaves

/** The page's number at its foot, between two balls of gold. Nothing stands there until it is certain.
 * @param {Ctx} ctx @param {number} n */
function folio(ctx, n) {
  if (!n) return;
  const xm = (RECTO.x0 + RECTO.x1) / 2;
  const hand = { ...HANDS.rubric, size: 34 };
  line(ctx, hand, roman(n), xm, FOLIO, { align: 'center' });
  const w = widthOf(ctx, hand, roman(n)) / 2 + 30;
  for (const s of [-1, 1]) goldDot(ctx, xm + s * w, FOLIO - 11, 8);
}
/** Red words that lead somewhere, underlined as a reader marks them.
 * @param {Ctx} ctx @param {string} words @param {number} x @param {number} y @param {'left' | 'center' | 'right'} align
 * @returns {{ x0: number, y0: number, x1: number, y1: number }} where they are pressed */
function leads(ctx, words, x, y, align = 'left') {
  const w = widthOf(ctx, NOTE, words);
  const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  line(ctx, NOTE, words, x0, y);
  ruled(ctx, x0, x0 + w, y + 9, 1.2, 'red', 0.7);
  return { x0: x0 - 24, y0: y - 60, x1: x0 + w + 24, y1: y + 40 };
}
/** The silk laid where one stopped, down the leaf's outer edge. @param {Ctx} ctx @param {number} to how far down */
const ribbon = (ctx, to) => silk(ctx, RECTO.x1 + 1, FRAME.R.y0 + 6, 36, to - FRAME.R.y0);

/**
 * One leaf of a chapter: under its day's heading, or going on from the leaf before.
 * @param {Ctx} ctx
 * @param {{ chapter: Chapter, g: Gathering, i: number, first: boolean, last: boolean, folio: number, part?: [number, number],
 *   find?: string, findIndex?: number, playingPick?: string, stopped?: boolean }} o `i`: which of the gathering's leaves;
 *   `first`: the chapter's own first; `last`: its last; `part`: only what stands between two places on it; `stopped`: the
 *   silk lies here
 * @param {Ctx | null} [photoCtx] @returns {{ hits: PageHit[], photos: boolean }}
 */
export function drawLeaf(ctx, o, photoCtx = null) {
  const { x0, x1 } = RECTO;
  const xm = (x0 + x1) / 2;
  const { chapter } = o;
  const date = dateOf(chapter.day);
  const cut = o.g.leaves[o.i];
  const top = o.first ? AREA.first : AREA.rest;
  const end = top + cut.b - cut.a;
  const [a, b] = o.part ?? [0, PAGE.H];
  /** @type {PageHit[]} */
  const hits = drawHead(ctx, 'T');
  if (o.first) {
    dayHead(ctx, date, TOP + 62);
    const y = TOP + 62 + 26 + RULE + 48;
    const hand = { ...HANDS.body, size: 52 };
    if (chapter.named) {
      // a long title is written smaller before it is cut short
      const w = widthOf(ctx, hand, chapter.title);
      hand.size = Math.max(42, Math.min(52, (52 * (x1 - x0 - 24)) / w));
      ctx.font = fontOf(hand);
      line(ctx, hand, clipText(ctx, chapter.title, x1 - x0 - 20), xm, y, { align: 'center' });
    } else filler(ctx, xm - 150, xm + 150, y - 16, 20);
    hits.push({ kind: 'about', id: chapter.id, x0, y0: TOP - 40, x1, y1: y + 30 });
  } else {
    // what it goes on from
    const y = TOP + 62; // (clear of the hand that points to the desk)
    const day = `${roman(date.getDate())}. day`;
    const w = widthOf(ctx, HANDS.rubric, day);
    ctx.font = fontOf(SUB);
    line(ctx, SUB, clipText(ctx, chapter.named ? chapter.title : runningHead(date), x1 - x0 - w - 60), x0, y);
    line(ctx, HANDS.rubric, day, x1, y, { align: 'right' });
    ruled(ctx, x0, x1, y + 16, 1, 'red', 0.45);
    hits.push({ kind: 'about', id: chapter.id, x0, y0: y - 40, x1, y1: y + 40 });
  }
  for (const c of [ctx, photoCtx]) {
    if (!c) continue;
    c.save();
    c.beginPath();
    c.rect(0, top - 16, PAGE.W, end - top + 28);
    c.clip();
  }
  const r = drawItems(ctx, photoCtx, o.g.lay, {
    y0: top - cut.a,
    clip: [Math.max(top, a - 40), Math.min(end, b + 66)],
    top: Math.max(top, a),
    end: Math.min(end, b),
    leaf: top,
    find: o.find,
    findIndex: o.findIndex,
    playingPick: o.playingPick,
  });
  ctx.restore();
  photoCtx?.restore();
  if (o.last) {
    const y = end + 74;
    if (y < AREA.foot + 10)
      hits.push({ kind: 'carry', id: chapter.id, ...leads(ctx, 'go on with this today', x1, y, 'right') });
    if (y + 400 < AREA.foot) tail(ctx, xm, y + 4);
  }
  folio(ctx, o.folio);
  hits.push({ kind: 'leaf', to: { k: 'days', i: 0 }, x0: xm - 160, y0: FOLIO - 60, x1: xm + 160, y1: FOLIO + 50 });
  if (o.stopped) ribbon(ctx, 760);
  return { hits: [...hits, ...r.hits], photos: r.photos };
}

/** How many, as a book says it. @param {number} n @param {string} one @param {string} many */
const count = (n, one, many) => `${n === 1 ? 'one' : roman(n)} ${n === 1 ? one : many}`;

/**
 * The first leaf: whose book it is, and what is in it.
 * @param {Ctx} ctx
 * @param {{ month: string, chapters: Chapter[], leaves: number, open: boolean, stopped: { day: string, folio: number } | null }} o
 *   `leaves`: how many it has, once they are counted; `open`: the month is not over; `stopped`: where the silk lies
 * @returns {PageHit[]}
 */
export function drawTitle(ctx, { month, chapters, leaves, open, stopped }) {
  const { x0, x1 } = RECTO;
  const xm = (x0 + x1) / 2;
  const m = nameOf(month);
  const hits = drawHead(ctx, 'T');
  headRule(ctx, x0, x1, TOP + 34);
  line(ctx, { ...HANDS.italic, size: 46 }, 'Here begins the book of', xm, TOP + 290, { align: 'center' });
  // the month, as large as its name allows
  const big = { ...HANDS.head, size: 168 };
  big.size = Math.min(168, (168 * (x1 - x0 - 24)) / widthOf(ctx, big, m.name));
  line(ctx, big, m.name, xm, TOP + 300 + big.size * 0.94, { align: 'center' });
  let y = TOP + 300 + big.size * 0.94 + 92;
  const year = { ...HANDS.head, size: 54, ink: 'blue' };
  const w = widthOf(ctx, year, m.roman) / 2 + 34;
  line(ctx, year, m.roman, xm, y, { align: 'center' });
  filler(ctx, x0 + 6, xm - w, y - 17, 26, 1);
  filler(ctx, xm + w, x1 - 6, y - 17, 26, 1);
  y += 64;
  stamp(ctx, `kl${m.n}`, xm - 138, y, 276);
  y += 232;
  const days = new Set(chapters.map((c) => c.day)).size;
  const words =
    `herein ${chapters.length === 1 ? 'is' : 'are'} written ${count(chapters.length, 'conversation', 'conversations')}, ` +
    `of ${count(days, 'day', 'days')}` +
    (leaves ? `, on ${count(leaves, 'leaf', 'leaves')}.` : '.') +
    (open ? ` ${m.name} is not over: its next days are bound in as they end.` : '');
  const p = setPara(ctx, [{ text: words.slice(1), hand: { ...HANDS.body, size: 50 } }], x0 + 40, x1 - 40, {
    lead: 62,
    full: true,
    drop: { letter: 'H', ground: m.n % 2 ? 'blue' : 'rose', lines: 3 },
  });
  drawPara(ctx, p, y);
  y += p.height + 60;
  hits.push({ kind: 'leaf', to: { k: 'days', i: 0 }, ...leads(ctx, 'the calendar of its days', x0 + 40, y) });
  if (stopped) {
    const at = `the ${roman(dateOf(stopped.day).getDate())}. day${stopped.folio ? `, leaf ${roman(stopped.folio)}` : ''}`;
    const ry = Math.min(y, 1560);
    ribbon(ctx, ry + 40);
    line(ctx, SUB, 'where you stopped', x1 - 26, ry - 48, { align: 'right' });
    const h = leads(ctx, at, x1 - 26, ry, 'right');
    hits.push({ kind: 'leaf', to: { k: 'stopped' }, ...h, y0: h.y0 - 50, x1: x1 + 50 });
  }
  if (y + 440 < FRAME.R.y1) tail(ctx, xm, Math.max(y + 20, FRAME.R.y1 - 520));
  return hits;
}

/** The rows of a month's calendar: every day it has, blank where nothing was said, cut into leaves.
 * @param {string} month @param {Chapter[]} chapters @param {string} [until] the last day there is yet (`YYYY-MM-DD`)
 * @returns {{ n: number, letter: string, chapter: Chapter | null }[][]} */
export function calendarOf(month, chapters, until = '9') {
  const { year, n: m } = nameOf(month);
  /** @type {{ n: number, letter: string, chapter: Chapter | null }[]} */
  const rows = [];
  for (let n = 1; n <= new Date(year, m, 0).getDate(); n++) {
    const day = `${month}-${String(n).padStart(2, '0')}`;
    if (day > until) break;
    const letter = sundayLetter(new Date(year, m - 1, n, 12));
    const mine = chapters.filter((c) => c.day === day);
    if (!mine.length) rows.push({ n, letter, chapter: null });
    for (const [i, chapter] of mine.entries()) rows.push({ n: i ? 0 : n, letter: i ? '' : letter, chapter });
  }
  return Array.from({ length: Math.max(1, Math.ceil(rows.length / PER_LEAF)) }, (_, i) =>
    rows.slice(i * PER_LEAF, (i + 1) * PER_LEAF),
  );
}
const ROW = 90;
const PER_LEAF = 16;

/**
 * A leaf of the calendar.
 * @param {Ctx} ctx
 * @param {{ month: string, rows: ReturnType<typeof calendarOf>[number], i: number, folioOf: (c: Chapter) => number,
 *   stopped?: string }} o `i`: which of its leaves; `folioOf`: the number of the leaf a chapter begins on, or 0;
 *   `stopped`: the conversation the silk lies in
 * @returns {PageHit[]}
 */
export function drawDays(ctx, { month, rows, i, folioOf, stopped = '' }) {
  const { x0, x1 } = RECTO;
  const m = nameOf(month);
  const hits = drawHead(ctx, 'T');
  let y = TOP + 70;
  stamp(ctx, `kl${m.n}`, x0 - 8, y - 54, 276);
  const head = { ...HANDS.head, size: 70, ink: i % 2 ? 'blue' : 'red' };
  line(ctx, head, m.name, x0 + 292, y + 28);
  const xe = x0 + 292 + widthOf(ctx, head, m.name) + 30;
  if (x1 - xe > 60) filler(ctx, xe, x1 - 6, y + 8, 24, i % 2);
  y += 148;
  const from = y;
  const title = { ...HANDS.body, size: 45 };
  const num = { ...HANDS.rubric, size: 28 };
  for (const r of rows) {
    if (r.n) {
      line(ctx, { ...HANDS.red, size: 56, ink: r.chapter ? 'red' : 'pencil' }, String(r.n), x0 + 66, y, {
        align: 'right',
      });
      if (r.letter !== 'A' || !stamp(ctx, 'sunday', x0 + 84, y - 36, 46))
        line(ctx, { ...HANDS.rubric, size: 38, ink: r.chapter ? 'blue' : 'pencil' }, r.letter, x0 + 106, y, {
          align: 'center',
        });
    }
    const c = r.chapter;
    if (c) {
      const f = folioOf(c);
      const w = f ? widthOf(ctx, num, roman(f)) + 26 : 0;
      ctx.font = fontOf(title);
      line(ctx, title, clipText(ctx, c.title, x1 - x0 - 158 - w), x0 + 158, y);
      if (f) line(ctx, num, roman(f), x1, y, { align: 'right' });
      if (c.note) {
        ctx.font = fontOf(SUB);
        line(ctx, { ...SUB, size: 32 }, clipText(ctx, c.note, x1 - x0 - 168), x0 + 158, y + 34);
      }
      if (c.id === stopped) silk(ctx, x1 + 1, y - 46, 36, 78);
      hits.push({ kind: 'chapter', id: c.id, x0: x0 - 20, y0: y - 50, x1: x1 + 40, y1: y + ROW - 50 });
    }
    y += ROW;
  }
  for (const x of [x0 + 76, x0 + 136, x0 + 142]) {
    ctx.fillStyle = css(INKS.red.dense, 0.42);
    ctx.fillRect(x, from - 54, 1.4, y - from - ROW + 80);
  }
  if (y + 380 < FRAME.R.y1) tail(ctx, (x0 + x1) / 2, y + 20);
  return hits;
}

/** The last leaf: the month closed, and the books on either side of it.
 * @param {Ctx} ctx @param {{ month: string, chapters: Chapter[], open: boolean, before: string, after: string }} o
 *   `before`, `after`: the months next to it that have a book, or '' @returns {PageHit[]} */
export function drawEnd(ctx, { month, chapters, open, before, after }) {
  const { x0, x1 } = RECTO;
  const xm = (x0 + x1) / 2;
  const m = nameOf(month);
  const hits = drawHead(ctx, 'T');
  let y = TOP + 330;
  headRule(ctx, x0, x1, y - 260);
  const last = chapters[chapters.length - 1];
  const words = open
    ? ` far is ${m.name} written${last ? `, to its ${roman(dateOf(last.day).getDate())}. day` : ''}. Each day is bound in here once it is over.`
    : ` ends the book of ${m.name}, in the year ${m.roman}.`;
  const p = setPara(
    ctx,
    [{ text: open ? `o${words}` : `ere${words}`, hand: { ...HANDS.body, size: 56 } }],
    x0 + 40,
    x1 - 40,
    {
      lead: 72,
      full: true,
      drop: { letter: open ? 'S' : 'H', ground: m.n % 2 ? 'rose' : 'blue', lines: 3 },
    },
  );
  drawPara(ctx, p, y);
  y += p.height + 70;
  for (const [to, words_] of /** @type {[string, string][]} */ ([
    [after, 'the book of'],
    [before, 'the book of'],
  ])) {
    if (!to) continue;
    const n = nameOf(to);
    const say = `${words_} ${n.name}${n.year === m.year ? '' : ` ${n.year}`}`;
    hits.push({
      kind: 'volume',
      month: to,
      ...leads(ctx, to === after ? `${say}, the next` : `${say}, before it`, xm, y, 'center'),
    });
    y += 104;
  }
  if (open) {
    hits.push({ kind: 'go', to: 'R', ...leads(ctx, 'today', xm, y, 'center') });
    y += 104;
  }
  tail(ctx, xm, y + 10);
  return hits;
}
