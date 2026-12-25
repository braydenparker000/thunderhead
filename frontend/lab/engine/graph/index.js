// @ts-check
// The render graph's façade (docs/design/EDITOR-ARCHITECTURE.md §1.11): every consumer opens a photo here and asks it for
// pictures. One engine per device (pools, residents, scratch, one scheduler) is shared by every open photo; a photo's
// keys hold its id. `render` resolves when the request is complete at its tier, or at the tier memory allowed (`why`
// says), never with part of a picture. A lost device drops the engine; the next request makes a new one on a new
// device, and the photo says `lost` so its viewports climb again from preview.
import { acquire, onLost } from './device.js';
import { budget as pageBudget, NoRoom } from './budget.js';
import { cpuBackend } from './cpu.js';
import { gpuBackend } from './backend.js';
import { scheduler, PRIORITY } from './schedule.js';
import { Degrade, engineOn, evaluator, letGo } from './eval.js';
import { Pins } from './cache.js';
import { allNodes } from './node.js';
import { processOf } from './process.js';
import { levelSize } from './grid.js';
import { createViewport } from './present.js';
import { filler, holdFill, restFill } from './fill.js';
import { colourFor } from './colour.js';
import { jobOf, blame } from '../gentle.js';
import { allMaking } from '../work.js';
import { outOfMemory } from '../gpu-memory.js';
import { probeModel } from './which-net.js';

export { registerNode } from './node.js';
export { hashOf, nodeKey } from './keys.js';
export { reserve, plan as budgetPlan, NoRoom } from './budget.js';
export { Cancelled, DeviceLost, PRIORITY } from './schedule.js';
export { LATEST, PROCESSES, variantOf } from './process.js';
export { Degrade, holdFill };

/** @typedef {import('./node.js').Tier} Tier @typedef {import('./node.js').Purpose} Purpose @typedef {import('./node.js').Level} Level @typedef {import('./grid.js').Rect} Rect
 * @typedef {{ photo?: PhotoGraph, edit: any, region: Rect | 'all', level: Level, tier: Tier, purpose: Purpose,
 *   output?: { space: 'srgb' | 'display-p3' | 'linear-prophoto', depth: 8 | 16 | 32, dither: boolean, hdr?: boolean | number },
 *   aids?: Record<string, unknown>, produce?: { scene?: 'classic1' | 'classic2' | 'starfish', tta?: number }, priority?: number, light?: boolean, signal?: AbortSignal,
 *   node?: string, owner?: string, generation?: number, degrade?: boolean, onProgress?: (done: number, of: number) => void }} Request
 *   §1.3's request; `node` (the node to make, default the photo's sink 'output'), `owner`/`generation` (a newer generation cancels an older), `degrade` (false: reject rather than drop a tier or level) are the graph's additions
 * @typedef {{ pixels: ImageData | Uint8ClampedArray | Uint16Array | Float32Array | Uint32Array, words: Uint32Array, rect: Rect, region: Rect | 'all',
 *   level: number, tier: Tier, stage: string, key: string, ms: number, why?: string }} Result   `rect`: what the pixels cover, at `level`
 * @typedef {Awaited<ReturnType<typeof openPhoto>>} PhotoGraph */

/** What the badge calls each tier (§1.8 P2). */
export const STAGE = Object.freeze({ draft: 'Draft', preview: 'Preview', full: 'Full', best: 'Starfish' });

/** An engine on a backend (tests make their own; the page's are made by `engineFor`).
 * @param {{ backend: 'cpu' | import('./backend.js').Backend, budget?: import('./budget.js').Budget, schedule?: Parameters<typeof scheduler>[1] }} o */
export function createEngine(o) {
  const backend = o.backend === 'cpu' ? cpuBackend() : o.backend, budget = o.budget || pageBudget(), heard = /** @type {Set<() => void>} */ (new Set());
  const eng = Object.assign(engineOn({ backend, budget, sched: scheduler(backend, o.schedule) }), {
    dead: false, gpu: /** @type {import('./device.js').Gpu | null} */ (null),
    /** Hears this engine's device being lost. @param {() => void} f */
    onLost(f) { heard.add(f); return () => { heard.delete(f); }; },
    /** The device is gone (or, in a test, as if it were): everything waiting rejects with DeviceLost, every cache
     * and pipeline is dropped at once (their generations move on), and the photos on it are told. */
    lose() { eng.sched.lost(); eng.clear(backend.kind !== 'cpu');   // (a GPU's memory went with its device; the CPU's is let go here)
      for (const f of [...heard]) { try { f(); } catch (e) { console.error(e); } } },
  });
  return eng;
}
/** @typedef {ReturnType<typeof createEngine>} Engine */

