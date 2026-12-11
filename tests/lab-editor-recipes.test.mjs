// A Fujifilm recipe laid on the editor's controls (frontend/photos/app/recipe-map.js), without a browser: the
// film simulation is the profile of that name; tone, colour, sharpness, noise reduction, clarity, grain and its
// size, Color Chrome and black-and-white toning land on their dials; a white balance shift moves the shot's own
// temperature and tint; and what is only near, or not here at all, is said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edit, filmLabel, profileFor, toning, unpack } from '../frontend/photos/app/recipe-map.js';

test('each film simulation is the profile of that name', () => {
  const pairs = { 'Reala Ace': 'REALA ACE', 'Classic Chrome': 'CLASSIC CHROME', 'Classic Negative': 'CLASSIC Neg', 'Classic Neg.': 'CLASSIC Neg', 'Nostalgic Neg.': 'NOSTALGIC Neg', 'PRO Neg. Hi': 'Pro Neg Hi',
    'PRO Neg. Std': 'Pro Neg Std', 'Eterna': 'ETERNA', 'Eterna Bleach Bypass': 'BLEACH BYPASS', 'Velvia': 'Velvia', 'Astia': 'ASTIA', 'Provia': 'PROVIA', 'Provia/STD': 'PROVIA', 'Adobe Standard': '', 'Acros+R': 'ACROS',
    'Monochrome+Ye': 'Monochrome', 'Sepia': 'Sepia', 'Something new': '' };
  for (const [film, label] of Object.entries(pairs)) assert.equal(filmLabel(film), label, film);
});

test('the profile a film simulation is, among a photo\'s own: its family whatever the label says, its colour filter where there is one', () => {
  const mine = ['Adobe Color', 'Adobe Standard', 'PROVIA', 'Velvia', 'ASTIA', 'CLASSIC CHROME', 'REALA ACE', 'Pro Neg Hi', 'Pro Neg Std', 'CLASSIC Neg', 'NOSTALGIC Neg', 'ETERNA', 'BLEACH BYPASS', 'ACROS', 'Monochrome', 'Sepia'];
  const pick = (film, labels = mine) => labels[profileFor(film, labels)] ?? null;
  assert.deepEqual(['Provia/STD', 'Classic Negative', 'Eterna', 'Eterna Bleach Bypass', 'PRO Neg. Std', 'Acros+R', 'Monochrome (+Y, +R, +G)', 'Any (See Below)', 'Reala Ace'].map((f) => pick(f)),
    ['PROVIA', 'CLASSIC Neg', 'ETERNA', 'BLEACH BYPASS', 'Pro Neg Std', 'ACROS', 'Monochrome', null, 'REALA ACE']);
  // another set of profiles, named the long way and with the filters
  const long = ['Adobe Standard', 'PROVIA/STANDARD', 'ETERNA BLEACH BYPASS', 'ETERNA/CINEMA', 'ACROS+G FILTER', 'ACROS+R FILTER', 'ACROS', 'MONOCHROME+Ye FILTER'];
  assert.deepEqual(['Provia', 'Eterna', 'Eterna Bleach Bypass', 'Acros+R', 'Acros', 'Acros (+Y, +R, +G)', 'Monochrome+Y', 'Monochrome', 'Velvia'].map((f) => pick(f, long)),
    ['PROVIA/STANDARD', 'ETERNA/CINEMA', 'ETERNA BLEACH BYPASS', 'ACROS+R FILTER', 'ACROS', 'ACROS', 'MONOCHROME+Ye FILTER', 'MONOCHROME+Ye FILTER', null]);
});

