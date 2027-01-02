// @ts-check
// The pen Photos' icons are drawn with (docs/design/EDITOR.md "Photos' own drawings"): straight lines and quarter turns on
// a 24 px square, one line weight, as its lettering is cut (scripts/photos-type/cut.py). No DOM: paths only.
/** @typedef {[number, number] | [number, number, number]} Pt a point, and how round its corner is */
export const n = (/** @type {number} */ x) => String(Math.round(x * 100) / 100);
/** A point on a circle; 0 is up, clockwise, in degrees. @param {number} x @param {number} y @param {number} r @param {number} t @returns {[number, number]} */
export const at = (x, y, r, t) => [x + r * Math.sin((t * Math.PI) / 180), y - r * Math.cos((t * Math.PI) / 180)];
/** A line through points, its corners turned. @param {Pt[]} pts @param {boolean} [closed] @param {number} [r] */
export function bend(pts, closed = false, r = 2.4) {
  const k = pts.length;
  let d = '';
  pts.forEach((q, i) => {
    const p = pts[(i + k - 1) % k], m = pts[(i + 1) % k], rr = q[2] ?? r;
    let a = /** @type {number[] | null} */ (null);
    if ((closed || (i && i < k - 1)) && rr > 0) {
      const u = [p[0] - q[0], p[1] - q[1]], v = [m[0] - q[0], m[1] - q[1]], lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1;
      const th = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / lu / lv)));
      if (th < 3.1 && th > 0.02) {
        const t = Math.min(rr / Math.tan(th / 2), lu / 2, lv / 2);
        a = [q[0] + (u[0] / lu) * t, q[1] + (u[1] / lu) * t, q[0] + (v[0] / lv) * t, q[1] + (v[1] / lv) * t, t * Math.tan(th / 2), u[0] * v[1] - u[1] * v[0] > 0 ? 0 : 1];
      }
    }
    d += `${d ? 'L' : 'M'}${n((a || q)[0])} ${n((a || q)[1])}`;
    if (a) d += `A${n(a[4])} ${n(a[4])} 0 0 ${a[5]} ${n(a[2])} ${n(a[3])}`;
  });
  return d + (closed ? 'z' : '');
}
export const poly = (/** @type {Pt[]} */ pts) => `M${pts.map((p) => `${n(p[0])} ${n(p[1])}`).join('L')}z`;
export const ring = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;
/** An arc from `a` to `b` degrees. @param {number} x @param {number} y @param {number} r @param {number} a @param {number} b */
export const arc = (x, y, r, a, b) => { const p = at(x, y, r, a), q = at(x, y, r, b); return `M${n(p[0])} ${n(p[1])}A${n(r)} ${n(r)} 0 ${b - a > 180 ? 1 : 0} 1 ${n(q[0])} ${n(q[1])}`; };
/** Lines, four numbers each. @param {...number} k */
export const ln = (...k) => { let d = ''; for (let i = 0; i < k.length; i += 4) d += `M${n(k[i])} ${n(k[i + 1])}L${n(k[i + 2])} ${n(k[i + 3])}`; return d; };
/** @param {number} x @param {number} y @param {number} w @param {number} h @param {number} [r] */
export const box = (x, y, w, h, r = 2.6) => bend([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, r);
/** `k` times round. @param {number} k @param {(t: number) => string} f */
export const turns = (k, f) => Array.from({ length: k }, (_, i) => f((i * 360) / k)).join('');

const SVG = 'http://www.w3.org/2000/svg';
/** A shape: its kind (S a line, F solid, E solid with holes; in small letters the second tone, `.gl-b`), its path, and a
 * line's weight where it is not the family's. @typedef {[string, string, number?]} Shape */
/** Draws shapes into an SVG element, reusing the paths it has. @param {SVGElement} s @param {Shape[]} shapes */
export function ink(s, shapes) {
  while (s.childNodes.length > shapes.length) s.lastChild?.remove();
  shapes.forEach(([kind, d, w], i) => {
    let p = /** @type {SVGElement} */ (s.childNodes[i]);
    if (!p) { p = document.createElementNS(SVG, 'path'); s.append(p); }
    const up = kind.toUpperCase(), key = `${kind}${w || ''}`;
    if (p.getAttribute('d') !== d) p.setAttribute('d', d);
    if (p.getAttribute('data-k') === key) return;
    p.setAttribute('data-k', key);
    p.setAttribute('class', kind === up ? '' : 'gl-b');
    if (up === 'S') { p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', String(w || 1.6)); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); }
    else { p.setAttribute('fill', 'currentColor'); p.removeAttribute('stroke'); if (up === 'E') p.setAttribute('fill-rule', 'evenodd'); }
  });
}
/** An empty icon. @param {number} size @param {string} [cls] @param {string} [view] */
export function sheetOf(size, cls = '', view = '0 0 24 24') {
  const s = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: view, width: String(size), height: String(size), 'aria-hidden': 'true', class: `gl${cls ? ` ${cls}` : ''}`, fill: 'none' })) s.setAttribute(k, v);
  return s;
}
