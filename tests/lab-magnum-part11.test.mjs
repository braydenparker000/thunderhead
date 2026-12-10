// Part 11 Magnum Opus tests: Fujifilm MakerNote recipe parser (synthetic + public CC0 RAF when cached locally),
// 16-bit PNG encoder round-trip, IPTC/XMP embedding in JPEG/PNG/TIFF/sidecar + Ultra HDR XMP merge, streaming 16-bit
// text watermark compositing, Ultra HDR gamut-fitting preservation (`hdrNoShoulder`), Render Graph for `.stk` stacks,
// export `{date}` fix, PNG 16 / HDR / watermark recipe normalization, and handheld burst fusion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { parseFujiJpeg, recipeFacts } from '../frontend/lab/engine/fuji-makernote.js';
import { edit as recipeEdit } from '../frontend/photos/app/recipe-map.js';
import { buildMetaXmp, iptcMetaFor } from '../frontend/lab/engine/xmp-meta.js';
import { withWatermark, watermarkRect } from '../frontend/lab/engine/watermark.js';
import { jpeg, tiff, writer } from '../frontend/lab/engine/files.js';
import { ultraHdr, gainMap } from '../frontend/photos/app/hdr.js';
import { editToXmp, xmpToEdit } from '../frontend/photos/app/doc/xmp-map.js';
import { emptyEdit } from '../frontend/photos/app/doc/schema.js';
import { normRecipe, recipeLine } from '../frontend/photos/ui/settings/catalogue.js';
import { bitsOf, bytesOf, recipesToJobs, toPreset } from '../frontend/photos/ui/export/recipes.js';
import { burstSummer } from '../frontend/lab/engine/burst.js';

/** Builds a minimal valid Exif+Fujifilm MakerNote JPEG APP1 buffer to test every MakerNote tag cleanly in CI. */
function makeSyntheticFujiJpeg() {
  // Layout:
  //   0..1   SOI (FF D8)
  //   2..3   APP1 marker (FF E1)
  //   4..5   APP1 length (big-endian, includes these 2 bytes)
  //   6..11  "Exif\0\0"
  //   12..19 TIFF header (little-endian II, 42, ifd0=8)
  const buf = new Uint8Array(640), dv = new DataView(buf.buffer);
  buf.set([0xff, 0xd8, 0xff, 0xe1], 0);
  const app1LenPos = 4;
  buf.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6); // "Exif\0\0"
  const T = 12;
  buf.set([0x49, 0x49, 0x2a, 0x00], T); dv.setUint32(T + 4, 8, true);
  const ifd0 = T + 8;
  dv.setUint16(ifd0, 2, true);
  const putIfd = (base, idx, tag, type, cnt, val) => {
    const o = base + 2 + idx * 12;
    dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, cnt, true); dv.setUint32(o + 8, val, true);
  };
  const exifOff = 8 + 2 + 2 * 12 + 4; // 38
  putIfd(ifd0, 0, 0x0112, 3, 1, 6);
  putIfd(ifd0, 1, 0x8769, 4, 1, exifOff);
  const exif = T + exifOff;
  dv.setUint16(exif, 3, true);
  const fnumOff = exifOff + 2 + 3 * 12 + 4; // 80
  const mnOff = fnumOff + 8; // 88
  putIfd(exif, 0, 0x8827, 3, 1, 1600);
  putIfd(exif, 1, 0x829d, 5, 1, fnumOff);
  putIfd(exif, 2, 0x927c, 7, 300, mnOff);
  dv.setUint32(T + fnumOff, 28, true); dv.setUint32(T + fnumOff + 4, 10, true);
  const mn = T + mnOff;
  buf.set([0x46, 0x55, 0x4a, 0x49, 0x46, 0x49, 0x4c, 0x4d], mn); // FUJIFILM
  dv.setUint32(mn + 8, 12, true);
  const tags = [
    [0x1401, 3, 1, 0x800],      // CLASSIC Neg
    [0x1403, 3, 1, 400],        // DR400
    [0x1001, 3, 1, 0x84],       // Sharpness +1
    [0x1002, 3, 1, 0xff0],      // WB Kelvin
    [0x1005, 3, 1, 5600],       // 5600K
    [0x1003, 3, 1, 0x100],      // Color +2
    [0x100e, 3, 1, 0x2e0],      // High ISO NR -4
    [0x100f, 9, 1, 2000],       // Clarity +2
    [0x1040, 9, 1, -24],        // Shadow +1.5
    [0x1041, 9, 1, 16],         // Highlight -1
    [0x1047, 3, 1, 64],         // Grain Strong
    [0x104c, 3, 1, 32],         // Grain Large
    [0x1048, 3, 1, 64],         // Color Chrome Strong
    [0x104e, 3, 1, 32],         // Color Chrome FX Blue Weak
    [0x1049, 9, 1, 4],          // Mono WC +4
    [0x104b, 9, 1, -3],         // Mono MG -3 (ExifTool magenta) -> +3 in recipe-map
    [0x1443, 3, 1, 1],          // DRangePriority Fixed
    [0x1445, 3, 1, 2],          // DRangePriorityFixed Strong
    [0x100a, 9, 2, 0],          // WB FineTune (offset filled below)
  ];
  const mnIfd = mn + 12;
  dv.setUint16(mnIfd, tags.length, true);
  const extraOff = 12 + 2 + tags.length * 12 + 4;
  tags.forEach(([tag, type, cnt, val], i) => {
    const o = mnIfd + 2 + i * 12;
    dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, cnt, true);
    if (tag === 0x100a) dv.setUint32(o + 8, extraOff, true);
    else if (type === 9) dv.setInt32(o + 8, val, true);
    else dv.setUint32(o + 8, val, true);
  });
  dv.setInt32(mn + extraOff, 40, true);      // Red +2
  dv.setInt32(mn + extraOff + 4, -60, true); // Blue -3
  const p = mn + extraOff + 8;
  dv.setUint16(app1LenPos, p - 4, false);
  buf.set([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9], p);
  return new DataView(buf.buffer, 0, p + 6);
}

