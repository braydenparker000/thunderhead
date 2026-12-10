// @ts-check
// The self-test's engine work (docs/engineering/TRUTH.md, "The phone as the instrument"): a photo from the Library opened
// by the editor's own session (app/session.js: the same decoder, copy, profile and starting values the owner gets), then
// at a few standard places of it a square of the sensor made three ways by the engine's real full-size paths
// (engine/full.js): as the 100 % view makes it (a screen view, a part at a time, as app/zoom.js asks), as Starfish's view
// makes it (as app/zoom-fine.js asks), and as an export makes it (a deep view, as engine/export.js asks, Starfish's too),
// each read back as pixels and measured here (metrics.js). Nothing leaves the phone from here, and a RAF picked from
// the phone is opened for the test only: nothing of it is kept.
import * as photo from '/photos/app/session.js';
import * as store from '/photos/app/store.js';
import { BUILD } from '/lab/engine/build.js';
import { note } from '/photos/app/timings.js';
import { sendSoon } from '/th/report/journal.js';
import { amplified, blockiness, choosePoints, diff, falseColour, sharpness } from './metrics.js';

export const SIDE = 512, EDGE = 12;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const pace = { stop: () => false, note: () => {} };

/** The Library's photos, newest first: id, name. */
let read = /** @type {Promise<unknown> | null} */ (null);
export async function library() { await (read ||= store.init()); return store.photos().map((/** @type {any} */ p) => ({ id: p.id, name: p.name || p.id })); }
/** A picked file opened for this test only (app/visit.js): held in this page's memory, never added to the Library and
 * never written (no record, no copy, no document, so no migration either); its id. @param {File} f */
export async function add(f) { await (read ||= store.init()); return store.visit(f); }

/** Opens a photo and waits until its full-size pixels are on the GPU and nothing is being drawn. @param {string} id @param {(s: string) => void} say */
export async function open(id, say) {
  const t = performance.now();
  // each step goes to the phone's reports as it happens (numbers and fixed words), so a run given up on still says where it stood
  const state = () => ({ ready: photo.ready ? 1 : 0, whole: (onGraph() ? photo.photo() : photo.whole()) ? 1 : 0, busy: photo.busy() ? 1 : 0, graph: photo.pipeline() === 'graph' ? 1 : 0 });
  note('self', 0, { step: 'open' });
  await (read ||= store.init());   // (a stage's page has read nothing yet: the Library first, or there is no such photo to open)
  await photo.open(id);
  note('self', performance.now() - t, { step: 'opened', ...state() });
  // on the render graph the photo is whole once the graph has it (it has no classic full-size view: until 2026-12-04 this
  // page waited ten minutes for one); a minute and a half of nothing is a failure said plainly
  const there = () => (onGraph() ? !!photo.photo() : !!photo.whole());
  for (let i = 0; i < 900 && !(photo.ready && there() && !photo.busy()); i++) {
    if (i % 20 === 0) say(`Opening… ${Math.round((performance.now() - t) / 1000)} s`);
    if (i % 100 === 99) { note('self', performance.now() - t, { step: 'waiting', ...state() }); sendSoon(); }
    await sleep(100);
  }
  note('self', performance.now() - t, { step: 'ready', ...state() });
  if (!there()) throw new Error(photo.lost() ? photo.LOST : 'the photo has no full-size view on this phone');
  return (performance.now() - t) / 1000;
}

