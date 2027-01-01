// The Mask tab's new-mask tiles and new gradients (frontend/photos/ui/layers/model.js `addGroups`, `drawn`, `pinOf`): the
// tiles group what this engine offers (what the AI finds, what is drawn, ranges, parts of people), inventing none; a
// gradient drawn with one drag is the drag (linear: full effect where it starts, none where it stops; radial: round
// where it starts); and each layer with a place on the picture has a pin there. Pure: no page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../frontend/photos/ui/layers/model.js';

test('the new-mask tiles: what the AI finds first, then what is drawn, then ranges, then parts of people; only kinds offered', () => {
  const g = M.addGroups(['brush', 'linear', 'radial', 'luma', 'color', 'all', 'object', 'subject', 'background', 'sky', 'people', 'hair']);
  assert.deepEqual(g, [
    { caption: 'Select for me', kinds: ['subject', 'sky', 'people', 'background'] },
    { caption: 'Draw on the photo', kinds: ['object', 'brush', 'linear', 'radial'] },
    { caption: 'By tone or color', kinds: ['luma', 'color', 'all'] },
    { caption: 'Parts of people', kinds: ['hair'] },
  ]);
  // without the AI package on the site: no empty "Select for me"
  assert.deepEqual(M.addGroups(['brush', 'linear', 'radial', 'luma', 'color', 'all']).map((x) => x.caption), ['Draw on the photo', 'By tone or color']);
  // an engine that offers fewer kinds: only those, none made up
  assert.deepEqual(M.addGroups(['radial', 'sky']), [{ caption: 'Select for me', kinds: ['sky'] }, { caption: 'Draw on the photo', kinds: ['radial'] }]);
  const all = M.addGroups(['brush', 'linear', 'subject']).flatMap((x) => x.kinds);
  assert.deepEqual(all.sort(), ['brush', 'linear', 'subject'], 'every kind offered is listed once');
});

test('a drawn linear gradient runs from full effect where the drag starts to none where it stops', () => {
  const s = M.drawn('linear', [0.5, 0.15], [0.5, 0.5]);
  assert.deepEqual(s, { a: [0.5, 0.15, 0.5, 0.5], feather: 100 }, 'the fade is the whole of the drag');
  // the Layers tab draws a linear's full line at 0.5 − feather/2 along it and none at 0.5 + feather/2 (onphoto.js)
  const f = s.feather / 100, A = s.a.slice(0, 2), B = s.a.slice(2), at = (t) => [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])];
  assert.deepEqual(at(0.5 - 0.5 * f), [0.5, 0.15]); assert.deepEqual(at(0.5 + 0.5 * f), [0.5, 0.5]);
});

test('a drawn radial gradient is round where the drag starts, never of no size', () => {
  assert.deepEqual(M.drawn('radial', [0.4, 0.6], [0.2, 0.3]), { a: [0.4, 0.6, 0.2, 0.3] });
  assert.deepEqual(M.drawn('radial', [0.4, 0.6], [0, 0]).a.slice(2), [0.005, 0.005]);
});

test('a layer’s pin: a linear’s middle, a radial’s centre, a brush’s first dab; none for a range, a Fill or an AI mask', () => {
  const ls = [];
  const lay = (kind, item) => { const l = M.newLayer(ls, kind, item); ls.push(l); return l; };
  assert.deepEqual(M.pinOf(lay('linear', M.drawn('linear', [0.2, 0.2], [0.6, 0.4]))), [0.4, 0.30000000000000004]);
  assert.deepEqual(M.pinOf(lay('radial', { a: [0.3, 0.7, 0.1, 0.1] })), [0.3, 0.7]);
  assert.deepEqual(M.pinOf(lay('brush', { strokes: [{ id: 1, r: 0.02, erase: true, pts: [0.9, 0.9] }, { id: 2, r: 0.02, pts: [0.25, 0.75, 0.3, 0.8] }] })), [0.25, 0.75], 'the first stroke that paints');
  assert.equal(M.pinOf(lay('brush')), null, 'a brush not yet painted');
  assert.equal(M.pinOf(lay('luma', { pick: [0.5] })), null);
  assert.equal(M.pinOf(lay('all', { a: M.FILL_A })), null);
  assert.equal(M.pinOf(lay('subject')), null);
});