test('Fujifilm MakerNote parser decodes all recipe tags and maps into recipe-map.js', () => {
  const parsed = parseFujiJpeg(makeSyntheticFujiJpeg());
  assert.equal(parsed.orientation, 'Rotate90');
  assert.equal(parsed.iso, 1600);
  assert.ok(Math.abs(parsed.fNumber - 2.8) < 1e-6);
  assert.equal(parsed.dr, 400);
  const f = parsed.fuji;
  assert.ok(f);
  assert.equal(f.filmSimulation, 'CLASSIC Neg');
  assert.equal(f.dynamicRange, 400);
  assert.equal(f.dRangePriority, 'Strong');
  assert.equal(f.whiteBalance.mode, 'Kelvin');
  assert.equal(f.whiteBalance.kelvin, 5600);
  assert.equal(f.whiteBalance.red, 2);
  assert.equal(f.whiteBalance.blue, -3);
  assert.equal(f.highlight, -1);
  assert.equal(f.shadow, 1.5);
  assert.equal(f.color, 2);
  assert.equal(f.sharpness, 1);
  assert.equal(f.noiseReduction, -4);
  assert.equal(f.clarity, 2);
  assert.deepEqual(f.grain, { strength: 'Strong', size: 'Large' });
  assert.equal(f.colorChrome, 'Strong');
  assert.equal(f.colorChromeBlue, 'Weak');
  assert.deepEqual(f.monochromatic, { wc: 4, mg: 3 });

  const facts = recipeFacts(f);
  assert.ok(facts.some(([k, v]) => k === 'Film simulation' && v === 'CLASSIC Neg'));
  assert.ok(facts.some(([k, v]) => k === 'White balance' && v.includes('5600 K') && v.includes('R+2 B-3')));
  assert.ok(facts.some(([k, v]) => k === 'Color Chrome' && v === 'Strong'));
  assert.ok(facts.some(([k, v]) => k === 'Color Chrome FX Blue' && v === 'Weak'));

  const mapped = recipeEdit(f, { shotWb: [5500, 0], noise0: 10 });
  assert.ok(mapped.values.Clarity > 0, 'clarity mapped');
  assert.ok(mapped.values.Chrome > 0, 'color chrome mapped');
  assert.ok(mapped.values['Chrome Blue'] > 0, 'color chrome blue mapped');
  assert.ok(mapped.values.Grain > 0 && mapped.values['Grain size'] > 0, 'grain mapped');
  assert.ok(mapped.values.Temp > 5600, 'positive R shift warms WB');
});

test('Fujifilm MakerNote parser matches verified tags on public CC0 xe5-8509.raf when cached locally', (t) => {
  const rafPath = '/tmp/th-photos-engine-sample/xe5-8509.raf';
  if (!existsSync(rafPath)) { t.skip('local CC0 sample RAF not present'); return; }
  const b = readFileSync(rafPath);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jOff = dv.getUint32(84), jLen = dv.getUint32(88);
  const parsed = parseFujiJpeg(new DataView(b.buffer, b.byteOffset + jOff, jLen));
  assert.ok(parsed.fuji);
  assert.equal(parsed.fuji.filmSimulation, 'ASTIA');
  assert.equal(parsed.fuji.noiseReduction, -4);
  assert.deepEqual(parsed.fuji.grain, { strength: 'Weak', size: 'Small' });
  assert.equal(parsed.fuji.dynamicRange, 100);
  assert.equal(parsed.fuji.dRangePriority, null);
  assert.equal(parsed.fuji.clarity, 0);
});

