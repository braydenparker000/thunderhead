// @ts-check
// The Crop tab on the photo: the whole upright picture (the engine draws it uncropped while the tab is up: the slot is
// marked data-base, session.js), turned, flipped, straightened and tilted by CSS from the same numbers the engine uses
// (engine/crop.js `frame`: the enlargement that keeps the frame covered, the eye's distance for the tilt), dimmed
// outside the frame. The frame's corners and sides resize it (the ratio held when locked), a finger inside moves it,
// and its overlay (thirds, golden, diagonals, a grid) shows; while a line tool is on (a horizon to level, or two lines
// that should stand upright) one finger draws the line instead. Every change is the crop's, one step a gesture.
import * as deps from './deps.js';
import { crop as C } from './engine.js';
import { h, s } from './dom.js';
import { boxOf, horizon, guided, move as moveRect, outSize, ratioOf, rectOf, resize, shares } from './cropmath.js';
import { through } from './coords.js';
import { view } from './view.js';
import { spring } from '../controls/spring.js';

/** @typedef {import('./engine.js').Crop} Crop */
const laid = C.frame;
const NONE = /** @type {Crop} */ ({ quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0, rect: null, aspect: 'Original', portrait: false });
/** The crop now: the document's (wave 1) or the session's. @returns {Crop} */
export function geo() { const d = deps.doc(); const g = d ? d.open.current().edit.geometry : deps.engine.geo(); return { ...NONE, ...(g || {}) }; }
/** Sets the crop: one step (`g`: a drag's gesture). @param {Crop} c @param {string} label @param {string} [g] */
export function setGeo(c, label, g = '') {
  const d = deps.doc();
  if (d) d.open.set('geometry', c, { label: `Crop · ${label}`, gesture: g || deps.act() });
  else deps.engine.setGeo(c, label);
}
/** The tool's state on screen: the line tool on ('' | 'horizon' | 'guided') and the lines drawn so far. */
export const tools = { line: '', lines: /** @type {number[][][]} */ ([]), held: false, turning: false, room: '', onDone: () => {} };   // (`turning`: the angle is under a finger; `room`: the tool's room that is open)

let root = /** @type {HTMLElement | null} */ (null), remove = () => {}, off = () => {};
let L = /** @type {any} */ (null);   // the last layout: box place and scale, for pointer maths
let cz = 1, ctx = 0, cty = 0;   // Crop-internal zoom/pan (1..4x) so inspecting crop edges never escapes to outer viewer/swipe
const cpts = /** @type {Map<number, { x: number, y: number }>} */ (new Map());
let cpinch = /** @type {null | { x: number, y: number, d: number, z: number, tx: number, ty: number }} */ (null);
let lastTap = { t: 0, x: 0, y: 0 };

function clampCropView(W = root?.clientWidth || 0, H = root?.clientHeight || 0) {
  cz = Math.max(1, Math.min(4, cz));
  if (cz <= 1.01) { cz = 1; ctx = 0; cty = 0; return; }
  const maxX = (W * (cz - 1)) / 2 + 24, maxY = (H * (cz - 1)) / 2 + 24;
  ctx = Math.max(-maxX, Math.min(maxX, ctx));
  cty = Math.max(-maxY, Math.min(maxY, cty));
}
/** Resets Crop-internal zoom/pan (used on unmount and double-tap). */
export function resetView() { zoomTo(1, 0, 0); }
/** The zoom on its way somewhere by itself (two taps). */
let way = { z: 1, x: 0, y: 0, z1: 1, x1: 0, y1: 0 };
const still = () => zooms.stop();
const zooms = spring(0, (t) => { cz = way.z + (way.z1 - way.z) * t; ctx = way.x + (way.x1 - way.x) * t; cty = way.y + (way.y1 - way.y) * t; draw(); }, { k: 260, end: 0.001 });
/** @param {number} z @param {number} x @param {number} y */
function zoomTo(z, x, y) { zooms.stop(); zooms.x = 0; way = { z: cz, x: ctx, y: cty, z1: z, x1: x, y1: y }; zooms.to(1); }
/** Two taps: in to the place under them, or back out. @param {number} x @param {number} y */
function twoTaps(x, y) {
  if (cz > 1.02) { resetView(); return; }
  const W = root?.clientWidth || 0, H = root?.clientHeight || 0, z = 3, lim = (/** @type {number} */ v, /** @type {number} */ m) => Math.max(-m, Math.min(m, v));
  zoomTo(z, lim((W / 2 - x) * (z - 1), (W * (z - 1)) / 2 + 24), lim((H / 2 - y) * (z - 1), (H * (z - 1)) / 2 + 24));
}

