// @ts-check
// Presentation (docs/design/EDITOR-ARCHITECTURE.md §1.8). A viewport owns one canvas the photo is shown on. What it shows
// is a layer: the picture over the visible rectangle at one (level, tier, key), assembled cell by cell into a back
// buffer of its own and put on the canvas in one submission once every cell is in it (P1: complete or not at all; the
// canvas keeps the last complete layer until then, placed by CSS for the view of now). A layer climbs the ladder
// preview → full → best (P2), each step whole, starting at the highest step the caches already hold whole; `onStage`
// says what is shown, what is being made and how far it is, for the badge. While a finger works a control (P3) only
// drafts are asked, at most one at a time (the newest edit waits for the one being made), and on lift the ladder
// starts again for the newest edit (from the highest step whose inputs the caches hold, as any view's): the settle is owed, whatever is called after. While a finger moves
// the photo (P4) nothing is asked; the layer is moved. A newer view cancels the older's work at its next submission.
// One exception to P1: Starfish over the full picture of the same view comes up part by part (PART), and the blocks around
// a settled 100 % view are made ahead with nothing shown (`ahead`). And where a picture already covers a new 100 % view
// (the fitted one, a double tap), Starfish wanted and to be had (an X-Trans photo, not gentler after a reset), the view
// goes straight to Starfish, part by part over that picture spread to 100 % (present-spread.js), with no standard layers
// made first; Starfish not to be had there (its memory, its network) makes the standard full layer instead.
// Starfish's parts come up in the order that shows one soonest (`soonest`: the part needing the fewest blocks of the
// network not yet made, the nearest the middle among those), and a 100 % view no picture covers (a pan, a jump) makes
// the preview and then Starfish over it, part by part, with no standard full layer between (`over`).
// A view may carry aids (§1.3 `aids`: the mask laid over the picture in red, `{ mask: { layer } }`), asked and keyed with it.
// The HDR preview (`opts.hdr`, the editor's: photos/app/hdr-view.js) adds, for a WebGPU canvas only, the HDR rendition of
// each settled layer (`output.hdr`, as the Ultra HDR export makes its gain map) and shows the two mapped to extended range
// (present-hdr.js); a draft reuses the last rendition of the same rectangle. Without it nothing here changes.
import { levelFor, SCALE, intersect, tilesOf, centreOut, sensorOrigin } from './grid.js';
import { Pins } from './cache.js';
import { NoRoom } from './budget.js';
import { holdFill } from './fill.js';
import { canvasState, toCanvas } from './present-hdr.js';
import { spread } from './present-spread.js';
import { level as gentler } from '../gentle.js';

/** @typedef {import('./node.js').Tier} Tier @typedef {import('./grid.js').Rect} Rect
 * @typedef {{ zoom: number, cx: number, cy: number, w?: number, h?: number }} View   zoom: device pixels a picture pixel at L0; cx, cy: the view's middle in L0 picture pixels; w, h: the viewport in device pixels (default the canvas parent's)
 * @typedef {{ shown: Tier | null, making: Tier | null, progress: number, why?: string, level?: number }} StageInfo
 * @typedef {{ tier: Tier, level: number, rect: Rect, region: Rect, key: string, edit: any, words: Uint32Array | null }} Layer   `rect` at `level`; `region` the L0 rectangle it covers */

/** Whether a view is made as one piece (each node once over all of it), not cell by cell: `thWhole = false` is the phone speed test's other way. */
const asOne = () => /** @type {any} */ (globalThis).thWhole !== false;
const LADDER = /** @type {Tier[]} */ (['preview', 'full', 'best']);
/** Starfish over the full picture of the same view comes up part by part (P1's one exception: both are the same picture
 * of the same edit, the parts only finer, and a view's blocks take seconds each on a phone): the view is cut into 480 px
 * cells (exact half of STARFISH_CORE = 960, anchored on sensorOrigin) so cells land inside single neural blocks without
 * straddling 960-px block seams. */
const PART = 480;
/** And once a 100 % view is whole at Starfish, the blocks around it are made (nothing shown: the caches and the phone's
 * kept blocks hold them, nodes/scene.js `keepBlocks`), this many L0 pixels each way, so a pan finds them. */