test('PNG 16 encoder writes bit-depth 16 IHDR and round-trips 16-bit RGB pixels bit-for-bit', async () => {
  const w = 7, h = 5;
  const src = new Uint16Array(w * h * 3);
  for (let i = 0; i < src.length; i++) src[i] = (i * 2573 + 0x1234) & 0xffff;
  src[0] = 0x0000; src[1] = 0x0001; src[2] = 0xffff; src[3] = 0x8001; src[4] = 0x1234; src[5] = 0xabcd;

  const wr = writer({ fmt: 'PNG 16', q: 100, kept: null, xmp: buildMetaXmp({ creator: 'Tester', rights: '© 2026' }) }, w, h, null);
  await wr.rows(src.subarray(0, 2 * w * 3), 2);
  await wr.rows(src.subarray(2 * w * 3), h - 2);
  const blob = await wr.done();
  const bytes = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(bytes.buffer);
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  let bitDepth = 0, colorType = 0, hasXmp = false;
  const idats = [];
  for (let o = 8; o + 12 <= bytes.length;) {
    const len = dv.getUint32(o), type = new TextDecoder().decode(bytes.subarray(o + 4, o + 8));
    const data = bytes.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { bitDepth = data[8]; colorType = data[9]; }
    if (type === 'IDAT') idats.push(data);
    if (type === 'iTXt' && new TextDecoder().decode(data).includes('XML:com.adobe.xmp')) hasXmp = true;
    o += 12 + len;
  }
  assert.equal(bitDepth, 16, 'IHDR bit depth is 16');
  assert.equal(colorType, 2, 'IHDR color type is truecolor RGB');
  assert.equal(hasXmp, true, 'PNG embeds iTXt XMP chunk');

  const raw = inflateSync(Buffer.concat(idats));
  const bpp = 6, rowBytes = w * bpp;
  const up = new Uint8Array(rowBytes), out = new Uint16Array(w * h * 3);
  for (let r = 0; r < h; r++) {
    const base = r * (rowBytes + 1);
    assert.equal(raw[base], 3, 'PNG average filter');
    const cur = new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) cur[i] = (raw[base + 1 + i] + (((i >= bpp ? cur[i - bpp] : 0) + up[i]) >> 1)) & 255;
    for (let i = 0; i < w * 3; i++) out[r * w * 3 + i] = (cur[i * 2] << 8) | cur[i * 2 + 1];
    up.set(cur);
  }
  assert.deepEqual(out, src, '16-bit PNG pixels survive bit-for-bit with zero 8-bit dither');
});

