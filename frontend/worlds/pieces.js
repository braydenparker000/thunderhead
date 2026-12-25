// @ts-check
// The live room cut into some thousands of small pieces, so that a walk draws only what is in view. The phone cuts it itself as
// the room comes in (`cut`: under a second in all), or finds it cut, each piece also in coarser copies for what is far away, never
// straying by as much as a dot, in a release that has `room/parts.bin` (`open`; scripts/worlds/parts.mjs makes it).

/** @typedef {{ n: number, box: Float32Array, count: Int32Array, at: Int32Array }} Pieces a section's: how many, the
 * box of each (least x, y, z, then greatest), and for each and each of its copies how many indices and where (bytes) */

/** What is in the file, opened (`gunzip`ped already). @param {ArrayBuffer} file @param {{ wide: number }[]} sections
 * @returns {{ errors: number[], size: number, cuts: Pieces[], fill: (i: number) => { at: number, list: Uint16Array | Uint32Array } }}
 *   `size`: bytes for all the triangles; `fill(i)`: a section's, and where they go */
export function open(file, sections) {
  const n = new DataView(file).getUint32(0, true);
  /** @type {{ errors: number[], sections: { at: number, pieces: number[][] }[] }} */
  const { errors, sections: table } = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, n)));
  const K = errors.length;
  let from = 4 + n;
  let size = 0;
  /** @type {{ at: number, from: number, all: number, wide: number }[]} */
  const runs = [];
  const cuts = table.map(({ at, pieces }, s) => {
    const wide = sections[s].wide ? 4 : 2;
    const cut = {
      n: pieces.length,
      box: new Float32Array(pieces.length * 6),
      count: new Int32Array(pieces.length * K),
      at: new Int32Array(pieces.length * K),
    };
    let next = at;
    for (let k = 0; k < K; k++)
      for (const [i, p] of pieces.entries()) {
        const j = i * K + k;
        const c = p[6 + k] ?? 0;
        // none of its own: the finer one serves
        cut.count[j] = c || cut.count[j - 1];
        cut.at[j] = c ? next : cut.at[j - 1];
        next += c * wide;
      }
    for (const [i, p] of pieces.entries()) cut.box.set([p[0], p[1], p[2], p[0] + p[3], p[1] + p[4], p[2] + p[5]], i * 6);
    const all = (next - at) / wide;
    runs.push({ at, from, all, wide });
    from += all * 3;
    size = Math.max(size, next);
    return cut;
  });
  return {
    errors,
    size,
    cuts,
    fill(i) {
      // each number is told by its step from the last: the steps' lowest bytes first, then the middle ones, then the highest
      const { at, from, all, wide } = runs[i];
      const b = new Uint8Array(file, from, all * 3);
      const list = wide === 4 ? new Uint32Array(all) : new Uint16Array(all);
      for (let j = 0, v = 0; j < all; j++) {
        const z = b[j] | (b[j + all] << 8) | (b[j + 2 * all] << 16);
        v += (z >>> 1) ^ -(z & 1);
        list[j] = v;
      }
      return { at, list };
    },
  };
}

/** The four sides of what is seen and the eye's own plane, as five planes (a, b, c, d: inside where it is not below
 * nought). @param {Float32Array} m */
export const sides = (m) =>
  Float32Array.from(
    [
      [1, 0],
      [-1, 0],
      [1, 1],
      [-1, 1],
      [0, 0],
    ].flatMap(([s, k]) => [0, 4, 8, 12].map((c) => m[c + 3] + s * m[c + k])),
  );

/** Triangles a piece, about. */
const EACH = 420;
/** Every third bit of a number under 1024. */
const spread = (/** @type {number} */ v) => {
  v = (v | (v << 16)) & 0x30000ff;
  v = (v | (v << 8)) & 0x300f00f;
  v = (v | (v << 4)) & 0x30c30c3;
  return (v | (v << 2)) & 0x9249249;
};
/** A section's own triangles in pieces, those near one another together. @param {ArrayBuffer} all @param {{ wide: number,
 * lo: number[], sz: number[], nv: number, ni: number, pos: number, idx: number }} s @param {number} base where its triangles are to go
 * @returns {{ own: Pieces, list: Uint16Array | Uint32Array }} */