/** Whether the open photo is drawn by the render graph (the squares are then asked of the graph itself: `P.render`). */
export const onGraph = () => photo.pipeline() === 'graph';
const SRGB8 = { space: /** @type {'srgb'} */ ('srgb'), depth: /** @type {8} */ (8), dither: true };
/** The open photo's size in sensor pixels. */
export const sizeOf = () => (onGraph() ? /** @type {any} */ (photo.photo()).size(photo.shownEdit(), 0) : photo.shape());
/** The asked square cut from a graph result (its rectangle may be wider than asked). @param {any} r @param {number} X @param {number} Y @param {number} div 1, or 257 for 16-bit codes */
function cut(r, X, Y, div) {
  const px = r.pixels.data || r.pixels, d = new Uint8ClampedArray(SIDE * SIDE * 4), ox = X - r.rect.x, oy = Y - r.rect.y;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const i = ((oy + y) * r.rect.w + ox + x) * 4, k = (y * SIDE + x) * 4; for (let j = 0; j < 3; j++) d[k + j] = div === 1 ? px[i + j] : Math.round(px[i + j] / div); d[k + 3] = 255; }
  return new ImageData(d, SIDE, SIDE);
}
/** One square on the render graph: as the 100 % view asks for it, or as an export does (16-bit, undithered). @param {number} X @param {number} Y @param {{ best?: boolean, deep?: boolean }} o */
export async function graphSquare(X, Y, o) {
  const P = /** @type {any} */ (photo.photo()), t = performance.now(), tier = o.best ? 'best' : 'full';
  // Evict idle tile pools before the export check so export renders its own path rather than reading back zoom's cached L0 tiles.
  if (o.deep) for (const pool of P.graph?.engine?.pools?.values?.() || []) pool.shrink(Infinity);
  const r = await P.render({ edit: photo.shownEdit(), region: { x: X, y: Y, w: SIDE, h: SIDE }, level: 0, tier, purpose: o.deep ? 'export' : 'view', output: o.deep ? { space: 'srgb', depth: 16, dither: false } : SRGB8 });
  const whole = r.level === 0 && r.rect.x <= X && r.rect.y <= Y && r.rect.x + r.rect.w >= X + SIDE && r.rect.y + r.rect.h >= Y + SIDE;
  return { im: whole ? cut(r, X, Y, o.deep ? 257 : 1) : null, net: r.tier === 'best', lost: r.why || '', ms: Math.round(performance.now() - t) };
}

/** The render graph's own counts for the report, numbers and fixed words only: runs of the sensor's nodes (the mosaic, the
 * copy, the scene and the detail: a mosaic or copy made more than once is a rebuild), the residents' evictions (`evictedHeld`:
 * the open photo's mosaic or copy let go), and the budget's refusals per part with the most bytes refused at once. */
export function graphCounts() {
  const eng = onGraph() ? /** @type {any} */ (photo.photo())?.graph?.engine : null;
  if (!eng) return null;
  const runs = Object.fromEntries(['raw', 'proxy', 'scene.l0', 'detail.l0'].map((k) => [k, eng.timing?.[k]?.runs ?? 0])), b = eng.budget?.stats || {}, r = eng.residents?.stats || {};
  return { runs, rebuilds: { mosaic: Math.max(0, runs.raw - 1) }, residents: { entries: r.entries ?? 0, held: r.held ?? 0, evicted: r.evicted ?? 0, evictedHeld: r.evictedHeld ?? 0 },
    refused: b.refused ?? 0, refusedBy: { ...(b.refusedBy || {}) }, refusedMost: { ...(b.refusedMost || {}) }, lent: b.lent ?? 0, lentMost: { ...(b.lentMost || {}) },
    limitMb: Math.round((eng.budget?.limit || 0) / 1048576), peakMb: Math.round((b.peak || 0) / 1048576), peaksMb: Object.fromEntries(Object.entries(b.peaks || {}).map(([k, v]) => [k, Math.round(/** @type {number} */ (v) / 1048576)])) };
}
/** The sensor chain's runs (the scene and the detail at L0) a request made. @param {ReturnType<typeof graphCounts>} a @param {ReturnType<typeof graphCounts>} b */
const chainOf = (a, b) => (a && b ? (b.runs['scene.l0'] - a.runs['scene.l0']) + (b.runs['detail.l0'] - a.runs['detail.l0']) : null);

