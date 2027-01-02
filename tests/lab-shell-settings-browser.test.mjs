// The editor's settings (docs/design/EDITOR-ARCHITECTURE.md §5, WP6) in a real browser: the store keeps a value across
// page loads (IndexedDB `th-editor` `settings`), refuses a wrong one, clamps a number to its range and step, takes the
// shell's Settings › Photos choices in once on the first start (the migration) and mirrors its twins back to them,
// resets; the Settings screen draws every key of the catalogue, its Advanced fold, search, recipes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, launchOptions } from './helpers/editor.mjs';
import { until } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 300_000 };
const SET = `${EDITOR_URL}app/settings.js`;
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** A fresh phone: a new context, the shell's choices `shell` already stored (as th/pref.js keeps them). */
async function phone(shell = {}, viewport = { width: 412, height: 915 }) {
  const context = await browser.newContext({ viewport, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(`th.s.${k}`, v); } }, shell);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}

test('settings: defaults, set, kept across loads, refused, clamped, reset; the shell\'s choices taken in once and mirrored', opts, async () => {
  const { context, page, errors } = await phone({ 'photos.double_tap': '200', 'photos.new_auto': 'true', 'photos.neural': 'false' });
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  const first = await page.evaluate(async (SET) => {
    const s = await import(SET); await s.ready;
    return { tap: s.setting('ui.doubleTap'), auto: s.setting('defaults.autoTone'), starfish: s.setting('render.starfish'), grid: s.setting('ui.grid'), recipes: s.setting('export.recipes').length };
  }, SET);
  assert.deepEqual(first, { tap: '200', auto: true, starfish: 'off', grid: 'none', recipes: 2 }, 'the migration took the shell\'s choices; the rest are defaults');
  const checks = await page.evaluate(async (SET) => {
    const s = await import(SET), out = {};
    const told = []; s.watch('*', (v) => told.push(v));
    out.kept = await s.set('ui.sliderSensitivity', 1.73);
    out.clamped = await s.set('storage.binDays', 99);
    for (const [k, v] of [['ui.grid', 'spiral'], ['ui.haptics', 'yes'], ['render.starfish', 'on'], ['no.such', 1]]) { try { await s.set(k, v); out[k] = 'taken'; } catch (e) { out[k] = e.name; } }
    await s.set('ui.haptics', false);
    out.mirror = localStorage.getItem('th.s.photos.haptics');
    await s.set('ui.grid', 'thirds');
    await s.set('library.cols', 4);   // a package's own remembered choice
    out.told = told;
    return out;
  }, SET);
  assert.equal(checks.kept, 1.7, 'a number goes on its step');
  assert.equal(checks.clamped, 30, 'and within its range');
  for (const k of ['ui.grid', 'ui.haptics', 'render.starfish', 'no.such']) assert.equal(checks[k], 'RangeError', `${k}: a wrong value is refused`);   // (Starfish 'On' acted as Auto: it is no choice any more)
  assert.equal(checks.mirror, 'false', 'a twin of the shell\'s is mirrored to th.s.*');
  assert.deepEqual(checks.told, [1.7, 30, false, 'thirds', 4]);
  // a new page load reads what was kept; the migration does not run again (the shell's value now differs from what it had)
  await page.reload({ waitUntil: 'load' });
  const again = await page.evaluate(async (SET) => { const s = await import(SET); await s.ready; return [s.setting('ui.grid'), s.setting('ui.sliderSensitivity'), s.setting('ui.haptics'), s.setting('library.cols'), s.setting('ui.doubleTap')]; }, SET);
  assert.deepEqual(again, ['thirds', 1.7, false, 4, '200']);
  // a change made on the shell's own page since the last mirror is taken in at the next start
  await page.evaluate(() => localStorage.setItem('th.s.photos.double_tap', '100'));
  await page.reload({ waitUntil: 'load' });
  const reset = await page.evaluate(async (SET) => {
    const s = await import(SET); await s.ready;
    const tap = s.setting('ui.doubleTap');
    const moved = await s.reset(['ui.grid', 'ui.haptics', 'ui.sliderSensitivity']);
    await s._reload();
    return { tap, moved, grid: s.setting('ui.grid'), haptics: s.setting('ui.haptics'), mirror: localStorage.getItem('th.s.photos.haptics') };
  }, SET);
  assert.deepEqual(reset, { tap: '100', moved: ['ui.grid', 'ui.haptics', 'ui.sliderSensitivity'], grid: 'none', haptics: true, mirror: null });
  // Two-finger tap to undo (`ui.twoFingerUndo`): off, two fingers tapped on the photo do nothing; on, they undo (with no
  // photo open: "Nothing to undo")
  const taps = await page.evaluate(async (SET) => {
    const s = await import(SET), T = await import('/photos/app/taps.js'), told = await import('/photos/app/told.js');
    let t = 1000;
    const two = () => { t += 3000; for (const [type, id] of [['pointerdown', 1], ['pointerdown', 2], ['pointerup', 1], ['pointerup', 2]]) T.hear(/** @type {any} */ ({ type, pointerId: id, pointerType: 'touch', clientX: 100 + id, clientY: 100, timeStamp: t + (type === 'pointerup' ? 50 : 0) }), true); };
    await s.set('ui.twoFingerUndo', false); two(); const off = told.said();
    await s.set('ui.twoFingerUndo', true); two(); const on = told.said();
    return { off, on };
  }, SET);
  assert.deepEqual(taps, { off: '', on: 'Nothing to undo' }, 'the switch is honoured by app/taps.js');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the Settings screen draws every key of the catalogue; search; Reset this page; recipes add, duplicate, move, delete', opts, async () => {
  const { context, page, errors } = await phone({}, { width: 390, height: 844 });
  await page.goto(`${base}${EDITOR_URL}?readback&settings`, { waitUntil: 'load' });
  await page.waitForSelector('.ed-set-tab');
  const catalogue = await page.evaluate(async () => (await import('/photos/ui/settings/catalogue.js')).CATALOGUE.map((d) => ({ key: d.key, group: d.group, kind: d.kind, label: d.label })));
  const seen = new Set();
  for (const g of ['rendering', 'defaults', 'interface', 'export', 'storage', 'diagnostics']) {
    await page.tap(`.ed-set-tab[data-page=${g}]`);   // (the parts stand side by side in one row that scrolls; each is the same page)
    await page.waitForFunction((g) => document.querySelector(`.ed-set-page[data-page=${g}]`) && document.querySelector(`.ed-set-tab[data-page=${g}]`)?.getAttribute('aria-selected') === 'true', g);
    const fold = page.locator('.ed-set-page .ed-fold');
    if (await fold.count()) { await fold.tap(); assert.equal(await fold.getAttribute('aria-expanded'), 'true'); }
    const shown = await page.evaluate(() => ({ keys: [...document.querySelectorAll('.ed-set-page [data-key]')].map((e) => e.dataset.key), text: document.querySelector('.ed-set-page').innerText }));
    for (const d of catalogue.filter((x) => x.group === g)) {
      if (shown.keys.includes(d.key)) seen.add(d.key);
      else if (shown.text.includes(d.kind === 'recipes' ? 'Add a recipe' : d.label)) seen.add(d.key);   // the actions and the recipe list are drawn by their pages
    }
    // nothing sticks out at 390 wide
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.ed-set-inner *')].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5)), `${g}: nothing clipped at 390`);
  }
  assert.deepEqual(catalogue.map((d) => d.key).filter((k) => !seen.has(k)), [], 'every key is on its page');
  // search finds a key by its words, and its row works there
  await page.tap('[aria-label="Search settings"]');
  await page.fill('.ed-search', 'double tap');
  await page.waitForSelector('.ed-set-row[data-key="ui.doubleTap"]');
  await page.tap('button[aria-label="Search settings"]');   // (the same key, a cross now)
  await page.waitForSelector('.ed-set-tabs:visible');
  // Reset this page asks first, then puts the page's keys back
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.set('ui.grid', 'golden'); });
  await page.tap('.ed-set-tab[data-page=interface]');
  await page.waitForSelector('.ed-set-page[data-page=interface]');
  await page.locator('.ed-set-page .ed-btn', { hasText: 'Reset this page' }).tap();
  await page.locator('.ed-layer .ed-btn', { hasText: 'Reset' }).tap();
  await until(() => page.evaluate(async () => (await import('/photos/app/settings.js')).setting('ui.grid') === 'none'), { message: 'ui.grid reset' });
  // recipes
  await page.tap('.ed-set-tab[data-page=export]');
  await page.waitForSelector('.ed-recipe');
  const names = () => page.evaluate(() => [...document.querySelectorAll('.ed-recipe-name')].map((e) => e.textContent));
  // (a recipe's own page has Duplicate, its place in the list and Delete at its foot)
  const recipes = () => page.evaluate(async () => (await import('/photos/app/settings.js')).setting('export.recipes').map((r) => r.id));
  const inRecipe = async (/** @type {import('playwright').Locator} */ row, /** @type {() => Promise<void>} */ act) => {
    await row.locator('.ed-recipe-main').tap(); await page.waitForSelector('.ed-set-page[data-page^="recipe:"]');
    await act();
    await page.goBack(); await page.waitForSelector('.ed-set-page[data-page=export] .ed-recipe');
  };
  const foot = (/** @type {string} */ name) => page.locator('.ed-set-page[data-page^="recipe:"]').getByRole('button', { name, exact: true });
  await inRecipe(page.locator('.ed-recipe[data-id=small]'), async () => {
    await foot('Duplicate').tap(); await until(async () => (await recipes()).length === 3, { message: 'a copy was made' });
    await foot('Move up').tap(); await until(async () => (await recipes())[0] === 'small', { message: 'moved up' });
  });
  assert.deepEqual(await names(), ['Small', 'Full', 'Small copy']);
  await page.locator('.ed-recipe[data-id=full] [role=switch]').tap();
  await page.locator('.ed-recipe[data-id=small] [role=switch]').tap();
  await until(() => page.evaluate(async () => (await import('/photos/app/settings.js')).setting('export.recipes').filter((r) => r.on).map((r) => r.id).join() === 'small'), { message: 'only small recipe on' });
  await page.locator('.ed-recipe').last().locator('.ed-recipe-main').tap();
  await foot('Delete').tap();
  await page.locator('.ed-layer .ed-btn', { hasText: 'Delete' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.ed-recipe').length === 2);
  // a recipe's own page: its name and quality
  await page.locator('.ed-recipe[data-id=full] .ed-recipe-main').tap();
  const nameInput = page.locator('.ed-set-page[data-page="recipe:full"] [aria-label=Name]');
  await nameInput.waitFor();
  await nameInput.fill('Print');
  await nameInput.press('Enter');
  await nameInput.blur();
  await until(() => page.evaluate(async () => (await import('/photos/app/settings.js')).setting('export.recipes').find((r) => r.id === 'full')?.name === 'Print'), { message: 'recipe renamed to Print' });
  assert.equal(await page.textContent('.ed-bar-name'), 'Full', 'the bar named the recipe as the page opened');
  assert.deepEqual(errors, []);
  await context.close();
});
