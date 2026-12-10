// @ts-check
// The editing copy made again from the photo's full resolution (engine/proxy-hq.js) is kept on the phone for the last
// few photos it was made for, so opening one of them again shows the better copy from its first frame instead of
// making it again (the owner, 2026-11-16: "built once per photo ... saved on the phone"). In the origin's private
// files, folder `copy`, about 35 MB a 40 MP photo; the newest KEEP stay, within ROOM (`surplus`). `V` is the way the copy is made: one made
// another way is never taken. A photo deleted takes its own with it (store.js).
//
// Beside it, what the decoder said of the photo (its metadata, the copy's size, and the camera's push and film
// simulation from its JPEG): with both, a photo opened again is developed from the kept copy at once, before the RAF
// is even read, and the decoder is only asked for the sensor's own pixels (session.js `open`).
import { isVisit } from './visit.js';

const FOLDER = 'copy', KEEP = 30, V = 2;   // 2: the decoder's copy laid on the X-Trans pattern's own cells (2026-11-30); 30 kept so browsing recent shoots skips the 96-tile HQ copy rebuild
/** And by room, not only by count (30 copies of 40 MP photos are a gigabyte): the copies together hold at most ROOM,
 * and at most TIGHT while the phone says less than LOW is left for this site; the newest always stays. */
const MB = 1 << 20, ROOM = 1200 * MB, TIGHT = 220 * MB, LOW = 1024 * MB;
/** The copies to let go: `all` as [name, last used, bytes]; `left` the bytes the phone says are left (null: it does not say).
 * @param {[string, number, number][]} all @param {number | null} left @returns {string[]} */
export function surplus(all, left) {
  const room = left !== null && left < LOW ? TIGHT : ROOM, out = /** @type {string[]} */ ([]);
  let held = 0, full = false;   // (newest first; from the first that does not fit, every older one goes: what stays is the most recent run)
  [...all].sort((a, b) => b[1] - a[1]).forEach(([n, , bytes], i) => { if (i && (full || i >= KEEP || held + bytes > room)) { full = true; out.push(n); } else held += bytes; });
  return out;
}
const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
/** The file a photo's kept copy is in, and the one what the decoder said of it is in. @param {string} id */
export const copyName = (id) => `${id}.v${V}`, metaName = (/** @type {string} */ id) => `${id}.m${V}`;

/** What is kept of the decoder's answer: the photo's metadata as it gave it, the copy's size, and its JPEG's word on the push, film and recipe.
 * @typedef {{ meta: Record<string, any>, width: number, height: number, preview: { dr?: number, dr0?: number, settings?: string, fuji?: any } }} Said */

/** The photo's kept copy, if there is one of this size (four 16-bit values a pixel, `length` of them), else null. @param {string} id @param {number} length */
export async function loadCopy(id, length) {
  try {
    const f = await (await (await dir()).getFileHandle(copyName(id))).getFile();
    return f.size === length * 2 ? new Uint16Array(await f.arrayBuffer()) : null;
  } catch { return null; }
}
/** The kept copy with what the decoder said of the photo, as the engine takes a decoded photo; null without both. @param {string} id */
export async function loadKept(id) {
  try {
    const said = /** @type {Said} */ (JSON.parse(await (await (await (await dir()).getFileHandle(metaName(id))).getFile()).text()));
    if (!said?.meta || !(said.width > 0) || !(said.height > 0)) return null;
    const proxy = await loadCopy(id, said.width * said.height * 4);
    return proxy ? { proxy, width: said.width, height: said.height, meta: { ...said.meta, copyKept: true }, preview: said.preview || {} } : null;
  } catch { return null; }
}
/** Keeps the photo's copy (and, given, what the decoder said of it), and lets the oldest go past KEEP. @param {string} id @param {Uint16Array} copy @param {string} [said] a Said, as JSON */
export async function saveCopy(id, copy, said) {
  if (isVisit(id)) return;   // (a photo open for a look only, app/visit.js: nothing kept)
  try {
    const d = await dir(), w = await (await d.getFileHandle(copyName(id), { create: true })).createWritable();
    await w.write(/** @type {any} */ (copy)); await w.close();
    if (said) { const m = await (await d.getFileHandle(metaName(id), { create: true })).createWritable(); await m.write(said); await m.close(); }
    const all = /** @type {[string, number, number][]} */ ([]);
    for await (const [n, h] of /** @type {any} */ (d).entries()) {
      if (h.kind !== 'file') continue;
      if (n.endsWith(`.v${V}`)) { const f = await h.getFile(); all.push([n, f.lastModified, f.size]); } else if (!n.endsWith(`.m${V}`)) await d.removeEntry(n).catch(() => {});   // one made another way (an older V) is never taken: its room is given back
    }
    let left = /** @type {number | null} */ (null);
    try { const e = await navigator.storage.estimate(); if (e.quota) left = e.quota - (e.usage || 0); } catch { /* not said */ }
    for (const n of surplus(all, left)) { await d.removeEntry(n).catch(() => {}); await d.removeEntry(n.replace(/\.v\d+$/, `.m${V}`)).catch(() => {}); }
  } catch { /* a full phone: it is made again next time */ }
}

