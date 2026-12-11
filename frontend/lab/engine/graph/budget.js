// @ts-check
// The graph's GPU memory budget (docs/design/EDITOR-ARCHITECTURE.md §1.6 "Budget"). The phone's whole budget comes from
// gpu-memory.js (480 MB on a 4 GB phone, 720 MB on 8 GB, lowered for good after an out-of-memory) and is divided into
// parts: what the photo keeps resident (mosaic, L1 scene, G1@L1, tables, maps, masks), the tile pools (N1, N2,
// picture), job scratch, and room for Starfish's working set, which exists only while it runs and is made by
// shrinking the pools' cold and warm tiles (`reserve`). Every byte the graph allocates is taken from a part first
// (`take`), so the graph's own total can never pass its limit; a part that cannot take refuses, and the caller evicts or
// degrades (cache.js, index.js). The limit follows the phone's budget as it changes (an OOM heard by gpu-memory.js).
import { memory } from '../gpu-memory.js';

const MB = 1 << 20;
/** The table of §1.6, MB: a 4 GB phone's row and an 8 GB phone's. */
export const TABLE = Object.freeze({
  small: Object.freeze({ resident: 177, starfish: 210, n1: 32, n2: 18, picture: 20, scratch: 20 }),   // (2026-12-10: on 4 GB / 6 GB A35 reporting 4 GB, a settled L1 Fit view needs ~17.7 MB scratch and 4 MB picture tiles refused at 12 MB; moved 8 MB from n1 40 → 32 and 8 MB from n2 26 → 18 into picture 12 → 20 and scratch 12 → 20; 477 MB total <= 480 MB, n1 still 4.5× and n2 6.6× LEAST)
  large: Object.freeze({ resident: 280, starfish: 210, n1: 130, n2: 80, picture: 64, scratch: 136 }),   // (2026-12-09, from the A35's report: picture 16 MB = 4 tiles refused 46 times in selftest and 1,074 times in editing with 4 MB tiles, forcing fit=1; moved 48 MB from scratch 184 → 136, still 17× LEAST; 900 MB total)
});
/** The least a pool or scratch can work with: one job's working set (an N2 tile's 3 × 3 gather of N1 while the 2 × 2
 * N2 a picture tile reads stay pinned, a picture cell's output, a 336² gather and its output). Below these a request
 * does not fit even alone. Scratch: a Starfish block's packed output (960² × 8 B, 7.4 MB) with room beside it. */
export const LEAST = Object.freeze({ n1: 16 * 460_800, n2: 6 * 460_800, picture: 6 * 262_144, scratch: 8 * MB, resident: 0 });

/** @typedef {'resident' | 'n1' | 'n2' | 'picture' | 'scratch' | 'work' | string} Part
 * @typedef {{ limit: number, starfish: number } & Record<string, number>} Plan */

/** The parts in bytes for a limit (§1.6's table, the 8 GB row from 900 MB up; below the 4 GB row's total the pools are
 * scaled down together, never under LEAST; Starfish's room is not set aside: `reserve` makes it when it runs).
 * @param {number} [limit] bytes; the phone's budget when not given @returns {Plan} */
export function plan(limit = memory.budget) {
  const row = limit >= 900 * MB ? TABLE.large : TABLE.small;
  const pools = /** @type {const} */ (['n1', 'n2', 'picture', 'scratch']);
  const resident = Math.min(row.resident * MB, Math.max(0, limit - pools.reduce((s, p) => s + LEAST[p], 0)));
  // each pool keeps its least and shares what is left above the least in the row's proportions
  const least = pools.reduce((s, p) => s + LEAST[p], 0), want = pools.reduce((s, p) => s + row[p] * MB, 0), room = Math.max(0, limit - resident);
  const f = Math.max(0, Math.min(1, (room - least) / Math.max(1, want - least)));
  const out = /** @type {Plan} */ ({ limit, resident, starfish: row.starfish * MB });
  for (const p of pools) out[p] = Math.floor(LEAST[p] + (row[p] * MB - LEAST[p]) * f);
  return out;
}

/** A shrinker gives back up to `bytes` from a part by evicting what is not pinned (cold first, then warm) and says how much it freed;
 * `hard`: what it keeps longest goes too (the residents' held wholes: an open photo's mosaic and copy). @typedef {(bytes: number, why: string, hard?: boolean) => number} Shrinker */

