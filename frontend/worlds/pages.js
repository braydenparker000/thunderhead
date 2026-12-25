// @ts-check
// The open book's pages, laid out. Every page has the painted border the vellum came with, and four silk ribbons at its
// head that go to the others: Today, Briefing, Past days, Search.
//   the right-hand page   today's conversation: each question a heading in the owner's hand, its answer under it in the
//                         book's, begun with a gilded letter; at the foot, a painted bar and the line one writes on,
//                         with a clip to tip things in and one wax seal (it sends; empty, it listens; at work, it stops)
//   the left-hand page    the day's Briefing
//   under the leaf        Past days: a calendar as a book of hours has one, a month under its gilded KL, and the search
// What a page holds may be longer than the page: it is a roll, laid out whole when it changes, and written a stretch at a time
// (bookview.js, which keeps the stretches and moves them). A roll's own measure begins where its words do, at its top.
// Page units (pu) throughout: 1120 across, 2080 down (book.js draws).

import {
  blot,
  clipText,
  css,
  DAYS,
  dayLine,
  diples,
  drawBlock,
  drawCodeBox,
  drawFileSlip,
  drawPara,
  drawPhotoPlate,
  drawPill,
  drawVoiceMemo,
  FRAME,
  filler,
  fmtDur,
  fmtSize,
  fontOf,
  goldDot,
  HANDS,
  hasSky,
  headRule,
  INKS,
  LEAD,
  layoutAttachments,
  layoutBlock,
  layoutCode,
  line,
  MONTHS,
  RECTO,
  RULE,
  roman,
  ruled,
  runningHead,
  seal,
  setPara,
  sky,
  stamp,
  VERSO,
  widthOf,
  wrapPills,
} from './book.js';

/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').Hand} Hand */
/** @typedef {import('./book.js').Para} Para */
/** @typedef {import('./book.js').PageHit} PageHit */
/** @typedef {import('./book.js').BookLine} BookLine */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
/** @typedef {CanvasRenderingContext2D} Ctx */

/** Whether a point (pu) is inside a place on a page. @param {{ x: number, y: number }} p
 * @param {{ x0: number, x1: number, y0: number, y1: number }} r */
export const inside = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

/** Words begin under the ribbons, and end over the line one writes on. */
export const TOP = 208;
export const FOOT = FRAME.R.y1 - 8;
/** The hand of the notes that lead elsewhere. */
export const NOTE = { ...HANDS.red, size: 38 };

// ---------------------------------------------------------------- the ribbons at a page's head

/** @type {{ go: 'R' | 'L' | 'T' | 'S', name: string, ink: string }[]} */
export const RIBBONS = [
  { go: 'R', name: 'Today', ink: 'red' },
  { go: 'L', name: 'Briefing', ink: 'blue' },
  { go: 'T', name: 'Past days', ink: 'sepia' },
  { go: 'S', name: 'Search', ink: 'red' },
];
const RIBBON = { w: 168, gap: 8, y0: 97 };

/**
 * The head of a page: the way back to the desk, and the ribbons.
 * @param {Ctx} ctx @param {'R' | 'L' | 'T' | 'S'} at the page's own ribbon @returns {PageHit[]}
 */
export function drawHead(ctx, at) {
  const m = at === 'L' ? VERSO : RECTO;
  stamp(ctx, 'hand', m.x0 - 14, 100, 104);
  line(ctx, { ...NOTE, size: 34 }, 'desk', m.x0 + 34, 188, { align: 'center' });
  /** @type {PageHit[]} */
  const hits = [{ kind: 'go', to: 'desk', x0: m.x0 - 72, y0: 0, x1: m.x0 + 100, y1: 214 }];
  const x = m.x1 - RIBBONS.length * RIBBON.w - (RIBBONS.length - 1) * RIBBON.gap;
  for (const [i, r] of RIBBONS.entries()) {
    const rx = x + i * (RIBBON.w + RIBBON.gap);
    // each hangs from the bar at the page's head, its name worked in gold thread; the page's own hangs longer
    if (!stamp(ctx, `silk-${r.go}${+(r.go === at)}`, rx - 16, RIBBON.y0, RIBBON.w + 32))
      line(ctx, { ...NOTE, ink: r.ink }, r.name, rx + RIBBON.w / 2, 150, { align: 'center' });
    hits.push({ kind: 'go', to: r.go, x0: rx - 4, y0: 0, x1: rx + RIBBON.w + 4, y1: 220 });
  }
  return hits;
}

/**
 * What is written on a page, longer than it perhaps. `top`: where on the page it begins; `height`: how far down one reads in it;
 * `ink`: how far down anything stands; `draw` writes what stands between two places in it, on a canvas in its own measure (its
 * photographs on another, if there is one), and says what can be touched there, whether there are photographs, and which
 * months one has come to whose days are not here. `marks`: what it is made of, from the top down, by a word for each that is
 * another once it looks otherwise: what stays need not be written again.
 * @typedef {{ top: number, height: number, ink: number, marks?: { y: number, key: string }[],
 *   itemTops?: { index: number, y: number, height: number }[], waits?: { y: number, start: number }[],
 *   fresh?: { y: number, height: number, start: number } | null,
 *   draw: (ctx: Ctx, photoCtx: Ctx | null, a: number, b: number) => { hits: PageHit[], photos?: boolean, wants?: string[] } }} Roll
 */
/** The baselines whose letters reach into a stretch. @param {number} a @param {number} b @returns {[number, number]} */
const reach = (a, b) => [a - 40, b + 66];

// ---------------------------------------------------------------- the conversation

/** A line's words in the book's hand, or another: stressed ones in red, code in its own.
 * @param {BookLine['runs']} runs @param {Hand} base @returns {{ text: string, hand: Hand, glue?: boolean }[]} */
const inHand = (runs, base) =>
  runs.map((r, i) => ({
    text: r.t,
    hand: r.c ? { ...HANDS.mono, size: base.size * 0.62 } : r.b ? { ...base, ink: 'red', bold: true } : base,
    glue: i > 0 && !/^\s/.test(r.t) && !/\s$/.test(runs[i - 1].t),
  }));
export const SUB = { ...HANDS.italic, size: 36 };

/** @typedef {{ para: Para, dy: number, mark?: { n?: string, x: number, bar?: boolean } }} SetLine */
/**
 * Lays the conversation out from its first baseline, 0: each item's own, with all that hangs under it.
 * @param {Ctx} ctx @param {Item[]} items
 */
