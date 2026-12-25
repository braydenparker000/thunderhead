// @ts-check
// Supercell, the network after Anvil: a U-Net of plain 3 × 3 layers at a third, a sixth and a twelfth of the sensor's
// size whose last layer is the picture itself (no bank of filters, which cost Anvil a fifth of its time). This file reads
// a network's file, says what its layers are, and lays its passes out for a window; the passes are net-super-wgsl.js's.
// Its runner has the same face as Anvil's (net-wino-v4.js `createApexV4Runner`): neural.js runs either.
// The trained weights are private and are not in this repository: net-super-store.js fetches them for the signed-in phone.
//
// The file: 'THSN', the length of a JSON head (u32), the head, spaces up to a multiple of 16, then every layer's weights
// and biases as half floats, in the layers' order (`layersOf`), [outputs][inputs][3][3] (a fold's: [outputs][inputs]; a
// keep's: [36 places of the sensor's pattern][red, green, blue][gates][5][5], then a number a gate). With `detail` in the
// head as much again follows: the same layers of the network that also draws likely fine texture (XD Detail). The two
// have one shape and every step between them is a network too, so any strength costs the time of none.
import { blendCode, endCode, foldCode, inCode, keepCode, mulCode, outCode, prepCode, restCode, shuffleCode } from './net-super-wgsl.js';

export const FORMAT_SUPER = 'thunderhead-supercell';
const MAGIC = 0x4e534854;   // 'THSN', least byte first

/** @typedef {{ format: string, name: string, c: number[], down: number[], mid: number, up: number[], bend?: number, anchor?: number, lastBend?: number, keep?: number, detail?: number, params: number }} Shape `bend`: works on the evener scale; `lastBend`: its last layer reads its input through the same bend as the layers before (a body grown from Anvil's); `anchor`: a site far above its noise is held to what was measured there
 * @typedef {{ kind: 'start' | 'block' | 'fold' | 'unfold' | 'end' | 'keep', scale: number, ci: number, co: number, at: number }} Layer `scale`: the one its input is at; `at`: where its weights begin, in numbers
 * @typedef {[GPUComputePipeline, GPUBindGroup, number, number, number, boolean, number]} Pass */

/** How many weights a layer has, its biases (or a keep's numbers a gate) not counted. @param {Pick<Layer, 'kind' | 'ci' | 'co'>} l */
export const weightsOf = (l) => l.ci * l.co * (l.kind === 'fold' ? 1 : l.kind === 'keep' ? 36 * 25 : 9);
/** The layers of a shape in the order they run and their weights lie in the file. @param {Pick<Shape, 'c' | 'down' | 'mid' | 'up' | 'keep'>} s */
export function layersOf(s) {
  const out = /** @type {Layer[]} */ ([]), last = s.c.length - 1;
  let at = 0;
  const add = (/** @type {Layer['kind']} */ kind, /** @type {number} */ scale, /** @type {number} */ ci, /** @type {number} */ co) => { const l = { kind, scale, ci, co, at }; out.push(l); at += weightsOf(l) + (kind === 'keep' ? ci : co); };
  add('start', 0, 32, s.c[0]);
  for (let i = 0; i < last; i++) {
    for (let k = 0; k < s.down[i]; k++) add('block', i, s.c[i], s.c[i]);
    add('fold', i, s.c[i] * 4, s.c[i + 1]);
  }
  for (let k = 0; k < s.mid; k++) add('block', last, s.c[last], s.c[last]);
  for (let i = last - 1; i >= 0; i--) {
    add('unfold', i + 1, s.c[i + 1], s.c[i] * 4);
    for (let k = 0; k < s.up[i]; k++) add('block', i, s.c[i], s.c[i]);
  }
  add('end', 0, s.c[0], 27 + 9 * (s.keep || 0));
  if (s.keep) add('keep', 0, s.keep, 3);
  return { layers: out, params: at };
}

