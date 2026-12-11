// @ts-check
// The graph's caches (docs/design/EDITOR-ARCHITECTURE.md §1.6). A tile pool is slots of one size in a few storage buffers
// ("chunks", each at most CHUNK bytes and under the device's binding limit), so a gather binds a chunk and reads a slot
// at its offset. A slot holds one tile of one node, keyed by the node's key and the tile's place (keys.js). Entries are
// LRU within classes: pinned (a job reads or writes it now; never evicted, counted, so two jobs may pin one tile),
// warm (on screen lately: evicted last) and cold (the rest). Memory comes from the budget (budget.js `take`) a chunk at
// a time; a pool that may take no more reuses its least recently used unpinned slot; one whose every slot is pinned
// refuses (NoRoom) and the request degrades instead of drawing part of a picture. Under pressure (a Starfish
// reservation, a lower budget) a pool gives back whole chunks that hold nothing pinned. A device loss drops everything
// at once: the generation moves on, and an entry of an older generation is never returned.
import { NoRoom } from './budget.js';

const MB = 1 << 20;
/** The largest chunk a pool allocates (small enough to give back in useful steps, large enough for few bindings). */
export const CHUNK = 16 * MB;
/** Slots start on this many bytes (WebGPU's storage offset alignment). */
export const ALIGN = 256;

/** @typedef {import('./grid.js').Rect} Rect
 * @typedef {{ buffer: GPUBuffer | null, data: Uint32Array | null, bytes: number, destroy(): void }} Store   GPU buffer or CPU words
 * @typedef {{ store: Store, offset: number, rect: Rect, stride: number, words: number }} Surface   pixels of a node: `offset` bytes into the store, rows of `stride` pixels of `words` u32 each
 * @typedef {{ key: string, base: string, surface: Surface, chunk: Chunk, slot: number, state: 'making' | 'ready', pins: number, warm: boolean, gen: number }} Entry
 * @typedef {{ store: Store, free: number[], held: Set<Entry>, last: number }} Chunk
 * @typedef {{ alloc(bytes: number): Store }} Allocator   what makes stores (the backend) */

/** A scope of pins (one job's working set): every entry pinned through it is let go together. */
export class Pins {
  constructor() {
    /** @type {Set<{ unpin(e: any): void, e: { pins: number } }>} */
    this.held = new Set();
    /** @type {(() => void)[]} */
    this.after = [];
  }
  /** @param {{ unpin(e: any): void }} pool @param {{ pins: number }} e */
  add(pool, e) { e.pins++; this.held.add({ unpin: (/** @type {any} */ x) => pool.unpin(x), e }); }
  /** Something else let go with the pins (a scratch surface back to its arena). @param {() => void} f */
  on(f) { this.after.push(f); }
  get size() { return this.held.size; }
  release() { for (const h of this.held) h.unpin(h.e); this.held.clear(); for (const f of this.after.splice(0)) f(); }
}

/** Scratch stores for jobs (gathered inputs, a block's output before it is cut into tiles, a request's result), under
 * the 'scratch' part, kept for reuse by size class (reuse is safe without waiting: the queue orders the next job's
 * writes after the last one's reads). @param {Allocator} backend @param {import('./budget.js').Budget} budget */
