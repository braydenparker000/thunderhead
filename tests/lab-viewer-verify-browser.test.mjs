// Verify (frontend/photos/ui/viewer/verify.js; EDITOR-ARCHITECTURE.md §1.10 I1) on the real CC0 X-E5 sample (skipped
// without it), at 100 % with the area tools that read the tone mask moved (Highlights, Shadows, Clarity, Texture): on the
// working tree it passes; on a build with the line that shipped broken (engine/full.js reading the tone mask at the copy's
// scale from its corner: `f[51] = 1 / 3; f[74] = at.X / 3; f[75] = at.Y / 3;` taken out, served by a route intercept) it
// FAILS, and says it is the fitted picture it does not match (the view and the export are wrong alike there: only the
// agreement with the fitted picture catches it, as the truth harness's check does). Classic only: Starfish at 100 % takes
// a software GPU many minutes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleRaf } from './fixtures/sample-raf.mjs';
import { launch, quiet, setValues, settled, site, until, zoomTo } from '../scripts/truth/page.mjs';
import { shellReady } from './helpers/editor.mjs';

const GOLD = JSON.parse(readFileSync(new URL('../scripts/truth/golden-xe5-8509.json', import.meta.url), 'utf8'));
const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : sampleRaf().why, timeout: 2_400_000 };
const BUG = 'f[51] = 1 / 3; f[74] = at.DX / 3; f[75] = at.DY / 3;';
let server, browser, base;
before(async () => { if (opts.skip) return; ({ server, base } = await site(new URL('..', import.meta.url).pathname)); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

/** The sample open in the editor, its edit on, zoomed to 100 % at the golden's place; `broken` serves full.js without the line. */
async function at100(broken) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: GOLD.dpr, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { /** @type {any} */ (globalThis).__ed = '/photos'; try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {} });   // (__ed: where scripts/truth/page.mjs's helpers import the editor from, as its `openRaf` sets it)
  const raf = readFileSync(/** @type {string} */ (sampleRaf().file));
  await page.route('**/__truth/photo.raf', (r) => r.fulfill({ status: 200, body: raf, headers: { 'content-type': 'application/octet-stream' } }));
  if (broken) await page.route('**/lab/engine/full.js', async (r) => { const res = await r.fetch(), src = await res.text(); assert.ok(src.includes(BUG), 'the line is where it shipped'); await r.fulfill({ response: res, body: src.replace(BUG, '') }); });
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load', timeout: 300_000 });
  await shellReady(page, 300_000);
  await page.evaluate(async () => {
    const b = await (await fetch('/__truth/photo.raf')).arrayBuffer(), store = await import('/photos/app/store.js'), photo = await import('/photos/app/session.js');
    // on the classic pipeline on purpose: the bug it must catch is in the classic engine's full.js, and the 100 % view it waits for is the classic zoom's canvases (page.mjs `settled`)
    const settings = await import('/photos/app/settings.js'); await settings.ready; await settings.set('render.pipeline', 'classic');
    await store.add([new File([b], 'DSCF0001.RAF', { lastModified: 1_700_000_000_000 })], () => {});
    await photo.open(store.photos()[0].id);
    (await import('/photos/app/bus.js')).emit('library:open', { id: (await import('/photos/app/session.js')).current().id });   // the shell goes to the editor (ui/shell/start.js)
  });
  await until(() => quiet(page), 900_000, 'the photo opens with its full-size pixels');
  await setValues(page, GOLD.edit);
  await until(() => quiet(page), 600_000, 'the edit is drawn');
  await zoomTo(page, GOLD.point.u, GOLD.point.v); await settled(page, false);
  const r = await page.evaluate(async () => { const v = await import('/photos/ui/viewer/verify.js'), x = await v.verify(); if (!x) return null; const { view, exp, ...rest } = x; return rest; });
  await context.close();
  return { r, errors };
}

test('verify passes on the working tree and fails on the build with the tone-mask line taken out', opts, async () => {
  const good = await at100(false);
  console.log(`# working tree: ${JSON.stringify(good.r && { pass: good.r.pass, mean: good.r.mean, max: good.r.max, seam: good.r.seam, agree: good.r.agree, from: good.r.from })}`);
  assert.ok(good.r, 'verified'); assert.equal(good.r.pass, true, good.r.why); assert.deepEqual(good.errors, []);
  const bad = await at100(true);
  console.log(`# the shipped bug: ${JSON.stringify(bad.r && { pass: bad.r.pass, why: bad.r.why, agree: bad.r.agree })}`);
  assert.ok(bad.r, 'verified'); assert.equal(bad.r.pass, false, 'verify catches the shipped bug');
  assert.match(bad.r.why, /fitted picture/);
});
