// @ts-check
// A colour wheel (docs/design/EDITOR-ARCHITECTURE.md §4.2 Color › Color grading; the finished look, 2027-01-02, as Lightroom's
// on a phone): a disc of hues, strength growing to its edge, and a fine ring of hue round it. The large point within moves
// hue and strength together, the small one on the ring the hue alone. The large point goes by the finger's TRAVEL (it never
// jumps to the touch), finely while the finger is slow; a tap on the disc puts it there, two taps put it back in the middle;
// the ring's point goes to the finger. The keyboard moves it (← → hue, ↑ ↓ strength). `onInput` at most once a display
// frame while it moves, `onCommit` once as it lets go.
import { h, env } from './h.js';
import { followFor } from './slider.js';
import { sheet } from './scope.js';
import { spring } from './spring.js';

/** Hue (0..360, 0 = red at the right, counter-clockwise as Lightroom's) and saturation (0..100) of a place in a disc of
 * radius r, given from its middle with y up. @param {number} x @param {number} y @param {number} r */
export function tintAt(x, y, r) {
  return { h: Math.round((((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360), s: Math.round(Math.min(100, (Math.hypot(x, y) / r) * 100)) };
}
/** The place of a tint (from the middle, y up). @param {number} hue @param {number} sat @param {number} r */
export const placeOf = (hue, sat, r) => { const a = (hue * Math.PI) / 180, d = (sat / 100) * r; return { x: d * Math.cos(a), y: d * Math.sin(a) }; };
/** The ring of hues. @param {CanvasRenderingContext2D} x @param {number} cx @param {number} cy @param {number} [sat] @param {number} [light] */
export function hueRing(x, cx, cy, sat = 82, light = 56) { const g = x.createConicGradient(0, cx, cy); for (let i = 0; i <= 24; i++) g.addColorStop(i / 24, `hsl(${360 - i * 15} ${sat}% ${light}%)`); return g; }

const INK = '#f4f3f0', RING = 7, GAP = 17;   // (the ring stands this far in from the canvas's edge, the disc this far in from the ring)
/** @param {{ label: string, hue: number, sat: number, onInput: (h: number, s: number) => void, onCommit: (h: number, s: number) => void }} o its box gives it its size (CSS) */
export function wheel(o) {
  let hue = o.hue, sat = o.sat, D = 0;
  const back = h('canvas', { 'aria-hidden': 'true' }), face = h('canvas', { 'aria-hidden': 'true' });
  const el = h('div', { class: 't2-wh', role: 'slider', tabindex: '0', 'aria-label': `${o.label} tint`, 'aria-valuemin': '0', 'aria-valuemax': '100' }, back, face);
  /** The points glide to a tint set from elsewhere (another zone, Undo); under the finger they are where it is. */
  const px = spring(0, () => draw(), { k: 260, end: 0.0006 }), py = spring(0, () => draw(), { k: 260, end: 0.0006 }), turn = spring(hue, () => draw(), { k: 260, end: 0.05 });
  const radius = () => D / 2 - RING - GAP;
  const ground = () => {
    const x = sheet(back, D, D), m = D / 2, r = radius();
    x.fillStyle = hueRing(x, m, m, 78, 52); x.beginPath(); x.arc(m, m, r, 0, 7); x.fill();
    const g = x.createRadialGradient(m, m, 0, m, m, r); g.addColorStop(0, 'rgba(24,24,25,1)'); g.addColorStop(0.25, 'rgba(24,24,25,.82)'); g.addColorStop(0.7, 'rgba(24,24,25,.32)'); g.addColorStop(1, 'rgba(24,24,25,.04)'); x.fillStyle = g; x.fill();
    x.strokeStyle = 'rgba(255,255,255,.14)'; x.lineWidth = 1; x.beginPath(); x.moveTo(m - r, m); x.lineTo(m + r, m); x.moveTo(m, m - r); x.lineTo(m, m + r); x.stroke(); x.beginPath(); x.arc(m, m, r / 2, 0, 7); x.stroke();
    x.strokeStyle = hueRing(x, m, m); x.lineWidth = 2; x.beginPath(); x.arc(m, m, m - RING, 0, 7); x.stroke();
  };
  function draw() {
    if (D < 60) return;
    const x = sheet(face, D, D), m = D / 2, r = radius(), a = px.x * r, b = py.x * r, t = (turn.x * Math.PI) / 180;
    if (Math.hypot(a, b) > 1) { x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 1; x.beginPath(); x.moveTo(m, m); x.lineTo(m + a, m - b); x.stroke(); }
    x.strokeStyle = INK; x.lineWidth = 1.25; x.fillStyle = sat ? `hsl(${turn.x} 80% 58%)` : '#000'; x.beginPath(); x.arc(m + Math.cos(t) * (m - RING), m - Math.sin(t) * (m - RING), 5.5, 0, 7); x.fill(); x.stroke();
    x.lineWidth = 1.5; x.fillStyle = sat ? `hsl(${hue} ${20 + sat * 0.7}% 50%)` : '#1c1c1d'; x.beginPath(); x.arc(m + a, m - b, 10, 0, 7); x.fill(); x.stroke();
  }
  const say = () => { el.setAttribute('aria-valuenow', String(sat)); el.setAttribute('aria-valuetext', sat ? `hue ${hue}°, strength ${sat}` : 'none'); };
  /** @param {boolean} glide */
  const place = (glide) => {
    const p = placeOf(hue, sat, 1), near = turn.x + ((((hue - turn.x) % 360) + 540) % 360) - 180;
    if (glide && el.isConnected) { px.to(p.x); py.to(p.y); turn.to(near); } else { px.set(p.x); py.set(p.y); turn.set(hue); }
    say();
  };
  new ResizeObserver(() => { const d = el.clientWidth; if (d === D || d < 60) return; D = d; ground(); draw(); }).observe(el);
  const put = (/** @type {{ h: number, s: number }} */ t) => { const was = sat; hue = t.h; sat = t.s; if (was !== sat && (sat === 100 || sat === 0)) env.tick('end'); };

  /** @type {null | { id: number, x: number, y: number, lx: number, ly: number, lt: number, v: number, px: number, py: number, ring: boolean, keep: number, moved: boolean, raf: number }} */
  let d = null, last = -1e9;
  const from = (/** @type {PointerEvent} */ e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left - D / 2, -(e.clientY - r.top - D / 2)]; };
  const spin = (/** @type {number} */ x, /** @type {number} */ y) => { const t = tintAt(x, y, 1).h, was = hue; hue = t; sat = d?.keep || 30; if (Math.floor(was / 30) !== Math.floor(hue / 30)) env.tick('detent'); };
  const show = () => { if (!d || d.raf) return; d.raf = requestAnimationFrame(() => { if (!d) return; d.raf = 0; place(false); o.onInput(hue, sat); }); };
  el.addEventListener('pointerdown', (e) => {
    if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const [x, y] = from(e), far = Math.hypot(x, y), r = radius();
    if (far > D / 2 + 14) return;
    const ring = far > r + 5, p = placeOf(hue, sat, r);
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: e.timeStamp, v: 0, px: p.x, py: p.y, ring, keep: sat, moved: false, raf: 0 };
    try { el.setPointerCapture(e.pointerId); } catch { /* still dragged */ }
    env.tick('detent');
    if (ring) { spin(x, y); show(); }
  });
  el.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return; d.moved = true; d.lx = e.clientX; d.ly = e.clientY; d.lt = e.timeStamp; if (!d.ring) return; }
    if (d.ring) { const [x, y] = from(e); spin(x, y); show(); return; }
    const dx = e.clientX - d.lx, dy = e.clientY - d.ly, dt = Math.max(1, e.timeStamp - d.lt); d.lx = e.clientX; d.ly = e.clientY; d.lt = e.timeStamp;
    d.v += (Math.hypot(dx, dy) / dt - d.v) * 0.4;
    const f = followFor(d.v) * env.sensitivity(), r = radius();
    d.px += dx * f; d.py -= dy * f;
    const far = Math.hypot(d.px, d.py); if (far > r) { d.px *= r / far; d.py *= r / far; }
    put(tintAt(d.px, d.py, r)); show();
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; cancelAnimationFrame(g.raf);
    if (g.ring || g.moved) { place(false); o.onCommit(hue, sat); env.tick('done'); return; }
    if (e.type !== 'pointerup') return;
    if (e.timeStamp - last < 340) { last = -1e9; sat = 0; place(true); o.onCommit(0, 0); env.tick('detent'); return; }
    last = e.timeStamp;
    const [x, y] = from(e);
    if (Math.hypot(x - g.px, y - g.py) < 18) return;   // (the point itself was touched, not a place)
    put(tintAt(x, y, radius())); place(true); o.onCommit(hue, sat);
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('keydown', (e) => {
    const k = e.key, big = e.shiftKey ? 10 : 1;
    if (k === 'ArrowLeft' || k === 'ArrowRight') hue = (hue + (k === 'ArrowRight' ? -big : big) + 360) % 360;
    else if (k === 'ArrowUp' || k === 'ArrowDown') sat = Math.max(0, Math.min(100, sat + (k === 'ArrowUp' ? big : -big)));
    else if (k === 'Delete' || k === 'Backspace') { hue = 0; sat = 0; }
    else return;
    e.preventDefault(); e.stopPropagation(); place(false); o.onCommit(hue, sat);
  });
  place(false);
  return {
    el,
    /** @param {number} hh @param {number} ss @param {string} [label] another zone's */
    set(hh, ss, label) { if (label) el.setAttribute('aria-label', `${label} tint`); if (d || (hh === hue && ss === sat)) return; hue = hh; sat = ss; place(true); },
  };
}
