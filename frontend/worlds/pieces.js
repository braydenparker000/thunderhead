// @ts-check
// The live room cut into some thousands of small pieces, each also in coarser copies (`room/parts.bin`, made by
// thunderhead-spaces worlds/py/parts.mjs), so that a walk draws only what is in view and what is far away with fewer triangles,
// never straying by as much as a dot. A release without that file is drawn by whole sections.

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

const runs = { at: new Int32Array(4096), count: new Int32Array(4096) };
/** Which triangles of a section to draw: runs of them, as few as can be. Returns how many runs, which are in `runs`.
 * @param {Pieces} cut @param {Float32Array} P `sides` @param {number[]} eye @param {number[]} least from this far on
 *   (metres) each copy may serve @param {number} wide bytes an index */
export function choose(cut, P, eye, least, wide) {
  const { box: B, count, at } = cut;
  const K = least.length;
  const [ex, ey, ez] = eye;
  let k = 0;
  pieces: for (let i = 0; i < cut.n; i++) {
    const b = i * 6;
    for (let p = 0; p < 20; p += 4)
      if (P[p] * B[P[p] > 0 ? b + 3 : b] + P[p + 1] * B[P[p + 1] > 0 ? b + 4 : b + 1] + P[p + 2] * B[P[p + 2] > 0 ? b + 5 : b + 2] + P[p + 3] < 0)
        continue pieces;
    const x = Math.max(B[b] - ex, ex - B[b + 3], 0);
    const y = Math.max(B[b + 1] - ey, ey - B[b + 4], 0);
    const z = Math.max(B[b + 2] - ez, ez - B[b + 5], 0);
    const d = Math.sqrt(x * x + y * y + z * z);
    let j = i * K;
    for (let l = 1; l < K && d >= least[l]; l++) j++;
    if (k && runs.at[k - 1] + runs.count[k - 1] * wide === at[j]) runs.count[k - 1] += count[j];
    else if (k < 4096) {
      runs.at[k] = at[j];
      runs.count[k++] = count[j];
    }
  }
  return k;
}
/** Draws those runs. @param {WebGL2RenderingContext} gl @param {number} k @param {number} type */
export function run(gl, k, type) {
  const many = gl.getExtension('WEBGL_multi_draw');
  if (many) many.multiDrawElementsWEBGL(gl.TRIANGLES, runs.count, 0, type, runs.at, 0, k);
  else for (let i = 0; i < k; i++) gl.drawElements(gl.TRIANGLES, runs.count[i], type, runs.at[i]);
}
/** The triangles last chosen. @param {number} k */
export const chosen = (k) => runs.count.subarray(0, k).reduce((n, c) => n + c / 3, 0);
