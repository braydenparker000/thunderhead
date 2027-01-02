// Today's saved edits → the edit document → today's saved edits (frontend/photos/app/doc/migrate.js, legacy.js;
// docs/design/EDITOR-ARCHITECTURE.md §2.6, gate §7.3 row 5). Every record shape session.js has written (v absent, v 2,
// push 0/1, start0, noise0 or none, masks of each kind, brush strokes, spots, versions, 60 steps, a JPEG's), invented
// here as session.js `record()` writes them: migrated, it is a valid document (no repair needed); given back through the
// legacy adapter, session.js `open` makes exactly the same photo of it (values, white balance, look, crop, curve, LUT,
// masks, spots, quirks, history and versions: so the frame drawn is the same bytes); and a record in today's shape comes
// back as the same text, so even its kept picture's mark (kept-view.js `stampOf`) holds. Migration is idempotent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC, ZERO, legacyView, record, state } from './helpers/doc.mjs';

const { fromLegacy, stateOf } = await import(`${DOC}migrate.js`);
const { toLegacy, ORDER } = await import(`${DOC}legacy.js`);
const { validate } = await import(`${DOC}schema.js`);
const { LATEST } = await import(`${DOC}process.js`);

const NOW = 1_764_000_000_000;
const linear = { kind: 'Linear', n: 1, vals: { Exposure: -0.6, Highlights: -20, Feather: 70 }, invert: false, a: [0.5, 0.1, 0.5, 0.45], pick: null };
const radial = { kind: 'Radial', n: 1, vals: { Exposure: 0.4, Temp: 12, Tint: -6, Clarity: 15 }, invert: true, a: [0.48, 0.33, 0.2, 0.16], pick: null };
const color = { kind: 'Color', n: 1, vals: { Saturation: -40, Hue: 10, Range: 45 }, invert: false, a: null, pick: [0.12, -0.04] };
const luma = { kind: 'Luminance', n: 1, vals: { Shadows: 30, Amount: 60 }, invert: false, a: null, pick: [0.22] };
const brush = { kind: 'Brush', n: 1, vals: { Exposure: 0.3, Sharpness: 25, Dehaze: -10 }, invert: false, a: null, pick: null,
  strokes: [{ id: 176400000000001, r: 0.03, feather: 0.5, flow: 0.6, erase: false, pts: [0.31, 0.42, 0.33, 0.43, 0.36, 0.45] }, { id: 176400000000102, r: 0.02, feather: 0.4, flow: 1, erase: true, pts: [0.34, 0.44] }] };
const brush2 = { ...brush, n: 2, vals: { Whites: 10 }, strokes: [] };
const spots = [{ x: 0.3, y: 0.41, r: 0.012, sx: 0.33, sy: 0.4, tool: 'Heal', feather: 0.5, opacity: 1 }, { x: 0.7, y: 0.2, r: 0.02, sx: 0.66, sy: 0.25, tool: 'Remove', feather: 0.3, opacity: 0.8 }];
const geo = { quarter: 1, flipH: false, flipV: true, angle: -1.25, vertical: 8, horizontal: 0, scale: 0, rect: { x: 0.05, y: 0.1, w: 0.9, h: 0.8 }, aspect: '3:2', portrait: false };
const curve = { RGB: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]], Luma: [[0, 0.05], [1, 0.95]] };
const edited = state({ Exposure: 0.35, Contrast: 12, Highlights: -2, Shadows: 1, Blacks: -9, Temp: 5450, Tint: 4, Vibrance: 15, 'Mix Red Hue': -6, 'Mix Blue Sat': -20, 'Grade Shadows Hue': 210, 'Grade Shadows Sat': 18, Blending: 70, Chrome: 60, Noise: 12, Defringe: 30, 'Grain size': 45, Grain: 9, Amount: 120, Cube: 80 },
  { wb: 'Custom', profile: 'classic-chrome', geo, curve, cube: 'c-mx81k2', masks: [linear, radial, color, luma, brush, brush2], spots });
const steps = (n) => Array.from({ length: n }, (_, i) => ({ name: i ? 'Exposure' : 'Imported', val: i ? `+${(i / 100).toFixed(2)}` : 'RAF', st: state({ Exposure: i / 100, Noise: 12 }) }));

