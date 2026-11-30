// A 16-bit export is good to 16 bits, and every export says which colours its numbers mean
// (frontend/lab/engine/reduce.js, files.js, full.js `halves`). What the GPU gives the export's thread is 16 bits of
// sRGB a colour (full.js reads its 32-bit floats back as those); until 2026-11 it was half floats, which hold an
// sRGB number to 1/2048 above a half: eleven bits in a sixteen-bit file. Here a smooth ramp of every 16-bit level
// goes through the export's own writer, at full size and reduced, and comes back out of the TIFF: all its levels
// at full size, within two of where it was; reduced, still more than 2^15 levels. And the files carry a profile:
// sRGB's in an sRGB export (a JPEG's APP2, a PNG's iCCP in place of its sRGB chunk, a TIFF's tag 34675), P3's in a P3 one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sink } from '../frontend/lab/engine/reduce.js';
import { writer } from '../frontend/lab/engine/files.js';
import { p3Profile, srgbProfile } from '../frontend/lab/engine/icc.js';

/** The pixels of a 16-bit TIFF as files.js writes it (deflate, horizontal differencing). @param {Uint8Array} b */
async function untiff(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), ifd = dv.getUint32(4, true), n = dv.getUint16(ifd, true), tags = new Map();
  for (let i = 0; i < n; i++) {
    const at = ifd + 2 + i * 12, type = dv.getUint16(at + 2, true), count = dv.getUint32(at + 4, true), size = { 1: 1, 2: 1, 3: 2, 4: 4, 7: 1 }[type] * count;
    const off = size <= 4 ? at + 8 : dv.getUint32(at + 8, true), vals = [];
    for (let k = 0; k < count && type !== 7 && type !== 2; k++) vals.push(type === 3 ? dv.getUint16(off + k * 2, true) : type === 4 ? dv.getUint32(off + k * 4, true) : b[off + k]);
    tags.set(dv.getUint16(at, true), { vals, off, count });
  }
  const w = tags.get(256).vals[0], h = tags.get(257).vals[0], offs = tags.get(273).vals, lens = tags.get(279).vals, px = new Uint16Array(w * h * 3);
  let row = 0;
  for (let s = 0; s < offs.length; s++) {
    const d = new Uint8Array(await new Response(new Blob([b.subarray(offs[s], offs[s] + lens[s])]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const got = new Uint16Array(d.buffer, d.byteOffset, d.byteLength / 2), rows = got.length / (w * 3);
    for (let r = 0; r < rows; r++) for (let i = 0; i < w * 3; i++) px[(row + r) * w * 3 + i] = i < 3 ? got[r * w * 3 + i] : (px[(row + r) * w * 3 + i - 3] + got[r * w * 3 + i]) & 0xffff;
    row += rows;
  }
  const icc = tags.get(34675);
  return { w, h, px, icc: icc ? b.subarray(icc.off, icc.off + icc.count) : null };
}

/** A ramp through every 16-bit level, w × h, as the GPU now hands it over (four values a pixel). */
function ramp(w, h) {
  const half = new Uint16Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = Math.round((i / (w * h - 1)) * 65535); half.set([v, 65535 - v, v, 65535], i * 4); }
  return half;
}

/** One export of `half` through reduce.js's sink to a 16-bit TIFF at ow × oh. */
async function exported(half, w, h, ow, oh) {
  const s = sink(w, h, [{ ow, oh, sharpen: 0, file: { fmt: 'TIFF 16', q: 90, kept: null } }], null);
  for (let y = 0; y < h; y += 64) { const n = Math.min(64, h - y); await s.push(half.slice(y * w * 4, (y + n) * w * 4), n); }
  const [blob] = await s.done();
  return untiff(new Uint8Array(await blob.arrayBuffer()));
}

const levels = (/** @type {Uint16Array} */ px, /** @type {number} */ c) => { const seen = new Set(); for (let i = c; i < px.length; i += 3) seen.add(px[i]); return seen.size; };

test('a smooth 16-bit ramp exports as 16 bits: every level at full size, within 2 of where it was, and more than 2^15 reduced', async () => {
  const w = 512, h = 256, half = ramp(w, h);
  const same = await exported(half, w, h, w, h);
  let most = 0;
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(same.px[i * 3 + c] - half[i * 4 + c]));
  const n = levels(same.px, 0);
  console.log(`# full size: ${n} levels (${Math.log2(n).toFixed(2)} bits), off by ${most} at most`);
  assert.ok(most <= 2, `round trip within 2/65535 (off by ${most})`);
  assert.ok(Math.log2(n) >= 15, `at least 15 bits of distinct levels (${n})`);
  // reduced (Lanczos in linear light, then back to sRGB's numbers): the ramp stays smooth and fine-grained
  const small = await exported(half, w, h, 384, 192), k = levels(small.px, 0);
  console.log(`# reduced to 384 × 192: ${k} levels (${Math.log2(k).toFixed(2)} bits)`);
  assert.ok(Math.log2(k) >= 15, `reduced, at least 15 bits of distinct levels (${k})`);
  // the old way for comparison: the same ramp held as half floats first keeps no more than eleven bits above a half
  const f16 = (/** @type {number} */ v) => { const e = Math.floor(Math.log2(v)), q = 2 ** (e - 10); return Math.round(v / q) * q; };
  const old = new Set(); for (let i = 0; i < w * h; i++) { const v = half[i * 4] / 65535; if (v >= 0.5) old.add(Math.round(Math.min(1, f16(v)) * 65535)); }
  const now = new Set(); for (let i = 0; i < w * h; i++) if (same.px[i * 3] >= 32768) now.add(same.px[i * 3]);
  console.log(`# levels above a half: ${now.size} now, ${old.size} through half floats`);
  assert.ok(old.size <= 1025 && now.size > 30 * old.size);
});

