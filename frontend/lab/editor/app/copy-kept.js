// @ts-check
// The editing copy made again from the photo's full resolution (engine/proxy-hq.js) is kept on the phone for the last
// few photos it was made for, so opening one of them again shows the better copy from its first frame instead of
// making it again (the owner, 2026-11-16: "built once per photo ... saved on the phone"). In the origin's private
// files, folder `copy`, about 35 MB a 40 MP photo; the newest KEEP stay. `V` is the way the copy is made: one made
// another way is never taken. A photo deleted takes its own with it (store.js).
//
// Beside it, what the decoder said of the photo (its metadata, the copy's size, and the camera's push and film
// simulation from its JPEG): with both, a photo opened again is developed from the kept copy at once, before the RAF
// is even read, and the decoder is only asked for the sensor's own pixels (session.js `open`).
import { isVisit } from './visit.js';

const FOLDER = 'copy', KEEP = 6, V = 2;   // 2: the decoder's copy laid on the X-Trans pattern's own cells (2026-11-30): a copy made at the old origin is never taken
const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
/** The file a photo's kept copy is in, and the one what the decoder said of it is in. @param {string} id */
export const copyName = (id) => `${id}.v${V}`, metaName = (/** @type {string} */ id) => `${id}.m${V}`;

/** What is kept of the decoder's answer: the photo's metadata as it gave it, the copy's size, and its JPEG's word on the push and the film.
 * @typedef {{ meta: Record<string, any>, width: number, height: number, preview: { dr?: number, dr0?: number, settings?: string } }} Said */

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
    const all = /** @type {[string, number][]} */ ([]);
    for await (const [n, h] of /** @type {any} */ (d).entries()) {
      if (h.kind !== 'file') continue;
      if (n.endsWith(`.v${V}`)) all.push([n, (await h.getFile()).lastModified]); else if (!n.endsWith(`.m${V}`)) await d.removeEntry(n).catch(() => {});   // one made another way (an older V) is never taken: its room is given back
    }
    all.sort((a, b) => b[1] - a[1]);
    for (const [n] of all.slice(KEEP)) { await d.removeEntry(n).catch(() => {}); await d.removeEntry(n.replace(/\.v\d+$/, `.m${V}`)).catch(() => {}); }
  } catch { /* a full phone: it is made again next time */ }
}

/** A photo's source for the render graph (engine/graph/index.js `openPhoto`): its RAF read and decoded on the editor's
 * one decoder thread (decoder.js `frame`), its kept copy where there is one (the graph then draws from it at once, as
 * `hq`, before the RAF is read: G7), and a new better copy kept once the graph has made it. The kept copy's open skips the
 * graph's own decode, so the sensor nodes are told the source here (graph/nodes/sensor-photo.js `remember`).
 * `o.pick`: the camera profile, look table and .cube an edit names, as the editor has them loaded (graph/colour.js `Pick`);
 * `o.heard`: told what the decoder said (its metadata and the camera JPEG's push and film, as `Said`) once it has, or at
 * once from the kept copy's, before `openPhoto` resolves, so the session knows the shot's brightness (`meta.shotEv`) and
 * film before the first picture; what it said is kept with a new copy, so the next open is from that copy.
 * @param {string} id @param {() => Promise<ArrayBuffer | Blob>} raw
 * @param {{ said?: string, pick?: (edit: any) => any, heard?: (said: Said, fromCopy: boolean) => void, copied?: () => void }} [o] `copied`: the better copy is made */
export async function graphSource(id, raw, o = {}) {
  const [{ frame }, { remember, metaOf }, kept] = await Promise.all([import('./decoder.js'), import(['/lab/engine/graph/nodes', 'sensor-photo.js'].join('/')), loadKept(id)]);
  let said = o.said || '';
  /** The decoder's answer, its push and film heard, and what it said kept as JSON for the copy (none where it would not read back the same). @param {ArrayBuffer} buf */
  const decode = async (buf) => {
    const d = await frame(buf), { copyKept: _k, ...meta } = d.meta || {}, s = /** @type {Said} */ ({ meta, width: d.width, height: d.height, preview: { dr: d.dr, dr0: d.dr0, settings: d.settings } });
    if (!said) { try { said = JSON.stringify(s, (_, v) => { if (ArrayBuffer.isView(v)) throw new Error('not JSON'); return v; }); } catch { said = ''; } }
    if (!kept) o.heard?.(s, false);
    return d;
  };
  if (kept) o.heard?.({ meta: kept.meta, width: kept.width, height: kept.height, preview: /** @type {any} */ (kept.preview) }, true);
  const source = { id, kind: 'raf', raw, decode, pick: o.pick, onCopy: (/** @type {Uint16Array} */ copy) => { void saveCopy(id, copy, said || undefined); o.copied?.(); },
    ...(kept ? { kept: { l1: kept.proxy, meta: metaOf(/** @type {any} */ (kept)) } } : {}) };   // (metaOf: the pattern's phase, X-Trans or not, the fringe, as a decode gives them)
  remember(id, source);
  return source;
}
