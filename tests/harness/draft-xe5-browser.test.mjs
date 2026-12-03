// The fitted draft's crispness on the public CC0 X-E5 RAF (the made-up photo's case: tests/lab-graph-draft-browser.test.mjs):
// at L1, the better copy kept (the editor's usual state, so draft and settled read the same copy), the draft carries the
// fitted sharpening with the settled view's settings, so its high-pass energy (the mean square of each pixel's brightness
// against its 3 × 3 mean) is the settled view's within 5 %, at Sharpening 40 and 100 (without the pass, 2026-12-03:
// 0.80 and 0.59). By default on a 1920 × 1278 sensor window (tests/helpers/real-crop.mjs); TH_FULL=1 for the whole file.
// A harness check, run by hand: `npm run test:harness`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../../scripts/serve.mjs';
import { launch, prepare, rafPath, report } from '../helpers/real-crop.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 1_800_000 };
let server, browser;
before(async () => { if (opts.skip) return; server = await serve(0); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

test('X-E5: the fitted draft is as crisp as the settled view (high-pass energy within 5 %)', { ...opts, skip: opts.skip || rafPath().why || false }, async () => {
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`, { waitUntil: 'load' });
  const real = await prepare(page, { log: (m) => console.log(`fixture: ${m}`) });
  const r = await page.evaluate(async () => {
    await import('/lab/engine/graph/nodes/sensor-all.js'); for (const n of ['warp', 'analysis', 'masks', 'develop', 'finish', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const G = await import('/lab/engine/graph/index.js'), S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js');
    const photo = await G.openPhoto({ id: 'xe5-draft', kind: 'raf', decoded: /** @type {any} */ (globalThis).__real.decoded });
    photo.meta.copyKept = true;
    const O = { space: 'srgb', depth: 8, dither: true };
    const hp = (/** @type {any} */ g) => {
      const b = new Uint8Array(g.words.buffer, g.words.byteOffset, g.words.byteLength), w = g.rect.w, h = g.rect.h, L = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) L[i] = 0.2126 * b[i * 4] + 0.7152 * b[i * 4 + 1] + 0.0722 * b[i * 4 + 2];
      let s = 0, n = 0;
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let m = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) m += L[(y + j) * w + x + i]; const d = L[y * w + x] - m / 9; s += d * d; n++; }
      return s / n;
    };
    const out = /** @type {any} */ ({});
    for (const amount of [40, 100]) {
      const edit = P.setAt(S.emptyEdit(), 'detail.sharpen.amount', amount, () => ({}));
      const settled = hp(await photo.render({ edit, region: 'all', level: 1, tier: 'full', purpose: 'view', output: O }));
      const draft = hp(await photo.render({ edit, region: 'all', level: 1, tier: 'draft', purpose: 'view', output: O }));
      out[amount] = { settled, draft, ratio: draft / settled };
    }
    return out;
  });
  console.log('X-E5', JSON.stringify(r));
  report('harness-draft-crisp', { size: real.size, ...r });
  for (const [a, v] of Object.entries(r)) assert.ok(v.ratio >= 0.95 && v.ratio <= 1.05, `Sharpening ${a}: the draft's fine detail is ${v.ratio.toFixed(3)} of the settled view's`);
  await page.close();
});
