// @ts-check
// A TensorFlow Lite file (a FlatBuffer, schema.fbs) read into the segmentation runner's graph (ir.js): the sky network,
// DeepLabV3+ MobileNetEdgeTPUV2-XS on 32 ADE20K classes (licenses/deeplab-edgetpu.txt), int8 as its authors released it.
// Only what that network uses is read. Weights and biases are taken back to floats (their scales and zero points) and
// laid out channels first; the activations run as floats, each clamped to the range its int8 tensor could hold, so the
// network computes what its quantised self would, less the rounding. The graph is cut at the class scores before the
// fused argmax (`stopAt`): the sky's probability comes from the scores, softly, for the edge-aware refinement to shape.
import { node, Graph } from './ir.js';

/** The flatbuffer's little readers. @param {Uint8Array} u8 */
function reader(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = (/** @type {number} */ p) => dv.getUint32(p, true), i32 = (/** @type {number} */ p) => dv.getInt32(p, true);
  /** Where field `i` of the table at `t` is, or 0 when absent. @param {number} t @param {number} i */
  const field = (t, i) => { const vt = t - i32(t), n = dv.getUint16(vt, true); return 4 + 2 * i < n ? dv.getUint16(vt + 4 + 2 * i, true) : 0; };
  const ref = (/** @type {number} */ t, /** @type {number} */ i) => { const o = field(t, i); return o ? t + o + u32(t + o) : 0; };
  return {
    dv, root: () => u32(0),
    /** @param {number} t @param {number} i @param {number} def @param {'u8'|'i8'|'u16'|'i32'|'u32'|'f32'} k */
    scalar(t, i, def, k) { const o = field(t, i); if (!o) return def; const p = t + o; return k === 'u8' ? dv.getUint8(p) : k === 'i8' ? dv.getInt8(p) : k === 'u16' ? dv.getUint16(p, true) : k === 'i32' ? i32(p) : k === 'u32' ? u32(p) : dv.getFloat32(p, true); },
    table: ref,
    /** A vector field: [where its items start, how many]. @param {number} t @param {number} i */
    vec(t, i) { const v = ref(t, i); return v ? [v + 4, u32(v)] : [0, 0]; },
    /** The tables of a vector of tables. @param {number} t @param {number} i */
    tables(t, i) { const [s, n] = this.vec(t, i); return Array.from({ length: n }, (_, k) => s + k * 4 + u32(s + k * 4)); },
    ints(/** @type {number} */ t, /** @type {number} */ i) { const [s, n] = this.vec(t, i); return Array.from({ length: n }, (_, k) => i32(s + k * 4)); },
    floats(/** @type {number} */ t, /** @type {number} */ i) { const [s, n] = this.vec(t, i); return Array.from({ length: n }, (_, k) => dv.getFloat32(s + k * 4, true)); },
    longs(/** @type {number} */ t, /** @type {number} */ i) { const [s, n] = this.vec(t, i); return Array.from({ length: n }, (_, k) => Number(dv.getBigInt64(s + k * 8, true))); },
    str(/** @type {number} */ t, /** @type {number} */ i) { const [s, n] = this.vec(t, i); return new TextDecoder().decode(u8.subarray(s, s + n)); },
    bytes(/** @type {number} */ t, /** @type {number} */ i) { const [s, n] = this.vec(t, i); return u8.subarray(s, s + n); },
  };
}

// schema.fbs BuiltinOperator codes this reader knows
const OPS = /** @type {Record<number, string>} */ ({ 34: 'PAD', 54: 'PRELU', 0: 'ADD', 1: 'AVERAGE_POOL_2D', 2: 'CONCATENATION', 3: 'CONV_2D', 4: 'DEPTHWISE_CONV_2D', 6: 'DEQUANTIZE', 14: 'LOGISTIC', 17: 'MAX_POOL_2D', 18: 'MUL', 19: 'RELU', 21: 'RELU6', 22: 'RESHAPE', 23: 'RESIZE_BILINEAR', 25: 'SOFTMAX', 39: 'TRANSPOSE', 41: 'SUB', 49: 'SPLIT', 67: 'TRANSPOSE_CONV', 74: 'SUM', 97: 'RESIZE_NEAREST_NEIGHBOR', 114: 'QUANTIZE' });

