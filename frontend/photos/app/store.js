// @ts-check
// The editor's photos on this phone (docs/design/EDITOR.md, storage): each original (a RAF, or a JPEG) is copied into the
// browser's private file system (OPFS) with the camera's own JPEG beside it (for a JPEG, a smaller copy of itself) and, once edited, a small picture
// of the edit for its Library tile and one the screen's size to show while it opens again (kept-view.js); the photo's record and its edit live in IndexedDB. Nothing leaves the phone. Persistent storage is asked for so Chrome
// keeps all of it when space runs low.
import { shot } from '/lab/engine/exif.js';
import { copyName, metaName } from './copy-kept.js';
import { open as openDb, request } from './db.js';
import { isVisit, visiting } from './visit.js';
import { ready as settingsReady, setting } from './settings.js';
import { shapeOf } from './tile-shape.js';

/** @typedef {{ id: string, name: string, size: number, taken: number, added: number, film: string, rating: number, flag: 'none' | 'pick' | 'reject', edited?: boolean, source?: string,
 *   kind?: 'jpeg' | 'stack', stamp?: number, deleted?: number, view?: string, shot?: { camera: string, lens: string, iso: number, time: number, f: number, mm: number } } & Filed} Photo `taken`: when, by the camera's clock where its
 *   Exif says, else the file's time; `stamp`: the file's own time (an import knows a file it has by it); `shot`: what the camera wrote of the shot (engine/exif.js);
 *   `kind`: what the original is when it is not a RAF (a JPEG; frames stacked into one, app/stack.js); `source`: where a photo handed over by the old Photos app came from (only photos already on a phone have one);
 *   `deleted`: when it was deleted, while it can
 *   still be brought back (`remove`); `view`: the mark of the edit its kept picture was made from (`saveView`) */
/** What the Library added to a record (ui/library, EDITOR-ARCHITECTURE.md §2.5), every field optional so a record
 * from before reads as it did and old code reads a new one: `label` a colour, `keywords`, `title`, `caption`;
 * `meta` what the Exif says beyond `shot` (size, film simulation, the camera's frame number; `v` the reading's version,
 * filled lazily, ui/library/meta.js); `exported` when last exported; `batch` the import it came in with; `stack` the
 * stack it was put in by hand, `top` the one a closed stack shows; `ar` its tile's width over its height (0: not to be told),
 * kept true here whenever the tile changes, read for older records by ui/library/meta.js.
 * @typedef {{ label?: 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple', keywords?: string[], title?: string, caption?: string,
 *   meta?: { v: number, w: number, h: number, film: string, seq: number }, exported?: number, batch?: string, stack?: string, top?: boolean, ar?: number }} Filed */
/** @typedef {Record<string, number | string>} Edit */

const open = () => openDb();   // th-editor v1, as the release before kept it (app/db.js: the one place IndexedDB is opened)
/** One request in a transaction of its own; it resolves once the transaction is committed, not when the request
 * succeeds: a write the phone will not keep (its storage full) aborts at the commit, after its request succeeded.
 * @param {'photos' | 'edits'} store @param {(s: IDBObjectStore) => IDBRequest} fn */
const tx = async (store, fn, mode = /** @type {IDBTransactionMode} */ ('readonly')) => request(await open(), store, fn, mode);
const dirs = /** @type {Map<string, Promise<FileSystemDirectoryHandle>>} */ (new Map());   // each folder's handle, found once (the Library reads a tile a frame while scrolling)
const dir = (/** @type {string} */ name) => { let d = dirs.get(name); if (!d) { d = navigator.storage.getDirectory().then((r) => r.getDirectoryHandle(name, { create: true })); d.catch(() => dirs.delete(name)); dirs.set(name, d); } return d; };
const locks = /** @type {Map<string, Promise<unknown>>} */ (new Map());
/** Serializes concurrent OPFS operations on the same path (`folder/name`) so overlapping writes/removes never fail with
 * `NoModificationAllowedError`. Operations on distinct paths still run in parallel.
 * @template T @param {string} key @param {() => Promise<T>} fn @returns {Promise<T>} */
export function withPathLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.then(() => {}, () => {});
  locks.set(key, tail);
  void tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return next;
}
/** @param {string} folder @param {string} name @param {Blob | ArrayBuffer} data */
function write(folder, name, data) {
  return withPathLock(`${folder}/${name}`, async () => {
    const f = await (await dir(folder)).getFileHandle(name, { create: true }), w = await f.createWritable();
    try { await w.write(data); await w.close(); } catch (err) { await w.abort().catch(() => {}); throw err; }   // (left open, the file stays locked, and its swap file beside it: neither could be cleared)
  });
}
/** @param {string} folder @param {string} name */
const removeFile = (folder, name) => withPathLock(`${folder}/${name}`, async () => {
  const d = await dir(folder);
  // (a file whose write was just given up can stay locked a moment longer: asked again, or it would be left behind)
  for (let i = 0; i < 20; i++) try { return await d.removeEntry(name); } catch (err) { if (/** @type {any} */ (err)?.name !== 'NoModificationAllowedError') return; await new Promise((r) => setTimeout(r, 25)); }
});

