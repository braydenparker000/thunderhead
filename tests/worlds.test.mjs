// The look Worlds Without Number, without a browser (frontend/worlds/, ui/theme.js): its sheet does nothing
// unless the space is on; every typeface has its licence beside it and, where the licence reserves the font's
// name, carries another (OFL §3: a subset is a modified version); every hand the book writes in is declared from
// its file; the loader runs on home's document only; every app has its place, every place a way to it and back, and
// what a finger lands on leads where it says; the leaf turns and keeps its width; a photograph becomes a painting; the
// sheet on the organ says what plays; nothing names an outside host; the pictures stay out.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { FACES } from '../frontend/worlds/book.js';
import { cube, PRINTS, print } from '../frontend/worlds/grade.js';
import { inOils, rankPhotos } from '../frontend/worlds/painting.js';
import { LINKS, POINTS, route, walk } from '../frontend/worlds/path.js';
import { lateness, moon, moonAge } from '../frontend/worlds/night.js';
import { aim, bounds, HOLDS, holds, INTO, nameOf, PLACES, THINGS, thingAt } from '../frontend/worlds/places.js';
import { MARKS } from '../frontend/worlds/plan.js';
import { clockOf, nowPlaying, sheetHit } from '../frontend/worlds/sheet.js';
import { rest, setOff, stride } from '../frontend/worlds/stride.js';
import { leafGrid, meshUv } from '../frontend/worlds/surfaces.js';
import { appFor, RING } from '../frontend/th/registry/apps.js';

const DIR = fileURLToPath(new URL('../frontend/worlds/', import.meta.url));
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
  assert.ok(fonts.length >= 6, `found ${fonts}`);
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