let gpuEngine = /** @type {Promise<Engine> | null} */ (null);
/** The page's engine on the graph's device (a new one after a loss). */
export function engineFor() {
  gpuEngine ??= (async () => {
    const g = await acquire(), budget = pageBudget();
    const eng = createEngine({ backend: gpuBackend(g.device, { onOom: outOfMemory }), budget });   // (gpu-memory.js lowers the phone's budget for good; the page budget follows it)
    eng.gpu = g;
    try { warmPipelines(eng); } catch { /* compiled on first use, as before */ }
    const unHide = whenHidden(eng);
    const stop = onLost((lost) => {
      if (lost !== g) return;
      stop(); unHide(); eng.dead = true; gpuEngine = null;
      for (const note of allMaking()) blame(jobOf(note));   // what was being made goes gentler on this phone (gentle.js)
      eng.lose();
      eng.close(true);
    });
    return eng;
  })();
  gpuEngine.catch(() => { gpuEngine = null; });
  return gpuEngine;
}

/** A page the owner cannot see gives its graphics memory back (Android takes the chip from a background page when it
 * is short, and the editor then opened to a reset): HIDDEN_MS after the page is hidden, once the work in hand is done,
 * everything nothing is using goes (the tile pools, scratch, the network's held blocks, the open photo's mosaic and
 * copy: budget.js `empty`). The picture on the canvas stays; the rest is made again when the page is seen and asks.
 * Returns the way to stop hearing. @param {Engine} eng */
function whenHidden(eng) {
  const doc = /** @type {any} */ (globalThis).document;
  if (!doc?.addEventListener) return () => {};
  let t = /** @type {any} */ (0);
  const heard = () => {
    clearTimeout(t); t = 0;
    if (!doc.hidden || eng.dead) return;
    t = setTimeout(async () => {
      t = 0;
      try {
        await restFill();
        await eng.sched.idle();
        if (doc.hidden && !eng.dead) { letGo(eng); eng.budget.empty('the page is hidden'); }
      } catch (e) { console.error(e); }
    }, HIDDEN_MS);
  };
  doc.addEventListener('visibilitychange', heard);
  return () => { clearTimeout(t); doc.removeEventListener('visibilitychange', heard); };
}
const HIDDEN_MS = 4000;

/** The first registered node offering a service. @param {string} name */
const service = (name) => /** @type {any} */ (allNodes().find((d) => /** @type {any} */ (d.services)?.[name]))?.services[name];

/** Starts compiling the graph's own compute pipelines, all at once, once per GPU engine: when the page's engine is made
 * (`engineFor`), so they compile while the photo is read and decoded. The phone's self-test of 2026-12-10 (Mali, a photo
 * opened by its address, not from the Library): the geometry pass alone took 5.4 s to compile and the tone pass 2 s,
 * each begun only when the first picture reached it, and that picture came at 9.7 s. @param {Engine} eng */
export function warmPipelines(eng) {
  const device = eng.backend?.device;
  if (!device || eng.backend.kind === 'cpu' || /** @type {any} */ (eng).warmed) return;
  /** @type {any} */ (eng).warmed = true;
  const pipe = (/** @type {string} */ name, /** @type {(d: GPUDevice) => Promise<GPUComputePipeline> | GPUComputePipeline} */ make) => {
    let p = eng.pipes.get(name);
    if (!p) {
      p = Promise.resolve(make(device)).catch((e) => { if (eng.pipes.get(name) === p) eng.pipes.delete(name); throw e; });
      eng.pipes.set(name, p);
    }
    return p;
  };
  for (const d of allNodes()) try { d.warm?.(device, pipe, false); } catch {}
  // a draft's own programs (a finger on a slider) once the settled picture's are done: the first picture never waits behind them
  void Promise.allSettled([...eng.pipes.values()]).then(() => { if (eng.dead || eng.backend.device !== device) return; for (const d of allNodes()) try { d.warm?.(device, pipe, true); } catch {} });
}

