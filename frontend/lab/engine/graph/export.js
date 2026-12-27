// @ts-check
// Export through the render graph (docs/design/EDITOR-ARCHITECTURE.md §1.11 `exportPhoto`, §7.2): the whole picture at
// L0 made as pieces of rows, each one `render({ purpose: 'export', region, level: 0, tier, output: 16-bit codes, no
// dither })`, handed to today's export driver (export.js `develop`: band joining, the writers of files.js for JPEG, PNG
// and TIFF with 16 bits and ICC, reduce.js's resize and output sharpening on the export's thread, the wasm JPEG encoder,
// progress, a stop, kept bands). The driver is given a stand-in for full.js's photo whose view makes each piece by the
// graph, so the files are written by exactly the code that writes them today: byte for byte the same file for the same
// pixels. Pieces are the classic export's (1024 × 256; Starfish's 954 × 954, one network window of rows at a time, so a
// row of its blocks is made once); a piece needs no margin of its own (a tile equals the whole, I2), so the driver's
// EDGE is taken off what it asks. Memory: each request is made cell by cell within the budget (eval.js), never whole.
import { develop, EDGE, NoBest } from '../export.js';
import { NoRoom } from './budget.js';
import { holdFill } from './fill.js';
import { STARFISH_CORE } from './grid.js';
import { hashOf } from './keys.js';
import { PRIORITY } from './schedule.js';
import { netTag, probeModel, settleModel } from './which-net.js';

/** @typedef {import('./index.js').PhotoGraph} PhotoGraph @typedef {import('../export.js').Keep} Keep
 * @typedef {{ tier?: 'full' | 'best', tta?: 1 | 4, space?: 'srgb' | 'display-p3', signal?: AbortSignal, keep?: Keep | ((key: string) => Keep | null | Promise<Keep | null>) | null,
 *   progress?: (f: number) => void, clock?: Record<string, any> | null, encode?: import('../files.js').Band, worker?: boolean, owner?: string, begins?: boolean }} How
 *   `keep`: the kept bands, or a function given the export's graph key (`exportKey`) that returns the store for it, so a
 *   band kept for one edit, tier or space is never taken for another's. `begins`: the key is asked because this export begins, so
 *   the network that will make it is compiled first; without it the key names the one looked up (a screen asks how far one got) */

/** The steps of a piece as the export's clock names them (full.js's own names), by node. */
const STEP = /** @type {Record<string, string>} */ ({ 'scene.l0': 'demosaic', 'detail.l0': 'sharpen', warp: 'warp', develop: 'colour', finish: 'colour', output: 'colour' });
/** The pieces timed a step at a time: two, after the first (which opens the photo and waits for what is still compiling). */
const TIMED = /** @type {[number, number]} */ ([1, 2]);

/** The request a piece of an export is. @param {any} edit @param {import('./grid.js').Rect | 'all'} region @param {How} how */
const requestOf = (edit, region, how) => /** @type {import('./index.js').Request} */ ({
  edit, region, level: 0, tier: how.tier || 'full', purpose: 'export', output: { space: how.space || 'srgb', depth: 16, dither: false },
  produce: { tta: how.tta === 4 ? 4 : 1 }, signal: how.signal, degrade: false, owner: how.owner || 'export', priority: PRIORITY.export,
});
/** The network this photo's export will be made by is known for sure. @param {PhotoGraph} photo */
const settled = async (photo) => { const device = (await photo.graph.current()).eng?.backend?.device; await (device ? settleModel(device) : probeModel()); };
/** The graph's key of an export (the output node's plan at L0 for the whole picture: every node's key under it, the
 * edit, tier, space and Starfish's views), what its kept bands are filed under. @param {PhotoGraph} photo @param {any} edit @param {How} [how] */
export async function exportKey(photo, edit, how = {}) {
  // (the key names the network: bands one network made are never joined to another's)
  if (how.begins && how.tier === 'best') await settled(photo); else await probeModel();
  const { ev } = await photo.graph.current(), req = requestOf(edit, 'all', how);
  return hashOf([ev.planOf(photo.sink, 0, photo.graph.ctxOf(req), new Map()).key, req.produce]);
}

