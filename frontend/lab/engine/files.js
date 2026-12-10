// @ts-check
// The files an export writes: JPEG, PNG and 16-bit TIFF. Each takes the photo a few rows at a time and grows a
// Blob, which the browser keeps, not the page: a 40 MP export never sits whole in the page's memory.
import { block, blockForJpeg, entry } from './exif.js';
import { p3Profile, srgbProfile } from './icc.js';
import { withWatermark } from './watermark.js';

/** A file being written: `rows` takes the next n rows (sRGB, 16 bits a colour, three a pixel).
 * @typedef {{ rows: (px: Uint16Array, n: number) => Promise<void>, done: () => Promise<Blob> }} Writer */

/** A JPEG encoder: one band of 8-bit RGB rows to a JPEG of its own (the decoder's, app/decoder.js `jpegBand`).
 * @typedef {(rgb: Uint8Array, w: number, h: number, quality: number, fine: boolean) => Promise<Uint8Array>} Band */
/** What a file is to be, as plain data that can cross to the export's thread: its format (as the Export board
 * names it: 'JPEG', 'PNG', 'PNG 16', 'TIFF 16'), its JPEG quality, the Exif it carries (exif.js `carry`), a comment
 * line (`note`), optional UTF-8 IPTC/XMP packet (`xmp`), optional text watermark (`watermark`), and colour space (`wide`).
 * @typedef {{ fmt: string, q: number, kept: import('./exif.js').Entry[] | null, note?: string, wide?: boolean, xmp?: string, watermark?: import('./watermark.js').WatermarkSpec | null }} Spec */

/** The writer a Spec asks for, at w × h. @param {Spec} s @param {number} w @param {number} h @param {Band | null} band @returns {Writer} */
export function writer(s, w, h, band) {
  const icc = s.wide ? p3Profile() : srgbProfile(), name = s.wide ? 'Display P3' : 'sRGB IEC61966-2.1';
  let out;
  if (s.fmt === 'JPEG') { if (!band) throw new Error('no JPEG encoder'); out = jpeg(w, h, s.q, band, s.kept && blockForJpeg(s.kept), s.note, icc, s.xmp); }
  else if (s.fmt === 'PNG' || s.fmt === 'PNG 16') out = png(w, h, s.kept && block(s.kept), s.note, icc, name, s.xmp, s.fmt === 'PNG 16' ? 16 : 8);
  else out = tiff(w, h, s.kept, s.note, icc, s.xmp);
  return s.watermark?.text?.trim() ? withWatermark(out, w, h, s.watermark) : out;
}

