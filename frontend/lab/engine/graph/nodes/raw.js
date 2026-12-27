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
import { mark } from '../../work.js';
import { photoNoise } from '../../noise-fit.js';

/** Detail › Hot pixels: 'off', 'auto' (the default) or 'strong'. @param {any} edit */
export const hotOf = (edit) => { const v = edit?.detail?.noise?.hot; return v === 'off' || v === 'strong' ? v : 'auto'; };
/** The impulse sites the mode takes out (impulse.js), [index, value] pairs. @param {Record<string, any>} meta @param {Uint16Array} mosaic @param {string} mode */
function impulseList(meta, mosaic, mode) {
  const { noise, k } = impulseOf(meta, mode);
  return impulses(mosaic, meta.width, meta.height, meta.cfa, meta.black, meta.white, noise, k);
}
/** The noise (green's: the demosaic's colours are the camera's own, one model for all) and `k` for a mode. @param {Record<string, any>} meta @param {string} mode */
function impulseOf(meta, mode) {
  const n = photoNoise(meta), iso = ((meta.iso || 200) * 100) / Math.max(25, meta.dr || 100);
  return { noise: { a: n.a[1], b: n.b[1] }, k: meta.cfa?.length === 36 ? impulseK(mode, iso) : 0 };
}

/** Rows of the sensor a turn uploads: 512 (8 MB at 7725 wide) where there is no hot-pixel pass, 64 where there is one
 * (the pass runs on the page: about a hundredth of a second a turn on a phone, so a control dragged meanwhile stays
 * smooth). Even numbers, so each band starts on a whole word. The GPU is waited for every `PACE` bytes sent, so the
 * browser's staging copies never pile up. */
const BAND = 512, BAND_HOT = 64, PACE = 8 << 20;

/** The sites the last photo's search took out, kept for when its mosaic goes up again: an export opens the photo as its
 * own (`export:<id>`), and until 2026-12-27 looked through 40 million sites a second time for the same answer (2.7 s on
 * the phone at ISO 1600 and up). One photo's, and never more than HOT_MOST numbers (4 MB). */
let lastHot = /** @type {{ key: string, list: Uint32Array } | null} */ (null);
const HOT_MOST = 1 << 20;
/** What a search's answer hangs on: the photo, all the numbers `impulses` is given, and the mosaic itself by a sum over
 * ten thousand of its sites. @param {string} id @param {Record<string, any>} m @param {Uint16Array} mosaic @param {{ a: number, b: number }} noise @param {number} k */
function hotKey(id, m, mosaic, noise, k) {
  let sum = 0;
  for (let i = 0; i < mosaic.length; i += 4099) sum = (Math.imul(sum, 31) + mosaic[i]) | 0;
  return [id.replace(/^export:/, ''), m.width, m.height, m.cfa, m.black, m.white, noise.a, noise.b, k, sum].join(' ');
}