/** Every record shape, invented as session.js wrote it. `exact`: today's shape, so it comes back as the same text. */
const FIXTURES = {
  'v2, everything set': { r: record(edited, { noise0: 12, steps: [{ name: 'Imported', val: 'RAF', st: state({ Noise: 12 }) }, { name: 'Exposure', val: '+0.35', st: { ...edited, values: { ...edited.values, Cube: 80 } } }], at: 1 }), exact: false },
  'v2 plain, exact': { r: record(state({ Exposure: -0.5, Temp: 6100, Tint: -3, Noise: 20 }, { wb: 'Daylight', profile: 'velvia', geo, spots }), { noise0: 20 }), exact: true },
  'v2 masks, exact': { r: record(state({ Noise: 0 }, { masks: [{ ...linear, vals: { Exposure: -0.6, Highlights: -20 } }, { ...radial }, { ...color, vals: { Saturation: -40 } }, { ...brush }] }), { noise0: 0 }), exact: true },
  'v absent, Custom (Tint kept relative to the shot)': { r: (() => { const x = record(state({ Temp: 5200, Tint: 3, Noise: 8 }, { wb: 'Custom' }), { noise0: 8 }); delete x.v; return x; })(), exact: true },
  'push 0 with a history (brightness from the DR setting)': { r: record(state({ Exposure: 0.2 }), { push: 0, steps: steps(3), at: 2 }), exact: true },
  'push 0 without a history': { r: record(state({ Exposure: 0.2 }), { push: 0, steps: [{ name: 'Imported', val: 'RAF', st: state() }], at: 0 }), exact: false },
  'start0 (camera and lens start)': { r: record(state({ Distortion: 40, Vignetting: 30, Sharpening: 60 }), { start0: { Distortion: 40, Vignetting: 30, Sharpening: 60, 'Mix Red Hue': 0, Cube: 100 } }), exact: true },
  'no noise0 and no Noise (oldest)': { r: (() => { const x = { Exposure: 0.4, Contrast: 10, wb: 'As shot', profile: '', geo: null, curve: null, cube: '', masks: [], spots: [] }; return x; })(), exact: false },
  // (a record of process 2, as every one session.js wrote: Noise 15 from a start of 0 left three tenths of the grain, which is 70 of today's Noise, whose start is 25)
  'Noise without noise0': { r: { Exposure: 0.1, Noise: 15, wb: 'Auto', Temp: 4800, Tint: 2, profile: 'astia', masks: [luma] }, moved: { Noise: 70, noise0: 25 }, exact: false },
  'versions': { r: record(state({ Exposure: 0.3 }), { versions: [{ name: 'Version 1', st: state({ Saturation: -100 }) }, { name: 'Black and white', st: state({ Saturation: -100, Contrast: 20 }, { profile: 'acros' }) }] }), exact: true },
  '60 steps': { r: record(state({ Exposure: 0.59, Noise: 12 }), { noise0: 12, steps: steps(60), at: 59 }), exact: true },
  '60 steps, undone to 17': { r: record(state({ Exposure: 0.17, Noise: 12 }), { noise0: 12, steps: steps(60), at: 17 }), exact: true },
  'a JPEG': { r: record(state({ Exposure: -0.2 }, {}, 'jpeg'), { steps: [{ name: 'Imported', val: 'JPEG', st: state({}, {}, 'jpeg') }, { name: 'Exposure', val: '−0.20', st: state({ Exposure: -0.2 }, {}, 'jpeg') }] }), kind: 'jpeg', exact: true },
  'no steps, edited (history made up as past.js does)': { r: { ...state({ Exposure: 1 }).values, wb: 'As shot', profile: '', v: 2, p: LATEST, push: 1, noise0: 0 }, exact: false },
  'odd keys and names': { r: { ...record(state({ Exposure: 1, Temp: 5000 }, { wb: 'Moonlight', curve: { RGB: [[0, 0], [1, 1]], Luma: null } })), Bogus: 3, Exposure: 1 }, exact: false },
};

for (const [name, f] of Object.entries(FIXTURES)) {
  test(`migration: ${name}`, () => {
    const kind = f.kind || 'raf', m = fromLegacy(f.r, kind, { photo: 'p-test01', now: NOW });
    assert.ok(m, 'a document');
    const v = validate(structuredClone(m.doc), kind);
    assert.ok(v.ok); assert.deepEqual(v.errors, [], 'nothing to repair');
    const back = toLegacy(m.doc, m.histories);
    assert.deepEqual(legacyView(back, kind), legacyView({ ...f.r, ...(f.moved || {}) }, kind), 'session.js opens the same photo from it (a record of an older process: at today\'s numbers for it)');
    if (f.exact) assert.equal(JSON.stringify(back), JSON.stringify(f.r), 'the same text (so kept-view.js stampOf, a mark of it, is the same)');
    assert.deepEqual(fromLegacy(f.r, kind, { photo: 'p-test01', now: NOW }), m, 'the same document again');
    const again = fromLegacy(back, kind, { photo: 'p-test01', now: NOW });
    assert.deepEqual(again.doc.variants.map((x) => x.edit), m.doc.variants.map((x) => x.edit), 'migrating what it gives back changes no edit');
  });
}

