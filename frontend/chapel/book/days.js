// @ts-check
// Numbers and days as the book writes them: small roman numerals, the running head, the day's line, the hour's rubric.

/** A number in small roman numerals ("xlii"). @param {number} n */
export function roman(n) {
  /** @type {[number, string][]} */
  const R = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let out = '';
  let left = Math.max(0, Math.floor(n));
  for (const [v, s] of R) {
    while (left >= v) {
      out += s;
      left -= v;
    }
  }
  return out;
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** "Tuesday, the xv. day of December". @param {Date} d */
export const runningHead = (d) => `${DAYS[d.getDay()]}, the ${roman(d.getDate())}. day of ${MONTHS[d.getMonth()]}`;
/** "the xv. day of December, mmxxvi". @param {Date} d */
export const dayLine = (d) => `the ${roman(d.getDate())}. day of ${MONTHS[d.getMonth()]}, ${roman(d.getFullYear())}`;
/** "At nine of the clock", for an hour 0..23. @param {number} h */
export function clockRubric(h) {
  const N = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
  return `At ${N[h % 12]} of the clock`;
}
