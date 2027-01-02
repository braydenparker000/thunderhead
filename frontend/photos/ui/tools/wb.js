// @ts-check
// Color › White balance (docs/design/EDITOR-ARCHITECTURE.md §4.2; the finished look, 2027-01-02): the lights a camera knows in a
// row with the eyedropper, Warmth and Tint as lines of colour, and behind the Shift key the grid Fujifilm's cameras show: red
// across, blue up, nine steps either way from the light that is chosen, one finger moving both at once.
import { h, env, gestureId } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { sheet } from '../controls/scope.js';
import * as deps from '../editor/deps.js';
import { pickFromPhoto, picking, stopPicking } from '../editor/pick.js';
import { bindSlider, onRefresh } from './kit.js';

const WB = ['wb.temp', 'wb.tint'], ALL = [...WB, 'wb.mode'];
const MODES = deps.WB_MODES.filter((m) => m !== 'custom');
const SIGN = /** @type {Record<string, string>} */ ({ shot: 'camera', auto: 'magic-wand', daylight: 'sun', cloudy: 'cloud', shade: 'shade', tungsten: 'bulb', fluorescent: 'tube', flash: 'flash' });
const WORD = /** @type {Record<string, string>} */ ({ shot: 'Shot', tungsten: 'Bulb', fluorescent: 'Tube' });
const val = (/** @type {string} */ p) => Number(deps.doc().get(p));
/** The grid's shown or not: as it was left. */
let grid = false;
/** The light the grid counts from: the one chosen last for this photo, else as it was shot. */
let base = { photo: '', temp: 0, tint: 0 };
const baseNow = () => {
  const id = deps.photo()?.id || '', d = deps.doc(), mode = String(d.get('wb.mode') || 'shot');
  if (mode !== 'custom') base = { photo: id, temp: val('wb.temp'), tint: val('wb.tint') };
  else if (base.photo !== id) base = { photo: id, temp: Number(d.startOf('wb.temp')), tint: Number(d.startOf('wb.tint')) };
  return base;
};
/** One step of the grid: warmth in mired, tint in its own numbers. */
const MIRED = 7, TINT = 3.5, N = 9;
const mired = (/** @type {number} */ k) => 1e6 / Math.max(1000, k);
const clampN = (/** @type {number} */ v) => Math.max(-N, Math.min(N, Math.round(v)));
/** Where the white balance stands on the grid: [red, blue]. */
function shift() {
  const b = baseNow(), d = (mired(b.temp) - mired(val('wb.temp'))) / MIRED, s = (val('wb.tint') - b.tint) / TINT;
  return [clampN((s + d) / 2), clampN((s - d) / 2)];
}
/** What a place on the grid is as warmth and tint. @param {number} r @param {number} l */
function fromShift(r, l) {
  const b = base, t = /** @type {any} */ (deps.controlAt('wb.temp')), n = /** @type {any} */ (deps.controlAt('wb.tint'));
  if (!r && !l) return [b.temp, b.tint];
  const temp = 1e6 / Math.max(20, mired(b.temp) - (r - l) * MIRED), tint = b.tint + (r + l) * TINT;
  return [Math.max(t.min, Math.min(t.max, Math.round(temp / t.step) * t.step)), Math.max(n.min, Math.min(n.max, Math.round(tint / n.step) * n.step))];
}
const signed = (/** @type {number} */ v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;

/** The shift grid. */
function shiftGrid() {
  const c = h('canvas', { 'aria-hidden': 'true' }), pad = h('div', { class: 't2-wb-pad', role: 'application', tabindex: '0', 'aria-label': 'White balance shift: red across, blue up' }, c);
  const red = h('b', {}), blue = h('b', {}), P = 11;
  const el = h('div', { class: 't2-wb-shift' }, pad, h('dl', {}, h('dt', {}, 'Red'), h('dd', {}, red), h('dt', {}, 'Blue'), h('dd', {}, blue)));
  let at = [0, 0];
  const draw = () => {
    const S = pad.clientWidth; if (S < 40) return;
    const x = sheet(c, S, S), q = S - 2 * P, glow = (/** @type {number} */ X, /** @type {number} */ Y, /** @type {string} */ ink) => { const g = x.createRadialGradient(X, Y, 0, X, Y, q * 0.95); g.addColorStop(0, ink); g.addColorStop(1, 'transparent'); x.fillStyle = g; x.fillRect(P, P, q, q); };
    x.globalAlpha = 0.55; glow(P + q, P + q / 2, '#c8382c'); glow(P, P + q / 2, '#1f8f92'); glow(P + q / 2, P, '#3157d8'); glow(P + q / 2, P + q, '#a98a1c'); x.globalAlpha = 1;
    x.strokeStyle = 'rgba(255,255,255,.13)'; x.lineWidth = 0.75; x.beginPath();
    for (let i = 0; i <= 2 * N; i++) { const a = P + (q * i) / (2 * N); x.moveTo(a, P); x.lineTo(a, P + q); x.moveTo(P, a); x.lineTo(P + q, a); }
    x.stroke(); x.strokeStyle = 'rgba(255,255,255,.6)'; x.lineWidth = 1; x.beginPath(); x.moveTo(P + q / 2, P); x.lineTo(P + q / 2, P + q); x.moveTo(P, P + q / 2); x.lineTo(P + q, P + q / 2); x.stroke();
    const X = P + ((at[0] + N) / (2 * N)) * q, Y = P + ((N - at[1]) / (2 * N)) * q;
    x.fillStyle = '#f4f3f0'; x.beginPath(); x.arc(X, Y, 4.5, 0, 7); x.fill(); x.strokeStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.arc(X, Y, 9, 0, 7); x.stroke();
    red.textContent = signed(at[0]); blue.textContent = signed(at[1]);
    pad.setAttribute('aria-valuetext', `red ${signed(at[0])}, blue ${signed(at[1])}`);
  };
  const put = (/** @type {number} */ r, /** @type {number} */ l, /** @type {string} */ g) => { const [t, n] = fromShift(r, l); deps.doc().batch([['wb.temp', t], ['wb.tint', n]], `Shift red ${signed(r)}, blue ${signed(l)}`, g); };
  /** @type {null | { id: number, x: number, y: number, r: number, l: number, g: string, moved: boolean, raf: number }} */
  let d = null, last = -1e9;
  pad.addEventListener('pointerdown', (e) => {
    if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
    baseNow();
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, r: at[0], l: at[1], g: gestureId(), moved: false, raf: 0 };
    try { pad.setPointerCapture(e.pointerId); } catch { /* still moved */ }
  });
  const step = () => (pad.clientWidth - 2 * P) / (2 * N);
  pad.addEventListener('pointermove', (e) => {   // the dot goes as far as the finger does, wherever on the grid the finger is
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    const next = [clampN(d.r + dx / step()), clampN(d.l - dy / step())];
    if (next[0] === at[0] && next[1] === at[1]) return;
    at = next; env.tick('detent');
    if (!d.raf) d.raf = requestAnimationFrame(() => { if (!d) return; d.raf = 0; draw(); put(at[0], at[1], d.g); });
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; cancelAnimationFrame(g.raf);
    if (g.moved) { draw(); if (at[0] !== g.r || at[1] !== g.l) put(at[0], at[1], g.g); return; }
    if (e.type !== 'pointerup') return;
    if (e.timeStamp - last < 340) { last = -1e9; if (at[0] || at[1]) { at = [0, 0]; draw(); put(0, 0, gestureId()); env.tick('detent'); } return; }   // (two taps: back to the middle)
    last = e.timeStamp;
  };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  pad.addEventListener('keydown', (e) => {
    const m = /** @type {Record<string, number[]>} */ ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] })[e.key];
    if (!m && e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault(); e.stopPropagation(); baseNow(); at = m ? [clampN(at[0] + m[0]), clampN(at[1] + m[1])] : [0, 0]; draw(); put(at[0], at[1], gestureId());
  });
  new ResizeObserver(draw).observe(pad);
  return { el, sync: () => { if (!d) { at = shift(); draw(); } } };
}

