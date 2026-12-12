// @ts-check
// The graph's GPU memory budget (docs/design/EDITOR-ARCHITECTURE.md §1.6 "Budget"). One number: the phone's budget from
// gpu-memory.js (480 MB on a 4 GB phone, 999 MB on 8 GB, lowered for good after an out-of-memory). Everything the graph
// keeps (the open photo's mosaic and copy, the tile pools, scratch, a view's layers) is counted against it less the
// network's working set (NET), which is left free so the network can always run and is `reserve`d while it does. Every
// byte the graph allocates is taken first (`take`); a take that does not fit asks the other parts to let go of what
// nothing is using (cold tiles first, the open photo's mosaic and copy last), and only when that leaves too little is
// it refused, and the caller degrades (cache.js, index.js). The limit follows the phone's budget as it changes.
//
// The parts (resident, n1, n2, picture, scratch, present) are names for the count, not shares. Until 2026-12-11 each
// had a share from a table of two rows (a 4 GB phone's and an 8 GB phone's), and from 2026-12-10 could borrow what the
// others left unused, within bounds: a part was refused beside hundreds of megabytes of idle room, and with the
// borrowing a part at its bound was asked to give back 229 MB to fit 34. A test may still bound a part (`caps`).
import { memory } from '../gpu-memory.js';

const MB = 1 << 20;
/** The network's working set while it runs (a block's planes and its weights' scratch): left free of what the graph keeps. */
export const NET = 210 * MB;
/** What the graph may keep at the least before the network's room is left free: a phone whose budget is below
 * KEEP + NET (one that learnt less after an out-of-memory) leaves less than NET free, and the network's reservation
 * makes the rest by shrinking the caches while it runs. */
export const KEEP = 270 * MB;
/** The least a pool or scratch can work with: one job's working set (an N2 tile's 3 × 3 gather of N1 while the 2 × 2
 * N2 a picture tile reads stay pinned, a picture cell's output, a 336² gather and its output). Scratch: a block of the
 * network's packed output (960² × 8 B, 7.4 MB) with room beside it. */
export const LEAST = Object.freeze({ n1: 16 * 460_800, n2: 6 * 460_800, picture: 6 * 262_144, scratch: 8 * MB, resident: 0 });

/** @typedef {'resident' | 'n1' | 'n2' | 'picture' | 'scratch' | 'present' | string} Part
 * @typedef {{ limit: number, room: number, starfish: number } & Record<string, number>} Plan */

/** A limit's numbers: `room` the graph may keep, `starfish` left free for the network, and for each part the size the
 * work is cut to suit (how large a pool's chunk is, how much one job gathers at once: a fifth of the room for scratch
 * and for N1, an eighth for N2, a tenth for picture tiles, the rest the photo's wholes). Sizes to plan by, not bounds.
 * @param {number} [limit] bytes; the phone's budget when not given @returns {Plan} */
export function plan(limit = memory.budget) {
  const free = Math.max(0, Math.min(NET, limit - KEEP)), room = Math.max(0, limit - free);
  const size = (/** @type {'n1' | 'n2' | 'picture' | 'scratch'} */ part, /** @type {number} */ share) => Math.max(Math.min(LEAST[part], room), Math.floor(room * share));
  const out = /** @type {Plan} */ ({ limit, room, starfish: free, n1: size('n1', 0.2), n2: size('n2', 0.125), picture: size('picture', 0.1), scratch: size('scratch', 0.2) });
  out.resident = Math.max(0, room - out.n1 - out.n2 - out.picture - out.scratch);
  return out;
}

/** A shrinker gives back up to `bytes` from a part by evicting what is not pinned (cold first, then warm) and says how much it freed;
 * `hard`: what it keeps longest goes too (the residents' held wholes: an open photo's mosaic and copy). @typedef {(bytes: number, why: string, hard?: boolean) => number} Shrinker */

