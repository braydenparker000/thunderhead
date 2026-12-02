// @ts-check
// The segmentation graph (ir.js) run on the CPU: the reference the GPU runner (gpu.js) is checked against, what the
// unit tests run, and what a phone without WebGPU uses (slowly: seconds per network). A convolution adds each weight
// times a shifted input plane into the output plane, row by row, which keeps the inner loop a plain run of floats.
import { source } from './ir.js';
import { widen } from './f16.js';

/** @typedef {import('./ir.js').Node} Node */
/** One node's output from its inputs. @param {Node} n @param {Float32Array[]} xs @param {number[][]} ss their shapes */
export function run(n, xs, ss) {
  const [C, H, W] = n.shape, out = new Float32Array(C * H * W), x = xs[0], [xc, xh, xw] = ss[0];
  if (n.op === 'conv') {
    const { I, kh, kw, sh, sw, dh, dw, pt, pl, groups } = n, perOut = C / groups, plane = xh * xw;
    const w = n.w || widen(n.w16), b = n.b || (n.b16 ? widen(n.b16) : null);   // half weights (f16.js) widened exactly, for this node only
    for (let oc = 0; oc < C; oc++) {
      const o = out.subarray(oc * H * W, (oc + 1) * H * W), g = Math.floor(oc / perOut);
      if (b) o.fill(b[oc]);
      for (let ic = 0; ic < I; ic++) {
        const src = x.subarray((g * I + ic) * plane, (g * I + ic + 1) * plane);
        for (let ky = 0; ky < kh; ky++) for (let kx = 0; kx < kw; kx++) {
          const wv = w[((oc * I + ic) * kh + ky) * kw + kx];
          if (wv === 0) continue;
          const offX = kx * dw - pl, x0 = Math.max(0, Math.ceil(-offX / sw)), x1 = Math.min(W, Math.floor((xw - 1 - offX) / sw) + 1);
          for (let oy = 0; oy < H; oy++) {
            const iy = oy * sh - pt + ky * dh;
            if (iy < 0 || iy >= xh) continue;
            const row = iy * xw + offX, orow = oy * W;
            if (sw === 1) for (let ox = x0; ox < x1; ox++) o[orow + ox] += wv * src[row + ox];
            else for (let ox = x0; ox < x1; ox++) o[orow + ox] += wv * src[row + ox * sw];
          }
        }
      }
    }
  } else if (n.op === 'maxpool' || n.op === 'avgpool') {
    const { kh, kw, sh, sw, pt, pl } = n, max = n.op === 'maxpool';
    for (let c = 0; c < C; c++) for (let oy = 0; oy < H; oy++) for (let ox = 0; ox < W; ox++) {
      let acc = max ? -Infinity : 0, cnt = 0;
      for (let ky = 0; ky < kh; ky++) { const iy = oy * sh - pt + ky; if (iy < 0 || iy >= xh) continue;
        for (let kx = 0; kx < kw; kx++) { const ix = ox * sw - pl + kx; if (ix < 0 || ix >= xw) continue; const v = x[(c * xh + iy) * xw + ix]; acc = max ? Math.max(acc, v) : acc + v; cnt++; } }
      out[(c * H + oy) * W + ox] = max ? acc : acc / Math.max(1, cnt);
    }
  } else if (n.op === 'resize') {
    const ys = Array.from({ length: H }, (_, o) => source(o, xh, H, n.mode)), xs2 = Array.from({ length: W }, (_, o) => source(o, xw, W, n.mode));
    for (let c = 0; c < C; c++) for (let oy = 0; oy < H; oy++) {
      const [y0, y1, ty] = ys[oy], r0 = (c * xh + y0) * xw, r1 = (c * xh + y1) * xw;
      for (let ox = 0; ox < W; ox++) { const [a, bb, tx] = xs2[ox], top = x[r0 + a] + (x[r0 + bb] - x[r0 + a]) * tx, bot = x[r1 + a] + (x[r1 + bb] - x[r1 + a]) * tx; out[(c * H + oy) * W + ox] = top + (bot - top) * ty; }
    }
  } else if (n.op === 'concat') {
    let at = 0;
    for (const t of xs) { out.set(t, at); at += t.length; }
  } else if (n.op === 'slice') out.set(x.subarray(n.c0 * xh * xw, (n.c0 + C) * xh * xw));
  else if (n.op === 'add' || n.op === 'sub' || n.op === 'mul') {
    const y = xs[1], k = n.op;
    for (let i = 0; i < out.length; i++) out[i] = k === 'add' ? x[i] + y[i] : k === 'sub' ? x[i] - y[i] : x[i] * y[i];
  } else if (n.op === 'sigmoid') for (let i = 0; i < out.length; i++) out[i] = 1 / (1 + Math.exp(-x[i]));
  else if (n.op === 'add0') out.set(x);
  else throw new Error(`no CPU kernel for ${n.op}`);
  if (n.lo > -Infinity || n.hi < Infinity) for (let i = 0; i < out.length; i++) out[i] = Math.min(n.hi, Math.max(n.lo, out[i]));
  void xc;
  return out;
}

/** The whole graph on the CPU. `tick` is awaited between nodes (a cancel is heard there). @param {import('./ir.js').Graph} g
 * @param {Float32Array} input @param {() => Promise<void> | void} [tick] */
export async function runCpu(g, input, tick) {
  const { nodes, last } = g.plan(), live = new Map([[g.input, input]]);
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k];
    live.set(n.output, run(n, n.inputs.map((i) => /** @type {Float32Array} */ (live.get(i))), n.inputs.map((i) => /** @type {number[]} */ (g.shapes.get(i)))));
    for (const i of n.inputs) if ((last.get(i) ?? -1) <= k) live.delete(i);
    if (tick) await tick();
  }
  return /** @type {Float32Array} */ (live.get(g.output));
}
