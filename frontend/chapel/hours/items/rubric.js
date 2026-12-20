// @ts-check
// The hour's rubric the Book of Hours writes before the first line of each hour (items/index.js).
import { clockRubric } from '../../book.js';

/** @typedef {import('../../book.js').Item} Item */

/** Given each line's time in order: a rubric when its hour (and day) is new, else null.
 * @returns {(at: number) => Item | null} */
export function hourRubrics() {
  let hour = '';
  return (at) => {
    const d = new Date(at);
    const h = `${d.toDateString()} ${d.getHours()}`;
    if (h === hour) return null;
    hour = h;
    return { kind: 'rubric', text: clockRubric(d.getHours()) };
  };
}