export function layoutChat(ctx, items) {
  const { x0, x1 } = RECTO;
  /** @typedef {ReturnType<typeof wrapPills>['pills']} Pills */
  /** @type {{ item: Item, index: number, y: number, paras: SetLine[],
   *   att?: ReturnType<typeof layoutAttachments>, attY?: number,
   *   codes?: { box: ReturnType<typeof layoutCode>, dy: number }[],
   *   blocks?: { box: ReturnType<typeof layoutBlock>, dy: number }[],
   *   picks?: { pills: Pills, dy: number }, cites?: { pills: Pills, dy: number }, follows?: { pills: Pills, dy: number },
   *   chip?: { w: number, h: number, label: string, dy: number }, usingDy?: number,
   *   whyPara?: { para: Para, dy: number }, workParas?: { title?: Para, note?: Para, using?: Para },
   *   height: number }[]} */
  const at = [];
  let y = 0;
  let replies = 0;
  let last = 0;
  for (const [index, it] of items.entries()) {
    if (it.kind === 'rubric') {
      at.push({ item: it, index, y, paras: [], height: 44 });
      last = y;
      y += 64;
    } else if (it.kind === 'ask') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0, x1) : undefined;
      const attY = topY - 36;
      if (att) y += att.height + 8;
      /** @type {SetLine[]} */
      const paras = [];
      const lines = it.text
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean);
      let dy = y - topY;
      for (const [i, text] of lines.entries()) {
        const para = setPara(ctx, [{ text, hand: HANDS.asker }], x0, x1, { lead: 60 });
        paras.push({ para, dy });
        last = topY + dy + (para.lines - 1) * 60;
        dy += para.lines * 60 + (i < lines.length - 1 ? 4 : 0);
      }
      if (!lines.length) last = topY + (att?.height ?? 0) - 40;
      y = topY + dy;
      const sub = it.why || (it.state === 'queued' ? 'Waiting for signal…' : '');
      /** @type {{ para: Para, dy: number } | undefined} */
      let whyPara;
      if (sub) {
        const wp = setPara(ctx, [{ text: sub, hand: SUB }], x0, x1, { lead: 42 });
        whyPara = { para: wp, dy: y - topY - 8 };
        last = topY + whyPara.dy + wp.height - 42;
        y += wp.height;
      }
      y += 16;
      at.push({ item: it, index, y: topY, paras, att, attY, whyPara, height: y - topY });
    } else if (it.kind === 'note') {
      const topY = y;
      let dy = it.night ? 40 : 0;
      /** @type {SetLine[]} */
      const paras = [];
      for (const text of it.text.split(/\n+/).filter(Boolean)) {
        const para = setPara(ctx, [{ text, hand: it.news ? HANDS.body : HANDS.red }], x0 + 34, x1, { lead: 49, full: true });
        paras.push({ para, dy, mark: { x: x0 + 10 } });
        dy += para.lines * 49 + 4;
      }
      const action = it.retryId || it.undoId || it.settings || it.news;
      last = topY + dy - 49 + (action ? 86 : 0);
      y = topY + dy + (action ? 86 : 0) + 24;
      at.push({ item: it, index, y: topY, paras, height: y - topY });
    } else if (it.kind === 'reply') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0, x1) : undefined;
      const attY = topY - 36;
      if (att) y += att.height + 8;
      /** @type {BookLine[]} */
      const lines = it.lines?.length
        ? it.lines
        : it.text
            .split(/\n+/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t) => ({ k: 'p', runs: [{ t }] }));
      const ground = replies++ % 2 ? 'blue' : 'rose';
      /** @type {SetLine[]} */
      const paras = [];
      let dy = y - topY;
      for (const [i, ln] of lines.entries()) {
        const next = lines[i + 1];
        const item = ln.k === 'li';
        const left = item ? x0 + 46 : ln.k === 'q' ? x0 + 40 : x0;
        const base = ln.k === 'h' ? { ...HANDS.strong, size: 50 } : ln.k === 'q' ? { ...HANDS.italic, size: 42 } : HANDS.body;
        let runs = ln.runs;
        /** @type {{ letter: string, ground: 'blue' | 'rose', lines: number } | undefined} */
        let drop;
        const t0 = runs[0]?.t ?? '';
        const letter = t0.slice(0, 1).toUpperCase();
        if (i === 0 && ln.k === 'p' && /^[A-Z]$/.test(letter) && !runs[0].c) {
          drop = { letter, ground, lines: 2 };
          runs = [{ ...runs[0], t: t0.slice(1) || ' ' }, ...runs.slice(1)];
        }
        const para = setPara(ctx, inHand(runs, base), left, x1, {
          drop,
          lead: ln.k === 'q' ? 50 : LEAD,
          full: ln.k !== 'h',
        });
        const mark = item ? { n: ln.n, x: x0 + 16 } : ln.k === 'q' ? { x: x0 + 8, bar: true } : undefined;
        paras.push({ para, dy, mark });
        dy += para.height + (item && next?.k === 'li' ? 4 : 16);
      }
      dy -= 16;
      let end = topY + dy;
      // what hangs under the words
      /** @type {Partial<(typeof at)[number]>} */
      const under = {};
      let ey = dy - 14;
      const pill = (/** @type {{ label: string, data: any }[]} */ list, gap = 0) => {
        const wp = wrapPills(ctx, list, x0, x1, { ...HANDS.body, size: 38, ink: 'red' });
        const r = { pills: wp.pills, dy: ey + gap };
        ey += gap + wp.height + 18;
        return r;
      };
      if (it.codeBlocks?.length)
        under.codes = it.codeBlocks.slice(0, 4).map((cb) => {
          const c = { box: layoutCode(ctx, cb, x0, x1), dy: ey };
          ey += c.box.h + 18;
          return c;
        });
      const picks = it.picks?.slice(0, 4) ?? [];
      if (picks.length)
        under.picks = pill(
          picks.map((data, i) => ({ label: picks.length > 1 ? `▶ Preview ${i + 1}` : '▶ Preview', data })),
        );
      if (it.blocks?.length)
        under.blocks = it.blocks.slice(0, 4).map((b) => {
          const c = { box: layoutBlock(ctx, b, x0, x1), dy: ey + 10 };
          ey += c.box.h + 34;
          return c;
        });
      if (it.cites?.length)
        under.cites = pill(
          it.cites.slice(0, 5).map((c) => ({ label: `§ ${c.label}`, data: c })),
          40,
        );
      if (it.chip?.label) {
        const label = `${it.chip.label} →`;
        under.chip = {
          w: Math.min(x1 - x0, Math.ceil(widthOf(ctx, { ...HANDS.body, size: 38 }, label) + 88)),
          h: 70,
          label,
          dy: ey,
        };
        ey += 88;
      }
      if (it.followups?.length)
        under.follows = pill(it.followups.slice(0, 4).map((f) => ({ label: f.label, data: f })));
      if (it.using?.length) {
        under.usingDy = ey + 30;
        ey += 56;
      }
      if (ey > dy - 14) end = Math.max(end, topY + ey + 26);
      last = end - LEAD;
      y = end + 34;
      at.push({ item: it, index, y: topY, paras, att, attY, ...under, height: y - topY });
    } else {
      // at work
      const topY = y;
      /** @type {{ title?: Para, note?: Para, using?: Para }} */
      const workParas = {};
      let dy = 0;
      const say = (/** @type {string} */ text, /** @type {Hand} */ hand, /** @type {number} */ lead) => {
        const p = setPara(ctx, [{ text, hand }], x0 + 92, x1, { lead });
        dy += p.height;
        return p;
      };
      if (it.title) workParas.title = say(it.title, HANDS.red, 48);
      if (it.note) workParas.note = say(it.note, SUB, 42);
      const names = (it.using ?? [])
        .slice(0, 3)
        .map((u) => u.label)
        .filter(Boolean)
        .join(' · ');
      if (names) workParas.using = say(names, { ...HANDS.mono, size: 22 }, 32);
      const h = Math.max(76, dy + 20);
      at.push({ item: it, index, y: topY, paras: [], workParas, height: h });
      last = topY + h - 40;
      y = topY + h + 8;
    }
  }
  return { at, height: Math.max(0, last) };
}