/** A JPEG encoder for the test: a fixed little JPEG whatever it is given (files.js joins its bands' scans). */
const band = async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0xd9]);
const has = (/** @type {Uint8Array} */ b, /** @type {Uint8Array} */ p) => { outer: for (let i = 0; i + p.length <= b.length; i++) { for (let k = 0; k < p.length; k++) if (b[i + k] !== p[k]) continue outer; return true; } return false; };
const text = (/** @type {string} */ t) => new TextEncoder().encode(t);

test('every export carries its profile: sRGB\'s in an sRGB file, Display P3\'s in a P3 one, in each format\'s own place', async () => {
  const w = 8, h = 8, px = new Uint16Array(w * h * 3).fill(30000);
  const made = async (/** @type {string} */ fmt, /** @type {boolean} */ wide) => {
    const out = writer({ fmt, q: 90, kept: null, wide }, w, h, band);
    await out.rows(px, h);
    return new Uint8Array(await (await out.done()).arrayBuffer());
  };
  for (const wide of [false, true]) {
    const icc = wide ? p3Profile() : srgbProfile(), [jpeg, png, tif] = [await made('JPEG', wide), await made('PNG', wide), await made('TIFF 16', wide)];
    // JPEG: an APP2 ICC_PROFILE segment, one of one, holding the profile
    const at = jpeg.findIndex((v, i) => v === 0xff && jpeg[i + 1] === 0xe2);
    assert.ok(at > 0, `${wide ? 'P3' : 'sRGB'} JPEG has an APP2 segment`);
    assert.equal((jpeg[at + 2] << 8) | jpeg[at + 3], icc.length + 16, 'its length');
    assert.deepEqual([...jpeg.subarray(at + 4, at + 18)], [...text('ICC_PROFILE'), 0, 1, 1]);
    assert.deepEqual([...jpeg.subarray(at + 18, at + 18 + icc.length)], [...icc], 'the profile itself');
    // PNG: an iCCP chunk before the pixels, named, and no sRGB chunk beside it (a PNG may not have both)
    assert.ok(has(png, text(`iCCP${wide ? 'Display P3' : 'sRGB IEC61966-2.1'}\0\0`)), 'PNG iCCP, named');
    assert.ok(!has(png, text('sRGB\0\0\0')) && !has(png.subarray(0, 64), Uint8Array.from([0, 0, 0, 1, 0x73, 0x52, 0x47, 0x42])), 'no sRGB chunk');
    const ihdr = png.indexOf(0x49, 8), iccp = png.findIndex((v, i) => has(png.subarray(i, i + 4), text('iCCP'))), idat = png.findIndex((v, i) => has(png.subarray(i, i + 4), text('IDAT')));
    assert.ok(ihdr < iccp && iccp < idat, 'iCCP between IHDR and IDAT');
    // TIFF: tag 34675, the profile's bytes
    const t = await untiff(tif);
    assert.deepEqual(t.icc && [...t.icc], [...icc], 'TIFF tag 34675');
    assert.ok(t.px.every((v) => v === 30000), 'and the pixels as written');
  }
  // the sRGB profile itself: its own name, sRGB's colours under D50 (IEC 61966-2-1, Bradford-adapted)
  const p = srgbProfile(), v = new DataView(p.buffer), s15 = (/** @type {number} */ a) => v.getInt32(a) / 65536;
  const tags = Object.fromEntries(Array.from({ length: v.getUint32(128) }, (_, i) => [String.fromCharCode(...p.subarray(132 + i * 12, 136 + i * 12)), v.getUint32(136 + i * 12)]));
  const col = (/** @type {string} */ n) => [0, 1, 2].map((i) => s15(tags[n] + 8 + i * 4));
  [[col('rXYZ'), [0.4361, 0.2225, 0.0139]], [col('gXYZ'), [0.3851, 0.7169, 0.0971]], [col('bXYZ'), [0.1431, 0.0606, 0.7141]]].forEach(([a, b]) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 6e-4, `${x} against ${b[i]}`)));
  assert.ok(p.length < 700, `${p.length} bytes`);
});
