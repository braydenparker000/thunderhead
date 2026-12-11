// Styles and copy/paste/sync (frontend/photos/app/doc/styles.js, clipboard.js, xmp-map.js; docs/design/
// EDITOR-ARCHITECTURE.md §2.7): a style laid by its groups, all or some, leaf by leaf, at an amount, with its name kept as
// provenance, one Undo; a "Mine" look of today as a style; copy by groups and paste whole, labelled with the photo and
// the groups; sync's step on a document that is never opened; XMP out and back exactly (th:Doc) and by Lightroom's
// names alone, a preset as a style without its crop. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC, state } from './helpers/doc.mjs';

const O = await import(`${DOC}open.js`);
const S = await import(`${DOC}schema.js`);
const ST = await import(`${DOC}styles.js`);
const CB = await import(`${DOC}clipboard.js`);
const X = await import(`${DOC}xmp-map.js`);
const P = await import(`${DOC}paths.js`);
const C = await import(`${DOC}controls.js`);

const warm = { id: 'st-warm', name: 'Warm film', created: 1, from: 'mine', groups: ['light', 'color', 'effects'], amount: true, p: 5,
  edit: { light: { contrast: 20, highlights: -40 }, color: { grading: { highlights: { h: 40, s: 30, l: 0 } } }, effects: { grain: { amount: 20 } } } };

test('a style: its groups laid leaf by leaf, or only those ticked; at an amount; its name kept; one Undo', () => {
  O.adopt(S.emptyDoc('p-1', P.setAt(S.emptyEdit(), 'light.exposure', 0.4)), {});
  assert.ok(ST.applyStyle(warm));
  const e = O.current().edit;
  assert.equal(e.light.contrast, 20); assert.equal(e.light.exposure, 0.4, 'what the style does not hold stays');
  assert.deepEqual(e.color.grading.highlights, { h: 40, s: 30, l: 0 }); assert.equal(e.effects.grain.amount, 20); assert.equal(e.effects.grain.size, 25);
  assert.deepEqual(e.styles.map((s) => s.name), ['Warm film']);
  assert.equal(O.history().items.at(-1).label, 'Style · Warm film');
  O.undo(); assert.equal(O.get('light.contrast'), 0);
  ST.applyStyle(warm, { groups: ['light', 'process'] });
  assert.equal(O.get('light.contrast'), 20); assert.equal(O.get('effects.grain.amount'), 0, 'Effects unticked');
  assert.equal(O.history().items.at(-1).label, 'Style · Warm film (Light)');
  O.undo();
  ST.applyStyle(warm, { amount: 50 });
  assert.equal(O.get('light.contrast'), 10); assert.equal(O.get('light.highlights'), -20); assert.equal(O.get('color.grading.highlights.h'), 20);
  assert.equal(O.history().items.at(-1).label, 'Style · Warm film 50 %');
  const z = S.emptyEdit(); assert.equal(ST.styled(z, warm, { amount: 0 }), z, 'at 0 %: nothing');
});

test('a style from an edit leaves out Exposure and the white balance; a "Mine" look of today becomes one', () => {
  let e = S.emptyEdit(); e = P.setAt(e, 'light.exposure', 1); e = P.setAt(e, 'light.contrast', 15); e = P.setAt(e, 'wb', { mode: 'custom', temp: 4000, tint: 3 });
  const s = ST.fromEdit(e, 'Mine', { now: 5, id: 'st-1' });
  assert.equal(s.edit.light.exposure, undefined); assert.equal(s.edit.light.contrast, 15); assert.equal(s.edit.wb, undefined); assert.equal(s.edit.geometry, undefined);
  assert.deepEqual(s.groups, ['light', 'presence', 'color', 'sharpen', 'noise', 'optics', 'effects', 'look']);
  const look = { id: 'm-1', kind: 'mine', name: 'Old look', added: 9, st: state({ Exposure: 2, Contrast: 30, Temp: 3000, Distortion: 50, 'Mix Red Sat': -20 }, { profile: 'acros' }) };
  const m = ST.fromMine(look);
  assert.equal(m.id, 'm-1'); assert.equal(m.edit.light.contrast, 30); assert.equal(m.edit.light.exposure, undefined); assert.equal(m.edit.optics, undefined);
  assert.equal(m.edit.color.mixer.red.s, -20); assert.equal(m.edit.look.profile, 'acros');
  const lay = ST.styled(P.setAt(S.emptyEdit(), 'optics.distortion', 10), m);
  assert.equal(lay.optics.distortion, 10, 'the photo\'s lens corrections stay');
});

