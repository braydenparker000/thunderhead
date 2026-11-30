// @ts-nocheck
// The CurveOverlay board, as designed (docs/design/editor/boards/CurveOverlay.dc.html.dc.html). With a photo open the
// points are the photo's own point curve (app/session.js), which the engine draws through the same cubic, over the
// photo's own histogram (app/scope.js); the point last touched is the one the plate's dial turns.
import { DCLogic, register } from '../dc.js';
import * as photo from '../app/session.js';
import { app } from '../app/shown.js';
import { scope } from '../app/scope.js';
import { tangents } from '/lab/engine/grade.js';
import { moved } from '../app/moved.js';

export default class Component extends DCLogic {
  constructor(props) {
    super(props);
    const base = () => (app ? [[0, 0], [1, 1]] : [[0, 0], [0.25, 0.21], [0.75, 0.80], [1, 1]]);   // the app with no photo: straight, no made-up curve
    this.state = { curves: { RGB: base(), Luma: [[0, 0], [1, 1]], R: [[0, 0], [1, 1]], G: [[0, 0], [1, 1]], B: [[0, 0], [1, 1]] }, sel: 1 };
    this.drag = null;
  }
  renderVals() {
    const ch = this.props.channel ?? 'RGB';
    const real = photo.current(), held = real ? photo.curve() || {} : this.state.curves;
    const pts = held[ch] || [[0, 0], [1, 1]];
    const X = (u) => 14 + u * 272, Y = (v) => 286 - v * 272;
    // strict Fritsch-Carlson monotone cubic (shared with grade.js so SVG matches GPU LUT exactly)
    const n = pts.length, m = tangents(pts);
    let path = `M${X(pts[0][0]).toFixed(1)} ${Y(pts[0][1]).toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = (x1 - x0) / 3;
      path += ` C${X(x0 + h).toFixed(1)} ${Y(y0 + m[i] * h).toFixed(1)} ${X(x1 - h).toFixed(1)} ${Y(y1 - m[i + 1] * h).toFixed(1)} ${X(x1).toFixed(1)} ${Y(y1).toFixed(1)}`;
    }
    const ink = { RGB: '#eceff4', Luma: '#f2e2b6', R: '#ff6b6b', G: '#5fd38d', B: '#6aa2ff' }[ch] || '#eceff4';
    const sel = Math.min(real ? photo.picked.i : this.state.sel, n - 1);
    const dots = pts.map(([u, v], i) => ({ x: X(u), y: Y(v), s: i === sel ? 14 : 10, m: i === sel ? -7 : -5, bg: i === sel ? ink : '#0b0c0e', ring: ink }));
    const setPts = (next, s) => { if (real) { photo.picked.i = s; photo.setCurve(ch, next); } else this.setState({ curves: { ...this.state.curves, [ch]: next }, sel: s }); };
    const local = (e, r = e.currentTarget.getBoundingClientRect()) => { const k = r.width / 300 || 1; return [Math.max(0, Math.min(1, ((e.clientX - r.left) / k - 14) / 272)), Math.max(0, Math.min(1, (286 - (e.clientY - r.top) / k) / 272))]; };   // the page is scaled to the screen (boot.js)
    return {
      hill: real ? scope(this.drag === null && !photo.drafting())?.hills[ch] || '' : 'M14 286 C40 280 52 230 74 236 S110 160 128 190 S170 120 190 150 S236 210 252 240 S280 270 286 286 Z',
      channel: ch, chanUp: ch === 'RGB' ? 'RGB · TONE CURVE' : ch === 'Luma' ? 'LUMA · TONE CURVE' : `${ch} CHANNEL`, ink, path, dots,
      readout: `In ${Math.round(pts[sel][0] * 255)} · Out ${Math.round(pts[sel][1] * 255)}`,
      down: (e) => {
        const box = e.currentTarget.getBoundingClientRect(), [u, v] = local(e, box);   // (measured as the finger lands, not at each move: pace.js)
        let best = -1, bd = 0.06, curPts = pts;
        pts.forEach(([pu, pv], i) => { const d = Math.hypot(pu - u, pv - v); if (d < bd) { bd = d; best = i; } });
        if (best < 0) { const next = [...pts, [u, v]].sort((a, b) => a[0] - b[0]); best = next.findIndex((p) => p[0] === u); curPts = next; setPts(next, best); } else { photo.picked.i = best; this.setState({ sel: best }); }
        this.drag = { i: best, id: e.pointerId, pts: curPts, box };
        moved(() => !!this.drag, false, 'edit', { what: 'curve' });
        if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
      },
      move: (e) => {
        const d = this.drag; if (!d || e.pointerId !== d.id) return;
        const [u, v] = local(e, d.box), i = d.i, cur = d.pts || pts;
        const lo = i === 0 ? 0 : cur[i - 1][0] + 0.02, hi = i === cur.length - 1 ? 1 : cur[i + 1][0] - 0.02;
        const next = cur.map((p, k) => (k === i ? [i === 0 || i === cur.length - 1 ? p[0] : Math.max(lo, Math.min(hi, u)), v] : p));
        d.pts = next;
        setPts(next, i);
      },
      up: (e) => { if (!this.drag || (e?.pointerId !== undefined && e.pointerId !== this.drag.id)) return; this.drag = null; this.setState({}); },
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="CurveOverlay">): dc.js `register`.
register('CurveOverlay', `
<div data-drag on-pointerdown="{{down}}" on-pointermove="{{move}}" on-pointerup="{{up}}" on-pointercancel="{{up}}" role="group" aria-label="Tone curve, {{channel}} channel. Drag a point; tap the line to add one."
     style="width: 300px; height: 300px; position: relative; border-radius: 18px; overflow: hidden; contain: layout paint; touch-action: none; background: rgba(8,9,11,0.55); -webkit-backdrop-filter: blur(14px) saturate(1.4); backdrop-filter: blur(14px) saturate(1.4); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.16), 0 18px 40px rgba(0,0,0,0.5); font-family: var(--ed-font)">
  <svg width="300" height="300" viewBox="0 0 300 300" style="position: absolute; inset: 0" aria-hidden="true">
    <path d="{{hill}}" fill="rgba(255,255,255,0.07)"/>
    <path d="M14 105.3H286M14 196.7H286M105.3 14V286M196.7 14V286" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    <path d="M14 286L286 14" stroke="rgba(255,255,255,0.18)" stroke-width="1" stroke-dasharray="3 4"/>
    <path d="{{path}}" fill="none" stroke="{{ink}}" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  <sc-for list="{{dots}}" as="p" hint-placeholder-count="4">
    <span style="position: absolute; left: {{p.x}}px; top: {{p.y}}px; width: {{p.s}}px; height: {{p.s}}px; margin: {{p.m}}px 0 0 {{p.m}}px; border-radius: 50%; background: {{p.bg}}; box-shadow: 0 0 0 2px {{p.ring}}, 0 2px 6px rgba(0,0,0,0.6)"></span>
  </sc-for>
  <span style="position: absolute; left: 14px; top: 10px; font-size: 10px; font-weight: 600; letter-spacing: 0.08em; color: {{ink}}">{{chanUp}}</span>
  <span style="position: absolute; left: 14px; top: 10px; font-size: 10px; color: #a6b0bc; font-variant-numeric: tabular-nums; pointer-events: none">{{readout}}</span>
</div>
`);