/** A line of text as bytes, anything past ASCII written as JSON's \u escapes (a PNG's text is Latin-1). @param {string} t */
const ascii = (t) => Uint8Array.from(t.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`), (c) => c.charCodeAt(0));
const utf8 = (/** @type {string} */ t) => new TextEncoder().encode(t);
const XMP_HDR = 'http:' + '//ns.adobe.com/xap/1.0/\0';

const SEED = 0x9e3779b9;
let seed = SEED;
/** The dither starts again from the same place: an export calls it first, so its files hang only on the photo. */
export function reseed() { seed = SEED; }
/** 16 bits to 8, rounded up or down by chance in proportion (the same chance for all three colours, so greys stay
 * grey), so a smooth sky doesn't band. Rectangular, one level wide: a value that is a level already (an unedited
 * JPEG's every pixel) stays exactly that level.
 * @param {Uint16Array} px @param {Uint8Array} out */
function eight(px, out) {
  let s = seed;
  for (let i = 0; i < px.length; i += 3) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    const d = (s >>> 8) & 255;
    out[i] = (px[i] + d) / 257;
    out[i + 1] = (px[i + 1] + d) / 257;
    out[i + 2] = (px[i + 2] + d) / 257;
  }
  seed = s;
}
const bytes = (/** @type {number[]} */ ...b) => new Uint8Array(b);

/** A JPEG. The decoder's encoder makes it a band at a time; every band shares its tables, so their scans join
 * into one file with a restart marker between them.
 * @param {number} w @param {number} h @param {number} quality 1 to 100
 * @param {Band} band @param {Uint8Array | null} exif @param {string} [note]
 * @param {Uint8Array | null} [icc] @param {string} [xmp] optional IPTC/XMP UTF-8 XML packet (APP1) @returns {Writer} */
export function jpeg(w, h, quality, band, exif, note, icc = null, xmp = '') {
  const fine = quality >= 90, cell = fine ? 8 : 16, across = Math.ceil(w / cell), q = Math.max(1, Math.min(100, Math.round(quality)));
  const deep = Math.max(1, Math.min(256 / cell, Math.floor(65535 / across))) * cell, line = w * 3;
  let blob = new Blob([]), k = 0, hold = new Uint8Array(line * deep), have = 0, y = 0, chain = Promise.resolve();
  const part = async (/** @type {Uint8Array} */ rgb, /** @type {number} */ n) => {
    const j = await band(rgb, w, n, q, fine), head = [];
    let p = 2;
    const len = () => { if (j[p] !== 0xff || p + 4 > j.length) throw new Error('the JPEG band is not as expected'); return 2 + ((j[p + 2] << 8) | j[p + 3]); };
    for (; j[p + 1] !== 0xda; p += len()) {
      const seg = j.slice(p, p + len());
      if (seg[1] === 0xc0) { seg[5] = h >> 8; seg[6] = h & 255; }
      head.push(seg);
    }
    const scan = j.subarray(p + len(), j.length - 2);
    if (k === 0) {
      const app = exif && exif.length < 65500 ? [bytes(0xff, 0xe1, (exif.length + 8) >> 8, (exif.length + 8) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0), exif] : [];
      if (xmp) {
        const xh = utf8(XMP_HDR), xb = utf8(xmp), xl = xh.length + xb.length + 2;
        if (xl <= 65535) app.push(bytes(0xff, 0xe1, xl >> 8, xl & 255), xh, xb);
      }
      if (icc && icc.length < 65000) app.push(bytes(0xff, 0xe2, (icc.length + 16) >> 8, (icc.length + 16) & 255), ascii('ICC_PROFILE'), bytes(0, 1, 1), icc);
      const said = note ? ascii(note).subarray(0, 65000) : null;
      if (said) app.push(bytes(0xff, 0xfe, (said.length + 2) >> 8, (said.length + 2) & 255), said);
      const first = head[0]?.[1] === 0xe0 ? 1 : 0, every = across * (deep / cell);
      blob = new Blob(/** @type {BlobPart[]} */ ([bytes(0xff, 0xd8), ...head.slice(0, first), ...app, ...head.slice(first), bytes(0xff, 0xdd, 0, 4, every >> 8, every & 255), j.subarray(p, p + len()), scan]));
    } else blob = new Blob(/** @type {BlobPart[]} */ ([blob, bytes(0xff, 0xd0 + ((k - 1) & 7)), scan]));
    k++;
  };
  return {
    async rows(px, n) {
      for (let at = 0; at < n;) {
        const take = Math.min(n - at, deep - have);
        eight(px.subarray(at * line, (at + take) * line), hold.subarray(have * line));
        have += take; at += take; y += take;
        if (have < deep && y < h) continue;
        const rgb = hold.subarray(0, have * line), rows = have, before = chain;
        chain = chain.then(() => part(rgb, rows));
        hold = new Uint8Array(line * deep); have = 0;
        await before;
      }
    },
    async done() { await chain; return new Blob([blob, bytes(0xff, 0xd9)], { type: 'image/jpeg' }); },
  };
}

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
/** A PNG chunk. @param {string} type @param {Uint8Array[]} data */
function chunk(type, ...data) {
  const size = data.reduce((s, d) => s + d.length, 0), b = new Uint8Array(12 + size), v = new DataView(b.buffer);
  v.setUint32(0, size);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  let at = 8, c = 0xffffffff;
  for (const d of data) { b.set(d, at); at += d.length; }
  for (let i = 4; i < at; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  v.setUint32(at, ~c >>> 0);
  return b;
}
/** Bytes as a zlib stream that packs nothing (one stored block and its checksum). @param {Uint8Array} d */
function stored(d) {
  let a = 1, b = 0; for (const v of d) { a = (a + v) % 65521; b = (b + a) % 65521; }
  return Uint8Array.from([0x78, 0x01, 1, d.length & 255, d.length >> 8, ~d.length & 255, (~d.length >> 8) & 255, ...d, b >> 8, b & 255, a >> 8, a & 255]);
}
/** A PNG, 8 or 16 bits per channel RGB, packed by the browser's deflate as rows arrive.
 * @param {number} w @param {number} h @param {Uint8Array | null} exif @param {string} [note]
 * @param {Uint8Array | null} [icc] @param {string} [name] @param {string} [xmp] optional IPTC/XMP UTF-8 XML packet (iTXt)
 * @param {8 | 16} [depth] bits per colour channel (default 8; 16 writes exact big-endian 16-bit RGB with zero dither) @returns {Writer} */
export function png(w, h, exif, note, icc = null, name = 'Display P3', xmp = '', depth = 8) {
  const is16 = depth === 16, bpp = is16 ? 6 : 3, line = w * 3, rowBytes = w * bpp;
  const pack = new CompressionStream('deflate'), wr = pack.writable.getWriter(), head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, w); new DataView(head.buffer).setUint32(4, h); head.set([is16 ? 16 : 8, 2, 0, 0, 0], 8);
  const xmpChunk = xmp ? [chunk('iTXt', ascii('XML:com.adobe.xmp'), bytes(0, 0, 0, 0, 0), utf8(xmp))] : [];
  let blob = new Blob([bytes(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', head), icc ? chunk('iCCP', ascii(name).subarray(0, 79), bytes(0, 0), stored(icc)) : chunk('sRGB', bytes(0)), ...(exif ? [chunk('eXIf', exif)] : []),
    ...xmpChunk, ...(note ? [chunk('tEXt', ascii('Comment'), bytes(0), ascii(note))] : [])]);
  const packed = (async () => {
    let some = /** @type {Uint8Array[]} */ ([]), size = 0;
    const flush = () => { if (size) blob = new Blob([blob, chunk('IDAT', ...some)]); some = []; size = 0; };
    for (const rd = pack.readable.getReader(); ;) {
      const { value, done } = await rd.read();
      if (done) break;
      some.push(value); size += value.length;
      if (size > 1 << 20) flush();
    }
    flush();
  })();
  let up = new Uint8Array(rowBytes), cur = new Uint8Array(rowBytes);
  return {
    async rows(px, n) {
      const out = new Uint8Array(n * (rowBytes + 1));
      for (let r = 0, o = 0; r < n; r++, o += rowBytes + 1) {
        const slice = px.subarray(r * line, (r + 1) * line);
        if (is16) {
          for (let i = 0, j = 0; i < line; i++, j += 2) { const v = slice[i]; cur[j] = v >> 8; cur[j + 1] = v & 255; }
        } else {
          eight(slice, cur);
        }
        out[o] = 3;   // PNG "average" filter using bpp byte stride (3 for 8-bit, 6 for 16-bit)
        for (let i = 0; i < rowBytes; i++) out[o + 1 + i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + up[i]) >> 1);
        [up, cur] = [cur, up];
      }
      await wr.write(out);
    },
    async done() { await wr.close(); await packed; return new Blob([blob, chunk('IEND')], { type: 'image/png' }); },
  };
}

/** Compresses one TIFF strip (little-endian 16-bit RGB with horizontal differencing Predictor=2) via zlib deflate.
 * @param {Uint16Array} src @param {number} w @param {number} rows */
async function deflateStrip(src, w, rows) {
  const line = w * 3, diff = new Uint16Array(rows * line);
  for (let r = 0; r < rows; r++) {
    const base = r * line;
    diff[base] = src[base]; diff[base + 1] = src[base + 1]; diff[base + 2] = src[base + 2];
    for (let i = 3; i < line; i++) diff[base + i] = (src[base + i] - src[base + i - 3]) & 0xffff;
  }
  const cs = new CompressionStream('deflate'), wr = cs.writable.getWriter();
  const out = new Response(cs.readable).arrayBuffer();
  await wr.write(new Uint8Array(diff.buffer, diff.byteOffset, diff.byteLength));
  await wr.close();
  return new Uint8Array(await out);
}

/** A lossless 16-bit TIFF compressed with Adobe Deflate (Compression=8) + horizontal differencing (Predictor=2),
 * keeping bit-exact 16-bit pixels, Exif, ICC profile, XMP (tag 700), and ImageDescription.
 * @param {number} w @param {number} h @param {import('./exif.js').Entry[] | null} carried @param {string} [note]
 * @param {Uint8Array | null} [icc] a colour profile (tag 34675) @param {string} [xmp] optional UTF-8 XMP packet (tag 700) @returns {Writer} */
export function tiff(w, h, carried, note, icc = null, xmp = '') {
  const per = 64, line = w * 3, ours = [256, 257, 258, 259, 262, 273, 274, 277, 278, 279, 284, 317, 531, 34675, 50341, ...(note ? [270] : []), ...(xmp ? [700] : [])];
  const said = note ? Uint8Array.from([...ascii(note), 0]) : null, xmpBytes = xmp ? utf8(xmp) : null;
  const desc = [...(said ? [{ tag: 270, type: 2, count: said.length, data: said }] : []),
    ...(xmpBytes ? [{ tag: 700, type: 1, count: xmpBytes.length, data: xmpBytes }] : []),
    ...(icc ? [{ tag: 34675, type: 7, count: icc.length, data: icc }] : [])];
  const chunks = /** @type {Blob[]} */ ([]), counts = /** @type {number[]} */ ([]);
  let buf = new Uint16Array(per * line), have = 0;
  const flush = async () => {
    if (!have) return;
    const z = await deflateStrip(buf, w, have);
    chunks.push(new Blob([z])); counts.push(z.byteLength); have = 0;
  };
  const head = (/** @type {number} */ at) => {
    const offs = []; let cur = at;
    for (const c of counts) { offs.push(cur); cur += c; }
    return block((carried || []).filter((e) => !ours.includes(e.tag)).concat(desc,
      entry(256, 4, [w]), entry(257, 4, [h]), entry(258, 3, [16, 16, 16]), entry(259, 3, [8]), entry(262, 3, [2]),
      entry(273, 4, offs), entry(274, 3, [1]), entry(277, 3, [3]), entry(278, 4, [per]),
      entry(279, 4, counts), entry(284, 3, [1]), entry(317, 3, [2])));
  };
  return {
    async rows(px, n) {
      for (let at = 0; at < n;) {
        const take = Math.min(n - at, per - have);
        buf.set(px.subarray(at * line, (at + take) * line), have * line);
        have += take; at += take;
        if (have === per) await flush();
      }
    },
    async done() { await flush(); return new Blob([head(head(0).length), ...chunks], { type: 'image/tiff' }); },
  };
}
