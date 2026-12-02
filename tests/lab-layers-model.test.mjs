// The Layers tab's model and coordinates (frontend/lab/editor/ui/layers/model.js, coords.js; EDITOR-ARCHITECTURE.md
// §0.2, §2.2): every transform both ways and equal to the engine's own (warp.js `geometry` + local.js `toMask`) under a
// crop with a quarter turn, a straighten, tilts and a flip, at the sensor's size and at the decoder's fitted copy's; the
// codec between layers and today's flat mask list loses nothing; a mask saved by the old board decodes to the layer it
// always was and, untouched, encodes back to the very same object; opacity and on/off ride on Amount exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve(spec, ctx, next) { return /^\/(lab|th)\//.test(spec) ? next(pathToFileURL(new URL(`.${spec}`, FRONTEND).pathname).href, ctx) : next(spec, ctx); } });
const C = await import('../frontend/lab/editor/ui/layers/coords.js');
const M = await import('../frontend/lab/editor/ui/layers/model.js');
const W = await import('../frontend/lab/engine/warp.js'), L = await import('../frontend/lab/engine/local.js');

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);
const CROPS = [
  null,
  { quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: { x: 0.1, y: 0.15, w: 0.6, h: 0.5 }, aspect: 'Free', portrait: false },
  { quarter: 1, flipH: true, flipV: false, angle: 7.3, vertical: 12, horizontal: -8, scale: 10, rect: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 }, aspect: 'Free', portrait: false },
  { quarter: 3, flipH: false, flipV: true, angle: -12.5, vertical: 0, horizontal: 30, scale: -20, rect: null, aspect: 'Original', portrait: false },
];
const META = { fullWidth: 7725, fullHeight: 5151, width: 2575, height: 1717, orientation: 'Horizontal', lens: null };

test('shown ↔ mask units equal the engine’s own, both ways, under crops, turns, tilts and flips', () => {
  for (const crop of CROPS) {
    const g = W.geometry(META, { crop }), toM = L.toMask(g), fromM = L.fromMask(g), sp = C.space(crop, 7725, 5151, 3);
    for (const [u, v] of [[0, 0], [0.25, 0.8], [0.5, 0.5], [1, 1], [0.9, 0.1]]) {
      const a = L.through(toM, u, v), b = sp.toMask(u, v);
      near(a[0], b[0], 1e-12, 'x'); near(a[1], b[1], 1e-12, 'y');
      const back = sp.toShown(...b); near(back[0], u, 1e-9, 'u back'); near(back[1], v, 1e-9, 'v back');
      const e = L.through(fromM, ...b); near(e[0], u, 1e-9, 'engine u'); near(e[1], v, 1e-9, 'engine v');
    }
  }
});
test('mask units do not depend on the decoder’s size: the sensor and a copy a third its size agree', () => {
  for (const crop of CROPS) {
    const big = C.space(crop, 7725, 5151, 0), small = C.space(crop, 2575, 1717, 0);
    // within the whole-pixel rounding of the developed picture's size (crop.js `frame`): under a pixel of the small copy
    for (const [u, v] of [[0.3, 0.6], [0.77, 0.21]]) { const a = big.toMask(u, v), b = small.toMask(u, v); near(a[0], b[0], 1 / 2575, 'x'); near(a[1], b[1], 1 / 2575, 'y'); }
  }
});
test('picture pixels, client pixels, box and sensor transforms round-trip', () => {
  const crop = CROPS[2], sp = C.space(crop, 7725, 5151);
  const [px, py] = sp.shownToPic(0.4, 0.7), [u, v] = sp.picToShown(px, py); near(u, 0.4, 1e-12, 'pic u'); near(v, 0.7, 1e-12, 'pic v');
  const r = { left: 10, top: 52, width: 390, height: 260 }, [cx, cy] = C.shownToClient(r, 0.4, 0.7), [u2, v2] = C.clientToShown(r, cx, cy); near(u2, 0.4, 1e-12, 'client'); near(v2, 0.7, 1e-12, 'client');
  const q = sp.toMask(0.4, 0.7), b = sp.maskToBox(...q), q2 = sp.boxToMask(...b); near(q2[0], q[0], 1e-9, 'box'); near(q2[1], q[1], 1e-9, 'box');
  for (const rot of [0, 1, 2, 3]) {
    const [uw, uh] = C.uprightSize(rot, 7725, 5151), s = C.uprightToSensor(rot, 7725, 5151, uw * 0.3, uh * 0.8), back = C.sensorToUpright(rot, 7725, 5151, ...s);
    near(back[0], uw * 0.3, 1e-9, `rot ${rot}`); near(back[1], uh * 0.8, 1e-9, `rot ${rot}`);
    const lens = W.fromUpright({ W: 7725, H: 5151, rot, lens: new Float32Array(64 * 4).fill(1) }, uw * 0.3, uh * 0.8); near(lens[0], s[0], 1e-6, 'engine sensor x'); near(lens[1], s[1], 1e-6, 'engine sensor y');
  }
  // a length on screen as mask units and back
  const r0 = sp.lengthToMask(0.5, 0.5, 0.1); near(sp.lengthToShown(...sp.toMask(0.5, 0.5), r0), 0.1, 0.01, 'length');
});

