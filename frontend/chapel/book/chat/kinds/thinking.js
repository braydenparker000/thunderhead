// @ts-check
// The mind at work: a red fleuron that breathes, the work's title, a note, what it is using, and "stop" (a pill to
// tap, or "stopping…" once asked). Any kind of item the book does not know is laid out as this and draws nothing.
import { LEAD } from '../../geometry.js';
import { HANDS } from '../../hands.js';
import { drawPill } from '../../ornament.js';
import { drawPara, inkReach, line, setPara } from '../../text.js';
import { keyOf } from '../key.js';

/** @typedef {import('../../types.js').ThinkingItem} ThinkingItem */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/** @typedef {import('../../text.js').Para} Para */
/** @typedef {import('../../types.js').ItemLayout & { workParas: { title?: Para, note?: Para, using?: Para } }} ThinkingLayout */

/** Fields the working line adds. @typedef {{}} ThinkingFields */
/** Hit kinds the working line adds. @typedef {never} WorkingHit */

/** @type {import('../../types.js').Kind<ThinkingLayout>} */
export const thinking = {
  layout(ctx, item, env) {
    const it = /** @type {ThinkingItem} */ (item);
    const { x0, x1 } = env;
    const rightLim = it.stop && it.stop !== 'none' ? x1 - 150 : x1;
    const workParas = /** @type {{ title?: Para, note?: Para, using?: Para }} */ ({});
    let h = LEAD + 12;
    let dy = 0;
    // the fleuron reaches about 72 pu above the item's top and 65 below it
    let top = -72;
    let bottom = 65;
    if (it.title || it.note || it.using?.length) {
      if (it.title) {
        workParas.title = setPara(ctx, [{ text: it.title, hand: { ...HANDS.red, size: 30 } }], x0 + 82, rightLim, {
          lead: 36,
        });
        top = Math.min(top, -inkReach(workParas.title).above);
        bottom = Math.max(bottom, dy + inkReach(workParas.title).below);
        dy += workParas.title.height;
      }
      if (it.note) {
        workParas.note = setPara(ctx, [{ text: it.note, hand: { ...HANDS.italic, size: 27 } }], x0 + 82, rightLim, {
          lead: 34,
        });
        top = Math.min(top, dy - inkReach(workParas.note).above);
        bottom = Math.max(bottom, dy + inkReach(workParas.note).below);
        dy += workParas.note.height;
      }
      if (it.using?.length) {
        const names = it.using
          .slice(0, 3)
          .map((u) => u.label)
          .filter(Boolean)
          .join(' · ');
        if (names) {
          workParas.using = setPara(ctx, [{ text: names, hand: { ...HANDS.mono, size: 20 } }], x0 + 82, x1, {
            lead: 28,
          });
          bottom = Math.max(bottom, dy + 4 + inkReach(workParas.using).below);
          dy += workParas.using.height + 4;
        }
      }
      h = Math.max(h, dy + 16);
    }
    /** @type {LocalHit[]} */
    const hits = [];
    if (it.stop === 'button') {
      const bx = x1 - 122;
      const by = -24;
      hits.push({ kind: 'stop', x0: bx - 8, y0: by - 8, x1: bx + 130, y1: by + 50, fadeAt: 0, min: 0.05 });
    }
    const adv = h + 8;
    return {
      h: adv,
      height: h,
      last: h - 22,
      padTop: -top,
      padBottom: Math.max(0, bottom - adv),
      hits,
      workParas,
      live: true,
      until: Number.POSITIVE_INFINITY,
      get key() {
        return keyOf('thinking', it, env.x0, env.x1);
      },
    };
  },
  paint(ctx, item, lay, env, y0) {
    const it = /** @type {ThinkingItem} */ (item);
    const { x0, x1, now, fade, clip } = env;
    const { workParas } = lay;
    const t = (now - (it.start ?? 0)) / 1000;
    const a = fade(y0) * (0.45 + 0.4 * Math.sin(t * 2.4)) * Math.min(1, Math.max(0, t * 2));
    line(ctx, { face: 'EB Garamond', size: 66, ink: 'red' }, '❧', x0 + 2, y0 + 12, { fade: () => a });
    const fa = fade(y0);
    if (workParas?.title) drawPara(ctx, workParas.title, y0, { fade, clip });
    if (workParas?.note) {
      const ny = y0 + (workParas.title ? workParas.title.height : 0);
      drawPara(ctx, workParas.note, ny, { fade, clip });
    }
    if (workParas?.using) {
      const uy = y0 + (workParas.title?.height ?? 0) + (workParas.note?.height ?? 0) + 4;
      drawPara(ctx, workParas.using, uy, { fade, clip });
    }
    if (it.stop === 'button' && fa > 0.05) {
      const bx = x1 - 122;
      const by = y0 - 24;
      drawPill(ctx, bx, by, 122, 42, 'stop', { ink: 'red', fill: 0.12, alpha: fa });
    } else if (it.stop === 'stopping' && fa > 0.05) {
      line(ctx, { ...HANDS.italic, size: 26 }, 'stopping…', x1, y0 + 2, { align: 'right', fade: () => fa });
    }
    return { busy: true };
  },
};