/** The penwork a page is closed with, hanging from a point. @param {Ctx} ctx @param {number} x @param {number} y */
export const tail = (ctx, x, y) => stamp(ctx, 'tail', x - 77, y, 168);

/** The day's heading: what day it is, and penwork under it. @param {Ctx} ctx @param {Date} date @param {number} y */
export function dayHead(ctx, date, y) {
  const { x0, x1 } = RECTO;
  line(ctx, HANDS.head, runningHead(date), (x0 + x1) / 2, y, { align: 'center' });
  headRule(ctx, x0, x1, y + 26);
}

/**
 * Writes a conversation that is laid out, its first line at `y0`, as far as it falls between two baselines (`clip`);
 * the photographs go into `photoCtx`. What can be touched is cut at `top` and `end`.
 * @param {Ctx} ctx @param {Ctx | null} photoCtx @param {ReturnType<typeof layoutChat>} lay
 * @param {{ y0: number, clip: [number, number], top: number, end: number, find?: string, findIndex?: number,
 *   playingPick?: string, leaf?: number }} page `leaf`: where a leaf of a bound book begins, which this is a part of
 */
export function drawItems(ctx, photoCtx, lay, page) {
  const { x0, x1 } = RECTO;
  const { y0, clip, top, end, leaf } = page;
  /** @type {PageHit[]} */
  const actions = [];
  /** @type {PageHit[]} */
  const replies = [];
  const seen = (/** @type {number} */ y, /** @type {number} */ h) => y < clip[1] && y + h > clip[0];
  const hit = (/** @type {any} */ h) => {
    if (h.y1 > top && h.y0 < end) actions.push({ ...h, y0: Math.max(top, h.y0), y1: Math.min(end, h.y1) });
  };
  let photos = false;
  const query = (page.find ?? '').trim().toLowerCase();
  for (const e of lay.at) {
    const { item, index, y, paras, height } = e;
    const yb = y0 + y;
    if (!seen(yb - 110, height + 160)) continue;
    if (query && item.kind !== 'rubric' && item.kind !== 'thinking') {
      const hay = ((item.kind === 'reply' ? item.rawBody : '') || item.text || '').toLowerCase();
      if (hay.includes(query)) {
        const on = page.findIndex === index;
        ctx.fillStyle = on ? 'rgba(208,158,52,.34)' : 'rgba(208,158,52,.15)';
        ctx.fillRect(x0 - 16, yb - 46, x1 - x0 + 32, height);
      }
    }
    if (item.kind === 'rubric') {
      const w = widthOf(ctx, HANDS.rubric, item.text);
      line(ctx, HANDS.rubric, item.text, x0, yb);
      ruled(ctx, x0 + w + 18, x1, yb - 9, 1.1, 'red', 0.55);
      goldDot(ctx, x1, yb - 9, 8);
      continue;
    }
    if (item.kind === 'thinking') {
      let wy = yb;
      for (const p of [e.workParas?.title, e.workParas?.note, e.workParas?.using]) {
        if (!p) continue;
        drawPara(ctx, p, wy, { clip });
        wy += p.height;
      }
      continue;
    }
    if (e.att && e.attY !== undefined) {
      for (const box of e.att.boxes) {
        const by = y0 + e.attY + box.y;
        if (!seen(by, box.h)) continue;
        const r = { id: box.att.id, x0: box.x, y0: by, x1: box.x + box.w, y1: by + box.h };
        if (box.kind === 'photo') {
          photos = true;
          drawPhotoPlate(photoCtx ?? ctx, box.att, box.x, by, box.w, box.h);
          hit({ kind: 'photo', att: box.att, ...r });
        } else if (box.kind === 'file') {
          drawFileSlip(ctx, box.att, box.x, by, box.w, box.h);
          hit({ kind: 'file', name: box.att.name, ...r });
        } else {
          drawVoiceMemo(ctx, box.att, box.x, by, box.w, box.h);
          hit({ kind: 'memo', att: box.att, ...r });
          if (box.transcript) drawPara(ctx, box.transcript, by + box.h + 46, { clip });
        }
      }
    }
    if (item.kind === 'note' && item.night) line(ctx, SUB, '☾ Overnight', x0, yb);
    let bottom = yb;
    for (const p of paras) {
      const py = yb + p.dy;
      if (py - 60 > clip[1]) break; // (on a leaf of a book: it begins on the next one, its letter with it)
      if (leaf !== undefined && py > clip[1]) break;
      if (p.mark && seen(py - 40, 60)) {
        if (p.mark.bar) diples(ctx, p.para, p.mark.x, py);
        else if (p.mark.n) line(ctx, { ...HANDS.red, size: 42 }, p.mark.n, x0 + 34, py, { align: 'right' });
        else goldDot(ctx, p.mark.x, py - 13, 10);
      }
      // the letter's own penwork, down the margin of what it begins
      if (p.para.cap && height > 220 && !(py < (leaf ?? py)))
        stamp(ctx, p.para.cap.ground === 'blue' ? 'spray-r' : 'spray-b', x0 - 39, py - 34, 34);
      drawPara(ctx, p.para, py, { clip });
      bottom = Math.max(bottom, py + p.para.height);
    }
    if (item.kind === 'ask') {
      // a short last line is closed with a painted bar
      const p = paras[paras.length - 1];
      const words = p?.para.words.filter((w) => w.line === p.para.lines - 1) ?? [];
      const w = words.reduce((/** @type {typeof words[0] | undefined} */ a, b) => (a && a.x + a.w > b.x + b.w ? a : b), undefined);
      const ly = p ? yb + p.dy + (p.para.lines - 1) * 60 : 0;
      if (w && x1 - (w.x + w.w) > 110 && seen(ly - 40, 50)) filler(ctx, w.x + w.w + 30, x1 - 6, ly - 15, 21, index % 2);
      if (e.whyPara) drawPara(ctx, e.whyPara.para, yb + e.whyPara.dy, { clip });
      continue;
    }
    if (item.kind === 'note') {
      const act = item.retryId
        ? { kind: 'retry', id: item.retryId, label: 'Send again' }
        : item.undoId
          ? { kind: 'undo', id: item.undoId, label: 'Undo' }
          : item.settings === 'mind'
            ? { kind: 'mind-settings', label: 'How I talk' }
            : item.news
              ? { kind: 'got', label: 'Got it' }
              : null;
      if (act) {
        const w = widthOf(ctx, { ...HANDS.body, size: 38 }, act.label) + 88;
        const by = bottom - 30;
        drawPill(ctx, x0 + 34, by, w, 70, act.label, 'red');
        hit({ ...act, x0: x0 + 20, y0: by - 14, x1: x0 + 48 + w, y1: by + 80 });
      }
      continue;
    }
    /** @param {{ pills: ReturnType<typeof wrapPills>['pills'], dy: number } | undefined} g
     * @param {(data: any) => any} what
     * @param {(data: any) => { ink?: 'red' | 'sepia', label?: string }} [how] */
    const pills = (g, what, how = () => ({ ink: 'red' })) => {
      for (const pl of g?.pills ?? []) {
        const py = yb + (g?.dy ?? 0) + pl.y;
        if (!seen(py, pl.h)) continue;
        const o = how(pl.data);
        drawPill(ctx, pl.x, py, pl.w, pl.h, o.label ?? pl.label, o.ink);
        hit({ ...what(pl.data), x0: pl.x - 5, y0: py - 7, x1: pl.x + pl.w + 5, y1: py + pl.h + 7 });
      }
    };
    for (const c of e.codes ?? []) if (seen(yb + c.dy, c.box.h)) drawCodeBox(ctx, c.box, yb + c.dy, actions);
    pills(
      e.picks,
      (id) => ({ kind: 'pick', id }),
      (id) => ({ ink: 'red', ...(page.playingPick === id ? { label: '■ Stop' } : {}) }),
    );
    for (const b of e.blocks ?? [])
      if (seen(yb + b.dy, b.box.h)) drawBlock(ctx, b.box, x0, x1, yb + b.dy, clip, actions);
    if (e.cites) line(ctx, SUB, 'Where to study', x0, yb + e.cites.dy - 14);
    pills(
      e.cites,
      (c) => ({ kind: 'cite', ref: c.ref, label: c.label }),
    );
    if (e.chip && item.chip) {
      const cy = yb + e.chip.dy;
      drawPill(ctx, x0, cy, e.chip.w, e.chip.h, e.chip.label, 'red');
      hit({ kind: 'chip', chip: item.chip, x0, y0: cy - 7, x1: x0 + e.chip.w, y1: cy + e.chip.h + 7 });
    }
    pills(
      e.follows,
      (f) => ({ kind: 'followup', text: f.label, replyId: item.id ?? '' }),
      (f) => ({ ink: f.choice ? 'red' : 'sepia' }),
    );
    if (e.usingDy !== undefined && item.using?.length) {
      const uy = yb + e.usingDy;
      const text = `How I got this · ${item.using.length}`;
      line(ctx, SUB, text, x0, uy);
      ruled(ctx, x0, x0 + widthOf(ctx, SUB, text), uy + 9, 1, 'sepia', 0.5);
      hit({ kind: 'using', using: item.using, x0: x0 - 10, y0: uy - 54, x1: x0 + 360, y1: uy + 34 });
    }
    if (item.id && (item.rawBody || item.text))
      replies.push({
        kind: 'reply',
        id: item.id,
        rawBody: item.rawBody || item.text,
        ...(item.using?.length ? { using: item.using } : {}),
        x0,
        y0: Math.max(top, yb - 44),
        x1,
        y1: Math.min(end, bottom),
      });
  }
  return { hits: [...actions, ...replies], photos };
}

