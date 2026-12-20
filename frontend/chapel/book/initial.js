// @ts-check
// The gilded initial (its own module so the text engine and the ornaments can both use it; ornament.js
// re-exports it).
import { css, GOLD_HI, GOLD_LO, GOLD_MID, GROUNDS, OUTLINE } from './inks.js';

/**
 * A gilded initial: a burnished gold letter on a painted ground, outlined, with white tracery and two marks
 * of the other colour. @param {CanvasRenderingContext2D} ctx @param {string} letter @param {number} x
 * @param {number} y top @param {number} side @param {'blue' | 'rose'} ground @param {number} [alpha]
 */
export function initial(ctx, letter, x, y, side, ground, alpha = 1) {
  const g = GROUNDS[ground];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = css(g.ground);
  ctx.fillRect(x, y, side, side);
  // a fine dark line round the ground, and a gold one inside it
  ctx.strokeStyle = css(OUTLINE);
  ctx.lineWidth = 1.3;
  ctx.strokeRect(x + 0.6, y + 0.6, side - 1.2, side - 1.2);
  ctx.strokeStyle = css(GOLD_MID);
  ctx.lineWidth = 1.6;
  const ins = side * 0.07;
  ctx.strokeRect(x + ins, y + ins, side - 2 * ins, side - 2 * ins);
  // white tracery: small curls in the corners, and dots along the gold line
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 1.1;
  const r = side * 0.09;
  /** @type {[number, number, number][]} */
  const corners = [
    [x + ins * 2 + r, y + ins * 2 + r, 0],
    [x + side - ins * 2 - r, y + ins * 2 + r, Math.PI / 2],
    [x + side - ins * 2 - r, y + side - ins * 2 - r, Math.PI],
    [x + ins * 2 + r, y + side - ins * 2 - r, -Math.PI / 2],
  ];
  for (const [cx, cy, a0] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0 + Math.PI, a0 + Math.PI * 2.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 1; i < 6; i++) {
    for (const [px, py] of [
      [x + (side * i) / 6, y + ins * 0.5],
      [x + (side * i) / 6, y + side - ins * 0.5],
      [x + ins * 0.5, y + (side * i) / 6],
      [x + side - ins * 0.5, y + (side * i) / 6],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // two marks of the other colour
  ctx.fillStyle = css(g.counter);
  for (const py of [y + ins * 2.2, y + side - ins * 2.2]) {
    ctx.beginPath();
    ctx.arc(x + side * 0.5, py, side * 0.028, 0, Math.PI * 2);
    ctx.fill();
  }
  // the gold letter: raised, so it throws a little shadow; burnished, so it is lighter where it faces up
  ctx.font = `${side * 0.84}px "Hours Initials", "EB Garamond", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const bx = x + side / 2;
  const by = y + side * 0.79;
  ctx.fillStyle = css([0.32, 0.25, 0.2], 0.55);
  ctx.fillText(letter, bx + side * 0.018, by + side * 0.026);
  const grad = ctx.createLinearGradient(x, y + side * 0.12, x + side * 0.3, y + side * 0.86);
  grad.addColorStop(0, css(GOLD_HI));
  grad.addColorStop(0.45, css(GOLD_MID));
  grad.addColorStop(0.7, css([0.9, 0.78, 0.45]));
  grad.addColorStop(1, css(GOLD_LO));
  ctx.fillStyle = grad;
  ctx.fillText(letter, bx, by);
  ctx.strokeStyle = css(OUTLINE, 0.9);
  ctx.lineWidth = 1.1;
  ctx.strokeText(letter, bx, by);
  ctx.restore();
}