test('copy by groups, paste whole with its label; sync\'s step changes a document without opening it', () => {
  let src = S.emptyEdit(); src = P.setAt(src, 'light.exposure', 1.5); src = P.setAt(src, 'curves', { rgb: [[0, 0.1], [1, 1]] }); src = P.setAt(src, 'color.chrome', 60); src = P.setAt(src, 'geometry.angle', 3);
  O.adopt(S.emptyDoc('p-src', src), {});
  const clip = CB.copy({ name: 'DSCF0412.RAF', groups: ['light', 'color', 'geometry'] });
  assert.deepEqual(clip.groups, ['light', 'color', 'geometry']); assert.deepEqual(Object.keys(clip.edit), ['light', 'curves', 'levels', 'color', 'geometry']);
  assert.deepEqual(CB.held(), clip, 'held for Paste');
  let dst = P.setAt(S.emptyEdit(), 'curves', { r: [[0, 0], [1, 0.8]] });
  O.adopt(S.emptyDoc('p-dst', dst), {});
  assert.ok(CB.paste(['light', 'color'], clip));
  const e = O.current().edit;
  assert.equal(e.light.exposure, 1.5); assert.deepEqual(e.curves, { rgb: [[0, 0.1], [1, 1]] }, 'whole: the curves are the source\'s'); assert.equal(e.color.chrome, 60); assert.equal(e.geometry.angle, 0, 'Geometry unticked');
  assert.equal(O.history().items.at(-1).label, 'Pasted from DSCF0412 (Light, Color)');
  assert.equal(CB.paste(['light', 'color'], clip), false, 'nothing more to change');
  // sync's step: a stored document, never opened
  const d = S.emptyDoc('p-other', S.emptyEdit(), 1);
  const out = CB.pasteInto(d, null, clip, undefined, 77);
  assert.equal(out.doc.variants[0].edit.geometry.angle, 3); assert.equal(out.doc.modified, 77);
  assert.deepEqual(out.history.ops.map((o) => [o.k, o.label]), [['replace', 'Pasted from DSCF0412 (Light, Color, Geometry)']]);
  assert.deepEqual(out.history.base, d.variants[0].edit);
  assert.equal(CB.pasteInto(out.doc, out.history, clip, undefined, 78), null, 'again: nothing to write');
});