const OPENING = 'rite at the foot of the page, or hold the seal and speak. The answer is written here, and kept.';
/** From the top of the day's heading to the first line's foot. */
const HEAD = 82 + RULE + 56;
/** All that decides how a turn of the conversation looks. @param {Item} it */
const looks = (it) =>
  JSON.stringify(it, (k, v) =>
    k === 'img' ? Boolean(v) : k === 'start' ? undefined : k === 'playFrac' ? Math.round(v * 90) : v,
  );

/**
 * The conversation, from the day's head down.
 * @param {Ctx} ctx
 * @param {{ date: Date, items: Item[], otr?: boolean, status?: { kind: string, text: string } | null, find?: string,
 *   findIndex?: number, playingPick?: string, empty?: boolean }} page
 * @returns {Roll}
 */
export function chatRoll(ctx, page) {
  const { x0, x1 } = RECTO;
  const lay = layoutChat(ctx, page.items);
  const opening =
    page.empty && !page.otr
      ? setPara(ctx, [{ text: OPENING, hand: { ...HANDS.body, size: 56 } }], x0, x1, {
          lead: 72,
          drop: { letter: 'W', ground: 'blue', lines: 3 },
        })
      : null;
  const marked = `${page.find ?? ''}|${page.findIndex ?? ''}|${page.playingPick ?? ''}|`;
  const last = lay.at[lay.at.length - 1];
  return {
    top: TOP + (page.otr || page.status ? 62 : 0),
    height: HEAD + lay.height + 40,
    ink: opening ? HEAD + opening.height + 500 : HEAD + (last ? last.y + last.height : 0) + 20,
    itemTops: lay.at.map((e) => ({ index: e.index, y: HEAD + e.y - 70, height: e.height })),
    marks: [
      { y: 0, key: `${runningHead(page.date)}${Boolean(opening)}` },
      ...lay.at.map((e) => ({ y: HEAD + e.y, key: marked + looks(e.item) })),
      { y: HEAD + lay.height, key: '' },
    ],
    waits: lay.at.flatMap((e) => (e.item.kind === 'thinking' ? [{ y: HEAD + e.y, start: e.item.start ?? 0 }] : [])),
    fresh: last?.item.kind === 'reply' && last.item.start ? { y: HEAD + last.y - 44, height: last.height + 20, start: last.item.start } : null,
    draw(on, photoCtx, a, b) {
      if (a < HEAD) dayHead(on, page.date, 62);
      if (opening) {
        drawPara(on, opening, HEAD + 26);
        tail(on, (x0 + x1) / 2, HEAD + opening.height + 40);
      }
      return drawItems(on, photoCtx, lay, { ...page, y0: HEAD, clip: reach(a, b), top: a, end: b });
    },
  };
}

/** Off the record, or word of what is wrong: a line under the ribbons that stays.
 * @param {Ctx} ctx @param {{ otr?: boolean, status?: { kind: string, text: string } | null }} page @returns {PageHit[]} */
export function drawNotice(ctx, page) {
  if (!page.otr && !page.status) return [];
  const { x0, x1 } = RECTO;
  const text = page.otr ? 'Off the record: gone in seven days' : (page.status?.text ?? '');
  const act = page.otr ? 'end' : page.status?.kind === 'quiet' ? 'end now' : '';
  const y = TOP + 44;
  const w = act ? widthOf(ctx, NOTE, act) : 0;
  ctx.font = fontOf(SUB);
  line(ctx, SUB, clipText(ctx, text, x1 - x0 - w - 40), x0, y);
  if (act) {
    line(ctx, NOTE, act, x1, y, { align: 'right' });
    ruled(ctx, x1 - w, x1, y + 8, 1.2, 'red', 0.7);
  }
  ruled(ctx, x0, x1, y + 24, 1, 'red', 0.45);
  const r = { x0, y0: y - 44, x1, y1: y + 30 };
  return [page.otr ? { kind: 'otr-end', ...r } : { kind: 'status', kindName: page.status?.kind ?? '', ...r }];
}

// ---------------------------------------------------------------- the foot, where one writes

const WRITE = { x: RECTO.x0 + 88, last: RECTO.x1 - 134, lead: 60, most: 5 };
/** The wax seal: its middle from the foot of the page's frame. */
const SEAL = { x: RECTO.x1 - 56, up: 74, r: 60 };

/** The draft's lines: broken where they fill the page's width, the last two kept clear of the seal; the last few are
 * shown. @param {Ctx} ctx @param {string} draft */
