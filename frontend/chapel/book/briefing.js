// @ts-check
// The verso: the day's Briefing (its verse under a gilded initial, its sections, the day's head and the catchword back
// to this day), or before it has come, the bare page with only its notes.
import { DAYS, dayLine } from './days.js';
import { LEAD, PAGE, VERSO } from './geometry.js';
import { HANDS } from './hands.js';
import { catchword, headRule, roomNote } from './ornament.js';
import { blank, drawPara, line, setPara, widthOf } from './text.js';

/**
 * The day's Briefing, as the left page shows it.
 * @typedef {{ date: Date, verse?: { text: string, cite: string },
 *   sections: { head: string, text?: string, rows?: [string, string][] }[] }} Briefing
 */

/** @param {CanvasRenderingContext2D} ctx @param {Briefing} b @param {number} [scroll] */
export function drawBriefing(ctx, b, scroll = 0) {
  blank(ctx);
  const { x0, x1 } = VERSO;
  const mid = (x0 + x1) / 2;
  const top = 360;
  const foot = PAGE.H - 160;
  const fade = (/** @type {number} */ yy) => {
    const t = Math.min(1, Math.max(0, (yy - top) / 70));
    const bt = Math.min(1, Math.max(0, (foot + 10 - yy) / 55));
    return t * bt;
  };
  /** @type {[number, number]} */
  const clip = [top - 20, foot + 20];

  let y = 430 - scroll;
  if (b.verse) {
    const t = b.verse.text.trim();
    const p = setPara(ctx, [{ text: t.slice(1), hand: HANDS.body }], x0, x1, {
      drop: { letter: t.slice(0, 1).toUpperCase(), ground: 'blue', lines: 3 },
    });
    drawPara(ctx, p, y, { fade, clip });
    y += p.height;
    if (y >= clip[0] && y <= clip[1])
      line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.82 }, b.verse.cite, x1, y - 4, { align: 'right', fade });
    y += 40;
    if (y >= clip[0] && y <= clip[1]) line(ctx, HANDS.red, 'j. j.', mid, y + 10, { align: 'center', fade });
    y += 96;
  }
  const label = { ...HANDS.red, weight: 2 };
  for (const s of b.sections) {
    if (y >= clip[0] && y <= clip[1]) {
      line(ctx, { ...HANDS.pilcrow, size: 36 }, '¶', x0, y, { fade });
      line(ctx, { ...HANDS.rubric, size: 31 }, s.head, x0 + 30, y, { fade });
    }
    y += LEAD - 4;
    if (s.text) {
      const p = setPara(ctx, [{ text: s.text, hand: HANDS.body }], x0, x1);
      drawPara(ctx, p, y, { fade, clip });
      y += p.lines * LEAD + 30;
    }
    if (s.rows?.length) {
      const indent = Math.max(...s.rows.map(([k]) => widthOf(ctx, label, k))) + 26;
      for (const [k, v] of s.rows) {
        if (y >= clip[0] && y <= clip[1]) line(ctx, label, k, x0, y, { fade });
        const p = setPara(ctx, [{ text: v, hand: HANDS.body }], x0 + indent, x1);
        drawPara(ctx, p, y, { fade, clip });
        y += p.lines * LEAD + 2;
      }
      y += 28;
    }
  }
  const fy = y + 30;
  if (fy >= clip[0] && fy <= foot + 30) {
    line(ctx, { face: 'EB Garamond', size: 64, ink: 'red' }, '❧', mid, fy, { align: 'center', fade });
  }
  // Fixed header and catchword
  roomNote(ctx, x0);
  line(ctx, { ...HANDS.head, size: 92, rot: 0.15 }, DAYS[b.date.getDay()], mid, 214, { align: 'center' });
  line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.9 }, dayLine(b.date), mid, 282, { align: 'center' });
  headRule(ctx, x0, x1, 318);
  catchword(ctx, x1);
  return { height: Math.max(0, y + scroll - 430) };
}

/** The left page: the day's Briefing, or before it has come, the bare page with only its notes.
 * @param {CanvasRenderingContext2D} ctx @param {Briefing | null} b @param {number} [scroll] */
export function drawVerso(ctx, b, scroll = 0) {
  if (b) return drawBriefing(ctx, b, scroll);
  blank(ctx);
  roomNote(ctx, VERSO.x0);
  catchword(ctx, VERSO.x1);
  return { height: 0 };
}
