// @ts-check
// One tap on the photo (docs/design/GESTURES.md §12): a single finger down and up within 300 ms, moved under 8 px, and
// no second tap within 320 ms after it (two quick taps are app/zoom.js's double tap, a second finger is a pinch or
// taps.js's undo, a hold is before/after, a move is a pan or a swipe). Only where the photo is not a tool's own: never on
// the viewer's keys, an overlay (mask pins and handles, a crop frame), with an eyedropper armed, in compare or survey, or
// on the Crop, Layers and Retouch tabs, whose taps on the photo are theirs.
import * as deps from './deps.js';

export const TAP_MS = 300, TAP_SLOP = 8, DOUBLE_MS = 320;
const OWN = new Set(['crop', 'layers', 'retouch']);

/** Whether a finger landing at `e` may be a tap of ours. @param {PointerEvent} e */
function may(e) {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return false;
  const t = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null);
  if (t?.closest('.vw-chrome, .vw-overlay, .vw-divider, .ly-touch, .t2-pick-layer, button, input')) return false;
  if (document.activeElement?.matches('input:not([type=range]), textarea')) return false;   // (a tap that puts the keyboard away is only that)
  const r = deps.route();
  if (r?.screen === 'editor' && ((r.mode || 'edit') !== 'edit' || OWN.has(r.tool))) return false;
  if (deps.S?.armed?.() || document.querySelector('.t2-pick-layer')) return false;
  return true;
}

/** Calls `fn` for each tap of ours on `el`. Returns what stops it. @param {HTMLElement} el @param {() => void} fn */
export function quietTap(el, fn) {
  const down = new Set();
  let id = -1, x = 0, y = 0, t0 = 0, dead = false, lift = -1e9, wait = 0;
  const start = (/** @type {PointerEvent} */ e) => {
    down.add(e.pointerId);
    const soon = e.timeStamp - lift < DOUBLE_MS;
    clearTimeout(wait); wait = 0;   // (a finger within the double tap's time: that tap is not ours)
    if (down.size > 1) { dead = true; return; }
    id = e.pointerId; x = e.clientX; y = e.clientY; t0 = e.timeStamp; dead = soon || !may(e);
  };
  const move = (/** @type {PointerEvent} */ e) => { if (e.pointerId === id && Math.hypot(e.clientX - x, e.clientY - y) >= TAP_SLOP) dead = true; };
  const end = (/** @type {PointerEvent} */ e) => {
    down.delete(e.pointerId);
    if (e.pointerId !== id) return;
    id = -1;
    const ok = !dead && e.type === 'pointerup' && e.timeStamp - t0 < TAP_MS;
    lift = e.timeStamp;
    if (ok) wait = window.setTimeout(() => { wait = 0; fn(); }, DOUBLE_MS);
  };
  el.addEventListener('pointerdown', start, { passive: true }); el.addEventListener('pointermove', move, { passive: true });
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return () => {
    clearTimeout(wait);
    el.removeEventListener('pointerdown', start); el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
  };
}
