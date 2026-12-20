// @ts-check
// "↓ newest": the way back down to the newest line, shown once the page is read back far enough.
import { drawPill } from '../ornament.js';

/** @typedef {import('../types.js').ChatEnv} ChatEnv */
/** @typedef {import('../types.js').PageHit} PageHit */

/** Draws the pill when the conversation is scrolled back more than 140 pu, and gives its tap (page pu).
 * @param {CanvasRenderingContext2D} ctx @param {ChatEnv} env @param {number} scroll @returns {PageHit | null} */
export function paintNewest(ctx, env, scroll) {
  if (!(scroll > 140)) return null;
  const nw = 154;
  const nh = 40;
  const nx = env.x1 - nw;
  const ny = env.endY - nh - 12;
  drawPill(ctx, nx, ny, nw, nh, '↓ newest', { ink: 'red', fill: 0.18, alpha: 0.96 });
  return { kind: 'newest', x0: nx - 10, y0: ny - 10, x1: nx + nw + 10, y1: ny + nh + 10 };
}
