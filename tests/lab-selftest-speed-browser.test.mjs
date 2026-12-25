// The self-test's speed test in a real page, on the software GPU: every way of a layer (frontend/lab/selftest/ways.js)
// gives the numbers plain sums give, the four parts (speed.js) run from end to end on small layers, and the page
// (/lab/selftest/) goes from the button, with no photo, to a report sent. The times mean nothing here and nothing is said
// of half floats: those shaders are compiled in lab-selftest-speed.test.mjs and measured on the phone. Local only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, TOKEN } from './fixtures/mock-api.mjs';

const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : false, timeout: 420_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });
/** A page of the site with its faults kept. */
async function open(path) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${path}`, { waitUntil: 'load' });
  return { context, page, errors };
}

test('every way of a layer gives what plain sums give, with every option, at the picture\'s edges too', opts, async () => {
  const { context, page, errors } = await open('/404.html');
  const rows = await page.evaluate(async () => {
    const W = await import('/lab/selftest/ways.js'), S = await import('/lab/selftest/speed.js'), C = await import('/lab/selftest/clock.js'), D = await import('/lab/engine/graph/device.js');
    const { device } = await D.acquire(), K = W.kit(device, false), base = { w: 44, h: 32, ci: 12, co: 12, skip: true }, all = [{ way: 'now' }, { way: 'now', co: 20, skip: false }, { way: 'dw' }, { way: 'dw', w: 16, h: 20, ci: 8, co: 8 }];
    for (const N of [1, 2, 4]) {
      all.push({ way: 'flat', N }, { way: 'flat', N, ci: 20, skip: false });
      for (const tex of [false, true]) for (const bake of [false, true]) all.push({ way: 'pw', N, tex, bake }, { way: 'f23', N, tex, bake }, { way: 'f43', N, tex, bake, rows: 3 }, { way: 'f43', N, tex, bake, co: 20, skip: false }, { way: 'f23', N, tex, bake, ci: 20, co: 8, skip: false, rows: 16 });
    }
    const out = [];
    for (const o of all) { const { off, size } = await C.sound(device, () => S.check(device, K, { ...base, ...o })); out.push([JSON.stringify(o), off, size]); K.clear(); }
    // and one made wrong on purpose is seen to be: the check is not blind
    const l = { ...base, way: 'f23', N: 2 }, make = K.layer;
    const wrong = await S.check(device, { ...K, layer: (a, k, src, dst) => make(a, { w: k.w.map((v, i) => (i === 40 ? v + 0.5 : v)), b: k.b }, src, dst) }, l);
    const refused = await C.sound(device, async () => { K.buf(device.limits.maxBufferSize * 2); return 'made'; }).catch((e) => String(e.message));
    return { out, wrong: wrong.off / wrong.size, refused };
  });
  assert.equal(rows.out.length, 70);
  for (const [o, off, size] of rows.out) assert.ok(size > 0.1 && off < 2e-5 * size, `${o} is off by ${off} (of ${size})`);
  console.log(`# at most ${Math.max(...rows.out.map((r) => r[1] / r[2])).toExponential(1)} of a layer's own size off`);
  assert.ok(rows.wrong > 0.1, `one weight of ${12 * 12 * 9} wrong reads ${rows.wrong}`);
  assert.match(rows.refused, /^(validation|out-of-memory): /, 'what the chip refuses is an error, not a quick time');
  assert.deepEqual(errors, []);
  await context.close();
});

/** Small layers, small windows and short waits for the four parts, laid over the plan's own. */
const SMALL = {
  anvil: { win: 96, soakMs: 300, wakeMs: 20 },
  super: { win: 96, wakeMs: 20, order: ['anvil', 'small', 'anvil'] },
  ways: { cells: [[32, 8], [16, 12], [16, 16], [16, 20]], wakeMs: 20, aimMs: 1, peakGroups: 1 },
  designs: { win: 96, only: ['anvil', 'half'], wakeMs: 10 },
};

