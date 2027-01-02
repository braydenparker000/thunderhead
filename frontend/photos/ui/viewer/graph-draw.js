// @ts-check
// The render graph's drawing (docs/design/EDITOR-ARCHITECTURE.md §1.8, §1.11, §9.1: the default pipeline): the photo
// shown by a graph viewport (engine/graph/present.js) that climbs preview → full → Starfish, each layer whole, and any
// other edit drawn by the graph's own request (`photo.render(req)`: compare's other side, before/after, the loupe, the
// aids' pixels, verify's export-path render). app/zoom.js still moves the photo (pan, pinch, glide, the rubber band);
// here the view it stands at is told to the viewport once it rests, and meanwhile the last whole layer moves with it.
//
// Two ways to put a layer on screen: a WebGPU canvas the viewport presents to (a phone), or, where presenting is not
// possible (?readback: the headless software GPU loses its device on a present; the CPU backend), the viewport's layer
// read back into a 2D canvas laid in the zoom's own space (the same transform as its detail canvases, view-math.js
// `placed`). The graph's photo is WP5's session's to hand over (`session.photo()`, §7.2), or a test's (deps.js `useGraph`).
//
// As classic draws them: the mask the Layers tab lays over the picture in red (`session.maskShown()`, the viewport's aids,
// at every level); a finger held still on a control for `STILL_MS` (350 ms) after its draft is shown sees the ladder
// climb, finger still down (the next change drafts again); "Making the better copy" says how far the copy is (proxy.js).
import * as D from './deps.js';
import * as M from './view-math.js';

/** @typedef {import('./deps.js').Drawer} Drawer */
const READBACK = new URLSearchParams(location.search).has('readback');
const note = D.timing;   // (app/timings.js `note`, through the viewer's door)
const SRGB8 = { space: /** @type {'srgb'} */ ('srgb'), depth: /** @type {8} */ (8), dither: true };
const STAGE = /** @type {Record<string, string>} */ ({ draft: 'draft', preview: 'preview', full: 'full', best: 'starfish' });
const MAKING = /** @type {Record<string, string>} */ ({ draft: 'Drawing the change', preview: 'Making the preview', full: 'Making full detail', best: 'Making Anvil' });
const syncBestLabel = (/** @type {string} */ n) => { if (n) MAKING.best = `Making ${n}`; };
void import(/* computed path: keeps viewer package isolated */ ['/lab/engine', 'neural.js'].join('/')).then((m) => {
  if (m.activeModelName) syncBestLabel(m.activeModelName());
  return m.probeModelName?.();
}).then((n) => { if (n) syncBestLabel(n); }, () => {});
globalThis.addEventListener?.('th-model', (e) => syncBestLabel(/** @type {CustomEvent} */ (e).detail?.name));
let made = /** @type {{ photo: any, d: Drawer } | null} */ (null), why0 = '', grid = /** @type {any} */ (null);
void import(/* a computed path: tsc does not follow it into the engine */ ['/lab/engine/graph', 'grid.js'].join('/')).then((m) => { grid = m; }, () => {});
/** The HDR preview's mapping (app/hdr-view.js), loaded once; used while Settings › Rendering › HDR preview is on and the
 * screen says it is HDR (a WebGPU canvas only: never with ?readback or the CPU backend, present.js). */
let hdrView = /** @type {any} */ (null);
void import(/* a computed path: the app's module, as deps.js loads them */ ['../../app', 'hdr-view.js'].join('/')).then((m) => { hdrView = m; }, () => {});
/** The GPU's own sign of life (engine/gpu-memory.js `activity`): pipelines being made, work submitted and not done. */
let gpu = /** @type {{ at: number, compiling: number, working: number } | null} */ (null);
void import(['/lab/engine', 'gpu-memory.js'].join('/')).then((m) => { gpu = m.activity || null; }, () => {});
/** However busy the GPU says it is, nothing shown this long after the viewport was asked is a stall (a pass that never ends). */
const HARD_MS = 90_000;   // (180 s until 2026-12-04)

/** Why there is no graph drawer now. */
export const why = () => why0;
/** Lets go of what the graph drawer holds for the screen (nothing: the graph's caches are its own, under its budget). */
export const release = () => {};