/** A photo's source for the render graph (engine/graph/index.js `openPhoto`): its RAF or `.stk` stack read and
 * decoded on the editor's shared decoder thread (`frame` / `stackFrame`), its kept copy where there is one, and a
 * new better copy kept once the graph has made it.
 * @param {string} id @param {() => Promise<ArrayBuffer | Blob>} raw
 * @param {{ kind?: string, said?: string, pick?: (edit: any) => any, heard?: (said: Said, fromCopy: boolean) => void, copied?: () => void }} [o] */
export async function graphSource(id, raw, o = {}) {
  const isStack = o.kind === 'stack', isJpeg = o.kind === 'jpeg';
  const [{ frameProgressive, stackFrame, pictureFrame }, { remember, metaOf }, kept] = await Promise.all([
    import('./decoder.js'),
    import(['/lab/engine/graph/nodes', 'sensor-photo.js'].join('/')),
    isStack || isJpeg || /** @type {any} */ (globalThis).thFlip?.noKept ? null : loadKept(id),   // (`thFlip.noKept`: the phone test opens a photo as if for the first time, its copy made again)
  ]);
  let said = o.said || '';
  /** The decoder's answer, its push, film and recipe heard, and what it said kept as JSON for the copy. @param {ArrayBuffer | Blob} buf */
  const decode = async (buf) => {
    const d = isJpeg ? await pictureFrame(buf) : isStack ? await stackFrame(buf) : await frameProgressive(/** @type {ArrayBuffer} */ (buf));
    const { copyKept: _k, ...meta } = d.meta || {}, s = /** @type {Said} */ ({ meta, width: d.width, height: d.height, preview: { dr: d.dr, dr0: /** @type {any} */ (d).dr0, settings: d.settings, fuji: d.fuji || meta.fuji || null } });
    if (!said && !isStack && !isJpeg) { try { said = JSON.stringify(s, (_, v) => { if (ArrayBuffer.isView(v)) throw new Error('not JSON'); return v; }); } catch { said = ''; } }
    if (!kept && !isJpeg) o.heard?.(s, false);
    return d;
  };
  if (kept) o.heard?.({ meta: kept.meta, width: kept.width, height: kept.height, preview: /** @type {any} */ (kept.preview) }, true);
  const source = {
    id, kind: isJpeg ? 'jpeg' : isStack ? 'stack' : 'raf', raw, decode, pick: o.pick,
    onCopy: (/** @type {Uint16Array} */ copy) => { if (!isStack && !isJpeg) void saveCopy(id, copy, said || undefined); o.copied?.(); },
    ...(kept ? { kept: { l1: kept.proxy, meta: metaOf(/** @type {any} */ (kept)) } } : {}),
  };
  remember(id, source);
  return source;
}
