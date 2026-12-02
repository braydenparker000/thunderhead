// @ts-check
// R1, the raw mosaic (docs/design/EDITOR-ARCHITECTURE.md §1.2): the photo's source node. `open` decodes the RAF (the decoder
// does black and white levels' reading and mends hot pixels itself: engine/raw/src/hot.rs; nothing changes in the crate) and
// says the meta; the node's one output is the sensor's 14-bit sites resident on the GPU, uploaded once in bands (a turn
// each) into the store the graph's budget counts (80 MB for 40 MP). Its words hold two sites each, the sensor's rows one
// after another (site i = y · width + x at half-word i), which is how demosaic.js `mosaicCode` reads it; so the node's own
// frame is half the sensor's width. Readers take it whole (`need: 'all'`); nobody gathers it. After the upload the page's
// copy is let go (as full.js does); a lost device or an eviction decodes the photo again from its source.
import { registerNode } from '../node.js';
import { DECODER, decode, decoded, metaOf, remember, sideOf, toldOf } from './sensor-photo.js';
import { impulses, impulseK, patch } from '../../impulse.js';
import { photoNoise } from '../../noise-fit.js';

/** Detail › Hot pixels: 'off', 'auto' (the default) or 'strong'. @param {any} edit */
export const hotOf = (edit) => { const v = edit?.detail?.noise?.hot; return v === 'off' || v === 'strong' ? v : 'auto'; };
/** The impulse sites the mode takes out (impulse.js), [index, value] pairs. @param {Record<string, any>} meta @param {Uint16Array} mosaic @param {string} mode */
function impulseList(meta, mosaic, mode) {
  const n = photoNoise(meta), iso = ((meta.iso || 200) * 100) / Math.max(25, meta.dr || 100);
  return impulses(mosaic, meta.width, meta.height, meta.cfa, meta.black, meta.white, { a: n.a[1], b: n.b[1] }, impulseK(mode, iso));
}

/** Rows of the sensor a turn uploads (15 MB at 7725 wide): an even number, so each band starts on a whole word. */
const BAND = 1024;

/** The raw node. */
export const RAW = registerNode({
  id: 'raw', domain: 'sensor', cache: 'resident', cost: 'C', words: 1, precision: 'u16x2',
  extent: (ctx) => [Math.ceil(ctx.photo.meta.width / 2), ctx.photo.meta.height],
  keyFields: (edit) => ({ decoder: DECODER, hot: hotOf(edit) }),   // (a change of Hot pixels decodes the photo again: the page's copy is let go once uploaded)
  note: 'Loading full detail',
  /** Decodes and says the meta (the kept copy's reopen skips this: copy-kept.js `graphSource` remembers its source). @param {any} source @param {{ id: string }} photo */
  open: async (source, photo) => {
    const side = remember(photo.id, source), d = await decode(side.source);
    side.mosaic = d.mosaic; side.bin = d.proxy; side.told = d.mosaic ? toldOf(d.meta, d.mosaic) : null;
    return { meta: metaOf(d) };
  },
  run: async (job) => {
    const id = job.ctx.photo.id, W = job.meta.width, H = job.meta.height, { mosaic } = await decoded(id);
    if (!mosaic || mosaic.length !== W * H) throw new Error('the decoder gave no mosaic of the sensor\'s size (not X-Trans?)');
    const device = /** @type {GPUDevice} */ (job.device), buf = /** @type {GPUBuffer} */ (job.out.store.buffer), off = job.out.offset;
    const list = impulseList(job.meta, mosaic, hotOf(job.edit));   // (read whole before any band is laid: the page's copy itself is left as decoded)
    for (let y = 0; y < H; y += BAND) {
      const rows = Math.min(BAND, H - y), from = y * W, n = rows * W;   // (y even: from · 2 bytes is a whole word)
      await job.submit(() => {
        const t = new Uint16Array(n + (n % 2)); t.set(mosaic.subarray(from, from + n)); patch(t, from, from + n, list);   // (an odd count at the end: padded to a word)
        device.queue.writeBuffer(buf, off + from * 2, t.buffer, 0, t.length * 2);
      });
    }
    sideOf(id).mosaic = null;   // the GPU holds it now
  },
  cpu: async (job) => {   // (the CPU backend's tests: the same words)
    const { mosaic } = await decoded(job.ctx.photo.id), d = /** @type {Uint32Array} */ (job.out.store.data);
    await job.submit(() => { const words = new Uint32Array(Math.ceil(mosaic.length / 2)), u = new Uint16Array(words.buffer); u.set(mosaic); patch(u, 0, mosaic.length, impulseList(job.meta, mosaic, hotOf(job.edit))); d.set(words, job.out.offset / 4); });
  },
});
