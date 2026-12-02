// The open photo's document (frontend/lab/editor/app/doc/open.js, layers.js, bridge.js; docs/design/EDITOR-ARCHITECTURE.md
// §2.4, §2.8): what every tool calls. A control set is held to its range and is one op with a 'change' event; a drag
// is one Undo; history, goto, snapshots, variants (each with its own history), reset to the photo's start, a process
// update; layers with their items and limits, and the reference maths of how items make one mask; changes written
// through the sink once, after the burst; and the wave-1 mirror onto today's session. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC, record, state } from './helpers/doc.mjs';

const O = await import(`${DOC}open.js`);
const S = await import(`${DOC}schema.js`);
const L = await import(`${DOC}layers.js`);
const B = await import(`${DOC}bridge.js`);
const { toState, unheld } = await import(`${DOC}legacy.js`);

let t = 1_000_000;
O.useClock(() => t);
/** A fresh open document with a sink that records what it is given. */
function fresh(kind = 'raf', edit = S.emptyEdit(kind)) {
  const wrote = { docs: 0, histories: [] };
  const sink = { saveDoc: async () => { wrote.docs++; }, saveHistory: async (p, v) => { wrote.histories.push(`${p}/${v}`); }, dropHistory: async (p, v) => { wrote.histories.push(`-${p}/${v}`); } };
  O.adopt(S.emptyDoc('p-1', edit, t), {}, { kind, sink });
  const heard = [];
  O.events.addEventListener('change', (e) => heard.push(e.detail));
  return { wrote, heard };
}

test('set: held to its range, one op, an event with its path; a drag is one Undo; Redo; goto; the History list', async () => {
  const { heard, wrote } = fresh();
  assert.equal(O.set('light.exposure', 9), true);
  assert.equal(O.get('light.exposure'), 5, 'held to its range');
  assert.equal(O.set('light.exposure', 5), false, 'no change, no op');
  assert.ok(Object.isFrozen(O.current().edit.light));
  for (let i = 1; i <= 20; i++) { t += 16; O.set('light.contrast', i, { gesture: 'drag-1' }); }
  assert.deepEqual(O.history().items.map((x) => x.label), ['Exposure +5.00', 'Contrast +20']);
  assert.equal(heard.at(-1).paths[0], 'light.contrast'); assert.equal(heard.at(-1).source, 'ui');
  assert.ok(O.undo()); assert.equal(O.get('light.contrast'), 0); assert.equal(heard.at(-1).source, 'undo');
  assert.ok(O.redo()); assert.equal(O.get('light.contrast'), 20);
  assert.ok(O.goto(0)); assert.equal(O.get('light.exposure'), 0); assert.equal(O.history().at, 0); assert.equal(O.canUndo(), false); assert.equal(O.canRedo(), true);
  assert.ok(O.goto(2));
  assert.equal(O.history().base, 'Opened');
  assert.throws(() => O.set('detail.noise.method', 'magic'), /choices/);
  // levels are null until moved; read as their start; Undo gives null back
  assert.equal(O.get('levels.gamma'), 1); O.set('levels.gamma', 1.5); assert.equal(O.current().edit.levels.gamma, 1.5); O.undo(); assert.equal(O.current().edit.levels, null);
  // written once, after the burst
  assert.equal(wrote.docs, 0); await O.flush(); assert.equal(wrote.docs, 1); assert.deepEqual(wrote.histories, ['p-1/v1']);
  await O.flush(); assert.equal(wrote.docs, 1, 'nothing owed, nothing written');
});

test('white balance: Temp moved by hand is the owner\'s white, one op with its mode; batch and replace are one Undo', () => {
  fresh();
  for (let i = 0; i < 5; i++) { t += 10; O.set('wb.temp', 5000 + i * 100, { gesture: 'wb' }); }
  assert.deepEqual(O.current().edit.wb, { mode: 'custom', temp: 5400, tint: 0 });
  assert.equal(O.history().items.length, 1); O.undo(); assert.equal(O.current().edit.wb.mode, 'shot');
  O.batch([['light.exposure', 1], ['presence.clarity', 300]], 'Auto');
  assert.equal(O.get('presence.clarity'), 100); assert.equal(O.history().items.at(-1).label, 'Auto');
  O.undo(); assert.equal(O.get('light.exposure'), 0); assert.equal(O.get('presence.clarity'), 0);
  assert.equal(O.replace(O.current().edit, 'nothing'), false);
});