test('XMP: out and back exactly through th:Doc; by Lightroom\'s names alone every mapped control comes back', () => {
  let e = S.emptyEdit();
  const at = (p, v) => { e = P.setAt(e, p, v, S.shell); };
  let k = 0;
  for (const d of C.CONTROLS.filter((x) => x.xmp && x.type === 'range' && !x.path.startsWith('wb.') && !x.path.startsWith('geometry.'))) at(d.path, Math.max(d.min, Math.min(d.max, d.def + ((k++ % 7) - 3) * d.step * 3)));
  at('optics.ca', false); at('wb', { mode: 'custom', temp: 4650, tint: -7 });
  at('curves', { rgb: [[0, 0], [64 / 255, 70 / 255], [1, 1]], b: [[0, 10 / 255], [1, 1]] });
  at('geometry', { ...e.geometry, angle: 2.5, vertical: 12, rect: { x: 0.1, y: 0.05, w: 0.8, h: 0.9 } });
  at('look.profile', 'classic-chrome');
  const xml = X.editToXmp(e, { name: 'Invented & warm' });
  assert.match(xml, /crs:ProcessVersion="11.0"/); assert.match(xml, /th:Process="5"/); assert.match(xml, /crs:Exposure2012="/); assert.match(xml, /crs:AutoLateralCA="False"/);
  const exact = X.xmpToEdit(xml, S.emptyEdit());
  assert.ok(exact.exact); assert.deepEqual(exact.edit, e); assert.equal(exact.name, 'Invented & warm');
  const plain = X.xmpToEdit(X.editToXmp(e, { doc: false }), S.emptyEdit(), { crop: true });
  assert.equal(plain.exact, false); assert.equal(plain.left, 0);
  for (const d of C.CONTROLS.filter((x) => x.xmp)) assert.deepEqual(P.getAt(plain.edit, d.path), P.getAt(e, d.path), d.path);
  assert.deepEqual(plain.edit.curves, e.curves); assert.deepEqual(plain.edit.wb, e.wb); assert.deepEqual(plain.edit.geometry.rect, e.geometry.rect);
  const preset = X.xmpToEdit(X.editToXmp(e, { doc: false }), S.emptyEdit());
  assert.equal(preset.edit.geometry.angle, 0, 'a preset\'s crop is left out');
  // a Lightroom preset of its own (invented), and a damaged th:Doc falls back to the crs: values
  const lr = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+0.45" crs:Contrast2012="-180" crs:WhiteBalance="As Shot" crs:Unknown="3" crs:GrainFrequency="70"><crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Invented</rdf:li></rdf:Alt></crs:Name></rdf:Description></rdf:RDF></x:xmpmeta>';
  const s = X.styleOfXmp(lr, S.emptyEdit(), 'f.xmp');
  assert.equal(s.name, 'Invented'); assert.deepEqual(s.groups, ['wb', 'light', 'effects']); assert.equal(s.edit.light.contrast, -100); assert.equal(s.edit.effects.grain.roughness, 70);
  assert.equal(X.xmpToEdit(lr, S.emptyEdit()).left, 1);
  const broken = X.xmpToEdit(xml.replace(/th:Doc="[^"]{20}/, 'th:Doc="AAAAAAAAAAAAAAAAAAAA'), S.emptyEdit());
  assert.equal(broken.exact, false); assert.equal(broken.edit.light.exposure, e.light.exposure);
  assert.equal(X.xmpToEdit('<html></html>', S.emptyEdit()), null);
});

test('a style or a camera start kept before process 5 is laid in today\'s numbers; one kept since is as it is', async () => {
  const old = { id: 'st-old', name: 'Old', created: 1, from: 'mine', groups: ['light', 'sharpen', 'noise'], amount: true,
    edit: { light: { contrast: 20, highlights: -50, shadows: 50 }, detail: { sharpen: { amount: 40, radius: 1 }, noise: { starfish: 20 } } } };
  assert.deepEqual(ST.partOf(old), { light: { contrast: 20, highlights: -41, shadows: 35 }, detail: { sharpen: { amount: 35, radius: 1 }, noise: { starfish: 25 } } },
    'Highlights and Shadows as far as they reached, Sharpening 40 of 300 as 35 of 100, Noise read as where a photo started');
  assert.equal(ST.partOf({ ...old, p: 5 }), old.edit); assert.equal(ST.fromEdit(S.emptyEdit(), 'x').p, 5, 'a style kept today says its process');
  O.adopt(S.emptyDoc('p-9', S.emptyEdit()), {});
  assert.ok(ST.applyStyle(old)); assert.equal(O.current().edit.detail.sharpen.amount, 35, 'nothing moves where the old style was at its start'); assert.equal(O.current().edit.light.highlights, -41);
  const { moved } = await import('../frontend/photos/app/starts.js');
  assert.deepEqual(moved({ values: { Sharpening: 40, Highlights: -50, Contrast: 10, Cube: 80 }, profile: '', curve: null, cube: '' }).values, { Sharpening: 35, Highlights: -41, Contrast: 10, Cube: 80 });
  const kept = { values: { Sharpening: 40 }, profile: '', curve: null, cube: '', p: 5 };
  assert.equal(moved(kept), kept, 'a start kept under process 5 is read as it is');
});