export function layoutDraftLines(ctx, draft) {
  ctx.font = fontOf(HANDS.asker);
  const fits = (/** @type {string} */ s, /** @type {number} */ w) => ctx.measureText(s).width * 1.03 <= w;
  /** @param {number} total how many lines there may be @returns {{ text: string, start: number }[]} */
  const set = (total) => {
    const out = [];
    let pos = 0;
    for (const part of draft.split('\n')) {
      const to = pos + part.length;
      let at = pos;
      do {
        const w = (out.length >= total - 2 ? WRITE.last : RECTO.x1) - WRITE.x;
        let end = at;
        let space = -1;
        while (end < to && (end === at || fits(draft.slice(at, end + 1), w))) {
          if (draft[end] === ' ') space = end;
          end++;
        }
        if (end < to && space > at) end = space;
        out.push({ text: draft.slice(at, end), start: at });
        at = end < to && draft[end] === ' ' ? end + 1 : end;
      } while (at < to);
      pos = to + 1;
    }
    return out;
  };
  // (asked for at every key and every blink: the last answer is kept, by the words and the hand's own width)
  const key = `${ctx.measureText('The hours').width}|${draft}`;
  if (key === lined.key) return lined.out;
  let total = set(Infinity).length;
  let out = set(total);
  while (out.length > total) out = set(++total);
  lined = { key, out: out.slice(-WRITE.most) };
  return lined.out;
}
let lined = { key: '', out: /** @type {{ text: string, start: number }[]} */ ([]) };

/**
 * What the foot of the page holds now, and where: the bar over it, what is tipped in, a quotation, a hint, the lines.
 * `foot`: how far down the page can be seen (a keyboard covers the rest).
 * @param {Ctx} ctx @param {{ draft?: string, pending?: number, about?: string, hint?: string, foot?: number }} o
 */
export function panelOf(ctx, { draft = '', pending = 0, about = '', hint = '', foot = FOOT }) {
  const lines = layoutDraftLines(ctx, draft);
  const base = foot - 58;
  const first = base - (lines.length - 1) * WRITE.lead;
  let y = first - 68;
  const at = { hint: 0, about: 0, pending: 0 };
  if (hint) {
    at.hint = y + 14;
    y -= 40;
  }
  if (about) {
    at.about = y - 34;
    y -= 60;
  }
  if (pending) {
    at.pending = y - 116;
    y -= 132;
  }
  return { ...at, foot, base, lines: lines.map((l, i) => ({ ...l, y: first + i * WRITE.lead })), top: y - 6 };
}

/** The painted bar the page's frame is made of, across the page over the lines one writes on.
 * @param {Ctx} ctx @param {number} y */
function bar(ctx, y) {
  const { x0, x1 } = FRAME.R;
  const w = (x1 - x0 - 24) / 2;
  for (const k of [0, 1]) stamp(ctx, 'rail', x0 + 12 + k * w, y - 11, w, 23);
  for (const k of [0.25, 0.5, 0.75]) goldDot(ctx, x0 + (x1 - x0) * k, y + 0.5, 14);
}

/** How far into a line of the draft a character is, as it is written (pu from the line's start).
 * @param {Ctx} ctx @param {Para | null} set @param {string} text @param {number} i @param {number} start */
function caretIn(ctx, set, text, i, start) {
  const before = text.slice(0, i);
  const done = before.split(/\s+/).filter(Boolean);
  const word = set?.words[done.length - 1];
  if (!done.length || !word) return widthOf(ctx, HANDS.asker, before.replace(/^\s+/, ''));
  const gap = /\s$/.test(before);
  ctx.font = fontOf(word.hand);
  return (
    word.x -
    start +
    ctx.measureText(gap ? word.s : done[done.length - 1]).width * word.scale +
    (gap ? ctx.measureText(' ').width : 0)
  );
}
/** The character of the draft nearest a point (pu). @param {Ctx} ctx @param {ReturnType<typeof panelOf>} p
 * @param {string} draft @param {number} x @param {number} y */
export function draftCharAt(ctx, p, draft, x, y) {
  const ln = p.lines.reduce((a, b) => (Math.abs(y + 18 - b.y) < Math.abs(y + 18 - a.y) ? b : a));
  ctx.font = fontOf(HANDS.asker);
  let was = 0;
  for (let i = 1; i <= ln.text.length; i++) {
    const w = ctx.measureText(ln.text.slice(0, i)).width;
    if (w >= x - WRITE.x) return Math.min(draft.length, ln.start + (x - WRITE.x - was < w - x + WRITE.x ? i - 1 : i));
    was = w;
  }
  return Math.min(draft.length, ln.start + ln.text.length);
}

/**
 * The foot of the page: the lines one writes on and what goes with them, and the clip. The seal is laid on by itself, for it
 * grows and gives (`seal`: where, how large, and what is pressed into it).
 * @param {Ctx} ctx
 * @param {{ draft?: string, caret?: number, ready?: number, pressed?: number, pending?: BookAttachment[], otr?: boolean,
 *   about?: string, hint?: string, voice?: 'idle' | 'listening' | 'finishing', working?: boolean, now?: number,
 *   foot?: number }} page
 * @param {Ctx | null} [photoCtx]
 * @returns {{ hits: PageHit[], photos: boolean, panel: ReturnType<typeof panelOf>, seal: ReturnType<typeof sealOf> }}
 */
