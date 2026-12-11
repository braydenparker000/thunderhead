// @ts-check
// The self-test's hands inside the real editor (docs/engineering/TRUTH.md, "The phone as the instrument"). The self-test
// page frames the editor itself (`/photos/?open=<id>` in a frame named `th-selftest`), so what is measured is the
// editor as the owner has it: its viewer, its WebGPU canvas, its warm-up, its budget, its resets. boot.js loads this
// file in that frame only. It shares the editor's own modules (one page, one module map), drives the photo the way a
// hand would (fitted, 100 %, a pan, a control dragged at both) without touching the document (the drag is a preview:
// session/edit.js `preview`, nothing saved, no history step), and tells the page that framed it what happened: times,
// resets of the graphics chip and how the viewport waited after each, faults, the budget's refusals, the network that ran.
// Numbers and fixed words only; never a pixel, a name or a setting of the photo.

import { watchPrograms, snap } from './stages.js';

const programs = watchPrograms();   // (before the editor makes its graphics device: every program it compiles is timed)
const cfg = (() => { try { return JSON.parse(sessionStorage.getItem('th.selftest.inside') || '{}'); } catch { return {}; } })();
const t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
const sleep = (/** @type {number} */ n) => new Promise((r) => setTimeout(r, n));
const tell = (/** @type {Record<string, unknown>} */ m) => { try { parent.postMessage({ th: 'selftest', key: cfg.key, ...m }, location.origin); } catch { /* the page that framed it is gone */ } };
const plain = (/** @type {unknown} */ s) => String(s ?? '').replace(/[^A-Za-z0-9 .,:;()\[\]\/_=+#<>~-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);

const losses = /** @type {{ t: number, why: string, hidden: number }[]} */ ([]), faults = /** @type {Record<string, unknown>[]} */ ([]), marks = /** @type {Record<string, number>} */ ({});
let ooms = 0;
// the page's long tasks (the main thread held 50 ms and more: what a finger feels as a stall), counted a step
const long = { n: 0, ms: 0, worst: 0 };
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { long.n++; long.ms += e.duration; long.worst = Math.max(long.worst, e.duration); } }).observe({ type: 'longtask', buffered: true }); } catch { /* not told here */ }
addEventListener('th-graph-lost', (e) => { losses.push({ t: ms(), why: plain(/** @type {CustomEvent} */ (e).detail?.message), hidden: document.hidden ? 1 : 0 }); tell({ step: 'lost', losses: losses.length }); });
addEventListener('th-gpu-lost', () => { losses.push({ t: ms(), why: 'classic engine', hidden: document.hidden ? 1 : 0 }); });
addEventListener('th-gpu-oom', () => { ooms++; });
addEventListener('th-fault', (e) => { const d = /** @type {CustomEvent} */ (e).detail || {}; if (faults.length < 24) faults.push({ t: ms(), where: plain(d.where), type: plain(d.err?.name), err: plain(d.err?.message), step: plain(d.more?.step) }); });
addEventListener('error', (e) => { if (faults.length < 24) faults.push({ t: ms(), where: 'window', type: plain(e.error?.name), err: plain(e.message) }); });
addEventListener('unhandledrejection', (e) => { if (faults.length < 24) faults.push({ t: ms(), where: 'promise', type: plain(e.reason?.name), err: plain(e.reason?.message ?? e.reason) }); });

/** Waits until `ok()`; false when `most` ms went by first. @param {() => boolean} ok @param {number} most */
async function until(ok, most) { const end = performance.now() + most; while (performance.now() < end) { if (ok()) return true; await sleep(100); } return ok(); }

