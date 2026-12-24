// @ts-check
// How the speed run (speed.js) times work on the graphics chip, by the chip's own clock where the browser tells it (in
// steps of 0.1 ms), else by the page's. Three things a phone does would make a quick time of no work at all, and none may:
// a chip whose clock stands still (the page's clock is believed from then on), a chip that was reset (its work reads as done
// at once: here it is an error), and work the chip refuses (`sound`). And no submission is longer than about SUBMIT_MS by
// either clock: Android ends the browser's graphics process when it is held for seconds.

/** @typedef {import('./ways.js').Pass} Pass @typedef {{ each: number[], all: number, wall: number }} Told ms: each group, the first's beginning to the last's end, and the same by the page's clock */

/** About the most work the chip is given in one submission, ms. */
export const SUBMIT_MS = 400;
/** The work of one submission while the chip is woken or timed, ms: long beside the clock's steps, and enough to load it. */
const LOAD_MS = 30;

export const mid = (/** @type {number[]} */ a) => [...a].sort((x, y) => x - y)[a.length >> 1];
export const sum = (/** @type {number[]} */ a) => a.reduce((t, v) => t + v, 0);
export const round = (/** @type {number} */ v, /** @type {number} */ places) => +v.toFixed(places);
const over = (/** @type {Pass[]} */ passes, /** @type {number} */ n) => Array.from({ length: n }, () => passes).flat();

/** A stopwatch on the chip: groups of passes, each group's own ms. @param {GPUDevice} device @param {() => number} [now] the page's clock */
export function stopwatch(device, now = () => performance.now()) {
  const MOST = 64, S = GPUBufferUsage, d = /** @type {any} */ (device), has = device.features.has('timestamp-query');
  const set = has ? d.createQuerySet({ type: 'timestamp', count: MOST * 2 }) : null;
  const raw = has ? device.createBuffer({ size: MOST * 16, usage: S.QUERY_RESOLVE | S.COPY_SRC }) : null;
  let chip = has, gone = false;   // (whether the chip's own clock is believed; whether the chip was reset)
  void device.lost?.then(() => { gone = true; });

  /** Runs the groups in order, each a submission of its own, one queued behind the one running: the chip never waits on the
   * page and never has more than two to do. By the page's clock each has the chip to itself.
   * @param {Pass[][]} groups at most 64 @returns {Promise<Told>} */
  async function run(groups) {
    const n = groups.length, t0 = now(), done = /** @type {Promise<void>[]} */ ([]), clock = /** @type {number[]} */ ([]);
    if (n < 1 || n > MOST) throw new Error(`${n} groups cannot be timed at once`);
    const back = device.createBuffer({ size: MOST * 16, usage: S.COPY_DST | S.MAP_READ });
    try {
      for (let i = 0; i < n; i++) {
        const enc = /** @type {any} */ (device.createCommandEncoder());
        const pass = enc.beginComputePass(chip ? { timestampWrites: { querySet: set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 } } : {});
        for (const [pipe, bind, x, y, z] of groups[i]) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(x, y, z); }
        pass.end();
        if (chip && i === n - 1) {
          enc.resolveQuerySet(set, 0, n * 2, raw, 0);
          enc.copyBufferToBuffer(raw, 0, back, 0, n * 16);
        }
        const t = now();
        device.queue.submit([enc.finish()]);
        done.push(device.queue.onSubmittedWorkDone());
        if (!chip) { await done[i]; clock.push(now() - t); } else if (i) await done[i - 1];
      }
      await done[n - 1];
      const wall = now() - t0;
      await back.mapAsync(GPUMapMode.READ);   // (asked by the page's clock too: a chip that is gone calls its work done, but refuses this)
      if (gone) throw new Error('the graphics chip was reset');
      if (!chip) return { each: clock, all: sum(clock), wall };
      const at = [...new BigUint64Array(back.getMappedRange(), 0, n * 2)], all = Number(at[n * 2 - 1] - at[0]) / 1e6;
      if (!(all > 0) && wall > 100) { chip = false; return await run(groups); }   // (a clock that stands still: the page's, from here on)
      return { each: groups.map((_, i) => Math.max(0, Number(at[i * 2 + 1] - at[i * 2]) / 1e6)), all: all > 0 ? all : wall, wall };
    } finally { back.destroy(); }
  }

  /** How many times over passes that took `ms` (and `wall` by the page's clock) done `n` times make a submission of about
   * `aim`: 256 at most, 16 times more at a step, and never more than SUBMIT_MS by the page's clock, whatever the chip's says. */
  const often = (/** @type {number} */ n, /** @type {number} */ aim, /** @type {number} */ ms, /** @type {number} */ wall) => Math.max(1, Math.min(256, n * 16, Math.round((n * aim) / Math.max(ms, 0.1)), Math.floor((n * SUBMIT_MS) / Math.max(wall, 0.1))));

  /** The chip kept busy for `ms` before anything is timed: an idle one runs slowly, and takes a while to wake. The passes go
   * so many times over that a submission is about `aim` ms, or the chip would mostly wait; counted again as it wakes, for
   * then it is quicker. @param {Pass[]} passes @param {number} ms @param {number} [aim] @returns {Promise<number>} how many times over */
  async function wake(passes, ms, aim = LOAD_MS) {
    let n = 1;
    for (let step = 0; step < 4; step++) {
      const { each, wall } = await run([over(passes, n)]), want = often(n, aim, each[0], wall), enough = want <= n * 1.25;
      n = want;
      if (enough) break;
    }
    for (const t = now(); now() - t < ms;) {
      const list = over(passes, n), { each, wall } = await run([list, list, list]);
      n = often(n, aim, Math.min(...each), wall / 3);
    }
    return n;
  }

  /** One list of passes, as many times over as is timed well: the best and the middle of a few goes, ms, never 0.
   * @param {Pass[]} passes @param {{ goes?: number, aim?: number, wake?: number }} [o] `wake`: ms the chip is kept busy with it first
   * @returns {Promise<{ ms: number, mid: number }>} */
  async function time(passes, o = {}) {
    const { goes = 4, aim = LOAD_MS } = o, n = await wake(passes, o.wake || 0, aim), list = over(passes, n);
    const got = (await run(Array.from({ length: goes }, () => list))).each.map((v) => v / n), ms = round(Math.min(...got), 3);
    if (chip && !got.some((v) => v > 0)) { chip = false; return time(passes, o); }   // (it stands still, and so little work did not show it in `run`)
    if (!(ms > 0)) throw new Error('the clock told no time');
    return { ms, mid: round(mid(got), 3) };
  }

  return { run, time, wake, how: () => (chip ? 'chip' : 'clock'), destroy: () => { set?.destroy(); raw?.destroy(); } };
}

