// @ts-check
// The reply's apparatus, under its text once the pen is done: "Where to study" and its cites (up to five), the chip
// that opens a place in another app, the follow-ups and choices (up to four), and "How I got this".
import { fontOf, HANDS } from '../../hands.js';
import { drawPill, wrapPills } from '../../ornament.js';
import { line, lineReach, widthOf } from '../../text.js';

/** @typedef {import('../../types.js').LocalHit} LocalHit */
/** @typedef {{ x: number, y: number, w: number, h: number, label: string, data: any }} Pill */
/**
 * @typedef {import('../../types.js').PartLayout & { cites?: { pills: Pill[], dy: number },
 *   chip?: { w: number, h: number, label: string, dy: number }, follows?: { pills: Pill[], dy: number },
 *   usingDy?: number }} ApparatusLayout
 */

/** The hand of "Where to study" and "How I got this". */
const ASIDE = { ...HANDS.italic, size: 26 };

/** Fields the apparatus adds to a reply item. @typedef {{}} ReplyApparatusFields */
/** Hit kinds the apparatus adds (a seal, a reply's action...). @typedef {never} ApparatusHit */

/** @type {import('../../types.js').Part<ApparatusLayout>} */
export const apparatus = {
  below: true,
  layout(ctx, item, env, flow) {
    const { x0, x1 } = env;
    /** @type {ApparatusLayout} */
    const lay = { hits: [] };
    // the ink's top: the first pill's edge, or the heading or label above it (a reply without words starts here)
    let top = flow.y - 4;
    if (item.cites?.length) {
      const wp = wrapPills(
        ctx,
        item.cites.slice(0, 5).map((c) => ({ label: `§ ${c.label}`, data: c })),
        x0,
        x1,
        { ...HANDS.body, size: 26, ink: 'red' },
        16,
        38,
      );
      const dy = flow.y + 28;
      lay.cites = { pills: wp.pills, dy };
      top = Math.min(top, dy - 10 - lineReach(25).above);
      flow.y += 28 + wp.height + 14;
      for (const pl of wp.pills) {
        const y0 = dy + pl.y;
        const y1 = y0 + pl.h;
        lay.hits.push({
          kind: 'cite',
          ref: pl.data.ref,
          label: pl.data.label,
          x0: pl.x,
          y0,
          x1: pl.x + pl.w,
          y1,
          span: [y0, y1],
        });
      }
    }
    if (item.chip?.label) {
      const label = `→ ${item.chip.label}`;
      ctx.font = fontOf({ ...HANDS.body, size: 28, ink: 'red' });
      const w = Math.min(x1 - x0, Math.ceil(ctx.measureText(label).width + 40));
      const dy = flow.y;
      lay.chip = { w, h: 44, label, dy };
      flow.y += 58;
      lay.hits.push({ kind: 'chip', chip: item.chip, x0, y0: dy, x1: x0 + w, y1: dy + 44, meets: [dy, dy + 44] });
    }
    if (item.followups?.length) {
      const wp = wrapPills(
        ctx,
        item.followups.slice(0, 4).map((f) => ({ label: f.label, data: f })),
        x0,
        x1,
        { ...HANDS.body, size: 27, ink: 'sepia' },
        18,
        42,
      );
      const dy = flow.y;
      lay.follows = { pills: wp.pills, dy };
      flow.y += wp.height + 14;
      for (const pl of wp.pills) {
        const y0 = dy + pl.y;
        const y1 = y0 + pl.h;
        lay.hits.push({
          kind: 'followup',
          text: pl.data.label,
          replyId: item.id ?? '',
          x0: pl.x,
          y0,
          x1: pl.x + pl.w,
          y1,
          span: [y0, y1],
        });
      }
    }
    if (item.using?.length) {
      const uy = flow.y + 28;
      lay.usingDy = uy;
      top = Math.min(top, uy - lineReach(ASIDE.size).above);
      flow.y += 52;
      const uw = widthOf(ctx, ASIDE, `How I got this (${item.using.length}) ›`);
      lay.hits.push({
        kind: 'using',
        using: item.using,
        x0: x0 - 6,
        y0: uy - 28,
        x1: x0 + uw + 16,
        y1: uy + 14,
        fadeAt: uy,
        min: 0.03,
        within: uy,
      });
    }
    if (!lay.cites && !lay.chip && !lay.follows && lay.usingDy === undefined) return null;
    lay.top = top;
    lay.bottom = flow.y;
    return lay;
  },
  paint(ctx, item, part, env, y0) {
    const { x0, clip, fade } = env;
    const { cites, chip, follows, usingDy } = part;
    if (cites) {
      const hy = y0 + cites.dy - 10;
      const ha = fade(hy);
      if (ha > 0.02 && hy >= clip[0] && hy <= clip[1]) {
        line(ctx, { ...HANDS.italic, size: 25 }, 'Where to study', x0, hy, { fade: () => ha });
      }
      for (const pl of cites.pills) {
        const py = y0 + cites.dy + pl.y;
        if (py > clip[1] || py + pl.h < clip[0]) continue;
        drawPill(ctx, pl.x, py, pl.w, pl.h, pl.label, {
          ink: 'red',
          fill: 0.08,
          hand: { ...HANDS.body, size: 25, ink: 'red' },
          alpha: fade(py + pl.h / 2),
        });
      }
    }
    if (chip && item.chip) {
      const cy = y0 + chip.dy;
      if (cy <= clip[1] && cy + chip.h >= clip[0]) {
        drawPill(ctx, x0, cy, chip.w, chip.h, chip.label, {
          ink: 'red',
          fill: 0.14,
          hand: { ...HANDS.body, size: 27, ink: 'red' },
          alpha: fade(cy + chip.h / 2),
        });
      }
    }
    if (follows) {
      for (const pl of follows.pills) {
        const py = y0 + follows.dy + pl.y;
        if (py > clip[1] || py + pl.h < clip[0]) continue;
        drawPill(ctx, pl.x, py, pl.w, pl.h, pl.label, {
          ink: pl.data.choice ? 'red' : 'sepia',
          fill: pl.data.choice ? 0.11 : 0.07,
          alpha: fade(py + pl.h / 2),
        });
      }
    }
    if (usingDy !== undefined && item.using?.length) {
      const uy = y0 + usingDy;
      const ua = fade(uy);
      if (ua > 0.03 && uy >= clip[0] && uy <= clip[1]) {
        line(ctx, ASIDE, `How I got this (${item.using.length}) ›`, x0, uy, { fade: () => ua });
      }
    }
    return undefined;
  },
};
