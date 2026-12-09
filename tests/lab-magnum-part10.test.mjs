// Magnum Opus Part 10 unit tests: False Color IRE & Vectorscope color/skin-line/targets,
// unified clipboard, modern XMP Style import + Style Strength scaling, atomic Reset All,
// Variants/Snapshots lifecycle, live B&W section toggle, hidden Library shortcut guard,
// XD Detail + keystoneAspect wiring, and Compare blind-mode + cleanup guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { falseColor, chromaRgb, VECTOR_TARGETS, SKIN_LINE } from '../frontend/photos/ui/viewer/scope-math.js';
import { emptyEdit } from '../frontend/photos/app/doc/schema.js';
import { styleOfXmp, editToXmp } from '../frontend/photos/app/doc/xmp-map.js';
import { styled, fromEdit } from '../frontend/photos/app/doc/styles.js';
import * as doc from '../frontend/photos/app/doc/open.js';
import * as clip from '../frontend/photos/app/doc/clipboard.js';
import { lay, GROUPS } from '../frontend/photos/app/doc/groups.js';
import { frame, NONE } from '../frontend/lab/engine/crop.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('Part 10: falseColor() classifies all 6 IRE exposure zones accurately', () => {
  // 7 pixels: 0% black, 10% shadow, 30% grey, 50% mid-grey, 62% skin, 90% high, 99% clip
  const levels = [4, 25, 76, 128, 160, 230, 253];
  const data = new Uint8ClampedArray(levels.length * 4);
  levels.forEach((v, i) => { data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255; });
  const r = falseColor({ data, width: levels.length, height: 1 });
  assert.deepEqual(r.bands, { black: 1, shadow: 1, mid: 1, skin: 1, high: 1, clip: 1 });
  assert.deepEqual([...r.rgba.slice(0, 3)], [120, 30, 200], '0-5% purple');
  assert.deepEqual([...r.rgba.slice(4, 7)], [35, 110, 245], '5-15% blue');
  assert.deepEqual([...r.rgba.slice(8, 11)], [76, 76, 76], '15-45% desaturated grey');
  assert.deepEqual([...r.rgba.slice(12, 15)], [55, 205, 85], '45-55% green middle grey');
  assert.deepEqual([...r.rgba.slice(16, 19)], [240, 145, 175], '55-70% pink skin key');
  assert.deepEqual([...r.rgba.slice(20, 23)], [245, 215, 45], '85-95% yellow');
  assert.deepEqual([...r.rgba.slice(24, 27)], [245, 35, 35], '>=95% red highlight clip');
});

test('Part 10: Vectorscope chromaRgb, skin-tone I-line, and 6 Rec. 709 targets', () => {
  assert.equal(VECTOR_TARGETS.length, 6);
  const [rR, rG, rB] = chromaRgb(-0.0859, 0.375);
  assert.ok(rR > rG + 100 && rR > rB + 100, `Red target should be strongly red, got ${[rR, rG, rB]}`);
  const [bR, bG, bB] = chromaRgb(0.375, -0.0344);
  assert.ok(bB > bR + 100 && bB > bG + 100, `Blue target should be strongly blue, got ${[bR, bG, bB]}`);
  const [gR, gG, gB] = chromaRgb(-0.2891, -0.3406);
  assert.ok(gG > gR + 80 && gG > gB + 80, `Green target should be strongly green, got ${[gR, gG, gB]}`);
  assert.ok(SKIN_LINE.cb < 0 && SKIN_LINE.cr > 0, 'Skin-tone I-line lies in upper-left (-Cb, +Cr) quadrant');
  const ang = Math.atan2(SKIN_LINE.cr, SKIN_LINE.cb) * (180 / Math.PI);
  assert.ok(ang > 120 && ang < 126, `Skin-tone angle near 123 deg (got ${ang.toFixed(1)})`);
});

test('Part 10: Modern XMP preset import preserves Calibration and scales via Style Strength 0-100%', () => {
  const src = emptyEdit('raf');
  src.light.contrast = 40;
  src.color.calibration.redHue = 28;
  src.color.calibration.blueSat = -30;
  const xml = editToXmp(src, { name: 'Cinematic Warm', doc: false });
  const st = styleOfXmp(xml, emptyEdit('raf'), 'CinematicWarm.xmp');
  assert.ok(st, 'styleOfXmp parses XMP preset');
  assert.equal(st.name, 'Cinematic Warm');
  assert.equal(st.edit.color?.calibration?.redHue, 28, 'Calibration redHue preserved');
  assert.equal(st.edit.color?.calibration?.blueSat, -30, 'Calibration blueSat preserved');
  const base = emptyEdit('raf');
  const half = styled(base, st, { amount: 50 });
  const full = styled(base, st, { amount: 100 });
  assert.equal(half.light.contrast, 20, '50% strength halves contrast');
  assert.equal(half.color.calibration.redHue, 14, '50% strength halves calibration redHue');
  assert.equal(full.color.calibration.redHue, 28, '100% strength applies full calibration');
});

