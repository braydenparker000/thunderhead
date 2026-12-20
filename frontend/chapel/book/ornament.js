// @ts-check
// The book's drawn ornaments: the gilded initial (initial.js), gold dots, ruled lines and the double rule under a
// heading, the wax seal, the resting pen, the foot tools' glyphs, the note to the room and the catchword, and the
// pills (labelled buttons) the conversation and the foot use.
import { PAGE } from './geometry.js';
import { fontOf, HANDS, NOTE } from './hands.js';
import { css, GOLD_HI, GOLD_LO, GOLD_MID, gauss, INKS, OUTLINE, seeded } from './inks.js';
import { clipText, line, widthOf } from './text.js';

export { initial } from './initial.js';

/** @typedef {import('./hands.js').Hand} Hand */

/** A raised gold dot, or a lozenge. @param {CanvasRenderingContext2D} ctx @param {number} cx @param {number} cy
 * @param {number} r @param {boolean} [lozenge] */
export function goldDot(ctx, cx, cy, r, lozenge = false) {
  ctx.save();
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r * 1.1);
  g.addColorStop(0, css(GOLD_HI));
  g.addColorStop(0.6, css(GOLD_MID));
  g.addColorStop(1, css(GOLD_LO));
  ctx.fillStyle = g;
  ctx.strokeStyle = css(OUTLINE, 0.8);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  if (lozenge) {
    ctx.moveTo(cx, cy - r * 1.25);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r * 1.25);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** A ruled line, a little uneven, in an ink. @param {CanvasRenderingContext2D} ctx @param {number} x0
 * @param {number} x1 @param {number} y @param {number} width @param {string} ink @param {number} [alpha] */
export function ruled(ctx, x0, x1, y, width, ink, alpha = 0.95) {
  const rand = seeded(`${x0}${x1}${y}${width}`);
  ctx.save();
  ctx.strokeStyle = css(INKS[ink].dense, alpha);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const yy = y + (i && i < n ? 0.35 * gauss(rand) : 0);
    if (i) ctx.lineTo(x, yy);
    else ctx.moveTo(x, yy);
  }
  ctx.stroke();
  ctx.restore();
}

/** The double red rule under a heading, with gold at its middle. @param {CanvasRenderingContext2D} ctx
 * @param {number} x0 @param {number} x1 @param {number} y */
export function headRule(ctx, x0, x1, y) {
  ruled(ctx, x0, x1, y, 1.3, 'red');
  ruled(ctx, x0, x1, y + 7, 0.7, 'red');
  const xm = (x0 + x1) / 2;
  goldDot(ctx, xm, y + 3.5, 6.5, true);
  for (const dx of [-26, 26]) goldDot(ctx, xm + dx, y + 3.5, 3);
}

/** A red wax seal with an eight-pointed star pressed into it (the writing line's send mark).
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} r */
export function seal(ctx, x, y, r) {
  const rand = seeded('seal');
  ctx.save();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
  g.addColorStop(0, css([0.78, 0.24, 0.17]));
  g.addColorStop(0.55, css([0.55, 0.08, 0.06]));
  g.addColorStop(1, css([0.34, 0.03, 0.02]));
  ctx.fillStyle = g;
  ctx.beginPath();
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const rr = r * (1 + 0.05 * gauss(rand));
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  // the pressed rim, and the star
  ctx.strokeStyle = css([0.3, 0.03, 0.02], 0.9);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = css([0.36, 0.04, 0.03], 0.95);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r * 0.2 : r * 0.52;
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,236,220,0.5)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.42, y - r * 0.5, r * 0.18, r * 0.08, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The pen resting where the owner writes: a thin stroke of blue-black, leaning as the hand leans.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y the line's baseline */
export function pen(ctx, x, y) {
  ctx.save();
  ctx.strokeStyle = css(INKS.blueblack.dense, 0.85);
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 2, y + 8);
  ctx.lineTo(x + 9, y - 38);
  ctx.stroke();
  ctx.restore();
}

/** Draws the small fine-lined manuscript folio clip icon next to "attach". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y */
export function attachClip(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, 0.88);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(22, -4);
  ctx.lineTo(8, 10);
  ctx.arc(13, 15, 7, Math.PI * 0.75, Math.PI * 1.75, true);
  ctx.lineTo(31, -8);
  ctx.arc(25, -14, 9, -Math.PI * 0.25, Math.PI * 0.75, true);
  ctx.lineTo(6, 5);
  ctx.stroke();
  ctx.restore();
}