test('the four parts run from end to end: every layer timed, every way right, the best handed on, each shape made', opts, async () => {
  const { context, page, errors } = await open('/404.html');
  const r = await page.evaluate(async (small) => {
    const S = await import('/lab/selftest/speed.js'), { watchGpu } = await import('/lab/selftest/stages.js'), gpu = watchGpu(), kept = [], out = {};
    for (const part of ['anvil', 'super', 'ways', 'designs']) out[part] = (await S.speedStage({ part, budgetMs: 120_000, ...small[part], ...(part === 'anvil' ? { soakMs: 3600 } : {}), best: out.ways?.best, layers: out.anvil?.layers }, gpu, () => {}, (o) => kept.push([part, o.soak?.length || 0]))).out;
    // out of time: what comes first is what is told
    out.cut = (await S.speedStage({ part: 'ways', ...small.ways, budgetMs: -1 }, gpu, () => {})).out;
    out.after = (await S.speedStage({ part: 'designs', ...small.designs, budgetMs: 60_000, best: { way: 'f43', N: 1, tex: true, rows: { f23: [[32, 64, 8]], f43: [[32, 64, 3]] }, bake: true, flatN: 1, per: [[32, 16, 'flat'], [8, 160, 'f43']] } }, gpu, () => {})).out;
    const heard = [[...gpu.lost], [...gpu.faults]];
    // the chip resets while a part runs: it ends there with what it had (nothing waits for a chip that is gone)
    const D = await import('/lab/engine/graph/device.js'), { device } = await D.acquire(), ending = {};
    for (const part of ['ways', 'designs', 'anvil']) {
      let n = 0;
      const g = await D.acquire();
      ending[part] = JSON.parse(JSON.stringify((await S.speedStage({ part, ...small[part], budgetMs: 120_000, soakMs: 60_000 }, gpu, () => {}, () => { if (++n === 2) { g.device.destroy(); dispatchEvent(new CustomEvent('th-graph-lost', { detail: { message: 'reset' } })); } })).out));
      gpu.lost.length = 0; await g.device.lost;
    }
    return { out, kept, gpu: heard, ending, again: (await D.acquire()).device !== device };
  }, SMALL);
  const { anvil, super: next, ways, designs, cut, after: each } = r.out;
  console.log(`# seconds: ${[...Object.entries(r.out), ...Object.entries(r.ending)].map(([k, o]) => `${k} ${o.all}`).join(', ')}`);
  for (const [name, o] of Object.entries(r.out)) { assert.equal(o.err, undefined, `${name}: ${o.err}`); assert.deepEqual([o.f16, o.lost, o.faults], [0, [], []]); assert.ok(o.all >= 0 && /^(chip|clock)$/.test(o.timed) && o.shaders.errors.length === 0); }
  assert.deepEqual(next.supers.map((x) => [x.name, x.ms > 0, x.share > 0, x.err]), SMALL.super.order.map((n) => [n, true, n !== 'anvil', undefined]));
  assert.equal(anvil.layers.length, 25); assert.ok(anvil.layers.every(([name, least, middle]) => name && least >= 0 && middle >= least));
  assert.ok(anvil.windowMs > 0 && anvil.lastMs > 0 && anvil.soak.length >= 1 && anvil.windows >= anvil.soak.length); assert.deepEqual(anvil.split.map((x) => x[0]), ['enc1', 'mid3']);
  assert.deepEqual(ways.ways.filter((x) => x.err || x.wrong || !(x.off < 1e-4) || !(x.ms > 0)), []);
  assert.ok(ways.peak.gmacs > 0 && [...ways.peak.buf, ...ways.peak.tex].every((v) => v > 0)); assert.equal(ways.cut, undefined);
  const did = (o) => ways.ways.some((x) => Object.entries(o).every(([k, v]) => x[k] === v));
  for (const [s, c] of SMALL.ways.cells) for (const way of ['now', 'f23', 'f43', 'pw']) assert.ok(did({ s, c, way }), `${way} on ${c} channels at ${s} px`);
  for (const s of [32, 16]) for (const o of [{ way: 'flat', N: 1 }, { way: 'flat', N: 2 }, { N: 4 }, { N: 1, tex: 1 }, { bake: 1 }, { way: 'f43', rows: s / 4 }, { way: 'dw', s: 16 }]) assert.ok(did({ s, ...o }), JSON.stringify({ s, ...o }));
  const last = ways.ways.filter((x) => x.last), cuts = new Set(last.filter((x) => x.rows).map((x) => JSON.stringify([x.N, x.tex, x.bake])));
  assert.ok(last.length >= 12 && cuts.size === 1 && last.every((x, i) => !i || x.at >= last[i - 1].at), 'what is compared at the end is made with one cut, one after the other');
  assert.ok(ways.ways.filter((x) => x.parts).every((x) => x.parts.length === 3 && x.parts.every((v) => v >= 0)));
  assert.deepEqual(ways.ways.slice(0, 8).map((x) => x.way), ['now', 'now', 'f43', 'f43', 'f23', 'f23', 'flat', 'flat'], 'what tells the most comes first');
  assert.ok(['f23', 'f43'].includes(ways.best.way) && [1, 2, 4].includes(ways.best.N) && typeof ways.best.bake === 'boolean' && ['f23', 'f43'].every((w) => ways.best.rows[w].length === 2), JSON.stringify(ways.best));
  assert.deepEqual(designs.best, ways.best, 'the shapes are made as the ways found best');
  assert.deepEqual([designs.designs[0].name, designs.designs[0].way], ['anvil', 'now']);
  for (const o of [designs, each]) for (const x of o.designs) assert.ok(!x.err && x.ms > 0 && x.gmul > 0 && x.by.mid >= 0 && x.at > 0 && (x.share > 0 || x.way === 'now'), JSON.stringify(x));
  assert.ok(designs.head.ms > 0 && designs.designs.every((x) => (x.head === 'bank' ? x.full > x.ms : x.full === x.ms)) && each.head === null && each.designs.every((x) => x.full === undefined), 'the bank\'s time where it was measured, and only on a shape that has one');
  console.log(`# the shipped layers ${designs.head.of} ms in the network itself, ${designs.designs[0].ms} ms as the yardstick; the bank ${designs.head.ms} ms`);
  assert.deepEqual(each.designs.map((x) => `${x.name} ${x.way}`), ['anvil now', 'anvil best', 'half best', 'anvil now', 'anvil f43', 'half f43', 'anvil now', 'anvil f23', 'half f23', 'anvil now']);
  assert.deepEqual([cut.cut, cut.ways], [1, []]);
  assert.deepEqual([...new Set(r.kept.map((k) => k[0]))], ['anvil', 'super', 'ways', 'designs'], 'what is measured is handed on as it goes');
  assert.ok(r.kept.some((k) => k[0] === 'anvil' && k[1] > 0), 'the minute without a rest too');
  for (const [part, o] of Object.entries(r.ending)) assert.deepEqual(o.lost, ['reset'], part);
  assert.ok(r.ending.ways.cut && r.ending.ways.ways.length >= 1 && r.ending.ways.ways.length <= 3 && r.ending.designs.cut && r.ending.designs.designs.length <= 3 && r.ending.anvil.windowMs > 0 && r.ending.anvil.err, JSON.stringify(r.ending).slice(0, 600)); assert.equal(r.again, true);
  assert.deepEqual(r.gpu, [[], []]); assert.deepEqual(errors, []);
  await context.close();
});

