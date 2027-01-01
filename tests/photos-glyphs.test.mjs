// Photos' own drawings (ui/controls/glyphs.js, ui/controls/tone.js, ui/layers/scene.js): a name
// nobody drew shows nothing, so every name the screens ask for must be there; each part must say how it is painted.
//   node --test tests/photos-glyphs.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { GLYPHS } from '../frontend/photos/ui/controls/glyphs.js';
import { KINDS } from '../frontend/photos/ui/layers/scene.js';

const ROOT = new URL('../frontend/photos/', import.meta.url).pathname;
/** @param {string} dir @returns {string[]} */
const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(`${dir}/${f}`).isDirectory() ? files(`${dir}/${f}`) : f.endsWith('.js') ? [`${dir}/${f}`] : []));

test('every icon a screen asks for by name is drawn', () => {
  const missing = new Set();
  for (const f of files(ROOT)) {
    const s = readFileSync(f, 'utf8');
    const names = [...s.matchAll(/\b(?:icon|glyph)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)].flatMap((m) => [...m[1].split(/,(?![^?]*:)/)[0].matchAll(/'([a-z][a-z-]*)'/g)].map((x) => x[1]));
    names.push(...[...s.matchAll(/\bicon: '([a-z][a-z-]*)'/g)].map((m) => m[1]));
    names.push(...[...s.matchAll(/'((?:arrow|caret|dots|circle|flip|split|lock|star|chart|warning|film|hand|copy)-[a-z-]+)'/g)].map((m) => m[1]));   // (and those handed to a helper first)
    for (const n of names) if (!GLYPHS[n]) missing.add(`${f.slice(ROOT.length)}: ${n}`);
  }
  assert.deepEqual([...missing].filter((m) => !/: smart$/.test(m)), []);
});

test('each part of a glyph says how it is painted, and has a path', () => {
  for (const [name, parts] of Object.entries(GLYPHS)) {
    assert.ok(parts.length, name);
    for (const p of parts) assert.match(p, /^([FEO]|S\d+(\.\d+)?|[feo]|s\d+(\.\d+)?) ?M[-\d.]/, `${name}: ${p.slice(0, 40)}`);
    assert.ok(!parts.some((p) => /NaN|undefined/.test(p)), name);
  }
});

test('the mask pictures are drawn in the order the tiles read them', () => {
  const list = (/** @type {string} */ s) => [...s.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  const py = readFileSync(new URL('../scripts/photos-scenes/render.py', import.meta.url), 'utf8').match(/^KINDS = \[([^\]]*)\]/m);
  assert.deepEqual(list(py?.[1] || ''), KINDS);
});
