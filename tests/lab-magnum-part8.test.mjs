// Unit tests for Magnum Opus Part 8: AgX Filmic, Camera Calibration (RGB Primaries), 3D OkLCh Point Color,
// Optical Halation & Bloom, and Sky-Safe / Depth-Aware Dehaze.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrationMatrix } from '../frontend/lab/engine/graph/wgsl/primaries.js';
import { GLOW_HALO, glowHalo, glowRadiusL0 } from '../frontend/lab/engine/halation.js';
import { extraRows, FLAG2, XA } from '../frontend/lab/engine/graph/wgsl/extras.js';
import { frameArgs, frameBlock, lutKey } from '../frontend/lab/engine/graph/params.js';
import { WGSL, USIZE } from '../frontend/lab/engine/wgsl.js';
import { FINISH, FINISH16, DEVELOP } from '../frontend/lab/engine/graph/wgsl/frame.js';
import { emptyEdit, validateEdit } from '../frontend/photos/app/doc/schema.js';
import { editToXmp, xmpToEdit } from '../frontend/photos/app/doc/xmp-map.js';
import { rangeFor, rangeWeight, toOklab } from '../frontend/photos/ui/tools/color-math.js';

const mockState = () => ({
  u: { flags: 0, cube: 0, hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], offset: 0 },
  m: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  wb: [1, 1, 1],
  chroma: [0, 0, 0],
});
const mockGeo = () => ({ head: 0, ow: 1200, oh: 800, sx: 0, sy: 0, sw: 1200, sh: 800, m: [1, 0, 0, 0, 1, 0, 0, 0, 1] });

test('calibrationMatrix preserves exact neutral white and matches Lightroom hue signs', () => {
  assert.equal(calibrationMatrix(null), null);
  assert.equal(calibrationMatrix({ shadowTint: 0, redHue: 0, redSat: 0, greenHue: 0, greenSat: 0, blueHue: 0, blueSat: 0 }), null);

  // Exact white preservation M * [1, 1, 1] == [1, 1, 1] even at extreme sliders
  const extreme = calibrationMatrix({ shadowTint: 40, redHue: 100, redSat: -80, greenHue: -75, greenSat: 90, blueHue: -95, blueSat: 65 });
  assert.ok(extreme);
  for (const row of [extreme.r0, extreme.r1, extreme.r2]) {
    const sum = row[0] + row[1] + row[2];
    assert.ok(Math.abs(sum - 1) < 1e-10, `neutral white row sum ${sum} must equal 1`);
  }
  assert.ok(Math.abs(extreme.r0[3] - 0.4) < 1e-9);

  // Lightroom hue signs: +Red -> yellow (+G, -B), +Green -> cyan (+B, -R), +Blue -> magenta (+R, -G)
  const redPos = calibrationMatrix({ redHue: 80 });
  assert.ok(redPos && redPos.r1[0] > redPos.r2[0], `+Red Hue shifts red toward yellow (G=${redPos?.r1[0]} > B=${redPos?.r2[0]})`);
  const greenPos = calibrationMatrix({ greenHue: 80 });
  assert.ok(greenPos && greenPos.r2[1] > greenPos.r0[1], `+Green Hue shifts green toward cyan (B=${greenPos?.r2[1]} > R=${greenPos?.r0[1]})`);
  const bluePos = calibrationMatrix({ blueHue: 80 });
  assert.ok(bluePos && bluePos.r0[2] > bluePos.r1[2], `+Blue Hue shifts blue toward magenta (R=${bluePos?.r0[2]} > G=${bluePos?.r1[2]})`);
});

test('halation glowHalo scales with pyramid level and is zero when unused', () => {
  const e = emptyEdit();
  assert.equal(glowHalo(e, 1), 0);
  assert.equal(glowHalo(e, 3), 0);
  e.effects.halation.amount = 40;
  e.effects.halation.radius = 100;
  const h0 = glowHalo(e, 1), h1 = glowHalo(e, 3);
  assert.ok(h0 >= 24 && h0 <= GLOW_HALO, `L0 halo ${h0} within [24, ${GLOW_HALO}]`);
  assert.ok(h1 >= 8 && h1 < h0, `L1 halo ${h1} scaled down from L0 ${h0}`);
  assert.ok(glowRadiusL0(0) < glowRadiusL0(50) && glowRadiusL0(50) < glowRadiusL0(100));
});

