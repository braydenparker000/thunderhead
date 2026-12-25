// @ts-check
// How often the room is drawn, and how sharply on a walk: never more pictures than an eye can use, always evenly spaced, and
// only as sharp as this phone keeps smooth. The phone's heat is what this saves. Pure arithmetic (space.js draws).
import { clamp } from './math.js';

/** From one picture to the next while something moves, ms: 60 a second at most, whatever the screen's own rate, and where
 * the phone cannot keep that up on a walk, 40 (30 on a screen of 60) or 30, evenly. */
export const BEAT = [1000 / 60, 25, 1000 / 30];
/** The same at rest, and, once nobody has touched the phone a while, less often: whole parts of a screen's 60 or 120, so
 * that they too come evenly. Then the flames settle and nothing is drawn until a finger comes, but for a picture a minute
 * (the clock's hand, the moon, the candles going out), so a phone left lying open keeps cool. */
export const REST = { lively: 50, calm: 1000 / 12, still: 60e3, calmAfter: 15e3, stillAfter: 60e3 };
/** How fast the room's own clock goes, 1 as time does: it slows and stops when nobody has touched the phone a while, `idle`
 * ms, but not while a star falls, which would hang there, and the room be drawn for it, for as long as the phone lies open.
 * @param {number} idle @param {boolean} falls */
export const goes = (idle, falls) => (falls ? 1 : clamp((REST.stillAfter - idle) / 3000, 0, 1));

/** Pictures of a walk that are not counted at its start (the canvas changes its size), and how many are looked at at once. */
const SKIP = 8;
const LOOK = 12;

/**
 * Dots per CSS px on a walk, and which BEAT it keeps to: found out as one goes.
 * @param {{ first: number, least: number, most: number }} o
 */
export function createPace({ first, least, most }) {
  let dots = first;
  let beat = 0;
  let n = 0;
  let sum = 0;
  let late = 0;
  /** ms gone since anything was changed or came late, and how long that has to be before more is tried */
  let well = 0;
  let trust = 4000;
  /** the last change was for more */
  let tried = false;
  return {
    get dots() {
      return dots;
    },
    get beat() {
      return beat;
    },
    /** Nobody walks: the next walk is looked at afresh. */
    rest() {
      n = sum = late = 0;
    },
    /** A picture of a walk came `ms` after the one before. @param {number} ms */
    took(ms) {
      if (++n <= SKIP) return;
      sum += ms;
      if (ms > BEAT[beat] * 1.3) late++;
      if ((n - SKIP) % LOOK) return;
      const each = sum / LOOK;
      const many = late;
      sum = late = 0;
      well = many ? 0 : well + each * LOOK;
      if (many >= 3) {
        // too much: fewer dots, by how late they came; at the fewest, fewer pictures, but even ones
        if (tried) trust = Math.min(120e3, trust * 4);
        tried = false;
        if (dots > least) dots = Math.max(least, dots * clamp(Math.sqrt(BEAT[beat] / each), 0.72, 0.92));
        else if (beat < BEAT.length - 1) beat++;
      } else if (well > trust && (beat || dots < most)) {
        well = 0;
        tried = true;
        if (beat) beat--;
        else dots = Math.min(most, dots * 1.08);
      }
    },
  };
}
