// The 100 % view's kept tiles (frontend/lab/engine/tile-cache.js, full.js). What the demosaic or the network makes
// of the sensor is kept a tile at a time on a fixed grid of the sensor: a pan, and a pan back, makes only the tiles
// it has not got, each once; an edit of tone or colour makes none (nor lays anything out again: only the frame pass
// runs); what a tile was made from (the Noise dial for the network, a retouch spot) makes it again; the picture
// laid together from tiles is the one a view with no tiles makes of the whole rectangle, to the last value; and the
// tiles never take more than their budget, however long the pan. On the known photo (known.js), on the software GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 420_000 };
let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

/** Runs `body` on the test bench's page with the known photo developed and on the GPU: `big` its full size, `eng` its engine. */
async function bench(body, arg, query = '') {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback${query}`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(`(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const T = (await import('/lab/engine/tile-cache.js')).T, M = (await import('/lab/engine/gpu-memory.js')).memory;
    const k = known(960, 3200), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const look = { sharpen: 0.4, noise: 0.5, colorNoise: 0.25, fit: false };
    await eng.render(0.25, 1, look);
    const big = await full(eng, k, k.mosaic.slice());
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    // the tiles a sensor rectangle touches, by name
    const touched = (at, into) => { for (let y = Math.floor(at.ry / T); y <= Math.floor((at.ry + at.rh - 1) / T); y++) for (let x = Math.floor(at.rx / T); x <= Math.floor((at.rx + at.rw - 1) / T); x++) into.add(x + ',' + y); return into; };
    // a view with no tiles at all (none fit under the budget): each rectangle made whole from the sensor, as before
    const bare = async (best) => { const was = M.budget; M.budget = M.used + 1; try { return await big.view(240, 240, null, true, false, best); } finally { M.budget = was; } };
    try { return await (${body})({ eng, big, look, same, touched, bare, T, M, arg: ${JSON.stringify(arg ?? null)} }); } finally { big.dispose(); eng.dispose(); }
  })()`);
  await page.close();
  return { r, errors };
}

for (const best of [false, true]) {
  const way = best ? 'the network' : 'the usual demosaic';
  test(`${way}: a pan and a pan back make each tile once; tone and colour make none; Noise and a spot make them again; the picture is the whole rectangle's`, opts, async () => {
    const { r, errors } = await bench(async ({ eng, big, look, same, touched, bare, arg }) => {
      const v = await big.view(240, 240, null, true, false, arg), plain = await bare(arg), seen = new Set(), log = [];
      const shot = async (x, y, pace = false) => { v.rest(); const at = await v.region(x, y, 240, 240, null, pace ? {} : null); touched(at, seen); return { at, px: [...(await v.read()).data] }; };
      const truth = async (x, y) => { plain.rest(); await plain.region(x, y, 240, 240); return [...(await plain.read()).data]; };
      const note = (what) => log.push({ what, demosaic: v.stats.demosaic, kept: v.stats.kept, laid: v.stats.laid, made: v.tiles.stats.made });
      // a pan across, a part at a time as the screen's are (and once all at once), and back over the same places
      const path = [[300, 300], [420, 300], [540, 360], [540, 480, true], [420, 420, true], [300, 300], [420, 300, true]], right = [];
      for (const [x, y, pace] of path) { const s = await shot(x, y, pace); right.push(same(s.px, await truth(x, y))); note(`pan ${x},${y}`); }
      const panned = { made: v.tiles.stats.made, tiles: seen.size, right };
      // tone, then colour: nothing made or laid out again, only the frame; and the picture is still the whole rectangle's
      const before = (await shot(420, 300)).px; note('again');
      await eng.render(0.75, 1.3, look); const toned = (await shot(420, 300)).px; note('tone');
      await eng.render(0.75, 1.3, { ...look, saturation: 0.4, vibrance: -0.2 }); const coloured = (await shot(420, 300, true)).px; note('colour');
      const edits = { changed: [!same(before, toned), !same(toned, coloured)], right: same(coloured, await truth(420, 300)) };
      // the Noise dial: the network is told of it as it makes the colours, so its tiles are made again; the usual way's are not
      await eng.render(0.75, 1.3, { ...look, saturation: 0.4, vibrance: -0.2, noise: 0.9 }); const noisy = (await shot(420, 300)).px; note('noise');
      const noise = { right: same(noisy, await truth(420, 300)) };
      // a retouch spot: every tile is made again (a spot moves what the sensor says round it)
      eng.setGeometry({ distortion: 0, vignetting: 0, crop: null, spots: [{ x: 0.45, y: 0.4, r: 0.03, sx: 0.6, sy: 0.6, tool: 'Heal', feather: 0.5, opacity: 1 }] });
      const healed = (await shot(420, 300)).px; note('spot');
      const spot = { right: same(healed, await truth(420, 300)), changed: !same(healed, noisy) };
      // a geometry change that moves neither the rectangle nor a spot on the sensor keeps the tiles (the sensor's colours do
      // not depend on how they are laid out): here the lens's vignetting, undone in the layout
      eng.setGeometry({ distortion: 0, vignetting: 0.8, crop: null, spots: [{ x: 0.45, y: 0.4, r: 0.03, sx: 0.6, sy: 0.6, tool: 'Heal', feather: 0.5, opacity: 1 }] });
      const bent = (await shot(420, 300)).px; note('bent');
      const geo = { right: same(bent, await truth(420, 300)), changed: !same(bent, healed) };
      const out = { panned, edits, noise, spot, geo, log, bare: plain.tiles, slots: v.tiles.slots };
      v.dispose(); plain.dispose();
      return out;
    }, best);
    const at = (what) => r.log.find((l) => l.what === what), was = (what) => r.log[r.log.findIndex((l) => l.what === what) - 1];
    assert.equal(r.bare, null, 'the view to compare with keeps no tiles');
    assert.deepEqual(r.panned.right, r.panned.right.map(() => true), `each place of the pan is the whole rectangle's picture, to the last value (${r.panned.right})`);
    assert.equal(r.panned.made, r.panned.tiles, `${r.panned.tiles} tiles touched by the pan, each made once (${JSON.stringify(r.log)})`);
    const [, , , , gone, back, back2] = r.log;
    assert.deepEqual([back.kept, back2.kept, back.made, back2.made, back2.demosaic], [gone.kept + 1, gone.kept + 2, gone.made, gone.made, gone.demosaic], `back over the same places, laid together from kept tiles alone (${JSON.stringify(r.log)})`);
    assert.deepEqual(r.edits.changed, [true, true], 'tone and colour change the picture');
    for (const what of ['tone', 'colour']) {
      assert.deepEqual([at(what).demosaic, at(what).made, at(what).kept], [was(what).demosaic, was(what).made, was(what).kept], `${what}: no demosaic, no network, no tile`);
      assert.equal(at(what).laid, was(what).laid + 1, `${what}: nothing laid out again, only the frame pass`);
    }
    assert.ok(r.edits.right && r.noise.right && r.spot.right && r.geo.right, 'after each change, the whole rectangle\'s picture');
    if (best) assert.ok(at('noise').made > at('colour').made, 'the network is told of the Noise dial: its tiles are made again');
    else assert.deepEqual([at('noise').made, at('noise').kept], [at('colour').made, at('colour').kept + 1], 'the usual way\'s noise reduction comes after the tiles: laid together again, none made');
    assert.ok(at('spot').made > at('noise').made && r.spot.changed, 'a retouch spot makes the tiles again');
    assert.ok(at('bent').made === at('spot').made && r.geo.changed, 'a geometry change that moves no spot makes none (and changes the picture)');
    assert.deepEqual(errors, []);
  });
}