/** Tells the page which photos' records changed (the Library redraws those tiles alone); `th-editor-photos` stays the
 * old boards' word for "read the roll again". @param {string[]} ids @param {Record<string, unknown>} [extra] */
const tell = (ids, extra = {}) => dispatchEvent(new CustomEvent('th-editor-photo', { detail: { ids, ...extra } }));
/** @type {Photo[]} */
let cache = [];
/** @type {Photo[]} */
let bin = [];   // photos deleted lately: out of the Library, still on the phone (`remove`, `restore`)
const urls = /** @type {Map<string, string>} */ (new Map()), tiles = /** @type {Map<string, string>} */ (new Map()), grid = /** @type {Map<string, string>} */ (new Map());   // each photo's camera JPEG; its edit, small, where there is one; its own small tile
/** Replaces a cached object URL, revoking any previous `blob:` URL held under `id`. @param {Map<string, string>} map @param {string} id @param {string} url */
function setUrl(map, id, url) {
  const old = map.get(id);
  if (old && old !== url && old.startsWith('blob:')) URL.revokeObjectURL(old);
  map.set(id, url);
}
/** Every photo, newest first (loaded once at start, then kept in step). */
export const photos = () => cache;
let safe = false;
/** Whether the browser has promised to keep these photos (asked at start): without it, it may clear them when
 * the phone runs low on space. */
export const kept = () => safe;
/** Files with no record. An original with none (its record was lost, or the page closed between the copy and the
 * record) is still the owner's photo: it is given a record again and shows in the Library as "Recovered", never
 * deleted. Only what is no picture at all goes, and a camera JPEG or tile whose original is gone. Files under an
 * hour old (`age`, in ms) are left alone: another tab may be copying them now. Returns how many photos came back. */
export async function sweep(age = 3600e3) {
  const known = new Set(/** @type {Photo[]} */ (await tx('photos', (s) => s.getAll())).map((p) => p.id));
  let back = 0;
  for (const folder of ['raw', 'jpg', 'thumb', 'view', 'grid', 'copy']) {
    const d = await dir(folder);
    for await (const [name, h] of /** @type {any} */ (d).entries()) {
      const id = name.replace(/\.\w+$/, '');
      if (h.kind !== 'file' || known.has(id)) continue;
      const file = /** @type {File} */ (await h.getFile());
      if (Date.now() - file.lastModified < age) continue;
      if (folder === 'raw' && name.endsWith('.stk')) continue;   // a stack cannot be told from its file alone: it is left where it is (`adopt`)
      if (folder === 'raw' && (await adopt(id, name, file).catch(() => false))) { known.add(id); back++; continue; }
      await d.removeEntry(name).catch(() => {});
    }
  }
  if (back) { cache.sort((a, b) => b.taken - a.taken); dispatchEvent(new Event('th-editor-photos')); }
  return back;
}
/** Photos brought in before the shot's own data was kept get it now, once, from their Exif (and their place in
 * the Library by the camera's clock). Returns how many. */