/** One ledger of what the graph holds. `limit` the graph may hold at most; parts' caps from `plan(limit)`.
 * `lend` (the page's budget): a part's cap is its own share, kept for it, not the most it may hold. Past it a part may
 * use what the other parts are not using (the phone's reports, 2026-12: 76 MB were refused the residents at 239 of
 * their 280 MB while 345 of 900 MB were held in all, and the open photo's copy was evicted and made again for it; the
 * picture tiles were refused thousands of times beside idle room), within two bounds: never more than twice its share,
 * and never while all the parts together would pass their shares' sum (the limit less Starfish's room), so the most
 * the graph holds is what it always could. What is borrowed is the first to go when a part wants its own share back.
 * @param {{ limit?: number, caps?: Partial<Plan>, global?: boolean, lend?: boolean }} [o] `global`: also keep the device-wide count of
 *   gpu-memory.js under the phone's budget (the graph's device is not counted there until it is the only one) */
export function createBudget(o = {}) {
  let limit = o.limit ?? memory.budget, caps = { ...plan(limit), ...(o.caps || {}) }, lend = o.lend ?? false, lent = 0;
  const lentMost = /** @type {Record<string, number>} */ ({});   // the most a part held past its share
  const used = /** @type {Record<string, number>} */ ({}), peaks = /** @type {Record<string, number>} */ ({}), shrinkers = /** @type {Map<string, Set<Shrinker>>} */ (new Map());
  let total = 0, peak = 0, reserved = 0, refused = 0;
  const refusedBy = /** @type {Record<string, number>} */ ({});   // which part was told no (the phone's reports name the one told most)
  const refusedMost = /** @type {Record<string, number>} */ ({});   // the most bytes a part asked for and was refused at once (by its cap or by the limit)
  const no = (/** @type {string} */ part, /** @type {number} */ bytes, who = part) => { refused++; refusedBy[who] = (refusedBy[who] || 0) + 1; refusedMost[part] = Math.max(refusedMost[part] || 0, bytes); return false; };
  // the order parts are asked to give back memory for another: tiles and scratch before wholes (the open photo's mosaic and copy cost seconds to make again)
  const order = () => [...shrinkers].sort((a, b) => (a[0] === 'resident' ? 1 : 0) - (b[0] === 'resident' ? 1 : 0));
  const global = o.global ?? false;
  const fits = (/** @type {number} */ bytes) => total + reserved + bytes <= limit && (!global || memory.used + total + reserved + bytes <= memory.budget);
  /** Whether `part` may hold `bytes` more past its share (`lend`). @param {string} part @param {number} bytes */
  const mayBorrow = (part, bytes) => lend && Number.isFinite(caps[part]) && (used[part] || 0) + bytes <= 2 * (caps[part] || 0) && total + reserved + bytes <= Math.max(0, limit - (caps.starfish || 0));
  /** Asks the parts holding more than their share (all but `except`) to give back up to `bytes` of it. @param {number} bytes @param {string} why @param {string} [except] */
  const reclaim = (bytes, why, except) => {
    let freed = 0;
    for (const [part, set] of shrinkers) {
      if (part === except) continue;
      for (const s of set) { const over = (used[part] || 0) - (caps[part] ?? Infinity); if (freed >= bytes || over <= 0) break; freed += s(Math.min(bytes - freed, over), why); }
    }
    return freed;
  };

  const b = {
    /** The parts' caps now. */ get caps() { return caps; },
    /** Bytes the graph may hold. */ get limit() { return limit; },
    /** Bytes held now (taken + reserved), the most ever held (in all, and by each part), and refusals. */
    get stats() { return { total: total + reserved, taken: total, reserved, peak, refused, refusedBy: { ...refusedBy }, refusedMost: { ...refusedMost }, used: { ...used }, peaks: { ...peaks }, lent, lentMost: { ...lentMost } }; },
    /** Bytes a part holds. @param {Part} part */ usedBy: (part) => used[part] || 0,
    /** Whether parts lend what they are not using (the phone test's switch). @param {boolean} [on] */
    lending(on) { if (on !== undefined) lend = !!on; return lend; },
    /** Bytes `part` must free (of its own, or others under the limit) before `bytes` more fit: 0 when they fit. @param {Part} part @param {number} bytes */
    short: (part, bytes) => {
      const own = (used[part] || 0) + bytes - (caps[part] ?? Infinity);
      // lending: a part past its share need only come back inside what it may borrow (twice its share, and the parts'
      // sum), not all the way to its share (2026-12-11: at the bound it was asked for 229 MB at once to fit 34)
      const back = own > 0 && lend && Number.isFinite(caps[part])
        ? Math.min(own, Math.max(0, (used[part] || 0) + bytes - 2 * (caps[part] || 0), total + reserved + bytes - Math.max(0, limit - (caps.starfish || 0)))) : own;
      return Math.max(0, back, total + reserved + bytes - limit);
    },
    /** Takes `bytes` for `part` if its cap (or, lending, what the others leave unused) and the limit allow; false (and nothing taken) if not.
     * @param {Part} part @param {number} bytes @param {{ evict?: boolean }} [o2] evict: let other parts' shrinkers make room under the limit */
    take(part, bytes, o2 = {}) {
      const over = (used[part] || 0) + bytes - (caps[part] ?? Infinity);
      if (over > 0 && !mayBorrow(part, bytes)) return no(part, bytes);
      if (lend && over <= 0 && !fits(bytes)) reclaim(total + reserved + bytes - limit, `${part}'s own share`, part);   // (its own share, held by a borrower: given back first)
      if (!fits(bytes) && o2.evict) b.shrink(total + reserved + bytes - limit, `room for ${part}`, part);
      if (!fits(bytes)) return no(part, bytes, 'limit');
      used[part] = (used[part] || 0) + bytes; total += bytes; peak = Math.max(peak, total + reserved); peaks[part] = Math.max(peaks[part] || 0, used[part]);
      if (over > 0) { lent++; lentMost[part] = Math.max(lentMost[part] || 0, over); }
      return true;
    },
    /** Gives back what a part took. @param {Part} part @param {number} bytes */
    give(part, bytes) { used[part] = Math.max(0, (used[part] || 0) - bytes); total = Math.max(0, total - bytes); },
    /** A part's way of freeing memory under pressure. Returns the way to stop. @param {Part} part @param {Shrinker} s */
    shrinker(part, s) { let set = shrinkers.get(part); if (!set) shrinkers.set(part, (set = new Set())); set.add(s); return () => { set?.delete(s); }; },
    /** Asks the parts (all but `except`) to free `bytes`: cold and warm tiles go, pinned ones never; the residents last,
     * and what they hold longest (held wholes) only when everything else freed too little. @param {number} bytes @param {string} why @param {Part} [except] */
    shrink(bytes, why, except) {
      let freed = lend ? reclaim(bytes, why, except) : 0;   // (what was borrowed goes first)
      for (const hard of [false, true]) {
        for (const [part, set] of order()) {
          if (part === except) continue;
          for (const s of set) { if (freed >= bytes) return freed; freed += s(bytes - freed, why, hard); }
        }
      }
      return freed;
    },
    /** Asks a part's other pools (all its shrinkers but `mine`) to free `bytes`: one pool at the part's cap while the
     * part's other pools hold it all unpinned. @param {Part} part @param {number} bytes @param {string} why @param {Shrinker} [mine] */
    within(part, bytes, why, mine) {
      let freed = 0;
      for (const s of shrinkers.get(part) || []) { if (s === mine) continue; if (freed >= bytes) break; freed += s(bytes - freed, why); }
      return freed;
    },
    /** Room for a working set that exists only while a job runs (Starfish's 210 MB): taken now from the limit, pools
     * shrunk to make it. Resolves to the way to give it back, or rejects with NoRoom when even pinned tiles leave too
     * little (the caller degrades: §1.6 "the request downgrades to full"). @param {number} bytes @param {string} why */
    async reserve(bytes, why) {
      if (!fits(bytes)) b.shrink(total + reserved + bytes - limit, why);
      if (!fits(bytes)) { no('reserve', bytes); throw new NoRoom(`${why}: ${Math.round(bytes / MB)} MB do not fit (${Math.round((total + reserved) / MB)} of ${Math.round(limit / MB)} MB held)`); }
      reserved += bytes; peak = Math.max(peak, total + reserved);
      let done = false;
      return () => { if (!done) { done = true; reserved -= bytes; } };
    },
    /** A new limit (an OOM, a test): the caps follow and what is over them is shrunk now. @param {number} bytes */
    setLimit(bytes) {
      limit = bytes; caps = { ...plan(limit), ...(o.caps || {}) };
      for (const [part, set] of shrinkers) for (const hard of [false, true]) { const over = (used[part] || 0) - (caps[part] ?? Infinity); for (const s of set) if (over > 0) s(over, 'a lower budget', hard); }
      if (total + reserved > limit) b.shrink(total + reserved - limit, 'a lower budget');
    },
    /** After an out-of-memory: the limit comes down below what was held when it happened (as gpu-memory.js does). */
    lower() { b.setLimit(Math.max(LEAST.n1 + LEAST.n2 + LEAST.picture + LEAST.scratch, Math.round(Math.min(limit, total + reserved) * 0.85))); },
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
  const b = createBudget({ lend: /** @type {any} */ (globalThis).thFlip?.lend !== false });   // (`thFlip.lend = false`: the phone test's switch, the parts' caps hard as they were)
  globalThis.addEventListener?.('th-gpu-oom', () => b.setLimit(memory.budget));
  return b;
})());
/** §1.11: room for a working set from the page's budget. @param {number} bytes @param {string} why */
export const reserve = (bytes, why) => budget().reserve(bytes, why);