test('a recipe lands on the dials, and says what is only near', () => {
  const r = { filmSimulation: 'Reala Ace', dynamicRange: 'DR200', grain: { strength: 'Weak', size: 'Small' }, colorChrome: 'Strong', colorChromeBlue: 'Off',
    whiteBalance: { mode: 'Auto', kelvin: null, red: 1, blue: -2 }, highlight: -1, shadow: -1, color: 4, sharpness: -1, noiseReduction: -4, clarity: -2, exposureCompensation: { min: 0, max: 2 / 3 }, monochromatic: null };
  const e = edit(r, { shotWb: [5500, 10], noise0: 20 });
  assert.equal(e.film, 'REALA ACE');
  assert.deepEqual([e.values.Highlights, e.values.Whites, e.values.Shadows, e.values.Blacks], [-22, -4, 12, 4], 'softer highlights (and DR200), lifted shadows');
  assert.deepEqual([e.values.Saturation, e.values.Sharpening, e.values.Noise, e.values.Clarity, e.values.Grain, e.values['Grain size']], [24, 28, 12, -16, 9, 25], 'Sharpness −1 is 7 under where Sharpening starts (35); High ISO NR −4 keeps 60 % of the photo\'s own Noise (20 to 12); grain Weak is 9');
  assert.deepEqual([e.values.Chrome, e.values['Chrome Blue']], [100, 0], 'Color Chrome Strong is Chrome at 100');
  assert.ok(!Object.keys(e.values).some((k) => /^(Mix|Grade) /.test(k)), 'the mixer and grading are left alone');
  assert.equal(e.wb, 'Custom');
  assert.ok(e.values.Temp > 5500 && e.values.Temp < 6000 && e.values.Temp % 50 === 0, `red up and blue down is warmer: ${e.values.Temp}`);
  assert.equal(e.values.Tint, 9, 'red +1 and blue −2: a little towards green');
  assert.deepEqual(e.left.map((s) => s.split(':')[0]), ['Dynamic Range DR200', 'Exposure compensation']);
});

test('white balance: a light or a temperature of the recipe, else the shot; no shift and no setting leaves it As shot', () => {
  const shot = { shotWb: /** @type {[number, number]} */ ([4300, 22]), noise0: 0 };
  assert.deepEqual([edit({ whiteBalance: { mode: 'Auto', red: 0, blue: 0 } }, shot).wb, 'Temp' in edit({ whiteBalance: { mode: 'Auto', red: 0, blue: 0 } }, shot).values], ['As shot', false]);
  const day = edit({ whiteBalance: { mode: 'Daylight', red: 0, blue: 0 } }, shot);
  assert.deepEqual([day.wb, day.values.Temp, day.values.Tint], ['Custom', 5500, 10]);
  const k = edit({ whiteBalance: { mode: 'Kelvin', kelvin: 6300, red: -2, blue: 4 } }, shot);
  assert.ok(k.values.Temp < 6300 && k.values.Tint === 13, `blue up is cooler, and red less than blue a little magenta: ${k.values.Temp}, ${k.values.Tint}`);
  const cool = edit({ whiteBalance: { mode: 'Auto', red: -9, blue: 9 } }, shot), warm = edit({ whiteBalance: { mode: 'Auto', red: 9, blue: -9 } }, shot);
  assert.ok(cool.values.Temp < 4300 && warm.values.Temp > 4300 && cool.values.Temp >= 2000 && warm.values.Temp <= 15000);
});