test('the quirks session.js resolves at open are kept as the photo\'s; the edit moves to the one process, its values kept', () => {
  const m = (r, kind = 'raf') => fromLegacy(r, kind, { photo: 'p', now: NOW }).doc.variants[0].edit;
  assert.deepEqual(m(FIXTURES['v absent, Custom (Tint kept relative to the shot)'].r).process, { v: 5, compat: { push: 'raf', tintRelative: true } });
  assert.deepEqual(m(FIXTURES['push 0 with a history (brightness from the DR setting)'].r).process.compat, { push: 'dr' });
  assert.deepEqual(m(FIXTURES['push 0 without a history'].r).process.compat, { push: 'raf' });
  assert.deepEqual(m(FIXTURES['no noise0 and no Noise (oldest)'].r).process.compat, { push: 'raf', noiseByIso: true });
  const e = m(FIXTURES['v2, everything set'].r);
  assert.equal(e.light.exposure, 0.35); assert.equal(e.wb.temp, 5450); assert.deepEqual(e.wb, { mode: 'custom', temp: 5450, tint: 4 });
  assert.equal(e.detail.noise.luma, 12); assert.equal(e.detail.noise.starfish, 12); assert.equal(e.optics.defringe.amount, 30);
  assert.deepEqual(e.color.mixer.red, { h: -6, s: 0, l: 0 }); assert.deepEqual(e.color.grading.shadows, { h: 210, s: 18, l: 0 });
  assert.deepEqual(e.look, { profile: 'classic-chrome', amount: 120, lut: { id: 'c-mx81k2', amount: 80 } });
  assert.deepEqual(e.curves, { rgb: curve.RGB, luma: curve.Luma });
  assert.deepEqual(e.geometry, geo);
  assert.deepEqual(e.layers.map((l) => [l.name, l.mask.items[0].kind]), [['Linear gradient', 'linear'], ['Radial gradient', 'radial'], ['Color', 'color'], ['Brightness', 'luma'], ['Brush', 'brush'], ['Brush 2', 'brush']]);
  assert.deepEqual(e.layers[0].mask.items[0], { id: 'I1', kind: 'linear', op: 'add', invert: false, amount: 100, a: linear.a, feather: 70, range: 30 });
  assert.deepEqual(e.layers[1].adjust, { exposure: 0.4, temp: 12, tint: -6, clarity: 15 });
  assert.deepEqual(e.layers[4].mask.items[0].strokes, brush.strokes);
  assert.deepEqual(e.retouch, spots);
  assert.equal(m(FIXTURES['a JPEG'].r, 'jpeg').detail.sharpen.amount, 0);
  const s = fromLegacy(FIXTURES['start0 (camera and lens start)'].r, 'raf', { photo: 'p', now: NOW }).doc.variants[0].edit.start;
  assert.deepEqual(s, { values: { 'optics.distortion': 40, 'optics.vignetting': 30, 'detail.sharpen.amount': 60, 'color.mixer.red.h': 0, 'look.lut.amount': 100 }, noise: 0 });
});

