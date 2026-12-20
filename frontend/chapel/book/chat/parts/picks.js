// @ts-check
// The reply's picks: "▶ Preview" pills for the music it names (up to four), "■ Stop" on the one playing.
import { HANDS } from '../../hands.js';
import { drawPill, wrapPills } from '../../ornament.js';

/** @typedef {import('../../types.js').LocalHit} LocalHit */
/**
 * @typedef {import('../../types.js').PartLayout & { pills: { x: number, y: number, w: number, h: number,
 *   label: string, data: any }[], dy: number }} PicksLayout
 */

/** @type {import('../../types.js').Part<PicksLayout>} */
export const picks = {
  below: true,
  layout(ctx, item, env, flow) {
    if (!item.picks?.length) return null;
    const wp = wrapPills(
      ctx,
      item.picks.slice(0, 4).map((id, idx) => ({
        label: item.picks && item.picks.length > 1 ? `▶ Preview ${idx + 1}` : '▶ Preview',
        data: id,
      })),
      env.x0,
      env.x1,
      { ...HANDS.body, size: 27, ink: 'red' },
      20,
      42,
    );
    const dy = flow.y;
    flow.y += wp.height + 14;
    /** @type {LocalHit[]} */
    const hits = wp.pills.map((pl) => {
      const y0 = dy + pl.y;
      const y1 = y0 + pl.h;
      return { kind: 'pick', id: pl.data, x0: pl.x, y0, x1: pl.x + pl.w, y1, span: [y0, y1] };
    });
    return { pills: wp.pills, dy, hits, top: dy - 4, bottom: dy + wp.height + 4 };
  },
  paint(ctx, _item, part, env, y0) {
    const { clip, fade } = env;
    for (const pl of part.pills) {
      const py = y0 + part.dy + pl.y;
      if (py > clip[1] || py + pl.h < clip[0]) continue;
      const on = env.playingPick === pl.data;
      drawPill(ctx, pl.x, py, pl.w, pl.h, on ? '■ Stop' : pl.label, {
        ink: 'red',
        fill: on ? 0.2 : 0.1,
        alpha: fade(py + pl.h / 2),
      });
    }
    return undefined;
  },
};