/** Develops the photo as `edit` says, once, into every file asked for (export.js `Job`s: each at its own size, its own
 * writer). Resolves to each file's { blob, width, height } as `develop` does; a stop rejects with the signal's reason;
 * Starfish asked (`tier: 'best'`) where it cannot run rejects with NoBest, nothing made another way.
 * @param {PhotoGraph} photo @param {any} edit @param {import('../export.js').Job[]} jobs @param {How} [how] */
export async function exportPhoto(photo, edit, jobs, how = {}) {
  const best = how.tier === 'best', [sw, sh] = photo.size(edit, 0);
  const keep = typeof how.keep === 'function' ? await how.keep(await exportKey(photo, edit, { ...how, begins: true })) : how.keep || null;
  if (best) await settled(photo);
  const made = JSON.stringify(netTag());
  const stats = { pieces: 0, ms: 0 };
  const big = {
    width: sw, height: sh, raw: true,
    /** The driver's view: pieces of the picture by the graph. @param {number} maxW @param {number} maxH */
    view: async (maxW, maxH) => {
      let last = /** @type {Uint32Array | null} */ (null);
      return {
        net: best, lost: '', ahead: null, helpers: 0, ops: null, laid: () => 0,
        room: () => (best ? [Math.min(sw, STARFISH_CORE) + 2 * EDGE, STARFISH_CORE + 2 * EDGE] : [maxW, maxH]),
        /** A piece the driver asks with EDGE round it: the graph makes the piece alone. `split`: this one's steps are timed
         * apart (eval.js `steps`), and `whole` the piece. @param {number} X @param {number} Y @param {number} cw @param {number} ch @param {Record<string, number> | null} [split] */
        region: async (X, Y, cw, ch, split = null) => {
          const want = { x: X + EDGE, y: Y + EDGE, w: cw - 2 * EDGE, h: ch - 2 * EDGE }, eng = split ? (await photo.graph.current()).eng : null, t0 = performance.now();
          const steps = /** @type {Record<string, number>} */ ({});
          if (eng) eng.steps = steps;
          try {
            const r = await photo.render(requestOf(edit, want, how));
            if (best && JSON.stringify(netTag()) !== made) throw new Error('Another network took over while the export ran. Export the photo again.');   // (one picture is never made by two)
            const ms = performance.now() - t0;
            last = r.words; stats.pieces++; stats.ms += ms;
            if (how.clock && stats.pieces === 1) how.clock.first = ms;
            if (split) for (const [k, v] of [...Object.entries(steps).map(([id, v]) => /** @type {[string, number]} */ ([STEP[id] || '', v])), /** @type {[string, number]} */ (['whole', ms])]) if (k) split[k] = (split[k] || 0) + v;
            return { X: r.rect.x, Y: r.rect.y, cw: r.rect.w, ch: r.rect.h };
          } catch (e) {
            if (best && e instanceof NoRoom) throw new NoBest(e.message);
            throw e;
          } finally { if (eng) eng.steps = null; }
        },
        /** The last piece as 16-bit sRGB numbers, four a pixel (the output node's rg, ba words read as u16s). */
        halves: async () => { const w = /** @type {Uint32Array} */ (last); return new Uint16Array(w.buffer, w.byteOffset, w.length * 2); },
        dispose: () => { last = null; },
      };
    },
  };
  // the network is the export's for as long as it runs: the pass over the open photo (fill.js) waits, and is not begun
  // and stopped again between the pieces
  const free = best ? await holdFill() : null;
  try {
    const out = await develop(/** @type {any} */ (big), jobs, how.progress, how.clock || null, best, { signal: how.signal, encode: how.encode, worker: how.worker, keep, cpu: false, tta: how.tta || 1, split: TIMED });
    if (how.clock) { how.clock.graph = { ...stats }; }
    return out;
  } finally { free?.(); }
}
