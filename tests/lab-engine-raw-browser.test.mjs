// The RAW stage as the browser runs it (frontend/lab/engine/pkg/ and pkg-threads/, engine/raw): the decode worker
// opens a real RAF (raw.pixls.us's public CC0 X-E5 sample, which tests/lightcraft-lab.test.mjs fetches into the temp
// folder; skipped without it) on one thread when the page is not cross-origin isolated and on a pool of them when it
// is, and both builds give the same editing copy, bit for bit. Its 3 x 3 cells start where green is at each cell's
// corners and centre, so the pattern from the copy's origin is vkdt's own layout (demosaic.js's phase 0, 0); the
// sensor's pixels line up with the copy three to one (binned again in JS they make the same copy); the metadata is JSON.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const RAF = join(tmpdir(), 'th-photos-engine-sample', 'xe5-8509.raf');
const LAYOUT = '101121212010101121121101010212121101';
const opts = { skip: process.env.SITE_URL ? 'local only' : !existsSync(RAF) && 'the sample RAF is not here', timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

/** Decodes the sample in the decode worker, on a page that is cross-origin isolated or not. */
async function decoded(isolated) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const raf = readFileSync(RAF);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/sample.raf') return route.fulfill({ body: raf, contentType: 'application/octet-stream' });
    const r = await route.fetch();
    const headers = { ...r.headers() };
    if (isolated) { headers['cross-origin-embedder-policy'] = 'require-corp'; headers['cross-origin-opener-policy'] = 'same-origin'; }
    return route.fulfill({ response: r, headers });
  });
  await page.goto(`${base}/lab/engine/NOTICES.txt`);
  const got = await page.evaluate(async () => {
    const hex = async (/** @type {ArrayBufferView} */ v) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', v))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const buf = await (await fetch('/sample.raf')).arrayBuffer();
    const w = new Worker('/lab/engine/decode-worker.js', { type: 'module' });
    const out = /** @type {any} */ ({});
    await new Promise((done, fail) => {
      w.onerror = (e) => fail(new Error(e.message));
      w.onmessage = (e) => { if (e.data.error) fail(new Error(e.data.error)); if (e.data.proxy) Object.assign(out, e.data); if (e.data.mosaic) { out.mosaic = e.data.mosaic; done(); } };
      w.postMessage({ buf, full: true, tag: 1 }, [buf]);
    });
    w.terminate();
    const { binned } = await import('/lab/engine/stack.js');
    const again = binned(out.mosaic, out.meta);
    let off = 0; for (let i = 0; i < again.length; i++) off = Math.max(off, Math.abs(again[i] - out.proxy[i]));
    return { isolated: crossOriginIsolated, threads: out.threads, threadsError: out.threadsError, meta: out.meta, width: out.width, height: out.height, proxyLength: out.proxy.length, proxy: await hex(out.proxy), mosaicLength: out.mosaic.length, mosaic: await hex(out.mosaic), off, decodeMs: Math.round(out.decodeMs) };
  });
  await context.close();
  return got;
}

test('both builds decode the sample to the same copy, its cells centred and lined up with the sensor\'s pixels', opts, async () => {
  const one = await decoded(false), many = await decoded(true);
  console.log(`# one thread ${one.decodeMs} ms; ${many.threads} threads ${many.decodeMs} ms`);
  assert.equal(one.isolated, false);
  assert.equal(one.threads, 1);
  assert.equal(many.isolated, true);
  assert.ok(many.threads > 1, `the threads build ran (${many.threadsError})`);
  for (const r of [one, many]) {
    assert.equal(r.meta.cfa, LAYOUT, 'green at every cell\'s corners and centre: vkdt\'s layout from the origin');
    assert.equal(r.meta.cfaWidth, 6);
    assert.equal(r.width, r.meta.proxyWidth);
    assert.equal(r.meta.fullWidth, r.width * 3);
    assert.equal(r.meta.fullHeight, r.height * 3);
    assert.equal(r.proxyLength, r.width * r.height * 4);
    assert.equal(r.mosaicLength, r.meta.fullWidth * r.meta.fullHeight);
    assert.ok(r.off <= 1, `the sensor's pixels binned again make the copy (off by ${r.off})`);
    assert.ok(r.width > 2500 && r.height > 1700, `${r.width} x ${r.height}`);
  }
  assert.equal(many.proxy, one.proxy, 'the same copy, bit for bit');
  assert.equal(many.mosaic, one.mosaic);
  assert.deepEqual(many.meta, one.meta);
});
