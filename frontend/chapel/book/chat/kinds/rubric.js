// @ts-check
// The hour's rubric, centred: a blue pilcrow and "At nine of the clock" in red, 8 pu below what came before.
import { LEAD } from '../../geometry.js';
import { HANDS } from '../../hands.js';
import { line, lineReach, widthOf } from '../../text.js';
import { keyOf } from '../key.js';

/** @typedef {import('../../types.js').RubricItem} RubricItem */

/** Fields an hour's rubric adds. @typedef {{}} RubricFields */

/** @type {import('../../types.js').Kind} */
export const rubric = {
  layout(_ctx, item, env) {
    const it = /** @type {RubricItem} */ (item);
    const reach = lineReach(Math.max(HANDS.rubric.size, HANDS.pilcrow.size));
    return {
      before: 8,
      h: LEAD + 4,
      height: LEAD,
      last: 0,
      padTop: reach.above,
      padBottom: Math.max(0, reach.below - (LEAD + 4)),
      hits: [],
      get key() {
        return keyOf('rubric', it, env.x0, env.x1);
      },
    };
  },
  paint(ctx, item, _lay, env, y0) {
    const it = /** @type {RubricItem} */ (item);
    const a = env.fade(y0);
    if (a < 0.01) return undefined;
    const xm = (env.x0 + env.x1) / 2;
    const w = widthOf(ctx, HANDS.rubric, it.text);
    line(ctx, HANDS.pilcrow, '¶', xm - w / 2 - 28, y0, { fade: () => a });
    line(ctx, HANDS.rubric, it.text, xm - w / 2, y0, { fade: () => a });
    return undefined;
  },
};
