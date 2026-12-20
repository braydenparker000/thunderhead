// @ts-check
// A note in red: the book's own word (a reminder with its star, a line from the night under "☾ Overnight", a plan),
// with its action under it: Retry, Undo, or How I talk.
import { HANDS } from '../../hands.js';
import { drawPill } from '../../ornament.js';
import { drawPara, inkReach, line, lineReach, runOn, setPara } from '../../text.js';
import { keyOf } from '../key.js';

/** @typedef {import('../../types.js').NoteItem} NoteItem */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/** @typedef {import('../../text.js').Para} Para */
/** @typedef {import('../../types.js').ItemLayout & { paras: { para: Para, dy: number }[] }} NoteLayout */

/** Fields a note adds (its Undo lines...). @typedef {{}} NoteFields */
/** Hit kinds a note adds. @typedef {never} NoteHit */

/** @type {import('../../types.js').Kind<NoteLayout>} */
export const note = {
  layout(ctx, item, env) {
    const it = /** @type {NoteItem} */ (item);
    const { x0, x1 } = env;
    let dy = 0;
    if (it.night) dy += 34;
    const prefix = it.reminder ? '✦ ' : '';
    const hand = { ...HANDS.red, size: HANDS.red.size * 0.88 };
    const para = setPara(ctx, runOn(prefix + it.text, hand), x0, x1, { lead: 42 });
    const actionSpace = it.retryId || it.undoId || it.settings ? 56 : 0;
    const h = dy + para.height + actionSpace;
    // its action, under the text
    const by = Math.max(0, dy + para.height) - 6;
    /** @type {LocalHit[]} */
    const hits = [];
    const vis = { fadeAt: by + 20, min: 0.05 };
    if (it.retryId) {
      hits.push({ kind: 'retry', id: it.retryId, x0: x0 - 6, y0: by - 6, x1: x0 + 148, y1: by + 46, ...vis });
    } else if (it.undoId) {
      hits.push({ kind: 'undo', id: it.undoId, x0: x0 - 6, y0: by - 6, x1: x0 + 138, y1: by + 46, ...vis });
    } else if (it.settings === 'mind') {
      hits.push({ kind: 'mind-settings', x0: x0 - 6, y0: by - 6, x1: x0 + 190, y1: by + 46, ...vis });
    }
    const ink = inkReach(para);
    const top = Math.min(dy - ink.above, it.night ? -lineReach(25).above : 0);
    const bottom = Math.max(dy + ink.below, hits.length ? by + 42 : 0);
    const adv = h + (actionSpace ? 22 : 14);
    return {
      h: adv,
      height: h,
      last: h - 14,
      padTop: Math.max(0, -top),
      padBottom: Math.max(0, bottom - adv),
      hits,
      paras: [{ para, dy }],
      get key() {
        return keyOf('note', it, env.x0, env.x1);
      },
    };
  },
  paint(ctx, item, lay, env, y0) {
    const it = /** @type {NoteItem} */ (item);
    const { x0, now, fade, clip } = env;
    if (it.night) {
      const na = fade(y0);
      if (na > 0.02) line(ctx, { ...HANDS.italic, size: 25 }, '☾ Overnight', x0, y0, { fade: () => na });
    }
    const lps = HANDS.body.lps || 26;
    let textBottom = y0;
    for (const p of lay.paras) {
      drawPara(ctx, p.para, y0 + p.dy, { now, lps, fade, clip });
      textBottom = Math.max(textBottom, y0 + p.dy + p.para.height);
    }
    const by = textBottom - 6;
    const ba = fade(by + 20);
    if (ba > 0.05) {
      if (it.retryId) {
        drawPill(ctx, x0, by, 140, 40, 'Retry', { ink: 'red', fill: 0.14, alpha: ba });
      } else if (it.undoId) {
        drawPill(ctx, x0, by, 130, 40, 'Undo', { ink: 'red', fill: 0.12, alpha: ba });
      } else if (it.settings === 'mind') {
        drawPill(ctx, x0, by, 184, 40, 'How I talk', { ink: 'red', fill: 0.12, alpha: ba });
      }
    }
    return undefined;
  },
};