/** The graph drawer for the photo the session (or a test) hands over; null where there is none. @param {any} injected */
export function graphDrawer(injected) {
  const S = /** @type {any} */ (D.S), photo = injected?.photo || (typeof S?.photo === 'function' ? S.photo() : null);
  if (!photo || typeof photo.viewport !== 'function') { why0 = typeof S?.photo === 'function' ? 'The render graph has not opened this photo' : 'The render graph has no stages yet: drawn the classic way'; return null; }
  if (made && made.photo === photo) return made.d;
  made = { photo, d: make(photo, () => { const e = injected?.edit; return typeof e === 'function' ? e() : e || (typeof S?.shownEdit === 'function' ? S.shownEdit() : D.editOf(null)); }, !injected) };
  return made.d;
}

/** @param {any} P the PhotoGraph @param {() => any} editNow @param {boolean} own the session's photo (its safety net is told of a failure; a test's is not) @returns {Drawer} */
function make(P, editNow, own) {
  let vp = /** @type {any} */ (null), box = /** @type {HTMLElement | null} */ (null), wrap = /** @type {HTMLElement | null} */ (null), cvs = /** @type {HTMLCanvasElement | null} */ (null);
  let view = /** @type {(() => M.View) | null} */ (null), tier = /** @type {'full' | 'best'} */ ('best'), info = { shown: null, making: null, progress: 1, why: '', level: 0 };
  let seen = false, dog = 0;   // a complete layer shown since attached; the watchdog (§9.1's safety net: nothing shown in time is a failure)
  let settled = false, stillT = 0, lastEdit = /** @type {any} */ (null);   // a finger held still: the ladder climbs with it down
  // the times the classic zoom notes (app/zoom.js `detail`, zoom-fine.js `fine`), here for the 100 % view: from where it
  // came to rest, how long until its preview, its full detail and Starfish were up (app/timings.js: the phone's reports)
  let clock = { key: '', at: 0, told: /** @type {Set<string>} */ (new Set()), level: -1, cap: '' };
  const S = /** @type {any} */ (D.S), flip = /** @type {any} */ (globalThis).thFlip || {};
  /** @param {string} code @param {any} [err] */
  const fail = (code, err) => { clearTimeout(dog); dog = 0; if (own && !seen) S?.graphFailed?.(code, err, { step: `${err ? 'draw' : 'stall'}-${info.making || 'none'}`.slice(0, 24), level: info.level, ...(gpu ? { compiling: gpu.compiling, working: gpu.working } : {}) }); };
  // a control dragged (a finger down, the edit changing): how the drafts kept up, for the phone's reports. Each change
  // asked for is timed until a draft of it (or of a later one) is up: the first, the worst and how many were drawn.
  let drag = /** @type {{ at: number, asked: number, drawn: number, first: number, worst: number, total: number, pend: Map<any, number> } | null} */ (null);
  const dragged = (/** @type {any} */ e) => { if (!drag) mark(); drag ||= { at: performance.now(), asked: 0, drawn: 0, first: 0, worst: 0, total: 0, pend: new Map() }; drag.asked++; drag.pend.set(e, performance.now()); };
  const drafted = (/** @type {any} */ e) => {
    const t = drag?.pend.get(e); if (!drag || t === undefined) return;
    const ms = performance.now() - t; drag.drawn++; drag.first ||= ms; drag.worst = Math.max(drag.worst, ms); drag.total += ms;
    for (const [k, at] of drag.pend) if (at <= t) drag.pend.delete(k);
  };
  let lifted = /** @type {{ at: number, last: number, ms: number, more: Record<string, number> } | null} */ (null);   // a drag that ended with no draft drawn: noted once its first picture is up
  /** What the graph holds and has refused (MB; refusals since the page began), with a drag's and a view's times. */
  const held = () => {
    const e = P.graph?.engine, s = e?.budget?.stats, q = e?.sched?.stats; if (!s) return {};
    const most = Object.entries(s.refusedBy || {}).sort((a, b) => /** @type {number} */ (b[1]) - /** @type {number} */ (a[1]))[0];   // the part told no most often
    return /** @type {Record<string, number | string>} */ ({ mb: s.total / 1048576, budgetMb: (e.budget.limit || 0) / 1048576, fails: s.refused, ...(most ? { part: most[0] } : {}),
      ...(q ? { count: q.granted - grantedAt, ahead: q.ahead, gap: q.gap, deepest: q.deepest } : {}) });   // and the scheduler's: submissions since the view came to rest (or the drag began), the queue's depth, ms between the GPU's completions
  };
  let grantedAt = 0;
  const mark = () => { grantedAt = P.graph?.engine?.sched?.stats?.granted || 0; };
  const dragOver = () => {
    const g = drag; drag = null;
    if (!g || !own || g.asked < 2) return;
    const now = performance.now(), more = { asked: g.asked, drawn: g.drawn, merged: Math.max(0, g.asked - g.drawn), first: Math.round(g.first), worst: Math.round(g.worst), total: Math.round(g.total), level: info.level, graph: 1 };
    if (g.drawn) note('edit', now - g.at, { ...more, ...held() }); else lifted = { at: now, last: Math.max(...g.pend.values(), g.at), ms: now - g.at, more };
  };
  const afterLift = () => { const l = lifted; lifted = null; if (l) note('edit', l.ms, { ...l.more, after: performance.now() - l.at, waited: performance.now() - l.last, ...held() }); };
  /** The watchdog (§9.1's safety net) measures a lack of progress, not the time taken (2026-12-02: a phone's first open
   * compiles its pipelines on first use, many seconds on a Mali, and the badge said "the picture took too long" on a
   * software GPU that was only slow): nothing shown AND nothing getting on (no pipeline made, no GPU work outstanding or
   * finished, no change of the viewport's stage) for `ms` is a stall; so is nothing shown in `HARD_MS` whatever. A test's
   * `stall` viewport is judged by time alone. @param {number} ms */
  const watch = (ms) => {
    const t0 = performance.now(), step = Math.max(100, Math.min(1000, ms / 4));
    let last = t0, was = '';
    const tick = () => {
      dog = 0;
      if (seen || !vp) return;
      const now = performance.now();
      if (!flip.stall) {
        if (gpu) last = gpu.compiling > 0 || gpu.working > 0 ? now : Math.max(last, gpu.at);
        const st = `${info.shown}|${info.making}|${info.progress}`;
        if (st !== was) { was = st; last = now; }
      }
      if (now - last >= ms || now - t0 >= Math.max(HARD_MS, ms)) { fail('stall'); return; }
      dog = window.setTimeout(tick, step);
    };
    dog = window.setTimeout(tick, step);
  };
  const codeOf = (/** @type {any} */ e) => (e?.name === 'NoRoom' ? 'noroom' : e?.name === 'DeviceLost' ? 'lost' : 'node');
  const heard = /** @type {Set<() => void>} */ (new Set()), tell = () => { for (const f of heard) { try { f(); } catch (e) { console.error(e); } } D.stageEvents.dispatchEvent(new Event('stage')); };
  const drafting = () => !!S?.drafting?.();
  /** The aids the view carries: the mask shown (red/grey/edges) or a colour range's reach (the session's, as classic's). */
  const aids = () => {
    if (!own) return null;
    const r = S?.rangeShown?.() ?? -1;
    if (r >= 0) return { mask: { layer: -1, view: 'range' }, range: r };
    const i = S?.maskShown?.() ?? -1;
    return i >= 0 ? { mask: { layer: i, view: S?.maskView?.() || 'red' } } : null;
  };
  /** A draft of `e` is up: held still that long with the finger down, the ladder climbs (session.js `STILL_MS`). @param {any} e */
  const still = (e) => { clearTimeout(stillT); stillT = window.setTimeout(() => { stillT = 0; if (vp && view && drafting() && editNow() === e) { settled = true; d.moved(true); } }, S?.STILL_MS ?? 350); };
  /** The graph's view for where the zoom stands: device pixels a picture pixel, the middle in picture pixels, the window. */
  const graphView = () => {
    const v = /** @type {() => M.View} */ (view)(), k = D.Z.state().k, [pw, ph] = P.size(editNow(), 0), c = M.centre(v);
    return { zoom: (v.f.w * v.z * k) / pw, cx: c.u * pw, cy: c.v * ph, w: Math.round(v.f.W * k), h: Math.round(v.f.H * k) };
  };
  /** A view come to rest (or another edit shown at rest): its clock starts; one left before Starfish was up says so. @param {any} e @param {any} gv */
  const rested = (e, gv) => {
    const key = `${gv.zoom.toFixed(4)}|${Math.round(gv.cx)}|${Math.round(gv.cy)}|${gv.w}|${gv.h}|${tier}`;
    if (key === clock.key && e === lastClocked) return;
    if (clock.level === 0 && clock.cap === 'best' && (clock.told.has('full') || clock.told.has('preview')) && !clock.told.has('best')) note('fine', performance.now() - clock.at, { left: 1, graph: 1 });
    clock = { key, at: performance.now(), told: new Set(), level: grid ? grid.levelFor(gv.zoom) : -1, cap: tier }; lastClocked = e; mark();
  };
  let lastClocked = /** @type {any} */ (null);
  /** The edit of the picture on the screen: once the chip is done with it, not when it was handed over. */
  let upE = /** @type {any} */ (null);
  const up = (/** @type {any} */ l) => {
    const q = P.graph?.engine?.backend?.device?.queue, is = () => { if (!vp || vp.layer !== l) return; upE = l.edit; D.stageEvents.dispatchEvent(new Event('layer')); };
    if (q?.onSubmittedWorkDone) q.onSubmittedWorkDone().then(is, is); else is();
  };
  /** A whole layer up: the first of its tier since the view came to rest, at 100 % (L0), is timed. @param {any} l */
  const timed = (l) => {
    if (!own || l.tier === 'draft' || l.edit !== lastClocked || clock.told.has(l.tier)) return;
    clock.told.add(l.tier);
    const ms = performance.now() - clock.at, px = l.region.w * l.region.h;
    if (l.level !== 0) { note('settle', ms, { stage: l.tier === 'best' ? 'starfish' : l.tier === 'full' ? 'full' : 'preview', level: l.level, graph: 1, px, ...held() }); return; }   // (below 100 %: the fitted photo after an edit or a move, its own kind so the 100 % times stay what they were)
    if (l.tier === 'best') note('fine', ms, { stage: 'starfish', graph: 1, px, ...held() });
    else note('detail', ms, { stage: l.tier === 'full' ? 'full' : 'preview', graph: 1, px, ...held() });
  };
  /** The GPU's programs are made on first use, seconds each on a phone (a first 100 % view waited ten: the phone's
   * reports, 2026-12-04). Once the first picture is up, a small piece of the middle is made as a draft where the view
   * stands and as the 100 % preview, behind everything else and one at a time, so their programs are ready. The
   * network's are made by the pass that runs it over the whole photo (engine/graph/fill.js), begun by the first picture. */
  let warmT = 0, warmed = false;
  const scheduleWarm = () => {
    if (warmed || !own || !vp || flip.warm === false) return;   // (`thFlip.warm = false`: the phone test's switch)
    clearTimeout(warmT);
    warmT = window.setTimeout(() => {
      warmT = 0;
      if (warmed || !vp) return;
      if (drafting() || info.making || D.fingers() > 0) { scheduleWarm(); return; }
      void warmUp();
    }, 1800);
  };
  const warmUp = async () => {
    if (warmed || !own || !view) return; warmed = true;
    const e = editNow(), [pw, ph] = P.size(e, 0), lv = grid ? grid.levelFor(graphView().zoom) : 2, mid = (/** @type {number} */ n) => ({ x: Math.max(0, Math.floor(pw / 2 - n / 2)), y: Math.max(0, Math.floor(ph / 2 - n / 2)), w: Math.min(n, pw), h: Math.min(n, ph) });
    const steps = /** @type {[string, number, number][]} */ ([['draft', lv, 256 * 2 ** lv], ['preview', 0, 256]]);
    for (const [t, level, n] of steps) {
      if (!vp) return;
      try { await P.render({ edit: e, region: mid(n), level, tier: t, purpose: 'view', output: SRGB8, owner: 'warm', priority: 1, degrade: false }); } catch { /* not had: the view makes its own when it asks */ }
    }
  };
  /** The backdrop: the fitted picture under the live canvas, seen where a pan at a zoom runs past what the canvas holds.
   * It was the WebGPU canvas copied into a 2D one in the instant every fitted layer was shown, each draft of a drag
   * and each step of a fresh photo's ladder among them (a copy of the chip's picture through the browser while the
   * chip is at its busiest; a suspect in the phone's resets of 2026-12). Now it is the settled layer's own pixels read
   * back once the view rests (BACKDROP_MS, nothing being made, no finger down). `thFlip.backdrop` is the phone test's
   * switch: 'canvas' the old way, 'off' none. */
  const BACKDROP_MS = 300;
  let baseCvs = /** @type {HTMLCanvasElement | null} */ (null), baseT = 0, baseOf = /** @type {any} */ (null);
  const fitted = (/** @type {any} */ l) => {
    if (!l || l.level <= 0) return false;
    const [pw, ph] = P.size(l.edit || editNow(), 0);
    return !(l.region.x > 4 || l.region.y > 4 || l.region.w < pw - 8 || l.region.h < ph - 8);
  };
  const putBackdrop = (/** @type {Uint8ClampedArray} */ bytes, /** @type {number} */ w, /** @type {number} */ h) => {
    if (!baseCvs) return;
    baseCvs.width = w; baseCvs.height = h;
    /** @type {CanvasRenderingContext2D} */ (baseCvs.getContext('2d')).putImageData(new ImageData(/** @type {any} */ (bytes), w, h), 0, 0);
    baseCvs.hidden = false;
  };
  const captureBackdrop = (/** @type {any} */ l) => {
    const mode = flip.backdrop || 'read';
    if (!baseCvs || !cvs || mode === 'off' || !fitted(l)) return;
    try {
      if (l.words) { putBackdrop(new Uint8ClampedArray(l.words.buffer, l.words.byteOffset, l.words.byteLength), l.rect.w, l.rect.h); return; }   // (?readback, the CPU: the layer's own words, already here)
      if (mode === 'canvas') {
        if (cvs.width > 0 && cvs.height > 0) { baseCvs.width = cvs.width; baseCvs.height = cvs.height; /** @type {CanvasRenderingContext2D} */ (baseCvs.getContext('2d')).drawImage(cvs, 0, 0); baseCvs.hidden = false; }
        return;
      }
    } catch { return; /* an unreadable canvas */ }
    if (l.tier === 'draft' || l === baseOf) return;
    clearTimeout(baseT);
    const again = () => {
      baseT = 0;
      if (!vp || !baseCvs || paused) return;
      const now = vp.layer;
      if (!now || now.tier === 'draft' || !fitted(now) || now === baseOf) return;
      if (vp.busy?.() || drafting() || D.fingers() > 0) { baseT = window.setTimeout(again, BACKDROP_MS); return; }   // (still climbing, or a finger down: once it rests)
      vp.readback().then((/** @type {any} */ im) => { if (vp && vp.layer === now && baseCvs) { baseOf = now; putBackdrop(im.data, im.width, im.height); } }, () => {});
    };
    baseT = window.setTimeout(again, BACKDROP_MS);
  };
  // a layer read back (?readback, the CPU): laid in the zoom's space, by its L0 rectangle
  let laid = /** @type {{ rect: { w: number, h: number }, region: { x: number, y: number, w: number, h: number } } | null} */ (null);
  /** Lays the last layer read back where the photo is fitted now: also when the window changes under it (the sheet rising or
   * falling), or it would stand at its old size in the corner until the next layer. */
  const lay = () => {
    if (!cvs || !view || !laid) return;
    const v = view(), [pw] = P.size(editNow(), 0), q = v.f.fw / pw, { rect: r, region: g } = laid;   // (the zoom's sensor pixels against the graph's picture pixels)
    cvs.style.transform = M.placed(v.f, r.w, r.h, g.x * q, g.y * q, g.w * q, g.h * q);
  };
  const sink = {
    /** @param {{ words: Uint32Array, rect: { w: number, h: number }, region: { x: number, y: number, w: number, h: number } }} l */
    draw(l) {
      if (!cvs || !view) return;
      cvs.width = l.rect.w; cvs.height = l.rect.h;
      /** @type {CanvasRenderingContext2D} */ (cvs.getContext('2d')).putImageData(new ImageData(/** @type {any} */ (new Uint8ClampedArray(l.words.buffer, l.words.byteOffset, l.words.byteLength)), l.rect.w, l.rect.h), 0, 0);
      laid = { rect: l.rect, region: l.region }; lay();
      cvs.hidden = false;
    },
  };
  const follow = () => { if (!wrap || !view) return; const v = view(); Object.assign(wrap.style, { left: `${v.f.ox}px`, top: `${v.f.oy}px`, width: `${v.f.w}px`, height: `${v.f.h}px`, transform: `translate(${v.tx}px, ${v.ty}px) scale(${v.z})` }); lay(); };
  let errBar = /** @type {HTMLElement | null} */ (null), retryT = 0, retried = false;
  const clearErr = () => { clearTimeout(retryT); retryT = 0; retried = false; if (errBar) { errBar.hidden = true; } };
  const showErr = (/** @type {string} */ msg) => {
    if (!box) return;
    if (!errBar) {
      errBar = document.createElement('div');
      errBar.className = 'vw-graph-err';
      errBar.setAttribute('role', 'alert');
      errBar.style.cssText = 'position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:8px;padding:4px 4px 4px 16px;border-radius:999px;background:var(--ed-surface-3);color:var(--ed-ink);font-size:14px;pointer-events:auto';
      const txt = document.createElement('span');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Retry';
      btn.style.cssText = 'min-height:44px;padding:0 16px;border-radius:999px;border:none;background:none;color:var(--ed-ink-on);font:700 14px var(--ed-font);cursor:pointer';
      btn.addEventListener('click', () => { clearErr(); d.moved(true); });
      errBar.append(txt, btn);
      box.append(errBar);
    }
    const txt = errBar.firstElementChild;
    if (txt) txt.textContent = msg;
    errBar.hidden = false;
  };
  const offs = /** @type {(() => void)[]} */ ([]);
  let paused = false;
  /** @type {Drawer} */
  const d = {
    kind: 'graph', why: '',
    pause(on) {
      const next = !!on;
      if (next === paused) return;
      paused = next;
      if (paused) { clearTimeout(dog); dog = 0; clearTimeout(warmT); warmT = 0; if (box) box.hidden = true; tell(); return; }
      if (box) box.hidden = false;
      d.moved(true);
    },
    attach(o) {
      view = o.view;
      baseCvs = document.createElement('canvas'); baseCvs.className = 'vw-graph-base'; baseCvs.hidden = true; baseCvs.setAttribute('aria-hidden', 'true');
      cvs = document.createElement('canvas'); cvs.className = 'vw-graph-canvas'; cvs.hidden = true; cvs.setAttribute('aria-hidden', 'true');
      wrap = document.createElement('div'); wrap.className = 'vw-graph-wrap'; wrap.append(baseCvs, cvs);
      box = document.createElement('div'); box.className = 'vw-graph'; box.hidden = paused; box.append(wrap);
      o.root.insertBefore(box, o.root.children[1] || null);
      const present = !READBACK && P.graph?.engine?.backend?.kind !== 'cpu';
      if (present) { box.append(cvs); }   // wrap holds the fitted backdrop; viewport places its live canvas over it
      vp = P.viewport(present ? cvs : sink, {
        margin: 0.1,
        onStage: (/** @type {any} */ s) => { info = { shown: s.shown, making: s.making, progress: s.making ? s.progress : 1, why: s.why || '', level: s.level ?? 0 }; tell(); },
        onPart: (/** @type {any} */ p) => { if (own && p.level === 0 && !clock.told.has('part')) { clock.told.add('part'); note('fine', performance.now() - clock.at, { stage: 'starfish', first: 1, graph: 1, ...held() }); } },   // (the first part of Starfish up: the whole is timed as before)
        onLayer: (/** @type {any} */ l) => { clearErr(); captureBackdrop(l); timed(l); if (l.tier === 'draft') drafted(l.edit); afterLift(); seen = true; clearTimeout(dog); dog = 0; if (own) { S?.graphShown?.(); up(l); } if (present || flip.warm) scheduleWarm(); if (l.tier === 'draft' && drafting()) still(l.edit); },
        onError: (/** @type {any} */ e) => {
          if (!seen) { fail(codeOf(e), e); return; }
          if (own) D.fault?.('draw', e, { step: `draw-${info.making || 'none'}`.slice(0, 24), level: info.level, seen: 1 });
          const whyMsg = e?.name === 'NoRoom' ? 'Low GPU memory: the picture was not updated.' : e?.name === 'DeviceLost' ? 'Graphics reset: the picture was not updated.' : 'The picture was not updated.';
          info = { ...info, making: null, progress: 1, why: whyMsg };
          tell();
          if (!retried) {
            retried = true;
            retryT = window.setTimeout(() => { retryT = 0; if (vp && view && !paused) d.moved(true); }, 400);
          } else {
            showErr(whyMsg);
          }
        },
        onReset: (/** @type {any} */ r) => { if (own) S?.graphReset?.(r); },   // (a reset under the view: how long the ladder waits, present.js AGAIN_MS; the session's timings say it)
        hdr: () => (present && own && hdrView && D.setting('render.hdrPreview', false) === true && hdrView.screenIsHdr() ? hdrView.mapper : null),   // (off: the SDR view, unchanged)
      });
      if (own) {
        S.hooks.busy = () => !paused && (!!info.making || !!vp?.busy?.());
        S.hooks.pixels = async (/** @type {any} */ e) => {
          if (paused || !vp || vp.busy?.() || aids()) return null;
          if (present && hdrView && D.setting('render.hdrPreview', false) === true && hdrView.screenIsHdr()) return null;
          const l = vp.layer;
          if (!l || l.level !== 1 || (l.tier !== 'full' && l.tier !== 'best') || l.edit !== e) return null;
          const [w1, h1] = P.size(e, 1);
          if (l.rect.x !== 0 || l.rect.y !== 0 || l.rect.w !== w1 || l.rect.h !== h1) return null;
          return /** @type {ImageData} */ (await vp.readback());
        };
        S.hooks.near = async () => {   // (what is on the screen, however far it has come: its colours are there long before the whole photo's full frame, which waits its turn. `x`, `y`, `w`, `h`: the part of the photo it is, in shares; `r`: how far round a place to take the mean, the same patch of the photo at every level)
          const l = !paused && vp?.layer, e = l && editNow();
          if (!l || aids() || (present && hdrView && D.setting('render.hdrPreview', false) === true && hdrView.screenIsHdr())) return null;
          const [w, h] = P.size(e, l.level), q = l.rect, at = { x: q.x / w, y: q.y / h, w: q.w / w, h: q.h / h, r: [7, 2][l.level] ?? 1 };
          if (l.edit !== e && JSON.stringify(l.edit?.geometry) !== JSON.stringify(e.geometry)) return null;
          const im = /** @type {ImageData} */ (await vp.readback());
          return im.width === q.w && im.height === q.h ? { im, ...at } : null;   // (another layer came meanwhile)
        };
        if (!paused) watch(S.watchMs?.() || 25000);
      }
      if (present) cvs.hidden = false;
      const docEvents = D.docEvents();
      const changed = () => d.moved(true);
      docEvents?.addEventListener('change', changed); offs.push(() => docEvents?.removeEventListener('change', changed));
      S?.events?.addEventListener('draw', changed); offs.push(() => S?.events?.removeEventListener('draw', changed));   // (the session's own: the Crop board's uncropped picture, "as shot" held)
      // (the viewport hears the reset itself and asks again in its own time: present.js AGAIN_MS; nothing is asked from here)
      const onLost = () => { clearErr(); if (!info.why) info = { ...info, why: 'Graphics reset. Redrawing…' }; tell(); };
      const onOom = () => { if (seen) showErr('Low GPU memory: the picture was not updated.'); };
      addEventListener('th-graph-lost', onLost); offs.push(() => removeEventListener('th-graph-lost', onLost));
      addEventListener('th-gpu-oom', onOom); offs.push(() => removeEventListener('th-gpu-oom', onOom));
      const offLift = D.onLift(() => { dragOver(); settled = false; clearTimeout(stillT); stillT = 0; if (!paused) vp?.draft(false); });
      if (typeof offLift === 'function') offs.push(offLift);
      if (!paused) d.moved(true);
      return () => { clearTimeout(dog); dog = 0; clearTimeout(stillT); stillT = 0; clearTimeout(warmT); warmT = 0; clearTimeout(baseT); baseT = 0; baseOf = null; clearErr(); if (own && S?.hooks) { S.hooks.busy = null; S.hooks.pixels = null; S.hooks.near = null; } for (const f of offs.splice(0)) f(); vp?.dispose(); vp = null; box?.remove(); box = wrap = cvs = baseCvs = errBar = null; view = null; laid = null; paused = false; if (made?.d === d) made = null; };
    },
    moved(resting) {
      if (paused || !vp || !view) return;
      follow();
      if (flip.stall && own) return;   // (a test: a viewport that never shows, for the watchdog)
      const down = drafting(), e = editNow();
      if (down && e !== lastEdit && lastEdit) dragged(e);
      if (!down || e !== lastEdit) { settled = false; clearTimeout(stillT); stillT = 0; }   // (a change drafts again; its draft shown arms the wait)
      lastEdit = e;
      if (down && settled) vp.still(); else vp.draft(down);
      vp.moving(!resting);
      const gv = graphView();
      if (resting && !down) rested(e, gv);
      vp.show(e, gv, tier, aids());
    },
    cap(t) { tier = t; if (!paused && vp && view) vp.show(editNow(), graphView(), tier, aids()); },
    stage: () => {
      return { stage: STAGE[info.shown || 'preview'] || 'preview', progress: info.progress, why: info.why,
        ...(info.making ? { label: MAKING[info.making] } : {}) };   // (what is made, not the rung above what shows: a draft over Full is not "Making Anvil")
    },
    onStage: (fn) => { heard.add(fn); return () => heard.delete(fn); },
    /** The edit the picture on the screen was made from. */
    shownEdit: () => upE,
    async altFit(st, o) {
      const e = st ? D.editOf(st) : editNow(), level = Math.max(1, grid && view ? grid.levelFor(graphView().zoom) : 2);
      const r = await P.render({ edit: e, region: 'all', level, tier: 'full', purpose: 'view', output: SRGB8, light: !!o?.light });
      return /** @type {ImageData} */ (r.pixels);
    },
    async altRegion(st, X, Y, w, h, _stop, o) {
      const e = st ? D.editOf(st) : editNow(), q = scaleOf(), rect = { x: Math.round(X / q), y: Math.round(Y / q), w: Math.round(w / q), h: Math.round(h / q) };
      if (own && typeof S?.render === 'function') {   // the session's `render(edit, { region })`: the one door another edit is drawn by
        const r = await S.render(e, { region: [rect.x, rect.y, rect.w, rect.h], light: !!o?.light });
        return r ? { im: r.im, X: r.X * q, Y: r.Y * q, w: r.w * q, h: r.h * q } : null;
      }
      const r = await P.render({ edit: e, region: rect, level: 0, tier: tier === 'best' ? 'full' : tier, purpose: 'view', output: SRGB8, light: !!o?.light });
      return { im: /** @type {ImageData} */ (r.pixels), X: r.rect.x * q, Y: r.rect.y * q, w: r.rect.w * q, h: r.rect.h * q };
    },
    async exportRegion(X, Y, w, h) {
      const q = scaleOf(), r = await P.render({ edit: editNow(), region: { x: Math.round(X / q), y: Math.round(Y / q), w: Math.round(w / q), h: Math.round(h / q) }, level: 0, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } });
      const px = /** @type {Uint16Array} */ (r.pixels), n = r.rect.w * r.rect.h, out = new Uint8ClampedArray(n * 4);
      for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(px[i * 4 + c] / 257); out[i * 4 + 3] = 255; }
      return new ImageData(out, r.rect.w, r.rect.h);
    },
    async shown() {
      const l = vp?.layer;
      if (!l || l.level !== 0) return null;
      const im = /** @type {ImageData} */ (await vp.readback()), q = scaleOf();
      return { im, X: l.region.x * q, Y: l.region.y * q, w: l.region.w * q, h: l.region.h * q, stage: STAGE[l.tier] || 'full' };
    },
    async pixels() {
      const l = vp?.layer, e = editNow();
      if (l && l.tier !== 'draft' && l.edit === e) {
        const [lw, lh] = P.size(e, l.level);
        if (l.rect.x === 0 && l.rect.y === 0 && l.rect.w === lw && l.rect.h === lh) {
          try { return /** @type {ImageData} */ (await vp.readback()); } catch { /* fall back to altFit */ }
        }
      }
      return d.altFit(null);
    },
    release: () => {},
  };
  /** @type {any} */ (d).viewport = () => vp;   // (tests: the viewport itself, its layer and readback)
  /** The zoom's sensor pixels a graph picture pixel (1 when both say the same size). */
  const scaleOf = () => { const v = D.Z.state(), [pw] = P.size(editNow(), 0); return v.f.fw / pw || 1; };
  return d;
}