test('IPTC/XMP embeds cleanly in JPEG, TIFF, XMP sidecars, and merges into one Ultra HDR primary XMP packet', async () => {
  const photo = { title: 'Alpine Dawn', caption: 'First light', keywords: ['mountains', 'fuji'], rating: 5, label: 'green' };
  const defs = { author: 'Alex Rivera', copyright: '© 2026 Alex Rivera' };
  assert.equal(iptcMetaFor(photo, 'none', defs), null);
  const cpOnly = iptcMetaFor(photo, 'copyright', defs);
  assert.equal(cpOnly?.creator, 'Alex Rivera');
  assert.equal(cpOnly?.rights, '© 2026 Alex Rivera');
  assert.equal(cpOnly?.keywords, undefined);
  const all = iptcMetaFor(photo, 'all', defs);
  assert.equal(all?.rating, 5);
  assert.equal(all?.label, 'green');
  assert.deepEqual(all?.keywords, ['mountains', 'fuji']);

  const packet = buildMetaXmp(all);
  assert.ok(packet.includes('dc:creator') && packet.includes('Alex Rivera') && packet.includes('xmp:Rating="5"') && packet.includes('xmpRights:Marked="True"'));

  // Sidecar round-trip with IPTC/XMP
  const e0 = emptyEdit('raf');
  e0.light.exposure = 0.75;
  const sidecar = editToXmp(e0, { meta: all });
  assert.ok(sidecar.includes('dc:creator') && sidecar.includes('Alpine Dawn') && sidecar.includes('crs:Exposure2012'));
  const rt = xmpToEdit(sidecar, emptyEdit('raf'));
  assert.ok(Math.abs(rt.edit.light.exposure - 0.75) < 1e-3);

  // TIFF tag 700
  const tw = tiff(4, 2, null, '', null, packet);
  await tw.rows(new Uint16Array(4 * 2 * 3), 2);
  const tiffBytes = new Uint8Array(await (await tw.done()).arrayBuffer());
  assert.ok(new TextDecoder().decode(tiffBytes).includes('Alpine Dawn'), 'TIFF embeds tag 700 XMP');

  // JPEG APP1 XMP + Ultra HDR single-XMP merge (minimal valid strip JPEG encoder stub)
  const stubBand = async (_rgb, w, h) => new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0,
    0xff, 0xda, 0x00, 0x02, 0x00,
    0xff, 0xd9,
  ]);
  const jw = jpeg(4, 2, 90, stubBand, null, '', null, packet);
  await jw.rows(new Uint16Array(4 * 2 * 3), 2);
  const jBytes = new Uint8Array(await (await jw.done()).arrayBuffer());
  assert.ok(new TextDecoder().decode(jBytes).includes('Alpine Dawn'), 'JPEG embeds APP1 XMP');

  // Construct minimal gain map JPEG and wrap via ultraHdr
  const gmJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
  const sdr = { data: new Uint8Array(4 * 2 * 4).fill(200), width: 4, height: 2 };
  const hdr = { data: new Uint8Array(4 * 2 * 4).fill(255), width: 4, height: 2 };
  const gm = gainMap(sdr, hdr, 'srgb');
  const uhdr = ultraHdr(jBytes, gmJpeg, gm.max);

  // Count primary APP1 XMP segments before the first SOS (0xff 0xda)
  const ns = 'http:' + '//ns.adobe.com/xap/1.0/\0';
  let p = 2, xmpSegs = 0, xmpText = '';
  while (p + 4 <= uhdr.length && uhdr[p] === 0xff && uhdr[p + 1] !== 0xda) {
    const segLen = 2 + ((uhdr[p + 2] << 8) | uhdr[p + 3]);
    if (uhdr[p + 1] === 0xe1) {
      const s = new TextDecoder().decode(uhdr.subarray(p + 4, p + segLen));
      if (s.startsWith(ns)) { xmpSegs++; xmpText = s.slice(ns.length); }
    }
    p += segLen;
  }
  assert.equal(xmpSegs, 1, 'Ultra HDR primary has exactly ONE APP1 XMP segment');
  assert.ok(xmpText.includes('Container:Directory') && xmpText.includes('Alpine Dawn') && xmpText.includes('Alex Rivera'), 'merged primary XMP preserves both Ultra HDR directory and IPTC metadata');
});

test('Streaming 16-bit watermark leaves untouched rows bit-exact and blends overlapping rows cleanly', async () => {
  const w = 40, h = 40;
  const captured = [];
  const sink = {
    async rows(px) { captured.push(new Uint16Array(px)); },
    async done() { return new Blob(); },
  };
  const fakeRaster = () => {
    const data = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) { data[i * 4] = 255; data[i * 4 + 1] = 255; data[i * 4 + 2] = 255; data[i * 4 + 3] = 255; }
    return { data, width: 4, height: 4 };
  };
  const wm = withWatermark(sink, w, h, { text: '© Test', pos: 'br', opacity: 50 }, fakeRaster);
  const band1 = new Uint16Array(20 * w * 3).fill(10000);
  const band2 = new Uint16Array(20 * w * 3).fill(10000);
  await wm.rows(band1, 20);
  await wm.rows(band2, 20);
  await wm.done();

  const rect = watermarkRect(w, h, 4, 4, 'br');
  assert.ok(rect.y >= 20, `watermark sits in second band (y=${rect.y})`);
  assert.equal(captured[0][0], 10000, 'non-overlapping band stays untouched');
  const hitRow = rect.y - 20;
  const hitOff = (hitRow * w + rect.x) * 3;
  assert.equal(captured[1][hitOff], 37768, 'watermark blends 16-bit pixels at 50% opacity');
  assert.equal(captured[1][0], 10000, 'pixels outside watermark rect stay untouched');
});

test('Ultra HDR develop node sets hdrNoShoulder without disabling gamut fitIn', () => {
  const src = readFileSync(new URL('../frontend/lab/engine/graph/nodes/develop.js', import.meta.url), 'utf8');
  assert.match(src, /hdrNoShoulder:\s*true/, 'HDR develop node uses hdrNoShoulder');
  assert.doesNotMatch(src, /edge:\s*false/, 'HDR develop node does not disable gamut fitIn via edge: false');
});

