// @ts-check
// Export: the whole photo developed from the sensor's own pixels, a band at a time (full.js), brought to the
// size asked for by averaging in linear light, and handed to a file's writer (files.js) as it comes. The page does
// the GPU's part and reads each band back; the rest (reduce.js) is done on the export's own thread
// (export-thread.js), so the page keeps drawing while a 40 MP photo is written.
import { thread, work } from './export-thread.js';

export { OUTPUT, crisp } from './reduce.js';

const SPLIT = 4;   // an export's first pieces are timed a step at a time (full.js `region`), for the phone's own numbers
const NET_SIDE = 954;   // a piece by the network, each way: with its edge (12 each side), one Starfish v0.2.0 window whole (978 sensor pixels; full.js `room` takes the lens's reach off)
const BAND = 256, TILE = 1024;   // the picture's rows a step and how wide a piece of them is developed at once (less, strongly straightened)
/** How far past a piece it is developed, so sharpening sees the same neighbours either side of a join (graph/export.js,
 * whose pieces need none, takes it off what `develop` asks a view for). */
export const EDGE = 12;

/** A file to make: its size (`long` pixels on its long edge), output sharpening's strength (`OUTPUT`; 0 or none for
 * none), and either `file`, what it is to be given its size (files.js `Spec`: made on the export's thread), or
 * `open`, its writer given its size (made and written on the page).
 * @typedef {{ long: number, sharpen?: number, file?: (w: number, h: number) => import('./files.js').Spec, open?: (w: number, h: number) => import('./files.js').Writer }} Job */
/** An export's finished bands kept as they are made (the editor's app/export-kept.js), so one that stops carries on
 * from there: `get` a band if it was made before (its first row, its rows, how wide), `put` one just made.
 * @typedef {{ get: (y: number, n: number, w: number) => Promise<Uint16Array | null>, put: (y: number, n: number, w: number, band: Uint16Array) => Promise<void>, clear: () => Promise<void> }} Keep */
/** How an export runs: `signal` gives it up (it then rejects with the signal's reason, an AbortError), `encode` is
 * the JPEG encoder, `worker: false` keeps all its work on the page, `ops` times one of the network's windows a
 * pass at a time once the photo is made, as it is compiled here (`clock.ops`, in ms: net-tune.js `timed`), and `keep` holds the finished bands. (`ops` as a number: that many pixels of the window's side only, for a test on a slow GPU.)
 * `cpu`: false keeps the CPU's cores out of an export by the network (net-cpu.js); 'always' has them take a piece whenever one is left (a test).
 * `split`: which pieces are timed a step at a time, the first and how many (the first four, unless said).
 * `tta`: 1 (default) or 4 for 4-way D4 symmetry test-time augmentation in Starfish Ultra exports.
 * @typedef {{ signal?: AbortSignal, encode?: import('./files.js').Band, worker?: boolean, ops?: boolean | number, keep?: Keep | null, cpu?: boolean | 'always', tta?: number, split?: [number, number] }} How */
/** An export asked for by the network that the network cannot make here: nothing is made in its place. */
export class NoBest extends Error { constructor(/** @type {string} */ why) { super(`Best quality cannot run on this phone just now (${why}). Nothing was saved, and no lesser method was put in its place.`); this.name = 'NoBest'; } }

/** Develops the photo as it now looks on screen, once, for every file asked for: each at its own size (no larger
 * than the sensor's), into its own writer. The photo is developed at full size a band at a time and each file takes
 * the band down to its size, so two files cost one development, not two.
 * @param {NonNullable<Awaited<ReturnType<typeof import('./full.js').full>>>} big the photo's sensor pixels
 * @param {Job[]} jobs each file @param {(done: number) => void} [progress] 0 to 1
 * @param {Record<string, any> | null} [clock] filled with where the time went, in ms: `gpu` developing, `read` bringing pieces back, `write` reducing
 *   and encoding, `wait` the page waiting on the export's thread, `off`: 1 when that was on its own thread, `split`: the first pieces' steps by
 *   name over `splitPx` pixels, `net`: 1 when the network made the colours, and `laid`: the sensor pixels the network was given (the photo's and the context round each piece)
 *   and `held`: how many of the photo's rows were not made now but read from `how.keep`
 * @param {boolean} [best] the sensor's colours by the network (full.js `view`): where it cannot run the export is refused (`NoBest`), never made another way
 * @param {How} [how] */
