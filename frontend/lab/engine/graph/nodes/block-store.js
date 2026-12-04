// @ts-check
// Starfish's blocks kept on the phone (scene.js `keepBlocks`): one file a block in the origin's private files
// (`starfish-1/`, the 1 the network's version: another network's blocks are another folder's), read back by a later view
// or export of the same photo and Noise reduction. They are the phone's and go nowhere. The newest are kept up to CAP;
// past it the oldest go. No store where the browser has no private files (then nothing is kept and nothing changes).
const DIR = 'starfish-1', CAP = 640 * 1048576;
const nameOf = (/** @type {string} */ key) => `${key.replace(/[^A-Za-z0-9,-]/g, '_').slice(0, 180)}.bin`;

/** @returns {{ get: (key: string) => Promise<ArrayBuffer | null>, put: (key: string, bytes: Uint8Array) => Promise<void> } | null} */
export function blockStore() {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return null;
  let dir = /** @type {Promise<FileSystemDirectoryHandle> | null} */ (null), tail = Promise.resolve();
  const open = () => (dir ||= navigator.storage.getDirectory().then((r) => r.getDirectoryHandle(DIR, { create: true })));
  /** The oldest files go until the folder is under CAP. @param {FileSystemDirectoryHandle} d */
  const trim = async (d) => {
    const all = /** @type {{ name: string, size: number, at: number }[]} */ ([]);
    for await (const [name, h] of /** @type {any} */ (d).entries()) { if (h.kind !== 'file') continue; const f = await h.getFile(); all.push({ name, size: f.size, at: f.lastModified }); }
    let total = all.reduce((a, f) => a + f.size, 0);
    for (const f of all.sort((a, b) => a.at - b.at)) { if (total <= CAP) break; await d.removeEntry(f.name).catch(() => {}); total -= f.size; }
  };
  return {
    async get(key) {
      try { return await (await (await (await open()).getFileHandle(nameOf(key))).getFile()).arrayBuffer(); } catch { return null; }
    },
    put(key, bytes) {   // (one at a time, in order)
      tail = tail.then(async () => {
        const d = await open(), w = await (await d.getFileHandle(nameOf(key), { create: true })).createWritable();
        await w.write(/** @type {any} */ (bytes)); await w.close();
        await trim(d);
      }).catch(() => {});
      return tail;
    },
  };
}