/** One ledger of what the graph holds. `limit`: the most it may hold with the network running; `caps`: a part's own
 * bound, where a test gives one (the page gives none), and `caps.starfish` the room left free for the network.
 * @param {{ limit?: number, caps?: Partial<Plan> }} [o] */
export function createBudget(o = {}) {
  let limit = o.limit ?? memory.budget, sizes = plan(limit);
  const { starfish: freeAsked, ...hard } = /** @type {Record<string, number | undefined>} */ ({ ...(o.caps || {}) });
  const free = () => Math.min(limit, freeAsked ?? sizes.starfish), room = () => limit - free();
  const capOf = (/** @type {string} */ part) => hard[part] ?? Infinity;
  const used = /** @type {Record<string, number>} */ ({}), peaks = /** @type {Record<string, number>} */ ({}), shrinkers = /** @type {Map<string, Set<Shrinker>>} */ (new Map());
  let total = 0, peak = 0, reserved = 0, refused = 0;
  const refusedBy = /** @type {Record<string, number>} */ ({});   // which part was told no (the phone's reports name the one told most)
  const refusedMost = /** @type {Record<string, number>} */ ({});   // the most bytes a part asked for and was refused at once
  const no = (/** @type {string} */ part, /** @type {number} */ bytes, who = part) => { refused++; refusedBy[who] = (refusedBy[who] || 0) + 1; refusedMost[part] = Math.max(refusedMost[part] || 0, bytes); return false; };
  // the order parts are asked to give back memory for another: tiles and scratch before wholes (the open photo's mosaic and copy cost seconds to make again)
  const order = () => [...shrinkers].sort((a, b) => (a[0] === 'resident' ? 1 : 0) - (b[0] === 'resident' ? 1 : 0));
  /** Bytes that must go before `bytes` more may be kept: over the room the graph keeps, or over the limit with what is reserved. @param {number} bytes */
  const over = (bytes) => Math.max(0, total + bytes - room(), total + reserved + bytes - limit);

  const b = {
    /** The sizes the work is cut to suit (`plan`), a test's bounds over them. */ get caps() { return /** @type {Plan} */ ({ ...sizes, ...hard, starfish: free() }); },
    /** Bytes the graph may hold. */ get limit() { return limit; },
    /** A part's own bound: Infinity unless a test gave one. @param {Part} part */ capOf,
    /** Bytes held now (taken + reserved), the most ever held (in all, and by each part), and refusals. */
    get stats() { return { total: total + reserved, taken: total, reserved, peak, refused, refusedBy: { ...refusedBy }, refusedMost: { ...refusedMost }, used: { ...used }, peaks: { ...peaks } }; },
    /** Bytes a part holds. @param {Part} part */ usedBy: (part) => used[part] || 0,
    /** Bytes that must be freed (by `part` itself where it has a bound, else by anyone) before `bytes` more fit: 0 when they fit. @param {Part} part @param {number} bytes */
    short: (part, bytes) => Math.max(0, (used[part] || 0) + bytes - capOf(part), over(bytes)),
    /** Takes `bytes` for `part` if they fit; false (and nothing taken) if not.
     * @param {Part} part @param {number} bytes @param {{ evict?: boolean }} [o2] evict: let the other parts' shrinkers make the room */
    take(part, bytes, o2 = {}) {
      if ((used[part] || 0) + bytes > capOf(part)) return no(part, bytes);
      if (over(bytes) > 0 && o2.evict) b.shrink(over(bytes), `room for ${part}`, part);
      if (over(bytes) > 0) return no(part, bytes, 'limit');
      used[part] = (used[part] || 0) + bytes; total += bytes; peak = Math.max(peak, total + reserved); peaks[part] = Math.max(peaks[part] || 0, used[part]);
      return true;
    },
    /** Gives back what a part took. @param {Part} part @param {number} bytes */
    give(part, bytes) { used[part] = Math.max(0, (used[part] || 0) - bytes); total = Math.max(0, total - bytes); },
    /** A part's way of freeing memory under pressure. Returns the way to stop. @param {Part} part @param {Shrinker} s */
    shrinker(part, s) { let set = shrinkers.get(part); if (!set) shrinkers.set(part, (set = new Set())); set.add(s); return () => { set?.delete(s); }; },
    /** Asks the parts (all but `except`) to free `bytes`: cold and warm tiles go, pinned ones never; the residents last,
     * and what they hold longest (held wholes) only when everything else freed too little. @param {number} bytes @param {string} why @param {Part} [except] */
    shrink(bytes, why, except) {
      let freed = 0;
      for (const hardNow of [false, true]) {
        for (const [part, set] of order()) {
          if (part === except) continue;
          for (const s of set) { if (freed >= bytes) return freed; freed += s(bytes - freed, why, hardNow); }
        }
      }
      return freed;
    },
    /** Asks a part's other pools (all its shrinkers but `mine`) to free `bytes`: one pool at the part's bound while the
     * part's other pools hold it all unpinned. @param {Part} part @param {number} bytes @param {string} why @param {Shrinker} [mine] */
    within(part, bytes, why, mine) {
      let freed = 0;
      for (const s of shrinkers.get(part) || []) { if (s === mine) continue; if (freed >= bytes) break; freed += s(bytes - freed, why); }
      return freed;
    },
    /** Room for a working set that exists only while a job runs (the network's): taken now from the limit, what is
     * kept shrunk to make it where the phone's budget left less than it free. Resolves to the way to give it back, or
     * rejects with NoRoom when even that leaves too little (the caller says so and asks again). @param {number} bytes @param {string} why */
    async reserve(bytes, why) {
      if (total + reserved + bytes > limit) b.shrink(total + reserved + bytes - limit, why);
      if (total + reserved + bytes > limit) { no('reserve', bytes); throw new NoRoom(`${why}: ${Math.round(bytes / MB)} MB do not fit (${Math.round((total + reserved) / MB)} of ${Math.round(limit / MB)} MB held)`); }
      reserved += bytes; peak = Math.max(peak, total + reserved);
      let done = false;
      return () => { if (!done) { done = true; reserved -= bytes; } };
    },
    /** A new limit (an OOM, a test): what is over it is shrunk now. @param {number} bytes */
    setLimit(bytes) {
      limit = bytes; sizes = plan(limit);
      if (over(0) > 0) b.shrink(over(0), 'a lower budget');
    },
    /** After an out-of-memory: the limit comes down below what was held when it happened (as gpu-memory.js does). */
    lower() { b.setLimit(Math.max(LEAST.n1 + LEAST.n2 + LEAST.picture + LEAST.scratch, Math.round(Math.min(limit, total + reserved) * 0.85))); },
    /** Everything unpinned goes (the page is hidden: the phone may want the memory, and takes the chip from a page it
     * cannot see anyway). What a job holds now stays; the rest is made again when it is asked for. @param {string} why */
    empty(why) { return b.shrink(Infinity, why); },
    /** Everything is gone at once (device lost): nothing is held. */
    drop() { for (const k of Object.keys(used)) used[k] = 0; total = 0; reserved = 0; },
  };
  return b;
}
/** @typedef {ReturnType<typeof createBudget>} Budget */

/** A request (or a reservation) that cannot fit even alone. */
export class NoRoom extends Error { constructor(/** @type {string} */ m) { super(m); this.name = 'NoRoom'; } }

/** The page's one budget, following the phone's (gpu-memory.js lowers it after an OOM; `th-gpu-oom` tells). */
let mine = /** @type {Budget | null} */ (null);
export const budget = () => (mine ||= (() => {
  const b = createBudget();
  globalThis.addEventListener?.('th-gpu-oom', () => b.setLimit(memory.budget));
  return b;
})());
/** §1.11: room for a working set from the page's budget. @param {number} bytes @param {string} why */
export const reserve = (bytes, why) => budget().reserve(bytes, why);
