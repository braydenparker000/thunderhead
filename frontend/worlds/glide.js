// @ts-check
// How a page moves under a finger, and after it: as a list does on the phone it is read on. The curve and its numbers are
// Android's own (OverScroller): a throw's length and its time come from how fast the finger left, and it slows evenly to
// rest. Past its end a page gives a little and comes back without swinging. All in page units; `unit` is how many of them
// make a CSS pixel, since the numbers are the glass's, not the page's.

const SLOWS = Math.log(0.78) / Math.log(0.9);
/** Friction on the glass, in CSS pixels to a second twice over. */
const GRIP = 0.015 * 9.80665 * 39.37 * 160 * 0.84;
const LEAST = 50;
const MOST = 8000;
/** What the finger did in this long before it left counts for how fast it was; one that lay still for `STILL` did not throw. */
const RECENT = 100;
const STILL = 50;
/** How quickly a page comes back from past its end (a second). */
const BACK = 16;

/** How far along a throw is, `t` of its time over (0 to 1). @param {number} t */
export function thrown(t) {
  if (t <= 0 || t >= 1) return t <= 0 ? 0 : 1;
  let [lo, hi] = [0, 1];
  let x = t;
  for (let i = 0; i < 24; i++) {
    x = (lo + hi) / 2;
    const at = 3 * x * (1 - x) * ((1 - x) * 0.175 + x * 0.35) + x ** 3;
    if (at > t) hi = x;
    else lo = x;
  }
  return 3 * x * (1 - x) * ((1 - x) * 0.5 + x) + x ** 3;
}

/** How long a throw at `v` CSS pixels a second takes (ms), and how far it goes. @param {number} v */
export function throwOf(v) {
  const l = Math.log((0.35 * Math.abs(v)) / GRIP);
  return { ms: 1000 * Math.exp(l / (SLOWS - 1)), far: Math.sign(v) * GRIP * Math.exp((SLOWS / (SLOWS - 1)) * l) };
}

/** Past its end the page gives less the farther it is drawn: `over` as the finger went, and back. */
const SOFT = 900;
const gives = (/** @type {number} */ over) => (0.5 * over * SOFT) / (SOFT + 0.5 * Math.abs(over));
const drawn = (/** @type {number} */ o) => (2 * o * SOFT) / Math.max(1, SOFT - Math.abs(o));

/** One page's movement. @param {() => number} most how far down it goes @param {() => number} unit */
export function createGlide(most, unit) {
  let at = 0;
  let held = false;
  /** @type {{ t: number, y: number }[]} */
  let trail = [];
  let gone = 0; // how far the finger has drawn it in all
  let last = -1e9; // when it last did
  let wasFast = 0; // how fast it was going when it was caught
  /** @type {{ from: number, t0: number, ms: number, far: number } | { x: number, v: number, t0: number, edge: number } | null} */
  let run = null;
  const edge = (/** @type {number} */ y) => Math.max(0, Math.min(most(), y));
  const speed = (/** @type {number} */ now) => {
    if (!run) return 0;
    if (!('ms' in run)) return run.v;
    const k = (now - run.t0) / run.ms;
    return ((thrown(k + 0.01) - thrown(k)) * run.far) / (0.01 * run.ms) || 0; // (a millisecond)
  };
  const back = (/** @type {number} */ now, v = 0) => {
    const to = edge(at);
    run = at === to && !v ? null : { x: at - to, v, t0: now, edge: to };
  };
  return {
    get at() {
      return at;
    },
    get moving() {
      return Boolean(run) || (!held && at !== edge(at));
    },
    /** Which way it goes, and whether it goes: -1, 0 or 1. @param {number} now */
    way: (now) => Math.sign(run ? speed(now) : now - last < 120 && trail.length > 1 ? trail[trail.length - 1].y - trail[0].y : 0),
    /** Lies at a place at once. @param {number} y */
    put(y) {
      at = y;
      run = null;
    },
    /** A finger is laid on it: it stops there. Whether it was moving. @param {number} now */
    grab(now) {
      wasFast = run && 'ms' in run ? speed(now) : 0;
      const was = Math.abs(wasFast) > 0.02;
      run = null;
      held = true;
      trail = [];
      gone = 0;
      return was;
    },
    /** The finger draws it on by `d`, at the time `t` its own event says. @param {number} d @param {number} t */
    by(d, t) {
      run = null;
      if (t - last > RECENT) trail = [];
      const e = edge(at);
      const want = (at === e ? at : e + drawn(at - e)) + d;
      const to = edge(want);
      const was = at;
      at = most() > 0 ? to + gives(want - to) : 0;
      gone += d;
      last = t;
      trail.push({ t, y: gone });
      while (trail.length > 2 && t - trail[0].t > RECENT) trail.shift();
      return at !== was;
    },
    /** It leaves the finger, and goes on as fast as that went. `v` (a second) where nothing is known of the finger.
     * @param {number} v @param {number} t @param {number} now */
    let(v, t, now) {
      held = false;
      const a = trail[0];
      const b = trail[trail.length - 1];
      let fast = v / 1000;
      if (trail.length > 1 && b.t > a.t) fast = t - b.t > STILL ? 0 : (b.y - a.y) / (b.t - a.t);
      trail = [];
      if (at !== edge(at)) return back(now, 0);
      if (fast * wasFast > 0) fast += wasFast; // one throw after another gathers speed, as a list's does
      wasFast = 0;
      const u = unit();
      const px = Math.max(-MOST, Math.min(MOST, (fast * 1000) / u));
      if (Math.abs(px) < LEAST || !most()) return;
      const { ms, far } = throwOf(px);
      run = { from: at, t0: now, ms, far: far * u };
    },
    /** Where it is now; whether it moved. @param {number} now */
    step(now) {
      if (!run) {
        if (!held && at !== edge(at) && now - last > 160) back(now);
        if (!run) return false;
      }
      const was = at;
      const t = Math.max(0, now - run.t0);
      if ('ms' in run) {
        at = run.from + run.far * thrown(t / run.ms);
        if (at !== edge(at)) {
          const v = Math.max(-2, Math.min(2, speed(now)));
          at = edge(at);
          run = { x: 0, v, t0: now, edge: at }; // it runs a little past its end
        } else if (t >= run.ms) run = null;
      } else {
        const w = BACK / 1000;
        at = run.edge + (run.x + (run.v + w * run.x) * t) * Math.exp(-w * t);
        if (t > 80 && Math.abs(at - run.edge) < 0.4) {
          at = run.edge;
          run = null;
        }
      }
      return at !== was;
    },
  };
}
/** @typedef {ReturnType<typeof createGlide>} Glide */