/** A network's file, checked: its shape and its numbers, and those of its other end where it has one (`detail`). Throws where it is not whole. @param {ArrayBuffer} file @returns {{ shape: Shape, weights: Uint16Array, detail: Uint16Array | null }} */
export function readSuper(file) {
  const v = new DataView(file), bad = (/** @type {string} */ why) => new Error(`supercell: ${why}`);
  if (file.byteLength < 16 || v.getUint32(0, true) !== MAGIC) throw bad('not a network\'s file');
  const n = v.getUint32(4, true);
  if (n > 65536 || 8 + n > file.byteLength) throw bad('its head is not whole');
  const shape = /** @type {Shape} */ (JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, n)))), whole = (/** @type {unknown} */ x, /** @type {number} */ most) => Number.isInteger(x) && Number(x) > 0 && Number(x) <= most;
  const { c, down, up, mid } = shape;
  if (shape.format !== FORMAT_SUPER || !Array.isArray(c) || c.length < 2 || c.length > 4 || !c.every((x) => whole(x, 1024) && x % 8 === 0) || !whole(mid, 64)
    || ![down, up].every((a) => Array.isArray(a) && a.length === c.length - 1 && a.every((x) => whole(x, 32)))) throw bad('a shape this app does not know');
  if (![shape.bend, shape.anchor, shape.lastBend, shape.detail].every((x) => x === undefined || x === 0 || x === 1) || !(shape.keep === undefined || shape.keep === 0 || whole(shape.keep, 4)) || typeof shape.name !== 'string' || !/^Supercell/.test(shape.name)) throw bad('a kind this app does not know');
  const from = Math.ceil((8 + n) / 16) * 16, { params } = layersOf(shape);
  const ends = shape.detail ? 2 : 1;
  if (shape.params !== params || file.byteLength !== from + params * 2 * ends) throw bad(`${params * ends} numbers expected, ${(file.byteLength - from) / 2} there`);
  return { shape, weights: new Uint16Array(file, from, params), detail: shape.detail ? new Uint16Array(file, from + params * 2, params) : null };
}

// ── numbers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer);
/** A number as a half float's bits, to the nearest. @param {number} v */
export function toHalf(v) {
  F1[0] = v;
  const x = U1[0], sign = (x >>> 16) & 32768, e = ((x >> 23) & 255) - 112, m = x & 0x7fffff;
  if (e <= 0) return sign | (e < -10 ? 0 : ((m | 0x800000) + (1 << (13 - e))) >> (14 - e));
  const h = (e << 10) + ((m + 0x1000) >> 13);
  return sign | (h >= 31744 ? 31744 : h);
}
/** @param {number} h */
export const fromHalf = (h) => { const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15); return h & 32768 ? -v : v; };
let halves = /** @type {Float32Array | null} */ (null);
/** Every half float's value, made once (a network has millions to read). */
const halfTable = () => (halves ||= Float32Array.from({ length: 65536 }, (_, i) => fromHalf(i)));
/** @param {Float32Array} a @param {boolean} f16 */
export function asKept(a, f16) {
  if (!f16) return a;
  const F16 = /** @type {any} */ (globalThis).Float16Array;
  if (F16) return new Uint16Array(F16.from(a).buffer);
  const o = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = toHalf(a[i]);
  return o;
}

/** A 3 × 3 layer's weights at Winograd's 16 points, as the multiply reads them: [point][⌈co4 / 2⌉][ci4][2][4 inputs][4 outputs].
 * @param {Float32Array} w [co][ci][9] @param {number} ci @param {number} co */
export function packTiles(w, ci, co) {
  const ci4 = Math.ceil(ci / 4), oG = Math.ceil(Math.ceil(co / 4) / 2), step = oG * ci4 * 32, U = new Float32Array(16 * step), h = new Float64Array(12);
  for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) {
    const a = (o * ci + i) * 9, to = (((o >> 3) * ci4 + (i >> 2)) * 2 + ((o >> 2) & 1)) * 16 + (i & 3) * 4 + (o & 3);
    for (let c = 0; c < 3; c++) { const p = w[a + c], q = w[a + 3 + c], s = w[a + 6 + c]; h[c] = p; h[3 + c] = 0.5 * (p + q + s); h[6 + c] = 0.5 * (p - q + s); h[9 + c] = s; }
    for (let y = 0; y < 4; y++) { const p = h[y * 3], q = h[y * 3 + 1], s = h[y * 3 + 2], d = to + y * 4 * step; U[d] = p; U[d + step] = 0.5 * (p + q + s); U[d + 2 * step] = 0.5 * (p - q + s); U[d + 3 * step] = s; }
  }
  return U;
}
/** A fold's weights as its pass reads them: [⌈co4 / 2⌉][the finer picture's planes][which of the four pixels][2][4 inputs][4 outputs].
 * @param {Float32Array} w [co][ci], ci the four pixels of channel 0, then of channel 1 … @param {number} ci @param {number} co */
export function packFold(w, ci, co) {
  const planes = ci / 16, U = new Float32Array(Math.ceil(Math.ceil(co / 4) / 2) * planes * 128);
  for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) U[((((o >> 3) * planes + (i >> 4)) * 4 + (i & 3)) * 2 + ((o >> 2) & 1)) * 16 + ((i >> 2) & 3) * 4 + (o & 3)] = w[o * ci + i];
  return U;
}

