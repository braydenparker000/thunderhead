// @ts-check
// The conversation page's head, which never scrolls: the running head (the day, or "Off the record" with its "end"),
// the double rule, the status line under it, the note to the plain page, and the note to the room.
import { runningHead } from '../days.js';
import { fontOf, HANDS, NOTE } from '../hands.js';
import { css, INKS } from '../inks.js';
import { drawPill, headRule, roomNote } from '../ornament.js';
import { clipText, line } from '../text.js';

/** @typedef {import('../types.js').ChatEnv} ChatEnv */
/** @typedef {import('../types.js').PageHit} PageHit */

/** The status line, under the head's rule (page pu): the conversation starts 14 pu under it while it shows. */
export const STATUS = { y: 160, h: 36 };

/** Draws the head over the conversation and gives its taps (page pu): "end" off the record, the status line.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ date: Date, otr?: boolean, status?: { kind: string, text: string } | null }} page
 * @param {ChatEnv} env @returns {PageHit[]} */
export function paintHead(ctx, page, env) {
  const { x0, x1 } = env;
  const xm = (x0 + x1) / 2;
  /** @type {PageHit[]} */
  const hits = [];
  if (page.otr) {
    line(ctx, HANDS.head, 'Off the record · 7 days', xm - 36, 126, { align: 'center' });
    drawPill(ctx, x1 - 96, 98, 96, 36, 'end', { ink: 'red', fill: 0.14, alpha: 0.95 });
    hits.push({ kind: 'otr-end', x0: x1 - 104, y0: 90, x1: x1 + 8, y1: 144 });
  } else {
    line(ctx, HANDS.head, runningHead(page.date), xm, 126, { align: 'center' });
  }
  headRule(ctx, x0, x1, 148);
  if (page.status) {
    const sy = STATUS.y;
    const sh = STATUS.h;
    ctx.save();
    ctx.fillStyle = css(page.status.kind === 'quiet' ? INKS.sepia.thin : INKS.red.thin, 0.12);
    ctx.strokeStyle = css(page.status.kind === 'quiet' ? INKS.sepia.dense : INKS.red.dense, 0.52);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x0, sy, x1 - x0, sh, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(page.status.kind === 'quiet' ? INKS.sepia.dense : INKS.red.dense, 0.94);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const msg = page.status.kind === 'quiet' ? `${page.status.text} · tap to end` : page.status.text;
    ctx.fillText(clipText(ctx, msg, x1 - x0 - 24), xm, sy + sh / 2 + 1);
    ctx.restore();
    hits.push({ kind: 'status', kindName: page.status.kind, x0, y0: sy - 4, x1, y1: sy + sh + 4 });
  }
  line(ctx, NOTE, 'the plain page', x1, 74, { align: 'right' });
  roomNote(ctx, x0);
  return hits;
}
