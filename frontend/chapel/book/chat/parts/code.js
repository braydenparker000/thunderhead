// @ts-check
// The reply's code: up to four fenced blocks, each in a box with its language and a "copy" corner, under the text
// once the pen is done.
import { fontOf, HANDS, NOTE } from '../../hands.js';
import { css, INKS } from '../../inks.js';

/** @typedef {import('../../types.js').BookCode} BookCode */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/** @typedef {{ code: BookCode, lines: string[], truncated: boolean, x: number, w: number, h: number }} CodeBox */
/** @typedef {import('../../types.js').PartLayout & { codes: { box: CodeBox, dy: number }[] }} CodeLayout */

/** Measures a fenced code block so layout and drawing stay aligned.
 * @param {CanvasRenderingContext2D} ctx @param {BookCode} code @param {number} x0 @param {number} x1
 * @returns {CodeBox} */
export function layoutCode(ctx, code, x0, x1) {
  const maxLines = 14;
  const rawLines = code.text.replace(/\r/g, '').split('\n');
  const maxW = x1 - x0 - 36;
  ctx.font = fontOf(HANDS.mono);
  /** @type {string[]} */
  const lines = [];
  for (const raw of rawLines) {
    if (lines.length >= maxLines) break;
    let s = raw.replace(/\t/g, '  ');
    if (!s) {
      lines.push('');
      continue;
    }
    while (s.length && lines.length < maxLines) {
      if (ctx.measureText(s).width <= maxW) {
        lines.push(s);
        break;
      }
      let cut = Math.max(1, Math.floor((s.length * maxW) / Math.max(1, ctx.measureText(s).width)));
      while (cut > 1 && ctx.measureText(s.slice(0, cut)).width > maxW) cut--;
      while (cut < s.length && ctx.measureText(s.slice(0, cut + 1)).width <= maxW) cut++;
      lines.push(s.slice(0, cut));
      s = s.slice(cut);
    }
  }
  const truncated = rawLines.length > lines.length;
  const h = 44 + Math.max(1, lines.length) * 30 + (truncated ? 28 : 14);
  return { code, lines, truncated, x: x0, w: x1 - x0, h };
}

/** Draws a code box with its language label and a crimson "copy" corner.
 * @param {CanvasRenderingContext2D} ctx @param {CodeBox} box @param {number} y @param {number} alpha */
export function drawCodeBox(ctx, box, y, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = css(INKS.sepia.thin, 0.1);
  ctx.strokeStyle = css(INKS.sepia.dense, 0.55);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(box.x, y, box.w, box.h, 8);
  ctx.fill();
  ctx.stroke();
  // Subtle crimson margin bar
  ctx.fillStyle = css(INKS.red.dense, 0.55);
  ctx.fillRect(box.x, y + 6, 4, box.h - 12);
  // Header: lang & Copy tag
  ctx.font = fontOf({ ...HANDS.mono, size: 19 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.82);
  ctx.fillText(box.code.lang || 'code', box.x + 18, y + 26);
  ctx.font = fontOf({ ...NOTE, size: 24 });
  ctx.fillStyle = css(INKS.red.dense, 0.92);
  ctx.textAlign = 'right';
  ctx.fillText('copy', box.x + box.w - 18, y + 27);
  ctx.textAlign = 'left';
  // Code lines
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  let ly = y + 58;
  for (const ln of box.lines) {
    ctx.fillText(ln, box.x + 18, ly);
    ly += 30;
  }
  if (box.truncated) {
    ctx.font = fontOf({ ...HANDS.italic, size: 23 });
    ctx.fillStyle = css(INKS.sepia.dense, 0.82);
    ctx.fillText('… tap copy for full code', box.x + 18, y + box.h - 10);
  }
  ctx.restore();
}

/** @type {import('../../types.js').Part<CodeLayout>} */
export const code = {
  below: true,
  layout(ctx, item, env, flow) {
    if (!item.codeBlocks?.length) return null;
    /** @type {CodeLayout['codes']} */
    const codes = [];
    /** @type {LocalHit[]} */
    const hits = [];
    const top = flow.y;
    for (const cb of item.codeBlocks.slice(0, 4)) {
      const box = layoutCode(ctx, cb, env.x0, env.x1);
      const dy = flow.y;
      codes.push({ box, dy });
      hits.push({
        kind: 'code-copy',
        text: box.code.text,
        x0: box.x + box.w - 130,
        y0: dy - 4,
        x1: box.x + box.w + 4,
        y1: dy + 48,
        meets: [dy, dy + box.h],
        fadeAt: dy + box.h / 2,
        floor: 0.01,
      });
      flow.y += box.h + 14;
    }
    return { codes, hits, top: top - 4, bottom: flow.y - 10 };
  },
  paint(ctx, _item, part, env, y0) {
    const { clip, fade } = env;
    for (const c of part.codes) {
      const cy = y0 + c.dy;
      if (cy <= clip[1] && cy + c.box.h >= clip[0]) {
        drawCodeBox(ctx, c.box, cy, fade(cy + c.box.h / 2));
      }
    }
    return undefined;
  },
};