test('history, versions and what has no place', () => {
  const sixty = fromLegacy(FIXTURES['60 steps, undone to 17'].r, 'raf', { photo: 'p', now: NOW });
  const h = sixty.histories.v1;
  assert.equal(h.ops.length, 59); assert.equal(h.at, 17); assert.deepEqual(h.legacy, { name: 'Imported', val: 'RAF' });
  assert.equal(h.ops[16].label, 'Exposure +0.17'); assert.ok(h.ops.every((o) => o.k === 'replace'));
  const made = fromLegacy(FIXTURES['no steps, edited (history made up as past.js does)'].r, 'raf', { photo: 'p', now: NOW }).histories.v1;
  assert.deepEqual(made.ops.map((o) => o.label), ['Earlier edits']);
  const vs = fromLegacy(FIXTURES.versions.r, 'raf', { photo: 'p', now: NOW });
  assert.deepEqual(vs.doc.variants.map((v) => [v.id, v.name, v.origin]), [['v1', 'Main', 'import'], ['v2', 'Version 1', 'legacy-version'], ['v3', 'Black and white', 'legacy-version']]);
  assert.deepEqual(vs.histories.v3.ops.map((o) => o.label), ['Made from version']);
  const odd = fromLegacy(FIXTURES['odd keys and names'].r, 'raf', { photo: 'p', now: NOW }).doc;
  assert.deepEqual(odd.legacy.dropped, ['Bogus', 'wb:Moonlight']);
  assert.equal(odd.legacy.from, 'edits-v2');
  assert.equal(fromLegacy(FIXTURES['no noise0 and no Noise (oldest)'].r, 'raf', { photo: 'p', now: NOW }).doc.legacy.from, 'edits-v1');
  assert.equal(fromLegacy({}, 'raf'), null); assert.equal(fromLegacy(undefined, 'raf'), null);
});

test('the document\'s legacy names are values.js ZERO, in its order; stateOf reads a record as session.js does', () => {
  assert.deepEqual(ORDER, Object.keys(ZERO));
  assert.deepEqual(stateOf({ Exposure: 'x', Contrast: 5, wb: 0, geo: 'no', p: LATEST }, 'raf'), { ...state({ Contrast: 5 }), cube: '' });
  // a record that names no process is of process 2, where Sharpening started at 40 and Noise at 0 (moved to today's 35 and 25 with the rest: process.js `toLatest`)
  assert.deepEqual(stateOf({ Exposure: 'x', Contrast: 5, wb: 0, geo: 'no' }, 'raf'), { ...state({ Contrast: 5, Sharpening: 40, Noise: 0 }), cube: '' });
  const plain = fromLegacy({ Exposure: 0.2, noise0: 0, Noise: 0, Sharpening: 40, v: 2 }, 'raf', { photo: 'p', now: NOW }).doc.variants[0].edit;
  assert.deepEqual([plain.detail.sharpen.amount, plain.detail.noise.starfish, plain.detail.noise.luma, plain.start.noise], [35, 25, 25, 25], 'a process-2 record at its starts opens at today\'s starts');
  assert.equal(plain.process.compat.noiseByIso, true, 'its Noise, never moved, takes the exact start for its ISO when the photo opens');
  const high = fromLegacy({ noise0: 40, Noise: 40, v: 2 }, 'raf', { photo: 'p', now: NOW }).doc.variants[0].edit, moved = fromLegacy({ noise0: 40, Noise: 65, v: 2 }, 'raf', { photo: 'p', now: NOW }).doc.variants[0].edit;
  assert.deepEqual([high.detail.noise.starfish, high.start.noise, moved.detail.noise.starfish, moved.process.compat.noiseByIso], [50, 50, 100, undefined], 'ISO 1600 to 6400 started at 40: read as 3200; 25 past the start left no grain, which is 100');
});

