// @ts-check
// How often the room is drawn, and how sharply on a walk: always evenly spaced, and only as sharp as this phone keeps
// smooth. Which of it a walk gets is settled before it sets off, from how the ones before it went, and kept on the phone
// between visits. The phone's heat is what this saves. Pure arithmetic (space.js draws).
import { clamp } from './math.js';

/** From one picture to the next while something moves, ms: 60 a second, whatever the screen's own rate, or, where the phone
 * cannot keep that up on a walk, an even 30. */
export const BEAT = [1000 / 60, 1000 / 30];
/** The same at rest, for the flames and the dust; and once nobody has touched the phone a while they settle, and nothing is
 * drawn until a finger comes, but for a picture a minute (the clock's hand, the moon, the candles going out). */
export const REST = { lively: 1000 / 12, still: 60e3, stillAfter: 20e3 };
/** How fast the room's own clock goes, 1 as time does: it slows and stops when nobody has touched the phone a while, `idle`
 * ms, but not while a star falls, which would hang there, and the room be drawn for it, for as long as the phone lies open.
 * @param {number} idle @param {boolean} falls */
export const goes = (idle, falls) => (falls ? 1 : clamp((REST.stillAfter - idle) / 3000, 0, 1));

/** Pictures of a walk that are not counted at its start, how many are looked at at once on the way, and how many walks are
 * remembered. */
const SKIP = 8;
const LOOK = 20;
const WALKS = 5;
/** A walk with more late pictures than this was too much for the phone, and one with fewer than that went well. */
const MANY = 0.08;
const FEW = 0.02;

/** @typedef {{ secs: number, rate: number, slow: number, late: number, dots: number, beat: number }} Went how a walk went: how
 * long, pictures a second, the longest wait for one (ms), the share that came late */
/**
 * Dots per CSS px on a walk, and which BEAT it keeps to.
 * @param {{ first: number, least: number, most: number, kept?: any, keep?: (v: any) => void }} o `kept`: what `keep` was
 *   given the last time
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
  const walks = Array.isArray(kept?.walks) ? kept.walks.slice(0, WALKS) : [];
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
    /** A picture of a walk came `ms` after the one before. Returns how far the walk goes on for it, ms: as evenly as the
     * pictures should come, so that a late one is a pause and never a jump. @param {number} ms @param {number} [tick] from one
     * of the screen's own beats to the next, ms: a picture is as long as so many of them */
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
      `${w.secs.toFixed(0)} s: ${w.rate.toFixed(1)} pictures a second of ${w.beat ? 30 : 60}, ${(w.late * 100).toFixed(1)} % late, the longest wait ${w.slow.toFixed(0)} ms, ${w.dots.toFixed(2)} dots a point`,
  );
