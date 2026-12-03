// @ts-check
// The graph's CPU backend: the same stores, gathers and readbacks as backend.js, on words in memory. It is how the graph's
// logic (tiling, caching, pinning, scheduling, presentation, the invariants) is tested without a GPU, and how a node with
// a CPU implementation runs where none is wanted; a node's `cpu(job)` writes its output's words where a GPU node would
// record passes. Reads beyond the frame fold exactly as the GPU gather's (grid.js `fold1`).
import { fold1 } from './grid.js';
import { preimage } from './backend.js';

/** @typedef {import('./cache.js').Store} Store @typedef {import('./cache.js').Surface} Surface @typedef {import('./grid.js').Rect} Rect */

/** The CPU backend. `alloc` counts every store it makes (tests check the budget against it). */
export function cpuBackend() {
  let live = 0, peak = 0;
  const be = {
    kind: /** @type {'cpu'} */ ('cpu'), device: null,
    /** Words for `bytes` bytes. @param {number} bytes @returns {Store} */
    alloc(bytes) {
      let gone = false; live += bytes; peak = Math.max(peak, live);
      return { buffer: null, data: new Uint32Array(bytes / 4), bytes, destroy() { if (!gone) { gone = true; live -= bytes; } } };
    },
    /** What the backend holds now and at most. */ get live() { return live; }, get peak() { return peak; },
    /** Copies `rect` (global coordinates of the destination) into `dst` from the sources, each read at the folded place.
     * @param {null} _enc @param {Surface} dst @param {Rect} rect @param {Surface[]} sources @param {{ w: number, h: number, r: [number, number] } | null} frame */
    gather(_enc, dst, rect, sources, frame) {
      const d = /** @type {Uint32Array} */ (dst.store.data), W = dst.words, base = dst.offset / 4;
      for (const s of sources) {
        const run = preimage(rect, s.rect, frame);
        if (!run) continue;
        const sd = /** @type {Uint32Array} */ (s.store.data), sb = s.offset / 4;
        for (let y = run.y; y < run.y + run.h; y++) {
          const fy = frame ? fold1(y, frame.h, frame.r[1]) : y, sy = fy - s.rect.y;
          if (sy < 0 || sy >= s.rect.h) continue;
          for (let x = run.x; x < run.x + run.w; x++) {
            const fx = frame ? fold1(x, frame.w, frame.r[0]) : x, sx = fx - s.rect.x;
            if (sx < 0 || sx >= s.rect.w) continue;
            const si = sb + (sy * s.stride + sx) * W, di = base + ((y - dst.rect.y) * dst.stride + (x - dst.rect.x)) * W;
            for (let k = 0; k < W; k++) d[di + k] = sd[si + k];
          }
        }
      }
    },
    /** A surface's words, row by row without the stride's slack. @param {Surface} s @returns {Promise<Uint32Array>} */
    async read(s) {
      const d = /** @type {Uint32Array} */ (s.store.data), out = new Uint32Array(s.rect.w * s.rect.h * s.words), row = s.rect.w * s.words;
      for (let y = 0; y < s.rect.h; y++) out.set(d.subarray(s.offset / 4 + y * s.stride * s.words, s.offset / 4 + y * s.stride * s.words + row), y * row);
      return out;
    },
    /** Runs what a submission holds now (the CPU's "queue" is the call). @param {(enc: null) => void} build */
    submit(build) { build(null); return { done: Promise.resolve() }; },
    destroy() {},
  };
  return be;
}
