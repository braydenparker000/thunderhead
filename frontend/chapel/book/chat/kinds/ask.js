// @ts-check
// The owner's line: a red ℣ and their words in the asker's swash hand, line by line, their attachments tipped in
// above it, and under it why it waits (or "Waiting for signal…") in a small italic.
import { LEAD } from '../../geometry.js';
import { HANDS } from '../../hands.js';
import { drawPara, inkReach, setPara } from '../../text.js';
import { keyOf } from '../key.js';
import { attachmentHits, attachmentInk, layoutAttachments, paintAttachments } from '../parts/attachments.js';

/** @typedef {import('../../types.js').AskItem} AskItem */
/** @typedef {import('../../text.js').Para} Para */
/** @typedef {import('../parts/attachments.js').AttachLayout} AttachLayout */
/**
 * @typedef {import('../../types.js').ItemLayout & { paras: { para: Para, dy: number }[], att?: AttachLayout,
 *   attY: number, whyPara?: { para: Para, dy: number } }} AskLayout
 */

/** Fields the owner's line adds (its state's words, the send again...). @typedef {{}} AskFields */

/** @type {import('../../types.js').Kind<AskLayout>} */
export const ask = {
  layout(ctx, item, env) {
    const it = /** @type {AskItem} */ (item);
    const { x0, x1 } = env;
    const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0 + 42, x1) : undefined;
    const attY = -32;
    let y = 0;
    if (att) y += att.height;
    /** @type {AskLayout['paras']} */
    const paras = [];
    let last = 0;
    const lines = it.text
      .split(/\n+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (lines.length) {
      let dy = y;
      lines.forEach((txt, idx) => {
        const runs =
          idx === 0
            ? [
                { text: '℣', hand: HANDS.versicle },
                { text: txt, hand: HANDS.asker },
              ]
            : [{ text: txt, hand: HANDS.asker }];
        const para = setPara(ctx, runs, x0, x1);
        paras.push({ para, dy });
        last = dy + (para.lines - 1) * LEAD;
        dy += para.lines * LEAD + (idx < lines.length - 1 ? 8 : 0);
      });
      y = dy + 12;
    } else {
      const para = setPara(ctx, [{ text: '℣', hand: HANDS.versicle }], x0, x0 + 44);
      paras.push({ para, dy: 0 });
      last = Math.max(0, attY + (att?.height ?? 0) - 8);
      y += 8;
    }
    const sub = it.why || (it.state === 'queued' ? 'Waiting for signal…' : '');
    /** @type {{ para: Para, dy: number } | undefined} */
    let whyPara;
    if (sub) {
      const wp = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 27 } }], x0 + 44, x1, { lead: 34 });
      whyPara = { para: wp, dy: y + 2 };
      last = Math.max(last, whyPara.dy + wp.height - 14);
      y += wp.height + 8;
    }
    let top = 0;
    let bottom = 0;
    if (att) ({ top, bottom } = attachmentInk(att, attY));
    for (const p of whyPara ? [...paras, whyPara] : paras) {
      const ink = inkReach(p.para);
      top = Math.min(top, p.dy - ink.above);
      bottom = Math.max(bottom, p.dy + ink.below);
    }
    return {
      h: y,
      height: Math.max(LEAD, y),
      last,
      padTop: Math.max(0, -top),
      padBottom: Math.max(0, bottom - y),
      hits: att ? attachmentHits(att, attY) : [],
      paras,
      att,
      attY,
      whyPara,
      get key() {
        return keyOf('ask', it, env.x0, env.x1);
      },
    };
  },
  paint(ctx, _item, lay, env, y0) {
    const { now, fade, clip } = env;
    const r = lay.att ? paintAttachments(ctx, lay.att, lay.attY, env, y0) : undefined;
    const lps = HANDS.body.lps || 26;
    for (const p of lay.paras) drawPara(ctx, p.para, y0 + p.dy, { now, lps, fade, clip });
    if (lay.whyPara) drawPara(ctx, lay.whyPara.para, y0 + lay.whyPara.dy, { fade, clip });
    return r;
  },
};