/** A keep's numbers as its passes read them: for each of the 36 places, for each of the 5 × 5 sites round about, [4 gates][4 outputs];
 * then the gates' own numbers. @param {Float32Array} w [36][3][gates][25] @param {ArrayLike<number>} b @param {number} gates */
export function packKeep(w, b, gates) {
  const K = new Float32Array((36 * 25 + 1) * 16);
  for (let p = 0; p < 36; p++) for (let c = 0; c < 3; c++) for (let j = 0; j < gates; j++) for (let k = 0; k < 25; k++) K[((p * 25 + k) * 4 + j) * 4 + c] = w[((p * 3 + c) * gates + j) * 25 + k];
  for (let j = 0; j < gates; j++) K[36 * 25 * 16 + j] = b[j];
  return K;
}

// ── how a layer is cut ───────────────────────────────────────────────────────────────────────────────────────────────

/** Rows of tiles that go through a layer at a time: about 8 on a wide picture, 4 on a small one (the phone's own finding,
 * 24 Dec 2026), and of those near it the count that leaves the fewest lanes of a group of 16 with nothing to do.
 * @param {number} w @param {number} h the picture's size */
export function rowsFor(w, h) {
  const tw = Math.ceil(w / 2), tall = Math.ceil(h / 2), asked = w >= 160 ? 8 : 4;
  if (asked * 1.5 >= tall) return tall;
  let best = asked, most = 0;
  const all = [];
  for (let rows = Math.ceil(asked * 0.75); rows <= Math.min(tall, asked * 3); rows++) {
    let mul = 0, side = 0;
    for (let y = 0; y < tall; y += rows) { const t = Math.min(rows, tall - y); mul += 16 * Math.ceil(Math.ceil((tw * t) / 4) / 16); side += 64 * Math.ceil(tw / 16) * Math.ceil(t / 4); }
    const busy = 4 / (3 / ((tw * tall) / 4 / mul) + 1 / ((tw * tall) / side));   // (the multiply is most of the work: its lanes count for three)
    all.push([rows, busy]); most = Math.max(most, busy);
  }
  let near = Infinity;
  for (const [rows, busy] of all) if (busy >= 0.93 * most && Math.abs(rows - asked) < near) { near = Math.abs(rows - asked); best = rows; }
  return best;
}

// ── the runner ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Compiles a network and keeps its weights and working pictures on the GPU, for windows up to `win` pixels a side.
 * @param {GPUDevice} device @param {{ shape: Shape, weights: Uint16Array, detail?: Uint16Array | null }} net @param {{ win?: number, f16?: boolean }} [o] */