/** The fitted photo's pixels, as on screen (the session's own canvas; on the render graph, the graph's fitted picture). */
export async function fitted() {
  if (onGraph()) { const r = await /** @type {any} */ (photo.photo()).render({ edit: photo.shownEdit(), region: 'all', level: 2, tier: 'full', purpose: 'view', output: SRGB8 }); return /** @type {ImageData} */ (r.pixels); }
  await photo.frame();
  const c = photo.canvas, g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')), o = new OffscreenCanvas(c.width, c.height), og = /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d'));
  if (g && c.width) return g.getImageData(0, 0, c.width, c.height);
  og.drawImage(c, 0, 0); return og.getImageData(0, 0, c.width, c.height);
}

/** One view's square of the sensor at (X, Y), with the engine to itself; `best` Starfish's, `deep` the export's. @param {number} X @param {number} Y @param {{ best?: boolean, deep?: boolean }} o */
async function square(X, Y, o) {
  if (onGraph()) return graphSquare(X, Y, o);
  const big = /** @type {any} */ (photo.whole()), t = performance.now();
  let im = /** @type {ImageData | null} */ (null), net = false, lost = '';
  await photo.alone(async () => {
    await photo.settle();
    const m = o.deep ? EDGE : 0, v = await big.view(SIDE + 2 * m, SIDE + 2 * m, null, false, !!o.deep, !!o.best);
    try {
      net = v.net; lost = v.lost || '';
      const at = o.deep ? await v.region(X - m, Y - m, SIDE + 2 * m, SIDE + 2 * m, {}) : await v.region(X, Y, SIDE, SIDE, null, pace);
      if (!at) return;
      if (!o.deep) { const r = await v.read(); im = new ImageData(new Uint8ClampedArray(r.data), r.width, r.height); return; }
      const half = await v.halves(), d = new Uint8ClampedArray(SIDE * SIDE * 4);
      for (let r = 0; r < SIDE; r++) for (let c = 0; c < SIDE; c++) { const i = ((Y - at.Y + r) * at.cw + X - at.X + c) * 4, k = (r * SIDE + c) * 4; for (let j = 0; j < 3; j++) d[k + j] = Math.round(half[i + j] / 257); d[k + 3] = 255; }
      im = new ImageData(d, SIDE, SIDE);
    } finally { v.dispose(); }
  });
  await photo.settle().catch(() => {});
  return { im, net, lost, ms: Math.round(performance.now() - t) };
}

/** The measures of one square. @param {ImageData} im @param {number} X @param {number} Y */
const measure = (im, X, Y) => { const s = sharpness(im); return { seams: blockiness(im, X, Y), sharp: +s.lapVar.toFixed(1), fine: +s.fine.toFixed(3), falseColour: +falseColour(im).ratio.toFixed(4) }; };

/** Limits a pass is judged by: seams at the tile periods no stronger in the 100 % view than in the export of the same
 * square (which makes no tiles of that size; on a 512 square a photo's own content scores up to about 1 at 96 px) and none
 * in their difference, and the 100 % view the export within dither. */
export const PASS = { seam: 0.15, diffSeam: 0.5, periods: ['96', '32', '16'], mean: 1.0, max: 12 };

/** The whole self-test on the open photo: `n` places, each made by the 100 % view and the export, by classic and by
 * Starfish. @param {number} n @param {boolean} neural @param {(s: string) => void} say */
