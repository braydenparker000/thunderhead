// @ts-check
// Who has the GPU, and what is being made (the owner, 2026-11-16: one queue, in order of what matters). In front: a
// finger on the photo and the editor's own frames and views (`hold`, released when done). Behind: what can wait, such as
// the copy made again and Starfish read and compiled; between its slices it asks for its `turn`, which comes once
// nothing in front holds the GPU, so a frame never waits behind it for more than the slice it has begun. And what is
// being made that the screen should name (`doing`): the zoom's badge shows the most pressing under its red dot.

let front = 0;
const waiting = /** @type {(() => void)[]} */ ([]);

/** The GPU is wanted in front (a frame, a finger, a view the screen waits on); the returned function lets it go. */
export function hold() {
  front++; let done = false;
  return () => { if (done) return; done = true; front--; if (!front) for (const w of waiting.splice(0)) w(); };
}
/** For work that can wait: resolves once nothing in front holds the GPU. */
export async function turn() { while (front > 0) await new Promise((r) => waiting.push(() => r(undefined))); }

/** What is being made, most pressing first: the order the badge names them in. */
const ORDER = ['Loading full detail', 'Loading Starfish', 'Preparing Starfish', 'Building a sharper copy'];
const running = /** @type {string[]} */ ([]), loud = /** @type {string[]} */ ([]), heard = /** @type {Set<() => void>} */ (new Set());
/** Something the screen should name is being made (one of ORDER); the returned function says it is done. `quiet`: made
 * behind everything else with nothing waiting on it (the network over the whole photo, graph/fill.js): known to the
 * reports (`allMaking`: what a reset is blamed on), never named on the badge. @param {string} what @param {boolean} [quiet] */
export function doing(what, quiet = false) {
  const lists = quiet ? [running] : [running, loud];
  for (const l of lists) l.push(what);
  for (const f of heard) f();
  let done = false;
  return () => { if (done) return; done = true; for (const l of lists) { const i = l.indexOf(what); if (i >= 0) l.splice(i, 1); } for (const f of heard) f(); };
}
/** The most pressing thing being made now for the screen, or '' for nothing. */
export const making = () => ORDER.find((w) => loud.includes(w)) || loud[0] || '';
/** Everything being made now, each once (what a reset is blamed on: gentle.js). */
export const allMaking = () => [...new Set(running)];
/** A step of a job begins (`job`: one of the editor's reports' words, th/report/fields.js), heard by the editor
 * (photos/app/timings.js) as the page's `th-job` event; the returned function says it ended (once). @param {string} job */
export function mark(job) {
  const say = (/** @type {boolean} */ on) => globalThis.dispatchEvent?.(new CustomEvent('th-job', { detail: { job, on } }));
  say(true); let over = false;
  return () => { if (!over) { over = true; say(false); } };
}
/** Calls `f` whenever that changes. @param {() => void} f */
export const onMaking = (f) => { heard.add(f); };
