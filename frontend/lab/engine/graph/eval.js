// @ts-check
// The evaluator: a request for a node over a region becomes jobs, tiles and gathers (docs/design/EDITOR-ARCHITECTURE.md
// §1.5, §1.6). A node is planned once per request (its key from its fields, producer, variant and its inputs' keys);
// a cached node is made a tile at a time on its fixed grid (or a block of tiles at once, `group`), kept in its pool
// and found again by key; a node without a cache is made for each reader over exactly what the reader needs (fused);
// a resident node is made whole once. Every input reaches a node through the one gather (backend.js), so what a node
// sees never depends on how the region was cut. Jobs pin what they read and write; a tile being made by one request is
// waited for by another, not made twice. Drafts (§1.8 P3) reuse the last completed tile of a B–D node whose key
// changed and write nothing to the caches (their pictures are approximations, never to be found again by key).
import { nodeKey, tileKey } from './keys.js';
import { blockOf, centreOut, edgeOf, foldedBounds, gridOf, intersect, levelSize, residues, tilesOf, toLevel, PICTURE_TILE } from './grid.js';
import { Pins, arena as makeArena, pool as makePool, residents as makeResidents } from './cache.js';
import { NoRoom } from './budget.js';
import { implOf, inputsOf, isLight, needOf, nodeOf } from './node.js';
import { variantOf } from './process.js';
import { doing } from '../work.js';
import { jobOf, share, went } from '../gentle.js';

/** @typedef {import('./grid.js').Rect} Rect @typedef {import('./cache.js').Surface} Surface @typedef {import('./node.js').Ctx} Ctx
 * @typedef {import('./node.js').NodeDef} NodeDef @typedef {import('./node.js').Input} Input @typedef {import('./schedule.js').Ticket} Ticket
 * @typedef {{ def: NodeDef, id: string, level: number, ctx: Ctx, key: string, base: string, fields: any, producer: string, variant: string,
 *   parents: Plan[], frame: { w: number, h: number, r: [number, number] }, grid: { size: number, ox: number, oy: number } | null,
 *   keep: 'tiles' | 'resident' | 'none', words: number, precision: string, light: boolean }} Plan
 * @typedef {{ ticket: Ticket, draft: boolean, fresh: boolean, light?: boolean, done: number, of: number, onProgress?: (done: number, of: number) => void }} Run
 * @typedef {{ key: string, rect: Rect, made: number, surface: Surface, own: Pins, uses: number, dead: boolean }} Kept   a draft's steady input, kept between a drag's frames (`steady`) */

/** A node's tier fell short of memory and it names a lower one (§1.6: Starfish → full). */
export class Degrade extends NoRoom { constructor(/** @type {string} */ m, /** @type {import('./node.js').Tier} */ tier) { super(m); this.name = 'Degrade'; this.tier = tier; } }

/** The work a picture is spared (`steady`, `through`, `dest` below): `on` false makes every picture the long way, pixel
 * for pixel the same (the phone test's comparison: a control dragged both ways, lab/selftest/inside.js). */
export const SPARE = { on: true };

/** Lets an engine's kept draft input go (its scratch back once no job reads it). @param {{ kept: Kept | null }} eng */
export function letGo(eng) { const k = eng.kept; eng.kept = null; if (k) { k.dead = true; if (!k.uses) k.own.release(); } }

/** The shared state of one device: pools, residents, scratch, the stream. Photos share it (keys hold the photo's id).
 * @param {{ backend: import('./backend.js').Backend, sched: import('./schedule.js').Scheduler, budget: import('./budget.js').Budget }} env */
export function engineOn(env) {
  const { backend, budget } = env;
  const pools = /** @type {Map<string, import('./cache.js').Pool>} */ (new Map());
  const pipes = /** @type {Map<string, Promise<GPUComputePipeline>>} */ (new Map());
  return {
    ...env, pipes, inflight: /** @type {Map<string, Promise<void>>} */ (new Map()),
    /** Per node: runs, ms (its own run, inputs made before it not counted, nested fused readers' included) and pixels made. */
    timing: /** @type {Record<string, { runs: number, ms: number, px: number }>} */ ({}),
    /** While set (an export's few timed pieces: export.js `region`), each node's run is made alone, the GPU waited for before
     * and after it, and its true time added here by the node's name: `timing` holds only how long a run took to queue. */
    steps: /** @type {Record<string, number> | null} */ (null),
    residents: makeResidents(backend, budget), arena: makeArena(backend, budget),
    /** A drag's steady input (the geometry, while a tone control moves), and how often the caches have been given something new. */
    kept: /** @type {Kept | null} */ (null), made: 0,
    /** The pool for a cache name and tile shape. @param {string} name @param {number} size @param {number} words */
    poolOf(name, size, words) { const k = `${name}/${size}/${words}`; let p = pools.get(k); if (!p) pools.set(k, (p = makePool(backend, name, { size, words }, budget))); return p; },
    pools,
    /** Everything dropped (lost: the device took it; else destroyed). @param {boolean} lost */
    clear(lost) { letGo(this); this.made++; for (const p of pools.values()) p.clear(lost); this.residents.clear(lost); this.arena.clear(lost); pipes.clear(); this.inflight.clear(); },
    /** Drops everything and unregisters shrinkers from the shared budget. @param {boolean} [lost] */
    close(lost = false) { letGo(this); this.made++; for (const p of pools.values()) p.close(lost); pools.clear(); this.residents.close(lost); this.arena.close(lost); pipes.clear(); this.inflight.clear(); },
  };
}
/** @typedef {ReturnType<typeof engineOn>} Engine */

