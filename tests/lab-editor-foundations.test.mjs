// The editor's wave-0 foundations (docs/design/EDITOR-ARCHITECTURE.md §7.1, §4.12, §3.8): index.html is the shell's
// skeleton only and each board registers its own template; editor.css is the packages' @import list in its fixed
// order; every editor → engine import is absolute (/lab/engine/…), so the editor's folder can move; where.js and
// bus.js do what they say. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ED = fileURLToPath(new URL('../frontend/lab/editor/', import.meta.url));
const read = (p) => readFileSync(join(ED, p), 'utf8');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

test('index.html is the skeleton and its CSP: no template, no inline script, style or handler', () => {
  const html = read('index.html');
  assert.match(html, /^<!doctype html>\n<html lang="en">\n<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(html, /<template/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /<style[\s>]|\son[a-z]+=/);
  assert.match(html, /<div id="frame"><div id="stage"><\/div>\n<div id="tooldial"><\/div>\n<\/div>/);
});

test('every board registers its own template, and every board a template imports is one', () => {
  const boards = readdirSync(join(ED, 'boards')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));
  const imported = new Set();
  for (const b of boards) {
    const src = read(`boards/${b}.js`);
    const m = [...src.matchAll(/^register\('([^']+)', `([\s\S]*?)`\);$/gm)];
    assert.deepEqual(m.map((x) => x[1]), [b], `boards/${b}.js registers its own template once`);
    assert.match(src, /import \{ DCLogic, register \} from '\.\.\/dc\.js';/);
    for (const [, name] of m[0][2].matchAll(/<dc-import name="([^"]+)"/g)) imported.add(name);
  }
  for (const n of imported) assert.ok(boards.includes(n), `${n} is a board`);
  // the app loads every board ahead, as index.html's templates once had it do (boot.js `preload`)
  const ahead = JSON.parse(read('boot.js').match(/preload\((\[[^\]]+\])\)/)[1].replaceAll("'", '"'));
  assert.deepEqual([...ahead].sort(), [...boards].sort());
});

test('editor.css is the packages\' @import list in the fixed order, each file there', () => {
  const css = read('editor.css').replace(/\/\*[\s\S]*?\*\//g, '').trim().split('\n');
  const order = ['ui/tokens.css', 'legacy.css', 'ui/shell/shell.css', 'ui/editor/editor.css', 'ui/tools/tools.css', 'ui/layers/layers.css', 'ui/library/library.css', 'ui/viewer/viewer.css', 'ui/export/export.css', 'ui/settings/settings.css'];   // (§9 amendment: legacy.css second, so a package's rule beats a legacy one)
  assert.deepEqual(css, order.map((f) => `@import url(/lab/editor/${f});`));
  for (const f of order) assert.ok(existsSync(join(ED, f)), f);
  assert.match(read('ui/tokens.css'), /--ed-font:Inter,system-ui,sans-serif;/, 'the type is one token');
  for (const f of [...readdirSync(join(ED, 'boards')).map((b) => `boards/${b}`), 'app/name-sheet.js', 'app/told.js']) assert.doesNotMatch(read(f), /font(-family)?:[^;"']*Inter/, `${f} reads the type from var(--ed-font)`);
  for (const f of order) assert.doesNotMatch(read(f).replace(/\/\*[\s\S]*?\*\//g, ''), /@import/, `${f} imports nothing itself (one level, one order)`);
});

/** The zoom fix's files: theirs until that work lands (§0.1), their imports made absolute then. */
const LATER = ['app/zoom.js', 'app/zoom-fine.js', 'app/zoom-tiles.js', 'app/zoom-note.js', 'app/session.js', 'app/pace.js'];
test('every editor → engine import is absolute (/lab/engine/…)', () => {
  for (const f of walk(ED).filter((f) => f.endsWith('.js'))) {
    const rel = relative(ED, f);
    if (LATER.includes(rel)) continue;
    assert.doesNotMatch(readFileSync(f, 'utf8'), /['"`](\.\.\/)+engine\//, `${rel} reaches the engine by a relative path`);
  }
});

test('where.js: the editor\'s base path is one constant', async () => {
  const w = await import('../frontend/lab/editor/app/where.js');
  assert.equal(w.HOME, '/lab/editor/');
  assert.equal(w.at('assets/plate.webp'), '/lab/editor/assets/plate.webp');
  assert.equal(w.at('/x.js'), '/lab/editor/x.js');
  assert.equal(w.inside('/lab/editor/compare/'), true);
  assert.equal(w.inside('/lab/engine/gpu.js'), false);
  assert.equal(w.ENGINE, '/lab/engine/');
  assert.equal(w.SHELL, '/');
});

test('bus.js: emit reaches each listener in order, off stops one, next resolves once, a signal ends it', async () => {
  const bus = await import('../frontend/lab/editor/app/bus.js');
  const got = [];
  const off1 = bus.on('library:open', (d) => got.push(['a', d.id]));
  bus.on('library:open', (d) => got.push(['b', d.id]), { once: true });
  bus.emit('library:open', { id: 'p1' });
  off1();
  bus.emit('library:open', { id: 'p2' });
  assert.deepEqual(got, [['a', 'p1'], ['b', 'p1']]);
  const n = bus.next('export:progress');
  bus.emit('export:progress', { done: 1, of: 4, eta: null });
  assert.deepEqual(await n, { done: 1, of: 4, eta: null });
  const ac = new AbortController(), stopped = bus.next('viewer:zoom', ac.signal);
  ac.abort(new Error('gone'));
  await assert.rejects(stopped, /gone/);
  const seen = [];
  bus.on('viewer:zoom', (d) => seen.push(d.zoom), { signal: AbortSignal.abort() });
  bus.emit('viewer:zoom', { zoom: 1, cx: 0.5, cy: 0.5 });
  assert.deepEqual(seen, [], 'a listener given an aborted signal never hears');
});

test('the type stubs are types only (no code), and parse', async () => {
  for (const f of ['../frontend/lab/engine/graph/types.js', '../frontend/lab/editor/app/doc/types.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.equal(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim(), 'export {};', f);
    assert.deepEqual(Object.keys(await import(f)), []);
  }
});
