// The editor's browser tests share these (docs/design/EDITOR-ARCHITECTURE.md §3.8 step 8): the editor's address in
// one constant, so its move from /photos/ to /photos/ changes one line here, and the ways the tests open it with
// photos drawn by the test or with the real CC0 sample RAF. Not a test itself (node --test runs tests/*.test.mjs).
// Existing tests keep their own copies until they are next touched; new ones use these.
import { readFileSync } from 'node:fs';
import { sampleRaf } from '../fixtures/sample-raf.mjs';

/** The editor's page (and folder: its modules are under it). */
export const EDITOR_URL = '/photos/';
/** The editor's modules the tests drive directly. */
export const SESSION = `${EDITOR_URL}app/session.js`, STORE = `${EDITOR_URL}app/store.js`;
/** Chromium on a software GPU with WebGPU, as the editor's browser tests launch it. */
export const LAUNCH_ARGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'];
/** `chromium.launch` options: the agent's or CI's Chromium where CHROMIUM_PATH says, with the software GPU. */
export const launchOptions = () => ({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: LAUNCH_ARGS });

/** A made-up photo the page draws: a chequer of hues, as a JPEG. Serialisable into `page.evaluate`.
 * @typedef {{ name: string, w?: number, h?: number, hue?: number, quality?: number, lastModified?: number }} Drawn */

/** The editor at a phone's size (412 × 915 unless `viewport` says), touch on, no service worker, vibration recorded in
 * `window.BUZZ`, at its Library with the photos on this phone read. Gives the context, the page and the page errors seen.
 * @param {import('playwright').Browser} browser @param {string} base the server's origin, e.g. http://127.0.0.1:1234
 * @param {{ viewport?: { width: number, height: number }, query?: string, init?: () => void, context?: object }} [o] */