/** The evaluator of one photo on an engine. `pictureSize(edit, level)`: the picture's frame under an edit's geometry.
 * @param {Engine} eng @param {{ id: string, meta: Record<string, any> }} photo @param {(edit: any, level: number) => [number, number]} pictureSize
 * @param {Record<number, Record<string, string>>} [manifest] */
export function evaluator(eng, photo, pictureSize, manifest) {
  const { backend, sched } = eng, meta = photo.meta;
  const phase = /** @type {[number, number]} */ (meta.phase || [0, 0]);

  /** Plans `id` at `level` (memoised for one request). @param {string} id @param {number} level @param {Ctx} ctx @param {Map<string, Plan>} memo @returns {Plan} */
  function planOf(id, level, ctx, memo) {
    const mk = `${id}@${level}`, had = memo.get(mk);
    if (had) return had;
    const def = nodeOf(id), c = { ...ctx, level };
    const variant = variantOf(def.stage, c.process, manifest), producer = def.producer?.(c.tier, c) ?? '';
    const parents = inputsOf(def, c).map((p) => planOf(p.id, p.level, ctx, memo));
    const fields = def.keyFields(c.edit, c);
    const words = typeof def.words === 'function' ? def.words(c) : def.words, precision = (typeof def.precision === 'function' ? def.precision(c) : def.precision) ?? '';
    if (!(words >= 1 && words <= 4)) throw new RangeError(`node ${id}: ${words} words a pixel`);
    const key = nodeKey(id, variant, null, { photo: photo.id, level, producer, precision, words, fields }, parents.map((p) => p.key));
    const [w, h] = def.extent ? def.extent(c) : def.domain === 'picture' ? pictureSize(c.edit, level) : levelSize(meta.width, meta.height, level);
    const grid = def.cache && def.cache !== 'resident' ? gridOf(def.domain, level, phase) : null;
    const keep = grid ? 'tiles' : def.cache ? 'resident' : 'none';
    const plan = /** @type {Plan} */ ({ def, id, level, ctx: c, key, base: `${photo.id}/${id}@${level}`, fields, producer, variant, parents, words, precision,
      frame: { w, h, r: residues(edgeOf(def.domain, level), phase) }, grid, keep, light: isLight(def) });
    memo.set(mk, plan);
    return plan;
  }

  /** A gathered input's rectangle in bands whose tiles fit a third of the input's pool (one band where it is not tiled or fits).
   * @param {Plan} p @param {Rect} n @returns {Rect[]} */
  function bandsOf(p, n) {
    if (p.keep !== 'tiles') return [n];
    const g = /** @type {NonNullable<Plan['grid']>} */ (p.grid), fb = foldedBounds(n, p.frame.w, p.frame.h, p.frame.r);
    const cols = Math.ceil((fb.x + fb.w - g.ox) / g.size) - Math.floor((fb.x - g.ox) / g.size), rows = Math.ceil(n.h / g.size) + 1;
    const pool = eng.poolOf(p.def.cache || 'picture', g.size, p.words), fit = Math.max(1, Math.floor((eng.budget.caps[p.def.cache || 'picture'] ?? Infinity) / pool.slotBytes / 3));
    if (cols * rows <= fit) return [n];
    const step = Math.max(1, Math.floor(fit / Math.max(1, cols)) - 1) * g.size || g.size, out = [];
    for (let y = n.y; y < n.y + n.h; y += step) out.push({ x: n.x, y, w: n.w, h: Math.min(step, n.y + n.h - y) });
    return out;
  }

  /** The job's ticket: the run's, light where the node is (a finger down lets it run). @param {Run} run @param {Plan} plan @returns {Ticket} */
  const ticketOf = (run, plan) => ({ ...run.ticket, light: run.draft || !!run.light || plan.light || !!run.ticket.light });   // (the asker's light too: a held-still climb, present.js `still`)

  /** Runs a node over `rect` into `out`. @param {Plan} plan @param {Rect} rect @param {Surface} out @param {Run} run @param {(v: unknown, d?: () => void, bytes?: number) => void} [keep] */
  async function compute(plan, rect, out, run, keep) {
    const def = plan.def, need = needOf(def, rect, plan.ctx), jp = new Pins(), inputs = /** @type {Record<string, Input>} */ ({});
    const ticket = ticketOf(run, plan);
    try {
      for (const p of plan.parents) {
        const n = need[p.id];
        if (n === 'all') { inputs[p.id] = await whole(p, run, jp); continue; }
        if (p.level !== plan.level && !def.need?.(rect, plan.ctx)?.[p.id]) throw new Error(`node ${def.id}: input ${p.id} is at level ${p.level}; say what is needed of it (need)`);
        if (p.keep === 'none' && n.x >= 0 && n.y >= 0 && n.x + n.w <= p.frame.w && n.y + n.h <= p.frame.h) {
          // a fused input read wholly inside its frame is made over exactly what is needed, dense: it is the gather's own
          // result already, so it is handed over as it is (no copy of it, nor a second surface its size)
          inputs[p.id] = (await sources(p, n, run, jp))[0]; continue;
        }
        let s;
        try { s = { store: eng.arena.get(n.w * n.h * p.words * 4, jp), offset: 0, rect: n, stride: n.w, words: p.words }; }
        catch (e) { if (e instanceof NoRoom && !(e instanceof Degrade)) throw new NoRoom(`${def.id} reading ${p.id} ${n.w}×${n.h}: ${e.message}`); throw e; }
        for (const band of bandsOf(p, n)) {   // (in bands of tile rows where the input's tiles would not all fit its pool at once)
          const bp = new Pins();
          try {
            const srcs = await sources(p, band, run, bp);
            await sched.submit(ticket, (enc) => backend.gather(/** @type {any} */ (enc), s, band, srcs, p.frame));
          } finally { bp.release(); }
        }
        inputs[p.id] = s;
      }
      let release = /** @type {(() => void) | null} */ (null);
      if (def.reserve) {
        try { release = await eng.budget.reserve(def.reserve(rect, plan.ctx), def.id); }
        catch (e) { if (e instanceof NoRoom && def.fallback) throw new Degrade(`${def.note || def.id}: not enough memory now`, def.fallback); throw e; }
      }
      const impl = implOf(def, plan.variant), fn = backend.kind === 'cpu' ? impl.cpu : impl.run;
      if (!fn) throw new Error(`node ${def.id} has no ${backend.kind.toUpperCase()} implementation of ${plan.variant}`);
      const said = def.note ? doing(def.note, plan.ctx.purpose === 'prefetch') : null, scratchPins = jp;
      const steps = plan.ctx.purpose === 'export' ? eng.steps : null;
      const drained = () => backend.device?.queue.onSubmittedWorkDone().catch(() => {});
      if (steps) await drained();
      const ac = new AbortController(), t0 = performance.now(), tm = (eng.timing[def.id] ??= { runs: 0, ms: 0, px: 0 });
      try {
        await fn(/** @type {import('./node.js').Job} */ ({
          id: def.id, level: plan.level, tier: plan.ctx.tier, purpose: plan.ctx.purpose, producer: plan.producer, variant: plan.variant, process: plan.ctx.process,
          key: plan.key, fields: plan.fields, rect, out, inputs, frame: { w: plan.frame.w, h: plan.frame.h }, phase, meta, edit: plan.ctx.edit, ctx: plan.ctx,
          kind: backend.kind, device: backend.device,
          submit: (build) => sched.submit(ticket, build),
          turn: () => sched.turn(ticket),
          scratch: (bytes) => eng.arena.get(bytes, scratchPins),
          uniform: (data) => {
            if (!backend.device) return null;
            const bytes = ArrayBuffer.isView(data) ? data.byteLength : data.byteLength, b = backend.device.createBuffer({ size: Math.ceil(bytes / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            backend.device.queue.writeBuffer(b, 0, /** @type {any} */ (data)); scratchPins.on(() => b.destroy()); return b;
          },
          pipeline: (name, make) => { const k = `${name}`; let p = eng.pipes.get(k); if (!p) { p = Promise.resolve(make(/** @type {GPUDevice} */ (backend.device))); eng.pipes.set(k, p); p.catch(() => eng.pipes.delete(k)); } return p; },
          keep: (value, destroy, bytes) => keep?.(value, destroy, bytes),
          share: def.note ? share(jobOf(def.note)) : 1,
          wanted: () => sched.wanted(ticket.priority ?? 0),
          signal: run.ticket.signal || ac.signal, alive: () => sched.alive(ticket),
        }));
        if (steps) { await drained(); steps[def.id] = (steps[def.id] || 0) + performance.now() - t0; }
      } finally { said?.(); release?.(); tm.runs++; tm.ms += performance.now() - t0; tm.px += rect.w * rect.h; }
      if (def.note) went(jobOf(def.note));
    } finally { jp.release(); }
  }

  /** A resident (or whole) node's output, pinned. @param {Plan} plan @param {Run} run @param {Pins} pins @returns {Promise<Input>} */
  async function whole(plan, run, pins) {
    const res = eng.residents, rect = { x: 0, y: 0, w: plan.frame.w, h: plan.frame.h };
    const as = (/** @type {any} */ e) => ({ ...e.surface, value: e.keep?.value });
    for (;;) {
      const e = res.get(plan.key) || (run.draft && !plan.light ? res.latest(plan.base) : null);
      if (e) { res.pin(e, pins); return as(e); }
      const wait = run.draft || run.fresh ? null : eng.inflight.get(plan.key);
      if (wait) { await wait.catch(() => {}); continue; }
      // a draft that finds no whole at all (the first view at a level) makes it properly, once, and keeps it: a whole
      // made loose for every draft would cost its size in scratch each frame (its work still runs while a finger is down)
      if (run.draft && plan.keep === 'resident') {
        run = { ...run, draft: false, light: true };
        const wait2 = run.fresh ? null : eng.inflight.get(plan.key);
        if (wait2) { await wait2.catch(() => {}); continue; }
      }
      if (run.draft || plan.keep !== 'resident' || run.fresh) {   // made for this reader only
        const s = { store: eng.arena.get(rect.w * rect.h * plan.words * 4, pins), offset: 0, rect, stride: rect.w, words: plan.words };
        /** @type {{ value: unknown } | null} */ let k = null;
        await compute(plan, rect, s, run, (value, d, bytes) => {
          k = { value }; if (d) pins.on(d);
          if (bytes) { if (!eng.budget.take('resident', bytes, { evict: true })) throw new NoRoom(`${plan.def.id}: ${(bytes / 1048576).toFixed(1)} MB of its own do not fit`); pins.on(() => eng.budget.give('resident', bytes)); }   // (its textures, on the ledger while read)
        });
        return { ...s, value: /** @type {any} */ (k)?.value };
      }
      const made = res.make(plan.key, plan.base, rect, plan.words, pins, { held: !!plan.def.held?.(plan.ctx) });
      const box = { p: /** @type {Promise<void> | null} */ (null) };
      const p = box.p = (async () => {
        await null;   // (registered as in flight before any of it runs: a throw before the first await must still clear it)
        try { await compute(plan, rect, made.surface, run, (value, destroy, bytes) => { made.keep = { value, destroy }; if (bytes) res.extra(made, bytes); }); res.ready(made); eng.made++; }
        catch (err) { res.abandon(made); throw err; }
        finally { if (eng.inflight.get(plan.key) === box.p) eng.inflight.delete(plan.key); }
      })();
      eng.inflight.set(plan.key, p);
      await p;
      if (made.gen !== res.gen) continue;
      return as(made);
    }
  }

  /** The surfaces holding every pixel a read of `rect` (folded into the frame) lands on, pinned in `pins`.
   * @param {Plan} plan @param {Rect} rect @param {Run} run @param {Pins} pins @returns {Promise<Surface[]>} */
  async function sources(plan, rect, run, pins) {
    const fb = foldedBounds(rect, plan.frame.w, plan.frame.h, plan.frame.r);
    if (plan.keep === 'resident') return [await whole(plan, run, pins)];
    const loose = async () => {   // made for this reader only, exactly over what it reads
      const s = { store: eng.arena.get(fb.w * fb.h * plan.words * 4, pins), offset: 0, rect: fb, stride: fb.w, words: plan.words };
      await compute(plan, fb, s, run);
      return [s];
    };
    if (plan.keep === 'none' && SPARE.on) {
      // a fused node with nothing to do for this edit (`through`: the finishing pass without an effect on) is its input: no copy of it is made
      const t = plan.def.through?.(plan.ctx), by = t ? plan.parents.find((q) => q.id === t && q.keep === 'none' && q.level === plan.level && q.words === plan.words) : null;
      if (by) return sources(by, rect, run, pins);
      if (run.draft && !run.fresh && plan.def.steady) { const s = await steady(plan, fb, run, pins); if (s) return [s]; }
    }
    if (plan.keep === 'none' || run.fresh) return loose();
    const want = tilesOf(fb, /** @type {NonNullable<Plan['grid']>} */ (plan.grid));
    if (run.draft) return held(plan, want, pins) || loose();   // a draft: the tiles there are (fresh or last made), else made loose
    return [...new Set(await tiles(plan, want, run, pins))];
  }

  /** A fused node a drag's drafts read unchanged (`steady`: the geometry, while a tone control moves) over `fb`: made once
   * and kept from one draft to the next, where it was made over the whole view again for every frame (the phone's run of
   * 2026-12-10: a dragged control drew 5 pictures a second, each of seven submissions, two of them this node and the
   * gather under it). Kept while its key and rectangle are the same and the caches hold nothing new (`eng.made`: a tile
   * or a whole made since would be read by a draft made afresh); let go when a settled view is asked for. One at a time,
   * a sixth of scratch at most (null where it is more: made loose, as before). @param {Plan} plan @param {Rect} fb @param {Run} run @param {Pins} pins */
  async function steady(plan, fb, run, pins) {
    let k = eng.kept;
    if (k && !(k.key === plan.key && k.made === eng.made && k.rect.x === fb.x && k.rect.y === fb.y && k.rect.w === fb.w && k.rect.h === fb.h)) { letGo(eng); k = null; }
    if (!k) {
      const bytes = fb.w * fb.h * plan.words * 4;
      if (bytes > (eng.budget.caps.scratch ?? Infinity) / 6) return null;
      const own = new Pins(), made = eng.made;
      /** @type {Surface} */ let s;
      try { s = { store: eng.arena.get(bytes, own), offset: 0, rect: fb, stride: fb.w, words: plan.words }; await compute(plan, fb, s, run); }
      catch (e) { own.release(); throw e; }
      if (eng.kept || made !== eng.made) { pins.on(() => own.release()); return s; }   // (another kept meanwhile, or the caches moved on: this reader's only)
      k = eng.kept = { key: plan.key, rect: fb, made, surface: s, own, uses: 0, dead: false };
    }
    const e = k; e.uses++;
    pins.on(() => { if (!--e.uses && e.dead) e.own.release(); });
    return e.surface;
  }

  /** A cached node's tiles if every one is there, fresh or (a B–D node in a draft) the last made at its place; else null. @param {Plan} plan @param {import('./grid.js').Tile[]} want @param {Pins} pins */
  function held(plan, want, pins) {
    const g = /** @type {NonNullable<Plan['grid']>} */ (plan.grid), pool = eng.poolOf(plan.def.cache || 'picture', g.size, plan.words), out = [];
    for (const t of want) {
      const e = pool.get(tileKey(plan.key, t.i, t.j)) || (!plan.light ? pool.latest(`${plan.base}:${t.i},${t.j}`) : null);
      if (!e) return null;
      out.push(e);
    }
    for (const e of out) pool.pin(e, pins);
    return out.map((e) => e.surface);
  }

  /** A cached node's tiles, made where missing (a block at a time), pinned. @param {Plan} plan @param {import('./grid.js').Tile[]} want @param {Run} run @param {Pins} pins @returns {Promise<Surface[]>} */
  async function tiles(plan, want, run, pins) {
    const g = /** @type {NonNullable<Plan['grid']>} */ (plan.grid), pool = eng.poolOf(plan.def.cache || 'picture', g.size, plan.words);
    const out = /** @type {(Surface | null)[]} */ (want.map(() => null));
    for (let pass = 0; pass < 8 && out.some((s) => !s); pass++) {
      const missing = /** @type {number[]} */ ([]), waits = /** @type {Promise<void>[]} */ ([]), claimed = new Set();
      want.forEach((t, k) => {
        if (out[k]) return;
        const key = tileKey(plan.key, t.i, t.j), e = pool.get(key);
        if (e) { pool.pin(e, pins); out[k] = e.surface; return; }
        const w = eng.inflight.get(key);
        if (w) waits.push(w.catch(() => {})); else if (!claimed.has(key)) { claimed.add(key); missing.push(k); }   // (one tile asked twice, as a fold at the frame's edge can: made once, found in the next pass)
      });
      // missing tiles grouped by block (anchored on the grid's multiples), each block's as one rectangle
      const n = plan.def.group || 1, blocks = /** @type {Map<string, number[]>} */ (new Map());
      for (const k of missing) { const b = blockOf(want[k], n), id = `${b.bi},${b.bj}`; blocks.set(id, [...(blocks.get(id) || []), k]); }
      for (const ks0 of blocks.values()) {
        // another request may have begun some of them while the blocks before were made (the Export screen's rows while the
        // view climbs, 2026-12-02: "being made twice"): those are waited for in the next pass, never made again here
        const ks = ks0.filter((k) => { const key = tileKey(plan.key, want[k].i, want[k].j); return !pool.has(key) && !eng.inflight.has(key); });
        if (!ks.length) continue;
        const ts = ks.map((k) => want[k]);
        const made = await makeTiles(plan, pool, ts, run, pins);
        made.forEach((s, k) => { if (s) out[ks[k]] = s; });
      }
      await Promise.all(waits);
    }
    if (out.some((s) => !s)) throw new NoRoom(`${plan.id}: tiles kept being evicted before use`);
    return /** @type {Surface[]} */ (out);
  }

  /** Makes tiles into the pool (one run over their bounding rectangle); null for one made elsewhere meanwhile. @param {Plan} plan @param {import('./cache.js').Pool} pool @param {import('./grid.js').Tile[]} ts @param {Run} run @param {Pins} pins */
  async function makeTiles(plan, pool, ts, run, pins) {
    // a block is made as one rectangle only where it and its inputs leave room in scratch for what it reads (a sixth of the part each)
    const r = bbox(ts), roomy = r.w * r.h * plan.words * 4 <= (eng.budget.caps.scratch ?? Infinity) / 6;
    if (ts.length > 1 && roomy) {
      try { return await makeGroup(plan, pool, ts, run, pins); }
      catch (e) { if (!(e instanceof NoRoom) || e instanceof Degrade) throw e; }   // a block too big for the memory there is now: tile by tile
    }
    if (ts.length === 1) return makeGroup(plan, pool, ts, run, pins);
    // tile by tile, each awaited: one another request has made or begun meanwhile is left (null) for `tiles` to find
    const out = /** @type {(Surface | null)[]} */ ([]);
    for (const t of ts) { const key = tileKey(plan.key, t.i, t.j); out.push(pool.has(key) || eng.inflight.has(key) ? null : (await makeGroup(plan, pool, [t], run, pins))[0]); }
    return out;
  }
  /** @param {Plan} plan @param {import('./cache.js').Pool} pool @param {import('./grid.js').Tile[]} ts @param {Run} run @param {Pins} pins */
  async function makeGroup(plan, pool, ts, run, pins) {
    const entries = /** @type {import('./cache.js').Entry[]} */ ([]);
    try { for (const t of ts) entries.push(pool.make(tileKey(plan.key, t.i, t.j), `${plan.base}:${t.i},${t.j}`, { x: t.x, y: t.y, w: t.w, h: t.h }, pins)); }
    catch (e) { for (const x of entries) pool.abandon(x); throw e; }
    const box = { p: /** @type {Promise<void> | null} */ (null) };
    const p = box.p = (async () => {
      await null;   // (registered as in flight before any of it runs: a throw before the first await must still clear it)
      try {
        if (ts.length === 1) await compute(plan, ts[0], entries[0].surface, run);
        else {
          const jp = new Pins(), rect = bbox(ts);
          try {
            const s = { store: eng.arena.get(rect.w * rect.h * plan.words * 4, jp), offset: 0, rect, stride: rect.w, words: plan.words };
            await compute(plan, rect, s, run);
            await sched.submit(ticketOf(run, plan), (enc) => { for (const e of entries) backend.gather(/** @type {any} */ (enc), e.surface, e.surface.rect, [s], null); });
          } finally { jp.release(); }
        }
        for (const e of entries) pool.ready(e);
        eng.made++;
      } catch (err) { for (const e of entries) pool.abandon(e); throw err; }
      finally { for (const e of entries) if (eng.inflight.get(e.key) === box.p) eng.inflight.delete(e.key); }
    })();
    for (const e of entries) eng.inflight.set(e.key, p);
    await p;
    return entries.map((e) => e.surface);
  }

  /** Evaluates `node` for a request, cell by cell: each cell's surfaces are handed to `into` (which gathers them where
   * it keeps the result) and let go. Cells are the node's own grid's (a cached node) or the picture/sensor grid's.
   * @param {{ node: string, ctx: Ctx, region: Rect | 'all', ticket: Ticket, order?: 'centre' | 'rows', cells?: Rect[], whole?: boolean, fresh?: boolean, onProgress?: (done: number, of: number) => void,
   *   dest?: (plan: Plan, rect: Rect) => Surface | null | undefined }} o `dest`: where a request made as one piece (`whole`) is written, the asker's own surface (rows of its stride): no copy of it is gathered after
   * @param {(cell: Rect, srcs: Surface[], plan: Plan) => Promise<void>} into
   * @param {(plan: Plan, rect: Rect) => Promise<void> | void} [start] told the plan and the level rectangle before any work */
  async function evaluate(o, into, start) {
    const memo = /** @type {Map<string, Plan>} */ (new Map()), plan = planOf(o.node, o.ctx.level, o.ctx, memo);
    const all = { x: 0, y: 0, w: plan.frame.w, h: plan.frame.h };
    const rect = o.region === 'all' ? all : intersect(toLevel(o.region, o.ctx.level), all);
    if (!rect) throw new RangeError('the region is outside the picture');
    await start?.(plan, rect);
    const grid = plan.grid || gridOf(plan.def.domain === 'sensor' ? 'sensor' : 'picture', plan.def.domain === 'sensor' ? 0 : plan.level, phase) || { size: PICTURE_TILE, ox: 0, oy: 0 };
    const one = !!o.whole && !o.cells;   // the region as one piece: each node above the caches runs once over all of it (what the seam checks compare the cuts with)
    const own = /** @type {Rect[]} */ (o.cells || (one ? [rect] : tilesOf(rect, grid)));
    const cells = o.order === 'rows' || o.cells || one ? own : centreOut(own, rect);
    const run = /** @type {Run} */ ({ ticket: o.ticket, draft: o.ctx.tier === 'draft', fresh: !!o.fresh, done: 0, of: cells.length, onProgress: o.onProgress });
    if (!run.draft && o.ctx.purpose === 'view') letGo(eng);   // (the drag is over, or the finger rests: its kept geometry's scratch goes back)
    for (const [k, cell] of cells.entries()) {
      sched.check(o.ticket);
      const part = intersect(cell, rect);
      if (!part) continue;
      const pins = new Pins();
      try {
        run.ticket = { ...o.ticket, rank: k };
        if (!run.draft) await warm(plan, part, run, false);   // cached tiles below first, each with nothing above it holding scratch
        const srcs = (o.cells || one) && plan.keep !== 'resident' ? [await cellOf(plan, part, run, pins, one ? o.dest : undefined)] : await sources(plan, part, run, pins);
        await into(part, srcs, plan);
      } finally { pins.release(); }
      run.done++; run.onProgress?.(run.done, run.of);
    }
    return { plan, rect };
  }
  /** Makes the cached tiles a read of `rect` lands on, deepest first, before the fused nodes above them run: a fused chain
   * holds its gathers in scratch while it runs (finish ← develop ← warp at L0, about 4 MB a picture cell), and a tile made
   * inside it would add its own (a detail tile's 336² gather, a scene block's) on top, past the phone's scratch (8 MB,
   * budget.js). Made here, each tile has the scratch to itself; the chain then finds it in its pool. Only the order changes:
   * what is made, and its pixels, are the same. `self`: whether `plan`'s own tiles are made too (not the request's node).
   * @param {Plan} plan @param {Rect} rect @param {Run} run @param {boolean} self */
  async function warm(plan, rect, run, self) {
    if (plan.keep === 'resident') return;   // (a whole: made once, when it is first read)
    const fb = foldedBounds(rect, plan.frame.w, plan.frame.h, plan.frame.r);
    let at = fb, want = /** @type {import('./grid.js').Tile[]} */ ([]);
    if (plan.keep === 'tiles') {   // (a cached node is made a whole tile at a time, whatever part of it is read: its tiles' inputs are warmed)
      const g = /** @type {NonNullable<Plan['grid']>} */ (plan.grid), pool = eng.poolOf(plan.def.cache || 'picture', g.size, plan.words);
      want = tilesOf(fb, g).filter((t) => !pool.has(tileKey(plan.key, t.i, t.j)) && !eng.inflight.has(tileKey(plan.key, t.i, t.j)));
      if (!want.length) return;
      at = bbox(want);
    }
    const need = needOf(plan.def, at, plan.ctx);
    for (const q of plan.parents) { const n = need[q.id]; if (n && n !== 'all') await warm(q, n, run, true); }
    if (self && want.length) { const pins = new Pins(); try { await tiles(plan, want, run, pins); } finally { pins.release(); } }
  }
  /** A cell made as one rectangle by the node itself (seamCheck's other cuts), into the asker's surface where it gave one that holds it.
   * @param {Plan} plan @param {Rect} part @param {Run} run @param {Pins} pins @param {(plan: Plan, rect: Rect) => Surface | null | undefined} [dest] */
  async function cellOf(plan, part, run, pins, dest) {
    const d = SPARE.on ? dest?.(plan, part) : null;
    if (d && d.words === plan.words && d.stride >= d.rect.w && part.x >= d.rect.x && part.y >= d.rect.y && part.x + part.w <= d.rect.x + d.rect.w && part.y + part.h <= d.rect.y + d.rect.h) { await compute(plan, part, d, run); return d; }
    const s = { store: eng.arena.get(part.w * part.h * plan.words * 4, pins), offset: 0, rect: part, stride: part.w, words: plan.words };
    await compute(plan, part, s, run);
    return s;
  }

  /** Whether every cached tile a request needs is in the caches now (a dry walk: nothing is made). @param {string} node @param {Ctx} ctx @param {Rect | 'all'} region @param {boolean} [below] */
  function cached(node, ctx, region, below = false) {
    const memo = /** @type {Map<string, Plan>} */ (new Map()), plan = planOf(node, ctx.level, ctx, memo);
    const all = { x: 0, y: 0, w: plan.frame.w, h: plan.frame.h }, rect = region === 'all' ? all : intersect(toLevel(region, ctx.level), all);
    if (!rect) return false;
    /** @param {Plan} p @param {Rect} r @returns {boolean} */
    const have = (p, r, skip = false) => {
      const fb = foldedBounds(r, p.frame.w, p.frame.h, p.frame.r);
      if (p.keep === 'resident') return !!eng.residents.get(p.key);
      if (p.keep === 'tiles' && !skip) { const g = /** @type {NonNullable<Plan['grid']>} */ (p.grid), pool = eng.poolOf(p.def.cache || 'picture', g.size, p.words); return tilesOf(fb, g).every((t) => pool.has(tileKey(p.key, t.i, t.j))); }
      const need = needOf(p.def, fb, p.ctx);
      return p.parents.every((q) => { const n = need[q.id]; return n === 'all' ? (q.keep !== 'resident' || !!eng.residents.get(q.key)) : have(q, n); });
    };
    return have(plan, rect, below);   // (`below`: the node's own tiles not asked: a view made as one piece keeps none, only what it reads)
  }

  /** The rectangle of each node that making `rect` of `plan` reads by rectangle (a cached node's whole tiles, as they are
   * made), gathered into `into` by node id. @param {Plan} plan @param {Rect} rect @param {Map<Plan, Rect>} into */
  function footprint(plan, rect, into) {
    if (plan.keep === 'resident') return;
    const fb = foldedBounds(rect, plan.frame.w, plan.frame.h, plan.frame.r);
    let at = fb;
    if (plan.keep === 'tiles') {   // (as `warm`: only the tiles still to be made read anything)
      const g = /** @type {NonNullable<Plan['grid']>} */ (plan.grid), pool = eng.poolOf(plan.def.cache || 'picture', g.size, plan.words);
      const want = tilesOf(fb, g).filter((t) => !pool.has(tileKey(plan.key, t.i, t.j)) && !eng.inflight.has(tileKey(plan.key, t.i, t.j)));
      if (!want.length) return;
      at = bbox(want);
    }
    const had = into.get(plan);
    into.set(plan, had ? bbox([had, at]) : at);
    const need = needOf(plan.def, at, plan.ctx);
    for (const q of plan.parents) { const n = need[q.id]; if (n && n !== 'all') footprint(q, n, into); }
  }
  /** The blocks still to be made for `rect` of a request's node: those of every cached node below it made a block of
   * tiles at a time (`group`: the scene at L0, a block of the network's), with a tile neither in its pool nor being made.
   * A dry walk, as `cached`, planned once for all the rectangles. Names, one a block, for each rectangle.
   * @param {string} node @param {Ctx} ctx @param {Rect[]} rects @returns {string[][]} */
  function blocksFor(node, ctx, rects) {
    const memo = /** @type {Map<string, Plan>} */ (new Map()), plan = planOf(node, ctx.level, ctx, memo);
    return rects.map((rect) => {
      const part = intersect(rect, { x: 0, y: 0, w: plan.frame.w, h: plan.frame.h });
      if (!part) return [];
      const read = /** @type {Map<Plan, Rect>} */ (new Map()), out = /** @type {Set<string>} */ (new Set());
      footprint(plan, part, read);
      for (const [p, r] of read) {
        const n = p.def.group || 1;
        if (n < 2 || p.keep !== 'tiles') continue;
        const g = /** @type {NonNullable<Plan['grid']>} */ (p.grid), pool = eng.poolOf(p.def.cache || 'picture', g.size, p.words);
        for (const t of tilesOf(r, g)) { const key = tileKey(p.key, t.i, t.j); if (!pool.has(key) && !eng.inflight.has(key)) { const b = blockOf(t, n); out.add(`${p.id}:${b.bi},${b.bj}`); } }
      }
      return [...out];
    });
  }

  return { planOf, evaluate, cached, compute, sources, blocksFor, phase };
}
/** @typedef {ReturnType<typeof evaluator>} Evaluator */

/** The bounding rectangle of tiles. @param {Rect[]} ts @returns {Rect} */
function bbox(ts) {
  const x = Math.min(...ts.map((t) => t.x)), y = Math.min(...ts.map((t) => t.y));
  return { x, y, w: Math.max(...ts.map((t) => t.x + t.w)) - x, h: Math.max(...ts.map((t) => t.y + t.h)) - y };
}