const OLD = [   // masks as the old board saves them (app/masks.js), invented values
  { kind: 'Linear', n: 1, vals: { Exposure: -0.6, Feather: 70 }, invert: false, a: [0.5, 0.1, 0.5, 0.4], pick: null },
  { kind: 'Radial', n: 1, vals: { Clarity: 20, Amount: 80 }, invert: true, a: [0.4, 0.3, 0.2, 0.15], pick: null },
  { kind: 'Brush', n: 1, vals: { Shadows: 30 }, invert: false, a: null, pick: null, strokes: [{ id: 1, r: 0.02, feather: 0.5, flow: 0.6, erase: false, pts: [0.1, 0.1, 0.2, 0.15] }] },
  { kind: 'Color', n: 1, vals: { Saturation: -40, Range: 45 }, invert: false, a: null, pick: [0.05, -0.1] },
  { kind: 'Luminance', n: 1, vals: { Highlights: -50 }, invert: false, a: null, pick: [0.8] },
  { kind: 'Linear', n: 2, vals: { Temp: 10 }, invert: false, a: [0.1, 0.6, 0.3, 0.6], pick: null },
];
test('old masks decode to the layers they were, and untouched encode back to the very same objects', () => {
  const ls = M.decode(OLD);
  assert.deepEqual(ls.map((l) => l.name), ['Linear gradient', 'Radial gradient', 'Brush', 'Color', 'Luminance', 'Linear gradient 2']);
  assert.equal(ls[1].mask.items[0].amount, 80); assert.equal(ls[1].mask.items[0].invert, true); assert.equal(ls[0].mask.items[0].feather, 70);
  assert.deepEqual(ls[3].adjust, { saturation: -40 }); assert.equal(ls[3].mask.items[0].range, 45);
  const back = M.encode(ls, M.TODAY, { masks: OLD, layers: M.decode(OLD) });
  back.forEach((m, i) => assert.equal(m, OLD[i], `mask ${i} kept as it was`));
});
test('a layer changed is re-encoded with what the engine reads unchanged, and decode(encode) is the identity', () => {
  let ls = M.decode(OLD);
  ls = M.patch(ls, ls[1].id, { opacity: 50, name: 'Face' });
  ls = M.patch(ls, ls[2].id, { on: false });
  const masks = M.encode(ls, M.TODAY, { masks: OLD, layers: M.decode(OLD) });
  assert.equal(masks[0], OLD[0]);
  assert.equal(masks[1].vals.Amount, 40, 'opacity 50 % of an item at 80');
  assert.equal(masks[1].vals.Clarity, 20); assert.equal(masks[1].invert, true); assert.deepEqual(masks[1].a, OLD[1].a);
  assert.equal(masks[2].vals.Amount, 0, 'hidden: no weight'); assert.deepEqual(masks[2].strokes, OLD[2].strokes);
  assert.deepEqual(JSON.parse(JSON.stringify(M.decode(masks))), JSON.parse(JSON.stringify(ls)));
});
test('an Amount the old board turned since is taken as the item’s own', () => {
  const masks = M.encode(M.patch(M.decode(OLD), 'L2', { opacity: 50 }), M.TODAY);
  masks[1] = { ...masks[1], vals: { ...masks[1].vals, Amount: 65 } };
  const l = M.decode(masks)[1];
  assert.equal(l.mask.items[0].amount, 65); assert.equal(l.opacity, 100); assert.equal(l.on, true);
});
test('a Fill layer weighs 1 everywhere through the engine’s linear rule, and stays a Fill', () => {
  const ls = M.add([], M.newLayer([], 'all')), [m] = M.encode(ls, M.TODAY);
  const a = m.a, t = (x, y) => ((x - a[0]) * (a[2] - a[0]) + (y - a[1]) * (a[3] - a[1])) / ((a[2] - a[0]) ** 2 + (a[3] - a[1]) ** 2);
  for (const [x, y] of [[0, 0], [1, 0.67], [0.5, 0.3]]) assert.ok(t(x, y) < -900, 'far before the gradient: weight 1');
  assert.equal(M.decode([m])[0].mask.items[0].kind, 'all');
});
test('layers the engine cannot draw are kept and weigh nothing; the limits hold', () => {
  let ls = [M.newLayer([], 'radial', { a: [0.5, 0.3, 0.1, 0.1] })];
  ls = M.addItem(ls, ls[0].id, M.newItem('luma', { op: 'intersect', pick: [0.5] }));
  assert.deepEqual(M.renders(ls[0], M.TODAY), ['several mask items', 'intersect mode']);
  const [m] = M.encode(ls, M.TODAY);
  assert.equal(m.vals.Amount, 0); assert.equal(m.ly.held, false);
  assert.equal(M.decode([m])[0].mask.items.length, 2, 'its second item is kept');
  assert.deepEqual(M.renders(ls[0], { ...M.TODAY, combine: true, modes: ['add', 'subtract', 'intersect'] }), []);
  const many = Array.from({ length: 10 }, (_, i) => ({ ...M.newLayer([], 'linear', { a: [0, 0, 0, 1] }), id: `L${i + 1}` }));
  assert.equal(M.encode(many, M.TODAY).length, 8, 'eight masks at most today');
});
test('moves, duplicates, strokes and the clipboard', () => {
  let ls = M.decode(OLD);
  ls = M.move(ls, 'L1', 5); assert.equal(ls[5].id, 'L1');
  ls = M.duplicate(ls, 'L3'); assert.equal(ls.find((l) => l.name === 'Brush copy')?.id, 'L7');
  const s = { id: 9, r: 0.01, feather: 0.2, flow: 1, erase: false, pts: [0.3, 0.3] };
  ls = M.stroke(ls, 'L3', 'I1', s); ls = M.stroke(ls, 'L3', 'I1', { ...s, pts: [0.3, 0.3, 0.4, 0.4] });
  assert.equal(ls.find((l) => l.id === 'L3').mask.items[0].strokes.length, 2, 'a grown stroke replaces itself');
  const pasted = M.fromClip(M.toClip(ls[0]), ls);
  assert.equal(pasted.id, 'L8'); assert.equal(pasted.name, `${ls[0].name} copy`); assert.equal(M.fromClip('not a layer', ls), null);
});
