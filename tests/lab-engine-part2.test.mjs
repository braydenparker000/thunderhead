// Regression tests for Part 2 engine color/tone/mask/optics/RAW/EXIF fixes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wbStops } from '../frontend/lab/engine/local.js';
import { discs, findSource } from '../frontend/lab/engine/heal.js';
import { cropFor, patchOf } from '../frontend/lab/engine/patch.js';
import { block, blockForJpeg, entry, find, shot } from '../frontend/lab/engine/exif.js';
import { spline } from '../frontend/lab/engine/look.js';
import { binned, gainOf, shiftOf, summer, unpack } from '../frontend/lab/engine/stack.js';
import { unzip } from '../frontend/lab/engine/profiles.js';
import { geometry } from '../frontend/lab/engine/warp.js';

const PROFILE = {
  name: 'Test', model: 'TestCam', ill1: 17, ill2: 21,
  cm1: [0.85, -0.25, -0.05, -0.45, 1.25, 0.22, -0.08, 0.15, 0.72],
  cm2: [0.78, -0.22, -0.04, -0.40, 1.20, 0.20, -0.07, 0.14, 0.68],
};

test('wbStops clamps high-Kelvin mired without inverting to 2000 K ice-blue', () => {
  const high = wbStops(/** @type {any} */ (PROFILE), 16000, 0);
  const warm = high(1, 0);
  assert.ok(warm.every(Number.isFinite), 'all stops finite');
  assert.ok(warm[0] >= -1e-6 && warm[2] <= 1e-6, `warming at 16000 K must not invert blue > red (${warm})`);
  const extreme = wbStops(/** @type {any} */ (PROFILE), 25000, 100)(1, 1);
  assert.ok(extreme.every(Number.isFinite), 'extreme kelvin + tint stays finite');
});

test('heal.js discs() and findSource() guard non-positive radius and duplicate stroke points', () => {
  const s0 = /** @type {any} */ ({ x: 0.5, y: 0.3, r: 0, sx: 0.6, sy: 0.3, tool: 'Heal', feather: 0.5, opacity: 1, path: [0.5, 0.3, 0.6, 0.3] });
  assert.deepEqual(discs(s0), [[0.5, 0.3]]);
  assert.deepEqual(discs({ ...s0, r: -0.05 }), [[0.5, 0.3]]);
  assert.deepEqual(discs({ ...s0, r: 0.02 }, 0), [[0.5, 0.3]]);
  const dup = discs({ ...s0, r: 0.02, path: [0.5, 0.3, 0.5, 0.3, 0.55, 0.3] });
  assert.ok(dup.length >= 2 && dup.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
  const g = geometry({ fullWidth: 120, fullHeight: 90, width: 40, orientation: 'Normal' });
  const img = { proxy: new Uint16Array(40 * 30 * 4).fill(20000), width: 40, height: 30 };
  const [sx, sy] = findSource(s0, g, img);
  assert.ok(Number.isFinite(sx) && Number.isFinite(sy));
});

test('patch.js cropFor stays in bounds on edges and patchOf guards non-finite rgb channels', () => {
  const g = geometry({ fullWidth: 120, fullHeight: 90, width: 40, orientation: 'Normal' });
  const img = { proxy: new Uint16Array(40 * 30 * 4).fill(10000), width: 40, height: 30 };
  const c = cropFor({ x: 0.99, y: 0.74, r: 0.01 }, g, img);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= img.width && c.y + c.h <= img.height, `crop in bounds: ${JSON.stringify({ x: c.x, y: c.y, w: c.w, h: c.h })}`);
  const rgb = new Float32Array(c.w * c.h * 3).fill(NaN);
  const p = patchOf(c, rgb, 30000);
  assert.ok(p.data.every((v) => v >= 0 && v <= 65535));
});

test('exif.js handles JPEG 0xff fill bytes, UTC Z timezone, and second-tier APP1 pruning', () => {
  const dt = new TextEncoder().encode('2026:12:08 12:34:56\0');
  const tz = new TextEncoder().encode('Z\0');
  const tiff = block([{
    tag: 0x8769, type: 4, count: 1, data: new Uint8Array(4),
    sub: [
      { tag: 0x9003, type: 2, count: dt.length, data: dt },
      { tag: 0x9011, type: 2, count: tz.length, data: tz },
      entry(0x8832, 4, [25600]),
    ],
  }]);
  const hdr = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]);
  const segLen = 2 + hdr.length + tiff.length;
  // Insert extra 0xff fill bytes before APP1 marker (legal per JPEG spec)
  const jpeg = new Uint8Array(2 + 2 + 2 + 2 + hdr.length + tiff.length + 2);
  jpeg.set([0xff, 0xd8, 0xff, 0xff, 0xff, 0xe1, segLen >> 8, segLen & 255], 0);
  jpeg.set(hdr, 8); jpeg.set(tiff, 8 + hdr.length); jpeg.set([0xff, 0xd9], jpeg.length - 2);
  assert.ok(find(jpeg) !== null, 'find() skips 0xff fill bytes');
  const info = shot(jpeg);
  assert.equal(info.at, Date.UTC(2026, 11, 8, 12, 34, 56));
  assert.equal(info.iso, 25600);
  // Oversized UserComment (0x9286) past 65500 even without MakerNotes gets pruned
  const huge = [{ tag: 0x8769, type: 4, count: 1, data: new Uint8Array(4), sub: [entry(0x8827, 3, [400]), { tag: 0x9286, type: 7, count: 70000, data: new Uint8Array(70000) }] }];
  const pruned = blockForJpeg(/** @type {any} */ (huge));
  assert.ok(pruned.length < 65500, `pruned APP1 fits JPEG limit (${pruned.length})`);
});

test('look.js spline() guards degenerate knots and NaN input', () => {
  assert.equal(spline([], [])(0.5), 0);
  assert.equal(spline([0.5], [0.7])(0.1), 0.7);
  const f = spline([0, 0.5, 0.5, 1], [0, 0.4, 0.6, 1]);
  assert.ok(Number.isFinite(f(0.25)) && Number.isFinite(f(0.75)) && Number.isFinite(f(NaN)));
});

test('stack.js guards tiny images, empty summer, truncated unpack, and non-multiple-of-3 binned', () => {
  const tiny = new Uint16Array(4 * 4 * 4).fill(10000);
  assert.equal(gainOf(tiny, tiny, 4, 4, 2.5), 2.5);
  assert.deepEqual(shiftOf(tiny, tiny, 4, 4), [0, 0]);
  assert.equal(summer(16, 100, 16000, true).done().length, 16);
  assert.throws(() => unpack(new ArrayBuffer(2)), /not a stack/);
  const odd = binned(new Uint16Array(10 * 10).fill(5000), { fullWidth: 10, fullHeight: 10, black: 0, white: 16383, cfa: '012012120120201201012012120120201201' });
  assert.equal(odd.length, 3 * 3 * 4);
});

test('profiles.js unzip rejects truncated zip buffers cleanly', async () => {
  await assert.rejects(() => unzip(new ArrayBuffer(10)), /Not a zip/);
});