export async function run(n, neural, say) {
  const fit = await fitted(), [fw, fh] = sizeOf();
  const places = choosePoints(fit.data, fit.width, fit.height, fw, n + 2).filter((p) => p.why === 'detail').slice(0, Math.max(1, n - 1)).concat([{ u: 0.5, v: 0.5, why: 'centre' }]).slice(0, n);
  const out = /** @type {any[]} */ ([]), crops = /** @type {{ name: string, im: ImageData }[]} */ ([]);
  for (let i = 0; i < places.length; i++) {
    const p = places[i], X = Math.max(0, Math.min(fw - SIDE, Math.round(p.u * fw - SIDE / 2))), Y = Math.max(0, Math.min(fh - SIDE, Math.round(p.v * fh - SIDE / 2)));
    const one = /** @type {any} */ ({ place: i, why: p.why, u: p.u, v: p.v, X, Y });
    for (const [kind, best] of /** @type {[string, boolean][]} */ ([['classic', false], ['starfish', true]])) {
      if (best && !neural) continue;
      say(`Place ${i + 1} of ${places.length}: ${kind} at 100 %…`);
      const c0 = graphCounts(), z = await square(X, Y, { best }), chain = chainOf(c0, graphCounts());
      note('self', z.ms, { step: `${kind}-zoom`, place: i, places: places.length, made: z.im ? 1 : 0, net: z.net ? 1 : 0 });
      say(`Place ${i + 1} of ${places.length}: ${kind} as exported…`);
      const e = await square(X, Y, { best, deep: true });
      note('self', e.ms, { step: `${kind}-export`, place: i, places: places.length, made: e.im ? 1 : 0, net: e.net ? 1 : 0 });
      const r = /** @type {any} */ ({ zoomMs: z.ms, exportMs: e.ms, net: z.net && e.net, zoomNet: z.net, exportNet: e.net, lost: z.lost || e.lost, ...(chain == null ? {} : { chain }) });
      if (z.im) { r.zoom = measure(z.im, X, Y); crops.push({ name: `p${i}-${kind}-zoom`, im: z.im }); }
      if (e.im) { r.export = measure(e.im, X, Y); crops.push({ name: `p${i}-${kind}-export`, im: e.im }); }
      if (z.im && e.im) { const d = diff(z.im, e.im); r.zoomVsExport = { mean: +d.mean.toFixed(3), max: d.max, psnr: +d.psnr.toFixed(2), seams: blockiness(amplified(z.im, e.im, 1), X, Y) }; }
      const seam = r.zoom && r.export ? Math.max(...PASS.periods.map((k) => (r.zoom.seams[k] ?? 0) - (r.export.seams[k] ?? 0))) : 1, dseam = r.zoomVsExport ? Math.max(...PASS.periods.map((k) => r.zoomVsExport.seams[k] ?? 0)) : 1;
      r.pass = !!(r.zoom && r.export && seam <= PASS.seam && dseam <= PASS.diffSeam && r.zoomVsExport.mean <= PASS.mean && r.zoomVsExport.max <= PASS.max && (!best || (z.net && e.net)));
      r.why = !r.zoom || !r.export ? 'not made' : seam > PASS.seam ? `seams ${seam.toFixed(2)} above the export's` : dseam > PASS.diffSeam ? `seams in 100 % − export ${dseam.toFixed(2)}` : r.zoomVsExport.mean > PASS.mean || r.zoomVsExport.max > PASS.max ? `100 % differs from export (mean ${r.zoomVsExport.mean}, max ${r.zoomVsExport.max})` : best && (!z.net || !e.net) ? `Starfish did not run (${z.lost || e.lost || 'unknown'})` : '';
      one[kind] = r;
    }
    out.push(one);
  }
  return { places: out, crops, fitted: { width: fit.width, height: fit.height, ...measure(fit, 0, 0) } };
}

/** What the phone is: its GPU as the browser names it, its memory and cores, the engine's build, the zoom's state (when
 * zoom.js says it), how gentle the engine is after a GPU reset (gentle.js levels) and the editor's last timings of its 100 % views. */