test('snapshots and variants: each variant its own history; switch, rename, delete; never the last one', async () => {
  const { wrote } = fresh();
  O.set('light.exposure', 1);
  const s1 = O.snapshot('Before grading');
  O.set('light.exposure', 2);
  assert.deepEqual(O.snapshots().map((x) => x.name), ['Before grading']);
  assert.ok(O.applySnapshot(s1)); assert.equal(O.get('light.exposure'), 1); assert.equal(O.history().items.at(-1).label, 'Snapshot · Before grading');
  O.undo(); assert.equal(O.get('light.exposure'), 2);
  O.editSnapshot(s1, 'Base'); assert.equal(O.snapshots()[0].name, 'Base'); O.editSnapshot(s1); assert.deepEqual(O.snapshots(), []);
  const v2 = O.newVariant(undefined, 'Black and white');
  assert.equal(O.current().variant, v2); assert.equal(O.get('light.exposure'), 2, 'a copy of the current edit');
  assert.deepEqual(O.history().items, [], 'its own history');
  O.set('presence.saturation', -100);
  assert.ok(O.switchVariant('v1')); assert.equal(O.get('presence.saturation'), 0); assert.equal(O.history().items.length, 2, 'Exposure (1 then 2: one drag) and the snapshot');
  O.renameVariant(v2, 'Mono');
  assert.deepEqual(O.variants().map((v) => [v.id, v.name, v.origin, v.current]), [['v1', 'Main', 'import', true], ['v2', 'Mono', 'copy', false]]);
  assert.ok(O.deleteVariant('v1')); assert.equal(O.current().variant, 'v2'); assert.equal(O.deleteVariant('v2'), false);
  await O.flush(); assert.ok(wrote.histories.includes('-p-1/v1'));
});

test('reset to the photo\'s start (its camera/lens start, its ISO noise, a JPEG\'s own); edited; process update', () => {
  const e = { ...S.emptyEdit('jpeg'), start: { values: { 'optics.distortion': 40 }, noise: 12 } };
  fresh('jpeg', e);
  O.set('optics.distortion', 0); O.set('detail.noise.luma', 30); O.set('detail.sharpen.amount', 50);
  assert.ok(O.edited('optics.distortion') && O.edited('detail.noise.luma') && O.edited('detail.sharpen.amount'));
  O.reset(['optics.distortion', 'detail.noise.luma', 'detail.sharpen.amount'], 'Reset Detail');
  assert.equal(O.get('optics.distortion'), 40); assert.equal(O.get('detail.noise.luma'), 12); assert.equal(O.get('detail.sharpen.amount'), 0);
  assert.equal(O.edited('light.exposure'), false);
  assert.ok(O.setProcess(1)); assert.equal(O.current().edit.process.v, 1); assert.equal(O.history().items.at(-1).label, 'Process: Before 30 Nov 2026');
});

test('layers: add, items of every kind combined, limits, settings and adjustments by path, paint, move, duplicate, remove', () => {
  fresh();
  const a = L.add('radial', { a: [0.5, 0.4, 0.2, 0.2, 0] });
  assert.equal(a.id, 'L1'); assert.equal(O.current().edit.layers[0].name, 'Radial gradient');
  assert.equal(L.addItem('L1', 'luma', { pick: [0.6], op: 'intersect' }).id, 'I2');
  assert.equal(L.addItem('L1', 'all', { op: 'subtract', amount: 30 }).id, 'I3');
  assert.throws(() => L.addItem('L1', 'subject'), /raster/);
  assert.equal(L.addItem('L1', 'sky', { raster: { blob: 'b-1', model: 'segformer-b0-ade@1', w: 1024, h: 683 } }).id, 'I4');
  L.setLayer('L1', 'adjust.exposure', 9); assert.equal(O.get('layers.L1.adjust.exposure'), 4, 'a layer\'s Exposure is ±4');
  L.setLayer('L1', 'adjust.grade.h', 40); L.setLayer('L1', 'opacity', 60); L.setLayer('L1', 'mask.invert', true);
  L.setItem('L1', 'I1', 'feather', 80);
  assert.equal(O.history().items.at(-1).label, 'Radial gradient · Feather 80');
  const b = L.add('brush'); L.paint(b.id, 'I1', { id: 1, r: 0.02, feather: 0.5, flow: 1, erase: false, pts: [0.1, 0.2] });
  assert.equal(O.get('layers.L2.mask.items.I1.strokes').length, 1);
  assert.throws(() => L.paint('L1', 'I1', { id: 2 }), /not a brush/);
  L.move('L2', 0); assert.deepEqual(O.current().edit.layers.map((l) => l.id), ['L2', 'L1']);
  L.duplicate('L1'); assert.deepEqual(O.current().edit.layers.map((l) => l.name), ['Brush', 'Radial gradient', 'Radial gradient copy']);
  L.removeItem('L1', 'I3'); L.remove('L2');
  assert.deepEqual(O.current().edit.layers.map((l) => l.id), ['L1', 'L3']);
  for (let i = 0; i < 20; i++) O.undo();
  assert.deepEqual(O.current().edit.layers, []);
  // limits
  for (let i = 0; i < 16; i++) assert.ok(L.add('linear').id);
  assert.match(L.add('linear').why, /16 layers/);
  for (let i = 0; i < 7; i++) L.addItem('L1', 'all');
  assert.match(L.addItem('L1', 'all').why, /8 mask items a layer/);
  assert.equal(S.validateEdit(O.current().edit).errors.length, 0);
});

