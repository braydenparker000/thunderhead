// @ts-check
// The scopes (docs/design/EDITOR-ARCHITECTURE.md §4.10): histogram (R, G, B overlaid and luma; linear or log), waveform
// (luma) and RGB parade, and a vectorscope, drawn from the pixels the screen shows: the fitted frame (session.js
// `pixels`, the engine's own readback) fitted, or the full-size region the window shows when zoomed (deps.js
// `altRegion`, the same path as the 100 % view). They are read at a throttled rate, never while a finger is down: what
// moved meanwhile is read once the last finger lifts. One small panel over the photo (drag its header to move it, its
// place kept), and `attach(el, kind)` for a tool's sheet (the curves' background, the colour editor).
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h } from '../shell/dom.js';
import { histogram, heights, waveform, vectorscope } from './scope-math.js';

/** @typedef {'rgb' | 'luma' | 'waveform' | 'parade' | 'vector'} Kind */
/** @typedef {{ im: ImageData, at: 'fit' | 'region', X: number, Y: number, scale: number }} Source the pixels shown, and where they lie (a region's sensor rectangle; the fitted frame's sensor pixels a pixel) */

// ---- the pixels shown, read at rest ----------------------------------------------------------------------------------
let src = /** @type {Source | null} */ (null), want = 0, busy = false, again = false, timer = 0, reads = 0;
const heard = /** @type {Set<() => void>} */ (new Set());
/** The pixels last read, or null. */ export const source = () => src;
/** How many times pixels were read (tests: none while a finger is down). */ export const readCount = () => reads;
/** Hears each new read; returns what stops it. @param {() => void} fn */
export const onSource = (fn) => { heard.add(fn); return () => heard.delete(fn); };
/** Someone wants the pixels (an aid, a scope): returns what says it no longer does. */
export function need() { want++; stale(); return () => { want = Math.max(0, want - 1); }; }
/** What is shown changed (a move, an edit): read again once things rest. */
export function stale() {
  if (!want) return;
  clearTimeout(timer);
  timer = window.setTimeout(read, 280);
}
let lifted = false;
async function read() {
  if (!want) return;
  if (deps.fingers() > 0 || deps.S?.drafting?.()) { if (!lifted) { lifted = true; deps.onLift(() => { lifted = false; stale(); }); } return; }   // never while a finger is down: on lift
  if (busy) { again = true; return; }
  busy = true;
  try {
    const v = /** @type {M.View} */ (deps.Z.state()), p = M.percent(v);
    let got = /** @type {Source | null} */ (null);
    if (p >= 0.37 && v.z > 1.02 && deps.photo()?.whole) {
      const r = M.region(v), w = Math.min(r.w, 2600), hh = Math.min(r.h, 2600);
      const x = await deps.altRegion(null, r.X + (r.w - w) / 2, r.Y + (r.h - hh) / 2, w, hh, () => deps.fingers() > 0);
      if (x) got = { im: x.im, at: 'region', X: x.X, Y: x.Y, scale: 1 };
    }
    if (!got && deps.photo()) {
      const im = await deps.S.pixels();
      if (im) got = { im, at: 'fit', X: 0, Y: 0, scale: v.f.fw / im.width };
    }
    if (got) { src = got; reads++; for (const f of heard) { try { f(); } catch (e) { console.error('scope', e); } } }
  } finally { busy = false; if (again) { again = false; stale(); } }
}