/** The file's first subgraph as plain records. @param {Uint8Array} u8 */
export function parseTflite(u8) {
  const r = reader(u8), m = r.root(), sg = r.tables(m, 2)[0], bufs = r.tables(m, 4);
  const codes = r.tables(m, 1).map((c) => Math.max(r.scalar(c, 0, 0, 'i8'), r.scalar(c, 3, 0, 'i32')));
  const tensors = r.tables(sg, 0).map((t) => {
    const q = r.table(t, 4), b = r.scalar(t, 2, 0, 'u32');
    return { shape: r.ints(t, 0), type: r.scalar(t, 1, 0, 'i8'), name: r.str(t, 3), data: b && bufs[b] && r.bytes(bufs[b], 0).length ? r.bytes(bufs[b], 0) : null,
      scale: q ? r.floats(q, 2) : [], zero: q ? r.longs(q, 3) : [], qdim: q ? r.scalar(q, 6, 0, 'i32') : 0 };
  });
  const ops = r.tables(sg, 3).map((o) => {
    const code = codes[r.scalar(o, 0, 0, 'u32')], opt = r.table(o, 4);
    return { op: OPS[code] || `#${code}`, inputs: r.ints(o, 1), outputs: r.ints(o, 2), opt, s: /** @param {number} i @param {number} d @param {'u8'|'i8'|'i32'|'f32'} [k] */ (i, d, k = 'i32') => (opt ? r.scalar(opt, i, d, k) : d) };
  });
  return { tensors, ops, inputs: r.ints(sg, 1), outputs: r.ints(sg, 2) };
}

/** A constant tensor's values as floats (dequantised per channel along `qdim`). @param {ReturnType<typeof parseTflite>['tensors'][number]} t */
export function values(t) {
  if (!t.data) throw new Error(`${t.name}: no data`);
  const d = t.data, n = t.shape.reduce((a, b) => a * b, 1), out = new Float32Array(n), dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const per = t.scale.length > 1, inner = per ? t.shape.slice(t.qdim + 1).reduce((a, b) => a * b, 1) : 1, chans = per ? t.shape[t.qdim] : 1;
  for (let i = 0; i < n; i++) {
    const c = per ? Math.floor(i / inner) % chans : 0, s = t.scale.length ? t.scale[c] : 1, z = t.zero.length ? t.zero[per ? c : 0] : 0;
    const q = t.type === 9 ? dv.getInt8(i) : t.type === 3 ? dv.getUint8(i) : t.type === 2 ? dv.getInt32(i * 4, true) : t.type === 0 ? dv.getFloat32(i * 4, true) : t.type === 1 ? half(dv.getUint16(i * 2, true)) : NaN;
    out[i] = t.type === 0 || t.type === 1 ? q : (q - z) * s;
  }
  return out;
}
/** A half float's value. @param {number} h */
function half(h) {
  const e = (h >> 10) & 31, f = h & 1023, sg = h & 32768 ? -1 : 1;
  return e === 0 ? sg * f * 2 ** -24 : e === 31 ? (f ? NaN : sg * Infinity) : sg * (1 + f / 1024) * 2 ** (e - 15);
}
/** The range an int8 (or uint8) tensor can hold, as floats; ±∞ for a float one. @param {ReturnType<typeof parseTflite>['tensors'][number]} t */
const range = (t) => (t.type === 9 || t.type === 3) && t.scale.length ? [((t.type === 9 ? -128 : 0) - t.zero[0]) * t.scale[0], ((t.type === 9 ? 127 : 255) - t.zero[0]) * t.scale[0]] : [-Infinity, Infinity];
/** A fused activation's clamp laid over a range. @param {number[]} lh @param {number} act */
const fused = (lh, act) => [act === 1 || act === 3 ? Math.max(0, lh[0]) : act === 2 ? Math.max(-1, lh[0]) : lh[0], act === 3 ? Math.min(6, lh[1]) : act === 2 ? Math.min(1, lh[1]) : lh[1]];
/** TensorFlow's SAME padding before the first pixel: [before, out]. @param {number} n @param {number} k @param {number} s @param {number} d @param {boolean} same */
function pad(n, k, s, d, same) {
  const ek = (k - 1) * d + 1;
  if (!same) return [0, Math.floor((n - ek) / s) + 1];
  const out = Math.ceil(n / s), total = Math.max(0, (out - 1) * s + ek - n);
  return [Math.floor(total / 2), out];
}

