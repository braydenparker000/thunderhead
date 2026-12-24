// @ts-check
// The light about many candles: what a lens (and the smoke over them) spreads of a whole crown of flames, far wider
// than the glow each has of its own (shaders.js `FLAME_FRAG`). The flames are gathered into knots that stand near one
// another; each frame those in sight are laid on the screen as one soft veil, worked out at the corners of a coarse net and
// drawn only where there is any, so it costs next to nothing and no picture is ever blurred.

import { lerp } from './math.js';

/** Metres within which flames make one knot; the most knots at once; the net's cells across and down. */
const NEAR = 2.4;
export const KNOTS = 20;
export const NET = [22, 46];
/** Which of the four flickers (space.js `flicker`) a flame keeps to: the desk's, the altar's, the crown's or the rest's.
 * @type {Record<string, number>} */
const STIRS = { desk: 0, near: 0, console: 0, altar: 1, corona: 2 };
/** @param {unknown} group */
export const stirOf = (group) => STIRS[String(group)] ?? 3;

/** @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program} prog @param {import('./room.js').Look} look
 * @param {(i: number, late: number) => boolean} burns */
export function createVeil(gl, prog, look, burns) {
  /** @type {Map<string, { at: number[], stir: number, own: number[] }>} */
  const by = new Map();
  for (const [i, f] of look.flames.entries()) {
    const at = [f[0], f[2], -f[1]];
    const key = `${f[4]} ${at.map((v) => Math.round(v / NEAR)).join()}`;
    const k = by.get(key) ?? { at: [0, 0, 0], stir: stirOf(f[4]), own: [] };
    k.own.push(i);
    k.at = k.at.map((v, n) => v + (at[n] - v) / k.own.length);
    by.set(key, k);
  }
  const knots = [...by.values()];
  const vao = gl.createVertexArray();
  /** How much of each knot burns in clear sight of a place. @type {Map<string, Float32Array>} */
  const known = new Map();
  let hour = -1;
  /** @param {string} id @param {number} late */
  const sight = (id, late) => {
    const step = Math.round(late * 60) / 60;
    if (step !== hour) known.clear();
    hour = step;
    let s = known.get(id);
    if (!s) {
      const seen = look.places[id]?.seen;
      s = Float32Array.from(knots, (k) =>
        k.own.reduce((n, i) => n + (seen?.[i] && burns(i, late) ? look.flames[i][3] ** 2 : 0), 0),
      );
      known.set(id, s);
    }
    return s;
  };
  const told = new Float32Array(KNOTS * 4);
  return {
    /** @param {{ canvas: { width: number, height: number }, viewProj: Float32Array, dots: number, from: string,
     *   to: string, share: number, late: number, live: number[] }} o `dots`: how many the picture has to a metre, a metre off */
    draw(o) {
      const [a, b] = [sight(o.from, o.late), sight(o.to, o.late)];
      const unit = Math.min(o.canvas.width, o.canvas.height) / 780;
      const m = o.viewProj;
      const all = knots.flatMap((k, i) => {
        const [x, y, z] = k.at;
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        const lit = lerp(a[i], b[i], o.share) * (1 + 4 * o.live[k.stir]);
        if (w < 0.25 || lit <= 0) return [];
        const p = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]].map((v) => v / w);
        const much = (lit * (o.dots / (w * unit)) ** 2) / 5;
        return Math.max(Math.abs(p[0]), Math.abs(p[1])) > 1.6 ? [] : [[p[0], p[1], 0.15 * (1 - Math.exp(-much / 900))]];
      });
      all.sort((p, q) => q[2] - p[2]);
      if (!all.length) return;
      told.fill(0);
      for (const [i, k] of all.slice(0, KNOTS).entries()) told.set(k, i * 4);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(prog.p);
      gl.uniform4fv(prog.u('uKnots'), told);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NET[0] * NET[1]);
      gl.bindVertexArray(null);
    },
  };
}