/** Draws a fine hand-inked voice / microphone glyph next to "voice". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {boolean} active */
export function voiceGlyph(ctx, x, y, active) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, active ? 1 : 0.86);
  ctx.fillStyle = css(INKS.red.dense, active ? 0.28 : 0.12);
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.roundRect(4, -15, 13, 21, 6.5);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(10.5, 1, 11.5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(10.5, 12.5);
  ctx.lineTo(10.5, 19);
  ctx.moveTo(5, 19);
  ctx.lineTo(16, 19);
  ctx.stroke();
  ctx.restore();
}

/** Draws a fine hand-inked magnifying glass glyph next to "find". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {boolean} active */
export function findGlyph(ctx, x, y, active) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, active ? 1 : 0.86);
  ctx.fillStyle = css(INKS.red.dense, active ? 0.18 : 0);
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(10, -2, 10, 0, Math.PI * 2);
  if (active) ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(17.5, 5.5);
  ctx.lineTo(25, 13);
  ctx.stroke();
  ctx.restore();
}

/** The catchword "This day", and its fleuron, at a page's foot (its right end at x).
 * @param {CanvasRenderingContext2D} ctx @param {number} x */
export function catchword(ctx, x) {
  const y = PAGE.H - 66;
  const fl = { face: 'EB Garamond', size: 46, ink: 'red' };
  const wf = widthOf(ctx, fl, '❧');
  line(ctx, fl, '❧', x, y + 4, { align: 'right' });
  line(ctx, NOTE, 'This day', x - wf - 12, y, { align: 'right' });
}

/** The note to the room: a hand drawn in red, pointing back, a manicule as a scribe drew one, and its words
 * (its left end at x). @param {CanvasRenderingContext2D} ctx @param {number} x */
export function roomNote(ctx, x) {
  ctx.save();
  ctx.translate(x, 64);
  ctx.strokeStyle = css(INKS.red.dense, 0.88);
  ctx.fillStyle = css(INKS.red.dense, 0.22);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.rect(56, -12, 14, 34);
  ctx.fill();
  ctx.moveTo(63, -12);
  ctx.lineTo(63, 22);
  ctx.moveTo(34, -4);
  ctx.lineTo(4, -4);
  ctx.quadraticCurveTo(-3, 0, 3, 4);
  ctx.lineTo(29, 4);
  ctx.moveTo(5, -4);
  ctx.quadraticCurveTo(9, -1, 10, -4);
  ctx.moveTo(34, -4);
  ctx.quadraticCurveTo(44, -12, 56, -10);
  ctx.moveTo(37, -3);
  ctx.quadraticCurveTo(45, 3, 54, 2);
  ctx.moveTo(29, 4);
  ctx.quadraticCurveTo(26, 9, 33, 10);
  ctx.quadraticCurveTo(29, 15, 36, 16);
  ctx.quadraticCurveTo(33, 21, 42, 21);
  ctx.quadraticCurveTo(50, 22, 56, 20);
  ctx.stroke();
  ctx.restore();
  line(ctx, NOTE, 'the room', x + 84, 74);
}

/** Wraps a list of labeled pill items across rows inside [x0, x1].
 * @param {CanvasRenderingContext2D} ctx @param {{ label: string, data: any }[]} items
 * @param {number} x0 @param {number} x1 @param {Hand} hand @param {number} padX @param {number} h */
export function wrapPills(ctx, items, x0, x1, hand, padX = 20, h = 44) {
  ctx.font = fontOf(hand);
  const gapX = 12;
  const gapY = 10;
  const maxW = x1 - x0;
  /** @type {{ x: number, y: number, w: number, h: number, label: string, data: any }[]} */
  const pills = [];
  let cx = x0;
  let cy = 0;
  for (const it of items) {
    const label = clipText(ctx, it.label, maxW - padX * 2);
    const w = Math.min(maxW, Math.ceil(ctx.measureText(label).width + padX * 2));
    if (cx > x0 && cx + w > x1) {
      cx = x0;
      cy += h + gapY;
    }
    pills.push({ x: cx, y: cy, w, h, label, data: it.data });
    cx += w + gapX;
  }
  return { pills, height: pills.length ? cy + h : 0 };
}

/** Draws a single pill button (crimson or sepia ink border, subtle warm wash, centered label).
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {string} label @param {{ ink?: 'red' | 'sepia', fill?: number, hand?: Hand, alpha?: number }} [o] */
export function drawPill(ctx, x, y, w, h, label, o = {}) {
  const a = o.alpha ?? 1;
  if (a <= 0.01) return;
  const ink = INKS[o.ink ?? 'sepia'];
  const hand = o.hand ?? { ...HANDS.body, size: 27, ink: o.ink ?? 'sepia' };
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = css(ink.thin, o.fill ?? 0.09);
  ctx.strokeStyle = css(ink.dense, 0.72);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h * 0.45);
  ctx.fill();
  ctx.stroke();
  ctx.font = fontOf(hand);
  ctx.fillStyle = css(ink.dense, 0.96);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}
