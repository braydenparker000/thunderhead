// Ink and Lamp's folder, without a browser (frontend/look/, scripts/look-config.mjs): the setting and
// its default, every file the look's sheets name, a licence beside every typeface, every emblem, no
// outside host, every selector scoped to the look, and the folder published under its own hash and
// kept out of the release's precache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETTINGS } from '../shared/contract/settings.ts';
import { lookTag, precached, stageLook, themeJs } from '../scripts/site-config.mjs';
import { joinSheets } from '../scripts/look-config.mjs';

const LOOK = fileURLToPath(new URL('../frontend/look/', import.meta.url));
const all = readdirSync(LOOK, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => relative(LOOK, join(e.parentPath, e.name)).replaceAll('\\', '/')).sort();
const text = (p) => readFileSync(join(LOOK, p), 'utf8');
const sheets = all.filter((p) => p.endsWith('.css'));
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** A selector list's selectors: its commas outside brackets. */
const selectors = (list) => {
  const out = [''];
  let depth = 0;
  for (const c of list) {
    depth += '([' .includes(c) ? 1 : ')]'.includes(c) ? -1 : 0;
    if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim());
};

test('the setting: Look, Ink and Lamp by default (ui/theme.js too), on <html data-look>, kept on the phone', () => {
  const s = SETTINGS.find((x) => x.key === 'appearance.look');
  assert.ok(s, 'appearance.look is in the catalogue');
  assert.deepEqual([s.group, s.scope, s.kind, s.default, s.attr, s.label], ['appearance', 'phone', 'choice', 'ink-lamp', 'data-look', 'Look']);
  assert.deepEqual(s.options.map((o) => [o.value, o.label]), [['ink-lamp', 'Ink and Lamp'], ['classic', 'Classic'], ['worlds', 'Worlds'], ['pauls', 'St Paul’s']]);
  // ui/theme.js runs before the catalogue is read: a look it does not name is the default there; the others it keeps.
  const theme = readFileSync(new URL('../frontend/ui/theme.js', import.meta.url), 'utf8');
  const kept = s.options.filter((o) => o.value !== s.default).map((o) => `root\\.dataset\\.look !== '${o.value}'`).join(' && ');
  assert.match(theme, new RegExp(`if \\(${kept}\\) root\\.dataset\\.look = '${s.default}';`));
});

test('every file the look names exists, and every picture of the kit is named', () => {
  const named = new Set();
  for (const p of sheets)
    for (const [, ref] of bare(text(p)).matchAll(/url\(\s*"?([^")]+)"?\s*\)/g)) {
      const to = join(dirname(join(LOOK, p)), ref);
      assert.ok(!/^([a-z]+:|\/)/.test(ref), `${p}: "${ref}" is relative to its sheet`);
      assert.ok(existsSync(to), `${p} names missing ${ref}`);
      named.add(relative(LOOK, to).replaceAll('\\', '/'));
    }
  for (const p of all.filter((f) => f.startsWith('kit/') || f.endsWith('.woff2') || (f.endsWith('.css') && f !== 'look.css')))
    assert.ok(named.has(p), `${p} is named by a sheet`);
  for (const p of all.filter((f) => f.endsWith('.js')))
    for (const [, ref] of text(p).matchAll(/from '(\.[^']+)'/g)) assert.ok(existsSync(join(dirname(join(LOOK, p)), ref)), `${p} imports missing ${ref}`);
  // the page modules look.js loads by name
  const modules = /const MODULES = \[([^\]]+)\]/.exec(text('look.js'))[1].match(/'[^']+'/g).map((m) => m.slice(1, -1));
  assert.deepEqual(modules, ['home.js', 'island.js', 'ring.js', 'briefing.js', 'menu.js', 'controls.js', 'decide.js']);
  for (const m of modules) assert.ok(all.includes(m), `look.js loads missing ${m}`);
});

