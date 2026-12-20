// @ts-check
// Find on the conversation's page: a wash of antique gold behind every item whose words hold the query, deeper (with a
// red bar in the margin) behind the item found now. Painted under the item it marks.
import { css, INKS } from '../inks.js';

/** @typedef {import('../types.js').Item} Item */
/** @typedef {import('../types.js').ChatEnv} ChatEnv */

/** Washes the item whose top is at page y `yb`, if it holds the query.
 * @param {CanvasRenderingContext2D} ctx @param {{ item: Item, index: number, height: number }} entry
 * @param {ChatEnv} env @param {number} yb */
export function paintFind(ctx, entry, env, yb) {
  const { item, index, height } = entry;
  if (!env.find || item.kind === 'rubric' || item.kind === 'thinking') return;
  const { x0, x1 } = env;
  const hay = ((item.kind === 'reply' ? item.rawBody : '') || item.text || '').toLowerCase();
  if (!hay.includes(env.find.q)) return;
  const active = env.find.item === index;
  const ha = env.fade(yb + Math.min(height / 2, 120));
  if (ha > 0.02) {
    ctx.save();
    ctx.globalAlpha = ha;
    ctx.fillStyle = active ? 'rgba(208, 158, 52, 0.34)' : 'rgba(208, 158, 52, 0.16)';
    ctx.beginPath();
    ctx.roundRect(x0 - 12, yb - 32, x1 - x0 + 24, height + 6, 8);
    ctx.fill();
    if (active) {
      ctx.fillStyle = css(INKS.red.dense, 0.85);
      ctx.fillRect(x0 - 12, yb - 28, 5, height - 2);
    }
    ctx.restore();
  }
}
