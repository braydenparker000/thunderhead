// @ts-check
// A sheet pulled down by a finger: from its title anywhere, and from its list once that stands at its top. It follows the finger,
// the dim behind it with it; let go far or fast enough it goes on down and closes, else it springs back. Touch only: a mouse has
// the close key and the dim.
import { play } from '../motion/motion.js';

const OWN = '.ed-slide,.t2-sl,.t2-sl-track,input[type=range],[role=slider],[data-own-drag]';   // (what takes a drag for itself)
/** @param {HTMLElement} box @param {{ close: () => void, head?: HTMLElement | null, dim?: HTMLElement | null }} o */
export function pull(box, o) {
  /** @type {null | { x: number, y: number, head: boolean, on: boolean, d: number, way: number[][], el: Element }} */
  let g = null;
  if (o.head) o.head.style.touchAction = 'none';   // (nothing scrolls from the title, so a touch there stays ours: one that lands while the list still glides, or while the page is busy, was the browser's)
  const top = (/** @type {Element | null} */ el) => { for (let e = el; e && e !== box; e = e.parentElement) if (e.scrollTop > 0) return false; return true; };
  const lay = (/** @type {number} */ d) => { box.style.transform = d ? `translateY(${d.toFixed(1)}px)` : ''; if (o.dim) o.dim.style.opacity = d ? String(Math.max(0, 1 - d / (box.offsetHeight || 1))) : ''; };
  box.addEventListener('touchstart', (e) => {
    const t = /** @type {Element} */ (e.target), p = e.touches[0];
    if (e.touches.length > 1) { if (g?.on) back(); g = null; return; }
    g = t.closest?.(OWN) ? null : { x: p.clientX, y: p.clientY, head: !!o.head?.contains(t), on: false, d: 0, way: [[e.timeStamp, 0]], el: t };
  }, { passive: true });
  box.addEventListener('touchmove', (e) => {
    if (!g) return;
    const p = e.touches[0], dx = p.clientX - g.x, dy = p.clientY - g.y;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 6) return;
      if (dy <= Math.abs(dx) || !(g.head || (e.cancelable && top(g.el)))) { g = null; return; }
      g.on = true; g.y += 6;
    }
    if (e.cancelable) e.preventDefault();
    g.d = Math.max(0, p.clientY - g.y); g.way.push([e.timeStamp, g.d]); if (g.way.length > 8) g.way.shift(); lay(g.d);
  }, { passive: false });
  const back = () => { const d = g?.d || 0; if (o.dim) o.dim.style.opacity = ''; if (d) play(box, [{ transform: 'none' }, { transform: 'none' }], { spring: 'pop' }); else lay(0); };   // (from where the finger left it: motion.js `play`)
  const end = (/** @type {TouchEvent} */ e) => {
    if (!g) return;
    if (!g.on) { g = null; return; }
    const h = box.offsetHeight || 1, now = e.timeStamp, last = g.way[g.way.length - 1], from = g.way.find(([t]) => last[0] - t < 110) || last;
    const v = now - last[0] > 90 || last === from ? 0 : (last[1] - from[1]) / Math.max(1, last[0] - from[0]);   // (px a millisecond, over its last moment)
    if (e.type === 'touchend' && ((v > 0.45 && g.d > 20) || g.d + v * 160 > Math.min(h * 0.35, 150))) {
      const d = g.d; g = null;
      const gone = () => { box.style.visibility = 'hidden'; if (o.dim) o.dim.style.visibility = 'hidden'; o.close(); };
      if (o.dim) play(o.dim, [{ opacity: o.dim.style.opacity || '1' }, { opacity: '0' }], { ms: 180, easing: 'ease-out', keep: true });
      play(box, [{ transform: 'none' }, { transform: `translateY(${h}px)` }], { ms: Math.max(90, Math.min(220, (h - d) / Math.max(1.6, v))), easing: 'ease-out', keep: true }).finished.then(gone, gone);
      return;
    }
    back(); g = null;
  };
  box.addEventListener('touchend', end); box.addEventListener('touchcancel', end);
}