test('every typeface has its licence beside it', () => {
  const faces = all.filter((p) => p.endsWith('.woff2'));
  assert.ok(faces.length >= 6);
  for (const f of faces) {
    // its own, or its family's (eb-garamond-italic.woff2 beside eb-garamond.OFL.txt)
    const licence = [f.replace(/\.woff2$/, '.OFL.txt'), f.replace(/-italic\.woff2$/, '.OFL.txt')].find((l) => all.includes(l));
    assert.ok(licence, `${f} has its licence beside it`);
    assert.match(text(licence), /SIL Open Font License, Version 1\.1/);
  }
});

test('the emblems: the seven of the ring and the Lamb, each a symbol in currentColor', () => {
  const svg = text('emblems.svg');
  for (const id of ['harp', 'trumpet', 'star', 'lute', 'book', 'picture', 'chest', 'lamb']) {
    const sym = new RegExp(`<symbol id="em-${id}" viewBox="[^"]+">([\\s\\S]*?)</symbol>`).exec(svg);
    assert.ok(sym, `em-${id}`);
    assert.match(sym[1], new RegExp(`<rect [^>]*fill="currentColor" mask="url\\(#em-${id}-cut\\)"/>`), `em-${id} takes currentColor`);
  }
});

test('nothing under look/ names an outside host', () => {
  for (const p of all.filter((f) => /\.(css|js|svg|json|html)$/.test(f)))
    for (const [url] of text(p).matchAll(/https?:\/\/[^\s"'()<>]+/g)) assert.equal(url, 'http://www.w3.org/2000/svg', `${p} reaches ${url}`);
});

test("every rule of the look's sheets is scoped to the look; each file stays under 500 lines", () => {
  for (const p of all.filter((f) => /\.(css|js)$/.test(f))) assert.ok(text(p).split('\n').length <= 500, `${p} is over 500 lines`);
  for (const p of sheets) {
    const css = bare(text(p)).replace(/@import [^;]+;/g, '').replace(/@font-face\s*\{[^}]*\}/g, '');
    for (const [, prelude] of css.matchAll(/([^{};]*)\{/g)) {
      const head = prelude.trim();
      if (/^@(media|supports|container|layer)\b/.test(head)) continue;
      for (const sel of selectors(head)) assert.ok(sel.startsWith(':root[data-look="ink-lamp"]'), `${p}: "${sel}" is not scoped to the look`);
    }
  }
});

test('every daily picture carries the hash of its own bytes in its name, and is left out of the folder\'s', () => {
  for (const p of all.filter((f) => f.startsWith('pictures/'))) {
    const m = /^pictures\/(ink|lamp)\/\d\d-[a-z0-9-]+\.([0-9a-f]{8})\.webp$/.exec(p);
    assert.ok(m, `${p} is named pictures/{ink,lamp}/NN-name.<8 hex>.webp`);
    assert.equal(m[2], createHash('sha256').update(readFileSync(join(LOOK, p))).digest('hex').slice(0, 8), `${p} names its own bytes`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'look-'));
  try {
    writeFileSync(join(dir, 'look.css'), '/* */');
    const tag = lookTag(dir);
    mkdirSync(join(dir, 'pictures/ink'), { recursive: true });
    writeFileSync(join(dir, 'pictures/ink/01-a.00000000.webp'), 'x');
    assert.equal(lookTag(dir), tag, 'a picture does not rename the folder');
    writeFileSync(join(dir, 'plates.json'), '[]');
    assert.notEqual(lookTag(dir), tag, 'its list does');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('staging publishes the folder as look/<tag>/ and the pictures unmoved at look/pictures/', async () => {
  const out = mkdtempSync(join(tmpdir(), 'look-out-'));
  try {
    mkdirSync(join(out, 'look/pictures/lamp'), { recursive: true });
    mkdirSync(join(out, 'ui'));
    writeFileSync(join(out, 'look/look.css'), '/* */');
    writeFileSync(join(out, 'look/pictures/lamp/01-a.00000000.webp'), 'x');
    writeFileSync(join(out, 'ui/theme.js'), "{\n  const LOOK = '/look/';\n}\n");
    const tag = lookTag(join(out, 'look'));
    await stageLook(out);
    assert.deepEqual(readdirSync(join(out, 'look')).sort(), [tag, 'pictures'].sort());
    assert.ok(existsSync(join(out, `look/${tag}/look.css`)));
    assert.ok(existsSync(join(out, 'look/pictures/lamp/01-a.00000000.webp')));
    assert.match(readFileSync(join(out, 'ui/theme.js'), 'utf8'), new RegExp(`const LOOK = '/look/${tag}/';`));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the look is published under the hash of its files, left out of the precache and named once in ui/theme.js', () => {
  const tag = lookTag(LOOK);
  assert.match(tag, /^[0-9a-f]{10}$/);
  assert.equal(lookTag(LOOK), tag, 'the same files, the same name');
  for (const p of ['look/look.css', `look/${tag}/look.css`, `look/${tag}/fonts/eb-garamond.woff2`]) assert.equal(precached(p), false, p);
  const theme = readFileSync(new URL('../frontend/ui/theme.js', import.meta.url), 'utf8');
  assert.match(themeJs(theme, tag), new RegExp(`const LOOK = '/look/${tag}/';`));
  assert.equal(theme.match(/'\/look\/'/g).length, 1, 'ui/theme.js names the folder in one place');
  const sw = readFileSync(new URL('../frontend/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /path\.startsWith\('\/look\/'\)\) \{ event\.respondWith\(vendor\(req\)\)/, 'the worker keeps look/ for good, as vendor/');
});

test("staged, the look's sheet is one file: no @import, the parts in order, every url() naming a staged file", async () => {
  const out = mkdtempSync(join(tmpdir(), 'look-join-'));
  try {
    cpSync(LOOK, join(out, 'look'), { recursive: true, filter: (p) => !p.includes(`${join('look', 'pictures')}`) });
    mkdirSync(join(out, 'ui'));
    writeFileSync(join(out, 'ui/theme.js'), "{\n  const LOOK = '/look/';\n}\n");
    await stageLook(out);
    const tag = readdirSync(join(out, 'look')).find((d) => /^[0-9a-f]{10}$/.test(d));
    const dir = join(out, 'look', tag);
    const css = readFileSync(join(dir, 'look.css'), 'utf8');
    assert.doesNotMatch(bare(css), /@import/, 'no @import is left');
    const staged = readdirSync(dir, { recursive: true }).map((p) => String(p).replaceAll('\\', '/'));
    assert.deepEqual(staged.filter((p) => p.endsWith('.css')), ['look.css'], 'the joined sheets are not published again');
    // each part's own text, in the order look.css imports them
    const order = [...text('look.css').matchAll(/@import url\("([^"]+)"\);/g)].map((m) => m[1]);
    assert.equal(order.length, sheets.length - 1);
    let at = -1;
    for (const p of order) {
      const first = bare(text(p)).trim().split('\n')[0];
      const i = css.indexOf(first);
      assert.ok(i > at, `${p} is joined in its place`);
      at = i;
    }
    for (const [, ref] of bare(css).matchAll(/url\(\s*"?([^")]+)"?\s*\)/g))
      if (!/^data:/.test(ref)) assert.ok(existsSync(join(dir, ref)), `url(${ref}) names a staged file`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('joining a sheet from a folder of its own names its files from look.css', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'look-join-'));
  try {
    mkdirSync(join(dir, 'part'));
    mkdirSync(join(dir, 'kit'));
    writeFileSync(join(dir, 'kit/a.webp'), 'x');
    writeFileSync(join(dir, 'look.css'), '/* top */\n@import url("part/b.css");\n:root{--k:url("kit/a.webp")}\n');
    writeFileSync(join(dir, 'part/b.css'), ':root{--b:url("../kit/a.webp");--d:url(data:image/png;base64,AA==)}\n');
    await joinSheets(dir);
    assert.equal(readFileSync(join(dir, 'look.css'), 'utf8'), '/* top */\n:root{--b:url("kit/a.webp");--d:url(data:image/png;base64,AA==)}\n\n:root{--k:url("kit/a.webp")}\n');
    assert.equal(existsSync(join(dir, 'part/b.css')), false);
    writeFileSync(join(dir, 'look.css'), '@import url("c.css") screen;\n');
    writeFileSync(join(dir, 'c.css'), '');
    await assert.rejects(joinSheets(dir), /cannot be joined/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