test('Part 10: Unified clipboard, atomic Reset All, Variants & Named Snapshots CRUD, and gesture coalescing', () => {
  const e0 = emptyEdit('raf');
  const now = Date.now();
  doc.adopt({ v: 1, photo: 'p1', current: 'v1', created: now, modified: now, variants: [{ id: 'v1', name: 'Main', created: now, modified: now, origin: 'original', edit: e0, snapshots: [] }] });
  // Coalesced batch drag (like Grading wheel): 5 moves under 1 gesture = 1 Undo step
  for (let i = 1; i <= 5; i++) doc.batch([['color.grading.shadows.h', i * 10], ['color.grading.shadows.s', i * 5]], 'Shadows tint', 'ui', { gesture: 'w:shadows:1' });
  assert.equal(doc.history().items.length, 1, '5 wheel moves coalesce into 1 Undo op');
  assert.equal(doc.get('color.grading.shadows.h'), 50);
  // Copy into shared clipboard
  const copied = clip.copy({ name: 'DSCF0001.RAF', groups: ['color'] });
  assert.ok(copied && clip.held()?.from.name === 'DSCF0001.RAF');
  // Named snapshot create -> rename -> apply -> delete
  const sid = doc.snapshot('Warm look');
  assert.equal(doc.snapshots()[0].name, 'Warm look');
  doc.editSnapshot(sid, 'Warm twilight');
  assert.equal(doc.snapshots()[0].name, 'Warm twilight');
  // Variant create -> rename -> switch -> delete
  const vid = doc.newVariant(undefined, 'B&W Alt');
  assert.equal(doc.variants().length, 2);
  assert.equal(doc.variants().find((v) => v.id === vid)?.name, 'B&W Alt');
  doc.renameVariant(vid, 'Noir');
  assert.equal(doc.variants().find((v) => v.id === vid)?.name, 'Noir');
  doc.set('color.bw.on', true);
  doc.set('light.tonemap', 'agx');
  // Atomic Reset All via groups.lay over fresh edit resets toggles & choices in 1 op
  const beforeOps = doc.history().items.length;
  const global = GROUPS.filter((g) => g.all).map((g) => g.id);
  doc.replace(lay(doc.current().edit, emptyEdit('raf'), global, { whole: true }), 'Reset all');
  assert.equal(doc.history().items.length, beforeOps + 1, 'Reset all is 1 atomic Undo op');
  assert.equal(doc.get('color.bw.on'), false, 'B&W toggle reset');
  assert.equal(doc.get('light.tonemap'), 'standard', 'Tonemap choice reset');
  doc.undo();
  assert.equal(doc.get('color.bw.on'), true, 'Single Undo restores pre-reset state');
  assert.equal(doc.get('light.tonemap'), 'agx');
  assert.equal(doc.deleteVariant(vid), true);
  assert.equal(doc.variants().length, 1);
  doc.editSnapshot(sid);
  assert.equal(doc.snapshots().length, 0);
  void doc.close();
});

test('Part 10: keystoneAspect stretches geometry cleanly and UI/Library wiring invariants hold', () => {
  const f0 = frame({ ...NONE, keystoneAspect: 0 }, 4000, 3000);
  const fP = frame({ ...NONE, keystoneAspect: 50 }, 4000, 3000);
  assert.notEqual(f0.h[0], fP.h[0], 'keystoneAspect alters crop homography');
  // Source wiring checks for UI fixes
  assert.ok(read('../frontend/photos/ui/tools/detail.js').includes("'detail.noise.xd'"), 'XD Detail wired in detail.js');
  assert.ok(read('../frontend/photos/ui/editor/deps.js').includes("'detail.noise.xd'"), 'XD Detail guarded as SENSOR_ONLY');
  assert.ok(read('../frontend/photos/ui/tools/crop.js').includes("'keystoneAspect'"), 'keystoneAspect wired in crop.js');
  assert.ok(read('../frontend/photos/ui/layers/cropframe.js').includes('keystoneAspect'), 'keystoneAspect previewed in cropframe.js');
  assert.ok(read('../frontend/photos/ui/library/screen.js').includes("ui.root.closest('[hidden]')"), 'Hidden Library keydown guarded');
  assert.ok(read('../frontend/photos/ui/editor/pop.js').includes("deps.overlay('sheet'"), 'Editor popups registered on router Back-ladder');
  assert.ok(read('../frontend/photos/ui/library/cull.js').includes("deps.overlay('sub', 'library-cull'"), 'Cull registered on router Back-ladder');
  assert.ok(read('../frontend/photos/ui/library/filters.js').includes("deps.openSettings()"), 'Settings link in Library overflow menu');
  assert.ok(!read('../frontend/photos/ui/editor/menu.js').includes('come with the edit document’s storage'), 'Wave-1 Variants stub removed');
  assert.ok(read('../frontend/photos/ui/viewer/compare.js').includes('shownB'), 'Compare blind-mode uses shownB');
  assert.ok(read('../frontend/photos/ui/viewer/compare.js').includes('.vw-cmp-hist'), 'Compare cleans up histograms on leave');
  assert.ok(read('../frontend/photos/ui/viewer/overlays.js').includes('falseColor'), 'False Color IRE wired in overlays');
});
