// @ts-check
// An ONNX file (protocol buffers, onnx.proto) read into the segmentation runner's graph (ir.js): the subject network,
// U²-Netp (licenses/u2netp.txt), as exported from PyTorch at opset 11. Only what it uses is read: Conv, Relu, MaxPool,
// Resize (linear), Concat, Add, Sigmoid, and the small integer sums PyTorch writes to size each Resize like another
// tensor (Shape, Gather, Unsqueeze, Slice, Concat, Cast, Constant), which are worked out here once, the input's size
// being fixed. The graph ends at the first output (U²-Netp's fused map, d0).
import { node, Graph } from './ir.js';

/** The fields of one message: field number → values (numbers for varints and fixed, Uint8Array for bytes).
 * @param {Uint8Array} u8 @returns {Map<number, (number | bigint | Uint8Array)[]>} */
export function fields(u8) {
  const out = new Map(), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 0;
  const varint = () => { let v = 0n, s = 0n, b; do { b = u8[p++]; v |= BigInt(b & 127) << s; s += 7n; } while (b & 128); return v; };
  while (p < u8.length) {
    const key = Number(varint()), f = key >>> 3, t = key & 7;
    let v;
    if (t === 0) v = varint();
    else if (t === 1) { v = dv.getFloat64(p, true); p += 8; }
    else if (t === 5) { v = dv.getFloat32(p, true); p += 4; }
    else if (t === 2) { const n = Number(varint()); v = u8.subarray(p, p + n); p += n; }
    else throw new Error(`protobuf wire type ${t}`);
    if (!out.has(f)) out.set(f, []);
    out.get(f).push(v);
  }
  return out;
}
const text = (/** @type {any} */ b) => new TextDecoder().decode(b);
const signed = (/** @type {bigint} */ v) => Number(BigInt.asIntN(64, v));
/** Packed or repeated varints. @param {any[] | undefined} vs */
function ints(vs) {
  const out = /** @type {number[]} */ ([]);
  for (const v of vs || []) {
    if (v instanceof Uint8Array) { let p = 0; while (p < v.length) { let x = 0n, s = 0n, b; do { b = v[p++]; x |= BigInt(b & 127) << s; s += 7n; } while (b & 128); out.push(signed(x)); } }
    else out.push(signed(v));
  }
  return out;
}
/** A TensorProto: dims, and its values (floats; half codes for float16, f16.js; integers for int64/int32). @param {Uint8Array} u8
 * @returns {{ name: string, dims: number[], data: any, half?: boolean }} */
function tensor(u8) {
  const f = fields(u8), dims = ints(f.get(1)), type = Number(f.get(2)?.[0] ?? 1), raw = /** @type {Uint8Array | undefined} */ (f.get(9)?.[0]), n = dims.reduce((a, b) => a * b, 1);
  const name = f.has(8) ? text(f.get(8)?.[0]) : '';
  if (type === 10) {   // half floats (f16.js): kept as their codes
    if (!raw) throw new Error(`tensor ${name}: half floats not raw`);
    return { name, dims, data: new Uint16Array(raw.slice().buffer, 0, n), half: true };
  }
  if (type === 1) {
    if (raw) return { name, dims, data: new Float32Array(raw.slice().buffer, 0, n) };
    const fl = f.get(4) || [], data = new Float32Array(n);
    let k = 0; for (const v of fl) { if (v instanceof Uint8Array) { const d = new Float32Array(v.slice().buffer); data.set(d, k); k += d.length; } else data[k++] = Number(v); }
    return { name, dims, data };
  }
  if (type === 7 || type === 6) {
    if (raw) { const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), w = type === 7 ? 8 : 4; return { name, dims, data: Array.from({ length: raw.length / w }, (_, i) => (w === 8 ? Number(dv.getBigInt64(i * 8, true)) : dv.getInt32(i * 4, true))) }; }
    return { name, dims, data: ints(f.get(type === 7 ? 7 : 5)) };
  }
  throw new Error(`tensor ${name}: data type ${type}`);
}
/** A node's attributes by name. @param {any[]} list */
function attrs(list) {
  const out = /** @type {Record<string, any>} */ ({});
  for (const a of list || []) {
    const f = fields(a), name = text(f.get(1)?.[0]);
    if (f.has(8)) out[name] = ints(f.get(8));
    else if (f.has(3)) out[name] = signed(/** @type {bigint} */ (f.get(3)?.[0]));
    else if (f.has(2)) out[name] = f.get(2)?.[0];
    else if (f.has(4)) out[name] = text(f.get(4)?.[0]);
    else if (f.has(5)) out[name] = tensor(/** @type {Uint8Array} */ (f.get(5)?.[0]));
    else if (f.has(7)) out[name] = (f.get(7) || []).map(Number);
  }
  return out;
}