export function drawWritingArea(ctx, page, photoCtx = null) {
  const { x0, x1 } = RECTO;
  /** @type {PageHit[]} */
  const hits = [];
  const draft = page.draft ?? '';
  const pending = page.pending ?? [];
  const p = panelOf(ctx, { ...page, pending: pending.length });
  let photos = false;
  bar(ctx, p.top);
  if (page.hint) {
    ctx.font = fontOf(SUB);
    line(ctx, SUB, clipText(ctx, page.hint, x1 - WRITE.x), WRITE.x, p.hint);
  }
  if (page.about) {
    ctx.font = fontOf(HANDS.italic);
    const q = line(ctx, HANDS.italic, clipText(ctx, page.about, x1 - WRITE.x - 90), WRITE.x + 24, p.about + 30);
    diples(ctx, q, WRITE.x, p.about + 30);
    line(ctx, { ...HANDS.red, size: 54 }, '×', x1 - 14, p.about + 34, { align: 'right' });
    hits.push({ kind: 'about-clear', x0: x1 - 90, y0: p.about - 40, x1: x1 + 30, y1: p.about + 66 });
  }
  let px = WRITE.x;
  for (const att of pending.slice(0, 4)) {
    const img = att.type.startsWith('image/');
    const w = img ? 108 : 200;
    if (img) {
      photos = true;
      drawPhotoPlate(photoCtx ?? ctx, att, px, p.pending, w, 108, true);
    } else {
      ctx.save();
      ctx.strokeStyle = css(INKS.sepia.dense, 0.75);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px, p.pending + 10, w, 88);
      ctx.font = fontOf({ ...HANDS.body, size: 34 });
      ctx.fillStyle = css(INKS.iron.dense, 0.9);
      const name = att.name || (att.type.startsWith('audio/') ? 'Voice memo' : 'File');
      ctx.fillText(clipText(ctx, name, w - 40), px + 12, p.pending + 48);
      ctx.font = fontOf({ ...HANDS.mono, size: 21 });
      ctx.fillStyle = css(INKS.sepia.dense, 0.8);
      ctx.fillText(att.seconds ? fmtDur(att.seconds) : fmtSize(att.bytes || 0), px + 12, p.pending + 80);
      ctx.restore();
    }
    const [rx, ry] = [px + w - 4, p.pending + 8];
    const on = img && photoCtx ? photoCtx : ctx;
    on.save();
    on.fillStyle = css(INKS.red.dense, 0.94);
    on.beginPath();
    on.arc(rx, ry, 19, 0, Math.PI * 2);
    on.fill();
    on.strokeStyle = '#f8f0df';
    on.lineWidth = 3;
    on.lineCap = 'round';
    on.beginPath();
    for (const k of [-1, 1]) {
      on.moveTo(rx - 7, ry - 7 * k);
      on.lineTo(rx + 7, ry + 7 * k);
    }
    on.stroke();
    on.restore();
    hits.push({ kind: 'pending-remove', id: att.id, x0: rx - 44, y0: ry - 44, x1: rx + 36, y1: ry + 44 });
    px += w + 22;
  }

  const writing = page.caret != null && page.caret >= 0;
  const caret = Math.min(page.caret ?? 0, draft.length);
  const voice = page.voice === 'listening' ? 'Listening…' : page.voice === 'finishing' ? 'Writing it down…' : '';
  for (const [i, ln] of p.lines.entries()) {
    const last = i === p.lines.length - 1;
    ruled(ctx, WRITE.x - 8, i > p.lines.length - 3 ? WRITE.last + 8 : x1, ln.y + 13, 1.2, 'pencil', 0.8);
    const set = ln.text.trim()
      ? setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], WRITE.x, WRITE.x + 4000, { noCache: true })
      : null;
    if (set) drawPara(ctx, set, ln.y);
    if (writing && caret >= ln.start && (last || caret < p.lines[i + 1].start)) {
      const cx = WRITE.x + caretIn(ctx, set, ln.text, caret - ln.start, WRITE.x);
      ctx.save();
      ctx.strokeStyle = css(INKS.red.dense, 0.9);
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + 3, ln.y + 8);
      ctx.lineTo(cx + 10, ln.y - 42);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (!draft) {
    const text = voice || (writing ? '' : page.otr ? 'Off the record…' : 'Write here…');
    if (text) line(ctx, voice ? { ...HANDS.red, size: 46 } : HANDS.pencil, text, WRITE.x, p.base);
  }
  hits.push({ kind: 'draft', x0: WRITE.x - 20, y0: p.lines[0].y - 62, x1: WRITE.last, y1: p.foot });

  if (!stamp(ctx, 'roundel', x0 - 12, p.foot - 114, 84)) blot(ctx, x0 + 30, p.foot - 72, 34, 'blueblack', '+');
  hits.push({ kind: 'attach', x0: x0 - 36, y0: p.foot - 134, x1: x0 + 72, y1: p.foot + 20 });

  const wax = sealOf(page, p.foot);
  hits.push({
    kind: /** @type {'seal' | 'stop' | 'voice'} */ (wax.bears === 'send' ? 'seal' : wax.bears),
    x0: SEAL.x - 78,
    y0: p.foot - SEAL.up - 78,
    x1: SEAL.x + 78,
    y1: p.foot + 20,
  });
  return { hits, photos, panel: p, seal: wax };
}
/** The wax seal now: where it stands, how large it has grown and how far it gives, and what is pressed into it.
 * @param {{ ready?: number, pressed?: number, voice?: string, working?: boolean, now?: number }} o @param {number} foot */
export function sealOf({ ready = 0, pressed = 0, voice, working, now = 0 }, foot) {
  const live = voice === 'listening' ? 0.05 * Math.sin(now / 130) : 0;
  return {
    x: SEAL.x,
    y: foot - SEAL.up,
    r: SEAL.r * (0.9 + 0.1 * ready + live) * (1 - 0.1 * pressed),
    bears: /** @type {'send' | 'stop' | 'voice'} */ (ready > 0.5 ? 'send' : working ? 'stop' : 'voice'),
  };
}

/** A roundel over the foot: down to the newest line; painted about its middle, and where it is pressed, at `y`.
 * @param {Ctx | null} ctx @param {number} [y] @returns {PageHit} */
export function drawNewest(ctx, y = 0) {
  const { x } = SEAL;
  if (ctx && !stamp(ctx, 'newest', -42, -42, 84)) blot(ctx, 0, 0, 34, 'blueblack', '↓');
  return { kind: 'newest', x0: x - 62, y0: y - 60, x1: x + 62, y1: y + 60 };
}
/** The middle of the penwork that grows in the margin of an answer that is waited for, from its first line's foot. */
export const SPRAYS = { x: RECTO.x0 + 42, y: 16 };
/** That penwork, about its middle, in one order of its colours or the other. @param {Ctx} ctx @param {number} turn */
export function drawSprays(ctx, turn) {
  stamp(ctx, turn ? 'spray-r' : 'spray-b', 2, -76, -38);
  stamp(ctx, turn ? 'spray-b' : 'spray-r', -40, -76, 38);
}

// ---------------------------------------------------------------- the Briefing

/** @typedef {'sun' | 'moon' | 'cloud' | 'rain' | 'snow' | 'storm' | 'mist'} Sky */
/**
 * The day's Briefing, as the left page shows it.
 * @typedef {{ date: Date,
 *   weather?: { temp: string, detail: string, sky: Sky, night: boolean, tomorrow?: string, place?: string,
 *     hours?: { at: string, temp: number, rain: number }[] },
 *   sections: { head: string, text?: string, rows?: [string, string][] }[] }} Briefing
 */

/** The picture of a day's sky, by its name in the release. @param {{ sky: Sky, night: boolean }} w */
export const skyName = ({ sky: s, night }) => ((s === 'sun' && night) || s === 'moon' ? 'moon1' : `${s}${+night}`);

/** The hours to come: the temperature as a line drawn with a pen, and the chance of rain as blue strokes under it.
 * @param {Ctx} ctx @param {{ at: string, temp: number, rain: number }[]} hours @param {number} x0 @param {number} x1
 * @param {number} y */
function hoursOf(ctx, hours, x0, x1, y) {
  const n = hours.length;
  const lo = Math.min(...hours.map((h) => h.temp));
  const hi = Math.max(...hours.map((h) => h.temp));
  const X = (/** @type {number} */ i) => x0 + 24 + ((x1 - x0 - 48) * i) / (n - 1);
  const Y = (/** @type {number} */ t) => y + 66 - ((t - lo) / Math.max(4, hi - lo)) * 58;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const [i, h] of hours.entries()) {
    if (h.rain < 5) continue;
    ctx.strokeStyle = css(INKS.blue.dense, 0.75);
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(X(i), y + 104);
    ctx.lineTo(X(i), y + 104 - (h.rain / 100) * 34);
    ctx.stroke();
  }
  ctx.strokeStyle = css(INKS.red.dense, 0.9);
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (const [i, h] of hours.entries()) {
    if (!i) ctx.moveTo(X(0), Y(h.temp));
    else {
      const m = (X(i - 1) + X(i)) / 2;
      ctx.bezierCurveTo(m, Y(hours[i - 1].temp), m, Y(h.temp), X(i), Y(h.temp));
    }
  }
  ctx.stroke();
  ctx.restore();
  const small = { ...HANDS.italic, size: 32 };
  for (let i = 0; i < n; i += Math.max(1, Math.round((n - 1) / 4))) {
    goldDot(ctx, X(i), Y(hours[i].temp), 9);
    line(ctx, small, `${hours[i].temp}°`, X(i), Y(hours[i].temp) - 18, { align: 'center' });
    line(ctx, small, hours[i].at, X(i), y + 140, { align: 'center' });
  }
}

