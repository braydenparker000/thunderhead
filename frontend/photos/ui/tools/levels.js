// @ts-check
// Light › Levels (docs/design/EDITOR-ARCHITECTURE.md §4.2; the finished look, 2027-01-02): the photo's histogram with the black,
// the midtone and the white standing in it as three lines with a mark each, their values under them as large numbers, and the
// ramp the photo is laid out on again (output black and white). A mark is moved by the finger's travel, finely while it is
// slow; the nearest to the finger is the one that moves. Two taps put it back, a number is typed once it is tapped.
import { h, env, gestureId, onStep } from '../controls/h.js';
import { number } from '../controls/number.js';
import { drawScope, scopeOf, sheet } from '../controls/scope.js';
import { glide } from '../controls/slider.js';
import * as deps from '../editor/deps.js';
import { onRefresh } from './kit.js';

export const LEVELS = ['levels.black', 'levels.gamma', 'levels.white', 'levels.outBlack', 'levels.outWhite'];
const PAD = 10, INK = '#f4f3f0', FILL = ['#000', '#8d8c88', INK];
const c01 = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
const val = (/** @type {string} */ p) => Number(deps.doc().get(p));
/** Where the three marks stand across the histogram, 0..1. */
const places = () => { const b = val('levels.black') / 255, w = val('levels.white') / 255, g = val('levels.gamma') || 1; return [b, b + (w - b) * Math.pow(0.5, g), w]; };

