// The new shell's files without a browser (docs/design/EDITOR-ARCHITECTURE.md §3, §5, WP6): the settings catalogue holds
// every key of §5.2 and each is described in plain words; the router's address round-trips; the shell's styles touch
// nothing of the old layout (every rule is scoped to the new frame's own classes or [data-shell="2"]); every file of
// the package stays under the line cap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), ED = join(ROOT, 'frontend/lab/editor/');
const read = (p) => readFileSync(join(ED, p), 'utf8');

/** The keys §5.2 names (its table's first column), the settings' own contract. */
function docKeys() {
  const doc = readFileSync(join(ROOT, 'docs/design/EDITOR-ARCHITECTURE.md'), 'utf8');
  const part = doc.slice(doc.indexOf('### 5.2 The catalogue'), doc.indexOf('### 5.3'));
  return [...part.matchAll(/^\| `([a-z]+\.[A-Za-z]+)` \|/gm)].map((m) => m[1]);
}

test('the catalogue holds every key of §5.2, each with a label, a line, a page and who reads it', async () => {
  globalThis.matchMedia ??= () => ({ matches: false });
  const { CATALOGUE, GROUPS, normRecipe, startRecipes } = await import(join(ED, 'ui/settings/catalogue.js'));
  const keys = CATALOGUE.map((d) => d.key);
  for (const k of docKeys()) assert.ok(keys.includes(k), `${k} is in the catalogue`);
  assert.equal(new Set(keys).size, keys.length, 'no key twice');
  for (const d of CATALOGUE) {
    assert.ok(GROUPS.some((g) => g.id === d.group), `${d.key}: a page`);
    assert.ok(d.label && d.label.length <= 40, `${d.key}: a short label`);
    assert.match(d.help, /^[A-Z].*\.$/, `${d.key}: one sentence or two, sentence case, a full stop`);
    assert.doesNotMatch(`${d.label} ${d.help}`, /!|please|oops/i, `${d.key}: COPY.md's voice`);
    assert.ok(d.reads, `${d.key}: who reads it`);
    if (d.kind === 'choice') assert.ok(d.options?.some(([v]) => v === d.def) || d.open, `${d.key}: its default is one of its options`);
    if (d.kind === 'number') assert.ok(d.def >= d.min && d.def <= d.max, `${d.key}: its default is in range`);
  }
  // a recipe is always made whole and within range
  const r = normRecipe({ id: 'x', name: '  Web ', format: 'jpeg', quality: 400, size: { mode: 'long', value: 10 }, sharpen: { for: 'bogus' } });
  assert.deepEqual([r.name, r.quality, r.size.value, r.sharpen.for, r.depth], ['Web', 100, 64, 'none', 8]);
  assert.equal(startRecipes().length, 2);
});

test('the router\'s address: each route to its URL and back (deep links, §3.2, §3.6)', async () => {
  globalThis.location = /** @type {any} */ ({ search: '?shell=2&readback', origin: 'http://x' });
  globalThis.navigator ??= /** @type {any} */ ({});
  const r = await import(join(ED, 'app/router.js'));
  const routes = [
    { screen: 'library' },
    { screen: 'editor', photo: 'p1', tool: 'crop', mode: 'edit' },
    { screen: 'editor', photo: 'p1', tool: 'light', mode: 'edit', variant: 'v2' },
    { screen: 'export', photos: ['a', 'b'] },
    { screen: 'export', photos: 'open' },
    { screen: 'settings', page: 'rendering' },
    { screen: 'settings' },
  ];
  for (const route of routes) {
    const url = r.urlOf(route);
    assert.match(url, /^\/lab\/editor\/\?shell=2&readback/, 'the page\'s own switches stay');
    assert.deepEqual(r.routeOf(url.slice(url.indexOf('?'))), route, url);
  }
  const c = r.routeOf('?compare=p1&a=original&b=v3');
  assert.deepEqual([c.screen, c.mode, c.compare.a.kind, c.compare.b.id], ['editor', 'compare', 'original', 'v3']);
  assert.equal(r.place({ screen: 'editor', photo: 'p', tool: 'light', mode: 'edit' }), r.place({ screen: 'editor', photo: 'p', tool: 'crop', mode: 'edit' }), 'a tab is not a place');
});

test('the shell\'s styles touch nothing of the old layout', () => {
  for (const f of ['ui/shell/shell.css', 'ui/settings/settings.css']) {
    const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{/g, '').replace(/@font-face\{[^}]*\}/g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '');
    for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) for (const one of sel.split(',')) {
      const s = one.trim();
      if (!s) continue;
      assert.match(s, /(^|[\s>:(])\.ed-|\[data-shell="2"\]/, `${f}: "${s}" is scoped to the new frame`);
    }
  }
  // the font only switches with the switch on, and Inter stays the default (wave-0 test)
  const tokens = read('ui/tokens.css');
  assert.match(tokens, /:root\{[^}]*--ed-font:Inter,system-ui,sans-serif;/);
  assert.match(tokens, /:root\[data-shell="2"\]\{--ed-font:Switzer/);
});

test('every file of the package stays under the line cap', () => {
  const files = ['app/router.js', 'app/settings.js', 'boot.js', ...['ui/shell', 'ui/motion', 'ui/settings'].flatMap((d) => readdirSync(join(ED, d)).map((f) => `${d}/${f}`))];
  for (const f of files) assert.ok(read(f).split('\n').length <= 500, `${f} is under 500 lines`);
});