test('nothing set is nothing moved; a hard recipe stays inside every dial', () => {
  const none = edit({}, { shotWb: [5500, 10], noise0: 25 });
  assert.deepEqual([none.values.Highlights, none.values.Shadows, none.values.Saturation, none.values.Sharpening, none.values.Noise, none.values.Clarity, none.values.Grain, none.values['Grain size'], none.values.Chrome, none.values['Chrome Blue'], none.wb, none.film, none.left],
    [0, 0, 0, 35, 25, 0, 0, 25, 0, 0, 'As shot', '', []]);
  const hard = edit({ highlight: 4, shadow: 4, color: 4, sharpness: 4, noiseReduction: 4, clarity: 5, grain: { strength: 'Strong', size: 'Large' }, colorChrome: 'Strong', colorChromeBlue: 'Strong', dynamicRange: 'DR400', filmSimulation: 'Acros+R', monochromatic: { wc: 2, mg: -1 } }, { shotWb: [5500, 10], noise0: 90 });
  for (const [k, v] of Object.entries(hard.values)) assert.ok(v >= -150 && v <= 15000 && Number.isFinite(v), `${k} = ${v}`);
  assert.deepEqual([hard.values.Noise, hard.values.Grain, hard.values['Grain size'], hard.values.Chrome, hard.values['Chrome Blue'], hard.film], [100, 18, 45, 100, 100, 'ACROS']);
  assert.ok(!hard.left.some((s) => /toning|Chrome|Grain/.test(s)) && hard.left.some((s) => /colour filter/.test(s)), hard.left.join('; '));
  // D-Range Priority takes the place of the two tones and of Dynamic Range; DR Auto is the camera's choice at the shot, nothing here
  const drp = edit({ dRangePriority: 'Strong', highlight: 2, shadow: 2, dynamicRange: '400' }, { shotWb: [5500, 10] });
  assert.deepEqual([drp.values.Highlights, drp.values.Shadows, drp.values.Whites, drp.values.Blacks, drp.left.map((s) => s.split(':')[0])], [-35, 25, 0, 0, ['D-Range Priority Strong']]);
  const auto = edit({ dynamicRange: 'Auto', highlight: -1.5 }, { shotWb: [5500, 10] });
  assert.deepEqual([auto.values.Highlights, auto.values.Whites, auto.left], [-18, -6, []]);
});

test('Color Chrome and FX Blue, Weak and Strong, are Chrome and Chrome Blue at 60 and 100; grain Weak 9, Strong 18, Large is Grain size 45', () => {
  const at = (r) => { const v = edit(r, { shotWb: [5500, 10] }).values; return [v.Chrome, v['Chrome Blue'], v.Grain, v['Grain size']]; };
  assert.deepEqual(at({ colorChrome: 'Weak', colorChromeBlue: 'Strong' }), [60, 100, 0, 25]);
  assert.deepEqual(at({ colorChrome: 'Off', colorChromeBlue: 'Weak' }), [0, 60, 0, 25]);
  assert.deepEqual(at({ grain: { strength: 'Weak', size: 'Large' } }), [0, 0, 9, 45]);
  assert.deepEqual(at({ grain: { strength: 'Strong', size: 'Small' } }), [0, 0, 18, 25]);
  assert.deepEqual(at({ grain: { strength: 'Off', size: 'Large' } }), [0, 0, 0, 25], 'no grain: its size stays where it starts');
});

test('High ISO NR scales the photo\'s own Noise: −4 keeps 60 %, 0 all of it, +4 140 %', () => {
  const nr = (step, noise0) => edit({ noiseReduction: step }, { shotWb: [5500, 10], noise0 }).values.Noise;
  assert.deepEqual([-4, -2, 0, 2, 4].map((s) => nr(s, 30)), [18, 24, 30, 36, 42]);
  assert.deepEqual([nr(-4, 0), nr(4, 0), nr(4, 80), nr(-4, 1)], [0, 0, 100, 1], 'nothing to scale stays 0; never past 100');
  for (let n0 = 0; n0 <= 40; n0++) for (let s = -4; s <= 4; s++) assert.ok(nr(s, n0) >= Math.floor(0.6 * n0), `${s} at ${n0}: ${nr(s, n0)}`);
});