export function mount() {
  if (root) return;
  cz = 1; ctx = 0; cty = 0; cpts.clear(); cpinch = null;
  const slot = h('div', { class: 'ly-crop-pic fillphoto', 'data-keep': 'photo', 'data-base': '' });
  const box = h('div', { class: 'ly-crop-box' }, slot), frameEl = h('div', { class: 'ly-crop-frame' }, h('span', { class: 'ly-crop-say' })), svg = s('svg', { class: 'ly-crop-svg', 'aria-hidden': 'true' });
  for (const c of ['ly-crop-grid', 'ly-crop-corner', 'ly-crop-tool']) svg.append(s('path', { class: c }));
  root = h('div', { class: 'ly-crop', role: 'application', 'aria-label': 'Crop: drag the frame’s corners or sides, or move it with a finger inside' }, box, frameEl, svg);
  stand = ''; sort = '';
  remove = deps.viewer.overlay('crop', root);
  deps.viewer.release();
  document.dispatchEvent(new CustomEvent('dc:keep', { detail: slot }));   // the photo comes here, uncropped (session.js `fill`)
  const r = root;
  const onBlur = () => { cpts.clear(); cpinch = null; drag = null; draw(); };
  r.addEventListener('pointerdown', down); r.addEventListener('pointermove', mv);
  r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up); r.addEventListener('lostpointercapture', up);
  addEventListener('blur', onBlur);
  const ro = new ResizeObserver(() => draw()); ro.observe(r);
  const stop = deps.engine.onChange(() => requestAnimationFrame(draw));
  off = () => { removeEventListener('blur', onBlur); ro.disconnect(); stop(); };
  requestAnimationFrame(draw);
}
export function unmount() { off(); remove(); F.forEach((q) => q.stop()); root = null; drag = null; cpts.clear(); cpinch = null; cz = 1; ctx = 0; cty = 0; tools.line = ''; tools.lines = []; deps.viewer.reclaim(); }

