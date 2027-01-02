// The new Library's batch edits and export (frontend/photos/ui/library/batch.js through deps.js → app/doc/clipboard.js
// on the edit documents, app/doc/store.js, EDITOR-ARCHITECTURE.md §2.7, §3.1, §4.6): sync from the first selected takes
// only the groups chosen, copy and paste likewise, each a step of the photo's own history ("Synced from …", "Pasted
// from …"); Export takes the selection to the Export screen, whose recipes make each photo's files, and marks the
// photos exported. JPEGs drawn by the test, on a software GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { addDrawn } from './helpers/editor.mjs';
import { launchOptions, openLibrary, reload } from './lab-library-helpers.mjs';
import { until as waitUntil } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** A photo's edit as the document store keeps it (app/doc/store.js: its current variant), in the controls' names
 * (doc/legacy.js `toState`), with the steps of its history up to where it stands. */
const RECIPES = [
  { id: 'full', name: 'Full JPEG', on: true, format: 'jpeg', quality: 90, depth: 8, space: 'srgb', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'all', location: false, sidecar: false, file: '{name}' },
  { id: 'small', name: 'Small JPEG', on: true, format: 'jpeg', quality: 85, depth: 8, space: 'srgb', size: { mode: 'long', value: 600 }, sharpen: { for: 'screen', amount: 'standard' }, metadata: 'all', location: false, sidecar: false, file: '{name}_small' },
];
const edit = (page, id) => page.evaluate(async (id) => {
  const S = await import('/photos/app/doc/store.js'), L = await import('/photos/app/doc/legacy.js');
  const d = await S.loadDoc(id), v = d.variants.find((x) => x.id === d.current) || d.variants[0], h = await S.loadHistory(id, v.id);
  return { ...L.toState(v.edit).values, steps: (h?.ops || []).slice(0, h?.at ?? 0).map((x) => ({ name: x.label })) };
}, id);
const finished = (page) => page.waitForFunction(() => /^(Synced|Pasted|\d+ files?)/.test(document.querySelector('.lib-work-line')?.textContent || ''), null, { timeout: 200_000 }).then(() => page.textContent('.lib-work-line'));

test('sync and paste take the groups chosen; export saves each photo’s files and marks them', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { query: '&readback' });   // (readback: the software GPU's way, as the editor's tests open it)
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('library.groups', ['light']); });   // the groups last chosen (the editor's settings, WP6)
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const [a, b] = await addDrawn(page, [{ name: 'A.jpg', lastModified: 1_700_000_100_000 }, { name: 'B.jpg', hue: 120, lastModified: 1_700_000_000_000 }]);
  // A: brighter, more contrast (Light) and more saturated (Presence), saved as the editor saves
  await page.evaluate(async (a) => {
    const photo = await import('/photos/app/session.js');
    await photo.open(a);
    for (let i = 0; i < 600 && !photo.ready; i++) await new Promise((r) => setTimeout(r, 50));
    photo.setValues({ Exposure: 1, Contrast: 20, Saturation: 30 }, 'Exposure', 'Exposure'); await photo.draw(); await photo.saveNow();
  }, a);
  await reload(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.click(`.lib-tile[data-id="${a}"]`); await page.click(`.lib-tile[data-id="${b}"]`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: /^Sync from the first/ }).click();
  const group = (/** @type {string} */ name) => page.getByRole('switch', { name, exact: true });
  assert.equal(await group('Light').getAttribute('aria-checked'), 'true');
  assert.equal(await group('Presence').getAttribute('aria-checked'), 'false', 'the groups last chosen');
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  assert.match(await finished(page), /^Synced 1 photo$/);
  let e = await edit(page, b);
  assert.deepEqual([e.Exposure, e.Contrast, e.Saturation ?? 0], [1, 20, 0], 'Light came across, Presence did not');
  assert.match(e.steps.at(-1).name, /^Synced from A \(Light\)$/);
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  // copy A's Presence alone, paste it on B
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: /^Copy edit/ }).click();
  await group('Light').click(); await group('Presence').click();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await page.waitForSelector('.lib-snack:has-text("Edit copied")');
  await page.click(`.lib-tile[data-id="${a}"]`);   // B alone
  await page.evaluate(async (b) => (await import('/photos/app/store.js')).update(b, { flag: 'pick' }), b);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: /^Paste edit/ }).click();
  await page.getByRole('button', { name: 'Paste', exact: true }).click();
  assert.match(await finished(page), /^Pasted on 1 photo$/);
  e = await edit(page, b);
  assert.deepEqual([e.Exposure, e.Saturation], [1, 30]);
  assert.match(e.steps.at(-1).name, /^Pasted from A \(Presence\)$/);
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  // export B: the Export screen takes the selection (§3.1), its two recipes make two files, then B is marked exported
  await page.evaluate(async (recipes) => { const s = await import('/photos/app/settings.js'); await s.set('export.recipes', recipes); await s.set('export.extra', {}); }, RECIPES);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.waitForSelector('.ed-screen[data-screen="export"]:not([hidden]) .xp-go');
  assert.match(await page.locator('.ed-screen[data-screen="export"] .xp-go').innerText(), /^Export 2 files$/);
  await page.tap('.ed-screen[data-screen="export"] .xp-go');
  await waitUntil(() => page.evaluate(async () => (await import('/photos/ui/export/runner.js')).run.status === 'done'), { timeout: 200_000, message: 'export finished' });
  await waitUntil(async () => (await page.evaluate(async (b) => (await import('/photos/app/store.js')).photos().find((p) => p.id === b).exported, b)) > 0, { message: 'B marked exported' });
  await waitUntil(() => downloads.length >= 2, { message: 'two files downloaded' });
  assert.deepEqual(downloads.sort(), ['B.jpg', 'B_small.jpg']);
  assert.deepEqual(errors, []);
  await context.close();
});
