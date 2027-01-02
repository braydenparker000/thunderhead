// A variant's history as an operation log (frontend/photos/app/doc/history.js, docs/design/EDITOR-ARCHITECTURE.md
// §2.4): every op kind applied and taken back exactly; a drag coalesced into one op (by gesture, or by the 1.5 s pause),
// two gestures kept apart; an op after Undo drops the redo tail; checkpoints every 100 ops so going anywhere replays
// fewer than 100; past 1000 ops the oldest fold into the base with nothing changed; a stored history read back whole or
// cut where it stops making sense. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC } from './helpers/doc.mjs';

const H = await import(`${DOC}history.js`);
const S = await import(`${DOC}schema.js`);
const L = await import(`${DOC}layers.js`);
const P = await import(`${DOC}paths.js`);

const base = S.emptyEdit();
const op = (body, t, label = 'x', g) => ({ ...body, t, label, ...(g ? { g } : {}) });
const set = (e, p, v, t, g) => op(H.setOp(e, p, v), t, p, g);
/** Records an op and gives the history and the Edit after it. */
const run = (h, e, o) => { const after = H.forward(e, o); return { h: H.record(h, o, after).history, e: after }; };

test('every op kind applies and comes back exactly', () => {
  let e = base;
  const layer = L.newLayer(e, 'radial', { a: [0.5, 0.4, 0.2, 0.2, 0] }), spot = { x: 0.1, y: 0.2, r: 0.01, sx: 0.12, sy: 0.2, tool: 'Heal', feather: 0.5, opacity: 1 };
  const steps = [];
  const push = (o) => { const after = H.forward(e, o); steps.push([e, o, after]); e = after; };
  push(H.setOp(e, 'light.exposure', 0.8));
  push(H.setOp(e, 'levels.gamma', 1.3));
  push(L.addLayerOp(e, layer));
  push(L.addLayerOp(e, L.newLayer(e, 'brush')));
  push(L.moveLayerOp(e, 'L1', 1));
  push(L.addItemOp(e, 'L1', L.newItem('luma', { pick: [0.4], op: 'subtract' })));
  push(L.strokeOp('L2', 'I1', { id: 7, r: 0.02, feather: 0.5, flow: 1, erase: false, pts: [0.1, 0.1] }));
  push(L.removeItemOp(e, 'L1', 'I1'));
  push(H.setOp(e, 'layers.L2.adjust.exposure', -0.4));
  push({ k: 'spot.add', spot });
  push({ k: 'spot.add', spot: { ...spot, x: 0.5 } });
  push({ k: 'spot.remove', i: 0, was: spot });
  push(L.duplicateOp(e, 'L2'));
  push(L.removeLayerOp(e, 'L1'));
  push({ k: 'replace', edit: S.emptyEdit('jpeg'), was: e });
  for (const [before, o, after] of steps) assert.deepEqual(H.backward(after, o), before, o.k);
  assert.equal(steps[1][1].p, 'levels', 'a set under a null subtree sets the subtree: Undo gives the null back');
  assert.equal(steps[1][1].was, null);
  assert.deepEqual(steps[4][2].layers.map((l) => l.id), ['L2', 'L1']);
  assert.deepEqual(steps[5][2].layers[1].mask.items.map((m) => [m.id, m.op]), [['I1', 'add'], ['I2', 'subtract']]);
  assert.equal(steps[6][2].layers[0].mask.items[0].strokes.length, 1);
  assert.deepEqual(steps[12][2].layers.map((l) => l.name), ['Brush', 'Brush copy', 'Radial gradient']);
});

