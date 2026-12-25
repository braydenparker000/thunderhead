// @ts-check
// How a page moves under a finger and after it, as a list does on the phone: how long a throw lasts and how far it goes come
// from how fast the finger left (Android's own numbers), and it slows evenly to rest. Past its end a page gives a little and
// comes back without swinging. In page units and ms.

/** Page units to a CSS pixel, where the book is read. */
const UNIT = 2.8;

/** Friction on the glass (CSS pixels to a second twice over), what it does to a throw, and the curve one slows along. */
const GRIP = 778;
const SLOWS = 1.358;
const CURVE = 2.857;
/** What the finger did in this long (ms) counts for how fast it was; one that lay still for `STILL` did not throw. */
const RECENT = 100;
const STILL = 50;
/** How quickly a page comes back from past its end (1/ms), and how far it gives at most (pu). */
const BACK = 0.016;
const SOFT = 900;

/** How long a throw at `v` CSS pixels a second takes (ms), and how far it goes. @param {number} v */
export function throwOf(v) {
  const k = (0.35 * Math.abs(v)) / GRIP;
  return { ms: 1000 * k ** (1 / SLOWS), far: Math.sign(v) * GRIP * k ** (1 + 1 / SLOWS) };
}

/** One page's movement. @param {() => number} most how far down it goes */
export function createGlide(most) {
  let at = 0;
  let held = false;
  /** @type {[t: number, y: number][]} */
  let trail = [];
  let last = -1e9; // when the finger last drew it
  let caught = 0; // how fast it was going when it was stopped
  /** A throw (`ms`), or its way back to `edge`. @type {{ t0: number, from: number, ms: number, v: number, edge: number } | null} */
  let run = null;
  const edge = (/** @type {number} */ y) => Math.max(0, Math.min(most(), y));
  const speed = (/** @type {number} */ now) => (run ? run.v * Math.max(0, 1 - (now - run.t0) / (run.ms || 200)) ** (CURVE - 1) : 0);
  const back = (/** @type {number} */ now, v = 0) => {
    run = { t0: now, from: at, ms: 0, v, edge: edge(at) };
  };
  return {
    get at() {
      return at;
    },
    get moving() {
      return Boolean(run) || (!held && at !== edge(at));
    },
    /** Which way it goes: -1, 1, or 0 when it lies still. @param {number} now */
    way: (now) => Math.sign(run ? speed(now) : now - last < 120 && trail[1] ? trail[trail.length - 1][1] - trail[0][1] : 0),
    /** Lies at a place at once. @param {number} y */
    put(y) {
      at = y;
      run = null;
    },
    /** A finger is laid on it: it stops there. Whether it was moving. @param {number} now */
    grab(now) {
      caught = run?.ms ? speed(now) : 0;
      run = null;
      held = true;
      trail = [];
      return Math.abs(caught) > 0.02;
    },
    /** The finger draws it on by `d`, at the time `t` its own event says. @param {number} d @param {number} t */
    by(d, t) {
      run = null;
      if (t - last > RECENT) trail = [];
      const e = edge(at);
      const past = at - e;
      // (past its end it gives less the farther it is drawn)
      const want = e + (2 * past * SOFT) / (SOFT - Math.min(SOFT - 1, Math.abs(past))) + d;
      const to = edge(want);
      const was = at;
      at = most() > 0 ? to + ((want - to) * SOFT) / (2 * SOFT + Math.abs(want - to)) : 0;
      last = t;
      trail.push([t, (trail[trail.length - 1]?.[1] ?? 0) + d]);
      while (trail.length > 2 && t - trail[0][0] > RECENT) trail.shift();
      return at !== was;
    },
    /** It leaves the finger, and goes on as fast as that went. `v` (a second) where nothing is known of the finger.
     * @param {number} v @param {number} t @param {number} now */
    let(v, t, now) {
      held = false;
      const [a, b] = [trail[0], trail[trail.length - 1]];
      let fast = v / 1000;
      if (b && b[0] > a[0]) fast = t - b[0] > STILL ? 0 : (b[1] - a[1]) / (b[0] - a[0]);
      trail = [];
      if (at !== edge(at)) return back(now);
      if (fast * caught > 0) fast += caught; // one throw after another gathers speed
      caught = 0;
      const px = Math.max(-8000, Math.min(8000, (fast * 1000) / UNIT));
      if (Math.abs(px) < 50 || !most()) return;
      const { ms, far } = throwOf(px);
      run = { t0: now, from: at, ms, v: (far * UNIT * CURVE) / ms, edge: 0 };
    },
    /** Goes to where it is now; whether it moved. @param {number} now */
    step(now) {
      if (!run && !held && at !== edge(at) && now - last > 160) back(now);
      if (!run) return false;
      const was = at;
      const t = Math.max(0, now - run.t0);
      if (run.ms) {
        const k = Math.min(1, t / run.ms);
        at = run.from + ((run.v * run.ms) / CURVE) * (1 - (1 - k) ** CURVE);
        if (at !== edge(at)) {
          const v = Math.max(-2, Math.min(2, speed(now)));
          at = edge(at);
          back(now, v); // it runs a little past its end
        } else if (k === 1) run = null;
      } else {
        const x = run.from - run.edge;
        at = run.edge + (x + (run.v + BACK * x) * t) * Math.exp(-BACK * t);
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
