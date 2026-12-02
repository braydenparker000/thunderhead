// @ts-check
// Half floats for the larger networks (nets.js `ISNET`): scripts/seg-model.mjs takes the authors' float32 ONNX file and
// rewrites only its weights as IEEE half floats (round to nearest even, the same bytes every time), so the phone
// downloads half as much and the GPU holds half as much; everything else in the file is copied byte for byte. onnx.js
// reads such a tensor (data type 10) as its 16-bit codes, gpu.js uploads them as they are (two to a word, unpacked in
// the shader) and cpu.js widens them exactly, so the two runners compute with the same weights.

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** A float's nearest half (its 16-bit code), ties to even, overflow to infinity. @param {number} v */
export function half(v) {
  f32[0] = v; const x = u32[0], sign = (x >>> 16) & 0x8000, e = (x >>> 23) & 0xff, m = x & 0x7fffff;
  if (e === 0xff) return sign | 0x7c00 | (m ? 0x200 : 0);
  let E = e - 127 + 15;
  if (E >= 0x1f) return sign | 0x7c00;
  if (E <= 0) {   // a subnormal half (or zero)
    if (E < -10) return sign;
    const mm = m | 0x800000, shift = 14 - E, q = mm >>> shift, rest = mm & ((1 << shift) - 1), mid = 1 << (shift - 1);
    return sign | (q + (rest > mid || (rest === mid && q & 1) ? 1 : 0));
  }
  let q = m >>> 13; const rest = m & 0x1fff;
  if (rest > 0x1000 || (rest === 0x1000 && q & 1)) { q++; if (q === 0x400) { q = 0; E++; if (E >= 0x1f) return sign | 0x7c00; } }
  return sign | (E << 10) | q;
}
/** A half's value. @param {number} h */
export function unhalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 0x1f) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}
/** Half codes widened to floats. @param {Uint16Array} h */
export const widen = (h) => { const out = new Float32Array(h.length); for (let i = 0; i < h.length; i++) out[i] = unhalf(h[i]); return out; };

// ---- the rewrite (protocol buffers, onnx.proto: ModelProto.graph = 7, GraphProto.initializer = 5,
//      TensorProto.data_type = 2, raw_data = 9; data type 1 FLOAT, 10 FLOAT16) ----
/** The top-level fields of a message as spans: [field, wire type, start of the key, start of the value, end]. @param {Uint8Array} u8 */
function spans(u8) {
  const out = /** @type {number[][]} */ ([]);
  let p = 0;
  const varint = () => { let v = 0, s = 1, b; do { b = u8[p++]; v += (b & 127) * s; s *= 128; } while (b & 128); return v; };
  while (p < u8.length) {
    const k0 = p, key = varint(), f = Math.floor(key / 8), t = key & 7, v0 = p;
    if (t === 0) varint(); else if (t === 1) p += 8; else if (t === 5) p += 4;
    else if (t === 2) { const n = varint(); out.push([f, t, k0, p, p + n]); p += n; continue; }
    else throw new Error(`protobuf wire type ${t}`);
    out.push([f, t, k0, v0, p]);
  }
  return out;
}
const varbytes = (/** @type {number} */ v) => { const b = []; do { let x = v % 128; v = Math.floor(v / 128); if (v) x |= 128; b.push(x); } while (v); return b; };
/** A length-delimited field. @param {number} f @param {Uint8Array} body */
const lenField = (f, body) => { const head = [...varbytes(f * 8 + 2), ...varbytes(body.length)], out = new Uint8Array(head.length + body.length); out.set(head); out.set(body, head.length); return out; };
const join = (/** @type {Uint8Array[]} */ parts) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/** A float tensor's weights as halves; any other tensor as it is. @param {Uint8Array} t */
function tensorHalf(t) {
  const s = spans(t), type = s.find((x) => x[0] === 2), raw = s.find((x) => x[0] === 9);
  if (!type || !raw || t[type[3]] !== 1) return t;
  const f = new Float32Array(t.slice(raw[3], raw[4]).buffer), h = new Uint16Array(f.length);
  for (let i = 0; i < f.length; i++) h[i] = half(f[i]);
  return join(s.map((x) => x[0] === 2 ? new Uint8Array([...varbytes(2 * 8), 10]) : x[0] === 9 ? lenField(9, new Uint8Array(h.buffer)) : t.subarray(x[2], x[4])));
}
/** An ONNX model with its float weights (initialisers) as halves; everything else byte for byte. @param {Uint8Array} model */
export function onnxToHalf(model) {
  return join(spans(model).map((x) => {
    if (x[0] !== 7 || x[1] !== 2) return model.subarray(x[2], x[4]);
    const g = model.subarray(x[3], x[4]);
    return lenField(7, join(spans(g).map((y) => (y[0] === 5 && y[1] === 2 ? lenField(5, tensorHalf(g.subarray(y[3], y[4]))) : g.subarray(y[2], y[4])))));
  }));
}
