// Photos' own drawings (ui/controls/glyphs.js, ui/controls/signs.js, ui/layers/scene.js, ui/looks/roll.js): a name nobody drew
// shows nothing, so every name the screens ask for must be there, every control must have its sign, drawn whole at any value, and
// every film its own label.
//   node --test tests/photos-glyphs.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { CONTROLS } from '../frontend/photos/app/doc/controls.js';
import { GLYPHS } from '../frontend/photos/ui/controls/glyphs.js';
import { SIGNS, signOf } from '../frontend/photos/ui/controls/signs.js';
import { KINDS } from '../frontend/photos/ui/layers/scene.js';
import { labelOf } from '../frontend/photos/ui/looks/roll.js';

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
    for (const [how, d, w] of parts) { assert.match(how, /^[FESfes]$/, name); assert.match(d, /^M[-\d.]/, `${name}: ${d.slice(0, 40)}`); assert.doesNotMatch(d, /NaN|undefined|Infinity/, name); assert.ok(w === undefined || w > 0, name); }
  }
});

test('the mask pictures are drawn in the order the tiles read them', () => {
  const list = (/** @type {string} */ s) => [...s.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  const py = readFileSync(new URL('../scripts/photos-scenes/render.py', import.meta.url), 'utf8').match(/^KINDS = \[([^\]]*)\]/m);
  assert.deepEqual(list(py?.[1] || ''), KINDS);
});

test('every control on a slider has a sign (the faders of black and white show their color), and every sign is drawn whole whatever its value', () => {
  const bare = CONTROLS.filter((c) => c.type === 'range' && !/^color\.bw\.mix\./.test(c.path) && !SIGNS[signOf(c.path)]).map((c) => c.path);
  assert.deepEqual(bare, []);
  for (const [name, draw] of Object.entries(SIGNS)) {
    for (const v of [-1, -0.5, 0, 0.5, 1]) {
      const parts = draw(v);
      assert.ok(parts.length, name);
      for (const [how, d] of parts) { assert.match(String(how), /^[FfSseo]/, name); assert.doesNotMatch(String(d), /NaN|undefined|Infinity/, `${name} at ${v}`); }
    }
  }
});

test('each film simulation has a label of its own, and a profile nobody knows still gets one', () => {
  const films = ['PROVIA/Standard', 'Velvia/Vivid', 'ASTIA/Soft', 'Classic Chrome', 'REALA ACE', 'PRO Neg. Hi', 'PRO Neg. Std', 'Classic Neg.', 'Nostalgic Neg.', 'ETERNA/Cinema', 'ETERNA Bleach Bypass', 'ACROS', 'ACROS+Ye Filter', 'ACROS+R Filter', 'ACROS+G Filter', 'Monochrome', 'Sepia'];
  const seen = new Map(films.map((f) => [JSON.stringify(labelOf(f)), f]));
  assert.equal(seen.size, films.length, [...seen.values()].join(', '));
  assert.equal(labelOf('Camera Velvia/Vivid').name, 'VELVIA');
  assert.equal(labelOf('Adobe Color').name, 'COLOR');
  assert.ok(labelOf('My own').name);
  for (const f of [...films, 'Adobe Color', 'x']) { const l = labelOf(f); for (const k of ['ground', 'band', 'ink', 'mark']) assert.match(l[k], /^#([0-9a-f]{3}){1,2}$/i, `${f}: ${k}`); }
});
