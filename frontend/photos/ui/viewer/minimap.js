// @ts-check
// The minimap (docs/design/EDITOR-ARCHITECTURE.md §4.9: "the minimap (today's) stays at zoom > fit"), bottom right over
// the photo: the whole picture small, and a box round the part the window shows. Drag the box (or tap anywhere in the
// map) to move the zoomed photo there. The box moves by transform alone; the picture is the edit's own small one
// (app/tiles.js `map:`), the camera's JPEG until it is made.
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h } from '../shell/dom.js';

const SIDE = 104;   // the map's longer side, CSS pixels

/** @param {HTMLElement} parent @param {{ view: () => M.View, centreOn: (u: number, v: number) => void, picture: () => string }} o */
export function minimap(parent, o) {
  const img = h('img', { class: 'vw-map-img', alt: '', draggable: 'false' }), frame = h('span', { class: 'vw-map-box' });
  const el = h('div', { class: 'vw-map', role: 'slider', 'aria-label': 'Where the zoomed photo is: drag to move', tabindex: '-1', hidden: true }, img, frame);
  parent.append(el);
  let size = { w: SIDE, h: SIDE }, src = '', stamp = -1, drag = /** @type {null | { id: number, r: DOMRect }} */ (null);
  const picture = () => {
    const s = deps.S?.stamp?.() ?? 0;
    if (s === stamp && src) return;
    stamp = s;
    const url = deps.tile(`map:${s}`, 192) || o.picture();
    if (url && url !== src) { src = url; img.src = url; }
  };
  const draw = () => {
    const v = o.view(), on = v.z > 1.02 && v.f.w > 1;
    if (el.hidden === on) el.hidden = !on;
    if (!on) return;
    const w = v.f.fw >= v.f.fh ? SIDE : (SIDE * v.f.fw) / v.f.fh, hh = v.f.fw >= v.f.fh ? (SIDE * v.f.fh) / v.f.fw : SIDE;
    if (Math.abs(w - size.w) > 0.5 || Math.abs(hh - size.h) > 0.5 || !frame.style.width) { size = { w, h: hh }; el.style.width = frame.style.width = `${w}px`; el.style.height = frame.style.height = `${hh}px`; }
    const s = M.seen(v);
    frame.style.transform = `translate(${(s.x * w).toFixed(2)}px, ${(s.y * hh).toFixed(2)}px) scale(${Math.max(0.001, s.w).toFixed(4)}, ${Math.max(0.001, s.h).toFixed(4)})`;
    if (!drag) picture();
  };
  // the box's own size is the map's; its scale shows the part seen (transform only, no layout while it moves)
  const go = (/** @type {PointerEvent} */ e) => { if (!drag) return; const u = (e.clientX - drag.r.left) / drag.r.width, v = (e.clientY - drag.r.top) / drag.r.height; o.centreOn(Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))); };
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); drag = { id: e.pointerId, r: el.getBoundingClientRect() }; try { el.setPointerCapture(e.pointerId); } catch { /* fine */ } go(e); });
  el.addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.id) { e.stopPropagation(); go(e); } });
  const up = (/** @type {PointerEvent} */ e) => { if (drag && e.pointerId === drag.id) { e.stopPropagation(); drag = null; } };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  const offTile = deps.onTile?.((key, url) => {
    const s = deps.S?.stamp?.() ?? 0;
    if (key === `map:${s}` && url && url !== src) { src = url; img.src = url; }
  }) || (() => {});
  draw();
  return { el, draw, remove: () => { offTile(); el.remove(); } };
}