export async function device() {
  const a = await navigator.gpu?.requestAdapter().catch(() => null), info = /** @type {any} */ (a)?.info || {};
  let stage = null; try { const z = /** @type {any} */ (await import('/photos/app/zoom.js')); stage = typeof z.stage === 'function' ? z.stage() : null; } catch {}
  let gentle = null; try { const g = /** @type {any} */ (await import('/lab/engine/gentle.js')); gentle = Object.fromEntries(['detail', 'starfish', 'copy', 'prep'].map((k) => [k, { level: g.level(k), share: g.share?.(k) ?? null, waitMs: g.waitIn?.(k) ?? null }])); } catch {}   // after a GPU reset the 100 % view is drawn in smaller pieces (gentle.js)
  let model = null; try { const n = /** @type {any} */ (await import('/lab/engine/neural.js')); model = (await n.probeModelName?.()) || n.activeModelName?.() || null; } catch {}
  let timings = []; try { timings = JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((/** @type {any} */ t) => t.kind === 'detail' || t.kind === 'fine').slice(-30); } catch {}
  return {
    gpu: { vendor: info.vendor || '', architecture: info.architecture || '', device: info.device || '', description: info.description || '', f16: !!a?.features.has('shader-f16'), subgroups: !!a?.features.has(/** @type {any} */ ('subgroups')), subgroupMin: info.subgroupMinSize || null, subgroupMax: info.subgroupMaxSize || null, timestamps: !!a?.features.has('timestamp-query'), maxBuffer: a?.limits.maxBufferSize || 0, maxStorage: a?.limits.maxStorageBufferBindingSize || 0 },
    model, memoryGB: /** @type {any} */ (navigator).deviceMemory || null, cores: navigator.hardwareConcurrency || null, ua: navigator.userAgent, build: BUILD, dpr: devicePixelRatio, screen: [screen.width, screen.height], stage, gentle, timings,
  };
}

/** An export's pieces made as the export asks for them (engine/graph/export.js: 960 px squares from the picture's corner,
 * each alone, 16-bit, Starfish's), timed one by one until `most` ms have gone by or `count` are made; nothing is encoded
 * or kept. `tta` 4: Ultra's four views. Gives each piece's ms and the network's block runs it took, and the whole
 * export's time at that rate. @param {{ most: number, count?: number, tta?: number, from?: number }} o @param {(s: string) => void} say */
export async function exportPieces(o, say) {
  const P = /** @type {any} */ (photo.photo()), edit = photo.shownEdit(), [sw, sh] = P.size(edit, 0), CORE = 960, cols = Math.ceil(sw / CORE), rows = Math.ceil(sh / CORE), total = cols * rows;
  const eng = P.graph.engine, runsOf = () => Object.values(eng.timing || {}).reduce((s, v) => s + (/** @type {any} */ (v).runs || 0), 0), netOf = () => eng.timing?.['scene.l0']?.runs || 0;
  const pieces = /** @type {{ i: number, ms: number, net: number, runs: number, tier: string }[]} */ ([]), t0 = performance.now(), from = o.from ?? Math.max(0, Math.floor(rows / 2) * cols + Math.floor(cols / 2) - 1);
  let err = '';
  for (let k = 0; k < (o.count ?? total) && performance.now() - t0 < o.most; k++) {
    const i = (from + k) % total, x = (i % cols) * CORE, y = Math.floor(i / cols) * CORE, region = { x, y, w: Math.min(CORE, sw - x), h: Math.min(CORE, sh - y) };
    say(`Export piece ${k + 1}${o.tta === 4 ? ' (Ultra)' : ''}…`);
    const n0 = netOf(), r0 = runsOf(), t = performance.now();
    try {
      const r = await P.render({ edit, region, level: 0, tier: 'best', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false }, produce: { tta: o.tta === 4 ? 4 : 1 }, degrade: false, owner: 'selftest' });
      pieces.push({ i, ms: Math.round(performance.now() - t), net: netOf() - n0, runs: runsOf() - r0, tier: r.tier });
    } catch (e) { err = String(/** @type {any} */ (e)?.message || e).slice(0, 160); break; }
  }
  const later = pieces.slice(1), mean = later.length ? later.reduce((s, p) => s + p.ms, 0) / later.length : pieces[0]?.ms || 0;
  return { total, cols, rows, pieces: pieces.slice(0, 40), made: pieces.length, firstMs: pieces[0]?.ms ?? null, meanMs: Math.round(mean), wholeS: Math.round((mean * total) / 1000), ...(err ? { err } : {}) };
}