test('however long the pan, the tiles stay within their budget, and the picture is right', opts, async () => {
  const { r, errors } = await bench(async ({ big, same, bare, T, M }) => {
    // the tiles' budget held to 4 MB (?tiles=4): about two screens' worth, of a photo of a hundred tiles
    const slot = T * T * 8, v = await big.view(240, 240, null, true);
    const plain = await bare(false), wrong = [], held = [];
    let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 40; i++) {
      const x = Math.round(rnd() * 720), y = Math.round(rnd() * 720);
      v.rest(); await v.region(x, y, 240, 240, null, i % 3 ? {} : null); held.push(v.tiles.held);
      if (i % 8 === 7) { plain.rest(); await plain.region(x, y, 240, 240); if (!same([...(await v.read()).data], [...(await plain.read()).data])) wrong.push(i); }
    }
    const out = { slots: v.tiles.slots, bytes: v.tiles.bytes, most: Math.max(...held), evicted: v.tiles.stats.evicted, made: v.tiles.stats.made, wrong, slot, room: 4 * 1024 * 1024, used: [M.used, M.peak] };
    v.dispose(); plain.dispose();
    return out;
  }, null, '&tiles=4');
  assert.ok(r.bytes === r.slots * r.slot && r.bytes <= r.room, `the slots are within the budget: ${r.slots} of ${r.slot} bytes (${r.bytes} of ${r.room})`);
  assert.ok(r.most <= r.slots, `never more tiles than slots (${r.most} of ${r.slots})`);
  assert.ok(r.evicted > 0 && r.made > r.slots, `the pan needed more than the budget holds, so tiles were given up (${r.evicted} of ${r.made})`);
  assert.deepEqual(r.wrong, [], 'and every picture checked is the whole rectangle\'s');
  assert.deepEqual(errors, []);
});
