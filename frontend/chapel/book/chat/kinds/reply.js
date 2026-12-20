// @ts-check
// A reply: the composition of its parts. Each part lays itself out where the flow stands and moves it on; the parts
// marked `below` wait until the pen has finished the text, then stack under it. The order below is the order parts
// are laid out, painted and tapped.
import { LEAD } from '../../geometry.js';
import { keyOf } from '../key.js';
import { apparatus } from '../parts/apparatus.js';
import { attachments } from '../parts/attachments.js';
import { blocks } from '../parts/blocks.js';
import { body } from '../parts/body.js';
import { code } from '../parts/code.js';
import { picks } from '../parts/picks.js';

/** @typedef {import('../../types.js').ReplyItem} ReplyItem */
/** @typedef {import('../../types.js').ReplyFlow} ReplyFlow */
/** @typedef {import('../../types.js').Part<any>} AnyPart */
/** @typedef {import('../../types.js').ItemLayout & { parts: { part: AnyPart, lay: any }[] }} ReplyLayout */

/** The reply's parts, in order: attachments above the text, the text, then (once the pen is done) its code, picks,
 * blocks and apparatus. @type {AnyPart[]} */
export const PARTS = [attachments, body, code, picks, blocks, apparatus];

/** @type {import('../../types.js').Kind<ReplyLayout>} */
export const reply = {
  layout(ctx, item, env, at) {
    const it = /** @type {ReplyItem} */ (item);
    /** @type {ReplyFlow} */
    const flow = { y: 0, nth: at.nth, reveal: undefined, done: true, textEnd: 0, shownEnd: 0 };
    /** @type {ReplyLayout['parts']} */
    const parts = [];
    let below = false;
    let from = 0;
    for (const part of PARTS) {
      if (part.below) {
        if (!flow.done) continue;
        if (!below) {
          below = true;
          flow.y = flow.textEnd - 10;
          from = flow.y;
        }
      }
      const lay = part.layout(ctx, it, env, flow);
      if (lay) parts.push({ part, lay });
    }
    if (below && flow.y > from) flow.shownEnd = Math.max(flow.shownEnd, flow.y + 8);
    const h = flow.shownEnd + 24;
    let top = 0;
    let bottom = 0;
    let live = false;
    let until = Number.NEGATIVE_INFINITY;
    for (const { lay } of parts) {
      top = Math.min(top, lay.top ?? 0);
      bottom = Math.max(bottom, lay.bottom ?? 0);
      if (lay.live) live = true;
      if (lay.until !== undefined) until = Math.max(until, lay.until);
    }
    const pick = env.playingPick !== undefined && it.picks?.includes(env.playingPick) ? env.playingPick : null;
    /** @type {ReplyLayout} */
    const lay = {
      h,
      height: Math.max(LEAD, h),
      last: Math.max(0, flow.shownEnd - LEAD * 0.42),
      padTop: Math.max(0, -top),
      padBottom: Math.max(0, bottom - h),
      hits: parts.flatMap((p) => p.lay.hits),
      parts,
      get key() {
        return keyOf('reply', it, at.nth % 2, pick, env.x0, env.x1);
      },
    };
    if (live) lay.live = true;
    if (until > Number.NEGATIVE_INFINITY) lay.until = until;
    return lay;
  },
  paint(ctx, item, lay, env, y0) {
    const it = /** @type {ReplyItem} */ (item);
    let busy = false;
    let photos = false;
    for (const { part, lay: pl } of lay.parts) {
      const r = part.paint(ctx, it, pl, env, y0);
      if (r?.busy) busy = true;
      if (r?.photos) photos = true;
    }
    return { busy, photos };
  },
};