test('an edit of an older process opens as the one process: every value kept, those process 3, 4 and 5 rescaled at their nearest', async () => {
  const { validateEdit, emptyEdit } = await import(`${DOC}schema.js`), PR = await import(`${DOC}process.js`), { setAt, getAt } = await import(`${DOC}paths.js`);
  const set = (e, o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), e);
  const old = { 'light.contrast': 100, 'light.exposure': 0.5, 'detail.sharpen.radius': 2, 'color.mixer.red.h': 100, 'color.mixer.red.l': -25, 'color.mixer.red.s': 40, 'color.grading.global.s': 50,
    'detail.noise.luma': 20, 'detail.noise.starfish': 35, 'detail.sharpen.masking': 40, 'light.highlights': -60, 'light.shadows': 100 };
  const e2 = set({ ...emptyEdit(), process: { v: 2, compat: { push: 'raf' } } }, old), r = validateEdit(e2);
  assert.deepEqual(r.errors, [], 'moving up is not an error (an XMP th:Doc of process 2 still reads exactly)');
  // (Noise: Luminance's 20 became Starfish's dial at process 3; with no start kept it is read as at its start, an ISO of 800, which is 25 of process 5's Noise, and Luminance goes with it)
  const want = { 'light.contrast': 74, 'detail.sharpen.radius': 2.6, 'color.mixer.red.h': 67, 'color.mixer.red.l': -15, 'color.grading.global.s': 45, 'detail.noise.starfish': 25, 'detail.noise.luma': 25, 'detail.sharpen.masking': 0, 'light.highlights': -47, 'light.shadows': 60 };
  for (const [p, v] of Object.entries(old)) assert.equal(getAt(r.edit, p), p in want ? want[p] : v, p);
  assert.deepEqual(r.edit.process, { v: 5, compat: { push: 'raf' } }, 'its quirks kept');
  // process 3 → the latest keeps v3 controls untouched and rescales only Shadows and Highlights (process 4's wider ends, then process 5's hinge)
  const e3 = set({ ...emptyEdit(), process: { v: 3, compat: { push: 'raf' } } }, old), r3 = validateEdit(e3);
  assert.deepEqual(r3.errors, []);
  assert.equal(getAt(r3.edit, 'light.contrast'), 100, 'v3 contrast stays 100');
  assert.equal(getAt(r3.edit, 'detail.noise.starfish'), 34, 'v3 Starfish strength 35, read as at its start (ISO 1350), is 34 of process 5\'s Noise');
  assert.equal(getAt(set({ ...emptyEdit(), process: { v: 4 } }, { 'detail.sharpen.amount': 40 }) && validateEdit(set({ ...emptyEdit(), process: { v: 4 } }, { 'detail.sharpen.amount': 40 })).edit, 'detail.sharpen.amount'), 35, 'Sharpening 40, where a photo started, is 35');
  assert.deepEqual([0, 20, 40, 100, 150, 300].map((v) => PR.rescaled('detail.sharpen.amount', v, 4)), [0, 18, 35, 47, 57, 86], 'Sharpening 0 to 300 as 0 to 100: the same strength in the picture');
  assert.equal(getAt(validateEdit(set({ ...emptyEdit(), process: { v: 4 } }, { 'detail.sharpen.amount': 300 })).edit, 'detail.sharpen.amount'), 86, 'moved up before it is held to the new range (300 is not cut to 100 first)');
  assert.equal(getAt(r3.edit, 'detail.sharpen.masking'), 40, 'v3 masking preserved');
  assert.equal(getAt(r3.edit, 'light.shadows'), 60, 'v3 Shadows +100 is +81 of process 4 and +60 of process 5 (+2.0 EV three stops under grey)');
  assert.equal(getAt(r3.edit, 'light.highlights'), -47, 'v3 Highlights -60 is -59 of process 4 and -47 of process 5');
  assert.deepEqual(validateEdit(r.edit).edit, r.edit, 'once moved it stays: an edit of the latest process is read as it is');
  assert.deepEqual(validateEdit(set(emptyEdit(), old)).edit, validateEdit(set(emptyEdit(), old)).edit);
  assert.equal(getAt(validateEdit(set(emptyEdit(), old)).edit, 'light.contrast'), 100, 'an edit of the latest process is never rescaled');
  assert.equal(getAt(validateEdit(set(emptyEdit(), old)).edit, 'light.shadows'), 100, 'an edit of the latest process is never rescaled');
  assert.ok(validateEdit({ ...emptyEdit(), process: { v: 9 } }).errors.some((x) => x.startsWith('process.v: 9')), 'a process no build made is an error, the latest used');
  // the rescaling's ends and its middle (the engine's maths, graph/params.js, deconv.js and wgsl.js, inverted)
  assert.equal(PR.rescaled('light.contrast', -100), -74); assert.equal(PR.rescaled('light.contrast', 10), 10);
  assert.equal(PR.rescaled('detail.sharpen.radius', 3), 3); assert.equal(PR.rescaled('detail.sharpen.radius', 0.7), 0.7);
  assert.equal(PR.rescaled('color.grading.shadows.s', 100), 77); assert.equal(PR.rescaled('color.grading.shadows.h', 200), 200);
  assert.equal(PR.rescaled('light.shadows', 50, 3), 35); assert.equal(PR.rescaled('light.shadows', 100, 3), 60);
  assert.equal(PR.rescaled('light.highlights', -50, 3), -41); assert.equal(PR.rescaled('light.highlights', -100, 3), -66);
  // process 4 → 5 alone: the number that moves white, or an area three stops under grey, as far as it did; the old ends leave room past them
  assert.deepEqual([-100, -50, 0, 50, 100].map((v) => PR.rescaled('light.highlights', v, 4)), [-82, -41, 0, 53, 100]);
  assert.deepEqual([-100, -50, 0, 50, 100].map((v) => PR.rescaled('light.shadows', v, 4)), [-91, -45, 0, 35, 82]);
  assert.equal(PR.rescaled('light.contrast', 100, 4), 100, 'nothing else moved');
  // a history: its base and ops while the edit was older moved; after an op that made it the latest process, left as they are
  const base = { ...emptyEdit(), process: { v: 2 } }, up = { ...validateEdit(set(base, { 'light.contrast': 100 })).edit };
  const h = PR.historyToLatest({ base, at: 3, checkpoints: {}, ops: [
    { k: 'set', p: 'light.contrast', v: 100, was: 0, t: 1, label: 'Contrast' },
    { k: 'replace', edit: { ...set(base, { 'light.contrast': 100 }), process: { v: 5 } }, was: set(base, { 'light.contrast': 100 }), t: 2, label: 'Process: 11 Dec 2026' },
    { k: 'set', p: 'light.contrast', v: 90, was: 100, t: 3, label: 'Contrast' }] });
  assert.equal(h.base.process.v, 5); assert.deepEqual([h.ops[0].v, h.ops[0].was], [74, 0]);
  assert.equal(h.ops[1].was.light.contrast, 74); assert.equal(h.ops[1].edit.light.contrast, 100, 'the owner\'s own move to the latest kept');
  assert.deepEqual([h.ops[2].v, h.ops[2].was], [90, 100]);
  assert.equal(up.light.contrast, 74);
  const same = { base: emptyEdit(), at: 0, ops: [], checkpoints: {} };
  assert.equal(PR.historyToLatest(same), same, 'a history of the latest process is itself');
});

