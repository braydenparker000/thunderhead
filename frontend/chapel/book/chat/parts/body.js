// @ts-check
// The reply's prose: its paragraphs, the first opened by a gilded initial (rose and blue by turns down the day),
// written by the pen as the reply arrives; and the tap on the whole reply (its actions), under its own buttons.
import { LEAD } from '../../geometry.js';
import { HANDS } from '../../hands.js';
import { drawPara, inkReach, penAt, setPara } from '../../text.js';

/** @typedef {import('../../text.js').Para} Para */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/**
 * The prose as laid out: each paragraph's top (item-local) and first character, and how far the pen has come.
 * @typedef {import('../../types.js').PartLayout & { paras: { para: Para, dy: number, cOff: number }[],
 *   reveal?: number }} BodyLayout
 */

/** How long wet ink shows after the pen leaves a word (ms): drawPara's drying, exp(-t / 900) > 0.02, rounded up. */
const DRYING = 3600;

/** Fields the reply's text adds to a reply item (item.rich and its kin go here). @typedef {{}} ReplyTextFields */
/** Hit kinds the reply's text adds (links, cites, code, picks...). @typedef {never} TextHit */

/** @type {import('../../types.js').Part<BodyLayout>} */
export const body = {
  layout(ctx, item, env, flow) {
    const { x0, x1 } = env;
    const chunks = item.text
      .split(/\n+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const ground = flow.nth % 2 ? 'blue' : 'rose';
    /** @type {BodyLayout['paras']} */
    const paras = [];
    let dy = flow.y;
    let totalChars = 0;
    chunks.forEach((chunk, idx) => {
      const para =
        idx === 0
          ? setPara(ctx, [{ text: chunk.slice(1) || ' ', hand: HANDS.body }], x0, x1, {
              drop: { letter: chunk.slice(0, 1).toUpperCase(), ground, lines: 2 },
            })
          : setPara(ctx, [{ text: chunk, hand: HANDS.body }], x0, x1);
      paras.push({ para, dy, cOff: totalChars });
      totalChars += para.chars;
      dy += para.height + (idx < chunks.length - 1 ? 10 : 0);
    });
    const reveal = penAt(item, totalChars, env.now);
    let shownEnd = dy;
    if (reveal != null && paras.length) {
      shownEnd = 2 * LEAD;
      for (const p of paras) {
        if (reveal <= p.cOff) break;
        const loc = reveal - p.cOff;
        const penWord = p.para.words.findLast((w) => w.c0 < loc);
        const ln = (penWord?.line ?? 0) + 1;
        const h = p.para.cap ? Math.max(2, ln) * LEAD : ln * LEAD;
        shownEnd = Math.max(shownEnd, p.dy + h);
      }
    }
    flow.y = dy;
    flow.textEnd = dy;
    flow.shownEnd = shownEnd;
    flow.reveal = reveal;
    flow.done = reveal == null || reveal >= totalChars;
    // the paragraphs the pen has reached, and the foot of their text
    let textBottom = 0;
    let top = 0;
    let bottom = 0;
    for (const p of paras) {
      const locReveal = reveal != null ? Math.max(0, reveal - p.cOff) : undefined;
      if (locReveal === 0 && reveal != null && p.cOff > 0) break;
      textBottom = Math.max(textBottom, p.dy + p.para.height);
      const ink = inkReach(p.para);
      top = Math.min(top, p.dy - ink.above);
      bottom = Math.max(bottom, p.dy + ink.below);
    }
    /** @type {LocalHit[]} */
    const hits = [];
    if (item.id && (item.rawBody || item.text)) {
      hits.push({
        kind: 'reply',
        id: item.id,
        rawBody: item.rawBody || item.text,
        ...(item.using?.length ? { using: item.using } : {}),
        x0,
        y0: -30,
        x1,
        y1: textBottom,
        clamp: 12,
        under: true,
      });
    }
    /** @type {BodyLayout} */
    const lay = { paras, reveal, hits, top, bottom };
    if (item.start != null) {
      const lps = item.lps || HANDS.body.lps || 26;
      lay.until = item.start + 700 + (totalChars / lps) * 1000 + DRYING;
      lay.live = env.now < lay.until;
    }
    return lay;
  },
  paint(ctx, item, part, env, y0) {
    const { now, fade, clip } = env;
    const reveal = part.reveal;
    const start = item.start;
    const lps = item.lps || HANDS.body.lps || 26;
    let busy = false;
    for (const p of part.paras) {
      const locReveal = reveal != null ? Math.max(0, reveal - p.cOff) : undefined;
      if (locReveal === 0 && reveal != null && p.cOff > 0) break;
      const going = drawPara(ctx, p.para, y0 + p.dy, { reveal: locReveal, start, now, lps, fade, clip });
      busy ||= start != null && going;
    }
    return { busy };
  },
};
