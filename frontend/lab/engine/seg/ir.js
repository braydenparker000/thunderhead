// @ts-check
// The segmentation runner's graph: what onnx.js and tflite.js read a network into and what cpu.js and gpu.js run.
// Every tensor is one picture of `c` channels, `h` × `w`, channels first, floats. Each node names its inputs and its
// one output, the output's shape, and its own numbers; every node's output is clamped to [lo, hi] (a fused ReLU, an
// int8 tensor's range). `plan` says when each tensor is last read, so a runner lets it go (U²-Netp's tensors are
// 26 MB at full size: kept all at once they would be half a gigabyte).

/** @typedef {'conv' | 'deconv' | 'maxpool' | 'avgpool' | 'resize' | 'concat' | 'slice' | 'add' | 'sub' | 'mul' | 'add0' | 'sigmoid' | 'psoftmax' | 'psum'} Op
 * `add0`: the input, clamped (a ReLU on its own). `resize`: bilinear, `mode` 'half' (half-pixel centres, PyTorch's and
 * TensorFlow's half_pixel_centers), 'align' (corners) or 'asym' (TensorFlow's legacy: src = dst · in / out); `nearest`
 * true: the nearest pixel instead (TensorFlow's RESIZE_NEAREST_NEIGHBOR, by the same mode). `deconv`: a transposed
 * convolution without padding (weights [O, I, kh, kw]). `add`/`sub`/`mul`: the second tensor the same shape, or
 * broadcast (`bc`): 'chan' (one channel, laid over every channel) or 'tile' ([C, bh, bw], tiled over the picture).
 * The patch attention of MobileViT-style networks (tflite.js): a picture cut in bh × bw patches is seen as P = bh·bw
 * pixel places by N patches; `psoftmax` is the softmax over the N patches for each place (each channel alone, beta 1),
 * `psum` the sum over them ([C, bh, bw]).
 * @typedef {{ op: Op, inputs: string[], output: string, shape: number[], lo: number, hi: number, [k: string]: any }} Node */

/** @param {Op} op @param {string[]} inputs @param {string} output @param {number[]} shape @param {Record<string, any>} [more] @returns {Node} */
export const node = (op, inputs, output, shape, more = {}) => ({ op, inputs, output, shape, lo: -Infinity, hi: Infinity, ...more });

export class Graph {
  constructor() {
    /** @type {Node[]} */ this.nodes = [];
    /** @type {Map<string, number[]>} */ this.shapes = new Map();
    this.input = ''; this.output = '';
  }
  /** @param {Node} n */
  add(n) {
    for (const i of n.inputs) if (!this.shapes.has(i)) throw new Error(`${n.op} reads ${i}, which nothing made`);
    if (n.shape.some((v) => !(v > 0))) throw new Error(`${n.op} → ${n.output}: shape ${n.shape}`);
    this.nodes.push(n); this.shapes.set(n.output, n.shape);
  }
  /** Only the nodes the output needs, in order; each tensor's last reader. */
  plan() {
    const need = new Set([this.output]), keep = /** @type {Node[]} */ ([]);
    for (let k = this.nodes.length - 1; k >= 0; k--) { const n = this.nodes[k]; if (need.has(n.output)) { keep.unshift(n); for (const i of n.inputs) need.add(i); } }
    const last = new Map();
    keep.forEach((n, k) => { for (const i of n.inputs) last.set(i, k); });
    last.set(this.output, Infinity);
    return { nodes: keep, last };
  }
  /** Multiply-adds of the convolutions (what the work is). */
  macs() { return this.nodes.filter((n) => n.op === 'conv').reduce((s, n) => s + n.shape[0] * n.shape[1] * n.shape[2] * n.I * n.kh * n.kw, 0); }
}

/** Where output (oy, ox) of a bilinear resize reads from, along one axis: [i0, i1, t]. @param {number} o @param {number} n
 * the input's size @param {number} m the output's @param {string} mode */
export function source(o, n, m, mode) {
  let s = mode === 'align' ? (m > 1 ? (o * (n - 1)) / (m - 1) : 0) : mode === 'asym' ? (o * n) / m : m > 1 ? ((o + 0.5) * n) / m - 0.5 : 0;
  s = Math.max(0, Math.min(n - 1, s));
  const i0 = Math.floor(s), i1 = Math.min(n - 1, i0 + 1);
  return [i0, i1, s - i0];
}