test('extras and params pack FLAG2, AgX, Calibration, Halation/Bloom, and 3D OkLCh ranges without changing neutral lutKey', () => {
  const base = emptyEdit();
  const u0 = new ArrayBuffer(USIZE), u1 = new ArrayBuffer(USIZE), u2 = new ArrayBuffer(USIZE);
  const ctx = { state: mockState(), geo: mockGeo(), ow: 400, oh: 300, picture: false };
  const a0 = frameArgs(base);
  frameBlock(u0, a0.ev, a0.contrast, a0.more, ctx);
  assert.equal(new Float32Array(u0)[684 + XA.flags2 * 4], 0, 'neutral edit leaves flags2 at 0');

  // Calibration changes lutKey; AgX does NOT (AgX runs in finish() outside the 3D LUT)
  const eAgx = structuredClone(base);
  eAgx.light.tonemap = 'agx';
  eAgx.light.agxPreserve = 25;
  const a1 = frameArgs(eAgx);
  frameBlock(u1, a1.ev, a1.contrast, a1.more, ctx);
  const f1 = new Float32Array(u1);
  assert.equal(f1[684 + XA.flags2 * 4] & FLAG2.agx, FLAG2.agx);
  assert.ok(Math.abs(f1[684 + XA.agx * 4] - 0.25) < 1e-6);
  assert.equal(lutKey(u1), lutKey(u0), 'AgX does not invalidate 3D LUT key');

  const eCal = structuredClone(base);
  eCal.color.calibration.blueHue = -50;
  const a2 = frameArgs(eCal);
  frameBlock(u2, a2.ev, a2.contrast, a2.more, ctx);
  assert.equal(new Float32Array(u2)[684 + XA.flags2 * 4] & FLAG2.calibration, FLAG2.calibration);
  assert.notEqual(lutKey(u2), lutKey(u0), 'Calibration updates 3D LUT key');

  // 3D OkLCh range packing supports both 2-tuple legacy and 3-tuple new ranges
  const fR = new Float32Array(1024);
  extraRows(fR, {
    ranges: [
      { id: 'R1', center: [0.15, 0.05], width: 30, smooth: 50, h: 20, s: 0, l: 0 },
      { id: 'R2', center: [0.15, 0.05, 0.8], width: 30, smooth: 50, lWidth: 25, cWidth: 40, h: -20, s: 10, l: 0 },
    ],
  });
  const base0 = 684 + XA.ranges * 4;
  assert.ok(Math.abs(fR[base0 + 8] - 1.65) < 1e-5, 'legacy 2-tuple defaults L0 to 0.65');
  assert.equal(fR[base0 + 9], 0, 'legacy range has unrestricted lSpan = 0');
  assert.equal(fR[base0 + 11], 0, 'legacy range has unrestricted cSpan = 0');
  const base1 = 684 + (XA.ranges + 3) * 4;
  assert.ok(Math.abs(fR[base1 + 8] - 1.8) < 1e-5, '3-tuple preserves picked L0');
  assert.ok(fR[base1 + 9] > 0.1 && fR[base1 + 11] > 0.05, 'lWidth/cWidth < 100 pack positive spans');
});

test('schema validates legacy pre-Part-8 edits and XMP round-trips Calibration tags', () => {
  const legacy = emptyEdit();
  delete legacy.light.tonemap;
  delete legacy.light.agxPreserve;
  delete legacy.color.calibration;
  delete legacy.effects.halation;
  delete legacy.effects.bloom;
  legacy.color.ranges = [{ id: 'R0', center: [0.1, 0.05], width: 30, smooth: 50, h: 10, s: 0, l: 0 }];
  const { edit, errors } = validateEdit(legacy);
  assert.equal(errors.length, 0, `unexpected validation errors: ${errors.join(', ')}`);
  assert.equal(edit.light.tonemap, 'standard');
  assert.equal(edit.light.agxPreserve, 50);
  assert.equal(edit.color.calibration.blueHue, 0);
  assert.equal(edit.effects.halation.amount, 0);
  assert.equal(edit.effects.bloom.amount, 0);
  assert.equal(edit.color.ranges.length, 1);

  const e = emptyEdit();
  e.color.calibration = { shadowTint: -15, redHue: 25, redSat: 10, greenHue: -20, greenSat: 30, blueHue: -45, blueSat: 40 };
  const xml = editToXmp(e, { doc: false });
  assert.match(xml, /crs:BlueHue="-45"/);
  assert.match(xml, /crs:ShadowTint="-15"/);
  const back = xmpToEdit(xml, emptyEdit());
  assert.ok(back && !back.exact);
  assert.deepEqual(back.edit.color.calibration, e.color.calibration);
});

test('3D OkLCh rangeWeight discriminates lightness and chroma while staying backward-compatible', () => {
  const brightRed = toOklab([0.95, 0.25, 0.22]);
  const darkRed = toOklab([0.32, 0.06, 0.05]);
  const mutedRed = toOklab([0.72, 0.56, 0.55]);
  const r2d = rangeFor([0.95, 0.25, 0.22], 'R1');
  assert.equal(r2d.center.length, 3);
  assert.equal(r2d.lWidth, 100);
  assert.equal(r2d.cWidth, 100);
  // Unrestricted L/C hits both bright and dark red
  assert.ok(rangeWeight(r2d, brightRed[1], brightRed[2], brightRed[0]) > 0.9);
  assert.ok(rangeWeight(r2d, darkRed[1], darkRed[2], darkRed[0]) > 0.8);
  // Narrow lWidth isolates bright red from dark red
  const rLight = { ...r2d, lWidth: 15 };
  assert.ok(rangeWeight(rLight, brightRed[1], brightRed[2], brightRed[0]) > 0.9);
  assert.ok(rangeWeight(rLight, darkRed[1], darkRed[2], darkRed[0]) < 0.1, 'narrow lWidth rejects dark red');
  // Narrow cWidth isolates saturated red from muted pastel red
  const rChroma = { ...r2d, cWidth: 15 };
  assert.ok(rangeWeight(rChroma, brightRed[1], brightRed[2], brightRed[0]) > 0.9);
  assert.ok(rangeWeight(rChroma, mutedRed[1], mutedRed[2], mutedRed[0]) < 0.1, 'narrow cWidth rejects muted red');
});

test('WGSL and translated graph DEVELOP/FINISH/FINISH16 contain Part 8 kernels cleanly', () => {
  assert.ok(WGSL.includes('fn agx(') && WGSL.includes('fn calibrate('));
  assert.ok(DEVELOP.includes('fn agx(') && DEVELOP.includes('fn calibrate('));
  assert.ok(FINISH.includes('fn applyGlow(') && FINISH16.includes('fn applyGlow('));
});