export function arena(backend, budget) {
  const free = /** @type {Map<number, Store[]>} */ (new Map());
  let idle = 0, gen = 0, out = 0;
  const classOf = (/** @type {number} */ bytes) => (bytes <= MB / 2 ? Math.max(64 * 1024, 2 ** Math.ceil(Math.log2(bytes))) : Math.ceil(bytes / (256 * 1024)) * 256 * 1024);   // (powers of two to half a megabyte, then 256 KB steps: a fused chain at L0 holds six gathers of half a megabyte to one and a quarter, which powers of two would round to 7.5 of the phone's 8 MB)
  const trim = (/** @type {number} */ want) => {
    let freed = 0;
    for (const [size, list] of free) while (list.length && freed < want) { /** @type {Store} */ (list.pop()).destroy(); budget.give('scratch', size); idle -= size; freed += size; }
    return freed;
  };
  const stop = budget.shrinker('scratch', trim);
  return {
    /** A store of at least `bytes`, its way back with `pins` (NoRoom when the budget has none). @param {number} bytes @param {Pins} pins @returns {Store} */
    get(bytes, pins) {
      const size = classOf(Math.max(ALIGN, bytes)), list = free.get(size);
      let s = list?.pop();
      if (s) idle -= size;
      else {
        if (!budget.take('scratch', size)) { trim(Infinity); if (!budget.take('scratch', size, { evict: true })) throw new NoRoom(`scratch: ${(size / MB).toFixed(1)} MB do not fit (${(out / MB).toFixed(1)} MB of scratch in use, ${Math.round(budget.stats.total / MB)} of ${Math.round(budget.limit / MB)} MB held in all)`); }
        try { s = backend.alloc(size); } catch (err) { budget.give('scratch', size); throw err; }
      }
      const store = s, g = gen;
      out += size;
      pins.on(() => { if (g !== gen) { store.destroy(); return; } out -= size; let l = free.get(size); if (!l) free.set(size, (l = [])); l.push(store); idle += size; });
      return store;
    },
    /** Everything idle goes (and what is in use is forgotten when let go). @param {boolean} [lost] */
    clear(lost = false) { gen++; for (const [size, list] of free) for (const s of list.splice(0)) { if (!lost) s.destroy(); budget.give('scratch', size); } budget.give('scratch', out); idle = 0; out = 0; },
    /** @param {boolean} [lost] */ close(lost = false) { this.clear(lost); stop(); },
    get idle() { return idle; },
  };
}
/** @typedef {ReturnType<typeof arena>} Arena */

let clock = 0;
/** A pool of `slotBytes` slots for tiles of `words` u32 a pixel and `size` pixels a side, under `part` of `budget`.
 * @param {Allocator} backend @param {string} name the budget part (n1, n2, picture) @param {{ size: number, words: number }} tile
 * @param {import('./budget.js').Budget} budget */
