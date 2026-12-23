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

const VARIANTS = (process.env.ONLY ?? 'nothing,filter,fill,stroke,fillText,strokeText,drawImage,clip,fillRect,destination-out,gradients,dash,all text,all paths').split(',');
for (const off of VARIANTS) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript((off) => {
    localStorage.setItem('th.s.appearance.look', 'worlds');
    const C = CanvasRenderingContext2D.prototype, ops = {};
    window.ops = ops; window.took = [];
    const big = (c) => c.width === 1120;
    for (const k of ['fill', 'stroke', 'fillText', 'strokeText', 'drawImage', 'clip', 'fillRect', 'setLineDash', 'clearRect', 'save', 'getImageData']) {
      const was = C[k];
      C[k] = function (...a) {
        if (big(this.canvas)) {
          ops[k] = (ops[k] ?? 0) + 1;
          if (k === off || (off === 'dash' && k === 'setLineDash') || (off === 'all text' && /Text/.test(k)) || (off === 'all paths' && (k === 'fill' || k === 'stroke'))) return;
          if (off === 'destination-out' && this.globalCompositeOperation === 'destination-out') return;
          if (off === 'gradients' && (typeof this.fillStyle === 'object') && k.startsWith('fill')) return;
        }
        return was.apply(this, a);
      };
    }
    for (const k of ['filter', 'shadowBlur', 'globalCompositeOperation']) {
      const d = Object.getOwnPropertyDescriptor(C, k);
      Object.defineProperty(C, k, { ...d, set(v) { if (big(this.canvas)) { ops[`${k}=${v}`] = (ops[`${k}=${v}`] ?? 0) + 1; if (k === off) return; } d.set.call(this, v); } });
    }
    const P = WebGL2RenderingContext.prototype, up = P.texImage2D, px = new Uint8Array(4);
    P.texImage2D = function (...a) {
      const src = a.at(-1);
      if (!(src instanceof HTMLCanvasElement) || src.width !== 1120) return up.apply(this, a);
      const settle = () => { const fb = this.getParameter(this.READ_FRAMEBUFFER_BINDING); this.bindFramebuffer(this.READ_FRAMEBUFFER, null); this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, px); this.bindFramebuffer(this.READ_FRAMEBUFFER, fb); };
      settle();
      const t = performance.now(); up.apply(this, a); settle();
      window.took.push(Math.round(performance.now() - t));
    };
  }, off);
  const page = await context.newPage();
  page.on('pageerror', (e) => say('error:', e.message));
  await mockApi(page);
  await context.route((u) => !['127.0.0.1', 'api.th.test'].includes(u.hostname) && u.protocol.startsWith('http'), (r) => r.abort());
  await page.route(`${API}/v1/look/chapel/**`, (r) => {
    const body = files.get(new URL(r.request().url()).pathname.split('/').slice(5).join('/'));
    return body ? r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body }) : r.fallback();
  });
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
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 3500));
  const got = await page.evaluate(() => ({ took: window.took, ops: window.ops }));
  say(`without ${off}:`.padEnd(28), got.took.map((x) => String(x).padStart(6)).join(''), off === 'nothing' ? JSON.stringify(got.ops) : '');
  await context.close();
}
process.exit(0);
