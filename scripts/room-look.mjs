// Temporary: where the room's time goes in CI's own browser. Taken out again before the merge.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright';
import { API, mockApi, TOKEN } from '../tests/fixtures/mock-api.mjs';
import { inventedRelease } from '../tests/fixtures/worlds-release.mjs';
import { serve } from './serve.mjs';
const t0 = Date.now(), say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a);
say(execSync('lscpu | grep -E "Model name|^CPU\\(s\\)|Flags" | sed "s/Flags.*avx512f.*/avx512: yes/; s/Flags.*/avx512: no/"').toString().replace(/\s+/g, ' '));
const files = inventedRelease();
const server = await serve(0, { api: API });
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
say(browser.version());
const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
await context.addInitScript(() => {
  localStorage.setItem('th.s.appearance.look', 'worlds');
  const P = WebGL2RenderingContext.prototype;
  let prog = 0;
  const name = new WeakMap(), src = new WeakMap();
  const cost = new Map(), px = new Uint8Array(4);
  let inside = false;
  const DRAWS = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'texImage2D', 'texImage3D', 'texSubImage2D', 'texSubImage3D', 'texStorage3D', 'generateMipmap', 'blitFramebuffer', 'copyTexSubImage3D', 'clear'];
  const wrap = (k, f) => {
    const was = P[k];
    P[k] = function (...a) {
      const r = was.apply(this, a);
      f?.call(this, a, r);
      if (!inside && DRAWS.includes(k)) {
        inside = true;
        const fb = this.getParameter(this.READ_FRAMEBUFFER_BINDING);
        const settle = () => { this.bindFramebuffer(this.READ_FRAMEBUFFER, null); this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, px); this.bindFramebuffer(this.READ_FRAMEBUFFER, fb); };
        const t = performance.now(); settle();
        const d = performance.now() - t, v = this.getParameter(this.VIEWPORT);
        const key = k.startsWith('draw') ? `${k} ${fb ? 'to a texture' : 'to the screen'} ${v[2]}x${v[3]} with ${name.get(this.now)}` : `${k} ${k.startsWith('tex') ? a.filter((x) => typeof x === 'number').slice(0, 8).join(',') + ' ' + (a.at(-1)?.constructor?.name ?? '') + ' ' + (a.at(-1)?.width ?? '') + 'x' + (a.at(-1)?.height ?? '') : ''}`;
        const c = cost.get(key) ?? { ms: 0, n: 0, most: 0 }; c.ms += d; c.n++; c.most = Math.max(c.most, d); cost.set(key, c);
        inside = false;
      }
      return r;
    };
  };
  window.costs = () => [...cost].sort((x, y) => y[1].ms - x[1].ms).slice(0, 40).map(([k, c]) => `${c.ms.toFixed(0).padStart(7)} ms ${String(c.n).padStart(5)} times, longest ${c.most.toFixed(0).padStart(5)}  ${k}`);
  wrap('shaderSource', (a) => src.set(a[0], a[1]));
  wrap('attachShader', (a) => {
    if (!name.has(a[0])) name.set(a[0], `#${++prog}`);
    const s = src.get(a[1]) ?? '';
    name.set(a[0], `${name.get(a[0])} ${s.length}ch/${(s.match(/uniform\s+\w*\s*\w+\s+(\w+)/g) ?? []).slice(0, 3).map((x) => x.split(/\s+/).pop()).join(',')}`);
  });
  wrap('useProgram', function (a) { this.now = a[0]; });
  for (const k of DRAWS) if (P[k]) wrap(k);
  let last = performance.now(), n = 0;
  const tick = () => { const t = performance.now(); if (t - last > 400) console.log(`frame gap ${(t - last).toFixed(0)} ms`); last = t; n++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  setInterval(() => { console.log(`${n} frames in 2 s; at ${document.documentElement.dataset.worldsAt}, ${document.documentElement.dataset.worlds}`); n = 0; }, 2000);
});
const page = await context.newPage();
page.on('console', (m) => say('page:', m.text().slice(0, 300)));
page.on('pageerror', (e) => say('error:', e.message));
await mockApi(page);
await context.route((u) => !['127.0.0.1', 'api.th.test'].includes(u.hostname) && u.protocol.startsWith('http'), (r) => r.abort());
await page.route(`${API}/v1/look/chapel/**`, (r) => {
  const body = files.get(new URL(r.request().url()).pathname.split('/').slice(5).join('/'));
  return body ? r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body }) : r.fallback();
});
const cdp = await context.newCDPSession(page);
await cdp.send('Debugger.enable');
const names = new Map();
cdp.on('Debugger.scriptParsed', (s) => names.set(s.scriptId, s.url));
await page.goto(`${base}/no-such-page`);
await page.evaluate((token) => new Promise((resolve) => {
  const req = indexedDB.open('th-auth', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => {
    const tx = req.result.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session');
    tx.oncomplete = () => { req.result.close(); resolve(undefined); };
  };
}), TOKEN);
say('home');

page.goto(`${base}/`, { waitUntil: 'load' }).then(() => say('loaded'), (e) => say('goto', e.message));
const end = Date.now() + Number(process.env.FOR_S ?? 60) * 1000;
let ready = false, stuck = 0;
while (Date.now() < end) {
  await new Promise((r) => setTimeout(r, 1000));
  const got = await Promise.race([page.evaluate(() => document.documentElement.dataset.worlds).catch((e) => e.message), new Promise((r) => setTimeout(r, 8000, 'STUCK'))]);
  if (got === 'ready' && !ready) { ready = true; say('ready'); }
  if (got === 'STUCK') {
    say('the page has not answered for 8 s');
    const paused = new Promise((r) => cdp.once('Debugger.paused', r));
    cdp.send('Debugger.pause').catch(() => {});
    const p = await Promise.race([paused, new Promise((r) => setTimeout(r, 6000, null))]);
    if (p) { for (const f of p.callFrames.slice(0, 12)) say('  at', f.functionName || '?', `${(names.get(f.location.scriptId) ?? '').split('/').pop()}:${f.location.lineNumber + 1}`); await cdp.send('Debugger.resume'); }
    else say('  not in script: inside the browser itself');
    say(execSync('ps -eo pcpu,etimes,nlwp,args --sort=-pcpu | grep -v grep | grep -E "headless|chrom" | cut -c1-20 | head -4; ps -eo pcpu,args --sort=-pcpu | grep -oE "^ *[0-9.]+|--type=[a-z-]+" | paste -sd" " | cut -c1-200').toString().replace(/\n/g, ' | '));
    if (++stuck > 4) break;
  }
}

for (const l of await page.evaluate(() => window.costs())) console.log(l.slice(0, 240));
process.exit(0);