export function pool(backend, name, tile, budget) {
  const raw = tile.size * tile.size * tile.words * 4, slotBytes = Math.ceil(raw / ALIGN) * ALIGN;
  // (a chunk is at most a quarter of the part's cap, so a pool gives memory back in useful steps and never needs more than its cap for one)
  const perChunk = Math.max(1, Math.floor(Math.min(CHUNK, (budget.caps[name] ?? CHUNK * 4) / 4) / slotBytes)), chunkBytes = perChunk * slotBytes;
  const entries = /** @type {Map<string, Entry>} */ (new Map());   // LRU: oldest first
  const latest = /** @type {Map<string, string>} */ (new Map());   // base (node id, level, place) → the last key made there: drafts' stale reuse
  /** @type {Set<Chunk>} */ const chunks = new Set();
  let gen = 0, hits = 0, misses = 0, evicted = 0;

  const touch = (/** @type {Entry} */ e) => { entries.delete(e.key); entries.set(e.key, e); e.chunk.last = ++clock; };
  const forget = (/** @type {Entry} */ e) => {
    entries.delete(e.key); e.chunk.held.delete(e); e.chunk.free.push(e.slot);
    if (latest.get(e.base) === e.key) latest.delete(e.base);
  };
  /** The least recently used entry nobody pins, cold before warm. */
  const victim = () => {
    let warm = /** @type {Entry | null} */ (null);
    for (const e of entries.values()) { if (e.pins || e.state !== 'ready') continue; if (!e.warm) return e; warm ||= e; }
    return warm;
  };
  /** Allocates a fresh chunk once `chunkBytes` is already taken from `budget` (gives it back on alloc failure). */
  const allocChunk = () => {
    let store;
    try { store = backend.alloc(chunkBytes); } catch (err) { budget.give(name, chunkBytes); throw err; }
    const c = { store, free: /** @type {number[]} */ ([]), held: new Set(), last: ++clock };
    for (let s = perChunk - 1; s >= 0; s--) c.free.push(s);
    chunks.add(c);
    return { c, s: /** @type {number} */ (c.free.pop()) };
  };
  /** A free slot: in a chunk there is, in a new chunk if the budget allows, else the LRU victim's. */
  const slot = () => {
    for (const c of chunks) if (c.free.length) return { c, s: /** @type {number} */ (c.free.pop()) };
    if (budget.take(name, chunkBytes)) return allocChunk();
    const v = victim();
    if (v) { forget(v); evicted++; const c = v.chunk; return { c, s: /** @type {number} */ (c.free.pop()) }; }
    if ((budget.usedBy(name) + chunkBytes > (budget.capOf?.(name) ?? Infinity)) && (budget.within?.(name, chunkBytes, `room for ${name}`, shrink) ?? 0) >= chunkBytes) {   // (a part a test bounds: its other pools give way)
      if (budget.take(name, chunkBytes)) return allocChunk();
    }
    if (budget.take(name, chunkBytes, { evict: true })) return allocChunk();   // other parts gave room under the limit (no recursive double-take)
    return null;
  };
  /** Gives back chunks that hold nothing pinned or being made, least recently used first. @param {number} bytes */
  const shrink = (bytes) => {
    let freed = 0;
    const idle = [...chunks].filter((c) => [...c.held].every((e) => !e.pins && e.state === 'ready')).sort((a, b) => a.last - b.last);
    for (const c of idle) {
      if (freed >= bytes) break;
      for (const e of [...c.held]) { forget(e); evicted++; }
      chunks.delete(c); c.store.destroy(); budget.give(name, chunkBytes); freed += chunkBytes;
    }
    return freed;
  };
  const stop = budget.shrinker(name, shrink);

  const p = {
    name, slotBytes, chunkBytes, perChunk, tile,
    /** The generation: moves on when everything is dropped (device loss). */ get gen() { return gen; },
    /** A ready entry for `key` (touched: most recently used), or null. @param {string} key */
    get(key) { const e = entries.get(key); if (e && e.state === 'ready' && e.gen === gen) { touch(e); hits++; return e; } misses++; return null; },
    /** Whether `key` is ready, without touching it. @param {string} key */
    has: (key) => entries.get(key)?.state === 'ready',
    /** The last entry made at `base` whatever its key (a draft's stale reuse), or null. @param {string} base */
    latest(base) { const k = latest.get(base); return k ? p.get(k) : null; },
    /** A slot for `key`, pinned in `pins`, state 'making' until `ready`; NoRoom when every slot is pinned and the
     * budget allows no more. @param {string} key @param {string} base @param {Rect} rect @param {Pins} pins @returns {Entry} */
    make(key, base, rect, pins) {
      const old = entries.get(key);
      if (old) { if (old.pins) throw new Error(`cache ${name}: ${key} is being made twice [${old.state} g${old.gen}/${gen} p${old.pins}]`); forget(old); }
      const got = slot();
      if (!got) throw new NoRoom(`cache ${name}: all ${chunks.size * perChunk} slots are pinned`);
      const e = /** @type {Entry} */ ({ key, base, chunk: got.c, slot: got.s, state: 'making', pins: 0, warm: false, gen,
        surface: { store: got.c.store, offset: got.s * slotBytes, rect, stride: tile.size, words: tile.words } });
      got.c.held.add(e); entries.set(key, e); got.c.last = ++clock;
      pins.add(p, e);
      return e;
    },
    /** What was made is complete (its last submission is queued: later reads come after it in the queue). @param {Entry} e */
    ready(e) { if (e.gen !== gen) return; e.state = 'ready'; latest.set(e.base, e.key); },
    /** What was being made was left (cancelled, failed): the slot is free again. @param {Entry} e */
    abandon(e) { if (e.gen === gen && entries.get(e.key) === e && e.state === 'making') { e.pins = 0; forget(e); } },
    /** @param {Entry} e @param {Pins} pins */ pin(e, pins) { pins.add(p, e); },
    /** @param {Entry} e */ unpin(e) { e.pins = Math.max(0, e.pins - 1); },
    /** Marks entries recently on screen (evicted last) and the rest of the pool cold. @param {Iterable<string>} keys */
    warm(keys) { for (const e of entries.values()) e.warm = false; for (const k of keys) { const e = entries.get(k); if (e) e.warm = true; } },
    shrink,
    /** Drops every entry and chunk (the device is gone, or the photo closed): the generation moves on. @param {boolean} [lost] */
    clear(lost = false) {
      gen++; entries.clear(); latest.clear();
      for (const c of chunks) { if (!lost) c.store.destroy(); budget.give(name, chunkBytes); }
      chunks.clear();
    },
    /** @param {boolean} [lost] */ close(lost = false) { p.clear(lost); stop(); },
    get stats() {
      let pinned = 0, warm = 0; for (const e of entries.values()) { if (e.pins) pinned++; if (e.warm) warm++; }
      return { entries: entries.size, pinned, warm, chunks: chunks.size, bytes: chunks.size * chunkBytes, slots: chunks.size * perChunk, hits, misses, evicted };
    },
  };
  return p;
}
/** @typedef {ReturnType<typeof pool>} Pool */