export async function develop(big, jobs, progress, clock = null, best = false, how = {}) {
  const sw = big.width, sh = big.height, signal = how.signal;
  signal?.throwIfAborted();
  const [from, count] = how.split || [0, SPLIT];
  const off = how.worker !== false && jobs.every((j) => j.file) ? thread() : Promise.resolve(null);   // started while the GPU makes ready
  // The network works a window of the sensor at a time (neural.js: 978 pixels of each 1056 are its own), so its pieces
  // are cut to sit in one window each and to fill it: the least of its work then goes on the context round a piece.
  const [wide, rows] = best && big.raw ? [NET_SIDE, NET_SIDE] : [TILE, BAND];   // (a picture with no sensor data is not the network's, whatever is asked)
  const v = await big.view(Math.min(sw, wide) + 2 * EDGE, rows + 2 * EDGE, null, false, true, best, how.cpu !== false, how.tta || 1).catch(async (err) => { (await off)?.terminate(); throw err; });
  if (v.lost) { const why = v.lost; v.dispose(); (await off)?.terminate(); throw new NoBest(why); }
  if (clock) { clock.net = v.net ? 1 : 0; clock.helpers = v.helpers || 0; }   // helpers: the CPU's cores at the network beside the GPU (net-cpu.js); `cpu`: the pieces they made
  let s = /** @type {import('./export-thread.js').Sink | null} */ (null);
  try {
    const outs = jobs.map((j) => {
      const f = Math.min(1, j.long / Math.max(sw, sh)), ow = Math.max(1, Math.round(sw * f)), oh = Math.max(1, Math.round(sh * f));
      const file = j.file ? j.file(ow, oh) : /** @type {NonNullable<Job['open']>} */ (j.open)(ow, oh);
      return { ow, oh, sharpen: j.sharpen || 0, file };
    });
    s = work(await off, sw, sh, outs, how.encode || null, signal);
    if (clock) clock.off = s.off ? 1 : 0;
    const [tw, th] = v.room().map((r) => Math.max(8, r - 2 * EDGE));
    let pieces = 0, pendingKeep = /** @type {Promise<void> | null} */ (null);
    const team = v.ahead ? pacer(how.cpu === 'always') : null;   // the CPU's cores beside the GPU (net-cpu.js), while they keep up
    try {
      for (let y = 0; y < sh; y += th) {
        const n = Math.min(th, sh - y), was = (await how.keep?.get(y, n, sw)) || null, band = was || new Uint16Array(sw * n * 4);
        if (was && clock) clock.held = (clock.held || 0) + n;
        const xs = /** @type {number[]} */ ([]); for (let x = 0; x < sw && !was; x += tw) xs.push(x);   // a tile at a time: a straightened band draws on far more of the sensor than a tile of it does
        let done = 0;
        /** A piece into the band: made on the GPU, or with its colours made by the CPU (`made`). @param {number} x @param {any} [made] */
        const lay = async (x, made = null) => {
          signal?.throwIfAborted();
          const w = Math.min(tw, sw - x), t0 = performance.now(), split = clock && pieces >= from && pieces < from + count && !made ? (clock.split ??= {}) : null;
          const sub = v.net && (how.tta || 1) > 1 ? { signal, onStep: (/** @type {number} */ frac) => progress?.((y + (n * (done + frac)) / xs.length) / sh) } : null;
          const at = await v.region(x - EDGE, y - EDGE, w + 2 * EDGE, n + 2 * EDGE, split, null, made, sub), t1 = performance.now(), half = await v.halves();   // at the picture's edge it is drawn from further in
          if (!at) { signal?.throwIfAborted(); throw new Error('the region was not drawn'); }
          if (clock) { clock.gpu = (clock.gpu || 0) + t1 - t0; clock.read = (clock.read || 0) + performance.now() - t1; if (split) clock.splitPx = (clock.splitPx || 0) + at.cw * at.ch; } pieces++;
          for (let r = 0; r < n; r++) { const from = ((y - at.Y + r) * at.cw + x - at.X) * 4; band.set(half.subarray(from, from + w * 4), (r * sw + x) * 4); }
          if (v.net) progress?.((y + (n * ++done) / xs.length) / sh);   // (the network's pieces are large: said a piece at a time, not a band)
          return performance.now() - t0;
        };
        if (!team) { for (const x of xs) await lay(x); } else {
          // the GPU takes the band's pieces from the left and the CPU from the right; the CPU takes one only while the
          // pieces still left would keep the GPU busy longer than the CPU needs for it, so it never holds an export up
          let left = 0, right = xs.length - 1;
          const ready = /** @type {[number, any][]} */ ([]);
          // (where the CPU fails a piece, a worker lost or out of memory, the piece is given back to the GPU and the CPU
          // is left out for the rest of the export: what it failed is made, not the whole export thrown away)
          const cpu = (async () => {
            while (right > left && team.worth(right - left)) {
              const i = right--, t = performance.now();
              let made = null;
              try { made = await /** @type {NonNullable<typeof v.ahead>} */ (v.ahead)(xs[i] - EDGE, y - EDGE, Math.min(tw, sw - xs[i]) + 2 * EDGE, n + 2 * EDGE); } catch (err) { if (!signal?.aborted) console.warn('the CPU did not make its piece; the GPU makes it:', err); }
              if (!made) { right++; team.off(); break; }
              team.cpu(performance.now() - t); ready.push([i, made]);
            }
          })();
          const theirs = async () => { while (ready.length) { const [i, made] = /** @type {[number, any]} */ (ready.shift()); await lay(xs[i], made); if (clock) clock.cpu = (clock.cpu || 0) + 1; } };
          while (left <= right) { team.gpu(await lay(xs[left++])); await theirs(); }
          await cpu; await theirs();
          while (left <= right) team.gpu(await lay(xs[left++]));   // a piece the CPU gave back after the GPU had finished its own
        }
        // Overlap OPFS band persistence with GPU rendering + worker encoding (snapshot before push detaches band.buffer; at most 1 write in flight).
        if (!was && how.keep) {
          if (pendingKeep) await pendingKeep;
          const snap = s.off ? band.slice() : band;
          pendingKeep = Promise.resolve().then(() => how.keep?.put(y, n, sw, snap));
          pendingKeep.catch(() => {});
        }
        const t2 = performance.now();
        await s.push(band, n);   // on its own thread, the band is given away: the next is a new one
        if (clock) clock.wait = (clock.wait || 0) + performance.now() - t2;
        signal?.throwIfAborted();
        progress?.((y + n) / sh);
      }
      if (pendingKeep) await pendingKeep;
      pendingKeep = null;
    } finally {
      if (pendingKeep) await pendingKeep.catch(() => {});
    }
    if (clock) { if (v.net) clock.laid = v.laid(); clock.parts = pieces + (clock.cpu || 0); }   // parts: every piece, the GPU's and the CPU's
    const t3 = performance.now(), ops = clock && how.ops && v.ops ? v.ops(how.ops === true ? 0 : how.ops).catch(() => null) : null, blobs = await s.done();   // the network's passes timed apart, while the files are finished
    if (clock) { clock.wait = (clock.wait || 0) + performance.now() - t3; clock.write = s.ms(); const t = ops && (await ops); if (t) clock.ops = t; }
    signal?.throwIfAborted();
    return outs.map((o, k) => ({ blob: blobs[k], width: o.ow, height: o.oh }));
  } catch (err) {
    // given up or failed: the thread is stopped with whatever it held, and nothing is written
    if (s) s.drop(); else off.then((w) => w?.terminate());
    throw err;
  } finally { v.dispose(); }
}

/** When the CPU should take a piece (export.js `develop`): it keeps how long a piece takes each way, and the CPU takes
 * one while `left` pieces would keep the GPU busy longer than the CPU needs for one. Until it has timed both, the CPU
 * is taken to need two and a half times the GPU's (the owner's 4 GB phone: 1.2 times, measured), and once it has
 * needed more than four times, it is left out for the rest of the export. */
function pacer(always = false) {
  let g = 0, c = 0, out = false, dead = false;
  const mean = (/** @type {number} */ was, /** @type {number} */ ms) => (was ? was * 0.6 + ms * 0.4 : ms);
  return {
    worth: (/** @type {number} */ left) => !dead && (always || (!out && (g ? left * g > (c || 2.5 * g) : left >= 3))),
    gpu: (/** @type {number} */ ms) => { g = mean(g, ms); },
    cpu: (/** @type {number} */ ms) => { c = mean(c, ms); if (g && c > 4 * g) out = true; },
    off: () => { out = true; dead = true; },   // (the CPU failed or would not: not even `always` asks it again)
  };
}
