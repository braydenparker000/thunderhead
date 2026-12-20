// @ts-check
// The foot of the conversation's page: the writing line (the owner's draft in their hand, the caret, the pen), the
// command hint and the "Ask about this" strip above it, the tray of attachments waiting to go, the foot tools
// (attach, voice, find), the wax seal, and the places a tap goes there.

import { drawChatBody } from './chat/index.js';
import { drawPhotoPlate, fmtDur, fmtSize } from './chat/parts/attachments.js';
import { END_Y, PAGE, RECTO } from './geometry.js';
import { fontOf, HANDS, NOTE } from './hands.js';
import { css, INKS } from './inks.js';
import { attachClip, findGlyph, pen, ruled, seal, voiceGlyph } from './ornament.js';
import { clipText, drawPara, line, setPara, widthOf } from './text.js';

/** @typedef {import('./types.js').BookAttachment} BookAttachment */
/** @typedef {import('./types.js').Item} Item */
/** @typedef {import('./types.js').PageHit} PageHit */
/** @typedef {import('./text.js').Para} Para */

/** Hit kinds the foot adds (its panels' entries...). @typedef {never} FootHit */

/** The writing line, raised off the page's foot so the wax-seal stamp and foot tools lie cleanly below it. */
export const WRITE_Y = 1706;
/** The writing line: its rule ends at LINE_END, and the words written on it stop short of DRAFT_END (pu), clear of
 * the smaller wax seal at the line's end. */
export const LINE_END = 740;
export const DRAFT_END = 730;
/** The wax seal the stamp lays at the writing line's end: compact centre and diameter (pu), leaving generous room
 * for conversation text and foot tools. */
export const SEAL = { x: 848, y: 1756, d: 158 };

/** Where a tap does something on the conversation's page, in pu: the writing line, foot tools (attach, voice, find),
 * the compact seal, and the note to the plain page (its corner of the page, to the page's edge). */
