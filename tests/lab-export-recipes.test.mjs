// Recipe → job maths of the Export screen (frontend/photos/ui/export/recipes.js; EDITOR-ARCHITECTURE.md §5.2,
// §7.2 `recipesToJobs`): each size mode's pixels (never-upscale, aspect kept, the engine's rounding), the file-name
// tokens, names kept apart, counts and the summary, the starters, and a job as today's app/save.js takes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeOf, fileName, recipesToJobs, allJobs, summary, toPreset, groups, extra, STARTERS, bitsOf } from '../frontend/photos/ui/export/recipes.js';

const R = (o = {}) => ({ id: 'r', name: 'Web 2048', on: true, format: 'jpeg', quality: 85, depth: 8, space: 'srgb', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'all', location: true, sidecar: false, file: '{name}', ...o });
const photo = { id: 'p1', name: 'DSCF0412.RAF', w: 6000, h: 4000, rating: 4, taken: '2026-11-09' };

test('each size mode gives the pixels asked, aspect kept', () => {
  assert.deepEqual(sizeOf(R(), undefined, 6000, 4000), { w: 6000, h: 4000, long: 6000, scale: 1 });
  assert.deepEqual(sizeOf(R({ size: { mode: 'long', value: 2048 } }), undefined, 6000, 4000).w, 2048);
  assert.equal(sizeOf(R({ size: { mode: 'long', value: 2048 } }), undefined, 6000, 4000).h, 1365);
  assert.equal(sizeOf(R({ size: { mode: 'long', value: 2048 } }), undefined, 4000, 6000).h, 2048);   // portrait: the long edge is the height
  const short = sizeOf(R({ size: { mode: 'short', value: 1080 } }), undefined, 6000, 4000);
  assert.deepEqual([short.w, short.h], [1620, 1080]);
  const mp = sizeOf(R({ size: { mode: 'mp', value: 6 } }), undefined, 6000, 4000);
  assert.ok(Math.abs(mp.w * mp.h - 6e6) < 6e6 * 0.002, `${mp.w}×${mp.h}`);
  assert.deepEqual(sizeOf(R(), extra({ size: { mode: 'pct', value: 25 } }), 6000, 4000).w, 1500);
  const fit = sizeOf(R(), extra({ size: { mode: 'fit', w: 1080, h: 1350 } }), 6000, 4000);
  assert.deepEqual([fit.w, fit.h], [1080, 720]);
  const fitP = sizeOf(R(), extra({ size: { mode: 'fit', w: 1080, h: 1350 } }), 4000, 6000);
  assert.deepEqual([fitP.w, fitP.h], [900, 1350]);
  assert.ok(Math.abs(fitP.w / fitP.h - 4000 / 6000) < 0.002);
});

test('a small photo stays its own size: the engine never upscales, so an old recipe\'s upscale is kept but not acted on', () => {
  const small = [1200, 800];
  assert.deepEqual(sizeOf(R({ size: { mode: 'long', value: 2048 } }), undefined, small[0], small[1]).w, 1200);
  assert.deepEqual(sizeOf(R(), extra({ size: { mode: 'pct', value: 200 } }), small[0], small[1]).w, 1200);
  const up = sizeOf(R({ size: { mode: 'long', value: 2048 } }), extra({ upscale: true }), small[0], small[1]);
  assert.deepEqual([up.w, up.h, up.scale], [1200, 800, 1], 'as engine/export.js makes it: Math.min(1, long / side)');
  assert.equal(extra({ upscale: true }).upscale, true, 'the stored value is still read');
  assert.equal(extra({}).upscale, false);
});

test('sizes round as the engine does: the long edge, then the other side from it', () => {
  for (const [W, H] of [[7725, 5151], [5151, 7725], [999, 667], [6000, 6000]]) for (const v of [100, 1080, 2047, 3333]) {
    const s = sizeOf(R({ size: { mode: 'long', value: v } }), undefined, W, H), f = s.long / Math.max(W, H);
    assert.deepEqual([s.w, s.h], [Math.max(1, Math.round(W * f)), Math.max(1, Math.round(H * f))]);
  }
});

