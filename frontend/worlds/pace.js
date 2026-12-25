// @ts-check
// How often the room is drawn, and how sharply on a walk: evenly, and only as sharp as this phone keeps smooth and cool. What a
// walk gets is settled before it sets off, from how the ones before it went, and kept on the phone. Pure arithmetic.
import { clamp } from './math.js';

/** From one picture to the next while something moves, ms: 60 a second on any screen or, where a walk cannot keep that up, 30. */
export const BEAT = [1000 / 60, 1000 / 30];
/** The same at rest, for the flames and the dust; and, untouched a while, one a minute (the clock's hand, the moon, the candles
 * going out). */
export const REST = { lively: 1000 / 12, still: 60e3, stillAfter: 20e3 };
/** How fast the room's own clock goes, 1 as time does: untouched for `idle` ms it slows and stops, but not while a star falls,
 * which would hang there, and the room be drawn for it, for as long as the phone lies open.
 * @param {number} idle @param {boolean} falls */
export const goes = (idle, falls) => (falls ? 1 : clamp((REST.stillAfter - idle) / 3000, 0, 1));

/** Pictures not counted at a walk's start, how many are looked at at once on the way, how many walks are remembered. */
const SKIP = 8;
const LOOK = 20;
const WALKS = 5;
/** The share of late pictures past which a walk was too much for the phone, and under which it went well. */
const MANY = 0.08;
const FEW = 0.02;

/** @typedef {{ secs: number, rate: number, slow: number, late: number, dots: number, beat: number }} Went how a walk went: how
 * long, pictures a second, the longest wait for one (ms), the share that came late */
/**
 * Dots per CSS px on a walk, and which BEAT it keeps to.
 * @param {{ first: number, least: number, most: number, kept?: any, keep?: (v: any) => void }} o `kept`: what `keep` was given last
 */
export function createPace({ first, least, most, kept, keep = () => {} }) {
  const fits = (/** @type {unknown} */ v) => clamp(Number(v) || first, least, most);
  let dots = fits(kept?.dots);
  let beat = kept?.beat ? 1 : 0;
  /** walks gone well since anything was changed, and how many it takes before more is tried */
  let well = 0;
  let trust = clamp(Number(kept?.trust) || 2, 2, 32);
  /** the last change was for more */
  let tried = false;
  /** @type {Went[]} the last walks, the latest first */
  const walks = (Array.isArray(kept?.walks) ? kept.walks : [])
    .filter((/** @type {any} */ w) => ['secs', 'rate', 'late', 'slow', 'dots'].every((k) => Number.isFinite(w?.[k])))
    .slice(0, WALKS);
  let [n, sum, late, slow, some, own] = [0, 0, 0, 0, 0, 0];
  const less = () => {
    if (tried) trust = Math.min(32, trust * 2);
    tried = false;
    well = 0;
  };
  return {
    get dots() {
      return dots;
    },
    get beat() {
      return beat;
    },
    walks,
    /** A picture of a walk came `ms` after the one before. Returns how far the walk goes on for it, ms: evenly, so that a late
     * one is a pause and never a jump. @param {number} ms @param {number} [tick] the screen's own beat, ms */
    took(ms, tick = 1000 / 120) {
      const each = Math.max(BEAT[beat], Math.ceil((BEAT[beat] - 2) / tick) * tick);
      // (a phone that is late every time is followed, by and by: else one would walk slowly on it)
      own = own ? own + clamp(clamp(ms, each * 0.9, 100) - own, -own, own) * 0.08 : each;
      if (++n <= SKIP) return own;
      sum += ms;
      slow = Math.max(slow, ms);
      if (ms > each * 1.3) {
        late++;
        some++;
      }
      if ((n - SKIP) % LOOK === 0) {
        // (hardly to be seen, for it is only how finely the same sheet is filled)
        if (some > LOOK / 4 && dots > least) {
          less();
          dots = Math.max(least, dots * 0.88);
        }
        some = 0;
      }
      return own;
    },
    /** The walk is over: what the next one gets. */
    rest() {
      const many = n - SKIP;
      if (many > 30) {
        const share = late / many;
        walks.unshift({ secs: sum / 1000, rate: (many * 1000) / sum, slow, late: share, dots, beat });
        walks.length = Math.min(WALKS, walks.length);
        if (share > MANY) {
          less();
          if (dots > least) dots = Math.max(least, dots * 0.88);
          else if (!beat) [beat, dots] = [1, first];
        } else if (share < FEW && ++well >= trust && (beat || dots < most)) {
          well = 0;
          tried = true;
          if (dots < most) dots = Math.min(most, dots * 1.08);
          else [beat, dots] = [0, first];
        }
        keep({ dots, beat, trust, walks });
      }
      n = sum = late = slow = some = own = 0;
    },
  };
}
/** The last walks in plain lines, for the owner. @param {Went[]} walks */
export const told = (walks) =>
  walks.map(
    (w) =>
      `${w.secs.toFixed(0)} s: ${w.rate.toFixed(0)} of ${w.beat ? 30 : 60} a second, ${(w.late * 100).toFixed(0)} % late, longest wait ${w.slow.toFixed(0)} ms, sharpness ${w.dots.toFixed(2)}`,
  );