// ---- drawing ---------------------------------------------------------------------------------------------------------
const INK = { r: 'rgba(232,48,48,0.85)', g: 'rgba(63,190,90,0.85)', b: 'rgba(61,123,224,0.9)', l: 'rgba(236,239,244,0.85)' };
/** Draws a scope of `im` on `c` (its own pixel size). @param {HTMLCanvasElement} c @param {ImageData} im @param {Kind} kind @param {boolean} [log] */
export function draw(c, im, kind, log = false) {
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')), W = c.width, H = c.height, step = Math.max(1, Math.floor(Math.sqrt((im.width * im.height) / 160000)));
  g.clearRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(Math.round((W * i) / 4) + 0.5, 0); g.lineTo(Math.round((W * i) / 4) + 0.5, H); g.stroke(); }
  if (kind === 'rgb' || kind === 'luma') {
    const hs = histogram(im, step);
    const area = (/** @type {Float32Array} */ y, /** @type {string} */ col) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, H); for (let i = 0; i < 256; i++) g.lineTo((i / 255) * W, H - y[i] * (H - 2)); g.lineTo(W, H); g.closePath(); g.fill(); };
    if (kind === 'luma') area(heights(hs.l, log), INK.l);
    else { g.globalCompositeOperation = 'lighter'; area(heights(hs.r, log), INK.r); area(heights(hs.g, log), INK.g); area(heights(hs.b, log), INK.b); g.globalCompositeOperation = 'source-over'; }
    return hs;
  }
  if (kind === 'vector') {
    const S = Math.min(W, H), v = vectorscope(im, S, step), out = g.createImageData(S, S);
    let most = 1; for (const n of v) most = Math.max(most, n);
    for (let i = 0; i < v.length; i++) if (v[i]) { const a = Math.min(255, 60 + (Math.log1p(v[i]) / Math.log1p(most)) * 195); out.data.set([200, 230, 210, a], i * 4); }
    const o = new OffscreenCanvas(S, S); /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d')).putImageData(out, 0, 0);
    g.drawImage(o, (W - S) / 2, (H - S) / 2);
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(W / 2, H / 2, S / 2 - 1, 0, Math.PI * 2); g.moveTo(W / 2 - S / 2, H / 2); g.lineTo(W / 2 + S / 2, H / 2); g.moveTo(W / 2, H / 2 - S / 2); g.lineTo(W / 2, H / 2 + S / 2); g.stroke();
    return v;
  }
  const parade = kind === 'parade', cols = Math.max(48, Math.min(W, 384)), wf = waveform(im, cols, parade, step), out = g.createImageData(cols, 256);
  const per = parade ? Math.floor(cols / 3) : cols, rows = im.height / step;
  for (let y = 0; y < 256; y++) for (let x = 0; x < cols; x++) {
    const n = wf[y * cols + x]; if (!n) continue;
    const a = Math.min(255, 40 + (n / Math.max(1, rows / 64)) * 215), k = parade ? Math.min(2, Math.floor(x / per)) : -1;
    out.data.set(k === 0 ? [240, 70, 70, a] : k === 1 ? [80, 210, 110, a] : k === 2 ? [90, 140, 240, a] : [225, 232, 238, a], (y * cols + x) * 4);
  }
  const o = new OffscreenCanvas(cols, 256); /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d')).putImageData(out, 0, 0);
  g.imageSmoothingEnabled = true; g.drawImage(o, 0, 0, W, H);
  return wf;
}

/** A scope kept up to date in `el` (a tool's sheet): a canvas filling it, drawn at each new read. Returns what takes it
 * away. @param {HTMLElement} el @param {Kind} kind @param {{ log?: boolean }} [o] */
export function attach(el, kind, o = {}) {
  const c = h('canvas', { class: 'vw-scope-canvas', 'aria-label': kind === 'rgb' || kind === 'luma' ? 'Histogram' : kind === 'vector' ? 'Vectorscope' : 'Waveform', role: 'img' });
  el.append(c);
  const size = () => { const r = el.getBoundingClientRect(); c.width = Math.max(64, Math.round(r.width * devicePixelRatio)); c.height = Math.max(32, Math.round(r.height * devicePixelRatio)); };
  const paint = () => { const s = source(); if (s && c.isConnected) draw(c, s.im, kind, !!o.log); };
  const ro = new ResizeObserver(() => { size(); paint(); }); ro.observe(el);
  const off = onSource(paint), gone = need();
  paint();
  return () => { ro.disconnect(); off(); gone(); c.remove(); };
}