test('file-name tokens, suffix and extension', () => {
  const c = { name: 'DSCF0412.RAF', date: '2026-11-09', seq: 7, recipe: 'Web 2048', rating: 4, w: 2048, h: 1365 };
  assert.equal(fileName('{name}', c), 'DSCF0412.jpg');
  assert.equal(fileName('{date}_{seq}', c, '', 'tif'), '2026-11-09_007.tif');
  assert.equal(fileName('{name}_{recipe}', c, 'web'), 'DSCF0412_Web-2048_web.jpg');
  assert.equal(fileName('{name}-{rating}star-{w}x{h}', c, '', 'png'), 'DSCF0412-4star-2048x1365.png');
  assert.equal(fileName('{nope} x', c), '{nope} x.jpg');
  assert.equal(fileName('', { name: 'a/b:c.jpg' }), 'a_b_c.jpg');
  assert.equal(fileName('{date}', { name: 'x.jpg' }), 'undated.jpg');
});

test('jobs: one per recipe, names kept apart, counts and summary', () => {
  const recipes = [R({ id: 'full', name: 'Full' }), R({ id: 'web', name: 'Web', size: { mode: 'long', value: 2048 } }), R({ id: 'tif', name: 'Print', format: 'tiff', depth: 16, file: '{name}' })];
  const jobs = recipesToJobs(recipes, photo);
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map((j) => j.file), ['DSCF0412.jpg', 'DSCF0412-2.jpg', 'DSCF0412.tif']);   // the same template twice: the second kept apart
  assert.deepEqual(jobs.map((j) => j.bits), [8, 8, 16]);
  assert.equal(jobs[1].w, 2048);
  const photos = [photo, { ...photo, id: 'p2', name: 'DSCF0413.RAF', w: 4000, h: 6000 }, { ...photo, id: 'p3', name: 'DSCF0414.RAF' }];
  const all = allJobs(recipes, photos, { tif: { folder: 'Print' } });
  const sum = summary(all);
  assert.deepEqual([sum.photos, sum.recipes, sum.files], [3, 3, 9]);
  assert.equal(sum.per.find((p) => p.recipe === 'web').varies, true);   // the portrait photo's web file is 1365 × 2048
  assert.equal(sum.per.find((p) => p.recipe === 'full').varies, true);
  assert.ok(sum.bytes > 0 && sum.px > 0);
  assert.equal(all.find((j) => j.recipe === 'tif').folder, 'Print');
  assert.equal(new Set(all.map((j) => `${j.folder}/${j.file}`)).size, 9);
  const seq = allJobs([R({ file: '{date}_{seq}' })], photos);
  assert.deepEqual(seq.map((j) => j.file), ['2026-11-09_001.jpg', '2026-11-09_002.jpg', '2026-11-09_003.jpg']);
});

test('a job as app/save.js takes it, and the developments it needs', () => {
  const [j] = recipesToJobs([R({ format: 'tiff', depth: 16, metadata: 'copyright', sharpen: { for: 'matte', amount: 'high' }, space: 'display-p3' })], photo);
  assert.deepEqual(toPreset(j), { fmt: 'TIFF 16', long: 6000, q: 85, meta: 'Copyright only', gps: false, sharpen: 'Print', amt: 'High', space: 'Display P3', ultra: false, file: 'DSCF0412.tif' });
  const [gl] = recipesToJobs([R({ sharpen: { for: 'glossy', amount: 'low' } })], photo);   // an old recipe's glossy paper: the same one Print sharpening
  assert.equal(toPreset(gl).sharpen, 'Print');
  const jobs = recipesToJobs([R({ id: 'a' }), R({ id: 'b', space: 'display-p3' }), R({ id: 'c', method: 'classic' }), R({ id: 'd' })], photo);
  const g = groups(jobs, { best: true, tta: 4 });
  assert.deepEqual(g.map((x) => [x.space, x.best, x.tta, x.jobs.map((y) => y.recipe).join('')]), [['srgb', true, 4, 'acd'], ['display-p3', true, 4, 'b']]);   // (a recipe's own 'classic' is no longer read: every export is made the one way)
});

test('the starters: the five a photographer starts from', () => {
  const s = STARTERS();
  assert.deepEqual(s.map((x) => x.recipe.name), ['Full-size JPEG', 'Web 2048', 'Instagram 4:5', 'Print TIFF 16-bit', 'PNG']);
  const insta = recipesToJobs([s[2].recipe], photo, { extras: { [s[2].recipe.id]: s[2].extra } })[0];
  assert.deepEqual([insta.w, insta.h], [1080, 720]);
  assert.equal(bitsOf(s[3].recipe.format), 16);
  for (const x of s) assert.match(x.recipe.file, /^[\w{}\- ]{1,60}$/);   // what the catalogue keeps of a template
});
