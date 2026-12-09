// @ts-check
// The engine's profiles (docs/engineering/ENGINE-RESEARCH.md): the owner's private set of camera-matching
// profiles (a zip of DCPs, Adobe RGB tables and look XMPs) is loaded once, kept in this browser's own
// storage (IndexedDB), never on the site, and turned into the list the profile picker shows.
import { parseDcp, parseRgbTable } from './dcp.js';
import { parseLook, spline } from './look.js';

/** Unzips a stored or deflated zip in the browser. @param {ArrayBuffer} buf @returns {Promise<Map<string, ArrayBuffer>>} */
export async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), out = new Map();
  let e = buf.byteLength - 22;
  const minE = Math.max(0, buf.byteLength - 65557);
  while (e >= minE && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < minE) throw new Error('Not a zip file.');
  let p = v.getUint32(e + 16, true);
  for (let i = 0, count = v.getUint16(e + 10, true); i < count; i++) {
    if (p + 46 > buf.byteLength || v.getUint32(p, true) !== 0x02014b50) throw new Error('Truncated zip central directory.');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    if (p + 46 + nl + xl + cl > buf.byteLength) throw new Error('Truncated zip entry.');
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)), local = v.getUint32(p + 42, true);
    if (local + 30 > buf.byteLength) throw new Error('Invalid zip local header.');
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (start + size > buf.byteLength) throw new Error('Truncated zip payload.');
    const raw = u8.slice(start, start + size);
    const baseName = name.split('/').pop() || '';
    if (!name.endsWith('/') && !name.includes('__MACOSX/') && !baseName.startsWith('._')) {
      if (method !== 0 && method !== 8) throw new Error(`Unsupported zip method ${method}.`);
      out.set(baseName, method === 0 ? raw.buffer : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}

const DB = 'th-engine', STORE = 'profiles';
const db = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
/** @param {'get' | 'put'} op @param {ArrayBuffer} [value] */
const idb = async (op, value) => { const d = /** @type {IDBDatabase} */ (await db()); return new Promise((res, rej) => {   // settled by the transaction: a write not kept (storage full) aborts at the commit
  const t = d.transaction(STORE, op === 'put' ? 'readwrite' : 'readonly'), s = t.objectStore(STORE), r = op === 'put' ? s.put(value, 'set') : s.get('set');
  t.oncomplete = () => { d.close(); res(r.result); }; t.onabort = t.onerror = () => { d.close(); rej(t.error || r.error || new DOMException('The write was not kept.', 'AbortError')); }; }); };

/** Keeps the zip on this phone. @param {ArrayBuffer} buf */
export const saveSet = (buf) => idb('put', buf);
/** The stored zip, if any. @returns {Promise<ArrayBuffer | undefined>} */
export const storedSet = () => /** @type {any} */ (idb('get'));

/** The picker's entries: each base profile, each film-simulation look (a base profile plus an RGB table), and
 * each Adobe look the engine can render in full (Adobe Color: the base profile, plus the look's own table
 * and its point curve after the profile's tone curve).
 * @param {Map<string, ArrayBuffer>} files @param {string} model the camera, e.g. "Fujifilm X-E5" */
export async function catalogue(files, model) {
  /** @type {{ id: string, label: string, profile: import('./dcp.js').Profile, table: null | ReturnType<typeof parseRgbTable> }[]} */
  const list = [], byName = new Map(), dcps = /** @type {import('./dcp.js').Profile[]} */ ([]);
  for (const [name, buf] of files) {
    if (!name.endsWith('.dcp')) continue;
    let p; try { p = parseDcp(buf); } catch { continue; }
    byName.set(p.name, p); dcps.push(p);
    list.push({ id: name, label: p.name.replace(/^Camera /, ''), profile: p, table: null });
  }
  for (const [name, buf] of files) {
    if (!name.endsWith('.xmp')) continue;
    const text = new TextDecoder().decode(buf), base = /crs:CameraProfile="([^"]+)"/.exec(text)?.[1], label = /Camera ([^.]+)\.xmp$/.exec(name)?.[1];
    const tableFile = [...files.keys()].find((k) => k === `table ${label}.bin`);
    const baseProf = base ? (dcps.find((p) => p.name === base && p.model === model) || byName.get(base)) : null;
    if (baseProf && label && tableFile) { list.push({ id: name, label, profile: baseProf, table: parseRgbTable(/** @type {ArrayBuffer} */ (files.get(tableFile))) }); continue; }
    const l = label ? null : await parseLook(text).catch(() => null), b = l && (dcps.find((p) => p.name === l.base && p.model === model) || byName.get(l.base));
    if (!l?.look || l.needs.length || !b) continue;
    const curve = l.curve;
    let tone = b.tone;
    if (curve && b.tone) {
      const n = b.tone.length / 2, baseFn = spline(Array.from({ length: n }, (_, i) => b.tone[i * 2]), Array.from({ length: n }, (_, i) => b.tone[i * 2 + 1]));
      tone = new Float32Array(129 * 2);
      for (let i = 0; i < 129; i++) { const u = i / 128, x = u * u; tone[i * 2] = x; tone[i * 2 + 1] = curve(Math.max(0, Math.min(1, baseFn(x)))); }
    }
    list.push({ id: name, label: l.name, profile: { ...b, name: l.name, look2: l.look, tone }, table: null });
  }
  // Adobe Color first (the base every edit starts from), then the film simulations in the camera's own order
  const order = ['Adobe Color', 'Adobe Standard', 'Adobe Neutral', 'Adobe Portrait', 'PROVIA', 'Velvia', 'ASTIA', 'CLASSIC CHROME', 'REALA ACE', 'Pro Neg Hi', 'Pro Neg Std', 'CLASSIC Neg', 'NOSTALGIC Neg', 'ETERNA', 'BLEACH BYPASS', 'ACROS', 'Monochrome', 'Sepia'];
  const rank = (/** @type {string} */ l) => { const i = order.findIndex((o) => l.toUpperCase().startsWith(o.toUpperCase())); return i < 0 ? 99 : i; };
  return list.filter((e) => !model || !e.profile.model || e.profile.model === model || /X-H2/.test(e.profile.model) || /^Adobe /.test(e.label)).sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
}
