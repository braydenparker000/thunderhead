// @ts-check
// Ultra HDR JPEG (docs/design/EDITOR-ARCHITECTURE.md §9.2, 2026-12-02; Android's Ultra HDR image format v1.1, Adobe's
// hdr-gain-map 1.0 XMP, CIPA DC-007 Multi-Picture Format): the exported JPEG as it is (every viewer shows it as before)
// with a gain map after it, which an HDR screen (Chrome, Android, recent iOS and macOS) uses to show the highlights the
// SDR file had to roll off under white, brighter than white, up to the screen's headroom.
//
// The HDR rendition is the same edit made with the highlights' roll-off off and the picture taken down HDR_STOPS (2 stops)
// before `finish` (graph/nodes/develop.js `output.hdr`, extras.js tone.z), read back and lifted again: the same picture
// to the roll-off's start, its highlights unpressed up to 4× white. The gain map (Ultra HDR's formula, one channel):
//   gain = (Yhdr + 1/64) / (Ysdr + 1/64), linear luminance of each (the file's own primaries), Yhdr = 4 × the read value;
//   log2 gain eased in over Yhdr 0.6..0.8 (below the roll-off the two are the same picture; a look's table and the point
//   curves, which work on the encoded values, would otherwise read as gain there), held to 0..log2 of the largest gain;
//   recovery = log2 gain / GainMapMax, 8 bits, gamma 1; GainMapMin 0 (nothing darker), HDRCapacity 0..GainMapMax.
// Made at the editing copy's size (L1, about a quarter of a full-size file's side, Ultra HDR's own advice) and stored
// as a JPEG of its own (grey in all three channels), described in the primary's XMP (GContainer directory) and MPF.
// Pure but for `encode` (a canvas): Node tests run the rest.

/** Stops over white the HDR rendition holds (graph/nodes/develop.js HDR_STOPS). */
export const STOPS = 2;
const OFF = 1 / 64;
const dec = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const LUT = Float32Array.from({ length: 256 }, (_, i) => dec(i));
/** Luminance weights of the file's primaries. */
const Y = { srgb: [0.2126, 0.7152, 0.0722], 'display-p3': [0.2290, 0.6917, 0.0793] };

/** The gain map from the SDR picture and the HDR rendition (same size, RGBA, encoded with the sRGB curve).
 * @param {{ data: ArrayLike<number>, width: number, height: number }} sdr @param {{ data: ArrayLike<number>, width: number, height: number }} hdr
 * @param {'srgb' | 'display-p3'} [space] @returns {{ data: Uint8Array, width: number, height: number, max: number }} `max`: GainMapMax, log2 */
export function gainMap(sdr, hdr, space = 'srgb') {
  if (sdr.width !== hdr.width || sdr.height !== hdr.height) throw new Error('the HDR rendition is not the SDR picture\'s size');
  const n = sdr.width * sdr.height, lg = new Float32Array(n), [wr, wg, wb] = Y[space] || Y.srgb, scale = 2 ** STOPS;
  let top = 0;
  for (let i = 0; i < n; i++) {
    const s = wr * LUT[sdr.data[i * 4]] + wg * LUT[sdr.data[i * 4 + 1]] + wb * LUT[sdr.data[i * 4 + 2]];
    const h = scale * (wr * LUT[hdr.data[i * 4]] + wg * LUT[hdr.data[i * 4 + 1]] + wb * LUT[hdr.data[i * 4 + 2]]);
    const t = Math.max(0, Math.min(1, (h - 0.6) / 0.2)), ease = t * t * (3 - 2 * t);
    const g = Math.max(0, Math.min(STOPS, Math.log2((h + OFF) / (s + OFF)))) * ease;
    lg[i] = g; if (g > top) top = g;
  }
  const max = Math.max(top, 1 / 64), data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.floor((lg[i] / max) * 255 + 0.5);
  return { data, width: sdr.width, height: sdr.height, max };
}

/** What the gain map's JPEG carries (hdrgm, Adobe's namespace). @param {number} max */
export function gainXmp(max) {
  const m = max.toFixed(6);
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" hdrgm:GainMapMin="0" hdrgm:GainMapMax="${m}" hdrgm:Gamma="1" hdrgm:OffsetSDR="0.015625" hdrgm:OffsetHDR="0.015625" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="${m}" hdrgm:BaseRenditionIsHDR="False"/></rdf:RDF></x:xmpmeta>`;
}
/** What the primary carries: the container's directory (GContainer) and the gain map's version. @param {number} length the gain map JPEG's bytes */
export function primaryXmp(length) {
  return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0">'
    + `<Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${length}"/></rdf:li></rdf:Seq></Container:Directory>`
    + '</rdf:Description></rdf:RDF></x:xmpmeta>';
}

