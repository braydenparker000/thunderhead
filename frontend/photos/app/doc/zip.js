// @ts-check
// A zip file made and read with what the browser has (docs/design/EDITOR-ARCHITECTURE.md §5.3): stored entries (no
// compression: edits are small and originals are compressed already), each with its CRC-32, names in UTF-8, built as a
// Blob from parts, so an original kept in OPFS goes in as its own File, never copied into memory (its CRC is read as a
// stream). Reading checks every entry's CRC, so a damaged or cut file is refused with the entry named, never half read.
// No zip64: a file is held under 4 GiB and 65,535 entries, and says so when asked for more. app/pack.js reads the packs
// people pass around (deflated too); this is the backup's own format.

const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
/** CRC-32 carried over chunks: start with 0, feed each chunk's bytes with the last result. @param {Uint8Array} bytes @param {number} [crc] */
export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
/** @param {Blob} b */
async function crcOf(b) {
  let c = 0;
  const r = b.stream().getReader();
  for (;;) { const { done, value } = await r.read(); if (done) return c; c = crc32(value, c); }
}
export const LIMIT = 0xffffffff, MOST = 0xffff;
const enc = new TextEncoder();
/** A date as DOS time and date. @param {Date} d */
const dos = (d) => [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), (Math.max(1980, d.getFullYear()) - 1980 << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];

/** @typedef {{ name: string, data: string | Uint8Array | Blob }} In */
/** The entries as one zip Blob, in the order given. Throws when it would need zip64 or a name is used twice.
 * @param {In[]} entries @param {{ date?: Date }} [o] @returns {Promise<Blob>} */
export async function zip(entries, o = {}) {
  if (entries.length > MOST) throw new RangeError(`more than ${MOST} files: too many for one backup file`);
  const [time, date] = dos(o.date || new Date()), parts = /** @type {BlobPart[]} */ ([]), central = /** @type {Uint8Array[]} */ ([]), seen = new Set();
  let at = 0;
  for (const e of entries) {
    if (seen.has(e.name)) throw new Error(`${e.name} twice`);
    seen.add(e.name);
    const name = enc.encode(e.name), blob = e.data instanceof Blob ? e.data : new Blob([typeof e.data === 'string' ? enc.encode(e.data) : /** @type {Uint8Array<ArrayBuffer>} */ (e.data)]);
    const crc = await crcOf(blob), size = blob.size;
    if (at + 30 + name.length + size > LIMIT) throw new RangeError('more than 4 GiB: too large for one backup file (leave the originals out, or save fewer)');
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true); head.setUint16(10, time, true); head.setUint16(12, date, true);
    head.setUint32(14, crc, true); head.setUint32(18, size, true); head.setUint32(22, size, true); head.setUint16(26, name.length, true); head.setUint16(28, 0, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x0800, true); dir.setUint16(10, 0, true); dir.setUint16(12, time, true); dir.setUint16(14, date, true);
    dir.setUint32(16, crc, true); dir.setUint32(20, size, true); dir.setUint32(24, size, true); dir.setUint16(28, name.length, true); dir.setUint32(42, at, true);
    parts.push(head.buffer, /** @type {BlobPart} */ (name), blob);
    central.push(new Uint8Array(dir.buffer), name);
    at += 30 + name.length + size;
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0), end = new DataView(new ArrayBuffer(22));
  if (at + dirSize + 22 > LIMIT) throw new RangeError('more than 4 GiB: too large for one backup file');
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  return new Blob([...parts, .../** @type {BlobPart[]} */ (central), end.buffer], { type: 'application/zip' });
}

/** An entry: `bytes()`/`text()` read it whole and check its CRC; `blob()` gives its bytes as a Blob without reading
 * them (an original, imported as a stream), and `check()` reads that stream through the CRC.
 * @typedef {{ name: string, size: number, crc: number, blob(): Promise<Blob>, check(): Promise<boolean>, bytes(): Promise<Uint8Array>, text(): Promise<string> }} Entry */
/** A zip's entries by name. Throws, saying why, when it is not a zip this reads or its directory is damaged.
 * @param {Blob} file @returns {Promise<Map<string, Entry>>} */
export async function unzip(file) {
  const tailAt = Math.max(0, file.size - 65_558), tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('not a zip file, or cut short');
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
  if (at + size > file.size) throw new Error('the file is cut short');
  const dir = new DataView(await file.slice(at, at + size).arrayBuffer()), out = /** @type {Map<string, Entry>} */ (new Map()), dec = new TextDecoder();
  let o = 0;
  for (let n = 0; n < count; n++) {
    if (o + 46 > dir.byteLength || dir.getUint32(o, true) !== 0x02014b50) throw new Error('its list of files is damaged');
    const how = dir.getUint16(o + 10, true), crc = dir.getUint32(o + 16, true), packed = dir.getUint32(o + 20, true), full = dir.getUint32(o + 24, true), nameLen = dir.getUint16(o + 28, true), local = dir.getUint32(o + 42, true);
    const name = dec.decode(new Uint8Array(dir.buffer, o + 46, nameLen));
    o += 46 + nameLen + dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
    const where = async () => {
      const head = new DataView(await file.slice(local, local + 30).arrayBuffer());
      if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new Error(`${name} is damaged`);
      const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      if (from + packed > file.size) throw new Error(`${name} is cut short`);
      return file.slice(from, from + packed);
    };
    const bytes = async () => {
      if (how !== 0) throw new Error(`${name} is packed in a way this does not read`);
      const b = new Uint8Array(await (await where()).arrayBuffer());
      if (b.length !== full || crc32(b) !== crc) throw new Error(`${name} is damaged`);
      return b;
    };
    out.set(name, { name, size: full, crc, blob: where, check: async () => how === 0 && (await crcOf(await where())) === crc, bytes, text: async () => dec.decode(await bytes()) });
  }
  return out;
}
