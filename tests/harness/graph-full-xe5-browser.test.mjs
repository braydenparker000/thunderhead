// The render graph on the public CC0 X-E5 RAF through the real sensor nodes (docs/design/EDITOR-ARCHITECTURE.md §1.3–§1.5,
// §9.1; the known photo's cases are tests/lab-graph-full-browser.test.mjs): with the 4 GB phone's budget (budget.js
// TABLE.small, 480 MB) a 100 % region at L0 made preview → full without the whole detail layer, never above the budget,
// and the 100 % view equals the export of that region (I1). A harness check, not part of `npm test` or CI's slow suite.
// By default it runs on a 1920 × 1278 sensor window of the RAF (tests/helpers/real-crop.mjs: real sensor values, the real
// X-Trans pattern and levels, no lens correction; about 1/16 of the pixels, seconds to open, the window cached between
// runs); TH_FULL=1 (or `--full`) runs the whole 40 MP file, which takes 30 minutes and more on a software GPU.
// Run by hand: `npm run test:harness` (TH_RAF=<any local RAF> to use another file).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../../scripts/serve.mjs';
import { FULL, launch, prepare, rafPath, report } from '../helpers/real-crop.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 1_800_000 };
let server, browser;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });
const pageOn = async (path) => {
  const p = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  p.on('pageerror', (e) => console.log('page error:', e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await p.goto(`http://127.0.0.1:${server.address().port}${path}`, { waitUntil: 'load' });
  return p;
};
const NODES = ['warp', 'analysis', 'masks', 'develop', 'finish', 'output'];

test('X-E5: a 100 % region at L0, preview → full, inside the 4 GB phone\'s budget; the view equals the export (I1)', { ...opts, skip: opts.skip || rafPath().why || false }, async () => {
  const page = await pageOn('/lab/engine/graph/keys.js?readback');
  const real = await prepare(page, { log: (m) => console.log(`fixture: ${m}`) });   // the window (default) or the whole file (TH_FULL=1): `__real.decoded`
  const r = await page.evaluate(async (NODES) => {
    await import('/lab/engine/graph/nodes/sensor-all.js'); for (const n of NODES) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js'), V = await import('/lab/engine/graph/verify.js');
    const S = await import('/photos/app/doc/schema.js'), d = /** @type {any} */ (globalThis).__real.decoded;
    const budget = B.createBudget({ limit: 480 << 20 }), device = (await dv.acquire()).device;
    const eng = G.createEngine({ backend: be.gpuBackend(device), budget });
    const photo = await G.openPhoto({ id: 'xe5-full', kind: 'raf', decoded: d }, { engine: eng });
    const edit = S.emptyEdit(), [pw, ph] = photo.size(edit), out = /** @type {any} */ ({ picture: [pw, ph], caps: budget.caps });
    const region = { x: Math.round(pw / 2) - 192, y: Math.round(ph / 2) - 256, w: 384, h: 512 };
    for (const tier of ['preview', 'full']) {
      const t0 = performance.now(), g = await photo.render({ edit, region, level: 0, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false });
      out[tier] = { rect: g.rect, tier: g.tier, ms: Math.round(performance.now() - t0), peak: budget.stats.peak, refused: budget.stats.refused, used: budget.stats.used };
    }
    const edge = { x: 0, y: Math.round(ph / 2), w: 128, h: 128 }, ge = await photo.render({ edit, region: edge, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false });
    out.edge = { rect: ge.rect, peak: budget.stats.peak };
    const i1 = await V.viewEqualsExport(photo, edit, { x: region.x + 64, y: region.y + 64, w: 192, h: 160 }, 'full');
    out.I1 = { ok: i1.ok, develop: i1.develop.same, encoded: i1.encoded.max };
    out.peak = budget.stats.peak; out.limit = budget.limit;
    return out;
  }, NODES);
  console.log('X-E5', FULL ? 'full file' : `window ${real.size.join('x')}`, JSON.stringify(r));
  report('harness-graph-full', { size: real.size, ...r });
  assert.ok(r.peak <= r.limit, `the budget was never passed: ${r.peak} of ${r.limit}`);
  assert.equal(r.full.tier, 'full');
  assert.ok(r.I1.ok, JSON.stringify(r.I1));
  await page.close();
});
