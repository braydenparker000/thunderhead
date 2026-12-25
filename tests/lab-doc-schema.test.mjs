// The edit document's catalogue, shape and validator (frontend/photos/app/doc/controls.js, schema.js, paths.js,
// process.js, groups.js; docs/design/EDITOR-ARCHITECTURE.md §2.2, §2.7, §2.8): every control declared once with a sane
// range and start, the empty edit built from them, the engine's own numbers where the document copies them, the
// validator repairing what it can (saying why) and refusing what it cannot, never touching what it was given, and the
// freeze sharing what did not change. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC, STILL as LEGACY_STILL, ZERO } from './helpers/doc.mjs';

const C = await import(`${DOC}controls.js`);
const S = await import(`${DOC}schema.js`);
const P = await import(`${DOC}paths.js`);
const G = await import(`${DOC}groups.js`);
const PR = await import(`${DOC}process.js`);
const { toState, ORDER } = await import(`${DOC}legacy.js`);
const grade = await import('../frontend/lab/engine/grade.js');
const crop = await import('../frontend/lab/engine/crop.js');
const mend = await import('../frontend/lab/engine/mend.js');

test('every control: one id, a path the empty edit has, a start inside its range, a group, a tab and a label', () => {
  const all = [...C.CONTROLS, ...C.LOCAL, ...C.LAYER, ...C.ITEM, ...C.RANGE], ids = all.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const e = S.emptyEdit();
  for (const d of C.CONTROLS) {
    assert.ok(d.label && d.tab && d.section && G.group(d.group), `${d.id}: label, tab, section, group`);
    assert.ok(C.TABS.includes(d.tab) || d.tab === 'info', `${d.id}: a tab of §4.2`);
    if (d.type === 'range') { assert.ok(d.min < d.max && d.def >= d.min && d.def <= d.max, `${d.id}: start in range`); assert.ok(d.step > 0 && d.fine > 0 && d.fine <= d.step, `${d.id}: steps`); }
    if (d.type === 'choice') assert.ok(d.options.includes(d.def), `${d.id}: start is a choice`);
    if (!/^(levels|color\.skin|look\.lut)\./.test(d.path) && d.path !== 'geometry.keystoneAspect' && d.path !== 'process.v') assert.notEqual(P.getAt(e, d.path), undefined, `${d.id}: in the empty edit`);
    assert.equal(G.groupOf(d.path), d.group, `${d.id}: its group holds its path`);
    assert.equal(C.controlAt(d.path), d, `${d.id}: found by its path`);
    assert.equal(typeof d.format(d.def), 'string');
  }
  for (const d of [...C.LOCAL, ...C.LAYER, ...C.ITEM]) assert.equal(d.group, 'layers');
  assert.equal(C.controlAt('layers.L3.adjust.temp').id, 'layer.temp');
  assert.equal(C.controlAt('layers.L3.adjust.grade.h').id, 'layer.grade.h');
  assert.equal(C.controlAt('layers.L3.mask.items.I1.feather').id, 'item.feather');
  assert.equal(C.controlAt('layers.L3.opacity').id, 'layer.opacity');
  assert.equal(C.controlAt('color.ranges.r2.width').id, 'range.width');
  assert.equal(C.control('light.exposure').format(0.8), '+0.80');
  assert.equal(C.control('light.exposure').format(-1.25), '−1.25');
  assert.equal(C.control('wb.temp').format(5450), '5,450');
  assert.equal(C.control('detail.sharpen.radius').format(1), '1.0');
  assert.equal(C.control('light.contrast').format(12), '+12');
  // a layer has these too (§2.2 LocalAdjust)
  assert.deepEqual(C.LOCAL.map((d) => d.path.slice(7)).sort(), ['blacks', 'clarity', 'contrast', 'dehaze', 'exposure', 'grade.h', 'grade.s', 'highlights', 'hue', 'noise', 'saturation', 'sharpness', 'shadows', 'temp', 'texture', 'tint', 'vibrance', 'whites'].sort());
  assert.deepEqual(C.CONTROLS.filter((d) => d.local).map((d) => d.id), ['wb.temp', 'wb.tint', 'light.exposure', 'light.contrast', 'light.highlights', 'light.shadows', 'light.whites', 'light.blacks', 'presence.texture', 'presence.clarity', 'presence.dehaze', 'presence.vibrance', 'presence.saturation']);
});

test('the document\'s copies of the engine\'s and the editor\'s numbers are theirs', () => {
  assert.deepEqual(C.COLOURS, grade.COLOURS); assert.deepEqual(C.ZONES, grade.ZONES);
  assert.deepEqual({ ...S.NONE }, crop.NONE);
  assert.equal(S.LIMITS.retouch, mend.SPOTS);
  // every value today's record holds has its control, and each starts where values.js ZERO starts it (Temp: the shot's, filled at open)
  for (const name of Object.keys(ZERO)) assert.ok(C.legacyControl(name) || ['Noise', 'Defringe', 'Temp', 'Tint'].includes(name), name);
  const v = toState(S.emptyEdit()).values;
  for (const k of ORDER) if (k !== 'Temp') assert.equal(v[k], ZERO[k], k);
  const j = toState(S.emptyEdit('jpeg')).values;
  for (const [k, x] of Object.entries(LEGACY_STILL)) assert.equal(j[k], x, `a JPEG's ${k}`);
  assert.equal(PR.LATEST, 5); assert.equal(PR.label(5), '11 Dec 2026'); assert.ok(PR.known(5) && !PR.known(4) && !PR.known(3) && !PR.known(2) && PR.older(4) && PR.older(3) && PR.older(2) && PR.older(1) && !PR.older(5));
});

