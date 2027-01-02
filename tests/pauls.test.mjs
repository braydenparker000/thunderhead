// The look St Paul's, without a browser (frontend/pauls/, ui/theme.js): its sheet does nothing unless the church is on;
// the loader knows it beside Worlds Without Number; every file of its release has a name the Worker serves, and no two the
// same; the church's own page carries the shell's CSP, runs nothing inline and is no page by itself; whoever made what
// stands in the church is named; nothing names an outside host, and none of its pictures is in the release.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BYTES, FILES, named, RELEASE } from '../frontend/pauls/files.js';
import { precached } from '../scripts/site-config.mjs';

const at = (/** @type {string} */ p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const DIR = fileURLToPath(new URL('../frontend/pauls/', import.meta.url));
const all = readdirSync(DIR, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(DIR, join(e.parentPath, e.name)).replaceAll('\\', '/'))
  .sort();

test('every rule of its sheet waits for the church', () => {
  const css = at('frontend/pauls/home.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, prelude] of css.matchAll(/(?:^|[}])\s*([^{}@]+)\{/g))
    for (const s of prelude.trim().split(/,(?![^(]*\))/))
      assert.ok(/^:root\[data-pauls|^\.pauls|^\.app:has\(.+\) \.pauls/.test(s.trim()), `"${s.trim()}" is not scoped to the church`);
});

test("ui/theme.js loads it on home's document only, dark from the first paint, and keeps the choice", () => {
  const theme = at('frontend/ui/theme.js');
  assert.match(theme, /pauls: \(\) => import\('\/pauls\/home\.js'\)/);
  assert.match(theme, /\/\^\(worlds\|pauls\)\$\/\.test\(localStorage\.getItem\('th\.s\.appearance\.look'\)/);
});

test('its files: names the Worker serves, each its own, under a release of its own; none of them on the site', () => {
  const routes = at('backend/src/areas/look/routes.ts');
  const re = (/** @type {string} */ name) => new RegExp(new RegExp(`const ${name} = /(.+)/;`).exec(routes)?.[1] ?? 'missing');
  assert.match(RELEASE, re('RELEASE'));
  const names = FILES.map(named);
  for (const n of names) {
    const [dir, file, more] = n.split('/');
    assert.equal(dir, 'room');
    assert.equal(more, undefined);
    assert.match(file, re('FILE'), n);
  }
  assert.equal(new Set(names).size, 193);
  assert.ok(BYTES > 200e6);
  assert.deepEqual(all.filter((p) => !/\.(js|css|html|svg)$/.test(p)), []);
  // every file the church's script asks for by a plain name is one of them (`things/` is what an older drawing had;
  // `column/` belongs to the parts with baked light, which only the word `corner=` asks for)
  const main = at('frontend/pauls/church/main.js');
  for (const [, f] of main.matchAll(/fetch\('([a-z/.-]+)'\)/g))
    if (!/^(things\/|floor\/dslabs|column\/)/.test(f)) assert.ok(FILES.includes(f), f);
  assert.equal(main.match(/\bcolumnFirst\(\)/g)?.length, 2); // where it is written, and in cornerFirst
  assert.match(main, /async function cornerFirst\(\) \{[^\n]*await columnFirst\(\)/);
  assert.equal(main.match(/\bcornerFirst\(\)/g)?.length, 2);
  assert.match(main, /if \(CORNERED\) await cornerFirst\(\)/);
});

test('the church’s page: the shell’s CSP first, nothing inline, home when opened alone; kept for no signal', () => {
  const html = at('frontend/pauls/church/index.html');
  const head = html.slice(html.indexOf('<head>') + 6).trim().split('\n');
  assert.equal(head[1], `<meta http-equiv="Content-Security-Policy" content="${at('frontend/ui/csp.txt').trim()}">`);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>|<style[\s>]|\son[a-z]+=/);
  assert.match(at('frontend/pauls/church/page.js'), /if \(!lent\) return void window\.location\.replace\('\/'\);/);
  for (const p of all) assert.ok(precached(`pauls/${p}`), p);
});

test('whoever made what stands in the church is named there, with the licence', () => {
  const html = at('frontend/pauls/church/index.html');
  for (const who of ['geoffreymarchal', 'artfletch', 'www.noe-3d.at', 'fitzwilliammuseum', 'YorkArchaeology', 'kemcclin', 'OpenStreetMap contributors', 'Cinzel Project Authors', 'CC BY 4.0', 'ODbL'])
    assert.ok(html.includes(who), who);
  assert.ok((html.match(/\b\d{8}\b/g) ?? []).length > 40, 'the records the figures come from');
});

test('nothing under pauls/ names an outside host', () => {
  for (const p of all)
    for (const [url] of readFileSync(join(DIR, p), 'utf8').matchAll(/https?:\/\/[^\s"'()<>`]+/g))
      if (!url.startsWith('http://www.w3.org/')) assert.fail(`${p} reaches ${url}`);
});