/** Whole results kept resident (the mosaic, the L1 scene, G1 at L1, maps): one store each, LRU under the 'resident'
 * part, pinned while read. A whole made `held` (what an open photo cannot work without: its mosaic and its L1 copy, the
 * node's `held`) is let go under pressure only once every other unpinned whole is gone and the room is still short, and
 * only while it is the latest made at its place (an older key there, a changed Hot pixels, goes like any other);
 * `drop` (the photo closed) and `clear` let it go as before. @param {Allocator} backend @param {import('./budget.js').Budget} budget */
export function residents(backend, budget) {
  /** @typedef {{ key: string, base: string, surface: Surface, bytes: number, pins: number, state: 'making' | 'ready', gen: number, held?: boolean, keep?: { value: unknown, destroy?: () => void } }} Whole */
  const entries = /** @type {Map<string, Whole>} */ (new Map()), latest = /** @type {Map<string, string>} */ (new Map());
  let gen = 0, evicted = 0, evictedHeld = 0;
  const forget = (/** @type {Whole} */ e, lost = false) => {
    entries.delete(e.key); if (latest.get(e.base) === e.key) latest.delete(e.base);
    if (!lost) { e.surface.store.destroy(); e.keep?.destroy?.(); }
    budget.give('resident', e.bytes);
  };
  const isHeld = (/** @type {Whole} */ e) => !!e.held && latest.get(e.base) === e.key;
  /** Frees up to `bytes` of unpinned wholes, least recently used first; held ones only when `hard` (and after the rest). @param {number} bytes @param {string} [_why] @param {boolean} [hard] */
  const shrink = (bytes, _why, hard = false) => {
    let freed = 0;
    for (const e of [...entries.values()]) { if (freed >= bytes) return freed; if (!e.pins && e.state === 'ready' && !isHeld(e)) { freed += e.bytes; forget(e); evicted++; } }
    if (!hard) return freed;
    for (const e of [...entries.values()]) { if (freed >= bytes) break; if (!e.pins && e.state === 'ready') { freed += e.bytes; forget(e); evicted++; evictedHeld++; } }
    return freed;
  };
  const stop = budget.shrinker('resident', shrink);
  /** Room for `bytes`: the part's own unheld wholes, then other parts under the limit, then (still short) its held ones. @param {number} bytes */
  const room = (bytes) => {
    if (budget.take('resident', bytes)) return true;
    shrink(bytes);
    if (budget.take('resident', bytes, { evict: true })) return true;
    shrink(budget.short('resident', bytes), 'room', true);
    return budget.take('resident', bytes, { evict: true });
  };
  const r = {
    get gen() { return gen; },
    /** @param {string} key */
    get(key) { const e = entries.get(key); if (!e || e.state !== 'ready' || e.gen !== gen) return null; entries.delete(key); entries.set(key, e); return e; },
    /** @param {string} base */ latest(base) { const k = latest.get(base); return k ? r.get(k) : null; },
    /** Room and a store for a whole result of `bytes`, pinned in `pins`; `o.held`: an open photo cannot work without it.
     * @param {string} key @param {string} base @param {Rect} rect @param {number} words @param {Pins} pins @param {{ held?: boolean }} [o] @returns {Whole} */
    make(key, base, rect, words, pins, o = {}) {
      const old = entries.get(key);
      if (old) {
        if (old.pins || old.state === 'making') throw new Error(`resident: ${key} is being made twice [${old.state} g${old.gen}/${gen} p${old.pins}]`);
        forget(old);
      }
      const bytes = Math.max(ALIGN, Math.ceil((rect.w * rect.h * words * 4) / ALIGN) * ALIGN);
      if (!room(bytes)) throw new NoRoom(`resident: ${Math.round(bytes / MB)} MB do not fit (${Math.round(budget.usedBy('resident') / MB)} MB of wholes held, ${Math.round(budget.stats.total / MB)} of ${Math.round(budget.limit / MB)} in all)`);
      let store;
      try { store = backend.alloc(bytes); } catch (err) { budget.give('resident', bytes); throw err; }
      const e = /** @type {Whole} */ ({ key, base, bytes, pins: 0, state: 'making', gen, held: !!o.held, surface: { store, offset: 0, rect, stride: rect.w, words } });
      entries.set(key, e);
      pins.add(r, /** @type {any} */ (e));
      return e;
    },
    /** What a whole's own object holds beside its store (a node's textures: `job.keep`'s bytes), on the ledger with it and
     * given back with it. @param {Whole} e @param {number} bytes */
    extra(e, bytes) {
      if (e.gen !== gen || entries.get(e.key) !== e) return;
      if (!room(bytes)) throw new NoRoom(`resident: ${(bytes / MB).toFixed(1)} MB of textures do not fit`);
      e.bytes += bytes;
    },
    /** @param {Whole} e */ ready(e) { if (e.gen === gen && entries.get(e.key) === e) { e.state = 'ready'; latest.set(e.base, e.key); } },
    /** @param {Whole} e */ abandon(e) { if (e.gen === gen && entries.get(e.key) === e && e.state === 'making') forget(e); },
    /** @param {Whole} e @param {Pins} pins */ pin(e, pins) { pins.add(r, /** @type {any} */ (e)); },
    /** @param {Whole} e */ unpin(e) { e.pins = Math.max(0, e.pins - 1); },
    shrink,
    /** Lets go of one photo's wholes (its key base starts `prefix`) that nothing pins, held ones too. @param {string} prefix */
    drop(prefix) { for (const e of [...entries.values()]) if (e.base.startsWith(prefix) && !e.pins && e.state === 'ready') forget(e); },
    /** @param {boolean} [lost] */ clear(lost = false) { gen++; for (const e of [...entries.values()]) forget(e, lost); latest.clear(); },
    /** @param {boolean} [lost] */ close(lost = false) { r.clear(lost); stop(); },
    /** Wholes held now and their bytes; `evicted` let go under pressure, `evictedHeld` of them held ones (the open photo's mosaic or copy, to be made again). */
    get stats() { let bytes = 0, held = 0; for (const e of entries.values()) { bytes += e.bytes; if (isHeld(e)) held++; } return { entries: entries.size, bytes, held, evicted, evictedHeld }; },
  };
  return r;
}
/** @typedef {ReturnType<typeof residents>} Residents */
