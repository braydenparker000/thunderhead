// The Library's index (frontend/lab/editor/ui/library/model.js, EDITOR-ARCHITECTURE.md §4.6): every part of a filter,
// alone and combined, each sort both ways, Find's words, the sections, bursts, closed stacks and the chips, on
// invented records. Pure: no page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Index, chips, compile, comparer, derive, isEmpty, sectionsOf, bursts } from '../frontend/lab/editor/ui/library/model.js';

const T0 = new Date(2026, 9, 20, 18, 0, 0).getTime(), DAY = 864e5;
/** An invented photo record (store.js Photo), with the Library's fields where asked. @param {number} i @param {object} [more] */
const rec = (i, more = {}) => ({ id: `p${i}`, name: `DSCF${1000 + i}.RAF`, size: 1000 + i, taken: T0 - i * 60_000, added: T0 + i, film: '', rating: 0, flag: 'none',
  shot: { camera: 'FUJIFILM X-E5', lens: 'XF23mmF2 R WR', iso: 400, time: 1 / 250, f: 5.6, mm: 23 }, ...more });
const ids = (/** @type {{ id: string }[]} */ rows) => rows.map((r) => r.id);

test('each part of a filter lets through what it says, alone and with the others', () => {
  const list = [
    rec(0, { rating: 5, flag: 'pick', label: 'red', edited: true, keywords: ['Harbour'] }),
    rec(1, { rating: 2, flag: 'reject', kind: 'jpeg', shot: { camera: 'FUJIFILM X100VI', lens: '', iso: 3200, time: 0.5, f: 2, mm: 23 }, meta: { v: 1, w: 6240, h: 4160, film: 'Acros', seq: 3 } }),
    rec(2, { rating: 0, label: 'blue', exported: T0, meta: { v: 1, w: 7728, h: 5152, film: 'Classic Chrome', seq: 9 }, caption: 'Fog over the bridge' }),
    rec(3, { rating: 3, kind: 'stack', taken: T0 - 3 * DAY, shot: { camera: 'FUJIFILM X-E5', lens: 'XF56mmF1.2 R WR', iso: 160, time: 1 / 1000, f: 1.2, mm: 56 } }),
  ];
  const ix = new Index(); ix.setAll(/** @type {any} */ (list));
  const run = (/** @type {any} */ f) => ids([...ix.rows.values()].filter(compile(f))).sort();
  assert.deepEqual(run({ flag: ['pick'] }), ['p0']);
  assert.deepEqual(run({ flag: ['none', 'reject'] }), ['p1', 'p2', 'p3']);
  assert.deepEqual(run({ rating: 3 }), ['p0', 'p3'], 'three stars or more');
  assert.deepEqual(run({ rating: -1 }), ['p2'], 'no stars');
  assert.deepEqual(run({ labels: ['red', 'blue'] }), ['p0', 'p2']);
  assert.deepEqual(run({ edited: true }), ['p0']);
  assert.deepEqual(run({ edited: false }), ['p1', 'p2', 'p3']);
  assert.deepEqual(run({ exported: true }), ['p2']);
  assert.deepEqual(run({ kind: ['jpeg', 'stack'] }), ['p1', 'p3']);
  assert.deepEqual(run({ kind: ['raf'] }), ['p0', 'p2']);
  assert.deepEqual(run({ camera: ['FUJIFILM X100VI'] }), ['p1']);
  assert.deepEqual(run({ lens: ['XF56mmF1.2 R WR'] }), ['p3']);
  assert.deepEqual(run({ film: ['Acros', 'Classic Chrome'] }), ['p1', 'p2']);
  assert.deepEqual(run({ iso: [300, 3200] }), ['p0', 'p1', 'p2']);
  assert.deepEqual(run({ focal: [50, 60] }), ['p3']);
  assert.deepEqual(run({ from: T0 - DAY, to: T0 }), ['p0', 'p1', 'p2']);
  assert.deepEqual(run({ keyword: ['harbour'] }), ['p0'], 'keywords match whatever their case');
  assert.deepEqual(run({ text: 'fog bridge' }), ['p2'], 'Find reads the caption');
  assert.deepEqual(run({ text: 'x100vi iso 3200' }), ['p1'], 'and the camera and how it was shot');
  assert.deepEqual(run({ text: 'xf56' }), ['p3'], 'and the lens');
  assert.deepEqual(run({ text: 'dscf1002' }), ['p2'], 'and the name');
  assert.deepEqual(run({ flag: ['none'], rating: 1, kind: ['stack'] }), ['p3'], 'parts combine with and');
  assert.deepEqual(run({ collection: 'c1' }), ['p0', 'p1', 'p2', 'p3'], 'a collection part with nobody to ask lets all through');
  assert.deepEqual(ids([...ix.rows.values()].filter(compile({ collection: 'c1' }, { inCollection: (r, c) => c === 'c1' && r.id === 'p3' }))), ['p3']);
  assert.ok(isEmpty({}) && isEmpty({ text: '  ', flag: [] }) && !isEmpty({ rating: 1 }));
});