/** Does `f`, and throws what the chip refused meanwhile (a buffer too large, a pass that is not valid): work refused takes
 * no time at all, which must not read as a quick way. @template T @param {GPUDevice} device @param {() => Promise<T>} f @returns {Promise<T>} */
export async function sound(device, f) {
  const kinds = /** @type {const} */ (['validation', 'out-of-memory', 'internal']);
  let out = /** @type {T | undefined} */ (undefined), err = /** @type {unknown} */ (null);
  for (const k of kinds) device.pushErrorScope(k);
  try { out = await f(); } catch (e) { err = e; }
  for (const k of [...kinds].reverse()) {
    const e = await device.popErrorScope().catch(() => null);
    if (e) err ||= new Error(`${k}: ${e.message}`);
  }
  if (err) throw err;
  return /** @type {T} */ (out);
}

/** Each layer's ms, none less than its part of the whole's: a clock that tells 0 for some must not let a long submission be
 * put together. @param {number[]} each @param {number} all */
export function spread(each, all) { const t = sum(each); return each.map((v) => (t > 0 ? v * Math.max(1, all / t) : all / each.length)); }

/** Layers in order, put together into submissions of no more than about SUBMIT_MS (a longer layer goes alone).
 * @param {Pass[][]} layers @param {number[]} ms what each took @param {number} [most] */
export function together(layers, ms, most = SUBMIT_MS) {
  const out = /** @type {Pass[][]} */ ([]);
  let held = Infinity;
  layers.forEach((passes, i) => {
    if (held + ms[i] > most) { out.push([]); held = 0; }
    out[out.length - 1].push(...passes);
    held += ms[i];
  });
  return out;
}