export function cut(all, s, base) {
  const { ni, sz, lo } = s;
  const nt = ni / 3;
  const idx = s.wide ? new Uint32Array(all, s.idx, ni) : new Uint16Array(all, s.idx, ni);
  const P = new Uint16Array(all, s.pos, s.nv * 4);
  const m = sz.map((v) => v / 65535);
  const [x, y, z] = m.map((v) => ((v / (Math.max(...sz) || 1)) * 1023) / 3);
  // each by where it lies, on a line that winds through all of the room and keeps together what is
  const row = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [idx[t * 3] * 4, idx[t * 3 + 1] * 4, idx[t * 3 + 2] * 4];
    const at = (/** @type {number} */ k, /** @type {number} */ by) => spread((P[a + k] + P[b + k] + P[c + k]) * by);
    row[t] = (at(0, x) + at(1, y) * 2 + at(2, z) * 4) * 2 ** 21 + t;
  }
  row.sort();
  const n = Math.max(1, Math.round(nt / EACH));
  const own = { n, box: new Float32Array(n * 6), count: new Int32Array(n), at: new Int32Array(n) };
  const list = s.wide ? new Uint32Array(ni) : new Uint16Array(ni);
  for (let i = 0, j = 0; i < n; i++) {
    const b = [65535, 65535, 65535, 0, 0, 0];
    own.at[i] = base + j * list.BYTES_PER_ELEMENT;
    // (in their first order within it, in which the graphics card has most of their points at hand)
    const some = row.subarray(Math.floor((i * nt) / n), Math.floor(((i + 1) * nt) / n)).map((v) => v % 2 ** 21);
    for (const t of some.sort())
      for (let c = 0; c < 3; c++) {
        const v = (list[j++] = idx[t * 3 + c]);
        for (let k = 0; k < 3; k++) {
          const p = P[v * 4 + k];
          if (p < b[k]) b[k] = p;
          if (p > b[k + 3]) b[k + 3] = p;
        }
      }
    own.count[i] = some.length * 3;
    own.box.set(b.map((v, k) => lo[k % 3] + v * m[k % 3]), i * 6);
  }
  return { own, list };
}

/** What is to be drawn: runs of triangles, as few as can be; how many there are, and how far off the last lot of them is. */
const runs = { at: new Int32Array(8192), count: new Int32Array(8192), n: 0, far: 0 };
/** Nothing is chosen yet: a picture begins. */
export const none = () => {
  runs.n = 0;
};
/** Which triangles of a section to draw, after what was chosen before. Returns how many runs were added to `runs`.
 * @param {Pieces} cut @param {Float32Array} P `sides` @param {number[]} eye @param {number[]} least from this far on
 *   (metres) each copy may serve @param {number} wide bytes an index */
export function choose(cut, P, eye, least, wide) {
  const { box: B, count, at } = cut;
  const K = least.length;
  const [ex, ey, ez] = eye;
  const from = runs.n;
  let k = from;
  let [sum, many] = [0, 0];
  pieces: for (let i = 0; i < cut.n; i++) {
    const b = i * 6;
    for (let p = 0; p < 20; p += 4)
      if (P[p] * B[P[p] > 0 ? b + 3 : b] + P[p + 1] * B[P[p + 1] > 0 ? b + 4 : b + 1] + P[p + 2] * B[P[p + 2] > 0 ? b + 5 : b + 2] + P[p + 3] < 0)
        continue pieces;
    const x = Math.max(B[b] - ex, ex - B[b + 3], 0);
    const y = Math.max(B[b + 1] - ey, ey - B[b + 4], 0);
    const z = Math.max(B[b + 2] - ez, ez - B[b + 5], 0);
    const d = Math.sqrt(x * x + y * y + z * z);
    sum += d;
    many++;
    let j = i * K;
    for (let l = 1; l < K && d >= least[l]; l++) j++;
    if (k > from && runs.at[k - 1] + runs.count[k - 1] * wide === at[j]) runs.count[k - 1] += count[j];
    else if (k < runs.at.length) {
      runs.at[k] = at[j];
      runs.count[k++] = count[j];
    }
  }
  runs.n = k;
  runs.far = many ? sum / many : 0;
  return k - from;
}
/** How far off the pieces last chosen are, on the whole (metres). */
export const far = () => runs.far;
/** Draws so many of the runs, from that one on. @param {WebGL2RenderingContext} gl @param {number} from @param {number} many
 * @param {number} type */
export function run(gl, from, many, type) {
  const all = gl.getExtension('WEBGL_multi_draw');
  if (all) all.multiDrawElementsWEBGL(gl.TRIANGLES, runs.count, from, type, runs.at, from, many);
  else for (let i = from; i < from + many; i++) gl.drawElements(gl.TRIANGLES, runs.count[i], type, runs.at[i]);
}
/** The triangles chosen since the picture began. */
export const chosen = () => runs.count.subarray(0, runs.n).reduce((n, c) => n + c / 3, 0);