test('a history of process 4: its Sharpening and Noise steps replay to the edit the one process reads at every step', async () => {
  const { emptyEdit } = await import(`${DOC}schema.js`), PR = await import(`${DOC}process.js`), { setAt } = await import(`${DOC}paths.js`), H = await import(`${DOC}history.js`);
  const set = (e, o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), e);
  const base = { ...set(emptyEdit(), { 'detail.noise.starfish': 20, 'detail.noise.luma': 20, 'detail.sharpen.amount': 40 }), process: { v: 4 }, start: { values: { 'detail.noise.luma': 12 }, noise: 20 } };
  const ops = [
    { k: 'set', p: 'detail.sharpen.amount', v: 150, was: 40, t: 1, label: 'Sharpening' },
    { k: 'set', p: 'detail.noise.starfish', v: 45, was: 20, t: 2, label: 'Noise' },
    { k: 'set', p: 'light.exposure', v: 0.5, was: 0, t: 3, label: 'Exposure' },
    { k: 'set', p: 'detail.noise.starfish', v: 20, was: 45, t: 4, label: 'Noise' }];
  const raws = ops.reduce((list, o) => [...list, setAt(list.at(-1), o.p, o.v)], [base]);
  const h = PR.historyToLatest({ base, at: ops.length, checkpoints: { 2: raws[2] }, ops });
  assert.deepEqual([h.base.detail.sharpen.amount, h.base.detail.noise.starfish, h.base.detail.noise.luma, h.base.start.noise, h.base.process], [35, 25, 25, 25, { v: 5, compat: { noiseByIso: true } }],
    'where the photo started: today\'s starts, and its Noise, never moved, waits for its exact ISO');
  assert.deepEqual(h.base.start.values, { 'detail.noise.starfish': 15 }, 'a camera\'s own start for Noise (12 against 20: more of the grain kept, 85 % of it) on today\'s scale, under the control that draws');
  assert.deepEqual([h.ops[0].k, h.ops[0].v, h.ops[0].was], ['set', 57, 35], 'Sharpening 150 of 300 is 57 of 100');
  assert.deepEqual([h.ops[1].k, h.ops[1].label, h.ops[1].edit.detail.noise.starfish, h.ops[1].was.detail.noise.starfish], ['replace', 'Noise', 100, 25], 'Noise 25 past its start left no grain: 100');
  assert.deepEqual([h.ops[2].k, h.ops[2].v], ['set', 0.5]);
  for (let i = 0; i <= ops.length; i++) assert.deepEqual(H.editAt(h, i), PR.toLatest(raws[i]), `step ${i} replays to what the one process reads`);
  assert.deepEqual(h.checkpoints[2], PR.toLatest(raws[2]));
  assert.equal(H.editAt(h, 3).process.compat, undefined, 'a Noise the owner moved is not put back to its start when the photo opens');
  assert.equal(H.editAt(h, 4).process.compat.noiseByIso, true, 'set back to its start, it takes the exact one again');
});