/** The network as the runner's graph, for an input of `shape` [c, h, w]. @param {Uint8Array} u8 @param {number[]} shape */
export function onnxGraph(u8, shape) {
  const model = fields(u8), gr = fields(/** @type {Uint8Array} */ (model.get(7)?.[0])), g = new Graph();
  const weights = new Map(), small = /** @type {Map<string, number[]>} */ (new Map());   // float initialisers; integer sums worked out
  const isW = (/** @type {any} */ t) => t.data instanceof Float32Array || t.half;
  for (const t of gr.get(5) || []) { const x = tensor(/** @type {Uint8Array} */ (t)); if (isW(x)) weights.set(x.name, x); else small.set(x.name, /** @type {number[]} */ (x.data)); }
  const inputs = (gr.get(11) || []).map((v) => text(fields(/** @type {Uint8Array} */ (v)).get(1)?.[0])).filter((n) => !weights.has(n));
  const outputs = (gr.get(12) || []).map((v) => text(fields(/** @type {Uint8Array} */ (v)).get(1)?.[0]));
  g.input = inputs[0]; g.shapes.set(g.input, shape);
  const uses = new Map();
  for (const raw of gr.get(1) || []) { const f = fields(/** @type {Uint8Array} */ (raw)); for (const b of f.get(1) || []) { const n = text(b); uses.set(n, (uses.get(n) || 0) + 1); } }
  for (const o of outputs) uses.set(o, (uses.get(o) || 0) + 1);
  const alias = new Map(), at = (/** @type {string} */ n) => alias.get(n) || n;
  for (const raw of gr.get(1) || []) {
    const f = fields(/** @type {Uint8Array} */ (raw)), ins = (f.get(1) || []).map(text), outs = (f.get(2) || []).map(text), op = text(f.get(4)?.[0]), a = attrs(f.get(5) || []);
    const y = outs[0], x = at(ins[0]), xs = /** @type {number[]} */ (g.shapes.get(x));
    const num = (/** @type {string} */ n) => small.get(n) ?? (g.shapes.has(at(n)) ? null : null);
    if (op === 'Constant') { const t = a.value; if (isW(t)) weights.set(y, t); else small.set(y, t.data); continue; }
    if (op === 'Shape') { small.set(y, [1, .../** @type {number[]} */ (xs)]); continue; }
    if (op === 'Gather') { const d = /** @type {number[]} */ (num(ins[0])), i = /** @type {number[]} */ (num(ins[1])); small.set(y, i.map((k) => d[k < 0 ? d.length + k : k])); continue; }
    if (op === 'Unsqueeze' || op === 'Cast') { small.set(y, /** @type {number[]} */ (num(ins[0]))); continue; }
    if (op === 'Slice') { const d = /** @type {number[]} */ (num(ins[0])), s = /** @type {number[]} */ (num(ins[1]))[0], e = /** @type {number[]} */ (num(ins[2]))[0]; small.set(y, d.slice(s, Math.min(d.length, e))); continue; }
    if (op === 'Concat' && ins.every((n) => small.has(n))) { small.set(y, ins.flatMap((n) => /** @type {number[]} */ (small.get(n)))); continue; }
    if (op === 'Conv') {
      const w = weights.get(ins[1]), b = ins[2] ? weights.get(ins[2]) : null, [O, I, kh, kw] = w.dims, [sh, sw] = a.strides || [1, 1], [dh, dw] = a.dilations || [1, 1], [pt, pl, pb, pr] = a.pads || [0, 0, 0, 0], groups = a.group || 1;
      const oh = Math.floor((xs[1] + pt + pb - (kh - 1) * dh - 1) / sh) + 1, ow = Math.floor((xs[2] + pl + pr - (kw - 1) * dw - 1) / sw) + 1;
      // half weights (f16.js) stay as their codes, `w16`/`b16`: gpu.js uploads them so, cpu.js widens them as it runs
      const ws = w.half ? { w: null, w16: w.data, b: null, b16: b ? b.data : null } : { w: w.data, b: b ? b.data : null };
      g.add(node('conv', [x], y, [O, oh, ow], { ...ws, O, I, kh, kw, sh, sw, dh, dw, pt, pl, groups }));
    } else if (op === 'Relu') {
      const prev = g.nodes[g.nodes.length - 1];
      if (prev && prev.output === x && prev.op === 'conv' && uses.get(x) === 1) { prev.lo = Math.max(0, prev.lo); alias.set(y, x); }
      else g.add(node('add0', [x], y, xs, { lo: 0 }));
    } else if (op === 'MaxPool') {
      const [kh, kw] = a.kernel_shape, [sh, sw] = a.strides || [1, 1], [pt, pl, pb, pr] = a.pads || [0, 0, 0, 0], r = a.ceil_mode ? Math.ceil : Math.floor;
      g.add(node('maxpool', [x], y, [xs[0], r((xs[1] + pt + pb - kh) / sh) + 1, r((xs[2] + pl + pr - kw) / sw) + 1], { kh, kw, sh, sw, pt, pl }));
    } else if (op === 'Resize') {
      if (a.mode !== 'linear') throw new Error(`Resize mode ${a.mode}`);
      const sizes = ins[3] ? small.get(ins[3]) : null;
      if (!sizes) throw new Error('a Resize by scales');
      const mode = a.coordinate_transformation_mode === 'align_corners' ? 'align' : a.coordinate_transformation_mode === 'asymmetric' ? 'asym' : 'half';
      g.add(node('resize', [x], y, [xs[0], sizes[2], sizes[3]], { mode }));
    } else if (op === 'Concat') {
      if (a.axis !== 1) throw new Error('a Concat not along channels');
      const ss = ins.map((n) => /** @type {number[]} */ (g.shapes.get(at(n))));
      g.add(node('concat', ins.map(at), y, [ss.reduce((s, v) => s + v[0], 0), ss[0][1], ss[0][2]]));
    } else if (op === 'Add') g.add(node('add', [x, at(ins[1])], y, xs));
    else if (op === 'Sigmoid') g.add(node('sigmoid', [x], y, xs));
    else throw new Error(`the subject network has an operation this runner does not know: ${op}`);
  }
  g.output = at(outputs[0]);
  return g;
}
