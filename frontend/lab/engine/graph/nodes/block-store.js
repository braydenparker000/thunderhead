// @ts-check
// Starfish's blocks kept on the phone (scene.js `keepBlocks`): one file a block in the origin's private files
// (`starfish-2/`: the number moves when what a block's name means does, and the folders before it are removed), read
// back by a later view or export of the same photo and Noise reduction. They are the phone's and go nowhere. The newest
// are kept up to CAP (four 40 MP photos' worth: the network is run over a whole photo once, graph/fill.js, 320 MB of
// blocks; TIGHT, two photos' worth, while the phone says less than LOW is left for this site); past it the oldest go. No store where the browser has no private files (then nothing is kept and
// nothing changes). 2 (2026-12-10): until then a block's name said which network was SHIPPED, not which ran, so on a
// phone where Anvil did not compile, X-Trans V3's blocks were filed as Anvil's (scene.js `probeModel`).
const DIR = 'starfish-2', OLD = ['starfish-1'], CAP = 1280 * 1048576, TIGHT = 640 * 1048576, LOW = 2048 * 1048576;
const nameOf = (/** @type {string} */ key) => `${key.replace(/[^A-Za-z0-9,-]/g, '_').slice(0, 180)}.bin`;

/** @returns {{ get: (key: string) => Promise<ArrayBuffer | null>, put: (key: string, bytes: Uint8Array) => Promise<void>, has: (key: string) => Promise<boolean>, cap: number } | null} */
export function blockStore() {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return null;
  let ready = /** @type {Promise<{ d: FileSystemDirectoryHandle, known: Map<string, { size: number, at: number }>, total: number }> | null} */ (null);
  let tail = Promise.resolve();
  /** Queued / in-flight writes kept in RAM until flushed so an immediate read hits in <1 ms instead of racing OPFS. @type {Map<string, Uint8Array>} */
  const pending = new Map();
  const open = () => (ready ||= (async () => {
    const r = await navigator.storage.getDirectory(), d = await r.getDirectoryHandle(DIR, { create: true });
    for (const name of OLD) { try { void r.removeEntry(name, { recursive: true }).catch(() => {}); } catch { /* a store that cannot remove: the blocks are kept all the same */ } }   // (not there, or in use: tried again next visit)
    const known = /** @type {Map<string, { size: number, at: number }>} */ (new Map());
    let total = 0;
    for await (const [name, h] of /** @type {any} */ (d).entries()) {
      if (h.kind !== 'file') continue;
      try { const f = await h.getFile(); known.set(name, { size: f.size, at: f.lastModified }); total += f.size; } catch {}
    }
    return { d, known, total };
  })());
  let cap = CAP;
  try { void navigator.storage.estimate?.().then((e) => { if (e?.quota && e.quota - (e.usage || 0) < LOW) cap = TIGHT; }, () => {}); } catch { /* not said: CAP */ }
  /** Evicts oldest entries from the in-memory index only when total exceeds the cap (no full directory rescan per write). @param {{ d: FileSystemDirectoryHandle, known: Map<string, { size: number, at: number }>, total: number }} st */
  const trim = async (st) => {
    if (st.total <= cap) return;
    const all = [...st.known.entries()].sort((a, b) => a[1].at - b[1].at);
    for (const [name, info] of all) {
      if (st.total <= cap) break;
      await st.d.removeEntry(name).catch(() => {});
      st.known.delete(name);
      st.total = Math.max(0, st.total - info.size);
    }
  };
  return {
    /** The bytes kept at most (a photo whose blocks are more is not made whole ahead of the view). */ get cap() { return cap; },
    /** Whether a block is kept (or being written), without reading it. @param {string} key */
    async has(key) { const fname = nameOf(key); if (pending.has(fname)) return true; try { return (await open()).known.has(fname); } catch { return false; } },
    async get(key) {
      const fname = nameOf(key), hit = pending.get(fname);
      if (hit) return /** @type {ArrayBuffer} */ (hit.buffer.slice(hit.byteOffset, hit.byteOffset + hit.byteLength));
      try {
        const st = await open();
        const meta = st.known.get(fname);
        if (!meta) return null;   // instant miss: avoids 25-35 ms NotFoundError OPFS IPC stalls on Android
        const buf = await (await (await st.d.getFileHandle(fname)).getFile()).arrayBuffer();
        meta.at = Date.now();
        return buf;
      } catch {
        const st = await open().catch(() => null);
        const old = st?.known.get(fname);
        if (st && old) { st.known.delete(fname); st.total = Math.max(0, st.total - old.size); }
        return null;
      }
    },
    put(key, bytes) {   // (one at a time, in order)
      const fname = nameOf(key);
      pending.set(fname, bytes);
      tail = tail.then(async () => {
        const st = await open(), w = await (await st.d.getFileHandle(fname, { create: true })).createWritable();
        await w.write(/** @type {any} */ (bytes)); await w.close();
        const prev = st.known.get(fname);
        if (prev) st.total = Math.max(0, st.total - prev.size);
        st.known.set(fname, { size: bytes.byteLength, at: Date.now() });
        st.total += bytes.byteLength;
        if (pending.get(fname) === bytes) pending.delete(fname);
        await trim(st);
      }).catch(() => { if (pending.get(fname) === bytes) pending.delete(fname); });
      return tail;
    },
  };
}