const AROUND = 640;
const sameRect = (/** @type {Rect} */ a, /** @type {Rect} */ b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const within = (/** @type {Rect} */ a, /** @type {Rect} */ b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
/** A Starfish layer's parts in the order that shows one soonest. A part can be shown once every block of the network it
 * reads is made, and it reads past its own edges (the lens's pass, sharpening's reach, whole tiles): from the middle
 * outward, the first part of a view waited for four blocks where a neighbour needed one (the phone's self-test,
 * 2026-12-10: the first part of a 100 % view came 7 to 8 s after the zoom, at 1.5 s a block). So: at each step the part
 * needing the fewest blocks not yet made or already counted, the nearest the middle among those (`cells` is given
 * middle outward). The parts and their pixels are the same; only their order changes.
 * @template {Rect} T @param {T[]} cells @param {(c: T) => string[]} blocksOf @returns {T[]} */
export function soonest(cells, blocksOf) {
  const left = cells.map((c) => ({ c, b: blocksOf(c) })), have = new Set(), out = [];
  if (left.every((e) => !e.b.length)) return cells;
  while (left.length) {
    let best = 0, least = Infinity;
    for (let i = 0; i < left.length && least > 0; i++) { let n = 0; for (const b of left[i].b) if (!have.has(b)) n++; if (n < least) { least = n; best = i; } }
    const [e] = left.splice(best, 1);
    for (const b of e.b) have.add(b);
    out.push(e.c);
  }
  return out;
}
let ids = 0;
/** After the graphics chip resets under a view it is made again, always (the owner, 2026-11-17: "It should just keep
 * trying"), with sense. The first reset in a while starts the ladder again at once. One within FORGET_MS of the last is
 * the ladder's own work taking the chip down, and asking for it again at once is a loop that locks the phone (2026-12:
 * a fresh RAF reset the chip again and again, each reset answered in the same instant). Then only the easy picture is
 * made (the preview, a level coarser at 100 %: the copy's pixels, none of the sensor's work) and the whole ladder waits
 * AGAIN_MS[n], longer each time, the badge saying so; a reset under the easy picture waits that whole while before
 * anything is asked. A hidden page asks nothing: a phone takes the chip from a page in the background, which is not
 * the view's doing (not counted), and the view is asked again when the page is seen. */
export const AGAIN_MS = [0, 4_000, 15_000, 60_000, 240_000, 600_000], FORGET_MS = 120_000;
const inWords = (/** @type {number} */ ms) => (ms < 90_000 ? `${Math.max(1, Math.ceil(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** The steps a view climbs at a level up to a cap. Below 100 % (L1 and up) there is one: the decoder's copy developed
 * exactly (`full`; `preview`, its colours from the table, only where the cap asks no more), up at once and never
 * waiting for the sensor's full-size work (2026-12-11: until then a fitted view climbed preview → full, and full
 * waited for a better copy to be made from the whole sensor). At 100 % (L0): preview → full → best, as capped.
 * @param {number} level @param {Tier} cap @returns {Tier[]} */
export const ladderFor = (level, cap) => (level > 0 ? [cap === 'draft' || cap === 'preview' ? 'preview' : 'full'] : LADDER.slice(0, Math.max(1, LADDER.indexOf(cap === 'draft' ? 'preview' : cap) + 1)));

/** A viewport. `canvas`: an HTMLCanvasElement (WebGPU, or 2D on the CPU backend), or anything with `draw(layer)` (tests).
 * @param {any} photo a PhotoGraph @param {any} canvas
 * @param {{ onStage?: (s: StageInfo) => void, onLayer?: (l: Layer) => void, onError?: (e: Error) => void, frame?: () => Promise<unknown>, again?: number[], onReset?: (r: { losses: number, wait: number, easy: boolean, quiet: boolean, hidden: boolean }) => void, onPart?: (p: { tier: Tier, level: number }) => void, around?: boolean, margin?: number, space?: 'srgb' | 'display-p3' | (() => 'srgb' | 'display-p3'), hdr?: () => ({ map: (sdr: Uint32Array, hdr: Uint32Array | null, w: number, h: number) => Float32Array } | null) }} [opts] `frame`: resolves at the next display frame (drafts at most once a frame);
 *   `onError`: a layer could not be made (not a cancel, not a shortage it retries); `hdr`: the HDR preview's mapping while it is on, else null; `margin`: fraction of viewport to pad zoomed non-draft layers (default 0) */
export function createViewport(photo, canvas, opts = {}) {
  const owner = `viewport#${++ids}`, sink = typeof canvas?.draw === 'function' ? canvas : null;
  const marginFrac = typeof opts.margin === 'number' && opts.margin > 0 ? Math.min(0.5, opts.margin) : 0;
  let gen = 0, drafting = false, moving = false, disposed = false, pending = false;
  let want = /** @type {{ edit: any, view: View, cap: Tier, aids: Record<string, unknown> | null } | null} */ (null), sig = '';
  let placed = /** @type {{ rect: Rect, level: number } | null} */ (null);   // what the canvas holds while Starfish's parts come over a spread picture (not yet `shown`)
  let shown = /** @type {(Layer & { pins?: Pins, back?: any }) | null} */ (null), making = /** @type {Tier | null} */ (null), progress = 0, why = /** @type {string | undefined} */ (undefined);
  let draftBusy = false, draftAgain = false, asked = /** @type {any} */ (null), held = false;   // held: a finger held still, the ladder climbs with it down
  let around = false;   // the blocks around a settled view are being made (nothing shown)
  let retries = 0, degraded = 0;   // asked again after a shortage (and after the network was not to be had), since the owner last asked for something
  // why the network was not to be had for what the owner last asked: it stands while a standard layer is shown in its
  // place, through each asking again (which shows that layer anew), until the network's own layer is there
  let stood = /** @type {string | undefined} */ (undefined);
  // after a reset (AGAIN_MS): resets counted, when the last was, the easy picture only (`easy`), nothing at all (`quiet`), a hidden page (`asleep`)
  const waits = opts.again || AGAIN_MS, hiddenNow = () => !!(/** @type {any} */ (globalThis).document?.hidden);
  let losses = 0, lostAt = -Infinity, easy = false, quiet = false, asleep = false, easyTill = 0, againT = /** @type {any} */ (0);
  const resetWhy = () => `The graphics chip reset: full detail is tried again in ${inWords(easyTill - performance.now())}`;
  const cs = canvasState();   // the WebGPU canvas's configuration (present-hdr.js)
  let lastHdr = /** @type {{ level: number, rect: Rect, words: Uint32Array } | null} */ (null);   // the HDR preview's last rendition
  const frame = opts.frame || (() => new Promise((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r(0)) : setTimeout(r, 16))));
  const spaceOf = () => { const s = typeof opts.space === 'function' ? opts.space() : opts.space; return s === 'display-p3' && !cs.noP3 ? 'display-p3' : 'srgb'; };
  const say = () => opts.onStage?.({ shown: shown?.tier ?? null, making, progress, why, level: shown?.level });

  /** The visible L0 rectangle and the level for a view. When `pad` is true and `opts.margin > 0`, zoomed views pad by
   * `marginFrac` of the visible box (clamped to photo bounds) so short pans stay inside rendered pixels.
   * @param {any} edit @param {View} v @param {boolean} [pad] */
  const visible = (edit, v, pad = false) => {
    const [pw, ph] = photo.size(edit, 0), w = v.w ?? (canvas?.parentElement?.clientWidth || 1) * (globalThis.devicePixelRatio || 1), h = v.h ?? (canvas?.parentElement?.clientHeight || 1) * (globalThis.devicePixelRatio || 1);
    let r = { x: Math.floor(v.cx - w / (2 * v.zoom)), y: Math.floor(v.cy - h / (2 * v.zoom)), w: Math.ceil(w / v.zoom) + 1, h: Math.ceil(h / v.zoom) + 1 };
    if (pad && marginFrac > 0 && !drafting && (r.w < pw || r.h < ph)) {
      const mx = Math.round(r.w * marginFrac), my = Math.round(r.h * marginFrac);
      r = { x: r.x - mx, y: r.y - my, w: r.w + 2 * mx, h: r.h + 2 * my };
    }
    return { region: intersect(r, { x: 0, y: 0, w: pw, h: ph }), level: levelFor(v.zoom), w, h };
  };
  /** Places the shown layer for the view of now (CSS; the canvas holds the layer's own pixels). */
  const place = () => {
    const on = placed || shown;
    if (!on || !want || !canvas?.style) return;
    const v = want.view, { w, h } = visible(want.edit, v, false), dpr = globalThis.devicePixelRatio || 1, s = SCALE[on.level];
    const left = (on.rect.x * s - (v.cx - w / (2 * v.zoom))) * v.zoom / dpr, top = (on.rect.y * s - (v.cy - h / (2 * v.zoom))) * v.zoom / dpr;
    Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', transformOrigin: '0 0', width: `${on.rect.w * s * v.zoom / dpr}px`, height: `${on.rect.h * s * v.zoom / dpr}px`, transform: `translate(${left}px, ${top}px)` });
  };

  /** Whether parts can be put on this canvas (a WebGPU canvas without the HDR preview, or a sink that takes them). @param {any} backend */
  const parts0 = (backend) => (sink ? typeof sink.part === 'function' : backend.kind !== 'cpu' && !opts.hdr?.());
  /** The shown picture (the fitted one, a slider's draft) a new 100 % view of `region` may go straight to Starfish over: it covers all of the view, and
   * Starfish is to be had for this photo and edit (X-Trans, the photo's Method not Classic, not gentler after a reset).
   * @param {any} edit @param {Rect} region @param {any} backend */
  const spreadable = (edit, region, backend) => (shown && shown.back && toBeHad(edit, backend) && covers(region) ? shown : null);
  /** Whether Starfish is to be had for this photo and edit, its parts shown as they come. @param {any} edit @param {any} backend */
  const toBeHad = (edit, backend) => parts0(backend) && !!photo.meta?.xtrans && !(gentler('starfish') > 0) && !(gentler('detail') > 0);
  /** Whether the shown picture covers an L0 rectangle (the canvas keeps it, CSS-scaled, until a new layer is whole). @param {Rect} region */
  const covers = (region) => {
    if (!shown) return false;
    const s = SCALE[shown.level];
    return within(region, { x: shown.rect.x * s, y: shown.rect.y * s, w: shown.rect.w * s, h: shown.rect.h * s });
  };
  let fell = /** @type {Tier | null} */ (null);   // the tier a Starfish layer said it fell to (Degrade), for a view that went straight to it

  /** Makes one layer whole, then shows it. Resolves false when it was superseded or failed. @param {Tier} tier @param {number} g */
  async function layer(tier, g, up = 0, cut = false, straight = false, over = false) {
    const w = /** @type {NonNullable<typeof want>} */ (want), seen = visible(w.edit, w.view, tier !== 'draft'), region = seen.region, level = Math.min(4, seen.level + up);
    if (!region) return false;
    const { eng, ev } = await photo.graph.current(tier), backend = eng.backend;   // (rejects where no device is to be had: `go` hears it)
    const hdrNow = !sink && backend.kind !== 'cpu' && !cs.broken ? opts.hdr?.() || null : null;
    const sp = hdrNow ? 'srgb' : spaceOf();
    const req = { edit: w.edit, region, level, tier, purpose: 'view', output: { space: sp, depth: 8, dither: true }, aids: w.aids, owner, generation: g, priority: tier === 'preview' || tier === 'draft' ? 100 : 50 };
    const ticket = { ...photo.graph.ticketOf(req), light: tier === 'draft' || held }, pins = new Pins();   // (a draft's gather and present are light: they run while the finger is down, as its nodes do; so does a held-still climb)
    let back = /** @type {import('./cache.js').Surface | null} */ (null), plan = /** @type {any} */ (null), at = /** @type {Rect | null} */ (null);
    making = tier; progress = 0; say();
    // Starfish over the full picture of this very view and edit: part by part, over a copy of what is shown (PART)
    const same = tier === 'best' && level === 0 && !cut && shown && (shown.tier === 'full' || (over && shown.tier === 'preview')) && shown.level === 0 && shown.edit === w.edit && shown.back && sameRect(shown.rect, region) && parts0(backend) ? shown : null;
    const wide = !same && straight && tier === 'best' && level === 0 && !cut ? spreadable(w.edit, region, backend) : null;   // (straight to Starfish: over the picture shown, spread)
    const under = same ? { rect: same.rect, fill: (/** @type {any} */ b, /** @type {Rect} */ r) => eng.sched.submit(ticket, (/** @type {any} */ enc) => backend.gather(enc, b, r, [same.back], null)) }
      : wide ? { rect: region, fill: (/** @type {any} */ b) => spread(eng, ticket, b, wide.back, wide.level) } : null;
    const [ox, oy] = photo.meta?.phase ? sensorOrigin(photo.meta.phase) : [0, 0];
    const reqCtx = photo.graph.ctxOf(req);
    let cells = under ? centreOut(tilesOf(region, { size: PART, ox, oy }), region) : undefined;
    if (cells) { try { const all = cells, need = ev.blocksFor(photo.sink, reqCtx, all); cells = soonest(all, (c) => need[all.indexOf(c)] || []); } catch { /* from the middle outward, as given */ } }
    const hitTiles = !cut && !under && tier !== 'draft' && ev.cached(photo.sink, reqCtx, region, false);
    let parts = 0;
    try {
      await ev.evaluate({ node: photo.sink, ctx: reqCtx, region, ticket, order: 'centre', cells, whole: !cut && !hitTiles && asOne(), onProgress: (/** @type {number} */ d, /** @type {number} */ n) => { if (g === gen) { progress = d / n; say(); } },
        dest: () => back },   // (a layer made as one piece is written straight into its back buffer: no copy of it is gathered)
        async (/** @type {Rect} */ cell, /** @type {any[]} */ srcs) => {
          if (srcs[0] !== back) await eng.sched.submit(ticket, (/** @type {any} */ enc) => backend.gather(enc, /** @type {any} */ (back), cell, srcs, null));
          if (!under || g !== gen || disposed || !sameRect(/** @type {any} */ (at), under.rect)) return;
          const part = { tier, level, rect: /** @type {Rect} */ (/** @type {any} */ (at)), region, cell, back: /** @type {any} */ (back) };
          if (wide && !placed) { placed = { rect: part.rect, level }; place(); }   // (the canvas holds the 100 % rectangle from now)
          if (sink) await sink.part(part); else await toCanvas(canvas, part, ticket, eng, cs, sp);
          if (!parts++) opts.onPart?.(part);
        },
        async (/** @type {any} */ p, /** @type {Rect} */ r) => {
          if (p.words !== 1) throw new Error(`present: ${p.id} gives ${p.words} words a pixel; a view shows rgba8`);
          plan = p; at = r;
          const stride = Math.ceil(r.w / 64) * 64;   // rows of 256 bytes: a canvas copy's rule
          back = { store: backOf(eng, stride * r.h * 4, pins), offset: 0, rect: r, stride, words: 1 };
          if (under && sameRect(r, under.rect)) await under.fill(back, r);
        });
      if (g !== gen || disposed) { pins.release(); if (parts) { placed = null; place(); } return false; }
      const rect = /** @type {Rect} */ (/** @type {any} */ (at)), surface = /** @type {import('./cache.js').Surface} */ (/** @type {any} */ (back));
      const words = backend.kind === 'cpu' || sink ? await backend.read(surface) : null;
      if (g !== gen || disposed) { pins.release(); if (parts) { placed = null; place(); } return false; }
      const hdr = hdrNow && !cs.broken ? hdrNow : null;   // (the HDR preview: a WebGPU canvas that takes extended range)
      const extended = hdr ? await hdrOf(hdr, req, rect, surface, backend) : null;
      if (g !== gen || disposed) { pins.release(); if (parts) { placed = null; place(); } return false; }
      const next = { tier, level, rect, region, key: plan.key, edit: w.edit, words, pins, back: surface };
      await draw(extended ? { ...next, extended } : next, ticket, eng, sp);
      shown?.pins?.release();
      if (tier === 'best') stood = undefined;
      shown = next; placed = null; making = null; why = stood; progress = 1;
      place(); opts.onLayer?.(next); say();
      return true;
    } catch (e) {
      pins.release();
      if (parts) { placed = null; place(); }
      const name = /** @type {Error} */ (e).name;
      if (name === 'AbortError' || g !== gen) return false;
      if (name === 'DeviceLost') return false;   // the photo says lost; the view starts again
      if (name === 'NoRoom' && !cut && g === gen) return layer(tier, g, up, true);   // no room for the view as one piece: cell by cell, as before
      if (name === 'NoRoom' && level < 4 && g === gen) return layer(tier, g, up + 1, true);   // too little memory for this level even alone: a coarser one, scaled (never part of one)
      why = /** @type {Error} */ (e).message; making = null; say();
      if (name === 'Degrade') {   // the network not to be had now: the standard detail meanwhile, and asked again, each time a longer wait, for as long as the view stands (never left there)
        fell = /** @type {any} */ (e).tier || 'full'; stood = why;
        const wait = waits[Math.min(++degraded, waits.length - 1)];
        const t = setTimeout(() => { if (g === gen && !disposed) go(); }, wait);
        /** @type {any} */ (t)?.unref?.();
      }
      // short of memory even at L4: other work holds it now; asked again a little later, a few times (never part of a picture meanwhile)
      if (name === 'NoRoom' && retries < 3) { retries++; setTimeout(() => { if (g === gen && !disposed) go(); }, 250); }
      else if (name !== 'Degrade') opts.onError?.(/** @type {Error} */ (e));   // a node's error, or memory not had after the retries: the owner decides (the editor's safety net)
      if (name !== 'NoRoom' && name !== 'Degrade') console.error(e);
      return false;
    }
  }

  /** The HDR preview's extended-range values for a layer: its SDR words and the HDR rendition of the same request (a draft:
   * the last one, where it covers the same rectangle), mapped by the editor's `hdr.map`; null where it cannot be had.
   * @param {any} hdr @param {any} req @param {Rect} rect @param {any} surface @param {any} backend @returns {Promise<Float32Array | null>} */
  async function hdrOf(hdr, req, rect, surface, backend) {
    const sdr = await backend.read(surface), same = (/** @type {any} */ h) => h && h.level === req.level && h.rect.x === rect.x && h.rect.y === rect.y && h.rect.w === rect.w && h.rect.h === rect.h;
    if (req.tier !== 'draft') {
      try {
        const r = await photo.render({ edit: req.edit, region: req.region, level: req.level, tier: req.tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: false, hdr: true }, owner: req.owner, generation: req.generation, priority: req.priority, degrade: false });
        lastHdr = { level: r.level, rect: r.rect, words: r.words };
      } catch (e) { if (/** @type {Error} */ (e).name === 'AbortError' || /** @type {Error} */ (e).name === 'DeviceLost') throw e; lastHdr = null; }
    }
    try { return hdr.map(sdr, same(lastHdr) ? /** @type {any} */ (lastHdr).words : null, rect.w, rect.h); } catch (e) { console.error(e); return null; }
  }

  /** Puts a complete layer on the canvas in one go. @param {Layer & { back: import('./cache.js').Surface, extended?: Float32Array | null }} l @param {any} ticket @param {any} eng @param {'srgb' | 'display-p3'} [space] */
  async function draw(l, ticket, eng, space = 'srgb') {
    if (sink) return sink.draw(l);
    if (l.words) {   // the CPU backend: a 2D canvas
      const c2 = canvas.getContext('2d'); canvas.width = l.rect.w; canvas.height = l.rect.h;
      c2.putImageData(new ImageData(/** @type {any} */ (new Uint8ClampedArray(l.words.buffer, l.words.byteOffset, l.words.byteLength)), l.rect.w, l.rect.h), 0, 0);
      return;
    }
    await toCanvas(canvas, l, ticket, eng, cs, space);   // (SDR as always; extended range while the HDR preview is on and the canvas takes it)
  }

  /** Starts making what is wanted now: a draft, or the ladder from the highest step already whole in the caches. */
  async function start() {
    if (!want || disposed) return;
    if (quiet || asleep) { say(); return; }   // after a reset: nothing is asked until its while has gone by, or the page is seen again
    if (drafting) {
      if (draftBusy) { draftAgain = true; return; }   // the newest edit waits for the draft being made
      const g = ++gen; photo.cancel(owner, g);
      draftBusy = true; pending = true;
      try { await layer('draft', g, easy && visible(want.edit, want.view, false).level === 0 ? 1 : 0); } finally { draftBusy = false; if (g === gen) pending = false; }   // (after resets: a level coarser at 100 %, as the easy picture)
      if (draftAgain && drafting) { draftAgain = false; await frame(); if (drafting) go(); }
      return;
    }
    const g = ++gen; photo.cancel(owner, g);
    const { region, level } = visible(want.edit, want.view, true);
    if (!region) return;
    pending = true;
    let hold = /** @type {Promise<() => void> | null} */ (null);
    try {
      if (easy) {   // after a reset that followed a reset: the easy picture only, the badge saying when the rest is tried
        await layer('preview', g, level === 0 ? 1 : 0);
        if (g === gen && easy && !disposed) { why = resetWhy(); say(); }
        return;
      }
      const steps = ladderFor(level, photo.meta?.picture && want.cap === 'best' ? 'full' : want.cap);
      // a 100 % view that goes to the network: the pass over the whole photo is held off while it is made (fill.js: one
      // network job at a time), and carries on, from this view outward, once it is whole. It is stopped now; the block
      // it was making is waited for only before the network's own step, never before the pictures under it
      if (level === 0 && steps[steps.length - 1] === 'best') hold = holdFill();
      const letGo = async () => { if (hold) await hold; return g === gen && !disposed; };
      let from = 0;
      try {
        const { ev } = await photo.graph.current();
        for (let k = steps.length - 1; k > 0; k--) if (ev.cached(photo.sink, photo.graph.ctxOf({ edit: want.edit, level, tier: steps[k], purpose: 'view', aids: want.aids }), region, asOne())) { from = k; break; }
      } catch { /* no plan yet: from preview */ }
      if (g !== gen || disposed) return;
      // straight to Starfish at 100 % where a picture already covers the view (the fitted one): no standard layers first
      const straight = from === 0 && level === 0 && steps[steps.length - 1] === 'best' && !!spreadable(want.edit, region, (await photo.graph.current()).eng.backend);
      // an RGB picture (JPEG/PNG) has one source producer at every tier: skip baking a 65³ preview LUT only to overwrite it with exact `full`
      if (!straight && from === 0 && photo.meta?.picture && steps[0] === 'preview' && steps.includes('full')) from = steps.indexOf('full');
      // and without Starfish, no preview at 100 % under a picture that covers the view: the sensor's chain runs once a settle (full's), not twice
      if (!straight && from === 0 && level === 0 && steps[0] === 'preview' && steps.includes('full') && covers(region)) from = steps.indexOf('full');
      if (straight) {
        from = steps.length - 1; fell = null;
        if (!await letGo()) return;
        if (!await layer('best', g, 0, false, true)) {   // Starfish not to be had now: the standard detail, as before, the badge still saying why
          const said = why;
          if (g === gen && fell && steps.includes(fell) && await layer(fell, g) && g === gen) { why = said; say(); }
          return;
        }
      }
      // a 100 % view no picture covers (a pan, a jump), Starfish to be had: the preview, then Starfish over it part by
      // part. The standard full layer between them was made only to be replaced (the phone's self-test, 2026-12-10: a
      // pan's preview came at 2.4 s, its full at 5.4 s, and only then did the network begin, done at 12.4 s)
      const over = !straight && from === 0 && level === 0 && steps[0] === 'preview' && steps.includes('full') && steps[steps.length - 1] === 'best' && toBeHad(want.edit, (await photo.graph.current()).eng.backend);
      if (g !== gen || disposed) return;
      for (let k = from + (straight ? 1 : 0); k < steps.length; k++) {
        if (g !== gen) return;
        if (over && steps[k] === 'full') continue;
        if (over && steps[k] === 'best') {
          fell = null;
          if (!await letGo()) return;
          if (!await layer('best', g, 0, false, false, true)) {   // Starfish not to be had now: the standard full detail, the badge still saying why
            const said = why;
            if (g === gen && fell && steps.includes(fell) && await layer(fell, g) && g === gen) { why = said; say(); }
            return;
          }
          continue;
        }
        if (steps[k] === 'best' && !await letGo()) return;
        if (!await layer(steps[k], g)) return;
      }
      if (g === gen && !disposed) photo.fill?.start(want.edit, region);   // (settled: the network over the rest of the photo, behind everything, from here outward)
      if (g === gen && level === 0 && steps[steps.length - 1] === 'best' && !photo.meta?.picture && opts.around !== false) void ahead(g);
    } finally { void hold?.then((free) => free()); if (g === gen) pending = false; }
  }

  /** The Starfish blocks around a settled 100 % view (AROUND), made from the view outward with nothing shown; any newer
   * view, a draft or a finger on the photo ends it. @param {number} g */
  async function ahead(g) {
    const w = want; if (!w || g !== gen || disposed || photo.meta?.picture) return;
    const seen = visible(w.edit, w.view, false), r = seen.region; if (!r || seen.level !== 0) return;
    const [pw, ph] = photo.size(w.edit, 0), big = intersect({ x: r.x - AROUND, y: r.y - AROUND, w: r.w + 2 * AROUND, h: r.h + 2 * AROUND }, { x: 0, y: 0, w: pw, h: ph });
    const [ox, oy] = photo.meta?.phase ? sensorOrigin(photo.meta.phase) : [0, 0];
    const cells = big ? centreOut(tilesOf(big, { size: PART, ox, oy }), r).filter((c) => !within(c, r)) : [];
    if (!big || !cells.length) return;
    around = true;
    const free = await holdFill();   // (the view's own surroundings first; the pass over the whole photo carries on after)
    try {
      if (g !== gen || disposed) return;
      const { ev } = await photo.graph.current('best');
      const req = { edit: w.edit, region: big, level: 0, tier: /** @type {Tier} */ ('best'), purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, aids: w.aids, owner, generation: g, priority: 10 };
      await ev.evaluate({ node: photo.sink, ctx: photo.graph.ctxOf(req), region: big, ticket: photo.graph.ticketOf(req), cells }, async () => {});
    } catch { /* ended by a newer view, or no room: nothing is owed */ } finally { free(); if (g === gen) around = false; }
  }

  /** Starts, and hears a start that could not begin (no device to be had): after a reset that is one more reset, waited
   * out as any; otherwise the owner's to decide (the editor's safety net). */
  const go = () => {
    start().catch((e) => {
      if (disposed) return;
      pending = false; making = null;
      if (/** @type {Error} */ (e)?.name === 'AbortError') return;
      if (losses && performance.now() - lostAt < FORGET_MS + waits[Math.min(losses, waits.length - 1)]) { lostNow(true); return; }
      why = /** @type {Error} */ (e)?.message; say(); opts.onError?.(/** @type {Error} */ (e));
    });
  };
  /** The device under the view is gone (AGAIN_MS). @param {boolean} [dead] no device was to be had after a reset */
  function lostNow(dead = false) {
    shown?.pins?.release(); shown = null; placed = null; making = null; lastHdr = null;
    clearTimeout(againT); againT = 0;
    if (disposed) return;
    if (!dead && hiddenNow()) {   // taken from a page in the background: asked again when the page is seen (not counted)
      asleep = true; easy = quiet = false; why = undefined; say();
      opts.onReset?.({ losses, wait: 0, easy, quiet, hidden: true });
      return;
    }
    const now = performance.now(), under = easy || dead;
    if (losses && now - lostAt > FORGET_MS + waits[Math.min(losses - 1, waits.length - 1)]) losses = 0;   // (the ladder ran a good while since: as the first)
    lostAt = now;
    const wait = waits[Math.min(losses++, waits.length - 1)] || (dead ? waits[1] : 0);
    if (!wait) { easy = quiet = false; say(); opts.onReset?.({ losses, wait, easy, quiet, hidden: false }); go(); return; }
    easy = true; quiet = under; easyTill = now + wait;
    why = resetWhy(); say();
    opts.onReset?.({ losses, wait, easy, quiet, hidden: false });
    againT = setTimeout(() => {
      againT = 0; easy = quiet = false; why = undefined; say();
      if (hiddenNow()) asleep = true; else go();
    }, wait);
    if (!quiet) go();
  }
  const seenAgain = () => { if (!asleep || disposed || hiddenNow()) return; asleep = false; go(); };
  /** @type {any} */ (globalThis).document?.addEventListener?.('visibilitychange', seenAgain);
  const unLost = photo.onLost(() => lostNow());
  // a block of the small picture landed (nodes/small.js): a view below 100 % is drawn from that copy, so it is asked
  // again (the picture up stays until the new one is whole); a view at 100 % reads none of it
  const unSmall = photo.onSmall?.(() => {
    if (disposed || !want) return;
    let level = 0;
    try { level = visible(want.edit, want.view, !drafting).level; } catch { return; }
    if (level < 1) return;
    sig = '';
    if (!moving && !drafting) api.show(want.edit, want.view, want.cap, want.aids);
  });

  const api = {
    /** What to show; cheap, call per frame: asks only when the edit, aids, level or rectangle changed.
     * @param {any} edit @param {View} view @param {Tier} tierCap @param {Record<string, unknown> | null} [aids] */
    show(edit, view, tierCap, aids = null) {
      want = { edit, view, cap: tierCap, aids };
      if (moving) { place(); return; }
      const { region, level } = visible(edit, view, !drafting), s = `${level}|${region && [region.x, region.y, region.w, region.h]}|${tierCap}|${drafting}|${aids ? JSON.stringify(aids) : ''}${opts.hdr?.() ? '|hdr' : ''}`;
      if (s === sig && edit === asked) { place(); return; }
      sig = s; asked = edit; retries = 0; degraded = 0; stood = undefined; place(); go();
    },
    /** A finger works a control: drafts while on; on lift the ladder from preview for the newest edit. @param {boolean} on */
    draft(on) { if (on) held = false; if (drafting === on) return; drafting = on; sig = ''; if (!on) go(); },
    /** A finger held still on a control: the ladder climbs now, finger down, its work let past the scheduler's hold (as
     * classic's whole frame is); the next `draft(true)` ends it. */
    still() { held = true; this.draft(false); },
    /** A finger moves the photo: nothing is asked while on; on lift the view of now is asked. @param {boolean} on */
    moving(on) { if (moving === on) return; moving = on; if (on && around) { around = false; photo.cancel(owner, ++gen); } if (!on && want) this.show(want.edit, want.view, want.cap, want.aids); },
    /** @returns {StageInfo} */ stage: () => ({ shown: shown?.tier ?? null, making, progress, why, level: shown?.level }),
    /** True from the instant `show()` queues work until the active ladder settles or is cancelled. */
    busy: () => pending || !!making,
    /** The shown layer's pixels. */
    async readback() {
      if (!shown) throw new Error('nothing is shown yet');
      const { eng } = await photo.graph.current(), words = shown.words || await eng.backend.read(/** @type {any} */ (shown.back));
      const bytes = new Uint8ClampedArray(words.buffer, words.byteOffset, words.byteLength);
      return typeof ImageData === 'function' ? new ImageData(/** @type {any} */ (bytes), shown.rect.w, shown.rect.h) : { data: bytes, width: shown.rect.w, height: shown.rect.h };
    },
    /** The layer on screen now (tests, overlays). */ get layer() { return shown; },
    /** After a reset (tests, the phone's reports): resets counted, and what is held back now. */
    get reset() { return { losses, easy, quiet, asleep, till: easyTill }; },
    dispose() { disposed = true; pending = false; gen++; photo.cancel(owner, gen); unLost(); unSmall?.(); clearTimeout(againT); againT = 0; /** @type {any} */ (globalThis).document?.removeEventListener?.('visibilitychange', seenAgain); shown?.pins?.release(); shown = null; },
  };
  return api;
}

/** A layer's back buffer: its own store under the budget's 'present' part (two at most a viewport: the one shown and
 * the one being made), let go with `pins`. @param {any} eng @param {number} bytes @param {Pins} pins */
function backOf(eng, bytes, pins) {
  if (!eng.budget.take('present', bytes, { evict: true })) throw new NoRoom(`present: ${Math.round(bytes / 1048576)} MB for a layer do not fit`);
  let store;
  try { store = eng.backend.alloc(bytes); } catch (err) { eng.budget.give('present', bytes); throw err; }
  pins.on(() => { store.destroy(); eng.budget.give('present', bytes); });
  return store;
}
