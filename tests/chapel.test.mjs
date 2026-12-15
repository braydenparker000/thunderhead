// The look Evening Chapel's folder, without a browser (frontend/chapel/, ui/theme.js): its sheet does nothing
// unless the room is on; every typeface has its licence beside it and, where the licence reserves the font's
// name, carries another (OFL §3: a subset is a modified version); every hand the book writes in is declared from
// its file; the loader runs on home's document only;
// every object leads to an app the registry knows; nothing names an outside host; the renders stay out.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { FACES } from '../frontend/chapel/book.js';
import { OBJECTS, PAGES } from '../frontend/chapel/objects.js';
import { appFor } from '../frontend/th/registry/apps.js';

const DIR = fileURLToPath(new URL('../frontend/chapel/', import.meta.url));
const all = readdirSync(DIR, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(DIR, join(e.parentPath, e.name)).replaceAll('\\', '/'))
  .sort();
const text = (/** @type {string} */ p) => readFileSync(join(DIR, p), 'utf8');

/** A WOFF2 font's name records (OpenType `name`, Windows Unicode ones), read from its one Brotli stream.
 * @param {Buffer} b @returns {Map<number, string>} */
function names(b) {
  assert.equal(b.toString('latin1', 0, 4), 'wOF2');
  const count = b.readUInt16BE(12);
  const packed = b.readUInt32BE(20);
  const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep'];
  let at = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const x = b[at++];
      v = v * 128 + (x & 127);
      if (!(x & 128)) return v;
    }
    throw new Error('bad UIntBase128');
  };
  const tables = [];
  for (let i = 0; i < count; i++) {
    const flags = b[at++];
    let tag = KNOWN[flags & 63];
    if ((flags & 63) === 63) {
      tag = b.toString('latin1', at, at + 4);
      at += 4;
    }
    const version = (flags >> 6) & 3;
    const length = base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    tables.push({ tag, length: transformed ? base128() : length });
  }
  const data = brotliDecompressSync(b.subarray(at, at + packed));
  let off = 0;
  for (const t of tables) {
    if (t.tag === 'name') {
      const n = data.subarray(off, off + t.length);
      const out = new Map();
      const strings = n.readUInt16BE(4);
      for (let r = 0; r < n.readUInt16BE(2); r++) {
        const p = 6 + r * 12;
        const [platform, , , id, len, start] = [0, 2, 4, 6, 8, 10].map((k) => n.readUInt16BE(p + k));
        if (platform !== 3) continue;
        const s = n.subarray(strings + start, strings + start + len);
        out.set(id, Buffer.from(s).swap16().toString('utf16le'));
      }
      return out;
    }
    off += t.length;
  }
  throw new Error('no name table');
}

test('every typeface has its licence beside it; a reserved name is never the subset\'s own', () => {
  const fonts = all.filter((p) => p.endsWith('.woff2'));
  assert.ok(fonts.length >= 7, `found ${fonts}`);
  for (const p of fonts) {
    const licence = p.replace(/(-marks)?\.woff2$/, '.OFL.txt');
    assert.ok(all.includes(licence), `${p} has no licence beside it (${licence})`);
    const ofl = text(licence);
    assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
    const n = names(readFileSync(join(DIR, p)));
    const reserved = [...ofl.matchAll(/Reserved Font Names? "([^"]+)"/g)].map((m) => m[1]);
    for (const id of [1, 4, 6, 16]) {
      const name = n.get(id) ?? '';
      for (const r of reserved) assert.ok(!name.includes(r), `${p}: name ${id} "${name}" is the reserved "${r}"`);
    }
    if (reserved.length) assert.match(n.get(1) ?? '', /^Hours /, `${p} is renamed into the Hours family`);
  }
});

test('every hand the book writes in is declared in the room\'s sheet, from its file here', () => {
  // (the pages were drawn in the browser's serif while the four hands were never declared: 2026-12-15)
  const declared = new Map(
    [...text('home.css').matchAll(/@font-face\{font-family:"([^"]+)"[^}]*src:url\("([^"]+)"\)/g)].map((m) => [m[1], m[2]]),
  );
  for (const face of FACES) {
    const file = declared.get(face);
    assert.ok(file, `${face} is never declared, so the pages are written in another face`);
    assert.ok(all.includes(file), `${face}: ${file} is not in the folder`);
  }
});

test('the room\'s sheet does nothing unless the room is on (<html data-chapel>) or it styles its own parts', () => {
  const css = text('home.css')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@font-face\s*\{[^}]*\}/g, '')
    .replace(/@keyframes [\w-]+\s*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '');
  for (const [, prelude] of css.matchAll(/([^{};]*)\{/g)) {
    for (const sel of prelude.trim().split(/,(?![^(]*\))/)) {
      const s = sel.trim();
      assert.ok(/^:root\[data-chapel(-[a-z]+)?(=|\])|^:root:not\(\[data-chapel[=-]|^\.chapel/.test(s), `"${s}" is not scoped to the room`);
    }
  }
});

test('ui/theme.js loads the room on home\'s document only: home, its Settings pages, share', () => {
  const theme = readFileSync(new URL('../frontend/ui/theme.js', import.meta.url), 'utf8');
  const src = /if \(root\.dataset\.look !== 'chapel' \|\| !(\/.+\/)\.test\(location\.pathname\)\) return;/.exec(theme)?.[1];
  assert.ok(src, 'the loader names its pages');
  const home = new RegExp(src.slice(1, -1));
  for (const p of ['/', '/settings/', '/settings/mind/', '/share/']) assert.ok(home.test(p), p);
  for (const p of ['/music/', '/signin/', '/photos/', '/study/', '/settings/a/b/', '/lab/x/']) assert.ok(!home.test(p), p);
  assert.match(theme, /import\('\/chapel\/home\.js'\)/);
  assert.match(theme, /href: '\/chapel\/home\.css'/);
});

test('every object leads somewhere: an app\'s page the registry knows, the mind, the menu, the organ\'s two or the book', () => {
  const kept = new Set(['mind', 'cloister', 'music', 'briefing']);
  for (const name of Object.keys(OBJECTS)) assert.ok(PAGES[name] || kept.has(name), `${name} opens nothing`);
  for (const [name, id] of Object.entries(PAGES)) {
    const a = appFor(id);
    assert.ok(a?.path, `${name}: ${id} is no app with a page`);
  }
  for (const id of ['music', 'podcasts']) assert.ok(appFor(id), id);
});

test('nothing under chapel/ names an outside host, and no render is in the release', () => {
  for (const p of all.filter((f) => /\.(css|js)$/.test(f)))
    for (const [url] of text(p).matchAll(/https?:\/\/[^\s"'()<>`]+/g)) assert.fail(`${p} reaches ${url}`);
  for (const p of all) assert.ok(/\.(js|css|woff2|txt)$/.test(p), `${p}: renders live in the private bucket, never here`);
});
