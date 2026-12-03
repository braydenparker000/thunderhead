// Ultra HDR JPEG (photos/app/hdr.js; docs/design/EDITOR-ARCHITECTURE.md §9.2): the gain map is 1 (0 in the map) wherever
// the SDR picture and the HDR rendition agree (below the highlights' roll-off), and holds the highlights' own lift above
// it; the file is the primary JPEG with its XMP (GContainer directory naming the gain map's length) and MPF (two images,
// the second's offset from the MP header landing on its SOI) laid in after its APP segments, the gain map JPEG after it
// with the hdrgm metadata, every segment's length right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainMap, ultraHdr, afterApps, STOPS } from '../frontend/photos/app/hdr.js';

const enc = (/** @type {number} */ l) => Math.round(255 * Math.min(1, l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055));
const im = (/** @type {number[]} */ lin) => ({ width: lin.length, height: 1, data: Uint8ClampedArray.from(lin.flatMap((l) => [enc(l), enc(l), enc(l), 255])) });

test('the gain map: nothing below the roll-off, the highlights\' lift above it', () => {
  // scene: 0.2, 0.5 (below the roll-off: both alike), 1.6 and 3.2 (the SDR pressed them to ~0.95 and ~1)
  const sdr = im([0.2, 0.5, 0.95, 1]), hdr = im([0.2, 0.5, 1.6, 3.2].map((v) => v / 2 ** STOPS));
  const g = gainMap(sdr, hdr);
  assert.ok(g.data[0] === 0 && g.data[1] === 0, `nothing where they agree (${g.data[0]}, ${g.data[1]})`);
  assert.ok(Math.abs(g.max - Math.log2((3.2 + 1 / 64) / (1 + 1 / 64))) < 0.05, `the largest lift is 3.2's (${g.max.toFixed(3)})`);
  assert.equal(g.data[3], 255);
  const lift = 2 ** ((g.data[2] / 255) * g.max);
  assert.ok(Math.abs(lift - (1.6 + 1 / 64) / (0.95 + 1 / 64)) < 0.08, `1.6 lifted from 0.95 (${lift.toFixed(3)})`);
});

/** A small JPEG-shaped byte run: SOI, APP0, APP1 Exif, COM, DQT, SOS, data, EOI. */
const jpegish = (/** @type {number} */ fill) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 6, 1, 2, 3, 4, 0xff, 0xe1, 0, 6, 0x45, 0x78, 0x69, 0x66, 0xff, 0xfe, 0, 4, 65, 66, 0xff, 0xdb, 0, 4, 9, 9, 0xff, 0xda, 0, 4, 7, 7, fill, fill, fill, 0xff, 0xd9]);

test('the file: XMP and MPF in the primary, the gain map after it where they say', () => {
  const primary = jpegish(1), gain = jpegish(2), out = ultraHdr(primary, gain, 1.5);
  // the segments up to the primary's DQT parse, and hold one XMP and one MPF after the original APPs
  const seen = [];
  let p = 2;
  while (out[p] === 0xff && out[p + 1] !== 0xdb) { const len = (out[p + 2] << 8) | out[p + 3]; seen.push({ m: out[p + 1], p, len, head: new TextDecoder().decode(out.subarray(p + 4, p + 4 + 30)) }); p += 2 + len; }
  assert.deepEqual(seen.map((s) => s.m), [0xe0, 0xe1, 0xfe, 0xe1, 0xe2], 'APP0, Exif, COM, then XMP and MPF');
  assert.equal(afterApps(primary), 24);
  const xmp = new TextDecoder().decode(out.subarray(seen[3].p, seen[3].p + 2 + seen[3].len));
  assert.match(xmp, /http:\/\/ns\.adobe\.com\/xap\/1\.0\/\0/); assert.match(xmp, /hdrgm:Version="1\.0"/); assert.match(xmp, /Item:Semantic="GainMap"/);
  const length = +(/Item:Length="(\d+)"/.exec(xmp) || [])[1];
  // MPF: the second entry's offset from the TIFF header lands on the gain map's SOI, its size to the end of the file
  const m = seen[4], v = new DataView(out.buffer, out.byteOffset), tiff = m.p + 8;
  assert.equal(new TextDecoder().decode(out.subarray(m.p + 4, m.p + 8)), 'MPF\0');
  assert.equal(v.getUint16(tiff), 0x4d4d);
  const ifd = tiff + v.getUint32(tiff + 4), n = v.getUint16(ifd), tags = Array.from({ length: n }, (_, k) => v.getUint16(ifd + 2 + k * 12));
  assert.deepEqual(tags, [0xb000, 0xb001, 0xb002]);
  const entries = tiff + v.getUint32(ifd + 2 + 2 * 12 + 8), size1 = v.getUint32(entries + 4), size2 = v.getUint32(entries + 20), at2 = v.getUint32(entries + 24);
  assert.equal(v.getUint32(entries), 0x030000, 'the primary');
  assert.equal(size1 + size2, out.length, 'the two images are the whole file');
  assert.equal(size2, length, "the XMP's length is the gain map's");
  assert.deepEqual([out[tiff + at2], out[tiff + at2 + 1]], [0xff, 0xd8], 'the gain map starts where MPF says');
  assert.deepEqual([out[size1 - 2], out[size1 - 1]], [0xff, 0xd9], 'the primary ends where MPF says');
  const g = new TextDecoder().decode(out.subarray(size1));
  assert.match(g, /hdrgm:GainMapMax="1\.500000"/); assert.match(g, /hdrgm:HDRCapacityMax="1\.500000"/); assert.match(g, /hdrgm:BaseRenditionIsHDR="False"/);
  assert.deepEqual(Array.from(out.subarray(size1 + 2, size1 + 4)), [0xff, 0xe0], "the gain map's JFIF still leads it");
});
