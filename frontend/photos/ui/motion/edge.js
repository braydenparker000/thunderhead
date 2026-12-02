// @ts-check
// Leaving a page by hand (docs/design/GESTURES.md §4.4, EDITOR-ARCHITECTURE.md §3.5): a sideways drag that starts within
// 24 px of the page's left edge, or anywhere on its header, moves the page with the finger; let go past 28 % of the
// width or with a flick of 0.45 px/ms to the right and it leaves (`leave`, which walks the back ladder: the router's
// Back then slides it the rest of the way from where the finger left it); otherwise it springs back. It never moves
// past where it rests. A drag that starts in a text field or on a control that drags sideways itself is not the page's.
// Under reduced motion it snaps (the move is the router's cross-fade).
import { play } from './motion.js';

const EDGE = 24, LOCK = 8, GO = 0.28, FLICK = 0.45;

/** Lets a page be dragged away. Returns the function that stops it.
 * @param {HTMLElement} page @param {{ header?: HTMLElement | null, leave: () => void }} o */
export function edgeDrag(page, o) {
  /** @type {{ id: number, x0: number, y0: number, t: number, x: number, v: number, on: boolean } | null} */
  let g = null;
  const down = (/** @type {PointerEvent} */ e) => {
    if (g || e.button > 0) return;
    const t = /** @type {HTMLElement} */ (e.target), r = page.getBoundingClientRect();
    if (t.closest('input, textarea, select, [data-drag], [role=slider]')) return;
    if (e.clientX - r.left > EDGE && !(o.header && o.header.contains(t))) return;
    g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t: e.timeStamp, x: 0, v: 0, on: false };
  };
  const move = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.on) {
      if (Math.hypot(dx, dy) < LOCK) return;
      if (Math.abs(dy) > Math.abs(dx) || dx < 0) { g = null; return; }   // up, down or left: the page's own scroll
      g.on = true; try { page.setPointerCapture(e.pointerId); } catch {}
    }
    const x = Math.max(0, dx), dt = Math.max(1, e.timeStamp - g.t);
    g.v = (x - g.x) / dt; g.x = x; g.t = e.timeStamp;
    page.style.transform = `translateX(${x}px)`;
  };
  const up = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const was = g; g = null;
    if (!was.on) return;
    if (was.x > page.clientWidth * GO || was.v > FLICK) o.leave();
    else play(page, [{ transform: page.style.transform }, { transform: 'none' }]);
  };
  const cancel = (/** @type {PointerEvent} */ e) => { if (g && e.pointerId === g.id) { const on = g.on; g = null; if (on) play(page, [{ transform: page.style.transform }, { transform: 'none' }]); } };
  page.addEventListener('pointerdown', down);
  page.addEventListener('pointermove', move);
  page.addEventListener('pointerup', up);
  page.addEventListener('pointercancel', cancel);
  return () => { page.removeEventListener('pointerdown', down); page.removeEventListener('pointermove', move); page.removeEventListener('pointerup', up); page.removeEventListener('pointercancel', cancel); };
}