const XMP_PREFIX = 'http:' + '//ns.adobe.com/xap/1.0/\0';
const ascii = (/** @type {string} */ s) => new TextEncoder().encode(s);
/** An APP1 XMP segment. @param {string} xmp */
function xmpSegment(xmp) {
  const ns = ascii(XMP_PREFIX), body = ascii(xmp), len = 2 + ns.length + body.length;
  if (len > 65535) throw new Error('the XMP is too long for one segment');
  const out = new Uint8Array(2 + len); out.set([0xff, 0xe1, len >> 8, len & 255]); out.set(ns, 4); out.set(body, 4 + ns.length);
  return out;
}
/** Locates an existing APP1 XMP segment in the leading JPEG headers, or null. @param {Uint8Array} j */
function findXmpSeg(j) {
  const ns = ascii(XMP_PREFIX);
  let p = 2;
  while (p + 4 <= j.length && j[p] === 0xff && ((j[p + 1] >= 0xe0 && j[p + 1] <= 0xef) || j[p + 1] === 0xfe)) {
    const segLen = 2 + ((j[p + 2] << 8) | j[p + 3]);
    if (j[p + 1] === 0xe1 && segLen > 4 + ns.length && ns.every((b, i) => j[p + 4 + i] === b)) {
      return { start: p, end: p + segLen, xml: new TextDecoder().decode(j.subarray(p + 4 + ns.length, p + segLen)) };
    }
    p += segLen;
  }
  return null;
}
/** Merges an existing IPTC/XMP packet's `<rdf:Description>` into the primary Ultra HDR XMP packet so only one standard
 * APP1 XMP segment is emitted. @param {string} existing @param {number} length */
function mergePrimaryXmp(existing, length) {
  const uhdr = primaryXmp(length);
  const m = /<rdf:Description\b[\s\S]*?(?:\/>|<\/rdf:Description>)/.exec(existing);
  return m ? uhdr.replace('</rdf:RDF>', `${m[0]}</rdf:RDF>`) : uhdr;
}
/** Where the leading APPn and COM segments end (after SOI): new segments go there. @param {Uint8Array} j */
export function afterApps(j) {
  if (j[0] !== 0xff || j[1] !== 0xd8) throw new Error('not a JPEG');
  let p = 2;
  while (p + 4 <= j.length && j[p] === 0xff && ((j[p + 1] >= 0xe0 && j[p + 1] <= 0xef) || j[p + 1] === 0xfe)) p += 2 + ((j[p + 2] << 8) | j[p + 3]);
  return p;
}
const MPF_LEN = 2 + 2 + 4 + 8 + 2 + 3 * 12 + 4 + 32;   // marker, length, 'MPF\0', the TIFF header, an IFD of three, next, two entries
/** The MPF segment (APP2, big-endian): two images, the primary of `primary` bytes at 0 and the gain map of `gain` bytes
 * at `at` (from the MP header, the TIFF header's first byte). @param {number} primary @param {number} gain @param {number} at */
export function mpfSegment(primary, gain, at) {
  const b = new Uint8Array(MPF_LEN), v = new DataView(b.buffer);
  b.set([0xff, 0xe2]); v.setUint16(2, MPF_LEN - 2); b.set(ascii('MPF\0'), 4);
  const T = 8;   // the TIFF header
  b.set([0x4d, 0x4d, 0x00, 0x2a], T); v.setUint32(T + 4, 8);
  let p = T + 8; v.setUint16(p, 3); p += 2;
  const tag = (/** @type {number} */ id, /** @type {number} */ type, /** @type {number} */ count, /** @type {(o: number) => void} */ put) => { v.setUint16(p, id); v.setUint16(p + 2, type); v.setUint32(p + 4, count); put(p + 8); p += 12; };
  tag(0xb000, 7, 4, (o) => b.set(ascii('0100'), o));   // MPFVersion
  tag(0xb001, 4, 1, (o) => v.setUint32(o, 2));          // NumberOfImages
  const entries = 8 + 2 + 3 * 12 + 4;                   // from the TIFF header
  tag(0xb002, 7, 32, (o) => v.setUint32(o, entries));   // MPEntry
  v.setUint32(p, 0); p += 4;                            // no next IFD
  v.setUint32(p, 0x030000); v.setUint32(p + 4, primary); v.setUint32(p + 8, 0); p += 16;   // the primary: baseline JPEG, offset 0
  v.setUint32(p, 0); v.setUint32(p + 4, gain); v.setUint32(p + 8, at); p += 16;           // the gain map
  return b;
}

