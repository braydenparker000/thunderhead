// @ts-check
// How often a file of the church is asked for that does not come. The church asks for what it lacks at every picture it
// draws, so each failure is answered here, without a request, until a pause is over: two seconds after the first, twice as
// long after each further one, five minutes at most. After a few failures in a row, and not all of the same file or two,
// the line or the Worker is at fault and not the file: then nothing at all is asked for meanwhile. (Every request is one of the Worker's
// daily 100,000, which the chat lives on as well: docs/DATA.md.)

/** The first pause, and the longest (ms). */
const FIRST = 2_000;
const MOST = 300_000;
/** So many failures in a row, of so many files, and everything waits. */
const ROW = 4;
const FILES = 3;
const pause = (/** @type {number} */ nth) => Math.min(MOST, FIRST * 2 ** (nth - 1));

/**
 * @template T
 * @param {(path: string) => Promise<T>} get fetches one file, or throws
 * @param {{ now?: () => number, on?: (reached: boolean) => void }} [o] `on(false)` once everything waits, `on(true)` with
 *   the first file after that
 */
export function patient(get, { now = () => Date.now(), on = () => {} } = {}) {
  /** What failed: how often, until when it is left alone, and why. @type {Map<string, { n: number, until: number, error: unknown }>} */
  const sore = new Map();
  const all = {
    n: 0,
    at: -1,
    files: /** @type {Set<string>} */ (new Set()),
    waits: 0,
    until: 0,
    error: /** @type {unknown} */ (null),
  };
  return {
    /** One file, or at once the failure it had while its pause lasts. @param {string} path @returns {Promise<T>} */
    async get(path) {
      const began = now();
      const had = sore.get(path);
      if (had && began < had.until) throw had.error;
      if (began < all.until) throw all.error;
      try {
        const got = await get(path);
        sore.delete(path);
        if (all.waits) on(true);
        all.n = all.waits = all.until = 0;
        all.files.clear();
        return got;
      } catch (error) {
        const n = (had?.n ?? 0) + 1;
        sore.set(path, { n, until: now() + pause(n), error });
        all.files.add(path);
        // what was asked for together fails together: that counts as one
        if (began > all.at) {
          all.n++;
          all.at = now();
          if (all.n >= ROW && all.files.size >= FILES) {
            all.waits++;
            Object.assign(all, { until: now() + pause(all.waits), error });
            if (all.waits === 1) on(false);
          }
        }
        throw error;
      }
    },
    /** The phone is back on the network: everything may be asked for at once. */
    again() {
      all.until = 0;
      for (const s of sore.values()) s.until = 0;
    },
  };
}