/** @returns {import('../editor/sheet.js').Section} */
export function levelsSection() {
  const all = () => LEVELS.filter((p) => deps.renders(p));
  return {
    id: 'levels', title: 'Levels', open: false, paths: all,
    hidden: () => !all().length,
    render(el) {
      const c = h('canvas', { 'aria-hidden': 'true' }), box = h('div', { class: 't2-lv', role: 'group', 'aria-label': 'Input levels' }, c);
      const c2 = h('canvas', { 'aria-hidden': 'true' }), ramp = h('div', { class: 't2-lv-out', role: 'group', 'aria-label': 'Output levels' }, c2);
      let scope = /** @type {import('../controls/scope.js').Scope | null} */ (null), stamp = -1;
      const tri = (/** @type {CanvasRenderingContext2D} */ x, /** @type {number} */ X, /** @type {number} */ Y, /** @type {string} */ fill) => { x.beginPath(); x.moveTo(X, Y); x.lineTo(X + 5.5, Y + 9); x.lineTo(X - 5.5, Y + 9); x.closePath(); x.fillStyle = fill; x.fill(); x.strokeStyle = INK; x.lineWidth = 1.1; x.lineJoin = 'round'; x.stroke(); };
      const paint = () => {
        const W = box.clientWidth, H = box.clientHeight; if (W < 40 || H < 40) return;
        const x = sheet(c, W, H), w = W - 2 * PAD, f = H - 20, at = places();
        x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 1; x.beginPath();
        for (let i = 0; i <= 4; i++) { const q = Math.round(PAD + (w * i) / 4) + 0.5; x.moveTo(q, 4); x.lineTo(q, f); }
        x.moveTo(PAD, f + 0.5); x.lineTo(PAD + w, f + 0.5); x.stroke();
        if (scope) drawScope(x, scope, PAD, f, w, f - 12, { fill: 0.26, line: 0.7 });
        x.fillStyle = 'rgba(0,0,0,.62)'; x.fillRect(PAD, 0, at[0] * w, f); x.fillRect(PAD + at[2] * w, 0, (1 - at[2]) * w, f);
        at.forEach((q, i) => { const X = PAD + q * w; x.strokeStyle = INK; x.globalAlpha = i === 1 ? 0.7 : 1; x.lineWidth = 1; x.setLineDash(i === 1 ? [2, 3] : []); x.beginPath(); x.moveTo(X, 4); x.lineTo(X, f); x.stroke(); x.setLineDash([]); x.globalAlpha = 1; tri(x, X, f + 3, FILL[i]); });
        const y = sheet(c2, W, 26), g = y.createLinearGradient(PAD, 0, PAD + w, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff');
        y.fillStyle = g; y.beginPath(); y.roundRect(PAD, 4, w, 5, 2.5); y.fill(); y.strokeStyle = 'rgba(255,255,255,.28)'; y.lineWidth = 1; y.stroke();
        tri(y, PAD + (val('levels.outBlack') / 255) * w, 12, '#000'); tri(y, PAD + (val('levels.outWhite') / 255) * w, 12, INK);
      };
      const put = (/** @type {string} */ p, /** @type {number} */ v, /** @type {string} */ g, /** @type {boolean} */ done) => {
        const q = /** @type {any} */ (deps.controlAt(p)), gap = 2;
        const lo = p === 'levels.white' ? Math.max(q.min, val('levels.black') + gap) : p === 'levels.outWhite' ? Math.max(q.min, val('levels.outBlack')) : q.min, hi = p === 'levels.black' ? Math.min(q.max, val('levels.white') - gap) : p === 'levels.outBlack' ? Math.min(q.max, val('levels.outWhite')) : q.max;
        (done ? deps.doc().commit : deps.doc().input)(p, Math.max(lo, Math.min(hi, onStep(v, q.step, q.min))), g);
      };
      /** Marks moved by the finger's travel. @param {HTMLElement} host @param {string[]} paths @param {() => number[]} at */
      const marks = (host, paths, at) => {
        const own = paths.map((p) => { const q = /** @type {any} */ (deps.controlAt(p)), e = h('span', { class: 't2-lv-m', role: 'slider', tabindex: '0', 'aria-label': q.label, 'aria-valuemin': String(q.min), 'aria-valuemax': String(q.max) });
          e.addEventListener('keydown', (k) => { const s = q.step * (k.shiftKey ? 10 : 1), v = k.key === 'ArrowRight' || k.key === 'ArrowUp' ? val(p) + s : k.key === 'ArrowLeft' || k.key === 'ArrowDown' ? val(p) - s : k.key === 'Delete' || k.key === 'Backspace' ? Number(deps.doc().startOf(p)) : NaN; if (!Number.isFinite(v)) return; k.preventDefault(); k.stopPropagation(); put(p, v, gestureId(), true); });
          return e; });
        host.append(...own);
        /** @type {null | { id: number, k: number, x: number, lx: number, lt: number, g: string, gl: import('../controls/slider.js').Glide, moved: boolean, raf: number, v: number }} */
        let d = null, tap = { k: -1, t: -1e9 };
        const place = (/** @type {number} */ k, /** @type {number} */ q) => {   // a place across the box as that mark's value
          if (paths[k] !== 'levels.gamma') return q * 255;
          const b = val('levels.black') / 255, w = val('levels.white') / 255; return Math.log(Math.max(0.02, Math.min(0.98, (q - b) / Math.max(0.01, w - b)))) / Math.log(0.5);
        };
        host.addEventListener('pointerdown', (e) => {
          if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
          const r = host.getBoundingClientRect(), q = (e.clientX - r.left - PAD) / (r.width - 2 * PAD), a = at(), k = a.reduce((m, z, i) => (Math.abs(z - q) < Math.abs(a[m] - q) ? i : m), 0);
          const near = a.filter((z) => z === a[k]).length > 1 && q > a[k] ? a.lastIndexOf(a[k]) : k;   // (two on one place: the one the finger is beside)
          d = { id: e.pointerId, k: near, x: e.clientX, lx: e.clientX, lt: e.timeStamp, g: gestureId(), gl: { p: a[near], speed: 0, hold: 0, dir: 0 }, moved: false, raf: 0, v: val(paths[near]) };
          env.tick('detent');
          try { host.setPointerCapture(e.pointerId); } catch { /* still moved */ }
        });
        host.addEventListener('pointermove', (e) => {
          if (!d || e.pointerId !== d.id) return;
          if (!d.moved) { if (Math.abs(e.clientX - d.x) < 4) return; d.moved = true; d.lx = e.clientX; d.lt = e.timeStamp; return; }
          const px = e.clientX - d.lx, dt = e.timeStamp - d.lt; d.lx = e.clientX; d.lt = e.timeStamp;
          glide(d.gl, px, dt, { w: host.clientWidth - 2 * PAD, sens: env.sensitivity(), stop: null, follow: true });
          d.v = place(d.k, d.gl.p);
          if (!d.raf) d.raf = requestAnimationFrame(() => { if (!d) return; d.raf = 0; put(paths[d.k], d.v, d.g, false); });
        });
        const end = (/** @type {PointerEvent} */ e) => {
          if (!d || e.pointerId !== d.id) return;
          const g = d, p = paths[g.k]; d = null; cancelAnimationFrame(g.raf);
          if (g.moved) { put(p, g.v, g.g, true); env.tick('done'); return; }
          if (e.type === 'pointerup' && tap.k === g.k && e.timeStamp - tap.t < 340) { tap = { k: -1, t: -1e9 }; if (deps.doc().edited(p)) { put(p, Number(deps.doc().startOf(p)), gestureId(), true); env.tick('detent'); } } else tap = { k: g.k, t: e.timeStamp };
        };
        host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
        host.addEventListener('contextmenu', (e) => e.preventDefault());
        return () => { const a = at(); own.forEach((e, i) => { const p = paths[i], q = /** @type {any} */ (deps.controlAt(p)); e.style.left = `${PAD + c01(a[i]) * (host.clientWidth - 2 * PAD)}px`; e.setAttribute('aria-valuenow', String(val(p))); e.setAttribute('aria-valuetext', q.format?.(val(p)) ?? String(val(p))); }); };
      };
      const IN = LEVELS.slice(0, 3), OUT = LEVELS.slice(3);
      const syncIn = marks(box, IN, places), syncOut = marks(ramp, OUT, () => OUT.map((p) => val(p) / 255));
      const nums = LEVELS.map((p) => { const q = /** @type {any} */ (deps.controlAt(p)); return number({ label: q.label, value: val(p), min: q.min, max: q.max, step: q.step, format: p === 'levels.gamma' ? (v) => v.toFixed(2) : (v) => String(Math.round(v)), onChange: (v) => put(p, v, gestureId(), true) }); });
      const cell = (/** @type {number} */ i, /** @type {string} */ name) => h('label', {}, nums[i].el, h('span', {}, name));
      el.append(box, h('div', { class: 't2-lv-n' }, cell(0, 'Black'), cell(1, 'Midtone'), cell(2, 'White')), ramp, h('div', { class: 't2-lv-o' }, h('span', {}, 'Output'), h('span', {}, nums[3].el, ' to ', nums[4].el)));
      const sync = () => { nums.forEach((n, i) => n.set(val(LEVELS[i]))); syncIn(); syncOut(); paint(); };
      const visible = () => box.isConnected && !box.closest('[hidden]') && box.getClientRects().length > 0;
      const read = async () => { if (stamp === deps.engine.stamp()) return; stamp = deps.engine.stamp(); const hg = await deps.engine.histogram(); if (hg) { scope = scopeOf(hg); paint(); } };
      new ResizeObserver(() => { sync(); if (visible()) void read(); }).observe(box);
      onRefresh(() => { if (!visible()) return; sync(); if (!deps.drafting()) void read(); });
    },
    edited: () => all().filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(all(), 'Levels reset'),
    beforeAfter: (on) => deps.doc().compare(all(), on),
  };
}