/** @returns {import('../editor/sheet.js').Section} */
export function wbSection() {
  return {
    id: 'wb', title: 'White balance', open: true, paths: () => ALL,
    hidden: () => !WB.some((p) => deps.renders(p)),
    render(el) {
      const tiles = MODES.map((m) => {
        const b = h('button', { type: 'button', role: 'radio', class: 't2-act', 'aria-checked': 'false', 'aria-label': deps.WB_NAMES[m] }, icon(SIGN[m] || 'sun', 23), h('span', {}, WORD[m] || deps.WB_NAMES[m]));
        b.addEventListener('click', () => { if (m === 'auto') deps.engine.autoWb(); else deps.engine.setWb(m); deps.tick('detent'); });
        return { m, b };
      });
      const drop = h('button', { type: 'button', class: 't2-wb-key', 'aria-pressed': 'false', 'aria-label': 'Pick white balance from the photo: tap something white or grey' }, icon('eyedropper', 23), h('span', {}, 'Pick'));
      drop.addEventListener('click', async () => {
        if (picking()) { stopPicking(); return; }
        deps.engine.pickWhite(true); drop.setAttribute('aria-pressed', 'true');
        for (;;) {   // (too bright a place: it asks again)
          const got = await pickFromPhoto('Tap something white or grey', { place: true });
          if (got) deps.engine.whiteAt(got.u, got.v); else deps.engine.pickWhite(false);
          if (!deps.engine.armed()) break;
        }
        drop.setAttribute('aria-pressed', 'false');
      });
      const lights = h('div', { class: 't2-acts', role: 'group', 'aria-label': 'White balance' }, ...tiles.map((t) => t.b));
      const g = shiftGrid(), key = h('button', { type: 'button', class: 't2-wb-key', 'aria-label': 'Shift grid' }, icon('grid-key', 24), h('span', {}, 'Shift'));
      const lines = h('div', { class: 't2-lines' }, ...WB.filter((p) => deps.renders(p)).map((p) => bindSlider(p, { tab: 'color', label: p === 'wb.temp' ? 'Warmth' : undefined, fling: true }).el));
      el.append(lights, g.el, h('div', { class: 't2-wb-row' }, lines, h('div', { class: 't2-wb-keys' }, drop, key)));
      const face = () => { lights.hidden = grid; g.el.hidden = !grid; key.setAttribute('aria-pressed', String(grid)); };
      key.addEventListener('click', () => { grid = !grid; face(); g.sync(); });
      const sync = () => { const at = String(deps.doc().get('wb.mode') || 'shot'); baseNow(); for (const t of tiles) t.b.setAttribute('aria-checked', String(t.m === at)); if (grid) g.sync(); };
      face(); sync();
      onRefresh(() => { if (el.isConnected) sync(); });
    },
    edited: () => ALL.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(ALL, 'White balance reset'),
    beforeAfter: (on) => deps.doc().compare(ALL, on),
  };
}