/** The raw node. */
export const RAW = registerNode({
  id: 'raw', domain: 'sensor', cache: 'resident', cost: 'C', words: 1, precision: 'u16x2',
  held: () => true,   // (the open photo's mosaic: decoded again from the file when let go, seconds on a phone)
  extent: (ctx) => [Math.ceil(ctx.photo.meta.width / 2), ctx.photo.meta.height],
  keyFields: (edit) => ({ decoder: DECODER, hot: hotOf(edit) }),   // (a change of Hot pixels decodes the photo again: the page's copy is let go once uploaded)
  note: 'Loading full detail',
  /** Decodes and says the meta (the kept copy's reopen skips this: copy-kept.js `graphSource` remembers its source). @param {any} source @param {{ id: string }} photo */
  open: async (source, photo) => {
    const side = remember(photo.id, source), d = await decode(side.source);
    side.meta = d.meta; side.mosaic = d.mosaic; side.bin = d.proxy; side.picture = d.picture || null;
    side.told = d.mosaic ? toldOf(d.meta, d.mosaic) : null;
    if (!d.mosaic && d.mosaicPromise) {
      side.mosaicPending = d.mosaicPromise.then((m) => {
        if (sideOf(photo.id) !== side) return null;
        side.mosaic = m;
        if (m && !side.told) side.told = toldOf(d.meta, m);
        side.mosaicPending = null;
        return m;
      }, () => { side.mosaicPending = null; return null; });
    }
    return { meta: metaOf(d) };
  },
  run: async (job) => {
    const id = job.ctx.photo.id, W = job.meta.width, H = job.meta.height, { mosaic } = await decoded(id);
    if (!mosaic || mosaic.length !== W * H) throw new Error('the decoder gave no mosaic of the sensor\'s size (not X-Trans?)');
    const device = /** @type {GPUDevice} */ (job.device), buf = /** @type {GPUBuffer} */ (job.out.store.buffer), off = job.out.offset;
    // Hot pixels (impulse.js `impulses`) are taken out on the page, a band at a time as it goes up. Until 2026-12-11 a
    // compute pass did it on the GPU, with a local array and a vector indexed by numbers known only as it runs: the
    // construct that reset the A35's chip before (proxy-hq.js, 2026-11-17). The phone's reports of 2026-12-10/11 show
    // every reset of a freshly opened photo inside this job, a tenth of a second in, again at each retry, and only for
    // some photos (the pass runs from ISO 1600): the photo then fell back to the old pipeline. The page's pass is the
    // reference the GPU's was tested against, nearly every site leaves it after two reads, and no driver is involved.
    const { noise, k } = impulseOf(job.meta, hotOf(job.edit)), m = job.meta;
    const key = k > 0 ? hotKey(id, m, mosaic, noise, k) : '', known = k > 0 && lastHot?.key === key ? lastHot.list : null, look = k > 0 && !known;
    const found = /** @type {Uint32Array[]} */ ([]);
    const ended = mark(look ? 'raw-hot' : 'raw');   // (the reports say which step a reset came in)
    try {
      const band = look ? BAND_HOT : BAND;
      for (let y = 0, sent = 0; y < H; y += band) {
        const rows = Math.min(band, H - y), from = y * W, n = rows * W;   // (y even: from · 2 bytes is a whole word)
        await job.submit(() => {
          const t = new Uint16Array(n + (n % 2)); t.set(mosaic.subarray(from, from + n));   // (an odd count at the end: padded to a word)
          const hot = look ? impulses(mosaic, W, H, m.cfa, m.black, m.white, noise, k, y, y + rows) : known;
          if (hot) patch(t, from, from + n, hot);
          if (look && hot) found.push(hot);
          device.queue.writeBuffer(buf, off + from * 2, t.buffer, 0, t.length * 2);
        });
        if ((sent += n * 2) >= PACE) { sent = 0; await device.queue.onSubmittedWorkDone(); }
      }
      await device.queue.onSubmittedWorkDone();
    } finally { ended(); }
    if (look) {
      const list = new Uint32Array(found.reduce((n, l) => n + l.length, 0));
      if (list.length <= HOT_MOST) { let at = 0; for (const l of found) { list.set(l, at); at += l.length; } lastHot = { key, list }; }
    }
    sideOf(id).mosaic = null;   // the GPU holds it now
  },
  cpu: async (job) => {   // (the CPU backend's tests: the same words)
    const { mosaic } = await decoded(job.ctx.photo.id), d = /** @type {Uint32Array} */ (job.out.store.data);
    if (!mosaic) throw new Error('the mosaic is gone');
    await job.submit(() => { const words = new Uint32Array(Math.ceil(mosaic.length / 2)), u = new Uint16Array(words.buffer); u.set(mosaic); patch(u, 0, mosaic.length, impulseList(job.meta, mosaic, hotOf(job.edit))); d.set(words, job.out.offset / 4); });
  },
});