test('black-and-white toning is one tint over the whole picture (grading\'s Global), its hue from the setting\'s direction', () => {
  // warm/cool and magenta/green: warm 40 degrees, green 130, cool 220, magenta 310; the length 2.5 times, to 45
  assert.deepEqual([toning(4, 0), toning(-4, 0), toning(0, 4), toning(0, -4), toning(18, 18), toning(-6, -6)],
    [{ hue: 40, sat: 10 }, { hue: 220, sat: 10 }, { hue: 310, sat: 10 }, { hue: 130, sat: 10 }, { hue: 355, sat: 45 }, { hue: 175, sat: 21 }]);
  const zones = (e) => ['Shadows', 'Midtones', 'Highlights', 'Global'].map((z) => [e.values[`Grade ${z} Hue`], e.values[`Grade ${z} Sat`]]);
  const warm = edit({ filmSimulation: 'Acros', monochromatic: { wc: 3, mg: 0 } }, { shotWb: [5500, 10] });
  assert.deepEqual(zones(warm), [...Array(3).fill([undefined, undefined]), [40, 8]], 'a warm tone (Acros, WC +3): on Global only, so it is laid once, not once on Global and again on each range');
  assert.ok(!warm.left.some((s) => /ton/i.test(s)), 'and it is not said to be missing');
  const coolGreen = edit({ filmSimulation: 'Monochrome', monochromatic: { wc: -4, mg: -2 } }, { shotWb: [5500, 10] });
  const [hue, sat] = zones(coolGreen)[3];
  assert.ok(hue > 175 && hue < 220, `cool and a little green: between green (130) and cool (220), nearer cool (${hue})`);
  assert.deepEqual([hue, sat], [193, 11]);
  // no toning set: grading is not touched
  assert.ok(!Object.keys(edit({ filmSimulation: 'Acros', monochromatic: { wc: 0, mg: 0 } }, { shotWb: [5500, 10] }).values).some((k) => /^Grade /.test(k)));
});

test('the list the card reads: every recipe has a name, a group and settings that land inside the dials; no address in it', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../frontend/photos/assets/weekly-fuji-recipes.json', import.meta.url), 'utf8'), doc = JSON.parse(text);
  assert.ok(!/https?:/.test(text), 'the pages are kept as paths on the source site, never as addresses (tests/site.test.mjs)');
  const recipes = unpack(doc);
  assert.ok(recipes.length >= 390 && /Ritchie Roesch/.test(doc.author) && doc.source === 'fujixweekly.com');
  assert.equal(new Set(recipes.map((r) => r.id)).size, recipes.length, 'each has its own id');
  // one the page was read for by hand: 1960 Chrome (Eterna Bleach Bypass, DR400, grain Strong Large, Fluorescent 1 −2 Red −4 Blue, …)
  const one = recipes.find((r) => r.id === 'x-trans-v-1960-chrome');
  assert.deepEqual(one.set, { filmSimulation: 'Eterna Bleach Bypass', dynamicRange: 400, dRangePriority: null, grain: { strength: 'Strong', size: 'Large' }, colorChrome: 'Strong', colorChromeBlue: 'Off',
    whiteBalance: { mode: 'Fluorescent 1', kelvin: null, red: -2, blue: -4 }, highlight: -2, shadow: -1, color: 2, sharpness: -1, noiseReduction: -4, clarity: -2, exposureCompensation: { min: 0.33, max: 1 }, monochromatic: null });
  const groups = new Map();
  for (const r of recipes) {
    assert.ok(r.name && r.name === r.name.trim() && r.name.length <= 60 && r.sensor && /^[a-z0-9-]+$/.test(r.id) && typeof r.page === 'string' && !r.page.startsWith('/'), JSON.stringify(r).slice(0, 120));
    assert.ok(filmLabel(r.set.filmSimulation) || /^any/i.test(r.set.filmSimulation), `${r.name}: ${r.set.filmSimulation}`);
    const e = edit(r.set, { shotWb: [5500, 10], noise0: 20 });
    for (const [k, v] of Object.entries(e.values)) {
      const [lo, hi] = k === 'Temp' ? [2000, 15000] : k === 'Tint' ? [-150, 150] : / Hue$/.test(k) ? [0, 359] : ['Sharpening', 'Noise', 'Grain', 'Grain size', 'Chrome', 'Chrome Blue'].includes(k) || / Sat$/.test(k) ? [0, 100] : [-100, 100];
      assert.ok(Number.isFinite(v) && v >= lo && v <= hi, `${r.name}: ${k} = ${v}`);
    }
    // High ISO NR never takes Noise below 60 % of where this photo's ISO starts it (it took it to 0 on almost every photo)
    assert.ok(e.values.Noise >= 12 && e.values.Noise <= 28, `${r.name}: Noise ${e.values.Noise} from 20`);
    groups.set(r.sensor, (groups.get(r.sensor) || 0) + 1);
  }
  assert.equal([...groups.keys()][0], 'X-Trans V', "the owner's camera's sensor comes first");
  assert.ok(groups.get('X-Trans V') >= 90 && groups.get('X-Trans IV') >= 190);
});