test('the empty edit is valid as it is; a document of it too', () => {
  for (const kind of ['raf', 'jpeg', 'stack']) assert.deepEqual(S.validateEdit(S.emptyEdit(kind), kind).errors, [], kind);
  const d = S.emptyDoc('p-1', S.emptyEdit(), 5);
  assert.deepEqual(S.validate(d), { ok: true, doc: d, errors: [] });
  assert.equal(S.emptyEdit('raf', { at: { 'detail.noise.starfish': 75, 'optics.profile': false, 'levels.gamma': 1.2 } }).levels.gamma, 1.2);
});

test('the validator repairs what it can, says why, and never changes what it was given', () => {
  const e = S.emptyEdit();
  const bad = structuredClone({ ...e, light: { ...e.light, exposure: 9, contrast: 'x' }, wb: { mode: 'moonlight', temp: 5000, tint: 0 }, process: { v: 7 }, curves: { rgb: [[0, 0], [2, 1]] },
    layers: [{ id: 'L1', name: 'A', on: true, opacity: 100, mask: { items: [{ id: 'I1', kind: 'radial', op: 'xor', invert: false, amount: 100, feather: 140 }, { id: 'I2', kind: 'subject', op: 'add', invert: false, amount: 50 }], invert: false, feather: 0, density: 100 }, adjust: { exposure: 7, temp: 3 } },
      { id: 'L1', name: 'B', on: 'yes', opacity: 50, mask: { items: [] }, adjust: {} }, 'junk'],
    retouch: [{ x: 0.1, y: 0.1, r: 0.01, sx: 0.2, sy: 0.2, tool: 'Smudge', feather: 0.5, opacity: 1 }], future: { kept: true } });
  const given = structuredClone(bad), r = S.validateEdit(Object.freeze(bad));
  assert.deepEqual(bad, given, 'what it was given is untouched');
  assert.equal(r.edit.light.exposure, 5); assert.equal(r.edit.light.contrast, 0);
  assert.equal(r.edit.wb.mode, 'custom'); assert.equal(r.edit.process.v, 5); assert.equal(r.edit.curves, null);
  assert.equal(r.edit.layers.length, 2);
  assert.deepEqual(r.edit.layers[0].mask.items.map((m) => [m.id, m.op, m.feather]), [['I1', 'add', 100]], 'an AI item without its raster is left out');
  assert.equal(r.edit.layers[0].adjust.exposure, 4);
  assert.notEqual(r.edit.layers[1].id, 'L1'); assert.equal(r.edit.layers[1].on, true);
  assert.deepEqual(r.edit.retouch, []);
  assert.deepEqual(r.edit.future, { kept: true }, 'what it does not know is kept');
  for (const why of ['light.exposure: 9 held to 5', 'light.contrast: not a number', "wb.mode: 'moonlight' unknown", 'process.v', 'curves: not of its shape', "op: 'xor' unknown", 'feather: 140 held to 100', 'adjust.exposure: 7 held to 4', 'layers.1.id', 'layers.2: not of its shape', 'retouch.0: not of its shape'])
    assert.ok(r.errors.some((x) => x.includes(why)), why);
  // under "As shot" the numbers are the photo's, filled at open: never held to the slider
  assert.deepEqual(S.validateEdit({ ...e, wb: { mode: 'shot', temp: 0, tint: 0 } }).errors, []);
  // limits
  const many = { ...e, layers: Array.from({ length: 20 }, (_, i) => ({ ...S.emptyLayer(`L${i}`), mask: { items: Array.from({ length: 10 }, (_, k) => ({ id: `I${k}`, kind: 'brush', op: 'add', invert: false, amount: 100, strokes: [] })), invert: false, feather: 0, density: 100 } })) };
  const m = S.validateEdit(many).edit;
  assert.equal(m.layers.length, 16); assert.equal(m.layers.flatMap((l) => l.mask.items).length, 8, '8 brush items in all');
});

test('a document: refused when it cannot be one, repaired otherwise', () => {
  assert.equal(S.validate(null).ok, false); assert.equal(S.validate({ schema: 1, variants: [] }).ok, false);
  assert.equal(S.validate({ schema: 2, photo: 'p', variants: [] }).ok, false);
  assert.equal(S.validate({ schema: 1, photo: 'p', current: 'v1', variants: [{ id: 'v1' }] }).ok, false);
  const d = S.emptyDoc('p', S.emptyEdit(), 1);
  const r = S.validate({ ...d, current: 'v9', variants: [...d.variants, { ...d.variants[0] }, { ...d.variants[0], id: 'v2', origin: 'zz', snapshots: [{ id: 's1', name: 'x', edit: { light: { exposure: 1 } } }] }] });
  assert.ok(r.ok); assert.equal(r.doc.current, 'v1'); assert.deepEqual(r.doc.variants.map((v) => v.id), ['v1', 'v2']); assert.equal(r.doc.variants[1].origin, 'copy');
  assert.equal(r.doc.variants[1].snapshots[0].edit.light.exposure, 1); assert.equal(r.doc.variants[1].snapshots[0].edit.light.contrast, 0);
});