test('every hand the book writes in is declared in the space\'s sheet, from its file here', () => {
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

test('the space\'s sheet does nothing unless the space is on (<html data-worlds>) or it styles its own parts', () => {
  const css = text('home.css')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@font-face\s*\{[^}]*\}/g, '')
    .replace(/@keyframes [\w-]+\s*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '');
  for (const [, prelude] of css.matchAll(/([^{};]*)\{/g)) {
    for (const sel of prelude.trim().split(/,(?![^(]*\))/)) {
      const s = sel.trim();
      if (!s || s.startsWith('@media')) continue;
      assert.ok(/^:root(:not\(|:is\()?\[data-worlds|^(:is\()?\.worlds/.test(s), `"${s}" is not scoped to the space`);
    }
  }
});

test('ui/theme.js loads the space on home\'s document only: home, its Settings pages, share', () => {
  const theme = readFileSync(new URL('../frontend/ui/theme.js', import.meta.url), 'utf8');
  const src = /if \(root\.dataset\.look !== 'worlds' \|\| !(\/.+\/)\.test\(location\.pathname\)\) return;/.exec(theme)?.[1];
  assert.ok(src, 'the loader names its pages');
  const home = new RegExp(src.slice(1, -1));
  for (const p of ['/', '/settings/', '/settings/mind/', '/share/']) assert.ok(home.test(p), p);
  for (const p of ['/music/', '/signin/', '/photos/', '/study/', '/settings/a/b/', '/lab/x/']) assert.ok(!home.test(p), p);
  assert.match(theme, /import\('\/worlds\/home\.js'\)/);
  assert.match(theme, /href: '\/worlds\/home\.css'/);
});

test('nothing under worlds/ names an outside host, and no render is in the release', () => {
  for (const p of all.filter((f) => /\.(css|js)$/.test(f)))
    for (const [url] of text(p).matchAll(/https?:\/\/[^\s"'()<>`]+/g)) assert.fail(`${p} reaches ${url}`);
  for (const p of all) assert.ok(/\.(js|css|woff2|txt)$/.test(p), `${p}: renders live in the private bucket, never here`);
});

test('every app of the ring has its place, every place a name and a view, and the floor plan names each as it is opened', () => {
  const opens = new Set([...Object.values(HOLDS), ...MARKS.map((r) => r.open).filter(Boolean)]);
  assert.deepEqual([...opens].sort(), [...RING].sort(), 'the seven apps, each somewhere');
  for (const r of MARKS) {
    assert.ok(PLACES[r.go], r.go);
    if (r.view) assert.ok(PLACES[r.go].views[r.view], `${r.go}/${r.view}`);
    if (r.open) assert.equal(r.name, appFor(r.open)?.name, 'called as it is called everywhere else');
  }
  for (const id of Object.keys(INTO)) assert.ok(HOLDS[id], `${id} opens something to go into`);
  for (const id of Object.keys(HOLDS)) assert.ok(INTO[id] || ['organ', 'book'].includes(id), `${id}: what its app opens out of`);
  for (const id of Object.keys(PLACES)) {
    assert.ok(PLACES[id].views[PLACES[id].first], `${id} is seen some way first`);
    assert.ok(MARKS.some((r) => r.go === id), `${id} is on the plan`);
  }
  // the windows are two, and neither is the other's (the owner, 2026-12-22)
  assert.deepEqual([HOLDS.window, HOLDS.media], ['astra', 'media']);
  assert.equal(holds({ id: 'parlour', view: 'painting' }), 'photos');
  assert.equal(holds({ id: 'parlour', view: 'guitar' }), 'guitar');
  assert.equal(holds({ id: 'dome', view: 'up' }), null);
  assert.equal(nameOf({ id: 'parlour', view: 'guitar' }), 'The guitar');
});

/** Where each place's eye is (the release's own numbers, to a hand's breadth). */
const EYES = {
  desk: [0, 1.74, 7.95], book: [0, 1.47, 6.44], hall: [0, 1.8, 21.05], organ: [-9.26, 1.42, -9.26], parlour: [-9.62, 1.62, 8.34],
  window: [0, 5.3, -10.5], media: [5.05, 1.65, 5.05], books: [8.2, 1.85, -8.2], icons: [0, 1.92, -10.3], dome: [0, 1.6, 0.6],
  clock: [0, 1.8, 3.2], gallery: [-5.7, 16.35, 7.43],
};

/** What stands on the floor where one walks (x from and to, z from and to): the desk, the stalls, the foot of a stair. */
const FURNITURE = [
  [-1.15, 1.15, 5.85, 6.85], [-3.75, -3.25, -4.7, 3.55], [3.25, 3.75, -4.7, 3.55], [-5.05, -4.15, -4.6, 3.45], [4.15, 5.05, -4.6, 3.5],
];
const PAIRS = Object.keys(PLACES).flatMap((a) => Object.keys(PLACES).filter((b) => b !== a).map((b) => [a, b]));

test('there is a way from every place to every other, round the furniture, and it has no corners', () => {
  assert.deepEqual(Object.keys(EYES).sort(), Object.keys(PLACES).sort());
  for (const pair of LINKS) for (const n of pair) assert.ok(POINTS[n] || PLACES[n], `${n} is somewhere`);
  for (const [from, to] of PAIRS) {
    const steps = walk(from, to, /** @type {any} */ (EYES));
    assert.equal(steps.at(-1)?.n, to);
    const line = route(steps).points;
    let was = null;
    for (const [i, p] of line.entries()) {
      const [x, y, z] = p;
      const near = Math.min(...FURNITURE.map(([a, b, c, d]) => Math.hypot(Math.max(a - x, 0, x - b), Math.max(c - z, 0, z - d))));
      // (at the book one leans over the desk)
      const over = [from, to].includes('book') && Math.hypot(x, z - 6.63) < 1;
      if (y < 2.2 && !over) assert.ok(near > ([from, to].includes('book') ? 0.25 : 0.3), `${from} to ${to}: ${near.toFixed(2)} m from the furniture at ${p}`);
      if (!i) continue;
      const step = [0, 1, 2].map((k) => p[k] - line[i - 1][k]);
      const n = Math.hypot(...step);
      assert.ok(n < 0.2, `${from} to ${to}: a jump of ${n.toFixed(2)} m`);
      const dir = step.map((q) => q / n);
      if (was) assert.ok(dir[0] * was[0] + dir[1] * was[1] + dir[2] * was[2] > 0.93, `${from} to ${to}: a corner at ${p}`);
      was = dir;
    }
  }
});

test('one who changes their mind twice on a stair goes straight back up it, not down and round', () => {
  const eyes = /** @type {any} */ (EYES);
  const [x, top, z] = eyes.gallery;
  const ways = { gallery: Array.from({ length: 60 }, (_, i) => /** @type {any} */ ([-7 + ((x + 7) * i) / 59, ((top - 1.66) * i) / 59, 3.4 + ((z - 3.4) * i) / 59])) };
  const along = (/** @type {any} */ way, /** @type {number} */ s) => ({ steps: way.steps, i: way.marks.findLastIndex((/** @type {number} */ m) => m <= s), p: way.at(s) });
  const down = route(walk('gallery', 'desk', eyes, ways));
  const aside = route(walk('', 'organ', eyes, ways, along(down, 4)));
  assert.ok(aside.length < down.length + 8, `on to the organ: ${aside.length.toFixed(1)} m`);
  const back = route(walk('', 'gallery', eyes, ways, along(aside, 0.5)));
  assert.ok(back.length > 3.5 && back.length < 5.5, `back up: ${back.length.toFixed(1)} m`);
  const hall = route(walk('', 'hall', eyes, ways, along(back, 1)));
  assert.ok(hall.length > back.length && hall.points.every((q) => q.every(Number.isFinite)));
  assert.equal(route(walk('', 'organ', eyes, ways, along(down, down.length - 0.004))).steps.at(-1)?.n, 'organ');
});

test('one walks at a walking pace, runs while a finger is held, turns the head no faster than a head turns, and arrives', () => {
  const hz = 60;
  const go = (/** @type {string} */ from, /** @type {string} */ to, /** @type {(t: number) => boolean} */ held) => {
    const way = route(walk(from, to, /** @type {any} */ (EYES)));
    const face = (/** @type {string} */ id) => ({ yaw: id === 'organ' ? -45 : 0, pitch: 0, tan: 0.7, cx: 0, cy: 0 });
    const trip = setOff(/** @type {any} */ ({ id: from }), /** @type {any} */ ({ id: to }), way, [face(from), face(to)]);
    const head = rest(face(from));
    const seen = { most: 0, turn: 0, high: [9, 0], took: 0 };
    let [at, yaw] = [way.at(0), 0];
    for (let i = 0; i < hz * 90; i++) {
      const { p, left } = stride(trip, head, face(to), 0.8, 1 / hz, held(i / hz));
      if (i > hz) seen.most = Math.max(seen.most, Math.hypot(p[0] - at[0], p[2] - at[2]) * hz);
      seen.turn = Math.max(seen.turn, Math.abs(head.at.yaw - yaw) * hz);
      seen.high = [Math.min(seen.high[0], p[1]), Math.max(seen.high[1], p[1])];
      [at, yaw] = [p, head.at.yaw];
      seen.took = i / hz;
      if (left < 0.012) return seen;
    }
    throw new Error(`${from} to ${to}: never there`);
  };
  const walked = go('clock', 'organ', () => false);
  assert.ok(walked.most > 1.25 && walked.most < 1.7, `a walk: ${walked.most.toFixed(2)} m/s`);
  assert.ok(walked.high[0] > 1.35 && walked.high[1] < 1.9, `eyes at the height of eyes: ${walked.high}`);
  assert.ok(walked.turn < 300, `${walked.turn.toFixed(0)} degrees a second`);
  const run = go('clock', 'organ', () => true);
  assert.ok(run.most > 3 && run.most < 5.2 && run.took < walked.took * 0.6, `a run: ${run.most.toFixed(2)} m/s, ${run.took} s`);
  const some = go('clock', 'organ', (t) => t > 2 && t < 4);
  assert.ok(some.took < walked.took && some.took > run.took, 'let go, and one walks again');
});

test('what a finger lands on leads where it says, from the desk and from the hall', () => {
  const from = (/** @type {number[]} */ eye, /** @type {string} */ id) => {
    const t = THINGS.find((x) => x.id === id);
    return thingAt(eye, t.at.map((n, i) => n - eye[i]))?.id;
  };
  for (const id of ['book', 'window', 'icons', 'library', 'organ', 'dome']) assert.equal(from(EYES.desk, id), id);
  for (const id of ['painting', 'guitar']) assert.equal(from(EYES.parlour, id), id);
  assert.equal(from(EYES.hall, 'banner'), 'banner');
  assert.equal(from(EYES.hall, 'doors'), 'doors');
  assert.equal(from(EYES.books, 'reading'), 'reading', 'the open book, before the shelves behind it');
  assert.equal(thingAt(EYES.hall, [0, 0, -1])?.id, 'doors', 'the room’s things are out of reach from the hall');
  for (const t of THINGS) assert.ok(PLACES[t.place] && (!t.view || PLACES[t.place].views[t.view]), t.id);
});

test('the night is the real one: the moon goes round and wanes, and most candles are out in the small hours', () => {
  const on = (/** @type {number} */ h, m = 0, d = 22) => new Date(2026, 11, d, h, m);
  assert.deepEqual([lateness(on(21)), lateness(on(1)), lateness(on(4)), lateness(on(8)), lateness(on(12))], [0, 1, 1, 0, 0]);
  const half = lateness(on(0));
  assert.ok(half > 0.2 && half < 0.8, `between the two: ${half}`);
  // new and full moons of the almanac, to within a day
  const days = (/** @type {number} */ a) => Math.min(a, 1 - a) * 29.53;
  assert.ok(days(moonAge(new Date(Date.UTC(2026, 7, 12, 17, 37)))) < 1, 'new on 12 August 2026, at the eclipse');
  assert.ok(Math.abs(moonAge(new Date(Date.UTC(2026, 11, 24, 1, 28))) - 0.5) * 29.53 < 1, 'full on 24 December 2026');
  const [a, b] = [moon(on(20)), moon(on(1, 0, 23))];
  assert.ok(Math.hypot(...a.way.map((x, k) => x - b.way[k])) > 2 * (Math.PI / 180), 'it moves through an evening, within the window');
  assert.ok(Math.abs(Math.hypot(...a.way) - 1) < 1e-6);
});

/** A flat page 0.29 m by 0.4 m lying before the eye, 0.1 m of it curling up at the fold. */
const PAGE = (() => {
  const [pos, uv, idx] = /** @type {[number[][], number[][], number[]]} */ ([[], [], []]);
  for (let j = 0; j <= 24; j++)
    for (let i = 0; i <= 8; i++) {
      const [u, v] = [i / 8, j / 24];
      pos.push([0.29 * u, 1.1 + 0.13 * v + 0.02 * Math.sin(u * Math.PI), 6.54 - 0.39 * v]);
      uv.push([u, v]);
      const a = j * 9 + i;
      if (i < 8 && j < 24) idx.push(a, a + 1, a + 10, a, a + 10, a + 9);
    }
  return { pos, uv, idx };
})();

test('the whole page is in view on every height of screen, its foot above what covers the screen’s', () => {
  const spec = /** @type {any} */ ({ eye: EYES.book, tilt: -71.737, yaw: 0 });
  const [left, right, foot, head] = bounds(PAGE, spec.eye, 0, spec.tilt);
  for (const h of [785, 860, 915]) {
    const a = aim(PLACES.book.views.R, spec, { pageR: PAGE }, { w: 412, h, top: 24, bottom: 64 });
    // where the page's edges come on the screen, in CSS px
    const x = (/** @type {number} */ t) => 206 + ((t - a.cx) / (a.tan * (412 / h))) * 206;
    const y = (/** @type {number} */ t) => h / 2 - ((t - a.cy) / a.tan) * (h / 2);
    const box = [x(left), x(right), y(head), y(foot)].map(Math.round);
    assert.ok(box[0] >= 1 && box[1] <= 411 && box[2] >= 24 && box[3] <= h - 64, `${h}: ${box}`);
    assert.ok(box[1] - box[0] > 380 || box[3] - box[2] > (h - 88) * 0.94, `${h}: and as large as it goes, ${box}`);
  }
  const a = aim(PLACES.book.views.R, spec, { pageR: PAGE }, { w: 412, h: 915, top: 0, bottom: 64 });
  const more = aim(PLACES.book.views.R, spec, { pageR: PAGE }, { w: 412, h: 915, top: 0, bottom: 380 });
  assert.ok(more.cy < a.cy, 'with the keys up the page rises');
});

test('a point of a page is found by its place on the screen', () => {
  const flat = (/** @type {number[]} */ p) => ({ x: p[0] * 1000, y: 900 - p[1] * 100 - (6.54 - p[2]) * 1000, front: true });
  const i = 5 * 9 + 3;
  const p = flat(PAGE.pos[i]);
  const at = meshUv(PAGE, /** @type {any} */ (flat), p.x, p.y);
  assert.ok(at && Math.abs(at.u - PAGE.uv[i][0]) < 0.01 && Math.abs(at.v - PAGE.uv[i][1]) < 0.01, JSON.stringify(at));
  assert.equal(meshUv(PAGE, /** @type {any} */ (flat), -50, 100), null);
});

test('the leaf turns from the right page over to the left, its paper its own width to within a tenth', () => {
  const row = (/** @type {{ pos: number[][], uv: number[][] }} */ g) => {
    const at = g.uv.map((q, i) => [q[0], q[1], i]).filter((q) => Math.abs(q[1] - 0.5) < 1e-6).sort((x, y) => x[0] - y[0]);
    assert.ok(at.length > 5, 'a row across the middle');
    let n = 0;
    for (let i = 1; i < at.length; i++) n += Math.hypot(...[0, 1, 2].map((k) => g.pos[at[i][2]][k] - g.pos[at[i - 1][2]][k]));
    return n;
  };
  const rest = /** @type {any} */ (leafGrid(/** @type {any} */ (PAGE), 0));
  for (const t of [0.1, 0.35, 0.6, 0.9]) {
    const g = /** @type {any} */ (leafGrid(/** @type {any} */ (PAGE), t));
    assert.ok(Math.abs(row(g) / row(rest) - 1) < 0.1, `t=${t}: ${row(g)} against ${row(rest)}`);
  }
  const over = leafGrid(/** @type {any} */ (PAGE), 1);
  assert.ok(Math.max(...rest.pos.map((p) => p[0])) > 0.25, 'on the right');
  assert.ok(Math.min(...over.pos.map((p) => p[0])) < -0.25, 'on the left');
  assert.ok([...rest.pos, ...over.pos].flat().every(Number.isFinite));
});

test('a photograph becomes a painting: its colours stay where they were, and a dark one is lifted', async () => {
  const make = (/** @type {number} */ a, /** @type {number} */ b) => {
    const [w, h] = [60, 80];
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set(i % w < w / 2 ? [a, 30, 30, 255] : [30, 30, b, 255], i * 4);
    return /** @type {any} */ ({ width: w, height: h, data });
  };
  let rests = 0;
  const day = make(220, 220);
  await inOils(day, 4, async () => void rests++);
  const dot = (/** @type {any} */ m, /** @type {number} */ x, /** @type {number} */ y) => [...m.data.slice((y * 60 + x) * 4, (y * 60 + x) * 4 + 4)];
  const [left, right] = [dot(day, 15, 40), dot(day, 45, 40)];
  assert.ok(left[0] > left[2] + 60 && right[2] > right[0] + 40, `${left} | ${right}`);
  assert.equal(left[3], 255);
  assert.ok(rests > 0, 'the page has its turn between rows');
  const night = make(60, 60);
  await inOils(night, 4, async () => {});
  assert.ok(dot(night, 15, 40)[0] > 90, `lifted: ${dot(night, 15, 40)}`);
});

test('the photograph hung first is one they picked, rated or worked on, then the newest', () => {
  const rows = /** @type {any[]} */ ([
    { id: 'old', taken: 1 }, { id: 'new', taken: 9 }, { id: 'rated', taken: 2, rating: 5 }, { id: 'pick', taken: 3, flag: 'pick' }, { id: 'no', taken: 8, flag: 'reject' },
  ]);
  assert.deepEqual(rankPhotos(rows).map((r) => r.id), ['pick', 'rated', 'new', 'old', 'no']);
});

test('the sheet on the organ says what plays, and each part of it does what it shows', () => {
  const audio = { currentTime: 65, duration: 200, paused: false, ended: false, currentSrc: 'x' };
  const w = { navigator: { mediaSession: { metadata: { title: 'An invented song', artist: 'Nobody' } } } };
  const now = nowPlaying(/** @type {any} */ ({ media: () => ({ kind: 'music', w, p: { track: null, audio } }) }));
  assert.deepEqual(now, { kind: 'music', title: 'An invented song', by: 'Nobody', pos: 65, dur: 200, playing: true });
  assert.equal(nowPlaying(/** @type {any} */ ({ media: () => null })), null);
  assert.deepEqual(sheetHit(null, 400, 600), { kind: 'open', app: 'music' });
  assert.deepEqual(sheetHit(null, 1100, 600), { kind: 'open', app: 'podcasts' });
  assert.deepEqual(sheetHit(now, 400, 400), { kind: 'open', app: 'music' });
  const mid = /** @type {any} */ (sheetHit(now, 770, 726));
  assert.ok(mid.kind === 'seek' && Math.abs(mid.frac - 0.5) < 0.02);
  for (const [x, kind] of /** @type {[number, string][]} */ ([[560, 'prev'], [770, 'toggle'], [980, 'next']])) assert.equal(sheetHit(now, x, 814)?.kind, kind);
  assert.equal(sheetHit(now, 20, 20), null, 'its border is only a border');
  assert.deepEqual([clockOf(65), clockOf(3671)], ['1:05', '1:01:11']);
});

test('the print: grey stays grey, light stays in order, gold keeps its colour, and paper its warmth', () => {
  let was = -1;
  for (let i = 0; i <= 110; i++) {
    const [r, g, b] = print(i / 100, i / 100, i / 100);
    assert.ok(g > was || (g === 1 && was === 1) || !i, `${i} is no darker than what is under it`);
    assert.ok(g >= 0 && g <= 1 && Math.abs(r - g) < 0.02 && Math.abs(b - g) < 0.02, `grey at ${i}: ${[r, g, b]}`);
    was = g;
  }
  const paper = print(196 / 255, 165 / 255, 131 / 255);
  assert.ok(paper[0] > paper[1] + 0.05 && paper[1] > paper[2] + 0.05, 'paper is cream, neither grey nor green');
  assert.ok(paper[1] > 0.6, 'and light enough to read on');
  const spread = (/** @type {number[]} */ c) => (c[0] - c[2]) / c[0];
  const [stone, gold] = [[0.52, 0.44, 0.35], [0.6, 0.42, 0.16]].map((c) => spread(print(c[0], c[1], c[2])) / spread(c));
  assert.ok(stone < 0.8 && gold > 0.95, `the brown comes off stone (${stone}) and stays on gold (${gold})`);
  // what is brighter than the screen goes toward white, not flat orange
  const hot = print(1.1, 0.95, 0.6);
  assert.ok(hot[1] > 0.9 && hot[2] > 0.6, String(hot));
});

test('every place has its print, and the cube holds what the print says', () => {
  assert.deepEqual(Object.keys(PRINTS).sort(), Object.keys(PLACES).sort());
  const d = cube();
  assert.equal(d.length, 33 ** 3);
  const step = 1.1 / 32;
  const n = 20 + 33 * 14 + 33 * 33 * 9;
  const c = print(20 * step, 14 * step, 9 * step);
  for (const [i, v] of c.entries()) assert.ok(Math.abs(((d[n] >>> (10 * i)) & 1023) / 1023 - v) < 0.002);
});