// ---- the panel over the photo -----------------------------------------------------------------------------------------
const KINDS = /** @type {[Kind, string][]} */ ([['rgb', 'RGB'], ['luma', 'Luma'], ['waveform', 'Wave'], ['parade', 'Parade'], ['vector', 'Vector']]);
/** The scope panel in `parent`: `kind` and `log` as remembered; `changed(kind, log)` keeps the choice. Draggable by its head.
 * @param {HTMLElement} parent @param {{ kind: Kind, log: boolean, at: [number, number] | null, changed: (kind: Kind, log: boolean, at: [number, number] | null) => void }} o */
export function panel(parent, o) {
  let kind = o.kind, log = o.log, at = o.at;
  const c = h('canvas', { class: 'vw-scope-canvas', width: '512', height: '192', role: 'img', 'aria-label': 'Histogram' });
  const tabs = h('div', { class: 'vw-scope-tabs', role: 'tablist', 'aria-label': 'Scope' });
  const logKey = h('button', { type: 'button', class: 'vw-scope-log', 'aria-pressed': String(log), title: 'Log scale' }, 'log');
  const head = h('div', { class: 'vw-scope-head' }, tabs, logKey);
  const el = h('div', { class: 'vw-scope', role: 'group', 'aria-label': 'Scopes' }, head, c);
  parent.append(el);
  const drawTabs = () => {
    tabs.replaceChildren(...KINDS.map(([k, name]) => { const b = h('button', { type: 'button', role: 'tab', class: 'vw-scope-tab', 'aria-selected': String(k === kind) }, name); b.addEventListener('click', () => { kind = k; drawTabs(); paint(); keep(); }); return b; }));
    logKey.hidden = kind !== 'rgb' && kind !== 'luma';
    c.setAttribute('aria-label', kind === 'vector' ? 'Vectorscope' : kind === 'waveform' || kind === 'parade' ? 'Waveform' : 'Histogram');
  };
  const keep = () => o.changed(kind, log, at);
  logKey.addEventListener('click', () => { log = !log; logKey.setAttribute('aria-pressed', String(log)); paint(); keep(); });
  const paint = () => { const s = source(); if (s) draw(c, s.im, kind, log); else { const g = c.getContext('2d'); g?.clearRect(0, 0, c.width, c.height); } };
  const place = () => { el.style.transform = at ? `translate(${at[0]}px, ${at[1]}px)` : ''; };
  // drag by the head: the panel moves by transform, measured once at the start
  let g = /** @type {null | { id: number, x: number, y: number, a: [number, number], lim: DOMRect, me: DOMRect }} */ (null);
  head.addEventListener('pointerdown', (e) => { if (/** @type {HTMLElement} */ (e.target).closest('button')) return; e.stopPropagation(); g = { id: e.pointerId, x: e.clientX, y: e.clientY, a: at || [0, 0], lim: parent.getBoundingClientRect(), me: el.getBoundingClientRect() }; try { head.setPointerCapture(e.pointerId); } catch { /* fine */ } });
  head.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return; e.stopPropagation();
    const dx = Math.max(g.lim.left - g.me.left, Math.min(g.lim.right - g.me.right, e.clientX - g.x)), dy = Math.max(g.lim.top - g.me.top, Math.min(g.lim.bottom - g.me.bottom, e.clientY - g.y));
    at = [g.a[0] + dx, g.a[1] + dy]; place();
  });
  const up = (/** @type {PointerEvent} */ e) => { if (g && e.pointerId === g.id) { g = null; keep(); } };
  head.addEventListener('pointerup', up); head.addEventListener('pointercancel', up);
  el.addEventListener('pointerdown', (e) => e.stopPropagation());   // (the photo under it does not pan)
  const off = onSource(paint), gone = need();
  drawTabs(); place(); paint();
  return { el, remove: () => { off(); gone(); el.remove(); } };
}