test('every film simulation the decoder names for a shot is its own profile, the ones kept as a look\'s table too', async () => {
  // the names fuji-makernote.js (used by decode-worker.js) gives a shot's simulation (and, for black and white, its kind and filter)
  const src = await (await import('node:fs/promises')).readFile(new URL('../frontend/lab/engine/fuji-makernote.js', import.meta.url), 'utf8');
  const names = (/** @type {string} */ table) => [...new RegExp(`const ${table} = [^;]*?\\(\\{([^}]*)\\}\\)`).exec(src)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const film = names('FILM'), mono = names('MONO');
  assert.ok(film.includes('CLASSIC Neg') && film.includes('BLEACH BYPASS') && mono.includes('ACROS+Ye') && mono.length === 9);
  // a camera's profiles as their labels read in the picker
  const labels = ['Adobe Color', 'Adobe Standard', 'PROVIA/Standard', 'Velvia/Vivid', 'ASTIA/Soft', 'CLASSIC CHROME', 'REALA ACE', 'REALA ACE v2', 'Pro Neg Hi', 'Pro Neg Std', 'CLASSIC Neg', 'NOSTALGIC Neg', 'ETERNA/Cinema', 'BLEACH BYPASS',
    'ACROS', 'ACROS+G Filter', 'ACROS+R Filter', 'ACROS+Ye Filter', 'Monochrome', 'Monochrome+G Filter', 'Monochrome+R Filter', 'Monochrome+Ye Filter', 'Sepia'];
  const got = Object.fromEntries([...new Set([...film, ...mono])].map((f) => [f, labels[profileFor(f, labels)] ?? null]));
  assert.deepEqual(got, { PROVIA: 'PROVIA/Standard', ASTIA: 'ASTIA/Soft', Velvia: 'Velvia/Vivid', 'Pro Neg Std': 'Pro Neg Std', 'Pro Neg Hi': 'Pro Neg Hi', 'CLASSIC CHROME': 'CLASSIC CHROME', ETERNA: 'ETERNA/Cinema', 'CLASSIC Neg': 'CLASSIC Neg',
    'BLEACH BYPASS': 'BLEACH BYPASS', 'NOSTALGIC Neg': 'NOSTALGIC Neg', 'REALA ACE': 'REALA ACE', Monochrome: 'Monochrome', 'Monochrome+R': 'Monochrome+R Filter', 'Monochrome+Ye': 'Monochrome+Ye Filter', 'Monochrome+G': 'Monochrome+G Filter',
    Sepia: 'Sepia', ACROS: 'ACROS', 'ACROS+R': 'ACROS+R Filter', 'ACROS+Ye': 'ACROS+Ye Filter', 'ACROS+G': 'ACROS+G Filter' });
});

test('applyToEdit cleanly resets AgX, B&W, Halation, Bloom, Calibration, Ranges, Levels, Skin & Look Amount while keeping photo-owned edits', async () => {
  const { applyToEdit } = await import('../frontend/photos/app/recipe-map.js');
  const { emptyEdit } = await import('../frontend/photos/app/doc/schema.js');
  const { toState } = await import('../frontend/photos/app/doc/legacy.js');
  const base = emptyEdit('raf');
  base.light.exposure = 0.75;
  base.light.tonemap = 'agx';
  base.light.agxPreserve = 20;
  base.light.brightness = 18;
  base.levels = { black: 10, white: 240, gamma: 1.2, outBlack: 0, outWhite: 255 };
  base.color.bw = { ...base.color.bw, on: true };
  base.color.calibration = { ...base.color.calibration, redHue: 25, shadowTint: -10 };
  base.color.ranges = [/** @type {any} */ ({ id: 'r1', center: [0.5, 0.1, 0.1] })];
  base.color.skin = { hue: 5, sat: -10, lum: 5, uniformity: { hue: 0, sat: 0, lum: 0 }, pick: [0.5, 0.5] };
  base.effects.halation = { ...base.effects.halation, amount: 65 };
  base.effects.bloom = { ...base.effects.bloom, amount: 40 };
  base.look.amount = 35;
  base.geometry = { ...base.geometry, angle: 2.5 };
  base.optics.profile = false;
  base.retouch = [/** @type {any} */ ({ x: 0.2, y: 0.3, r: 0.01, sx: 0.25, sy: 0.3, feather: 50, opacity: 100, tool: 'Heal' })];

  const st = toState(base);
  const mapped = edit({ filmSimulation: 'Classic Negative', dynamicRange: 400, highlight: -2, shadow: 1, color: 4, sharpness: 0, noiseReduction: -4, clarity: -4, whiteBalance: { mode: 'Auto', red: 0, blue: 0 } }, { shotWb: [5200, 8], noise0: 25 });
  Object.assign(st.values, mapped.values);
  st.wb = mapped.wb;
  st.profile = 'CLASSIC Neg';

  const out = applyToEdit(base, st, [5200, 8]);
  // Modern look controls cleanly reset
  assert.equal(out.light.tonemap, 'standard');
  assert.equal(out.light.agxPreserve, 50);
  assert.equal(out.light.brightness, 0);
  assert.equal(out.levels, null);
  assert.equal(out.color.bw.on, false);
  assert.equal(out.color.calibration.redHue, 0);
  assert.equal(out.color.calibration.shadowTint, 0);
  assert.deepEqual(out.color.ranges, []);
  assert.equal(out.color.skin, null);
  assert.equal(out.effects.halation.amount, 0);
  assert.equal(out.effects.bloom.amount, 0);
  assert.equal(out.look.amount, 100);
  assert.deepEqual([out.wb.mode, out.wb.temp, out.wb.tint], ['shot', 5200, 8]);
  // Fuji Highlight -2 + DR400 = -44 (softer); Shadow +1 = -12 (darker/harder!)
  assert.equal(out.light.highlights, -44);
  assert.equal(out.light.shadows, -12);
  // Photo-owned state preserved
  assert.equal(out.light.exposure, 0.75);
  assert.equal(out.geometry.angle, 2.5);
  assert.equal(out.optics.profile, false);
  assert.equal(out.retouch.length, 1);
});

test('X-Trans V includes Reggie\'s Portra and Classic Cuban Negative with exact Fuji signs', async () => {
  const { readFile } = await import('node:fs/promises');
  const recipes = unpack(JSON.parse(await readFile(new URL('../frontend/photos/assets/weekly-fuji-recipes.json', import.meta.url), 'utf8')));
  const cuban = recipes.find((r) => r.id === 'x-trans-v-classic-cuban-negative');
  const reggie = recipes.find((r) => r.id === 'x-trans-v-reggie-s-portra');
  assert.ok(cuban && reggie, 'both X-Trans V favorites present');
  const ce = edit(cuban.set, { shotWb: [5500, 10], noise0: 20 });
  const re = edit(reggie.set, { shotWb: [5500, 10], noise0: 20 });
  assert.deepEqual([ce.film, ce.values.Highlights, ce.values.Shadows, ce.values.Clarity], ['CLASSIC Neg', -44, -12, -32]);
  assert.deepEqual([re.film, re.values.Highlights, re.values.Shadows, re.values.Saturation], ['CLASSIC CHROME', -12, 12, 12]);
});