/** The network as the runner's graph: its input (channels first, floats as the int8 input means them: (p − 127) / 127.5
 * for p in 0..255, or as a float input is fed) up to the tensor `stopAt` names (the class scores), or to its output.
 *
 * MobileViT-style patch attention (MediaPipe's multiclass selfie network, nets.js `PEOPLE`) is read without moving a
 * pixel: TensorFlow cuts an H × W × C picture into bh × bw patches by RESHAPE [H/bh, bh, W/bw, bw·C], TRANSPOSE
 * [0, 2, 1, 3], RESHAPE [1, N, P, C], TRANSPOSE [0, 2, 1, 3] (P = bh·bw places, N patches), works on it with 1 × 1
 * convolutions, a softmax over the N patches and a sum over them, then puts it back by the same steps reversed. Here each
 * step only marks how the tensor is seen (`views`): the convolutions are the same 1 × 1s on the picture, the softmax and
 * the sum are ir.js `psoftmax` and `psum`, and the products broadcast (ir.js `bc`).
 * @param {Uint8Array} u8 @param {((name: string) => boolean) | null} stopAt */
export function tfliteGraph(u8, stopAt) {
  const f = parseTflite(u8), T = f.tensors, g = new Graph(), name = (/** @type {number} */ i) => `t${i}`;
  const chw = (/** @type {number} */ i) => { const s = T[i].shape; return s.length === 4 ? [s[3], s[1], s[2]] : s.length === 3 ? [s[2], s[0], s[1]] : s; };
  const inp = f.inputs[0];
  g.input = name(inp); g.shapes.set(g.input, chw(inp));
  const alias = new Map();   // QUANTIZE / DEQUANTIZE / RESHAPE that change nothing for floats: the same tensor
  const at = (/** @type {number} */ i) => alias.get(name(i)) || name(i);
  /** How a tensor is seen by the patch attention: 'u1', 'u2', 'u3' the steps of the cut, 'unf' cut ([1, P, N, C]),
   * 'score' a one-channel 'unf' laid as [1, P, 1, N] for its softmax, 'ctx' a sum over the patches ([C, bh, bw]). */
  const views = /** @type {Map<number, { k: string, bh: number, bw: number }>} */ (new Map());
  const NEXT = /** @type {Record<string, string>} */ ({ none: 'u1', u1: 'u2', u2: 'u3', u3: 'unf', unf: 'u3', score: 'unf' });
  let made = 0;
  /** A constant's floats, or null for a tensor the network makes. @param {number} i */
  const constant = (i) => (T[i].data ? values(T[i]) : null);
  // a constant kept as half floats (MediaPipe's face landmarks: weights DEQUANTIZE'd from float16 as it loads) is that constant
  for (const o of f.ops) if (o.op === 'DEQUANTIZE' && T[o.inputs[0]].data && T[o.inputs[0]].type === 1) T[o.outputs[0]] = { ...T[o.outputs[0]], data: T[o.inputs[0]].data, type: 1 };
  for (const o of f.ops) {
    const out = o.outputs[0], [lo, hi] = range(T[out]), x = o.inputs[0];
    if (o.op === 'DEQUANTIZE' && T[out].data) continue;   // (a constant: read where it is used)
    if (stopAt && T[out].name && stopAt(T[out].name)) { g.output = at(x); break; }
    const xs = /** @type {number[]} */ (g.shapes.get(at(x))), v = views.get(x);
    made = out;
    if (o.op === 'QUANTIZE' || o.op === 'DEQUANTIZE') { alias.set(name(out), at(x)); continue; }
    if (o.op === 'RESHAPE' || o.op === 'TRANSPOSE') {
      alias.set(name(out), at(x));
      const os = T[out].shape, from = v?.k || 'none';
      if (o.op === 'TRANSPOSE') { const perm = Array.from(values(T[o.inputs[1]])); if (perm.join() !== '0,2,1,3') throw new Error(`a transpose ${perm}`); views.set(out, { ...(/** @type {any} */ (v)), k: from === 'u1' ? 'u2' : from === 'u2' ? 'u1' : from === 'u3' ? 'unf' : 'u3' }); continue; }
      if (from === 'none' && os.length === 4 && os[0] !== 1) { const C = T[x].shape[3]; views.set(out, { k: 'u1', bh: os[1], bw: os[3] / C }); continue; }
      if (from === 'none' || from === 'u1') { views.delete(out); continue; }   // back to a picture (or a reshape that moves nothing)
      if (from === 'unf' && os[2] === 1 && T[x].shape[3] === 1) { views.set(out, { ...(/** @type {any} */ (v)), k: 'score' }); continue; }
      views.set(out, { ...(/** @type {any} */ (v)), k: from === 'u3' ? 'u2' : from === 'u2' ? 'u3' : NEXT[from] });
      continue;
    }
    if (o.op === 'SOFTMAX') {
      if (v?.k !== 'score') throw new Error('a softmax outside the patch attention');
      g.add(node('psoftmax', [at(x)], name(out), xs, { bh: v.bh, bw: v.bw })); views.set(out, v); continue;
    }
    if (o.op === 'SUM') {
      const axis = Array.from(values(T[o.inputs[1]]));
      if (v?.k !== 'unf' || axis.join() !== '2') throw new Error(`a sum over ${axis}`);
      g.add(node('psum', [at(x)], name(out), [xs[0], v.bh, v.bw], { bh: v.bh, bw: v.bw })); views.set(out, { ...v, k: 'ctx' }); continue;
    }
    if (o.op === 'TRANSPOSE_CONV') {
      const wt = T[o.inputs[1]], [O, kh, kw, I] = wt.shape, wv = values(wt), w = new Float32Array(O * I * kh * kw), sw = o.s(1, 1), sh = o.s(2, 1), src = o.inputs[2];
      for (let oc = 0; oc < O; oc++) for (let ic = 0; ic < I; ic++) for (let y = 0; y < kh; y++) for (let xx = 0; xx < kw; xx++) w[((oc * I + ic) * kh + y) * kw + xx] = wv[((oc * kh + y) * kw + xx) * I + ic];
      const ss = /** @type {number[]} */ (g.shapes.get(at(src))), bias = o.inputs.length > 3 && o.inputs[3] >= 0 && T[o.inputs[3]].data ? values(T[o.inputs[3]]) : null;
      if (o.s(0, 0, 'i8') === 0 && (kh !== sh || kw !== sw)) throw new Error('a padded transposed convolution');
      g.add(node('deconv', [at(src)], name(out), [O, (ss[1] - 1) * sh + kh, (ss[2] - 1) * sw + kw], { w, b: bias, O, I, kh, kw, sh, sw, lo, hi })); continue;
    }
    if ((o.op === 'ADD' || o.op === 'MUL') && constant(o.inputs[1])) {
      // a per-channel scale or shift: a 1 × 1 depthwise convolution
      const k = /** @type {Float32Array} */ (constant(o.inputs[1])), C = xs[0], [l2, h2] = fused([lo, hi], o.s(0, 0, 'i8'));
      if (k.length !== C && k.length !== 1) throw new Error(`a constant of ${k.length} for ${C} channels`);
      const per = (/** @type {number} */ c) => k[k.length === 1 ? 0 : c], mul = o.op === 'MUL';
      g.add(node('conv', [at(x)], name(out), xs, { w: Float32Array.from({ length: C }, (_, c) => (mul ? per(c) : 1)), b: mul ? null : Float32Array.from({ length: C }, (_, c) => per(c)), O: C, I: 1, kh: 1, kw: 1, sh: 1, sw: 1, dh: 1, dw: 1, pt: 0, pl: 0, groups: C, lo: l2, hi: h2 }));
      if (v) views.set(out, v);
      continue;
    }
    if (o.op === 'CONV_2D' || o.op === 'DEPTHWISE_CONV_2D') {
      const dw = o.op === 'DEPTHWISE_CONV_2D', wt = T[o.inputs[1]], [a, kh, kw, b] = wt.shape, same = o.s(0, 0, 'i8') === 0;
      const sw = o.s(1, 1), sh = o.s(2, 1), act = o.s(dw ? 4 : 3, 0, 'i8'), dwf = o.s(dw ? 5 : 4, 1), dhf = o.s(dw ? 6 : 5, 1);
      const O = dw ? b : a, perG = dw ? 1 : b, groups = xs[0] / perG, wv = values(wt), w = new Float32Array(O * perG * kh * kw);
      // [O, kh, kw, I] (a depthwise one's [1, kh, kw, O]) → [O, I, kh, kw]
      for (let oc = 0; oc < O; oc++) for (let ic = 0; ic < perG; ic++) for (let y = 0; y < kh; y++) for (let xx = 0; xx < kw; xx++)
        w[((oc * perG + ic) * kh + y) * kw + xx] = dw ? wv[(y * kw + xx) * O + oc] : wv[((oc * kh + y) * kw + xx) * perG + ic];
      const bias = o.inputs[2] >= 0 && T[o.inputs[2]].data ? values(T[o.inputs[2]]) : null;
      const [pt, oh] = pad(xs[1], kh, sh, dhf, same), [pl, ow] = pad(xs[2], kw, sw, dwf, same), [l2, h2] = fused([lo, hi], act);
      g.add(node('conv', [at(x)], name(out), [O, oh, ow], { w, b: bias, O, I: perG, kh, kw, sh, sw, dh: dhf, dw: dwf, pt, pl, groups, lo: l2, hi: h2 }));
      if (v) { if (kh !== 1 || kw !== 1) throw new Error('a wide convolution inside the patch attention'); views.set(out, v); }
    } else if (o.op === 'AVERAGE_POOL_2D' || o.op === 'MAX_POOL_2D') {
      const same = o.s(0, 0, 'i8') === 0, sw = o.s(1, 1), sh = o.s(2, 1), kw = o.s(3, 1), kh = o.s(4, 1), [l2, h2] = fused([lo, hi], o.s(5, 0, 'i8'));
      const [pt, oh] = pad(xs[1], kh, sh, 1, same), [pl, ow] = pad(xs[2], kw, sw, 1, same);
      g.add(node(o.op === 'AVERAGE_POOL_2D' ? 'avgpool' : 'maxpool', [at(x)], name(out), [xs[0], oh, ow], { kh, kw, sh, sw, pt, pl, lo: l2, hi: h2 }));
    } else if (o.op === 'ADD' || o.op === 'MUL' || o.op === 'SUB') {
      const [l2, h2] = fused([lo, hi], o.s(0, 0, 'i8')), v1 = views.get(o.inputs[1]), s1 = /** @type {number[]} */ (g.shapes.get(at(o.inputs[1])));
      const bc = v1?.k === 'ctx' ? 'tile' : s1[0] === 1 && xs[0] > 1 ? 'chan' : undefined;
      g.add(node(/** @type {import('./ir.js').Op} */ (o.op.toLowerCase()), [at(o.inputs[0]), at(o.inputs[1])], name(out), xs, { lo: l2, hi: h2, ...(bc ? { bc } : {}) }));
      if (v) views.set(out, v);
    } else if (o.op === 'CONCATENATION') {
      const axis = o.s(0, 0), rank = T[out].shape.length;
      if ((axis + rank) % rank !== rank - 1) throw new Error('a concatenation not along channels');
      g.add(node('concat', o.inputs.map(at), name(out), chw(out), { lo, hi }));
    } else if (o.op === 'SPLIT') {
      const src = at(o.inputs[1]), s = /** @type {number[]} */ (g.shapes.get(src)), n = o.outputs.length, c = s[0] / n;
      o.outputs.forEach((y, k) => g.add(node('slice', [src], name(y), [c, s[1], s[2]], { c0: k * c })));
    } else if (o.op === 'RESIZE_NEAREST_NEIGHBOR') {
      const [oh, ow] = Array.from(values(T[o.inputs[1]])), align = !!o.s(0, 0, 'u8'), half = !!o.s(1, 0, 'u8');
      g.add(node('resize', [at(x)], name(out), [xs[0], oh, ow], { mode: align ? 'align' : half ? 'half' : 'asym', nearest: true, lo, hi }));
    } else if (o.op === 'RESIZE_BILINEAR') {
      const [oh, ow] = Array.from(values(T[o.inputs[1]])), align = !!o.s(2, 0, 'u8'), half = !!o.s(3, 0, 'u8');
      g.add(node('resize', [at(x)], name(out), [xs[0], oh, ow], { mode: align ? 'align' : half ? 'half' : 'asym', lo, hi }));
    } else if (o.op === 'RELU' || o.op === 'RELU6' || o.op === 'LOGISTIC') {
      g.add(node(o.op === 'LOGISTIC' ? 'sigmoid' : 'add0', [at(x)], name(out), xs, { lo: Math.max(lo, 0), hi: o.op === 'RELU6' ? Math.min(6, hi) : hi }));
    } else if (o.op === 'PRELU') {
      // max(x, 0) + a · min(x, 0), from the runner's own steps: relu(x) − a · relu(−x)
      const a = values(T[o.inputs[1]]), C = xs[0], per = (/** @type {number} */ c) => a[a.length === 1 ? 0 : c], one = { O: C, I: 1, kh: 1, kw: 1, sh: 1, sw: 1, dh: 1, dw: 1, pt: 0, pl: 0, groups: C, b: null };
      g.add(node('add0', [at(x)], `${name(out)}p`, xs, { lo: 0, hi: Infinity }));
      g.add(node('conv', [at(x)], `${name(out)}n`, xs, { ...one, w: new Float32Array(C).fill(-1), lo: 0, hi: Infinity }));
      g.add(node('conv', [`${name(out)}n`], `${name(out)}m`, xs, { ...one, w: Float32Array.from({ length: C }, (_, c) => -per(c)), lo: -Infinity, hi: Infinity }));
      g.add(node('add', [`${name(out)}p`, `${name(out)}m`], name(out), xs, { lo, hi }));
    } else if (o.op === 'PAD') {
      // zeros after the channels (a residual's widening): the picture and a zero convolution's answer, side by side
      const p = Array.from(values(T[o.inputs[1]])), more = p[7];
      if (p.slice(0, 7).some((v) => v !== 0)) throw new Error(`a padding the runner does not know: ${p}`);
      g.add(node('conv', [at(x)], `${name(out)}z`, [more, xs[1], xs[2]], { w: new Float32Array(more * xs[0]), b: null, O: more, I: xs[0], kh: 1, kw: 1, sh: 1, sw: 1, dh: 1, dw: 1, pt: 0, pl: 0, groups: 1, lo: -Infinity, hi: Infinity }));
      g.add(node('concat', [at(x), `${name(out)}z`], name(out), [xs[0] + more, xs[1], xs[2]], { lo, hi }));
    } else if (o.op === 'RESHAPE') { alias.set(name(out), at(x)); }
    else throw new Error(`the network has an operation this runner does not know: ${o.op}`);
  }
  if (!stopAt) g.output = at(f.outputs[0] ?? made);
  if (!g.output) throw new Error('the class scores were not found');
  return g;
}