const SKY = { w: 720, h: 380 };
/** The left page: the day, its sky, and what it holds. @param {Ctx} ctx @param {Briefing | null} b @returns {Roll} */
export function briefingRoll(ctx, b) {
  const height = briefing(ctx, b, Infinity, Infinity);
  return {
    top: TOP,
    height,
    ink: height,
    draw(on, _, a, z) {
      briefing(on, b, a, z);
      return { hits: [] };
    },
  };
}
/** Writes what of the Briefing stands between two places in it; returns how long it is. @param {Ctx} ctx
 * @param {Briefing | null} b @param {number} from @param {number} to */
function briefing(ctx, b, from, to) {
  const { x0, x1 } = VERSO;
  const mid = (x0 + x1) / 2;
  const clip = reach(from, to);
  const seen = (/** @type {number} */ y, h = 60) => y - h < clip[1] && y + h > clip[0];
  let y = 122;
  if (b) {
    if (seen(y, 100)) {
      line(ctx, { ...HANDS.head, size: 96 }, DAYS[b.date.getDay()], mid, y, { align: 'center' });
      line(ctx, HANDS.red, dayLine(b.date), mid, y + 62, { align: 'center' });
      if (!b.weather) headRule(ctx, x0, x1, y + 84);
    }
    y += b.weather ? 92 : 96 + RULE;
    const w = b.weather;
    if (w) {
      const s = 200;
      if (seen(y + SKY.h, SKY.h)) sky(ctx, mid - SKY.w / 2, y, SKY.w, SKY.h);
      y += hasSky() ? SKY.h + 14 : 20;
      if (seen(y + s / 2, s)) {
        const tx = x0;
        const m = /^(-?\d+)(.*)$/.exec(w.temp);
        if (m) {
          const big = { ...HANDS.body, size: 176 };
          line(ctx, big, m[1], tx, y + 122);
          line(ctx, { ...big, size: 104, ink: 'red' }, '°', tx + widthOf(ctx, big, m[1]) + 2, y + 92);
        }
        if (w.tomorrow) {
          line(ctx, HANDS.red, 'Tomorrow', x1, y + 56, { align: 'right' });
          line(ctx, HANDS.body, w.tomorrow, x1, y + 108, { align: 'right' });
        }
        drawPara(ctx, setPara(ctx, [{ text: w.detail, hand: HANDS.italic }], tx, x1, { lead: 47 }), y + (m ? 182 : 60), { clip });
      }
      y += s + 24;
      if (w.hours && w.hours.length > 2) {
        if (seen(y + 70, 100)) hoursOf(ctx, w.hours, x0, x1, y + 30);
        y += 206;
      }
    }
    y += 40;
    for (const [i, s] of b.sections.entries()) {
      if (seen(y)) {
        const head = { ...HANDS.rubric, size: 40 };
        line(ctx, { face: 'EB Garamond', size: 46, ink: 'blue', press: true }, '¶', x0, y);
        line(ctx, head, s.head, x0 + 36, y);
        const xe = x0 + 36 + widthOf(ctx, head, s.head) + 24;
        if (x1 - xe > 60) filler(ctx, xe, x1 - 6, y - 12, 21, i % 2);
      }
      y += 62;
      if (s.text) {
        const p = setPara(ctx, [{ text: s.text, hand: HANDS.body }], x0, x1, { full: true });
        drawPara(ctx, p, y, { clip });
        y += p.height;
      }
      if (s.rows?.length) {
        const time = { ...HANDS.red, size: 42 };
        const wide = Math.min(200, Math.max(...s.rows.map(([k]) => widthOf(ctx, time, k))) + 18);
        const first = y - 40;
        for (const [k, v] of s.rows) {
          const p = setPara(ctx, [{ text: v, hand: HANDS.body }], x0 + wide + 24, x1);
          if (seen(y)) line(ctx, time, k, x0 + wide, y, { align: 'right' });
          drawPara(ctx, p, y, { clip });
          y += p.height + 10;
        }
        ctx.fillStyle = css(INKS.red.dense, 0.45);
        for (const dx of [8, 13]) ctx.fillRect(x0 + wide + dx, first, 1.4, y - first - 24);
      }
      y += 34;
    }
    if (seen(y + 200, 460)) tail(ctx, mid, y - 20);
    y += 440;
  }
  return b ? y : 0;
}

// ---------------------------------------------------------------- past days

/** @typedef {{ id?: string, title: string, note?: string, focus?: string }} PastEntry */
/** A month of the book: its days that hold something, newest first. `letter` is the day's Sunday letter, as calendars
 * had it; `book` is its own volume (`YYYY-MM`) and `bound` how many conversations are in that; `far`: how many there are
 * in all, while they are not all here, and `say` why. @typedef {{ name: string, n: number, book?: string, bound?: number,
 *   far?: number, say?: string,
 *   days: { n: number, letter: string, entries: PastEntry[] }[] }} Month */
/** What a search found. @typedef {{ q: string, busy: boolean, note: string, rows: (PastEntry & { when: string })[] }} Found */

/** Each day's letter in a calendar of hours: a to g from the first of January, the leap day without one of its own.
 * @param {Date} d */
export function sundayLetter(d) {
  const y = d.getFullYear();
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const doy = Math.round((Date.UTC(y, d.getMonth(), d.getDate()) - Date.UTC(y, 0, 1)) / 864e5);
  return 'Abcdefg'[(doy - (leap && doy > 58 ? 1 : 0)) % 7];
}
/** The calendar's months from a list of conversations, newest first.
 * @param {{ title: string, at: Date, id?: string, note?: string }[]} list @param {Date} today @returns {Month[]} */
export function monthsOf(list, today) {
  /** @type {Month[]} */
  const months = [];
  for (const c of list) {
    const year = c.at.getFullYear();
    const name = MONTHS[c.at.getMonth()] + (year === today.getFullYear() ? '' : ` ${year}`);
    let m = months[months.length - 1];
    if (m?.name !== name) {
      m = { name, n: c.at.getMonth() + 1, book: `${year}-${String(c.at.getMonth() + 1).padStart(2, '0')}`, days: [] };
      months.push(m);
    }
    let d = m.days[m.days.length - 1];
    if (d?.n !== c.at.getDate()) {
      d = { n: c.at.getDate(), letter: sundayLetter(c.at), entries: [] };
      m.days.push(d);
    }
    d.entries.push({ title: c.title, ...(c.id ? { id: c.id } : {}), ...(c.note ? { note: c.note } : {}) });
  }
  return months;
}

const ROW = 96;
/** The line one searches on, and where its words stand. */
export const FIND = { x0: RECTO.x0 + 62, x1: RECTO.x1, y: TOP + 84 };

/** Under the leaf: every past day of the book, or what was found in it.
 * @param {Ctx} ctx @param {{ months: Month[], found?: Found | null }} o @returns {Roll} */