const F = [0, 1, 2, 3].map(() => spring(0, () => paint(), { k: 230, c: 27, end: 0.1 }));
let sort = '';   // the shape and the turn as last laid: another one, seen close, shows its whole frame again
let stand = '';   // where the picture stood when the frame was last laid: moved, the frame goes with it at once
/** Draws the frame where it stands now: its lines, its corners. */
function paint() {
  if (!root) return;
  const [x, y, w, hh] = F.map((q) => q.x), frameEl = /** @type {HTMLElement} */ (root.children[1]), svg = root.children[2];
  Object.assign(frameEl.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, hh)}px` });
  const level = tools.turning || tools.room === 'keystone', grid = level ? 'grid' : drag?.moved && view.cropGrid === 'none' ? 'thirds' : view.cropGrid, at = (/** @type {number} */ v) => v.toFixed(1);
  let d = '';
  const col = (/** @type {number} */ t) => { d += `M${at(x + w * t)} ${at(y)}V${at(y + hh)}`; }, line = (/** @type {number} */ t) => { d += `M${at(x)} ${at(y + hh * t)}H${at(x + w)}`; };
  if (grid === 'thirds' || grid === 'golden') for (const t of grid === 'thirds' ? [1 / 3, 2 / 3] : [0.382, 0.618]) { col(t); line(t); }
  if (grid === 'grid') { const step = Math.max(w, hh) / (level ? 9 : 8), nx = Math.max(2, Math.round(w / step)), ny = Math.max(2, Math.round(hh / step)); for (let i = 1; i < nx; i++) col(i / nx); for (let i = 1; i < ny; i++) line(i / ny); }
  if (grid === 'diagonal') { const m = Math.min(w, hh); d += `M${at(x)} ${at(y)}l${at(m)} ${at(m)}M${at(x + w)} ${at(y)}l${at(-m)} ${at(m)}M${at(x)} ${at(y + hh)}l${at(m)} ${at(-m)}M${at(x + w)} ${at(y + hh)}l${at(-m)} ${at(-m)}`; }
  const arm = Math.min(20, w / 3, hh / 3), o = 1.5;
  svg.children[0].setAttribute('d', d || 'M0 0');
  svg.children[1].setAttribute('d', [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => { const X = i ? x + w + o : x - o, Y = j ? y + hh + o : y - o, sx = i ? -1 : 1, sy = j ? -1 : 1; return `M${at(X + sx * arm)} ${at(Y)}H${at(X)}V${at(Y + sy * arm)}`; }).join(''));
}
/** Lays the picture and the frame out in the overlay. */
export function draw() {
  if (!root) return;
  const c = geo(), [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(c, uw, uh), W = root.clientWidth, H = root.clientHeight, pad = 20;
  if (!(W > 0 && H > 0)) return;
  const now0 = `${c.aspect}|${c.portrait}|${c.quarter}`, other = !!sort && sort !== now0;
  sort = now0;
  if (other && cz > 1 && !drag) { zoomTo(1, 0, 0); return; }
  clampCropView(W, H);
  const k0 = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh), k = k0 * cz;
  const bx = (W - bw * k) / 2 + ctx, by = (H - bh * k) / 2 + cty, f = laid(c, uw, uh);
  const rect = drag?.rect || rectOf(c, bw, bh);
  L = { c, uw, uh, bw, bh, k, bx, by, rect, f };
  const [box, frameEl, svg] = /** @type {HTMLElement[]} */ ([...root.children]), pic = /** @type {HTMLElement} */ (box.firstElementChild);
  const ka = c.keystoneAspect ? 2 ** ((c.keystoneAspect / 100) * 0.415) : 1;
  Object.assign(box.style, { left: `${bx}px`, top: `${by}px`, width: `${bw * k}px`, height: `${bh * k}px`, perspective: `${(900 / Math.min(372 / bw, 613 / bh)) * k}px` });   // crop.js EYE / its stage fit, in these pixels
  Object.assign(pic.style, { width: `${uw * k}px`, height: `${uh * k}px`, marginLeft: `${(-uw * k) / 2}px`, marginTop: `${(-uh * k) / 2}px`,
    transform: `rotateX(${(c.vertical * 0.18).toFixed(3)}deg) rotateY(${(-c.horizontal * 0.18).toFixed(3)}deg) rotate(${c.quarter * 90 + c.angle}deg) scale(${((c.flipH ? -1 : 1) * f.mag * ka).toFixed(5)}, ${((c.flipV ? -1 : 1) * (f.mag / ka)).toFixed(5)})` });
  // the frame: under the finger it is there at once, a shape chosen or taken back it glides to
  const to = [bx + rect.x * k, by + rect.y * k, rect.w * k, rect.h * k], now = [bx, by, bw, bh, k].map((v) => v.toFixed(2)).join(), glides = stand === now && !drag && !cpinch;
  stand = now;
  to.forEach((v, i) => (glides ? F[i].to(v) : F[i].set(v)));
  const held = !!drag?.moved && !drag.line;
  frameEl.classList.toggle('held', held); svg.classList.toggle('held', held || tools.turning);
  if (held) { const [w, hh] = outSize(c, uw, uh, deps.engine.cell()); /** @type {HTMLElement} */ (frameEl.firstChild).textContent = `${w.toLocaleString('en-US')} × ${hh.toLocaleString('en-US')}`; }
  const ends = [...tools.lines, ...(drag?.line ? [drag.line] : [])];
  svg.children[2].setAttribute('d', ends.map((ln) => `M${ln[0][0]} ${ln[0][1]}L${ln[1][0]} ${ln[1][1]}`).join('') || 'M0 0');
  root.dataset.room = tools.room;
  root.dataset.tool = tools.line || 'frame';
}

/** A point of the overlay (its own pixels) as the upright picture's pixels, through the crop as now laid out. @param {number} x @param {number} y */
function toPicture(x, y) { return through(L.f.h, (x - L.bx) / L.k, (y - L.by) / L.k); }
let drag = /** @type {any} */ (null);
const cmid = () => { const [a, b = a] = [...cpts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
/** @param {PointerEvent} e */
function down(e) {
  e.stopPropagation();
  if (!root || !L) return;
  const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  cpts.set(e.pointerId, { x, y });
  try { root.setPointerCapture?.(e.pointerId); } catch { /* synthetic or detached */ }
  if (cpts.size >= 2) {
    if (drag?.moved && !drag.line) deps.doc()?.open.drop?.(drag.g);   // (a pinch that began with one finger on the frame leaves it where it was)
    drag = null; still();
    const m = cmid();
    cpinch = { x: m.x, y: m.y, d: m.d, z: cz, tx: ctx, ty: cty };
    draw();
    return;
  }
  if (drag) return;
  if (tools.line) { drag = { id: e.pointerId, line: [[x, y], [x, y]] }; return; }
  const fx = L.bx + L.rect.x * L.k, fy = L.by + L.rect.y * L.k, fw = L.rect.w * L.k, fh = L.rect.h * L.k, near = Math.min(30, Math.max(16, Math.min(fw, fh) / 3));
  const hx = Math.abs(x - fx) < near ? 0 : Math.abs(x - fx - fw) < near ? 1 : x > fx && x < fx + fw ? 0.5 : -1;
  const hy = Math.abs(y - fy) < near ? 0 : Math.abs(y - fy - fh) < near ? 1 : y > fy && y < fy + fh ? 0.5 : -1;
  if (hx < 0 || hy < 0) {
    if (e.timeStamp - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 36) { lastTap.t = 0; twoTaps(x, y); }
    else lastTap = { t: e.timeStamp, x, y };
    return;
  }
  drag = { id: e.pointerId, x, y, hx, hy, r0: { ...L.rect }, rect: null, moved: false, g: `crop:${Date.now()}` };
}
/** @param {PointerEvent} e */
function mv(e) {
  e.stopPropagation();
  if (!root || !L || !cpts.has(e.pointerId)) return;
  const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  cpts.set(e.pointerId, { x, y });
  if (cpinch && cpts.size >= 2) {
    const m = cmid(), W = root.clientWidth, H = root.clientHeight;
    const nz = Math.max(1, Math.min(4, (cpinch.z * m.d) / cpinch.d));
    const scaleRatio = nz / cpinch.z;
    const px = cpinch.x - W / 2 - cpinch.tx, py = cpinch.y - H / 2 - cpinch.ty;
    cz = nz;
    ctx = m.x - W / 2 - px * scaleRatio;
    cty = m.y - H / 2 - py * scaleRatio;
    clampCropView(W, H);
    draw();
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.line) { drag.line[1] = [x, y]; draw(); return; }
  if (!drag.moved) { if (Math.hypot(x - drag.x, y - drag.y) < 5) return; drag.moved = true; drag.x = x; drag.y = y; return; }   // (counted from here: nothing jumps, and a tap changes nothing)
  const dx = (x - drag.x) / L.k, dy = (y - drag.y) / L.k, c = L.c, ratio = view.cropLocked === false ? null : ratioOf(c.aspect || 'Original', !!c.portrait, L.bw, L.bh);
  drag.rect = drag.hx === 0.5 && drag.hy === 0.5 ? moveRect(drag.r0, dx, dy, L.bw, L.bh) : resize(drag.r0, drag.hx, drag.hy, dx, dy, ratio, L.bw, L.bh, Math.min(L.bw, L.bh) * 0.05);
  setGeo({ ...c, rect: shares(drag.rect, L.bw, L.bh) }, drag.hx === 0.5 && drag.hy === 0.5 ? 'moved' : 'resized', drag.g);
  draw();
}
/** @param {PointerEvent} e */
function up(e) {
  if (e.type === 'lostpointercapture' && e.target !== root) return;
  e.stopPropagation();
  cpts.delete(e.pointerId);
  if (cpinch) {
    if (cpts.size < 2) cpinch = null;
    draw();
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const was = drag; drag = null;
  if (was.line && e.type === 'pointerup' && Math.hypot(was.line[1][0] - was.line[0][0], was.line[1][1] - was.line[0][1]) > 12) {
    const c = geo();
    if (tools.line === 'horizon') { setGeo({ ...c, angle: horizon(was.line[0], was.line[1], c.angle) }, 'levelled by a line'); tools.line = ''; tools.onDone(); }
    else if (tools.line === 'guided') {
      tools.lines.push(was.line);
      if (tools.lines.length >= 2) {
        const r = guided(tools.lines.map((ln) => ln.map((p) => toPicture(p[0], p[1]))), c, L.uw, L.uh);
        setGeo(r.crop, `guided upright (Vertical ${Math.round(r.crop.vertical)})`);
        tools.line = ''; tools.lines = []; tools.onDone();
      }
    }
  } else if (!was.line && !was.moved && e.type === 'pointerup') {
    if (e.timeStamp - lastTap.t < 320 && Math.hypot(was.x - lastTap.x, was.y - lastTap.y) < 36) { lastTap.t = 0; twoTaps(was.x, was.y); return; }
    lastTap = { t: e.timeStamp, x: was.x, y: was.y };
  }
  draw();
}