async function fill() {
  let n = 0;
  for (const p of cache.filter((x) => !x.shot)) {
    const { at, ...made } = shot(await jpegHead(p.id));
    await update(p.id, { shot: made, stamp: p.stamp ?? p.taken, taken: p.source ? p.taken : at || p.taken }); n++;   // one handed over keeps the time it came with
  }
  if (n) cache.sort((a, b) => b.taken - a.taken);
  return n;
}
let last = /** @type {Promise<Photo[]> | null} */ (null);
/** The photos as `init` read them: its promise, begun now if no one began it (a page that is only the Library). */
export const loaded = () => last || (failed ? Promise.reject(failed) : init());
let failed = /** @type {unknown} */ (null);
/** Reads the photos (again: a page whose first try was blocked by another tab asks anew with this). */
export function init() { const p = (last = starting()); failed = null; p.catch((e) => { if (last === p) { last = null; failed = e; } }); return p; }   // (blocked by another tab: said until it is asked again; a second open would only queue behind the first)
async function starting() {
  safe = (await navigator.storage?.persist?.().catch(() => false)) || false;
  const all = /** @type {Photo[]} */ (await tx('photos', (s) => s.getAll())).sort((a, b) => b.taken - a.taken);
  cache = all.filter((p) => !p.deleted); bin = all.filter((p) => p.deleted);
  settingsReady.then(() => empty(bin.filter((p) => Date.now() - (p.deleted || 0) > keepDays() * 864e5).map((p) => p.id))).catch((e) => console.warn('photos: deleted ones not cleared', e));   // (once the settings are read: a longer keep chosen there is never cut to the default)
  sweep().catch(() => {});
  fill().then((n) => { if (n) dispatchEvent(new Event('th-editor-photos')); }, () => {});   // the Library reads the roll again
  // each tile is a small picture made once (AUDIT.md 8.1: the camera's 13 MP JPEG was decoded for every tile); the camera's JPEG is read when it is shown big
  const lack = /** @type {Photo[]} */ ([]);
  await Promise.all(cache.map(async (p) => {
    try { setUrl(grid, p.id, URL.createObjectURL(await (await (await dir('grid')).getFileHandle(`${p.id}.jpg`)).getFile())); } catch { lack.push(p); await jpegUrl(p.id); }
    if (p.edited) try { setUrl(tiles, p.id, URL.createObjectURL(await (await (await dir('thumb')).getFileHandle(`${p.id}.jpg`)).getFile())); } catch {}
  }));
  (async () => { for (const [k, p] of lack.entries()) { await small(p.id, await (await (await dir('jpg')).getFileHandle(`${p.id}.jpg`)).getFile()).catch(() => {}); if (k % 6 === 5 || k === lack.length - 1) dispatchEvent(new Event('th-editor-photos')); } })().catch(() => {});   // photos from before tiles: theirs made now, a few at a time
  return cache;
}
/** The photo's small tile (480 pixels on its longer side), made from its picture and kept. @param {string} id @param {Blob} jpg */
async function small(id, jpg) { const b = await reduced(jpg, 480); await write('grid', `${id}.jpg`, b); setUrl(grid, id, URL.createObjectURL(b)); return b; }

const RAF_MAGIC = 'FUJIFILMCCD-RAW';
/** The camera's JPEG inside a RAF: `FUJIFILMCCD-RAW` magic header, its offset and length at bytes 84 and 88 (big-endian),
 * and a JPEG SOI marker (`0xFF 0xD8`). @param {ArrayBuffer} buf */