export const WRITING = {
  line: { x0: RECTO.x0, x1: LINE_END, y0: WRITE_Y - 70, y1: WRITE_Y + 30 },
  attach: { x0: RECTO.x0 - 20, x1: RECTO.x0 + 210, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  voice: { x0: RECTO.x0 + 218, x1: RECTO.x0 + 420, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  find: { x0: RECTO.x0 + 428, x1: RECTO.x0 + 595, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  seal: { x: SEAL.x, y: SEAL.y, r: 96 },
  plain: { x0: RECTO.x1 - 300, x1: PAGE.W, y0: 0, y1: 102 },
};

/** Word-wraps the owner's draft across up to 3 lines on the paper, returning each line's text, character start
 * index, and max pixel width. Single short lines stay on WRITE_Y (matching the classic layout and tests);
 * multi-line drafts expand upward and show their last three lines.
 * @param {CanvasRenderingContext2D} ctx @param {string} draft */
export function layoutDraftLines(ctx, draft) {
  const singleMax = DRAFT_END - 18 - (RECTO.x0 + 52);
  const wideMax = RECTO.x1 - 14 - (RECTO.x0 + 52);
  ctx.font = fontOf(HANDS.asker);
  const rawW = ctx.measureText(draft).width;
  if (!draft.includes('\n') && rawW * 1.04 <= singleMax) {
    return [{ text: draft, start: 0, maxW: singleMax, y: WRITE_Y }];
  }
  /** Finds a clean wrap point inside `s` starting at `cur` up to `lim` px.
   * @param {string} s @param {number} cur @param {number} segEnd @param {number} lim */
  const splitAt = (s, cur, segEnd, lim) => {
    let end = cur;
    let lastSpace = -1;
    while (end < segEnd) {
      if (s[end] === ' ') lastSpace = end;
      if (ctx.measureText(s.slice(cur, end + 1)).width * 1.03 > lim && end > cur) {
        if (lastSpace > cur) end = lastSpace;
        break;
      }
      end++;
    }
    return end;
  };
  /** @type {{ text: string, start: number, maxW: number, y: number }[]} */
  const out = [];
  let pos = 0;
  while (pos <= draft.length) {
    const nl = draft.indexOf('\n', pos);
    const segEnd = nl < 0 ? draft.length : nl;
    let cur = pos;
    if (cur === segEnd) {
      out.push({ text: '', start: cur, maxW: wideMax, y: WRITE_Y });
    } else {
      while (cur < segEnd) {
        const end = splitAt(draft, cur, segEnd, wideMax);
        out.push({ text: draft.slice(cur, end), start: cur, maxW: wideMax, y: WRITE_Y });
        cur = end < segEnd && draft[end] === ' ' ? end + 1 : end;
      }
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  const last = out[out.length - 1];
  if (last && ctx.measureText(last.text).width * 1.03 > singleMax) {
    const cut = splitAt(last.text, 0, last.text.length, singleMax);
    if (cut > 0 && cut < last.text.length) {
      const restStart = last.text[cut] === ' ' ? cut + 1 : cut;
      const tail = last.text.slice(restStart);
      last.text = last.text.slice(0, cut);
      out.push({ text: tail, start: last.start + restStart, maxW: singleMax, y: WRITE_Y });
    }
  }
  const visible = out.slice(-3);
  const n = visible.length;
  visible.forEach((ln, i) => {
    ln.y = WRITE_Y - (n - 1 - i) * 52;
    ln.maxW = i === n - 1 ? singleMax : wideMax;
  });
  return visible;
}

/** Computes how much vertical room the bottom writing area + pending attachments + quote/hint need.
 * @param {CanvasRenderingContext2D} ctx @param {string} [draft] @param {number} [pendingCount]
 * @param {{ about?: string, hint?: string }} [extras] */
export function chatEndY(ctx, draft = '', pendingCount = 0, extras = {}) {
  const lines = draft ? layoutDraftLines(ctx, draft).length : 1;
  const extraLines = Math.max(0, lines - 1) * 52;
  const pendingH = pendingCount > 0 ? 124 : 0;
  const aboutH = extras.about ? 52 : 0;
  const hintH = extras.hint ? 38 : 0;
  return END_Y - extraLines - pendingH - aboutH - hintH;
}

/** How far into a draft a character is, as the asker's hand measures it (pu from the draft's start).
 * @param {CanvasRenderingContext2D} ctx @param {string} draft @param {number} i */
export function caretAt(ctx, draft, i) {
  return widthOf(ctx, HANDS.asker, draft.slice(0, i).replace(/^\s+/, ''));
}

/** Where the caret stands among a draft's written words (pu from `start`): after the word it is in or follows.
 * @param {CanvasRenderingContext2D} ctx @param {Para} set the draft as written @param {string} draft
 * @param {number} i the caret's character @param {number} start */
export function caretIn(ctx, set, draft, i, start) {
  const before = draft.slice(0, i);
  const done = before.split(/\s+/).filter(Boolean);
  if (!done.length) return 0;
  const wd = set.words[done.length - 1];
  if (!wd) return caretAt(ctx, draft, i);
  const part = /\s$/.test(before) ? wd.s : done[done.length - 1];
  ctx.font = fontOf(wd.hand);
  const gap = /\s$/.test(before) ? ctx.measureText(' ').width : 0;
  return wd.x - start + ctx.measureText(part).width * wd.scale + gap;
}

/** Draws the writing lines, quote strip, command hint, pending attachment tray, foot tools, and wax seal.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ draft?: string, caret?: number, stamp?: boolean, seal?: { img: CanvasImageSource, a: number } | null,
 *   pending?: BookAttachment[], otr?: boolean, about?: string, hint?: string,
 *   voice?: 'idle' | 'listening' | 'finishing', findActive?: boolean, state?: Record<string, any>,
 *   prefs?: Record<string, any>, motion?: boolean }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ hits: PageHit[], hasPhotos: boolean }} */
export function drawWritingArea(ctx, page, photoCtx = null) {
  const { x0, x1 } = RECTO;
  /** @type {PageHit[]} */
  const hits = [];
  let hasPhotos = false;
  const draft = page.draft ?? '';
  const writing = page.caret != null && page.caret >= 0;
  const lines = layoutDraftLines(ctx, draft);
  const topLineY = lines[0]?.y ?? WRITE_Y;
  let stackY = topLineY - 52;

  // Live command / quiet / @muse preview directly above the writing line
  if (page.hint) {
    ctx.save();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(INKS.sepia.dense, 0.88);
    ctx.fillText(clipText(ctx, page.hint, x1 - (x0 + 48)), x0 + 48, stackY);
    ctx.restore();
    stackY -= 38;
  }

  // "Ask about this" quoted reply strip above the writing line
  if (page.about) {
    const ay = stackY - 34;
    const ah = 40;
    ctx.save();
    ctx.fillStyle = css(INKS.sepia.thin, 0.12);
    ctx.strokeStyle = css(INKS.sepia.dense, 0.55);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(x0, ay, x1 - x0, ah, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(INKS.iron.dense, 0.9);
    ctx.fillText(clipText(ctx, page.about, x1 - x0 - 66), x0 + 16, ay + 28);
    ctx.font = fontOf({ ...HANDS.body, size: 28 });
    ctx.fillStyle = css(INKS.red.dense, 0.9);
    ctx.textAlign = 'center';
    ctx.fillText('×', x1 - 24, ay + 29);
    ctx.restore();
    hits.push({ kind: 'about-clear', x0: x1 - 54, y0: ay - 8, x1: x1 + 6, y1: ay + ah + 8 });
    stackY -= 52;
  }

  // Pending attachments strip directly above the writing stack
  const pending = page.pending ?? [];
  if (pending.length) {
    const stripY = stackY - 94;
    ruled(ctx, x0, x1, stripY - 12, 0.9, 'pencil', 0.55);
    let px = x0;
    for (const att of pending.slice(0, 4)) {
      const isImg = att.type.startsWith('image/');
      const pw = isImg ? 94 : 174;
      const ph = isImg ? 94 : 72;
      const py = isImg ? stripY : stripY + 12;
      if (isImg) {
        hasPhotos = true;
        drawPhotoPlate(photoCtx ?? ctx, att, px, py, pw, ph, 1, true);
      } else {
        ctx.save();
        ctx.strokeStyle = css(INKS.sepia.dense, 0.75);
        ctx.lineWidth = 1.4;
        ctx.strokeRect(px, py, pw, ph);
        ctx.font = fontOf({ ...HANDS.body, size: 23 });
        ctx.fillStyle = css(INKS.iron.dense, 0.9);
        ctx.fillText(
          clipText(ctx, att.name || (att.type.startsWith('audio/') ? 'Voice memo' : 'File'), pw - 26),
          px + 10,
          py + 32,
        );
        ctx.font = fontOf({ ...HANDS.mono, size: 19 });
        ctx.fillStyle = css(INKS.sepia.dense, 0.75);
        ctx.fillText(att.seconds ? fmtDur(att.seconds) : fmtSize(att.bytes || 0), px + 10, py + 56);
        ctx.restore();
      }
      const rx = px + pw - 4;
      const ry = py + 4;
      const rr = 16;
      const target = isImg && photoCtx ? photoCtx : ctx;
      target.save();
      target.fillStyle = css(INKS.red.dense, 0.92);
      target.beginPath();
      target.arc(rx, ry, rr, 0, Math.PI * 2);
      target.fill();
      target.strokeStyle = '#f8f0df';
      target.lineWidth = 2.4;
      target.lineCap = 'round';
      target.beginPath();
      target.moveTo(rx - 6, ry - 6);
      target.lineTo(rx + 6, ry + 6);
      target.moveTo(rx + 6, ry - 6);
      target.lineTo(rx - 6, ry + 6);
      target.stroke();
      target.restore();
      hits.push({ kind: 'pending-remove', id: att.id, x0: rx - 28, y0: ry - 28, x1: rx + 28, y1: ry + 28 });
      px += pw + 18;
    }
  }

  // Ruled pencil writing lines & versicle
  for (const [i, ln] of lines.entries()) {
    const endX = i === lines.length - 1 ? LINE_END : x1;
    ruled(ctx, x0 + 46, endX, ln.y, 1.2, 'pencil', 0.7);
  }
  line(ctx, HANDS.versicle, '℣', x0, topLineY - 13);

  const caret = Math.min(page.caret ?? 0, draft.length);
  if (draft || writing) {
    for (const [i, ln] of lines.entries()) {
      const rightEdge = i === lines.length - 1 ? DRAFT_END : x1 - 4;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 + 40, ln.y - 60, rightEdge - (x0 + 40), 78);
      ctx.clip();
      const set = ln.text.trim()
        ? setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], x0 + 52, x0 + 52 + 4000, { noCache: true })
        : null;
      const drawnW = set?.words.length
        ? set.words[set.words.length - 1].x + set.words[set.words.length - 1].w - (x0 + 52)
        : 0;
      const lnEnd = ln.start + ln.text.length;
      const caretHere = writing && caret >= ln.start && (caret <= lnEnd || i === lines.length - 1);
      const relCaret = Math.max(0, Math.min(ln.text.length, caret - ln.start));
      let start = x0 + 52;
      if (drawnW > rightEdge - (x0 + 66)) start = Math.min(start, rightEdge - 14 - drawnW);
      const caretOffset =
        set && caretHere ? caretIn(ctx, set, ln.text, relCaret, x0 + 52) : caretAt(ctx, ln.text, relCaret);
      if (caretHere && start + caretOffset > rightEdge - 14) start = rightEdge - 14 - caretOffset;
      if (caretHere && start + caretOffset < x0 + 52) start = x0 + 52 - caretOffset;
      if (ln.text.trim()) {
        const shifted = setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], start, start + 4000, { noCache: true });
        drawPara(ctx, shifted, ln.y - 14);
        if (caretHere) pen(ctx, start + caretIn(ctx, shifted, ln.text, relCaret, start), ln.y - 14);
      } else if (caretHere) {
        pen(ctx, start, ln.y - 14);
      }
      ctx.restore();
    }
  } else if (page.voice === 'listening' || page.voice === 'finishing') {
    line(ctx, NOTE, page.voice === 'listening' ? 'Listening…' : 'Finishing…', x0 + 52, WRITE_Y - 14);
  } else {
    line(ctx, HANDS.pencil, page.otr ? 'Off the record…' : 'Write here…', x0 + 52, WRITE_Y - 14);
  }
  hits.push({ kind: 'draft', x0, y0: topLineY - 70, x1: lines.length > 1 ? x1 : LINE_END, y1: WRITE_Y + 30 });

  // Foot manuscript tools row (generously left of the compact wax seal)
  const fy = WRITING.attach.y0 + 36;
  attachClip(ctx, x0 + 2, fy);
  line(ctx, NOTE, pending.length ? `attach · ${pending.length}` : 'attach', x0 + 44, fy + 10);
  hits.push({ kind: 'attach', ...WRITING.attach });

  const listening = page.voice === 'listening' || page.voice === 'finishing';
  voiceGlyph(ctx, WRITING.voice.x0 + 12, fy, listening);
  line(
    ctx,
    NOTE,
    page.voice === 'listening' ? 'listening…' : page.voice === 'finishing' ? '…' : 'voice',
    WRITING.voice.x0 + 46,
    fy + 10,
  );
  hits.push({ kind: 'voice', ...WRITING.voice });

  findGlyph(ctx, WRITING.find.x0 + 8, fy, Boolean(page.findActive));
  line(ctx, NOTE, 'find', WRITING.find.x0 + 44, fy + 10);
  hits.push({ kind: 'find', ...WRITING.find });

  if (page.seal && page.seal.a > 0.004) {
    ctx.save();
    ctx.globalAlpha = page.seal.a;
    ctx.drawImage(page.seal.img, SEAL.x - SEAL.d / 2, SEAL.y - SEAL.d / 2, SEAL.d, SEAL.d);
    ctx.restore();
  } else if (!page.stamp) seal(ctx, SEAL.x, SEAL.y, 25);

  return { hits, hasPhotos };
}

/**
 * The conversation's page: the running head, the turns with inline photos/files/memos/blocks, and the writing block.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ date: Date, items: Item[], draft?: string, caret?: number, scroll?: number, now?: number,
 *   stamp?: boolean, seal?: { img: CanvasImageSource, a: number } | null, pending?: BookAttachment[],
 *   otr?: boolean, status?: { kind: string, text: string } | null, about?: string, hint?: string,
 *   find?: string, findIndex?: number, findN?: number, voice?: 'idle' | 'listening' | 'finishing',
 *   playingPick?: string, state?: Record<string, any>, prefs?: Record<string, any>, motion?: boolean }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ busy: boolean, height: number, hits: PageHit[], hasPhotos: boolean, endY: number,
 *   itemTops: { index: number, y: number, height: number }[] }}
 */
export function drawChat(ctx, page, photoCtx = null) {
  const endY = chatEndY(ctx, page.draft, page.pending?.length ?? 0, { about: page.about, hint: page.hint });
  const body = drawChatBody(ctx, { ...page, endY }, photoCtx);
  const foot = drawWritingArea(ctx, { ...page, findActive: Boolean(page.find) }, photoCtx);
  return {
    busy: body.busy,
    height: body.height,
    hits: [...foot.hits, ...body.hits],
    hasPhotos: body.hasPhotos || foot.hasPhotos,
    endY,
    itemTops: body.itemTops,
  };
}

/** Finds the character index closest to a tap (x, y in pu) inside the owner's draft.
 * @param {CanvasRenderingContext2D} ctx @param {string} draft @param {number} x @param {number} y */
export function draftCharAt(ctx, draft, x, y) {
  if (!draft) return 0;
  const lines = layoutDraftLines(ctx, draft);
  let best = lines[lines.length - 1];
  let bestDy = Number.POSITIVE_INFINITY;
  for (const ln of lines) {
    const d = Math.abs(y - (ln.y - 18));
    if (d < bestDy) {
      bestDy = d;
      best = ln;
    }
  }
  ctx.font = fontOf(HANDS.asker);
  const relX = Math.max(0, x - (RECTO.x0 + 52));
  let idx = best.start;
  let prevW = 0;
  for (let i = 1; i <= best.text.length; i++) {
    const w = ctx.measureText(best.text.slice(0, i)).width;
    if (w >= relX) {
      idx = best.start + (relX - prevW < w - relX ? i - 1 : i);
      return Math.min(draft.length, idx);
    }
    prevW = w;
  }
  return Math.min(draft.length, best.start + best.text.length);
}