test('coalescing: one drag is one op; a pause or another gesture starts another; Undo goes back to before the drag', () => {
  let h = H.newHistory(base), e = base;
  for (let i = 1; i <= 30; i++) ({ h, e } = run(h, e, set(e, 'light.exposure', i / 10, 1000 + i * 16, 'g1')));
  assert.equal(h.ops.length, 1); assert.equal(h.ops[0].v, 3); assert.equal(h.ops[0].was, 0);
  ({ h, e } = run(h, e, set(e, 'light.exposure', 3.2, 1600, 'g2')));
  assert.equal(h.ops.length, 2, 'another gesture, however soon');
  // (switch-over: a change with no gesture named is its own op, however soon)
  ({ h, e } = run(h, e, set(e, 'light.exposure', 3.3, 1700)));
  assert.equal(h.ops.length, 3, 'no gesture: its own op, even within the pause');
  ({ h, e } = run(h, e, set(e, 'light.exposure', 3.4, 1701)));
  assert.equal(h.ops.length, 4, 'and the next one-off too');
  h = { ...h, ops: h.ops.slice(0, 3).map((o, i) => (i === 2 ? { ...h.ops[3], was: h.ops[2].was } : o)), at: 3 };   // (the two one-offs folded by hand, so the counts below hold as before)
  ({ h, e } = run(h, e, set(e, 'light.contrast', 5, 3300)));
  ({ h, e } = run(h, e, set(e, 'light.exposure', 3.5, 3301)));
  assert.equal(h.ops.length, 5, 'another control between');
  const u = H.undo(h, e);
  assert.equal(u.edit.light.exposure, 3.4);
  // a set after Undo is not merged into an op that is not at the tip; it drops the redo tail
  const r = run(u.history, u.edit, set(u.edit, 'light.contrast', 9, 3302));
  assert.equal(r.h.ops.length, 5); assert.equal(r.h.ops[3].v, 5); assert.equal(r.h.ops[4].v, 9);
  assert.equal(H.redo(r.h, r.e), null);
  let back = { history: h, edit: e };
  for (let i = 0; i < 5; i++) back = H.undo(back.history, back.edit);
  assert.deepEqual(back.edit, base); assert.equal(H.undo(back.history, back.edit), null);
  let fwd = back;
  for (let i = 0; i < 5; i++) fwd = H.redo(fwd.history, fwd.edit);
  assert.deepEqual(fwd.edit, e);
});

test('a drag that makes a tool’s own part (curves, levels) on its first move is one op too, and Undo gives the null back', () => {
  let h = H.newHistory(base), e = base;
  for (let i = 1; i <= 12; i++) ({ h, e } = run(h, e, set(e, 'levels.gamma', 1 + i / 10, 1000 + i * 16, 'g1')));
  assert.equal(h.ops.length, 1); assert.equal(h.ops[0].p, 'levels'); assert.equal(h.ops[0].was, null); assert.equal(e.levels.gamma, 2.2);
  const u = H.undo(h, e), r = H.redo(u.history, u.edit);
  assert.deepEqual(u.edit, base); assert.deepEqual(r.edit, e, 'and Redo the end of the drag');
  ({ h, e } = run(h, e, set(e, 'levels.gamma', 1.5, 1300, 'g2')));
  assert.equal(h.ops.length, 2, 'the next drag is its own');
  assert.equal(H.undo(h, e).edit.levels.gamma, 2.2);
});

test('checkpoints: going anywhere in a long history replays under 100 ops; past 1000 the oldest fold into the base', () => {
  let h = H.newHistory(base), e = base;
  const edits = [base];
  for (let i = 1; i <= 1250; i++) { ({ h, e } = run(h, e, set(e, i % 2 ? 'light.contrast' : 'light.shadows', i % 200 - 100, i * 2000))); edits.push(e); }
  assert.ok(h.ops.length <= H.MAX_OPS && h.ops.length > H.MAX_OPS - H.EVERY, `${h.ops.length} ops kept`); assert.equal(h.at, h.ops.length);
  const folded = 1250 - h.ops.length;
  assert.equal(folded % H.EVERY, 0, 'folded a checkpoint at a time');
  assert.deepEqual(h.base, edits[folded], 'the base is the edit after the folded ops');
  assert.deepEqual(Object.keys(h.checkpoints).map(Number), [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].filter((k) => k <= h.ops.length));
  let replayed = 0;
  for (const i of [0, 1, 99, 100, 101, 555, 899, h.ops.length]) {
    const got = H.editAt(h, i);
    assert.deepEqual(got, edits[folded + i], `at ${i}`);
    const k = Math.max(0, ...Object.keys(h.checkpoints).map(Number).filter((x) => x <= i)); replayed = Math.max(replayed, i - k);
  }
  assert.ok(replayed < H.EVERY, 'fewer than 100 ops replayed');
  const g = H.goto(h, 437); assert.equal(g.history.at, 437); assert.deepEqual(g.edit, edits[folded + 437]);
  assert.equal(H.items(h).items.length, h.ops.length);
});

test('a stored history: read back whole, or cut where an op stops making sense', () => {
  let h = H.newHistory(base), e = base;
  for (let i = 1; i <= 5; i++) ({ h, e } = run(h, e, set(e, 'light.blacks', -i, i * 5000)));
  const json = JSON.parse(JSON.stringify({ ...h, legacy: { name: 'Imported', val: 'RAF' } }));
  assert.deepEqual(H.sound(json, base), json);
  json.ops[3] = { k: 'teleport', label: 'x' }; json.at = 5;
  const s = H.sound(json, base);
  assert.equal(s.ops.length, 3); assert.equal(s.at, 3);
  assert.deepEqual(H.sound(null, base), H.newHistory(base));
  assert.equal(P.getAt(H.editAt(s, 3), 'light.blacks'), -3);
});