export async function openEditor(browser, base, o = {}) {
  const context = await browser.newContext({ viewport: o.viewport || { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block', ...(o.context || {}) });
  await context.addInitScript(() => { /** @type {any} */ (window).BUZZ = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (/** @type {any} */ p) => { /** @type {any} */ (window).BUZZ.push(p); return true; } }); });
  if (o.init) await context.addInitScript(o.init);
  const page = await context.newPage(), errors = /** @type {string[]} */ ([]), trace = /** @type {string[]} */ ([]);
  const t0 = Date.now(), log = (/** @type {string} */ s) => { trace.push(`+${Date.now() - t0}ms ${s}`); if (trace.length > 30) trace.shift(); };
  page.on('pageerror', (e) => { log(`pageerror:${e.message}`); errors.push(e.message); });
  page.on('crash', () => { log(`crash:${page.url()}`); errors.push('page crashed'); });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log(`console.${m.type()}:${m.text().slice(0, 140)}`); });
  try {
    const cdp = await context.newCDPSession(page);
    await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Log.enable')]);
    cdp.on('Page.frameRequestedNavigation', (e) => log(`cdp.reqNav:${e.reason}:${e.url}`));
    cdp.on('Page.frameStartedLoading', (e) => log(`cdp.loadStart:${e.frameId}`));
    cdp.on('Page.frameNavigated', (e) => log(`cdp.nav:${e.frame?.url}`));
    cdp.on('Page.navigatedWithinDocument', (e) => log(`cdp.sameDoc:${e.url}`));
    cdp.on('Runtime.executionContextDestroyed', (e) => log(`cdp.ctxDestroyed:${e.executionContextId}`));
    cdp.on('Runtime.executionContextsCleared', () => log('cdp.ctxCleared'));
    cdp.on('Inspector.targetCrashed', () => log('cdp.targetCrashed'));
    cdp.on('Log.entryAdded', (e) => { if (e.entry?.level === 'error' || e.entry?.level === 'warning') log(`cdp.log.${e.entry.level}:${String(e.entry.text || '').slice(0, 140)}`); });
  } catch { /* non-chromium or cdp unavailable */ }
  await page.goto(`${base}${EDITOR_URL}${o.query ?? '?readback'}`, { waitUntil: 'load' });
  const startUrl = new URL(page.url());
  page.on('request', (req) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) log(`reqNav:${req.url()}`);
  });
  page.on('load', () => log(`reload:${page.url()}`));
  page.on('framenavigated', (f) => {
    if (f !== page.mainFrame()) return;
    log(`frameNav:${f.url()}`);
    const u = new URL(f.url());
    if (u.origin !== startUrl.origin || !u.pathname.startsWith(EDITOR_URL)) errors.push(`unexpected navigation: ${f.url()}`);
  });
  const rawEval = page.evaluate.bind(page);
  let evalSeq = 0;
  // Chromium 141's V8 inspector holds only a weak reference to Promises awaited across CDP's
  // Runtime.callFunctionOn({ awaitPromise: true }). Under heavy WebGPU/WASM memory pressure, GC can
  // collect an in-flight Promise (e.g. dynamic import() right after openPhoto), returning CDP -32000
  // "Promise was collected" which Playwright rewrites to "Execution context was destroyed, most likely
  // because of a navigation." Anchor async eval Promises on globalThis.__thEval and poll synchronously
  // so no pending Promise ever crosses the CDP awaitPromise boundary.
  /** @type {any} */ (page).evaluate = async (/** @type {any} */ fn, /** @type {any[]} */ ...rest) => {
    const hasArg = rest.length > 0, arg = rest[0];
    const isFn = typeof fn === 'function', src = isFn ? fn.toString().trim() : '';
    const canWrapFn = isFn && /^(?:async\s+)?(?:\(|[A-Za-z_$][\w$]*\s*=>|function\b)/.test(src);
    const isAsyncFn = canWrapFn && (/^async\b/.test(src) || /\bPromise\b|\bimport\s*\(|\bthen\s*\(/.test(src));
    const isAsyncStr = typeof fn === 'string' && /^\s*\(\s*async\b/.test(fn);
    try {
      if (!isAsyncFn && !isAsyncStr) return hasArg ? await rawEval(fn, arg) : await rawEval(fn);
      const id = ++evalSeq;
      const kicked = isAsyncFn
        ? await rawEval(
            /** @type {any} */ (new Function('__p', `
              const __fn = (${src});
              const __r = __p.h ? __fn(__p.a) : __fn();
              if (!__r || typeof __r.then !== 'function') return { sync: true, ok: true, value: __r };
              const __m = (globalThis.__thEval ||= new Map());
              const __slot = { done: false, ok: false, value: undefined, err: '', p: __r };
              __m.set(__p.id, __slot);
              __r.then(
                (v) => { __slot.done = true; __slot.ok = true; __slot.value = v; __slot.p = null; },
                (e) => { __slot.done = true; __slot.ok = false; __slot.err = e instanceof Error ? (e.stack || e.message) : String(e); __slot.p = null; }
              );
              return { sync: false };
            `)),
            { id, h: hasArg, a: arg },
          )
        : await rawEval(`(() => {
            const __r = (${fn});
            if (!__r || typeof __r.then !== 'function') return { sync: true, ok: true, value: __r };
            const __m = (globalThis.__thEval ||= new Map());
            const __slot = { done: false, ok: false, value: undefined, err: '', p: __r };
            __m.set(${id}, __slot);
            __r.then(
              (v) => { __slot.done = true; __slot.ok = true; __slot.value = v; __slot.p = null; },
              (e) => { __slot.done = true; __slot.ok = false; __slot.err = e instanceof Error ? (e.stack || e.message) : String(e); __slot.p = null; }
            );
            return { sync: false };
          })()`);
      if (!kicked) return undefined;
      if (kicked.sync) return kicked.value;
      for (let step = 0; ; step++) {
        const res = await rawEval((/** @type {number} */ k) => {
          const m = /** @type {any} */ (globalThis).__thEval;
          const slot = m?.get(k);
          if (!slot) return { done: true, ok: false, err: 'eval slot lost (page navigated or reloaded)' };
          if (!slot.done) return { done: false };
          m.delete(k);
          return { done: true, ok: slot.ok, value: slot.value, err: slot.err };
        }, id);
        if (!res) return undefined;
        if (res.done) {
          if (!res.ok) throw new Error(res.err || 'page.evaluate rejected');
          return res.value;
        }
        await new Promise((r) => setTimeout(r, step < 6 ? 5 : step < 20 ? 15 : 30));
      }
    } catch (err) {
      if (err instanceof Error && /Execution context was destroyed/.test(err.message)) {
        await new Promise((r) => setTimeout(r, 80));
        const detail = `${err.message} | url=${page.url()} trace=${JSON.stringify(trace)} errors=${JSON.stringify(errors)}`;
        console.error(`editor.mjs evaluate failed: ${detail}`);
        throw new Error(detail, { cause: err });
      }
      throw err;
    }
  };
  await shellReady(page);
  return { context, page, errors };
}

/** The shell is up (ui/shell/start.js) and the photos on this phone are read (app/store.js `loaded`).
 * @param {import('playwright').Page} page @param {number} [timeout] ms for the shell to show */
export async function shellReady(page, timeout = 30_000) {
  await page.waitForSelector('#ed-shell', { timeout });
  await page.evaluate(async (STORE) => { await (await import(STORE)).loaded(); }, STORE);
}

/** Brings made-up JPEGs into the Library (as an import does) and gives their ids, in the order given.
 * @param {import('playwright').Page} page @param {Drawn[]} photos */
export const addDrawn = (page, photos) => page.evaluate(async ([STORE, photos]) => {
  const store = await import(STORE), files = [];
  for (const p of photos) {
    const w = p.w || 900, h = p.h || 600, c = new OffscreenCanvas(w, h), g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
    for (let y = 0; y < h; y += 40) for (let x = 0; x < w; x += 40) { g.fillStyle = `hsl(${((x / w) * 360 + (p.hue || 0)) % 360} 50% ${30 + (((x + y) / 40) % 2) * 25}%)`; g.fillRect(x, y, 40, 40); }
    files.push(new File([await c.convertToBlob({ type: 'image/jpeg', quality: p.quality ?? 0.9 })], p.name, { type: 'image/jpeg', lastModified: p.lastModified ?? 1_700_000_000_000 }));
  }
  await store.add(files, () => {});
  return photos.map((p) => store.photos().find((/** @type {{ name: string }} */ x) => x.name === p.name)?.id);
}, /** @type {const} */ ([STORE, photos]));

/** Opens a photo as the Library does (`library:open`: the shell opens it and goes to the editor), on the tab `tool`
 * (or Export), and waits until it is developed and at rest.
 * @param {import('playwright').Page} page @param {string} id @param {string} [tool] a tab id (app/router.js `TABS`), or 'export' */
export async function openPhoto(page, id, tool = 'light') {
  await page.evaluate(async ([SESSION, HOME, id, tool]) => {
    const photo = await import(SESSION), bus = await import(`${HOME}app/bus.js`), router = await import(`${HOME}app/router.js`);
    bus.emit('library:open', { id });
    for (let i = 0; i < 600 && photo.current()?.id !== id; i++) await new Promise((r) => setTimeout(r, 50));
    if (tool === 'export') router.go({ screen: 'export', photos: 'open', from: 'editor' });
    else if (tool !== 'light') router.replace({ tool });
    for (let i = 0; i < 2400 && !(photo.ready && (photo.pipeline() === 'graph' || photo.whole()) && !photo.busy()); i++) await new Promise((r) => setTimeout(r, 50));
  }, [SESSION, EDITOR_URL, id, tool]);
}

/** The editor with one made-up JPEG open on Edit (the common start of the editor's tests).
 * @param {import('playwright').Browser} browser @param {string} base @param {Parameters<typeof openEditor>[2] & { photo?: Drawn }} [o] */
export async function editorWithPhoto(browser, base, o = {}) {
  const ed = await openEditor(browser, base, o);
  const [id] = await addDrawn(ed.page, [o.photo || { name: 'IMG_0011.jpg' }]);
  await openPhoto(ed.page, /** @type {string} */ (id));
  await ed.page.waitForSelector('.t2-ed .t2-sl');
  return { ...ed, id: /** @type {string} */ (id) };
}

/** Why a test needing the real sample RAF skips (tests/fixtures/sample-raf.mjs), or undefined when it is here. */
export const rafSkip = () => sampleRaf().why;
/** Brings the real CC0 X-E5 sample RAF into the Library and gives its id (call only when `rafSkip()` is undefined).
 * @param {import('playwright').Page} page @param {string} [name] */
export async function addSampleRaf(page, name = 'DSCF8509.RAF') {
  const file = sampleRaf().file;
  if (!file) throw new Error(sampleRaf().why);
  return page.evaluate(async ([STORE, b64, name]) => {
    const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const store = await import(STORE); await store.add([new File([a], name)], () => {});
    return store.photos().find((/** @type {{ name: string }} */ p) => p.name === name)?.id;
  }, [STORE, readFileSync(file).toString('base64'), name]);
}

/** The editor with the sample RAF brought in and open on Edit.
 * @param {import('playwright').Browser} browser @param {string} base @param {Parameters<typeof openEditor>[2]} [o] */
export async function editorWithRaf(browser, base, o = {}) {
  const ed = await openEditor(browser, base, o);
  const id = await addSampleRaf(ed.page);
  await openPhoto(ed.page, id);
  return { ...ed, id };
}
