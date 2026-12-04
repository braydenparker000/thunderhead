// @ts-check
// What the flight recorder (journal.js) watches of a page by itself, whatever the page is (the owner, 2026-12-04:
// "expand the diagnostics completely"): the errors nothing caught (`fault`: a script's, a promise's, a file that did
// not load), the page's comings and goings (`life`: hidden, shown, frozen by the browser, put away), what held the
// page (`jank`: scripts that ran 50 ms or more and taps answered late, summed twice a minute while there are any) and
// controls drawn over each other (`layout`: two buttons or badges sharing the same place, by their class names).
// Numbers and the site's own words only: a fault's message has every name taken out before it is kept (fields.js
// `tidy`), and nothing here reads a photo, its name or its settings.

const F = /** @type {any} */ (globalThis).thReportFields;
const MOST_FAULTS = 40, MOST_PAIRS = 16;

/** The script memory in use and its limit, MB (Chrome's; nothing elsewhere). */
export const heap = () => { const m = /** @type {any} */ (performance).memory; return m ? { heap: m.usedJSHeapSize / 1048576, heapMax: m.jsHeapSizeLimit / 1048576 } : {}; };

/** How this visit began, for the `phone` event: a reload or not, whether the browser had thrown the page away to free
 * memory, the window, the storage used and allowed (MB), whether the background worker has the page. */
export async function about() {
  const nav = /** @type {any} */ (performance.getEntriesByType('navigation')[0]), est = await navigator.storage?.estimate?.().catch(() => null);
  return { nav: String(nav?.type || 'navigate'), discarded: /** @type {any} */ (document).wasDiscarded ? 1 : 0, vw: innerWidth, vh: innerHeight, sw: navigator.serviceWorker?.controller ? 1 : 0, online: navigator.onLine ? 1 : 0,
    ...(est ? { store: (est.usage || 0) / 1048576, quota: (est.quota || 0) / 1048576 } : {}), ...heap() };
}

/** An element as the report names it: its tag and its first class. @param {Element} el */
const nameOf = (el) => `${el.localName.replace(/[^a-z0-9]/g, '').slice(0, 12) || 'el'}${el.classList[0] ? `.${el.classList[0].replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}` : ''}`;
/** Whether any of an element's own middle or corners is what a tap there would reach (2026-12-04: the first report named
 * forty pairs, most of them a screen lying under another). @param {Element} el @param {DOMRect} r */
const hit = (el, r) => [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].some(([u, v]) => {
  const at = document.elementFromPoint(r.left + r.width * u, r.top + r.height * v);
  return !!at && (at === el || el.contains(at));
});
const FLOATING = '[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], [popover], [class*="-pop"], [class*="menu"], [class*="toast"], [class*="sheet"], [class*="explain"]';
const CONTROLS = 'button, [role="button"], [role="status"], a[href], summary, [class*="badge"], [class*="chip"], [class*="pill"], [class*="key"]';
/** The controls drawn over each other now: pairs that share a quarter or more of the smaller one, neither inside the
 * other, both to be seen. @param {ParentNode} [root] @returns {{ el1: string, el2: string, area: number, x: number, y: number, w: number, h: number }[]} */
export function overlaps(root = document) {
  const seen = /** @type {{ el: Element, r: DOMRect }[]} */ ([]);
  for (const el of root.querySelectorAll(CONTROLS)) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
    if (/** @type {any} */ (el).checkVisibility && !/** @type {any} */ (el).checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (el.closest('[inert], [aria-hidden="true"]')) continue;
    if (!hit(el, r)) continue;   // under another screen (the editor beneath the Export sheet): not to be seen, so not over anything
    seen.push({ el, r });
    if (seen.length >= 240) break;
  }
  const out = [];
  for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
    const a = seen[i], b = seen[j];
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w <= 2 || h <= 2 || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (a.el.closest(FLOATING) !== b.el.closest(FLOATING)) continue;   // a menu, a sheet or a toast lies over what is under it on purpose
    const area = w * h, small = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
    if (area < small / 4) continue;
    out.push({ el1: nameOf(a.el), el2: nameOf(b.el), area, x: Math.max(a.r.left, b.r.left) / innerWidth, y: Math.max(a.r.top, b.r.top) / innerHeight, w: Math.round(small ** 0.5), h: Math.round(area ** 0.5) });
  }
  return out;
}