/** The Ultra HDR file: the primary JPEG with its XMP (merged with any existing IPTC XMP) and MPF laid in after its own
 * APP segments, the gain map JPEG (with its XMP after its SOI and APP0) after it.
 * @param {Uint8Array} primary @param {Uint8Array} gainJpeg @param {number} max GainMapMax */
export function ultraHdr(primary, gainJpeg, max) {
  const ga = gainJpeg[2] === 0xff && gainJpeg[3] === 0xe0 ? 4 + ((gainJpeg[4] << 8) | gainJpeg[5]) : 2;
  const gx = xmpSegment(gainXmp(max)), gain = new Uint8Array(gainJpeg.length + gx.length);
  gain.set(gainJpeg.subarray(0, ga)); gain.set(gx, ga); gain.set(gainJpeg.subarray(ga), ga + gx.length);
  const old = findXmpSeg(primary);
  let base = primary;
  if (old) {
    base = new Uint8Array(primary.length - (old.end - old.start));
    base.set(primary.subarray(0, old.start)); base.set(primary.subarray(old.end), old.start);
  }
  const at = afterApps(base), px = xmpSegment(old ? mergePrimaryXmp(old.xml, gain.length) : primaryXmp(gain.length));
  const size = base.length + px.length + MPF_LEN, tiff = at + px.length + 8;
  const mpf = mpfSegment(size, gain.length, size - tiff);
  const out = new Uint8Array(size + gain.length);
  out.set(base.subarray(0, at)); out.set(px, at); out.set(mpf, at + px.length); out.set(base.subarray(at), at + px.length + MPF_LEN); out.set(gain, size);
  return out;
}

/** The gain map as a JPEG (the browser's encoder). @param {{ data: Uint8Array, width: number, height: number }} g */
export async function encode(g) {
  const c = new OffscreenCanvas(g.width, g.height), x = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')), im = x.createImageData(g.width, g.height);
  for (let i = 0; i < g.data.length; i++) { const v = g.data[i]; im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
}
/** An exported JPEG made Ultra HDR from the photo's graph: the SDR picture and its HDR rendition at L1, the gain map from
 * them, laid on the file. `render(output)`: the graph's fitted picture of the edit for an output ({ hdr } or not), as
 * ImageData. @param {Blob} jpeg @param {(hdr: boolean) => Promise<ImageData>} render @param {'srgb' | 'display-p3'} [space] */
export async function makeUltraHdr(jpeg, render, space = 'srgb') {
  const [sdr, hdr] = [await render(false), await render(true)], g = gainMap(sdr, hdr, space);
  return new Blob([ultraHdr(new Uint8Array(await jpeg.arrayBuffer()), await encode(g), g.max)], { type: 'image/jpeg' });
}

/** Makes the JPEGs of an export by the graph Ultra HDR: respects per-preset `hdr` boolean when set, otherwise `defaultOn`.
 * @param {any} photo @param {any} edit @param {{ blob: Blob }[]} files
 * @param {{ fmt: string, hdr?: boolean }[]} presets @param {string} [space] @param {boolean} [defaultOn] */
export async function ultraFiles(photo, edit, files, presets, space = 'srgb', defaultOn = true) {
  const sp = space === 'display-p3' ? 'display-p3' : 'srgb';
  /** @type {Map<boolean, Promise<ImageData>>} */
  const made = new Map();
  const render = (/** @type {boolean} */ hdr) => {
    if (!made.has(hdr)) made.set(hdr, photo.render({ edit, region: 'all', level: 1, tier: 'full', purpose: 'export', output: { space: sp, depth: 8, dither: false, ...(hdr ? { hdr: true } : {}) }, owner: 'export-hdr' })
      .then((/** @type {any} */ r) => new ImageData(new Uint8ClampedArray(r.words.buffer, r.words.byteOffset, r.words.byteLength).slice(), r.rect.w, r.rect.h)));
    return /** @type {Promise<ImageData>} */ (made.get(hdr));
  };
  const out = [];
  for (const [k, f] of files.entries()) {
    const p = presets[k], want = p && typeof p.hdr === 'boolean' ? p.hdr : defaultOn;
    out.push(want && /^JPEG/.test(p?.fmt || '') ? { ...f, blob: await makeUltraHdr(f.blob, render, sp) } : f);
  }
  return out;
}