test('paths: by id inside lists, copy on write, nulls made from their shell; freeze shares what did not change', () => {
  const e = { ...S.emptyEdit(), layers: [{ ...S.emptyLayer('L3'), mask: { items: [{ id: 'I1', kind: 'linear', op: 'add', invert: false, amount: 100 }], invert: false, feather: 0, density: 100 } }] };
  S.freeze(e);
  const f = P.setAt(e, 'layers.L3.mask.items.I1.amount', 40);
  assert.equal(P.getAt(f, 'layers.L3.mask.items.I1.amount'), 40); assert.equal(e.layers[0].mask.items[0].amount, 100);
  assert.equal(f.light, e.light, 'shared'); assert.notEqual(f.layers, e.layers);
  S.freeze(f); assert.ok(Object.isFrozen(f.layers[0].mask.items[0]));
  assert.throws(() => P.setAt(e, 'layers.L9.opacity', 1), /no L9/);
  const g = P.setAt(e, 'levels.gamma', 1.4, S.shell);
  assert.deepEqual(g.levels, { black: 0, white: 255, gamma: 1.4, outBlack: 0, outWhite: 255 });
  assert.equal(P.getAt(P.setAt(e, 'optics.defringe.purpleHue.1', 80), 'optics.defringe.purpleHue').join(), '30,80');
  assert.deepEqual(P.changed(e, f), ['layers']);
  assert.equal(P.hashOf({ b: 1, a: [1, { d: undefined, c: 2 }] }), P.hashOf({ a: [1, { c: 2 }], b: 1 }));
  assert.match(P.hashOf('x'), /^[0-9a-f]{16}$/);
});

test('groups: every path of the Edit but the photo\'s own is in one; pick and lay', () => {
  const e = S.emptyEdit();
  for (const k of Object.keys(e)) if (!['process', 'start', 'styles'].includes(k)) for (const p of k === 'detail' ? ['detail.sharpen', 'detail.noise'] : [k]) assert.ok(G.groupOf(p), p);
  assert.equal(G.groupOf('process.compat'), null); assert.equal(G.groupOf('process.v'), null);
  assert.deepEqual(G.DEFAULT_GROUPS, ['wb', 'light', 'presence', 'color', 'sharpen', 'noise', 'optics', 'effects', 'look']);
  const src = P.setAt(P.setAt(e, 'light.exposure', 1), 'curves', { rgb: [[0, 0.1], [1, 1]] });
  const part = G.pick(src, ['light']);
  assert.deepEqual(Object.keys(part), ['light', 'curves', 'levels']);
  const dst = P.setAt(e, 'curves', { r: [[0, 0], [1, 0.9]] });
  assert.deepEqual(G.lay(dst, part, ['light'], { whole: true }).curves, { rgb: [[0, 0.1], [1, 1]] }, 'paste: whole');
  assert.deepEqual(G.lay(dst, { light: { exposure: 2 } }, ['light']).light, { ...e.light, exposure: 2 }, 'style: leaf by leaf');
  assert.deepEqual(G.held({ detail: { noise: { luma: 1 } }, look: { amount: 3 } }), ['noise', 'look']);
});

test('process: one, the engine\'s and the document\'s the same', async () => {
  const EP = await import('../frontend/lab/engine/graph/process.js');
  assert.deepEqual(Object.keys(EP.PROCESSES).map(Number), Object.keys(PR.PROCESSES).map(Number), 'the same processes');
  assert.equal(EP.LATEST, PR.LATEST); assert.equal(EP.PROCESSES[5].label, PR.label(5));
  assert.equal(EP.processOf({ process: { v: 2 } }), 5, 'whatever an edit names, it renders as the one process');
  assert.throws(() => EP.variantOf('denoise', 2), /not known/, 'an older process has no variants left');
  assert.equal(S.emptyEdit().process.v, 5);
});

test('an edit written before Enhance was there keeps its mark, and so its kept view, tile and export', () => {
  const now = S.emptyEdit(), { enhance: _none, ...noise } = now.detail.noise, then = { ...now, detail: { ...now.detail, noise } };
  assert.equal(now.detail.noise.enhance, 0);
  assert.equal(P.markOfEdit(S.validateEdit(then).edit), P.hashOf(then), 'read back by this build, it is known by the mark the build before gave it');
  assert.notEqual(P.markOfEdit(P.setAt(now, 'detail.noise.enhance', 20)), P.markOfEdit(now), 'asked for, it counts');
  assert.notEqual(P.markOfEdit(P.setAt(now, 'light.exposure', 0.5)), P.markOfEdit(now)); assert.equal(P.markOfEdit(null), P.hashOf(null));
});