test('the page: the button with no photo, each stage in a page of its own, the result in plain words, the numbers sent', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), page = await context.newPage(), errors = [], sent = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // the page's own plan, its stages made small
  await page.route('**/lab/selftest/plan.js', async (route) => {
    const res = await route.fetch(), body = await res.text();
    const small = body.replace(/part: '(anvil|super|ways|designs)',([^}]*)\}/g, (_, part, rest) => `part: '${part}',${rest.trimEnd()}, ...${JSON.stringify(SMALL[part])} }`);
    assert.equal(small.split('wakeMs').length, 5, 'four stages made small');
    await route.fulfill({ response: res, body: small });
  });
  await page.route(`${API}/**`, async (route) => {
    const q = route.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, Authorization', 'access-control-allow-methods': 'PUT, DELETE' };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    sent.push([q.method(), new URL(q.url()).pathname, q.headers()['content-type'], q.postData() || '']);
    return route.fulfill({ status: q.method() === 'DELETE' ? 204 : 200, headers: cors, contentType: 'application/json', body: q.method() === 'DELETE' ? '' : '{}' });
  });
  await page.goto(`${base}/404.html`);
  await page.evaluate((token) => new Promise((resolve, reject) => {
    const req = indexedDB.open('th-auth', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => { const tx = req.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session'); tx.oncomplete = () => { req.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  }), TOKEN);
  await page.goto(`${base}/lab/selftest/?readback`, { waitUntil: 'load' });
  await page.locator('#speed').click();
  await page.waitForFunction(() => /^(Pass|Fail)/.test(document.querySelector('#verdict')?.textContent || ''), null, { timeout: 300_000, polling: 250 });
  const shown = await page.evaluate(() => ({ verdict: document.querySelector('#verdict').textContent, lines: [...document.querySelectorAll('#out li')].map((li) => li.textContent), open: document.querySelector('#out details').open, sends: document.querySelector('#sends').textContent, wide: document.documentElement.scrollWidth <= innerWidth, loads: JSON.parse(localStorage.getItem('th.selftest.run')).loads }));
  console.log(`# ${shown.lines.join('\n# ')}`);
  assert.equal(shown.verdict, 'Pass: 4 stages, nothing failed.', shown.lines.join(' | '));
  assert.ok(shown.lines.some((l) => /^the shipped network takes \d+ ms a window at first, \d+ ms after \d+ s without a rest/.test(l)));
  assert.ok(shown.lines.some((l) => /^Supercell, the small shape: \d+ % of the shipped network's time \(\d+ ms a window\)/.test(l)));
  assert.ok(shown.lines.some((l) => /^8 channels at 32 px: (quickest with|nothing beat)/.test(l))); assert.ok(shown.lines.some((l) => /^shape half, with its head: \d+ % of the shipped network's time (with|each) [a-z ]+\([\d.]+ ms\)/.test(l)));
  assert.deepEqual([shown.open, shown.wide], [false, true], 'the numbers folded away, nothing wider than the phone');
  assert.equal(shown.loads, 4, 'a page load for each stage');
  assert.doesNotMatch(shown.sends, /photo|square/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await page.locator('#send').click();
  assert.match(await page.locator('#ask').textContent(), /^Send the numbers to your private storage/);
  assert.equal(sent.length, 0, 'nothing leaves before the yes');
  await page.locator('#yes').click();
  await page.locator('#sent').waitFor();
  assert.equal(sent.length, 1); assert.deepEqual([sent[0][0], sent[0][2]], ['PUT', 'application/json']); assert.match(sent[0][1], /^\/v1\/selftest\/[0-9a-f-]{36}\/report\.json$/);
  const report = JSON.parse(sent[0][3]);
  assert.ok(sent[0][3].length < 60_000, `${sent[0][3].length} bytes (the Worker takes 256 KiB)`);
  assert.deepEqual([report.v, report.mode, report.verdict, report.crops, report.plan.map((s) => s.key)], [2, 'speed', 'pass', [], ['speed-anvil', 'speed-super', 'speed-ways', 'speed-designs']]);
  assert.ok(report.stages['speed-ways'].ways.length > 20 && report.stages['speed-designs'].designs.length >= 5 && report.stages['speed-anvil'].layers.length === 25 && report.device);
  assert.deepEqual(errors, []);
  await context.close();
});