/** How many times each photo is open now (a photo closed and opened again at once keeps what it made). */
const openNow = /** @type {Map<string, number>} */ (new Map());
/** Opens a photo's graph: its source node decodes (or a kept meta is taken), and requests can be made.
 * @param {{ id: string, raw?: () => Promise<ArrayBuffer | File>, kind: 'raf' | 'jpeg' | 'stack' | string, kept?: { l1?: Uint16Array, meta?: Record<string, any> }, pick?: (edit: any) => import('./colour.js').Pick, shotEv?: number | (() => number) }} source
 *   `pick`: the camera profile, look table and .cube an edit names (`edit.look.profile`, `edit.look.lut.id`), as the editor has them loaded; none: the camera matrix;
 *   `shotEv`: the EV the shot opens at (the editor's baseline and push), or a function read once the source has decoded; none: 0
 * @param {{ engine?: Engine, sink?: string, manifest?: Record<number, Record<string, string>> }} [o] `engine`: a test's (default the page's GPU engine); `sink`: the node pictures end in */
export async function openPhoto(source, o = {}) {
  let eng = o.engine || await engineFor();
  const sink = o.sink || 'output', isTest = sink.startsWith('t.');
  const match = (/** @type {any} */ d) => (isTest ? d.id.startsWith('t.') : !d.id.startsWith('t.'));
  const opener = allNodes().find((d) => d.open && match(d)) || allNodes().find((d) => d.open);
  const opened = (opener && !source.kept?.meta ? await opener.open?.(source, { id: source.id }) : null) || {};
  const meta = /** @type {Record<string, any>} */ ({ ...(source.kept?.meta || {}), ...(opened.meta || opened) });
  if (!(meta.width > 0 && meta.height > 0)) throw new Error('openPhoto: the source said no size (meta.width, meta.height)');
  // the brightness the shot opens at (the editor's baseline and the camera's DR push: session.js `shotEv`), read once the decoder has said
  const shotEv = typeof source.shotEv === 'function' ? source.shotEv() : source.shotEv;
  if (meta.shotEv == null && typeof shotEv === 'number') meta.shotEv = shotEv;
  // the photo's colour for an edit (develop nodes): graph/colour.js's, unless the source gave its own
  if (typeof meta.colour !== 'function') {
    const copy = meta.copy?.proxy ? meta.copy : source.kept?.l1 ? { proxy: source.kept.l1, width: meta.copyWidth, height: meta.copyHeight } : null;
    meta.colour = colourFor({ proxy: copy?.proxy || null, width: copy?.width || 0, height: copy?.height || 0, meta }, source.pick);
  }
  const lostHeard = /** @type {Set<() => void>} */ (new Set());
  const gone = new AbortController();   // the photo closed: its work stops at its next step (`close`)
  openNow.set(source.id, (openNow.get(source.id) || 0) + 1);
  const svc = (/** @type {string} */ name) => /** @type {any} */ (allNodes().find((d) => match(d) && /** @type {any} */ (d.services)?.[name]))?.services[name];
  /** The picture's L0 size under an edit's geometry (a geometry node's `size` service; the sensor's without one). @param {any} edit @param {number} [level] @returns {[number, number]} */
  const size = (edit, level = 0) => { const s = svc('size'); const [w, h] = s ? s(edit, meta) : [meta.width, meta.height]; return levelSize(w, h, level); };
  let ev = evaluator(eng, { id: source.id, meta }, size, o.manifest);
  const tell = () => { for (const f of [...lostHeard]) f(); };
  let unhear = eng.onLost(tell);
  /** The engine now (a new one on a new device after a loss). `tier`: the one to be planned: at `best` which network runs
   * is known first (which-net.js), since the plan's inputs and keys depend on it. @param {string} [tier] */
  const current = async (tier) => {
    if (tier === 'best') await probeModel();
    if (eng.dead) { eng = await engineFor(); ev = evaluator(eng, { id: source.id, meta }, size, o.manifest); unhear(); unhear = eng.onLost(tell); }
    return { eng, ev };
  };
  const ctxOf = (/** @type {Request} */ r) => /** @type {import('./node.js').Ctx} */ ({ photo: { id: source.id, meta }, edit: r.edit, level: r.level, tier: r.tier,
    purpose: r.purpose, process: processOf(r.edit, o.manifest), output: r.output || null, produce: r.produce || null, aids: r.aids || null });
  const ticketOf = (/** @type {Request} */ r) => ({ owner: r.owner, generation: r.generation ?? 0, priority: r.priority ?? PRIORITY[/** @type {keyof typeof PRIORITY} */ (r.purpose)] ?? 50, light: !!r.light, signal: r.signal || null, gone: gone.signal });
  // the network over the whole photo, behind everything else (fill.js): begun by a settled view (present.js)
  const smallHeard = /** @type {Set<() => void>} */ (new Set());
  const fill = filler({ id: source.id, current: (tier) => current(tier), ctxOf: (r) => ctxOf(r), ticketOf: (r) => ticketOf(r), cancel: (owner, below) => eng.sched.cancel(owner, below),
    landed: () => { for (const f of [...smallHeard]) f(); } });

  /** One request at one tier and level into CPU memory (whole-piece on export when scratch allows, else cell by cell). @param {Request} req */
  async function once(req) {
    // a request that may run the network holds the pass over the whole photo off while it is made (one network job at a time)
    const free = req.level === 0 && req.tier === 'best' ? await holdFill() : null;
    try { return await once1(req); } finally { free?.(); }
  }
  /** @param {Request} req */
  async function once1(req) {
    const { eng: e, ev: v } = await current(req.tier);
    const runOnce = async (/** @type {boolean} */ whole) => {
      let out = /** @type {Uint32Array | null} */ (null), at = /** @type {Rect} */ ({ x: 0, y: 0, w: 0, h: 0 }), words = 1;
      const { plan, rect } = await v.evaluate({ node: req.node || sink, ctx: ctxOf(req), region: req.region, ticket: ticketOf(req), order: req.purpose === 'export' ? 'rows' : 'centre', whole, onProgress: req.onProgress },
        async (cell, srcs, p) => {
          const pins = new Pins();
          try {
            const s0 = srcs.length === 1 ? srcs[0] : null;
            const exact = s0 && s0.words === p.words && s0.rect.x === cell.x && s0.rect.y === cell.y && s0.rect.w === cell.w && s0.rect.h === cell.h;
            let got;
            if (exact) got = await e.backend.read(s0);
            else {
              const s = { store: e.arena.get(cell.w * cell.h * p.words * 4, pins), offset: 0, rect: cell, stride: cell.w, words: p.words };
              await e.sched.submit(ticketOf(req), (enc) => e.backend.gather(/** @type {any} */ (enc), s, cell, srcs, null));
              got = await e.backend.read(s);
            }
            const o2 = /** @type {Uint32Array} */ (out), row = cell.w * words;
            for (let y = 0; y < cell.h; y++) o2.set(got.subarray(y * row, (y + 1) * row), ((cell.y - at.y + y) * at.w + (cell.x - at.x)) * words);
          } finally { pins.release(); }
        },
        (p, r) => { at = r; words = p.words; out = new Uint32Array(r.w * r.h * p.words); });
      return { words: /** @type {Uint32Array} */ (out), rect, key: plan.key, precision: plan.precision, level: plan.level };
    };
    const r0 = req.region;
    if (req.purpose === 'export' && r0 !== 'all' && r0.w * r0.h * 48 <= (e.budget.caps.scratch ?? 0)) {
      try { return await runOnce(true); }
      catch (err) { if (!(err instanceof NoRoom) || err instanceof Degrade) throw err; }
    }
    return runOnce(false);
  }

  const photo = {
    id: source.id, meta, size, sink,
    ready: { l1: Promise.resolve(opened.ready?.l1), mosaic: Promise.resolve(opened.ready?.mosaic), hq: Promise.resolve(opened.ready?.hq) },
    /** One request; resolves complete at `req.tier`, or at the tier or level memory allowed (`why`). @param {Request} req @returns {Promise<Result>} */
    async render(req) {
      const t0 = performance.now();
      let tier = req.tier, level = req.level, why = /** @type {string | undefined} */ (undefined);
      for (;;) {
        try {
          const r = await once({ ...req, tier, level });
          return { pixels: pixelsOf(r.words, r.rect, r.precision), words: r.words, rect: r.rect, region: req.region, level: r.level, tier, stage: STAGE[tier], key: r.key, ms: performance.now() - t0, why };
        } catch (e) {
          if (req.degrade === false || !(e instanceof NoRoom)) throw e;
          if (e instanceof Degrade && e.tier !== tier) { why = e.message; tier = e.tier; continue; }
          if (req.purpose !== 'export' && level < 4) { why = `not enough memory: shown at level ${level + 1}`; level = /** @type {Level} */ (level + 1); continue; }
          throw e;
        }
      }
    },
    /** A viewport on a canvas (present.js). @param {any} canvas @param {Parameters<typeof createViewport>[2]} [opts] */
    viewport: (canvas, opts) => createViewport(/** @type {any} */ (photo), canvas, opts),
    /** The network over the whole photo, behind everything else (fill.js). */
    fill,
    /** @param {any} edit @param {'histogram' | 'waveform' | 'autoTone' | 'autoWhite' | 'level'} what */
    async analyse(edit, what) {
      const s = service('analyse');
      if (s) return s(photo, edit, what);
      if (what !== 'histogram') throw new Error(`analyse ${what}: no node offers it yet`);
      const r = await photo.render({ edit, region: 'all', level: 2, tier: 'full', purpose: 'analysis', output: { space: 'srgb', depth: 8, dither: false } });
      const h = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
      for (const w of r.words) { h[0][w & 255]++; h[1][(w >>> 8) & 255]++; h[2][(w >>> 16) & 255]++; }
      return h;
    },
    /** @param {any} edit @param {{ u: number, v: number }} at @param {'white' | 'tone' | 'color'} what */
    sample(edit, at, what) { const s = service('sample'); if (!s) throw new Error('sample: no node offers it yet'); return s(photo, edit, at, what); },
    /** Picture pixels → mask units (the upright uncropped picture in units of its width). @param {any} edit @param {number} u @param {number} v @returns {[number, number]} */
    toMask(edit, u, v) { const s = service('toMask'); if (s) return s(edit, meta, u, v); const [w] = size(edit); return [u / w, v / w]; },
    /** @param {any} edit @param {number} x @param {number} y @returns {[number, number]} */
    fromMask(edit, x, y) { const s = service('fromMask'); if (s) return s(edit, meta, x, y); const [w] = size(edit); return [x * w, y * w]; },
    /** @param {any} edit @param {any} spot @param {boolean} [wide] @returns {{ sx: number, sy: number }} */
    healSource(edit, spot, wide) { const s = service('healSource'); if (!s) throw new Error('healSource: no node offers it yet'); return s(photo, edit, spot, wide); },
    /** Hears this photo's device being lost (its viewports climb again from preview). @param {() => void} f */
    onLost(f) { lostHeard.add(f); return () => { lostHeard.delete(f); }; },
    /** How the small picture stands (nodes/small.js `smallToMake.state`): blocks landed, whether whole; null where none is made. */
    small: () => /** @type {any} */ (svc('small'))?.state?.(source.id) ?? null,
    /** Told as each block of the small picture lands (nodes/small.js): the copy below 100 % has changed, so a view
     * drawn from it asks again. @param {() => void} f @returns {() => void} the way to stop hearing */
    onSmall(f) { smallHeard.add(f); return () => { smallHeard.delete(f); }; },
    /** The graph's insides, for present.js and verify.js. */
    graph: { current, ctxOf, ticketOf, once, get engine() { return eng; } },
    /** Cancels this photo's work of `owner` below a generation. @param {string} owner @param {number} below */
    cancel(owner, below) { eng.sched.cancel(owner, below); },
    /** Closes the photo: its work stops (what waits is rejected now, what runs at its next step) and what it kept goes.
     * Until 2026-12-11 only what nothing was reading went: a photo left while its copy was being made kept its mosaic and
     * copy (115 MB) for good, a few photos browsed held 475 MB of the residents' 280, and the next photo found no room
     * (the phone's reports: "resident: 34 MB do not fit (475 of 280 MB held)"). So the residents are dropped again once
     * the stopped work has let go, unless the photo was opened again meanwhile. */
    close() {
      if (gone.signal.aborted) return;
      gone.abort(); fill.close(); lostHeard.clear(); smallHeard.clear(); unhear(); letGo(eng); eng.sched.sweep();
      const id = source.id, left = (openNow.get(id) || 1) - 1;
      if (left > 0) openNow.set(id, left); else openNow.delete(id);
      const drop = () => { if (!openNow.has(id)) eng.residents.drop(`${id}/`); };
      drop(); for (const ms of [300, 2000, 8000]) { const t = setTimeout(drop, ms); /** @type {any} */ (t)?.unref?.(); }
    },
  };
  return photo;
}

/** Words as the pixels a precision means: rgba8 → ImageData (where there is one), rgba16 → u16, f32 → floats. @param {Uint32Array} words @param {Rect} rect @param {string} precision */
export function pixelsOf(words, rect, precision) {
  if (precision === 'rgba8') {
    const bytes = new Uint8ClampedArray(words.buffer, words.byteOffset, words.byteLength);
    return typeof ImageData === 'function' && rect.w > 0 && rect.h > 0 ? new ImageData(/** @type {any} */ (bytes), rect.w, rect.h) : bytes;
  }
  if (precision === 'rgba16' || precision === 'f16') return new Uint16Array(words.buffer, words.byteOffset, words.length * 2);
  if (precision === 'f32') return new Float32Array(words.buffer, words.byteOffset, words.length);
  return words;
}
export { processOf };