async function main() {
  tell({ step: 'inside' });
  const [S, Z, N, G] = /** @type {any[]} */ (await Promise.all([import('/photos/app/session.js'), import('/photos/app/zoom.js'), import('/lab/engine/neural.js'), import('/lab/engine/gentle.js')]));
  const out = /** @type {Record<string, any>} */ ({ key: cfg.key, flip: cfg.flip || {}, steps: {} });
  const engine = () => S.photo?.()?.graph?.engine || null;
  const lostMany = () => losses.length >= (cfg.mostLosses || 4);
  /** Nothing being made for a second and a half (or `most` ms gone, or the chip reset too often to go on): `rested`, the
   * moment the rest began. @param {number} most */
  const quiet = async (most) => {
    const end = performance.now() + most; let since = 0;
    while (performance.now() < end && !lostMany()) {
      if (S.ready && !S.busy()) { since ||= performance.now(); if (performance.now() - since >= 1500) return { ok: true, rested: since }; } else since = 0;
      await sleep(100);
    }
    return { ok: false };
  };
  const step = async (/** @type {string} */ name, /** @type {() => Promise<any>} */ f) => {
    const at = ms(), p0 = performance.now(), n = losses.length, l0 = { ...long }; tell({ step: name });
    let ok = false, err = '', more = /** @type {Record<string, any>} */ ({});
    try { const v = await f(); if (v && typeof v === 'object') { const { ok: o, rested, ...rest } = v; ok = o !== false; more = { ...rest, ...(rested ? { settled: Math.round(rested - p0) } : {}) }; } else ok = v !== false; } catch (e) { err = plain(/** @type {any} */ (e)?.message || e); }
    out.steps[name] = { at, ms: ms() - at, ok: ok ? 1 : 0, ...more, ...(long.n > l0.n ? { long: long.n - l0.n, longMs: Math.round(long.ms - l0.ms), longWorst: Math.round(long.worst) } : {}), ...(losses.length > n ? { losses: losses.length - n } : {}), ...(err ? { err } : {}) };
    marks[name] = ms();
    return ok;
  };
  /** A control dragged: a finger down as the editor counts them (app/pace.js: so its frames are drafts and the drag's own
   * counts go to its timings), the exposure swept as a preview (nothing saved), a change a frame for `n` frames, then
   * lifted. Gives the frames' pace as the page had them: the gaps between display frames. @param {number} n */
  const drag = async (n) => {
    const finger = (/** @type {string} */ type) => dispatchEvent(new PointerEvent(type, { pointerId: 987, pointerType: 'touch', isPrimary: true }));
    const gaps = /** @type {number[]} */ ([]); let last = 0;
    // where a drag's time goes: the stream's grants, what it gave the page and waited behind the GPU, and each node's own runs
    const eng0 = engine(), at0 = performance.now(), s0 = { ...(eng0?.sched?.stats || {}) }, n0 = Object.fromEntries(Object.entries(eng0?.timing || {}).map(([k, v]) => [k, [/** @type {any} */ (v).runs, /** @type {any} */ (v).ms]]));
    const spent = () => {
      const e = engine(), s1 = e?.sched?.stats;
      if (!e || e !== eng0 || !s1) return {};
      const nodes = /** @type {Record<string, number[]>} */ ({});
      for (const [k, v] of Object.entries(e.timing || {})) { const runs = /** @type {any} */ (v).runs - (n0[k]?.[0] || 0); if (runs > 0) nodes[k] = [runs, Math.round(/** @type {any} */ (v).ms - (n0[k]?.[1] || 0))]; }
      return { sched: { ms: Math.round(performance.now() - at0), granted: s1.granted - (s0.granted || 0), yields: s1.yields - (s0.yields || 0), yieldMs: Math.round((s1.yieldMs || 0) - (s0.yieldMs || 0)), waitMs: Math.round((s1.waitMs || 0) - (s0.waitMs || 0)), held: s1.held - (s0.held || 0), longest: Math.round(s1.longest || 0), gap: Math.round(s1.gap || 0), ahead: s1.ahead }, nodes };
    };
    let work = /** @type {Record<string, unknown>} */ ({});
    finger('pointerdown');
    try {
      for (let i = 1; i <= n && !lostMany(); i++) {
        const d = 0.6 * Math.sin((i / n) * Math.PI);
        S.preview((/** @type {any} */ own) => ({ ...own, light: { ...own.light, exposure: (own.light?.exposure || 0) + d } }));
        S.events.dispatchEvent(new Event('draw'));
        const t = /** @type {number} */ (await new Promise((r) => requestAnimationFrame(r)));
        if (last) gaps.push(t - last); last = t;
        await sleep(30);
      }
      work = spent();   // (the drag itself: before the lift's settle)
      S.preview(null); S.events.dispatchEvent(new Event('draw'));
    } finally { finger('pointerup'); }
    gaps.sort((a, b) => a - b);
    const q = await quiet(45_000);
    return { ...q, ...work, frames: gaps.length + 1, gap50: Math.round(gaps[gaps.length >> 1] || 0), gap95: Math.round(gaps[Math.floor(gaps.length * 0.95)] || 0), gapWorst: Math.round(gaps[gaps.length - 1] || 0) };
  };
  /** An export's pieces asked for while the editor shows the photo (as an export from the editor does: engine/graph/export.js,
   * 960 px squares, 16-bit, the network's), for `most` ms; nothing encoded, nothing kept. @param {number} most */
  const pieces = async (most) => {
    const P = S.photo(); if (!P?.render) return { ok: false, why: 'no graph' };
    const edit = S.shownEdit(), [sw, sh] = P.size(edit, 0), cols = Math.ceil(sw / 960), rows = Math.ceil(sh / 960), times = /** @type {number[]} */ ([]), t0 = performance.now();
    let tier = '', err = '';
    for (let k = 0; k < cols * rows && performance.now() - t0 < most && !lostMany(); k++) {
      const i = (Math.floor(rows / 2) * cols + k) % (cols * rows), x = (i % cols) * 960, y = Math.floor(i / cols) * 960, t = performance.now();
      try { const r = await P.render({ edit, region: { x, y, w: Math.min(960, sw - x), h: Math.min(960, sh - y) }, level: 0, tier: 'best', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false }, produce: { tta: 1 }, degrade: false, owner: 'selftest' }); tier = r.tier; times.push(Math.round(performance.now() - t)); }
      catch (e) { err = plain(/** @type {any} */ (e)?.message || e); break; }
    }
    const later = times.slice(1);
    return { ok: times.length > 0 && !err, made: times.length, total: cols * rows, firstMs: times[0] ?? null, meanMs: later.length ? Math.round(later.reduce((a, b) => a + b, 0) / later.length) : times[0] ?? null, tier, ...(err ? { why: err } : {}) };
  };
  /** The small picture (the engine's nodes/small.js: Anvil run on the copy every zoom below 100 % is drawn from): how long
   * until it was whole, and how near it is to the 100 % picture shrunk to a third, over the middle of the photo. `db`:
   * the two pictures' PSNR; `rough`: how rough each is (noise and finest texture), the small one first. Numbers only. */
  const small = async () => {
    const P = S.photo(); if (!P?.render) return { ok: false, why: 'no graph' };
    const K = /** @type {any} */ (await import('./metrics.js')), st = () => P.small?.() || null, t = performance.now();
    if (!st()) await until(() => !!st(), 8000);   // (the pass begins a little after the view settles)
    if (!st()) return { ok: false, why: 'not made here' };
    const fresh = !st().complete, whole = await until(() => !!st()?.complete, 90_000), wholeMs = Math.round(performance.now() - t);
    if (!whole) return { ok: false, why: 'not whole', blocks: st()?.blocks ?? 0, wholeMs };
    await quiet(30_000);
    const edit = S.shownEdit(), [sw, sh] = P.size(edit, 0), side = Math.min(960, Math.floor(Math.min(sw, sh) / 3) * 3);
    const region = { x: Math.floor((sw - side) / 6) * 3, y: Math.floor((sh - side) / 6) * 3, w: side, h: side }, out8 = { space: 'srgb', depth: 8, dither: false };
    const a = await P.render({ edit, region, level: 1, tier: 'full', purpose: 'analysis', output: out8, degrade: false, owner: 'selftest' });
    const b = await P.render({ edit, region, level: 0, tier: 'best', purpose: 'export', output: out8, produce: { tta: 1 }, degrade: false, owner: 'selftest' });
    const im = (/** @type {any} */ r) => ({ data: new Uint8ClampedArray(r.words.buffer, r.words.byteOffset, r.words.byteLength), width: r.rect.w, height: r.rect.h });
    const big = K.shrink3(im(b)), n = Math.min(big.width, big.height, a.rect.w - (region.x / 3 - a.rect.x), a.rect.h - (region.y / 3 - a.rect.y));
    if (!(n > 16)) return { ok: false, why: 'too small', wholeMs };
    const sm = K.crop(im(a), region.x / 3 - a.rect.x, region.y / 3 - a.rect.y, n, n), ref = K.crop(big, 0, 0, n, n), d = K.diff(sm, ref);
    return { ok: true, fresh: fresh ? 1 : 0, ...(fresh ? { wholeMs } : {}), blocks: st()?.blocks ?? 0, db: +d.psnr.toFixed(2), mean: +d.mean.toFixed(3), rough: [+K.rough(sm).toFixed(3), +K.rough(ref).toFixed(3)], tier: plain(b.tier) };
  };
  const from = Date.now();
  try {
    await step('open', () => until(() => !!S.ready && !!S.current(), cfg.openMs || 90_000));
    out.pipeline = S.pipeline(); out.fallback = plain(S.pipelineNote?.() || '');
    await step('fit', () => quiet(cfg.fitMs || 150_000));
    if (cfg.warmWait) await step('warm', async () => { await sleep(cfg.warmWait); return quiet(60_000); });   // (the viewer's warm-up starts 1.8 s after the first picture)
    if (!lostMany()) await step('zoom', async () => { Z.toggle(); await sleep(400); return quiet(cfg.zoomMs || 120_000); });
    if (cfg.script !== 'short' && !lostMany()) {
      for (let k = 0; k < 2; k++) await step(`pan${k + 1}`, async () => { Z.panBy(-Math.round(innerWidth * 0.7), k ? -Math.round(innerHeight * 0.4) : 0, true); await sleep(500); return quiet(90_000); });
      await step('drag100', () => drag(36));
      // the same drag with every picture made the long way (eval.js `SPARE` off: the geometry for every draft, the idle
      // finishing pass copied, the layer gathered): what the spared work is worth on this phone, in one run
      if (!lostMany()) { const E = /** @type {any} */ (await import('/lab/engine/graph/eval.js')); E.SPARE.on = false; try { await step('drag100long', () => drag(36)); } finally { E.SPARE.on = true; } }
    }
    if (!lostMany()) await step('unzoom', async () => { Z.toggle(); await sleep(400); return quiet(60_000); });
    if (cfg.script !== 'short' && !lostMany()) await step('dragfit', () => drag(36));
    if (cfg.script !== 'short' && !lostMany()) await step('small', () => small());
    if (cfg.exportMs && !lostMany()) { await step('export', () => pieces(cfg.exportMs)); await step('after', () => quiet(60_000)); }   // (an export with the viewer up: the two share the chip's memory)
    if (cfg.linger) await step('linger', async () => { await sleep(cfg.linger); return true; });   // (a reset comes late: the copy, the blocks around)
  } catch (e) { out.err = plain(/** @type {any} */ (e)?.message || e); }
  // what the editor itself noted meanwhile (app/timings.js: this phone's own numbers)
  try {
    const all = JSON.parse(localStorage.getItem('th.editor.timings') || '[]');
    out.timings = all.filter((/** @type {any} */ t) => t.at >= from && ['open', 'settle', 'detail', 'fine', 'edit', 'lost', 'oom', 'full'].includes(t.kind)).slice(-60).map((/** @type {any} */ t) => { const { at, ...rest } = t; return { t: at - from, ...rest }; });
  } catch { out.timings = []; }
  const eng = engine(), b = eng?.budget?.stats;
  if (b) out.budget = { limitMb: Math.round((eng.budget.limit || 0) / 1048576), peakMb: Math.round(b.peak / 1048576), heldMb: Math.round(b.total / 1048576), refused: b.refused, refusedBy: b.refusedBy,
    peaksMb: Object.fromEntries(Object.entries(b.peaks || {}).map(([k, v]) => [k, Math.round(/** @type {number} */ (v) / 1048576)])) };
  if (eng) { out.runs = Object.fromEntries(Object.entries(eng.timing || {}).map(([k, v]) => [k, [/** @type {any} */ (v).runs, Math.round(/** @type {any} */ (v).ms)]])); const r = eng.residents?.stats || {}; out.residents = { evicted: r.evicted ?? 0, evictedHeld: r.evictedHeld ?? 0 }; out.sched = eng.sched?.stats ? { granted: eng.sched.stats.granted, deepest: eng.sched.stats.deepest } : null; }
  try { out.model = await N.modelStatus(); } catch { /* not asked for */ }
  try { out.gentle = Object.fromEntries(['detail', 'starfish', 'copy', 'prep', 'small'].map((k) => [k, G.level(k)])); } catch { /* none */ }
  out.shaders = snap(programs);
  out.losses = losses; out.faults = faults; out.ooms = ooms; out.took = ms(); out.stage = S.photo?.() ? 'graph' : S.current() ? 'classic' : 'none';
  out.heapMb = Math.round((/** @type {any} */ (performance).memory?.usedJSHeapSize || 0) / 1048576);
  tell({ step: 'done', result: out });
}
main().catch((e) => tell({ step: 'done', result: { key: cfg.key, err: plain(e?.message || e), losses, faults, took: ms() } }));