test('each sort orders both ways and never wobbles on ties', () => {
  const list = [rec(0, { name: 'B.RAF', rating: 2, added: 30 }), rec(1, { name: 'a10.RAF', rating: 5, added: 10 }), rec(2, { name: 'a9.RAF', rating: 2, added: 20 })].map((p) => derive(/** @type {any} */ (p)));
  const by = (/** @type {any} */ s) => ids([...list].sort(comparer(s)));
  assert.deepEqual(by({ by: 'taken', dir: 'desc' }), ['p0', 'p1', 'p2']);
  assert.deepEqual(by({ by: 'taken', dir: 'asc' }), ['p2', 'p1', 'p0']);
  assert.deepEqual(by({ by: 'added', dir: 'desc' }), ['p0', 'p2', 'p1']);
  assert.deepEqual(by({ by: 'name', dir: 'asc' }), ['p2', 'p1', 'p0'], 'numbers in names in their order: a9 before a10');
  assert.deepEqual(by({ by: 'name', dir: 'desc' }), ['p0', 'p1', 'p2']);
  assert.deepEqual(by({ by: 'rating', dir: 'desc' }), ['p1', 'p0', 'p2'], 'ties by capture time, newest first');
  assert.deepEqual(by({ by: 'rating', dir: 'asc' }), ['p2', 'p0', 'p1']);
});

test('sections: a day each by capture time, an import each by import, stars by rating', () => {
  const list = [rec(0), rec(1), rec(2, { taken: T0 - DAY, batch: 'i2' }), rec(3, { taken: T0 - 2 * DAY, batch: 'i2' })].map((p) => derive(/** @type {any} */ (p)));
  const sort = /** @type {const} */ ({ by: 'taken', dir: 'desc' });
  const days = sectionsOf(list, sort, 'day', T0 + 3600e3);
  assert.deepEqual(days.map((s) => [s.title, s.start, s.count]), [['TODAY', 0, 2], ['YESTERDAY', 2, 1], [days[2].title, 3, 1]]);
  assert.match(days[2].title, /^SUN, OCT 18$/);
  assert.deepEqual(sectionsOf(list, sort, 'import').map((s) => s.count), [2, 2], 'by import: what came in together');
  const rated = [rec(0, { rating: 3 }), rec(1, { rating: 3 }), rec(2)].map((p) => derive(/** @type {any} */ (p)));
  assert.deepEqual(sectionsOf(rated, { by: 'rating', dir: 'desc' }).map((s) => s.title), ['★★★', 'NO STARS']);
});

test('bursts: frames a second apart from one camera, or with the camera’s frame number running on', () => {
  const list = [rec(0, { taken: T0 }), rec(1, { taken: T0 - 400 }), rec(2, { taken: T0 - 800 }), rec(3, { taken: T0 - 60_000 }),
    rec(4, { taken: T0 - 120_000, meta: { v: 1, w: 0, h: 0, film: '', seq: 41 } }), rec(5, { taken: T0 - 118_000, meta: { v: 1, w: 0, h: 0, film: '', seq: 42 } }),
    rec(6, { taken: T0 - 200, shot: { camera: 'FUJIFILM X-T50', lens: '', iso: 0, time: 0, f: 0, mm: 0 } })].map((p) => derive(/** @type {any} */ (p)));
  bursts(list);
  const of = Object.fromEntries(list.map((r) => [r.id, r.burst]));
  assert.equal(of.p0, of.p1); assert.equal(of.p1, of.p2); assert.ok(of.p0);
  assert.equal(of.p3, '', 'a minute later: on its own');
  assert.ok(of.p4 && of.p4 === of.p5, 'two seconds apart, frame 41 then 42');
  assert.equal(of.p6, '', 'another camera is not in the run');
});

test('a closed stack shows its top frame with the stack’s size; open, every frame', () => {
  const ix = new Index();
  ix.setAll(/** @type {any} */ ([rec(0), rec(1, { stack: 's1' }), rec(2, { stack: 's1', top: true }), rec(3, { stack: 's1' }), rec(4)]));
  const q = { filter: {}, sort: /** @type {const} */ ({ by: 'taken', dir: 'desc' }) };
  const closed = ix.view(q);
  assert.deepEqual(ids(closed.rows), ['p0', 'p2', 'p4']);
  assert.equal(closed.rows[1].count, 3);
  assert.equal(closed.total, 5);
  assert.deepEqual(ids(ix.view({ ...q, open: new Set(['s1']) }).rows), ['p0', 'p1', 'p2', 'p3', 'p4']);
  // one photo changed: its row alone is made again, and the view follows
  ix.touch(['p2'], (id) => /** @type {any} */ (id === 'p2' ? rec(2, { stack: '', rating: 4 }) : undefined));
  const after = ix.view(q);
  assert.deepEqual(ids(after.rows), ['p0', 'p1', 'p2', 'p4'], 'p1 is the stack’s top now');
  assert.equal(after.rows[2].rating, 4);
  ix.touch(['p4'], () => undefined);
  assert.ok(!ix.view(q).rows.some((r) => r.id === 'p4'), 'a photo gone is gone from the view');
});

test('the chips say each part of the filter and take it off alone', () => {
  const f = /** @type {any} */ ({ flag: ['pick'], rating: 3, labels: ['red'], kind: ['jpeg'], camera: ['FUJIFILM X-E5'], iso: [100, 800], text: 'harbour', collection: 'c1' });
  const c = chips(f, (id) => (id === 'c1' ? 'Coast' : id));
  assert.deepEqual(c.map((x) => x.text), ['Picks', '★★★ or more', 'Red', 'JPEG', 'FUJIFILM X-E5', 'ISO 100–800', 'Coast', '“harbour”']);
  const off = c.find((x) => x.key === 'rating')?.without;
  assert.deepEqual(off, { ...f, rating: undefined, ...{} } && Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'rating')));
});

test('a legacy record (before the Library’s fields) reads with every new field at its plain value', () => {
  const r = derive(/** @type {any} */ ({ id: 'old', name: 'DSCF0001.RAF', size: 9, taken: T0, added: T0, film: '', rating: 2, flag: 'pick' }));
  assert.deepEqual([r.label, r.keywords, r.film, r.kind, r.exported, r.stack, r.camera], ['none', [], '', 'raf', false, '', '']);
});
