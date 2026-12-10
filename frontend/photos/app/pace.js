// @ts-check
// The editor's frame pacing while a finger works a control (the owner, 2026-11-30: "make the ui have zero lag when
// editing"). Every finger on the page is counted here, once, before any board hears it; while one is down (or the
// tone dial still runs on) the photo is drawn at most once a display frame, from the values as they stand when that
// frame comes (session.js `draw`), as a draft (the 33-point colour table, no fitted sharpening), and what can wait
// waits: the history's step, the saving, the Library tile, the look tiles (tiles.js). As the finger lifts, the frame
// is drawn whole once and the waiting work goes on, a piece at a time while the page is idle.
//
// How a drag went is counted too, for the timings (moved.js notes them with the gesture): edits asked for, frames
// drawn of them, edits a frame took over (one drawn for several is the point, not a loss), and the longest the
// GPU kept a frame waiting.

import { sayBusy } from '../../lab/engine/busy.js';

const down = /** @type {Set<number>} */ (new Set()), lifts = /** @type {Set<() => void>} */ (new Set());
let runOn = false;
/** While a finger is down or the dial runs on, the page's root carries `data-drafting` (editor.css: nothing over the
 * photo blurs the changing picture behind it then), and the engine's long work hears the page is busy (engine/busy.js). */
const mark = () => { const on = down.size > 0 || runOn, root = document.documentElement; if (root.hasAttribute('data-drafting') !== on) root.toggleAttribute('data-drafting', on); };
const opt = { capture: true, passive: true };
addEventListener('pointerdown', (e) => { down.add(e.pointerId); mark(); }, opt);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (down.delete(/** @type {PointerEvent} */ (e).pointerId) && !down.size) { mark(); for (const f of [...lifts]) f(); } }, opt);
// (a page hidden or blurred with a finger down never hears it lift)
const releaseAll = () => { if (down.size || runOn) { down.clear(); runOn = false; mark(); for (const f of [...lifts]) f(); } };
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') releaseAll(); });
addEventListener('blur', releaseAll);
sayBusy(() => down.size > 0 || runOn);

/** How many fingers are on the page now. */
export const fingers = () => down.size;
/** Whether the dial is currently running on. */
export const running = () => runOn;
/** The tone dial runs on after the finger (session.js `setDraft`), or has stopped. @param {boolean} on */
export function runningOn(on) { runOn = on; mark(); }
/** `f` hears the last finger lift; returns an unsubscribe function. @param {() => void} f */
export const onLift = (f) => { lifts.add(f); return () => lifts.delete(f); };

/** This drag's counts (reset as a gesture begins: moved.js). */
export const count = { asked: 0, drawn: 0, worstWait: 0 };
/** A gesture begins: the counts start again. */
export function fresh() { count.asked = count.drawn = count.worstWait = 0; }
/** What the timings keep of the counts: frames drawn against the edits asked for, those a frame took over, the longest GPU wait (ms). */
export const took = () => (count.asked ? { asked: count.asked, drawn: count.drawn, merged: Math.max(0, count.asked - count.drawn), gpuWait: Math.round(count.worstWait) } : {});

/** Runs `f` when the page is idle (at most `ms` from now), or at once where the browser cannot say. Returns a cancel. @param {() => void} f @param {number} [ms] */
export function idle(f, ms = 1000) {
  const ric = /** @type {any} */ (globalThis).requestIdleCallback;
  if (ric) { const id = ric(f, { timeout: ms }); return () => /** @type {any} */ (globalThis).cancelIdleCallback(id); }
  const id = setTimeout(f, 16); return () => clearTimeout(id);
}