export function embedded(buf) {
  if (buf.byteLength < 92 || new TextDecoder().decode(new Uint8Array(buf, 0, 15)) !== RAF_MAGIC) return null;
  const v = new DataView(buf), off = v.getUint32(84), len = v.getUint32(88);
  if (off < 92 || len < 4 || off > buf.byteLength || len > buf.byteLength - off) return null;
  const jpg = new Uint8Array(buf, off, len);
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) return null;
  return new Blob([jpg], { type: 'image/jpeg' });
}
/** Reads only the 92-byte RAF header and slices out the embedded JPEG without buffering an 85 MB RAF in RAM. @param {Blob} file */
async function embeddedBlob(file) {
  if (file.size < 92) return null;
  const h = await file.slice(0, 92).arrayBuffer(), v = new DataView(h);
  if (new TextDecoder().decode(new Uint8Array(h, 0, 15)) !== RAF_MAGIC) return null;
  const off = v.getUint32(84), len = v.getUint32(88);
  if (off < 92 || len < 4 || off > file.size || len > file.size - off) return null;
  const bytes = new Uint8Array(await file.slice(off, off + len).arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  return new Blob([bytes], { type: 'image/jpeg' });
}

const RAF = /\.raf$/i, JPEG = /\.jpe?g$/i, STK = /\.stk$/i;
/** The name a photo's original is kept under. @param {string} id @param {Photo['kind']} [kind] */
const orig = (id, kind) => `${id}.${kind === 'jpeg' ? 'jpg' : kind === 'stack' ? 'stk' : 'raf'}`;
/** A picture file made small (`long` pixels on its longer side): 1600 for the screen while it opens, 480 for a tile. @param {Blob} file */
async function reduced(file, long = 1600) {
  const bm = await createImageBitmap(file), k = Math.min(1, long / Math.max(bm.width, bm.height)), c = new OffscreenCanvas(Math.max(1, Math.round(bm.width * k)), Math.max(1, Math.round(bm.height * k)));
  const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
  g.imageSmoothingQuality = 'high'; g.drawImage(bm, 0, 0, c.width, c.height); bm.close();
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}
/** Whether an error is the phone's storage being full. @param {unknown} e */
export const isFull = (e) => /** @type {any} */ (e)?.name === 'QuotaExceededError';
/** Copies one original onto the phone and keeps its record. A file that is not what its name says throws, with
 * nothing kept: what was written of it goes again (an original left with no record would come back as "Recovered", `sweep`).
 * @param {File} file @param {Partial<Photo>} [more] */
async function copyIn(file, more = {}, id = /** @type {string} */ (crypto.randomUUID())) {
  const kind = more.kind || (JPEG.test(file.name) || file.type === 'image/jpeg' ? /** @type {const} */ ('jpeg') : STK.test(file.name) ? /** @type {const} */ ('stack') : undefined);
  try { return await copying(id, kind, file, more); } catch (err) {
    for (const [folder, name] of [['raw', orig(id, kind)], ['jpg', `${id}.jpg`], ['grid', `${id}.jpg`]]) await removeFile(folder, name);
    for (const m of [urls, grid]) { const u = m.get(id); if (u?.startsWith('blob:')) URL.revokeObjectURL(u); m.delete(id); }
    throw err;
  }
}
/** @param {string} id @param {Photo['kind']} kind @param {File} file @param {Partial<Photo>} more */
async function copying(id, kind, file, more) {
  let jpg = /** @type {Blob | null} */ (null), ar = 0;
  if (kind === 'stack') { await write('raw', orig(id, kind), file); }
  else if (kind) { jpg = await reduced(file); await write('raw', orig(id, kind), file); }
  else {
    jpg = await embeddedBlob(file);
    if (!jpg) throw new Error('Not a valid Fujifilm RAF file');
    await write('raw', orig(id), file);
  }
  if (jpg) { await write('jpg', `${id}.jpg`, jpg); setUrl(urls, id, URL.createObjectURL(jpg)); ar = await shapeOf(await small(id, jpg)); }
  const { at, ...made } = kind === 'stack' ? { at: 0, camera: '', lens: '', iso: 0, time: 0, f: 0, mm: 0 } : shot(new Uint8Array(await (kind ? file : jpg || new Blob()).slice(0, 1 << 17).arrayBuffer()));   // a JPEG's own Exif; a RAF's is in the camera's JPEG inside it
  /** @type {Photo} */
  const p = { name: file.name, size: file.size, taken: at || file.lastModified, stamp: file.lastModified, shot: made, added: Date.now(), film: '', rating: 0, flag: 'none', ...(ar ? { ar } : {}), ...(kind ? { kind } : {}), ...more, id };
  await tx('photos', (s) => s.put(p), 'readwrite');
  return p;
}

/** Gives an original that has no record one again, where it lies (no copy). False for a file that is no picture.
 * @param {string} id @param {string} name its file's name @param {File} file */
async function adopt(id, name, file) {
  const kind = /\.jpg$/.test(name) ? /** @type {const} */ ('jpeg') : undefined;
  if (!kind && !/\.raf$/.test(name)) return false;   // a stack cannot be told from its file alone: it is left where it is
  const jpg = kind ? await reduced(file) : await embeddedBlob(file);
  if (!jpg) return false;
  await write('jpg', `${id}.jpg`, jpg); setUrl(urls, id, URL.createObjectURL(jpg)); await small(id, jpg);
  const { at, ...made } = shot(new Uint8Array(await (kind ? file : jpg).slice(0, 1 << 17).arrayBuffer()));
  /** @type {Photo} */
  const p = { id, name: `Recovered ${id.slice(0, 8)}.${kind ? 'jpg' : 'RAF'}`, size: file.size, taken: at || file.lastModified, stamp: file.lastModified, shot: made, added: Date.now(), film: '', rating: 0, flag: 'none', ...(kind ? { kind } : {}) };
  await tx('photos', (s) => s.put(p), 'readwrite');
  cache = [p, ...cache];
  return true;
}

/** Copies RAFs and JPEGs onto the phone; `step(done, total)` after each. A file already here (the same name, size
 * and time) is not copied twice, so picking a set again after an import was cut off carries on where it stopped.
 * Returns how many were copied, how many were here already, how many could not be read, and (`full`, when any) how
 * many there was no room for on the phone.
 * @param {File[]} files @param {(k: number, n: number) => void} step */
/** `o.signal` stops between files (what was copied stays: `stopped` says so); `o.again` copies a file even when one
 * like it is here (the owner chose it on the import screen); `o.more` goes on every new record (the import's `batch`).
 * `ids`: the photos copied, in order. @param {File[]} files @param {(k: number, n: number) => void} step
 * @param {{ signal?: AbortSignal, again?: boolean, more?: Partial<Photo> }} [o] */
export async function add(files, step, o = {}) {
  const ours = files.filter((f) => RAF.test(f.name) || JPEG.test(f.name)), ids = /** @type {string[]} */ ([]);
  let k = 0, had = 0, bad = 0, out = 0, stopped = false;
  for (const f of ours) {
    if (o.signal?.aborted) { stopped = true; break; }
    const same = (/** @type {Photo} */ p) => p.name === f.name && p.size === f.size && (p.stamp ?? p.taken) === f.lastModified, gone = o.again ? null : bin.find(same);
    if (gone) { await restore([gone.id]); had++; }   // deleted lately and picked again: brought back, not copied twice
    else if (!o.again && cache.some(same)) had++;
    else if (out || !(await room(f.size))) out++;   // no room for it: not begun (once one did not fit, nor the rest)
    else try { const p = await copyIn(f, o.more); cache = [p, ...cache].sort((a, b) => b.taken - a.taken); ids.push(p.id); tell([p.id]); } catch (err) { if (isFull(err)) out++; else bad++; }
    step(++k, ours.length);
  }
  const said = { added: ids.length, had, bad, ...(out ? { full: out } : {}), ...(stopped ? { stopped: ours.length - k } : {}) };
  return /** @type {typeof said & { ids: string[] }} */ (Object.defineProperty(said, 'ids', { value: ids }));   // (not enumerable: the result reads as it always has)
}
/** One original brought back onto the phone (WP5's backup restore): copied as an import copies it (room checked first,
 * a failed copy cleaned up), under `id` when given (a photo the backup knows, its marks kept when its record is still
 * here) and `name`. Throws QuotaExceededError when there is no room. @param {File} file @param {{ id?: string, name?: string, more?: Partial<Photo> }} [o] */
export async function importOriginal(file, o = {}) {
  if (!(await room(file.size))) throw new DOMException('This phone is out of space.', 'QuotaExceededError');
  const f = o.name && o.name !== file.name ? new File([file], o.name, { type: file.type, lastModified: file.lastModified }) : file;
  const had = o.id ? [...cache, ...bin].find((x) => x.id === o.id) : null;
  const keep = had ? (({ id, name, size, taken, stamp, shot, added, deleted, view, ...rest }) => rest)(had) : {};
  const p = await copyIn(f, { ...o.more, ...keep }, o.id);
  cache = [p, ...cache.filter((x) => x.id !== p.id)].sort((a, b) => b.taken - a.taken); bin = bin.filter((x) => x.id !== p.id);
  tell([p.id]);
  return p;
}
/** Whether the browser says there is room for `bytes` more (and a little over, for its camera JPEG and tile); yes when it cannot say. @param {number} bytes */
async function room(bytes) {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return !e?.quota || e.quota - (e.usage || 0) > bytes * 1.05 + (4 << 20);
}

/** Keeps a photo made here from others (a stack, app/stack.js): its file, the camera JPEG of the photo it was made
 * from for its tile and its Exif, and its record. @param {string} name @param {BlobPart[]} parts its file @param {string} from the photo whose JPEG it takes @param {Partial<Photo>} more */
export async function addMade(name, parts, from, more) {
  const id = crypto.randomUUID(), file = new Blob(parts);
  await write('raw', orig(id, 'stack'), file);
  try { const jpg = await (await (await dir('jpg')).getFileHandle(`${from}.jpg`)).getFile(); await write('jpg', `${id}.jpg`, jpg); setUrl(urls, id, URL.createObjectURL(jpg)); await small(id, jpg); } catch { /* it has none: the tile is the sample's until the stack is edited */ }
  /** @type {Photo} */
  const p = { id, name, size: file.size, taken: Date.now(), added: Date.now(), film: '', rating: 0, flag: 'none', kind: 'stack', ...more };
  await tx('photos', (s) => s.put(p), 'readwrite');
  cache = [p, ...cache].sort((a, b) => b.taken - a.taken);
  tell([p.id]);
  return p;
}

/** A file opened for a look only (the self-test's picked RAF, app/visit.js): its record in this page's memory, its
 * camera JPEG shown from memory; nothing written, so it is never in the Library. Gives its id. @param {File} file */
export async function visit(file) {
  const id = `visit-${crypto.randomUUID()}`, kind = JPEG.test(file.name) || file.type === 'image/jpeg' ? /** @type {const} */ ('jpeg') : undefined;
  const jpg = kind ? file : await embeddedBlob(file);
  if (jpg) setUrl(urls, id, URL.createObjectURL(jpg));
  const { at, ...made } = shot(new Uint8Array(await (jpg || new Blob()).slice(0, 1 << 17).arrayBuffer()));
  visiting.set(id, file);
  cache = [{ id, name: file.name, size: file.size, taken: at || file.lastModified, stamp: file.lastModified, shot: made, added: Date.now(), film: '', rating: 0, flag: 'none', ...(kind ? { kind } : {}) }, ...cache];
  return id;
}

/** @param {string} id @param {Partial<Photo>} patch @param {Record<string, unknown>} [extra] */
export async function update(id, patch, extra = {}) {
  const p = cache.find((x) => x.id === id);
  if (!p) return;
  Object.assign(p, patch);
  if (isVisit(id)) return;   // (open for a look: in memory only)
  await tx('photos', (s) => s.put(p), 'readwrite');
  tell([id], extra);
}
/** Changes many records in one transaction, settled when it commits (a phone out of room aborts it whole, and the
 * records in memory go back to what they were). @param {[string, Partial<Photo>][]} patches @param {Record<string, unknown>} [extra] */
export async function updateMany(patches, extra = {}) {
  const was = /** @type {[Photo, Photo][]} */ ([]), by = new Map(cache.map((p) => [p.id, p]));
  for (const [id, patch] of patches) { const p = isVisit(id) ? null : by.get(id); if (p) { was.push([p, { ...p }]); Object.assign(p, patch); } }
  if (!was.length) return;
  try {
    await putAll(was.map(([p]) => p));
  } catch (err) { for (const [p, old] of was) { for (const k of Object.keys(p)) if (!(k in old)) delete /** @type {any} */ (p)[k]; Object.assign(p, old); } throw err; }
  finally { tell(was.map(([p]) => p.id), extra); }
}

/** An object URL for the photo's camera JPEG (kept for the session). @param {string} id */
export async function jpegUrl(id) {
  if (!urls.has(id)) {
    try { urls.set(id, URL.createObjectURL(await (await (await dir('jpg')).getFileHandle(`${id}.jpg`)).getFile())); } catch { urls.set(id, '/photos/assets/sample.jpg'); }
  }
  return urls.get(id);
}
/** The photo's tile as a file, to decode off the page's thread (createImageBitmap): its edit's, else its own small
 * tile, else the camera's JPEG; null when it has none. @param {string} id */
export async function tileBlob(id) {
  for (const [folder, ok] of /** @type {[string, boolean][]} */ ([['thumb', !!cache.find((x) => x.id === id)?.edited], ['grid', true], ['jpg', true]])) {
    const f = ok ? await pictureIn(folder, id) : null;
    if (f) return f;
  }
  return null;
}
/** A photo's picture in one folder, or null. @param {string} folder @param {string} id */
async function pictureIn(folder, id) { try { return await (await (await dir(folder)).getFileHandle(`${id}.jpg`)).getFile(); } catch { return null; } }
/** The ids whose original is on the phone (one listing of the folder): a record without is a photo whose file was lost. */
export async function originals() {
  const out = new Set(), d = await dir('raw');
  for await (const name of /** @type {any} */ (d).keys()) out.add(String(name).replace(/\.\w+$/, ''));
  return out;
}
/** Bytes kept in each of this site's folders on the phone: originals, camera JPEGs, tiles, edit tiles, kept views,
 * kept copies and an export's kept bands. */
export async function sizes() {
  const out = /** @type {Record<string, number>} */ ({}), root = await navigator.storage.getDirectory();
  const walk = async (/** @type {any} */ d) => { let n = 0; for await (const h of d.values()) n += h.kind === 'file' ? (await h.getFile()).size : await walk(h); return n; };
  for (const folder of ['raw', 'jpg', 'grid', 'thumb', 'view', 'copy', 'export']) out[folder] = await walk(await root.getDirectoryHandle(folder, { create: true })).catch(() => 0);
  return out;
}
/** Frees what is made again when wanted: the kept views (made at the next open), the kept copies (made from the RAF)
 * and an export's kept bands (`but` the running export's). Originals, tiles, edits are never touched. @param {string} [but] */
export async function clearCaches(but = '') {
  const root = await navigator.storage.getDirectory();
  for (const folder of ['view', 'copy', 'export']) {
    const d = await root.getDirectoryHandle(folder, { create: true });
    for await (const name of /** @type {any} */ (d).keys()) if (name !== but) await d.removeEntry(name, { recursive: true }).catch(() => {});
  }
  const marked = [...cache, ...bin].filter((p) => p.view);
  for (const p of marked) delete p.view;
  if (marked.length) await putAll(marked).catch(() => {});   // (a mark left behind only makes a view that is gone looked for, and not found)
}
/** The first bytes of the photo's camera JPEG (of a JPEG itself: its small copy carries none): its Exif is in them. @param {string} id */
export async function jpegHead(id) {
  const own = cache.find((x) => x.id === id)?.kind === 'jpeg';
  try { return new Uint8Array(await (await (await (await dir(own ? 'raw' : 'jpg')).getFileHandle(`${id}.jpg`)).getFile()).slice(0, 1 << 17).arrayBuffer()); } catch { return new Uint8Array(0); }
}
/** The photo's Library tile: its edit where one was kept, else its own small tile, else the camera's JPEG. @param {string} id */
export const urlNow = (id) => tiles.get(id) || grid.get(id) || urls.get(id) || '/photos/assets/sample.jpg';
/** The photo big (the cull view): the camera's JPEG once read (`jpegUrl`), else its tile. @param {string} id */
export const bigNow = (id) => (tiles.has(id) ? '' : urls.get(id)) || urlNow(id);
/** Keeps a small picture of the photo as edited, for its tile; null when it is back as imported. @param {string} id @param {Blob | null} blob */
export async function saveTile(id, blob) {
  if (isVisit(id)) return;   // (open for a look: no tile kept)
  const old = tiles.get(id);
  if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
  tiles.delete(id);
  if (blob) { await write('thumb', `${id}.jpg`, blob); setUrl(tiles, id, URL.createObjectURL(blob)); } else { await removeFile('thumb', `${id}.jpg`); await dropView(id); }
  await update(id, { edited: !!blob, ar: await shapeOf(blob || (await pictureIn('grid', id))) }, { stale: true });   // (a crop changes its proportion)
}
/** Drops stale edit thumbnails and kept views for photos modified outside the editor (batch paste, sync, style, match,
 * or restore), clearing `view` and notifying the Library so tiles never stay stale.
 * @param {string[]} ids @param {{ edited?: boolean }} [o] */
export async function invalidateTiles(ids, o = {}) {
  const list = [...new Set(ids)].filter((id) => id && !isVisit(id));
  if (!list.length) return;
  const by = new Map(cache.map((p) => [p.id, p]));
  const patches = /** @type {[string, Partial<Photo>][]} */ ([]);
  await Promise.all(list.map(async (id) => {
    const old = tiles.get(id);
    if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
    tiles.delete(id);
    await removeFile('thumb', `${id}.jpg`);
    await removeFile('view', `${id}.pic`);
    const p = by.get(id);
    if (p) {
      const patch = /** @type {Partial<Photo>} */ ({ view: '' });
      patch.ar = await shapeOf(await pictureIn('grid', id));
      if (o.edited !== undefined) patch.edited = o.edited;
      patches.push([id, patch]);
    }
  }));
  if (patches.length) await updateMany(patches, { stale: true }).catch(() => {});
  else tell(list, { stale: true });
}
/** Keeps the photo as edited, the screen's size, to show while it opens again (kept-view.js), with `mark`, the mark of
 * the edit it was made from. It counts in what the Library says is kept here; it is never backed up. @param {string} id @param {Blob} blob @param {string} mark */
export async function saveView(id, blob, mark) { if (!cache.some((p) => p.id === id) || isVisit(id)) return; await write('view', `${id}.pic`, blob); await update(id, { view: mark }); }
/** The kept picture, if there is one. @param {string} id @returns {Promise<Blob | null>} */
export const viewFile = async (id) => { try { return await (await (await dir('view')).getFileHandle(`${id}.pic`)).getFile(); } catch { return null; } };
const dropView = async (/** @type {string} */ id) => { const p = cache.find((x) => x.id === id) || bin.find((x) => x.id === id); if (p?.view) { delete p.view; await tx('photos', (s) => s.put(p), 'readwrite'); } await removeFile('view', `${id}.pic`); };
/** How long a deleted photo can still be brought back when nothing else is chosen. */
export const KEEP_DAYS = 7;
/** How long a deleted photo can still be brought back, in days: Settings › Storage › Keep deleted photos for (`storage.binDays`). */
export const keepDays = () => { try { return Number(setting('storage.binDays')) || KEEP_DAYS; } catch { return KEEP_DAYS; } };
/** Deletes photos: they leave the Library at once and can be brought back for `keepDays()` (`restore`), after which
 * they go from this phone for good (`init`, after `keepDays()`), or at once with `empty`. @param {string[]} ids */
export async function remove(ids) {
  const out = new Set(ids), going = cache.filter((x) => out.has(x.id)), now = Date.now();
  if (!going.length) return;
  for (const p of going) p.deleted = now;
  try { await putAll(going); } catch (err) { for (const p of going) delete p.deleted; throw err; }   // (none deleted when the phone would not keep it)
  bin.push(...going);
  cache = cache.filter((p) => !out.has(p.id));
  for (const p of going) await dropView(p.id);   // its kept picture goes now: it is made again from the edit
  tell(going.map((p) => p.id));
}
/** Every record given, in one transaction, settled when it commits. @param {Photo[]} list */
async function putAll(list) {
  const d = await open();
  await new Promise((res, rej) => {
    const t = d.transaction('photos', 'readwrite'), s = t.objectStore('photos');
    for (const p of list) s.put(p);
    t.oncomplete = () => res(undefined); t.onabort = t.onerror = () => rej(t.error || new DOMException('The write was not kept.', 'AbortError'));
  });
}
/** The photos deleted and not yet gone. */
export const deleted = () => bin;
/** Brings deleted photos back, with their edits. @param {string[]} [ids] all of them when not given */
export async function restore(ids) {
  const want = ids && new Set(ids), back = bin.filter((x) => !want || want.has(x.id)), was = back.map((p) => p.deleted);
  if (!back.length) return;
  for (const p of back) delete p.deleted;
  try { await putAll(back); } catch (err) { back.forEach((p, i) => { p.deleted = was[i]; }); throw err; }
  bin = bin.filter((p) => p.deleted); cache.push(...back); cache.sort((a, b) => b.taken - a.taken);
  tell(back.map((p) => p.id));
}
/** Takes deleted photos from this phone for good: the original, its JPEG and tile, its record, edits, URLs and caches.
 * @param {string[]} [ids] every deleted photo when not given */
export async function empty(ids) {
  const targets = bin.filter((x) => !ids || ids.includes(x.id)), gone = /** @type {string[]} */ ([]);
  for (const { id } of targets) {
    for (const [folder, name] of [['raw', `${id}.raf`], ['raw', `${id}.jpg`], ['raw', `${id}.stk`], ['jpg', `${id}.jpg`], ['thumb', `${id}.jpg`], ['view', `${id}.pic`], ['grid', `${id}.jpg`], ['copy', copyName(id)], ['copy', metaName(id)]]) await removeFile(folder, name);
    await tx('photos', (s) => s.delete(id), 'readwrite'); await tx('edits', (s) => s.delete(id), 'readwrite');
    await import('./doc/store.js').then((d) => d.tx(['docs', 'history', 'unreadable'], 'readwrite', (t) => {
      t.objectStore('docs').delete(id);
      t.objectStore('history').delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
      t.objectStore('unreadable').delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
      return () => undefined;
    })).catch(() => {});   // its edit document, histories and unreadable backups
    for (const m of [urls, tiles, grid]) { const u = m.get(id); if (u?.startsWith('blob:')) URL.revokeObjectURL(u); m.delete(id); }
    visiting.delete(id);
    await import(['/lab/engine/seg', 'index.js'].join('/')).then((m) => m.drop?.(id)).catch(() => {});   // its saved AI masks
    bin = bin.filter((p) => p.id !== id);
    gone.push(id);
  }
  if (gone.length) tell(gone, { stale: true });
}
/** How many bytes this site keeps on the phone (the photos are nearly all of it). */
export const usage = async () => (await navigator.storage?.estimate?.())?.usage ?? cache.reduce((s, p) => s + p.size, 0);
/** The original as a file on disk, under its own name (nothing is read until something reads it). @param {string} id */
export async function rawFile(id) {
  const v = visiting.get(id); if (v) return v;
  const p = cache.find((x) => x.id === id), f = await (await (await dir('raw')).getFileHandle(orig(id, p?.kind))).getFile();
  return new File([f], p?.name || orig(id, p?.kind), { type: p?.kind === 'jpeg' ? 'image/jpeg' : '', lastModified: p?.taken || f.lastModified });
}
/** Every saved edit, by photo id. @returns {Promise<Map<string, Edit>>} */
export async function edits() {
  const d = await open();
  return new Promise((res, rej) => {
    const out = new Map(), q = d.transaction('edits').objectStore('edits').openCursor();
    q.onsuccess = () => { const c = q.result; if (c) { out.set(String(c.key), c.value); c.continue(); } else res(out); };
    q.onerror = () => rej(q.error);
  });
}
/** The original RAF. @param {string} id */
export const raw = async (id) => (visiting.get(id) || (await (await (await dir('raw')).getFileHandle(`${id}.raf`)).getFile())).arrayBuffer();

/** The legacy saved edit, if any (read-only since the switch-over, 2026-12-02: edits live in the `docs` and `history`
 * stores, app/doc/store.js; this record is only read, to migrate it). @param {string} id @returns {Promise<Edit | undefined>} */
export const loadEdit = (id) => tx('edits', (s) => s.get(id));