test('how items make one mask: add takes the larger, subtract takes away, intersect keeps what both have; invert, amount, density', () => {
  const m = (op, invert = false, amount = 100) => ({ op, invert, amount });
  const mask = { invert: false, density: 100 };
  assert.equal(L.combine([m('add'), m('add')], [0.3, 0.6], mask), 0.6);
  assert.equal(L.combine([m('add'), m('subtract')], [0.8, 0.5], mask), 0.4);
  assert.equal(L.combine([m('add'), m('intersect')], [0.8, 0.5], mask), 0.4);
  assert.equal(L.combine([m('intersect')], [0.7], mask), 0.7, 'the first is laid on nothing');
  assert.equal(L.combine([m('add', true, 50)], [0.2], mask), 0.4);
  assert.equal(L.combine([m('add')], [0.25], { invert: true, density: 50 }), 0.375);
});

test('the legacy adapter as the old engine sees an Edit; what it cannot show yet is listed', () => {
  fresh();
  L.add('radial', { a: [0.5, 0.4, 0.2, 0.2] }); L.setLayer('L1', 'adjust.exposure', 0.5); L.setItem('L1', 'I1', 'feather', 70);
  L.add('linear'); L.setLayer('L2', 'opacity', 50);
  O.set('levels.gamma', 1.2); O.set('detail.noise.starfish', 60);
  const st = toState(O.current().edit);
  assert.deepEqual(st.masks, [{ kind: 'Radial', n: 1, vals: { Exposure: 0.5, Feather: 70 }, invert: false, a: [0.5, 0.4, 0.2, 0.2], pick: null }]);
  // (switch-over: the engine draws a half-opaque layer and levels from the document; only the starfish strength apart is left)
  assert.deepEqual(unheld(O.current().edit), ['detail.noise.starfish']);
});

test('wave 1: the open document mirrored onto today\'s session (values as setValues keyed by path; the rest as lay)', () => {
  const r = record(state({ Exposure: 0.5, Noise: 10, Temp: 5200 }, { wb: 'Custom', profile: 'velvia' }), { noise0: 10 });
  B.adoptLegacy('p-legacy', r, 'raf');
  assert.equal(O.get('light.exposure'), 0.5); assert.equal(O.history().base, 'Imported RAF');
  let now = toState(O.current().edit);
  const calls = [];
  const session = { state: () => now, setValues: (patch, key, name) => { calls.push(['values', patch, key, name]); now = { ...now, values: { ...now.values, ...patch } }; }, lay: (st, name) => { calls.push(['lay', st.wb, name]); now = st; } };
  const stop = B.mirror(session);
  O.set('light.exposure', 0.75);
  O.set('look.profile', 'astia');
  O.set('wb.temp', 6000);
  stop(); O.set('light.exposure', 1);
  assert.deepEqual(calls, [['values', { Exposure: 0.75 }, 'light.exposure', 'Exposure +0.75'], ['lay', 'Custom', 'Profile astia'], ['values', { Temp: 6000 }, 'wb', 'Temp 6,000']]);
  B.adoptLegacy('p-new', undefined, 'jpeg'); assert.equal(O.get('detail.sharpen.amount'), 0);
});