/** Starts the watching. @param {(kind: string, fields?: Record<string, unknown>) => unknown} log */
export function watch(log) {
  let faults = 0, loads = 0, last = '';
  /** @param {string} where @param {any} e @param {Record<string, unknown>} [more] */
  const fault = (where, e, more = {}) => {
    const said = F.say(e), key = `${where}|${said.type}|${said.err}|${said.src}|${said.line}`;
    if (key === last || faults >= MOST_FAULTS || (where === 'load' && ++loads > 8)) return;   // (the same again and again is one; a storm is cut short, and files that did not load cannot crowd the rest out)
    const g = /** @type {any} */ (globalThis).thGpuMemory, held = g ? { mb: g.used / 1048576, peakMb: g.peak / 1048576, budgetMb: g.budget / 1048576 } : {};   // what the graphics chip held (engine/gpu-memory.js)
    last = key; faults++; log('fault', { where, ...said, ...held, ...more, ...heap() });
  };
  addEventListener('error', (ev) => {
    const e = /** @type {ErrorEvent} */ (ev), t = /** @type {any} */ (ev.target);
    if (t && t !== window && t.localName) {   // a script, a style or a picture of the site's that did not load (never a photo's address: the path of a file of this site only)
      let src = ''; try { const u = new URL(t.src || t.href || '', location.href); src = u.origin === location.origin && !/^blob:|^data:/.test(u.protocol) ? u.pathname.slice(0, 80) : ''; } catch { /* no address */ }
      fault('load', { name: t.localName, message: 'did not load' }, src ? { src } : {});
      return;
    }
    fault('window', e.error || { name: 'Error', message: e.message, stack: `${e.filename}:${e.lineno}:${e.colno}` });
  }, true);
  addEventListener('unhandledrejection', (ev) => fault('promise', /** @type {PromiseRejectionEvent} */ (ev).reason));
  addEventListener('th-fault', (ev) => { const d = /** @type {CustomEvent} */ (ev).detail || {}; fault(String(d.where || 'node'), d.err, d.more || {}); });   // (what a page caught and went on from: journal.js `fault`)

  const life = (/** @type {string} */ ev, /** @type {Record<string, unknown>} */ more = {}) => log('life', { ev, ...more, ...heap() });
  addEventListener('visibilitychange', () => { life(document.hidden ? 'hidden' : 'shown'); if (document.hidden) flush(); });
  document.addEventListener('freeze', () => life('freeze')); document.addEventListener('resume', () => life('resume'));
  addEventListener('pagehide', (e) => life('hide', { persisted: e.persisted ? 1 : 0 })); addEventListener('pageshow', (e) => { if (e.persisted) life('show', { persisted: 1 }); });
  addEventListener('offline', () => life('offline')); addEventListener('online', () => life('online'));

  // what held the page: long scripts, and taps and drags answered late (the browser's own measures), summed
  let count = 0, total = 0, worst = 0, late = 0, lateWorst = 0;
  const flush = () => { if (!count && !late) return; log('jank', { count, total, worst, late, lateWorst, ...heap() }); count = total = worst = late = lateWorst = 0; };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { count++; total += e.duration; worst = Math.max(worst, e.duration); } }).observe({ type: 'longtask' }); } catch { /* a browser without it */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { late++; lateWorst = Math.max(lateWorst, e.duration); } }).observe(/** @type {any} */ ({ type: 'event', durationThreshold: 200 })); } catch { /* a browser without it */ }
  setInterval(flush, 30_000);

  // controls over each other: looked for when the page has been still a moment, each pair told once a visit
  const told = new Set();
  const look = () => {
    if (document.hidden || told.size >= MOST_PAIRS || document.documentElement.hasAttribute('data-drafting')) return;
    for (const o of overlaps()) { const k = `${o.el1}|${o.el2}`; if (told.has(k) || told.size >= MOST_PAIRS) continue; told.add(k); log('layout', o); }
  };
  let lookT = 0;
  const soon = () => { clearTimeout(lookT); lookT = window.setTimeout(look, 1500); };
  for (const t of ['pointerup', 'resize', 'hashchange', 'popstate']) addEventListener(t, soon, { passive: true });
  setTimeout(look, 4000); setInterval(look, 20_000);
  return { fault, look };
}
