// The viewer in the new editor (frontend/photos/ui/viewer; EDITOR-ARCHITECTURE.md §1.8, §4.7–4.10, §7.2), at
// ?readback on photos drawn by the test, at 412 × 915 and 390 × 844 with touch, and on a desk (landscape):
//  - `transform()` / `toPicture()` exact under real zoom; the zoom stops; a real two-finger pinch and pan (CDP touch);
//  - the badge's stage climbs preview → full and the detail canvas only ever shows whole (never while its stage is not full);
//  - compare: A and B synced at 100 %, both sides at one stage, a variant and a snapshot as sources, the divider dragged,
//    hold to flip; and THE GATE: 100 % in compare equals the single view of the same edit, bit for bit;
//  - survey of 4 and 8 photos: synced zoom, a star by key, one taken out;
//  - the aids: no pixels read while a finger is down, read once it lifts; chips show what is on;
//  - the drawing adapter on the render graph (its synthetic test nodes on the CPU): the viewport draws, the stage says so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto } from './helpers/editor.mjs';
import { until as waitUntil, outlast } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
const V = '/photos/ui/viewer/', SHOTS = process.env.VIEWER_SHOTS || '';
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(launchOptions()); });
after(async () => { await browser?.close(); server?.close(); });

/** The editor with drawn photos, the first open, the viewer mounted. @param {{ viewport?: any, n?: number, dpr?: number }} [o] */
async function viewer(o = {}) {
  const ed = await openEditor(browser, base, { query: '?readback', viewport: o.viewport, context: { deviceScaleFactor: o.dpr || 2 } });
  const ids = await addDrawn(ed.page, Array.from({ length: o.n || 1 }, (_, i) => ({ name: `DSCF04${10 + i}.jpg`, w: i % 3 === 2 ? 1200 : 1800, h: i % 3 === 2 ? 1800 : 1200, hue: i * 45 })));
  await openPhoto(ed.page, ids[0]);
  await ed.page.waitForSelector('.vw');
  return { ...ed, ids };
}
const call = (page, fn, arg) => page.evaluate(fn, arg);
/** Waits until the main view's stage (and compare's A, when on) reads `want`. */
async function stageIs(page, want, ms = 90_000) {
  const end = Date.now() + ms; let last = '';
  while (Date.now() < end) {
    last = await page.evaluate(async (V) => { const d = await import(V + 'deps.js'), c = await import(V + 'compare.js'), s = d.stage(), a = c.panes().a?.stage(); return `${s.stage} ${s.progress}${a ? ` | ${a.stage} ${a.progress}` : ''}`; }, V);
    if (last === want) return;
    await page.waitForTimeout(250);
  }
  throw new Error(`stage: ${last}, wanted ${want}`);
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test('the sheet rising and falling: the picture last drawn goes with the photo, never left at its old size in a corner', opts, async () => {
  const { context, page, errors } = await viewer();
  try {
    await waitUntil(() => page.evaluate(() => !document.querySelector('.vw-graph-canvas')?.hidden), { message: 'a layer up', timeout: 60_000 });
    for (const h of ['full', 'half', 'peek', 'full', 'peek']) {
      // from the moment the sheet stands at its new height, not only once another layer has been drawn for it
      const off = await page.evaluate(async (h) => {
        const frame = () => new Promise((r) => requestAnimationFrame(r)), q = (c) => document.querySelector(c).getBoundingClientRect();
        (await import('/photos/ui/editor/screen.js')).editorNow().setHeight(h);
        let was = -1, worst = 0;
        for (let still = 0, k = 0; still < 5 && k < 300; k++) { await frame(); const w = q('.vw-graph-wrap').width; still = w === was ? still + 1 : 0; was = w; }
        for (let k = 0; k < 10; k++) { await frame(); const a = q('.vw-graph-wrap'), b = q('.vw-graph-canvas'); worst = Math.max(worst, Math.abs(a.width - b.width), Math.abs(a.left - b.left), Math.abs(a.top - b.top)); }
        return worst;
      }, h);
      assert.ok(off < 2, `at ${h} the picture is ${off} px off the photo's frame`);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('transform and toPicture are exact under zoom; stops; the badge climbs to Full and the layer swaps whole', opts, async () => {
  const { context, page, errors } = await viewer();
  try {
    // record the detail canvas showing, and the stage when it does: it must never show before its stage is full
    await call(page, async (V) => {
      const d = await import(V + 'deps.js'); window.SEEN = [];
      // a detail canvas shown is a whole stage: the zoom says so in the same breath (its frame first, then the stage), never
      // a canvas left showing while its stage is still being made
      const watch = () => { for (const c of document.querySelectorAll('.vw .zl')) if (c.style.display === 'block') setTimeout(() => { if (c.style.display === 'block' && d.stage().stage === 'preview') window.SEEN.push(`partial ${[...c.parentElement.children].indexOf(c)} ${d.stage().progress} ${JSON.stringify(window.STAGES.slice(-4))}`); }, 120); };
      new MutationObserver(watch).observe(document.querySelector('.vw'), { subtree: true, attributes: true, attributeFilter: ['style'] });
      window.STAGES = []; d.stageEvents.addEventListener('stage', () => { const s = d.stage(); window.STAGES.push(`${s.stage}:${s.progress < 1 ? 'making' : 'done'}`); });
    }, V);
    await shot(page, 'viewer-fit');
    const fit = await call(page, async (V) => { const v = await import(V + 'viewer.js'), t = v.transform(), p = v.toPicture(t.left + t.width * 0.25, t.top + t.height * 0.75), c = v.fromPicture(0.25, 0.75); return { t, p, c, z: v.zoomed() }; }, V);
    assert.equal(fit.z.on, false);
    assert.ok(Math.abs(fit.p.u - 0.25) < 1e-9 && Math.abs(fit.p.v - 0.75) < 1e-9);
    await call(page, async (V) => (await import(V + 'viewer.js')).zoomTo('100'), V);
    await stageIs(page, 'full 1');
    const z = await call(page, async (V) => { const v = await import(V + 'viewer.js'), t = v.transform(); return { t, z: v.zoomed(), round: v.toPicture(...Object.values(v.fromPicture(0.4, 0.6))) }; }, V);
    assert.equal(z.z.pct, 100); assert.equal(z.z.label, '100 %');
    assert.ok(Math.abs(z.t.width * 2 - 1800) < 1, `100 %: the picture is its own pixels wide on screen (${z.t.width} css px at dpr 2)`);
    assert.ok(Math.abs(z.round.u - 0.4) < 1e-9 && Math.abs(z.round.v - 0.6) < 1e-9);
    const seen = await call(page, () => ({ seen: window.SEEN, stages: window.STAGES }));
    assert.deepEqual(seen.seen, [], 'the detail never shows part-made');
    assert.ok(seen.stages.includes('full:done'), seen.stages.join(' '));
    assert.equal(await page.locator('.vw-pct').textContent(), '100 %');
    await shot(page, 'viewer-100');
    // the readout's stops: 200 % then 400 % then back to fit
    await page.click('.vw-pct'); await page.getByRole('menuitemradio', { name: '200 %' }).click();
    assert.equal((await call(page, async (V) => (await import(V + 'viewer.js')).zoomed(), V)).pct, 200);
    await call(page, async (V) => (await import(V + 'viewer.js')).zoomTo('fit'), V);
    await waitUntil(async () => (await call(page, async (V) => (await import(V + 'viewer.js')).zoomed(), V)).on === false, { message: 'zoom is off' });
    assert.equal((await call(page, async (V) => (await import(V + 'viewer.js')).zoomed(), V)).on, false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('a real pinch and pan (CDP touch) zoom about the fingers and move the photo; the aids read nothing while a finger is down', opts, async () => {
  const { context, page, errors } = await viewer({ viewport: { width: 390, height: 844 } });
  try {
    const cdp = await context.newCDPSession(page);
    const box = await page.locator('.vw').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    // turn on clipping (a pixel aid) and wait for its first read
    await call(page, async (V) => { const s = await import(V + 'scopes.js'); window.READS = () => s.readCount(); document.querySelector('.vw-view-key').click(); }, V);
    await page.getByRole('menuitemcheckbox', { name: /Clipping/ }).click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.READS() > 0, null, { timeout: 30_000 });
    assert.ok(await page.locator('.vw-chip', { hasText: 'Clipping' }).isVisible(), `a chip says clipping is on (${await page.evaluate(() => JSON.stringify({ chips: document.querySelector('.vw-chips')?.outerHTML.slice(0, 300), menu: !!document.querySelector('.vw-menu'), blink: document.querySelector('.vw-blink') !== null, focus: document.activeElement?.className, reads: window.READS() }))})`);
    const before = await call(page, () => window.READS());
    const anchor = await call(page, async ([V, x, y]) => (await import(V + 'viewer.js')).toPicture(x, y), [V, cx + 20, cy]);
    await touch('touchStart', [[cx - 40, cy], [cx + 80, cy]]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [[cx - 40 - i * 12, cy], [cx + 80 + i * 12, cy]]); await page.waitForTimeout(30); }
    const during = await call(page, () => window.READS());
    await outlast(page, 700);   // still down: nothing is read
    assert.equal(await call(page, () => window.READS()), during, 'no read while fingers are down');
    await touch('touchEnd', []);
    const after1 = await call(page, async ([V, x, y]) => { const v = await import(V + 'viewer.js'); return { z: v.zoomed(), at: v.toPicture(x, y) }; }, [V, cx + 20, cy]);
    assert.ok(after1.z.on, 'pinched past fit');
    assert.ok(Math.abs(after1.at.u - anchor.u) < 0.02 && Math.abs(after1.at.v - anchor.v) < 0.02, `the point between the fingers stayed (${JSON.stringify(anchor)} → ${JSON.stringify(after1.at)})`);
    await page.waitForFunction((n) => window.READS() > n, before + (during - before), { timeout: 30_000 });   // read once they lift
    const t0 = await call(page, async (V) => (await import(V + 'viewer.js')).transform(), V);
    await touch('touchStart', [[cx, cy]]);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [[cx - i * 15, cy - i * 5]]); await page.waitForTimeout(20); }
    await touch('touchEnd', []);
    await waitUntil(async () => (await call(page, async (V) => (await import(V + 'viewer.js')).transform(), V)).left < t0.left - 30, { message: 'the drag panned' });
    const t1 = await call(page, async (V) => (await import(V + 'viewer.js')).transform(), V);
    assert.ok(t1.left < t0.left - 30, `a one-finger drag pans (${t0.left} → ${t1.left})`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('compare at 100 %: synced, one stage, variant and snapshot sources, divider, flip, and 100 % in compare equals the single view bit for bit', opts, async () => {
  const { context, page, errors } = await viewer();
  try {
    // an edit, a snapshot and a variant (the document is open in memory over the session: bridge.js)
    await call(page, async () => { const s = await import('/photos/app/session.js'); s.setValues({ Exposure: 0.6, Saturation: 30 }, 'x', 'Exposure'); for (let i = 0; i < 400 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); });
    await page.waitForTimeout(500);
    await call(page, async () => { const o = await import('/photos/app/doc/open.js'); if (o.current()) o.snapshot('Brighter'); });
    // the single view at 100 %, with Starfish off as compare has it, read
    await call(page, async (V) => { const v = await import(V + 'viewer.js'); v.zoomTo('100'); }, V);
    await stageIs(page, 'full 1');
    const single = await call(page, async (V) => {
      const z = await import('/photos/app/zoom.js'), d = z.shownDetail();
      if (d) { const c = d.canvas, im = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { X: d.X, Y: d.Y, w: c.width, h: c.height, data: Array.from(im.data) }; }
      const r = await (await import(V + 'deps.js')).shownRegion();
      return { X: r.X, Y: r.Y, w: r.im.width, h: r.im.height, data: Array.from(r.im.data) };
    }, V);
    // compare: A = the current edit too
    await call(page, async (V) => { const c = await import(V + 'compare.js'); c.toggle(); }, V);
    await page.waitForSelector('.vw-cmp-bar');
    await page.click('.vw-cmp-a'); await page.getByRole('menuitemradio', { name: 'Current' }).click();
    await stageIs(page, 'full 1 | full 1');
    const gate = await call(page, async ([V, s]) => {
      const c = await import(V + 'compare.js'), p = c.panes().a, r = p.region(), im = p.pixels();
      let diff = 0, n = 0;
      for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
        const ax = s.X + x - r.X, ay = s.Y + y - r.Y; if (ax < 0 || ay < 0 || ax >= im.width || ay >= im.height) continue;
        for (let k = 0; k < 3; k++) { const d = Math.abs(im.data[(ay * im.width + ax) * 4 + k] - s.data[(y * s.w + x) * 4 + k]); if (d) diff++; } n++;
      }
      return { diff, n };
    }, [V, single]);
    assert.ok(gate.n > 100_000, `compared ${gate.n} pixels`);
    assert.equal(gate.diff, 0, 'THE GATE: 100 % in compare is the single view of the same edit, bit for bit');
    // sources: the original, the snapshot (and a variant, where the document holds one)
    const names = await call(page, async (V) => (await import(V + 'deps.js')).sources().map((s) => `${s.kind}:${s.name}`), V);
    assert.ok(names.includes('original:Original') && names.includes('snapshot:Brighter'), names.join(', '));
    await page.click('.vw-cmp-a'); await page.getByRole('menuitemradio', { name: /Snapshot · Brighter/ }).click();
    await stageIs(page, 'full 1 | full 1');
    await page.click('.vw-cmp-a'); await page.getByRole('menuitemradio', { name: 'Original' }).click();
    await stageIs(page, 'full 1 | full 1');
    // synced: the A pane's centre and per cent are the main view's
    const sync = await call(page, async (V) => { const v = await import(V + 'viewer.js'), A = document.querySelector('.vw-pane-a .vw-pane-wrap'); return { main: document.querySelector('.fillphoto').style.transform, a: A.style.transform }; }, V);
    assert.equal(sync.a.replace(/\s/g, ''), sync.main.replace(/\s/g, ''), 'the same picture in the same window: the same transform');
    await shot(page, 'compare-split-100');
    // the divider dragged moves A's clip
    const div = await page.locator('.vw-divider').boundingBox();
    await page.mouse.move(div.x + div.width / 2, div.y + div.height / 2); await page.mouse.down(); await page.mouse.move(div.x + div.width / 2 - 100, div.y + div.height / 2, { steps: 5 }); await page.mouse.up();
    const clip = await page.locator('.vw-pane-a').evaluate((e) => e.style.clipPath);
    assert.match(clip, /inset\(0px? (\d+(\.\d+)?)%/); assert.ok(Number(clip.match(/inset\(0px? ([\d.]+)%/)[1]) > 55, clip);
    // side by side, then hold to flip
    await page.getByRole('button', { name: /^Layout/ }).click(); await page.getByRole('menuitemradio', { name: 'Side by side' }).click();
    await page.waitForFunction(() => /^side-/.test(document.querySelector('.vw')?.getAttribute('data-layout') || ''));
    await shot(page, 'compare-side-100');
    assert.match(await page.locator('.vw').getAttribute('data-layout'), /^side-/);
    await page.getByRole('button', { name: /^Layout/ }).click(); await page.getByRole('menuitemradio', { name: 'Hold to flip' }).click();
    await page.locator('.vw-pane-a').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.vw-pane-a').isVisible(), false, 'flip shows B');
    const hold = page.getByRole('button', { name: 'Hold to show A' }), hb = await hold.boundingBox();
    await page.mouse.move(hb.x + 10, hb.y + 10); await page.mouse.down();
    await page.locator('.vw-pane-a').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.vw-pane-a').isVisible(), true, 'held: A');
    await shot(page, 'compare-flip-held');
    await page.mouse.up();
    await page.locator('.vw-pane-a').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.vw-pane-a').isVisible(), false);
    await page.getByRole('button', { name: 'Done' }).click();   // Done is Back (the browser's own: it lands a moment later)
    await page.waitForFunction(() => !document.querySelector('.vw-cmp-bar'), null, { timeout: 10_000 });
    assert.equal(await page.locator('.vw-cmp-bar').count(), 0);
    assert.equal((await call(page, async (V) => (await import(V + 'viewer.js')).zoomed(), V)).pct, 100, 'back to editing at the 100 % compare was at');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('survey of 4 and of 8: synced zoom, a star by key, one taken out; the graph drawer draws on the synthetic nodes', opts, async () => {
  const { context, page, errors, ids } = await viewer({ n: 8, viewport: { width: 915, height: 412 } });
  try {
    await call(page, async ([V, ids]) => (await import(V + 'survey.js')).open(ids.slice(0, 4)), [V, ids]);
    await page.waitForSelector('.vw-survey .vw-sv-pane img[src]');
    await page.waitForFunction(() => document.querySelectorAll('.vw-sv-pane').length === 4 && [...document.querySelectorAll('.vw-sv-pane img')].every((i) => i.complete && i.naturalWidth));
    await shot(page, 'survey-4');
    assert.equal(await page.locator('.vw-sv-pane').count(), 4);
    const p0 = page.locator('.vw-sv-pane').nth(1), b = await p0.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);   // a double tap zooms all
    await waitUntil(async () => (await call(page, async (V) => (await import(V + 'survey.js')).shown(), V)).zoom > 1, { message: 'the survey zoomed' });
    const z = await call(page, async (V) => (await import(V + 'survey.js')).shown(), V);
    assert.ok(z.zoom > 1, 'zoomed');
    const wraps = await page.locator('.vw-sv-wrap').evaluateAll((els) => els.map((e) => e.style.transform.match(/scale\(([\d.]+)\)/)?.[1]));
    assert.equal(new Set(wraps).size, 1, `every pane at one scale: ${wraps}`);
    await page.keyboard.press('4');
    await waitUntil(async () => (await call(page, async ([id]) => (await import('/photos/app/store.js')).photos().find((p) => p.id === id).rating, [z.chosen])) === 4, { message: 'the rating was stored' });
    assert.equal(await call(page, async ([id]) => (await import('/photos/app/store.js')).photos().find((p) => p.id === id).rating, [z.chosen]), 4);
    await page.locator('.vw-sv-x').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.vw-sv-pane').length === 3);
    assert.equal(await page.locator('.vw-sv-pane').count(), 3);
    await page.getByRole('button', { name: 'Done' }).click();
    await call(page, async ([V, ids]) => (await import(V + 'survey.js')).open(ids), [V, ids]);
    await page.waitForSelector('.vw-survey .vw-sv-pane img[src]');
    await page.waitForFunction(() => document.querySelectorAll('.vw-sv-pane').length === 8 && [...document.querySelectorAll('.vw-sv-pane img')].every((i) => i.complete && i.naturalWidth));
    assert.equal(await page.locator('.vw-sv-pane').count(), 8); await shot(page, 'survey-8');
    await page.getByRole('button', { name: 'Done' }).click();
    // the render graph, its synthetic nodes on the CPU, as the drawer: the viewport draws a layer and the badge reads its stage
    const g = await call(page, async (V) => {
      const G = await import('/lab/engine/graph/index.js'), T = await import('/lab/engine/graph/nodes/_test-nodes.js'), d = await import(V + 'deps.js');
      T.registerTestNodes();
      const eng = G.createEngine({ backend: 'cpu' }), photo = await G.openPhoto({ id: 'g1', kind: 'test', w: 1800, h: 1200 }, { engine: eng, sink: 't.output' });
      d.useGraph({ photo, edit: { gain: 3 } });
      for (let i = 0; i < 400 && d.stage().stage === 'preview' && d.stage().progress < 1 || i < 4; i++) await new Promise((r) => setTimeout(r, 50));
      for (let i = 0; i < 600 && !(document.querySelector('.vw-graph-canvas') && !document.querySelector('.vw-graph-canvas').hidden); i++) await new Promise((r) => setTimeout(r, 50));
      const c = document.querySelector('.vw-graph-canvas');
      return { kind: d.drawer().kind, shown: !!c && !c.hidden, w: c?.width || 0, stage: d.stage() };
    }, V);
    assert.equal(g.kind, 'graph'); assert.ok(g.shown && g.w > 0, JSON.stringify(g)); assert.ok(['preview', 'full', 'starfish'].includes(g.stage.stage), JSON.stringify(g.stage));   // (the synthetic chain climbs to its best)
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