export async function createSuperRunner(device, net, o = {}) {
  const win = o.win || 1056, f16 = (o.f16 ?? true) && device.features.has('shader-f16'), wide = f16 ? 2 : 4, { shape } = net, { c } = shape, last = c.length - 1, bend = !!shape.bend, gates = shape.keep || 0;
  const mult = 3 * 2 ** last * 2;   // (twice what the folds ask: a pass reads four neighbours at a time, on every scale it folds)
  if (win % mult) throw new Error(`supercell: a window of ${win} is not a multiple of ${mult}`);
  const { layers } = layersOf(shape), S = GPUBufferUsage.STORAGE, D = GPUBufferUsage.COPY_DST;
  const pipe = (/** @type {string} */ code) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
  const [prep, first, into, mul, mulFull, back, shuffle, end, fold, rest, keep] = await Promise.all([prepCode(f16, win, bend), inCode(f16, false), inCode(f16, true), mulCode(f16), mulCode(f16, true), outCode(f16), shuffleCode(f16), endCode(f16, win, bend, gates), foldCode(f16), ...(gates ? [restCode(f16, win, bend, gates), keepCode(f16, win, bend)] : [])].map(pipe));
  const mine = /** @type {GPUBuffer[]} */ ([]);
  const buf = (/** @type {number} */ size, /** @type {number} */ usage = S) => { const b = device.createBuffer({ size: Math.max(32, Math.ceil(size / 16) * 16), usage }); mine.push(b); return b; };
  const put = (/** @type {Float32Array} */ a) => { const k = asKept(a, f16), b = buf(k.byteLength, S | D | GPUBufferUsage.COPY_SRC); device.queue.writeBuffer(b, 0, /** @type {any} */ (k)); return b; };
  const q4 = (/** @type {number} */ n) => Math.ceil(n / 4), side = (/** @type {number} */ i) => win / 3 / 2 ** i;
  /** Between the network's two ends: the weights as they are packed, at a strength from 0 to 1, on the GPU (packing only adds
   * and halves, so what lies between two packed sets is the packed set between). Nothing is done while the strength stays.
   * @param {{ now: GPUBuffer, plain: GPUBuffer, full: GPUBuffer }[]} mixes */
  const blender = async (mixes) => {
    const p = await pipe(blendCode(f16)), uni = buf(16, GPUBufferUsage.UNIFORM | D);
    const sets = mixes.map((m) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [m.plain, m.full, m.now, uni].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    let is = 0;
    return (/** @type {number} */ xd) => {
      const x = Math.max(0, Math.min(1, Number.isFinite(xd) ? xd : 0));
      if (x === is) return;
      is = x;
      const enc = device.createCommandEncoder();
      if (x === 0 || x === 1) for (const m of mixes) enc.copyBufferToBuffer(x ? m.full : m.plain, 0, m.now, 0, m.now.size);
      else {
        device.queue.writeBuffer(uni, 0, new Float32Array([x, 0, 0, 0]));
        const pass = enc.beginComputePass();
        pass.setPipeline(p);
        mixes.forEach((m, i) => { const n = Math.ceil(m.now.size / (4 * wide) / 64), across = Math.min(n, 256); pass.setBindGroup(0, sets[i]); pass.dispatchWorkgroups(across, Math.ceil(n / across)); });
        pass.end();
      }
      device.queue.submit([enc.finish()]);
    };
  };
  try {
    // the weights, layer by layer, the page let breathe between them (a phone packs some millions of numbers here)
    const table = halfTable(), packed = /** @type {{ U: GPUBuffer, B: GPUBuffer }[]} */ ([]), mixes = /** @type {{ now: GPUBuffer, plain: GPUBuffer, full: GPUBuffer }[]} */ ([]);
    let since = performance.now();
    for (const l of layers) {
      const n = weightsOf(l), own = l.kind === 'keep' ? l.ci : l.co;
      const pack = (/** @type {Uint16Array} */ all) => {
        const w = new Float32Array(n), b = new Float32Array(Math.ceil(own / 8) * 8);
        for (let i = 0; i < n; i++) w[i] = table[all[l.at + i]];
        for (let i = 0; i < own; i++) b[i] = table[all[l.at + n + i]];
        return [l.kind === 'fold' ? packFold(w, l.ci, l.co) : l.kind === 'keep' ? packKeep(w, b, gates) : packTiles(w, l.ci, l.co), b];
      };
      const plain = pack(net.weights), full = net.detail ? pack(net.detail) : null, [U, B] = plain.map((a, i) => { const now = put(a); if (full) mixes.push({ now, plain: put(a), full: put(full[i]) }); return now; });
      packed.push({ U, B });
      if (performance.now() - since > 12) { await new Promise((r) => setTimeout(r, 0)); since = performance.now(); }
    }
    const setXd = mixes.length ? await blender(mixes) : () => {};
    // two pictures a scale: what a layer reads and what it writes, turn about; the one the finer scales come back to stays put
    const pics = c.map((n, i) => { const size = side(i) ** 2 * Math.max(q4(n), i ? 0 : 8) * 4 * wide; return [buf(size), buf(size)]; });
    let vMost = 0, mMost = 0;
    for (const l of layers) if (l.kind !== 'fold' && l.kind !== 'keep') { const w = side(l.scale), n = Math.ceil((Math.ceil(w / 2) * Math.max(rowsFor(w, w), 24)) / 4) * 16 * 16 * wide; vMost = Math.max(vMost, n * q4(l.ci)); mMost = Math.max(mMost, n * q4(l.co)); }
    const said = gates ? buf(win * win * (3 + gates) * 4) : null, held = gates ? buf(win * win * 4 * wide) : null;   // the network's own word and its gates; what was measured less that
    const V = buf(vMost), M = buf(mMost), align = Math.max(256, device.limits?.minUniformBufferOffsetAlignment || 256);

    /** The passes that make a window. @param {{ mos: GPUBuffer, sig: GPUBuffer, clp: GPUBuffer, out: GPUBuffer, valid?: GPUBuffer }} io @param {number} vw @param {number} vh how much of it is filled */
    function buildPasses(io, vw, vh) {
      const W = Math.ceil(vw / mult) * mult, H = Math.ceil(vh / mult) * mult, sets = /** @type {number[][]} */ ([]);
      const ops = /** @type {{ p: GPUComputePipeline, b: GPUBuffer[], set: number, n: number[], key: number }[]} */ ([]);
      let key = 0;
      const op = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBuffer[]} */ b, /** @type {number} */ set, /** @type {number[]} */ n) => ops.push({ p, b, set, n, key });
      /** @param {Layer} l @param {{ U: GPUBuffer, B: GPUBuffer }} k @param {GPUBuffer} src @param {GPUBuffer} dst @param {GPUBuffer} [add] */
      const tiles = (l, k, src, dst, add) => {
        const w = W / 3 / 2 ** l.scale, h = H / 3 / 2 ** l.scale, tw = Math.ceil(w / 2), tall = Math.ceil(h / 2), rows = rowsFor(w, h), ci4 = q4(l.ci), co4 = q4(l.co), oG = Math.ceil(co4 / 2);
        key++;
        for (let y = 0; y < tall; y += rows) {
          const t = Math.min(rows, tall - y), nG = Math.ceil((tw * t) / 4), set = sets.push([w, h, ci4, co4, tw, y, t, nG, oG, l.kind === 'block' ? 1 : 0, vw, vh]) - 1, across = [Math.ceil(tw / 16), Math.ceil(t / 4)];
          op(l.kind === 'start' || (l.kind === 'end' && !shape.lastBend) ? first : into, [src, V], set, [...across, ci4]);
          op(l.kind === 'end' ? mulFull : mul, [V, k.U, M], set, [Math.ceil(nG / 16), Math.ceil(oG / 4), 16]);
          if (l.kind === 'end') op(end, [M, k.B, dst], set, [...across, co4]);
          else if (l.kind === 'unfold') op(shuffle, [M, /** @type {GPUBuffer} */ (add), k.B, dst], set, [...across, co4 / 4]);
          else op(back, [M, src, k.B, dst], set, [...across, co4]);
        }
      };
      const cur = pics.map(() => 0), here = (/** @type {number} */ i) => pics[i][cur[i]], next = (/** @type {number} */ i) => pics[i][1 - cur[i]], turn = (/** @type {number} */ i) => { cur[i] = 1 - cur[i]; };
      key++;
      op(prep, [io.mos, io.sig, io.clp, here(0)], sets.push([W / 3, H / 3, 8, 8, 0, 0, 0, 0, 0, 0, vw, vh]) - 1, [Math.ceil(W / 48), Math.ceil(H / 12), 1]);
      layers.forEach((l, n) => {
        const k = packed[n], i = l.scale;
        if (l.kind === 'fold') {
          const w = W / 3 / 2 ** (i + 1), h = H / 3 / 2 ** (i + 1), co4 = q4(l.co), rows = Math.max(4, Math.ceil(h / 4 / 4) * 4);
          key++;
          for (let y = 0; y < h; y += rows) { const t = Math.min(rows, h - y); op(fold, [here(i), k.U, k.B, here(i + 1)], sets.push([w, h, l.ci / 16, co4, 0, y, t, 0, Math.ceil(co4 / 2), 0, vw, vh]) - 1, [Math.ceil(w / 32), Math.ceil(t / 4), Math.ceil(co4 / 2)]); }
        } else if (l.kind === 'end') tiles(l, k, here(0), said || io.out);
        else if (l.kind === 'keep') {
          const Y = /** @type {GPUBuffer} */ (said), R = /** @type {GPUBuffer} */ (held), set = sets.push([W / 3, H / 3, 0, 0, 0, 0, 0, 0, 0, 0, vw, vh]) - 1;
          key++; op(rest, [io.mos, io.clp, Y, k.U, R], set, [Math.ceil(W / 16), Math.ceil(H / 4), 1]);
          key++; op(keep, [Y, R, k.U, io.out], set, [Math.ceil(vw / 16), Math.ceil(vh / 4), 1]);
        }
        else if (l.kind === 'unfold') { tiles(l, k, here(i), next(i - 1), here(i - 1)); turn(i - 1); }
        else { tiles(l, k, here(i), next(i)); turn(i); }
      });
      const uni = device.createBuffer({ size: sets.length * align, usage: GPUBufferUsage.UNIFORM | D }), all = new Uint32Array((sets.length * align) >> 2);
      sets.forEach((s, i) => all.set(s, (i * align) >> 2));
      device.queue.writeBuffer(uni, 0, all);
      const passes = ops.map(({ p, b, set, n, key: at }) => /** @type {Pass} */ ([p, device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [...b.map((buffer, binding) => ({ binding, resource: { buffer } })), { binding: b.length, resource: { buffer: uni, offset: set * align, size: 48 } }] }), n[0], n[1], n[2], false, at]));
      return { passes, destroy: () => uni.destroy() };
    }
    return { shape, win, f16, hasDetail: mixes.length > 0, setXd, buildPasses, destroy() { for (const b of mine) b.destroy(); } };
  } catch (err) { for (const b of mine) b.destroy(); throw err; }
}