export function pastRoll(ctx, { months, found = null }) {
  const { height } = past(ctx, months, found, Infinity, Infinity);
  return { top: TOP + 124, height, ink: height, draw: (on, _, a, b) => past(on, months, found, a, b) };
}
/** Writes what of it stands between two places. @param {Ctx} ctx @param {Month[]} months @param {Found | null} found
 * @param {number} from @param {number} to */
function past(ctx, months, found, from, to) {
  const { x0, x1 } = RECTO;
  /** @type {PageHit[]} */
  const hits = [];
  /** @type {string[]} */
  const wants = [];
  const seen = (/** @type {number} */ y, h = 70) => y - h < to + 40 && y + h > from - 40;
  const title = { ...HANDS.body, size: 47 };
  /** @param {PastEntry} e @param {number} x @param {number} y @param {string} [note] */
  const row = (e, x, y, note = e.note ?? '') => {
    if (!seen(y)) return;
    ctx.font = fontOf(title);
    for (const [hand, words, dy] of /** @type {[Hand, string, number][]} */ ([
      [title, e.title, 0],
      [SUB, note, 38],
    ])) {
      if (!words) continue;
      ctx.font = fontOf(hand);
      const s = clipText(ctx, words, x1 - x);
      line(ctx, hand, s, x, y + dy);
      // what was looked for, underlined in red as a reader marks a line
      const at = found?.q ? s.toLowerCase().indexOf(found.q.toLowerCase()) : -1;
      if (at < 0) continue;
      const ux = x + widthOf(ctx, hand, s.slice(0, at));
      ruled(ctx, ux - 3, ux + widthOf(ctx, hand, s.slice(at, at + (found?.q.length ?? 0))) + 3, y + dy + 10, 2.2, 'red', 0.75);
    }
    if (e.id)
      hits.push({
        kind: 'thread',
        id: e.id,
        ...(e.focus ? { focus: e.focus } : {}),
        x0: x0 - 20,
        y0: y - 50,
        x1: x1 + 20,
        y1: y + 46,
      });
  };
  let y = 60;
  if (found?.q) {
    for (const e of found.rows) {
      row(e, x0, y, [e.when, e.note].filter(Boolean).join(' · '));
      if (seen(y)) ruled(ctx, x0, x1, y + 58, 0.9, 'pencil', 0.7);
      y += ROW + 20;
    }
    const say = found.note || (found.rows.length ? '' : found.busy ? 'Looking through the book…' : 'Nothing in the book.');
    if (say.trim()) {
      const p = setPara(ctx, [{ text: say, hand: HANDS.italic }], x0, x1, { lead: 47 });
      if (seen(y, p.height + 40)) drawPara(ctx, p, y);
      y += p.height;
    }
    if (seen(y + 200, 420) && !found.busy) tail(ctx, (x0 + x1) / 2, y + 6);
    y += 330;
  } else
    for (const [i, m] of months.entries()) {
      if (seen(y + 40, 130)) {
        // its KL, as one painter gave each month its own
        stamp(ctx, `kl${m.n}`, x0 - 8, y - 54, 276);
        const head = { ...HANDS.head, size: 70, ink: i % 2 ? 'blue' : 'red' };
        line(ctx, head, m.name, x0 + 292, y + 28);
        const xe = x0 + 292 + widthOf(ctx, head, m.name) + 30;
        if (x1 - xe > 60) filler(ctx, xe, x1 - 6, y + 8, 24, i % 2);
        // the month is a book of its own, taken down by its name
        if (m.book && m.bound) {
          const say = m.bound === 1 ? 'a book of one conversation' : `a book of ${roman(m.bound)} conversations`;
          line(ctx, SUB, say, x0 + 294, y + 72);
          line(ctx, NOTE, 'open', x1, y + 72, { align: 'right' });
          const w = widthOf(ctx, NOTE, 'open');
          ruled(ctx, x1 - w, x1, y + 81, 1.2, 'red', 0.7);
          hits.push({ kind: 'volume', month: m.book, x0: x0 - 20, y0: y - 60, x1: x1 + 20, y1: y + 96 });
        }
      }
      y += 148;
      const first = y;
      for (const d of m.days) {
        if (seen(y)) {
          line(ctx, { ...HANDS.red, size: 58 }, String(d.n), x0 + 66, y, { align: 'right' });
          if (d.letter !== 'A' || !stamp(ctx, 'sunday', x0 + 84, y - 36, 46))
            line(ctx, { ...HANDS.rubric, size: 38, ink: 'blue' }, d.letter, x0 + 106, y, { align: 'center' });
        }
        for (const e of d.entries) {
          row(e, x0 + 158, y);
          y += ROW;
        }
      }
      if (m.far) {
        if (m.say && !m.days.length && seen(first)) line(ctx, HANDS.pencil, m.say, x0 + 158, first);
        // room for all of it, so that nothing moves as its days come
        y = Math.max(y, first + m.far * ROW);
        if (m.book && first - 1400 < to && y + 1400 > from) wants.push(m.book);
      }
      // the calendar's ruled columns
      const [a, b] = [Math.max(from - 20, first - 54), Math.min(to + 20, y - 40)];
      if (b > a)
        for (const x of [x0 + 76, x0 + 136, x0 + 142]) {
          ctx.fillStyle = css(INKS.red.dense, 0.42);
          ctx.fillRect(x, a, 1.4, b - a);
        }
      y += 56;
    }
  if (!found?.q && months.length) {
    if (seen(y + 170, 420)) tail(ctx, (x0 + x1) / 2, y);
    y += 330;
  }
  return { height: y - 60, hits, wants };
}
/** The head of the past days' page: the ribbons, and the line one searches on, which stays.
 * @param {Ctx} ctx @param {{ found?: Found | null, finding?: boolean }} o @returns {PageHit[]} */
export function drawFind(ctx, { found = null, finding = false }) {
  const { x0, x1 } = RECTO;
  const f = FIND;
  ctx.save();
  ctx.strokeStyle = css(INKS.red.dense, 0.9);
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x0 + 22, f.y - 18, 15, 0, Math.PI * 2);
  ctx.moveTo(x0 + 33, f.y - 7);
  ctx.lineTo(x0 + 45, f.y + 7);
  ctx.stroke();
  ctx.restore();
  ruled(ctx, x0, x1, f.y + 18, 1.3, 'red', 0.6);
  if (found?.q) {
    ctx.font = fontOf(HANDS.asker);
    let q = found.q; // a long search shows its end
    while (ctx.measureText(q).width > f.x1 - f.x0 - 20) q = q.slice(1);
    line(ctx, HANDS.asker, q, f.x0, f.y);
  } else if (!finding) line(ctx, HANDS.pencil, 'Search the whole book…', f.x0, f.y);
  if (finding) {
    const cx = Math.min(f.x1 - 10, f.x0 + widthOf(ctx, HANDS.asker, found?.q ?? '')) + 8;
    ctx.save();
    ctx.strokeStyle = css(INKS.red.dense, 0.9);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, f.y + 8);
    ctx.lineTo(cx + 7, f.y - 42);
    ctx.stroke();
    ctx.restore();
  }
  return [
    { kind: 'search', x0: x0 - 20, y0: f.y - 70, x1: x1 + 20, y1: f.y + 40 },
    ...drawHead(ctx, finding || found?.q ? 'S' : 'T'),
  ];
}