test('Render Graph handles .stk RAW stacks, export recipes support PNG 16 / HDR / watermark, and {date} avoids shot.time', () => {
  const graphSrc = readFileSync(new URL('../frontend/photos/app/session/graph.js', import.meta.url), 'utf8');
  assert.match(graphSrc, /kind !== 'raf' && kind !== 'stack'/, 'pipelineFor & graphPhoto allow RAW stacks on Render Graph');
  const sessionSrc = readFileSync(new URL('../frontend/photos/app/session.js', import.meta.url), 'utf8');
  assert.match(sessionSrc, /kind === 'stack'(?: \|\| kind === 'jpeg')? \? store\.rawFile\(/, 'session reads .stk via store.rawFile');
  const copySrc = readFileSync(new URL('../frontend/photos/app/copy-kept.js', import.meta.url), 'utf8');
  assert.match(copySrc, /isStack \? await stackFrame\(buf\)/, 'copy-kept decodes .stk stacks for Render Graph');

  assert.equal(bitsOf('png', 16), 16);
  assert.equal(bitsOf('png', 8), 8);
  assert.equal(bitsOf('tiff', 16), 16);
  assert.equal(bitsOf('jpeg', 16), 8);

  const nr = normRecipe({ id: 'p16', name: 'Archival PNG', format: 'png', depth: 16, on: true, watermark: { text: '© Studio', pos: 'bl', opacity: 45 } });
  assert.equal(nr.depth, 16);
  assert.equal(nr.watermark?.text, '© Studio');
  assert.equal(nr.watermark?.pos, 'bl');
  assert.equal(nr.watermark?.opacity, 45);
  assert.ok(recipeLine(nr).includes('PNG 16-bit'));

  const jhdr = normRecipe({ id: 'jh', name: 'HDR Web', format: 'jpeg', hdr: true, on: true });
  assert.equal(jhdr.hdr, true);
  assert.ok(recipeLine(jhdr).includes('HDR'));

  const jobs = recipesToJobs([nr, jhdr], { id: 'p1', name: 'DSCF0001.RAF', w: 4000, h: 3000, taken: '2026-11-09' }, {});
  assert.equal(jobs.length, 2);
  assert.equal(toPreset(jobs[0]).fmt, 'PNG 16');
  assert.equal(toPreset(jobs[0]).watermark?.text, '© Studio');
  assert.equal(toPreset(jobs[1]).hdr, true);
  assert.ok(bytesOf(jobs[0]) > bytesOf({ ...jobs[0], bits: 8, depth: 8 }), 'PNG 16 byte estimate exceeds PNG 8');

  const depsSrc = readFileSync(new URL('../frontend/photos/ui/export/deps.js', import.meta.url), 'utf8');
  assert.doesNotMatch(depsSrc, /day\(p\?\.shot\?\.time/, '{date} token no longer passes shutter speed p.shot.time into day()');
});

test('Handheld burst fusion summer aligns and fuses 3 synthetic X-Trans mosaics cleanly', () => {
  const w = 120, h = 120, pw = 20, ph = 20;
  const meta = { fullWidth: w, fullHeight: h, proxyWidth: pw, proxyHeight: ph, black: 1024, white: 16383, wb: [1, 1, 1], cfaWidth: 6, iso: 3200 };
  const makeFrame = (seed) => {
    const mosaic = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sig = 2000 + Math.round(4000 * Math.sin(x * 0.15) * Math.cos(y * 0.15) + 4000);
      mosaic[y * w + x] = Math.min(16383, Math.max(1024, sig + (((x * 13 + y * 7 + seed * 31) % 7) - 3) * 8));
    }
    const proxy = new Uint16Array(pw * ph * 4);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const v = Math.round(((mosaic[(y * 6) * w + (x * 6)] - 1024) / 15359) * 65535);
      const o = (y * pw + x) * 4;
      proxy[o] = v; proxy[o + 1] = v; proxy[o + 2] = v; proxy[o + 3] = 65535;
    }
    return { mosaic, proxy, width: w, height: h, proxyWidth: pw, proxyHeight: ph, exposure: 1 };
  };
  const sum = burstSummer(makeFrame(0), meta);
  sum.add(makeFrame(1));
  sum.add(makeFrame(2));
  const res = sum.done();
  assert.equal(sum.count, 3);
  assert.ok(res.effectiveFrames >= 2.5, `effectiveFrames=${res.effectiveFrames}`);
  assert.equal(res.mosaic.length, w * h);
});
