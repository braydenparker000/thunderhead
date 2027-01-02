// @ts-check
// Compare, a mode of the editor (docs/design/EDITOR-ARCHITECTURE.md §3.3, §3.5, §4.7): over the same photo area, with no
// page of its own and no jump. A and B are any two of: the original (as shot), the current edit, a variant, a snapshot, a
// history step, a kept version, another photo (for matching). Layouts: split with a draggable divider (vertical or
// horizontal; double-tap it to centre it), side by side (stacked in portrait), and hold-to-flip (one picture; a long press
// shows A). Zoom and pan are one for both, in shares of each picture and per cent of its own pixels, and 100 % works:
// each side is drawn by the same full-size path (pane.js), both held at the full detail (Starfish's view is let go: one
// extra view at most, released on leave), so the badge names one stage for both. Editing in compare changes B (the
// current edit) live; A stays. "Copy settings from A" puts A's edit on the current one, one step Undo takes back.
//
// A route (the router's `mode: 'compare'`, Back leaves it), or, without the new frame, a mode of the viewer alone.
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h, icon } from '../shell/dom.js';
import { pane } from './pane.js';
import { setOther, redraw } from './badge.js';
import { histogram as histOf, heights } from './scope-math.js';
import { pop } from '../motion/motion.js';

export { pane };
/** @typedef {import('./deps.js').Source} Source */
/** @typedef {'split-v' | 'split-h' | 'side' | 'flip'} Layout */
/** @typedef {{ a: Source, b: Source, layout: Layout }} Spec */

/** @typedef {{ root: HTMLElement, slot: HTMLElement, layer: HTMLElement, chrome: HTMLElement, view: () => M.View, measure: () => any, options: () => void }} Ctx */
let ctx = /** @type {Ctx | null} */ (null);
let spec = /** @type {Spec | null} */ (null), A = /** @type {ReturnType<typeof pane> | null} */ (null), B = /** @type {ReturnType<typeof pane> | null} */ (null);
let bar = /** @type {HTMLElement | null} */ (null), divider = /** @type {HTMLElement | null} */ (null), local = false, at = 0.5, flipped = false, blind = false, diff = false, hists = false;
let shownA = /** @type {Source | null} */ (null), shownB = /** @type {Source | null} */ (null);
let offs = /** @type {(() => void)[]} */ ([]);
const LAYOUTS = /** @type {[Layout, string, string][]} */ ([['split-v', 'Split', 'split-v'], ['split-h', 'Split across', 'split-h'], ['side', 'Side by side', 'beside'], ['flip', 'Hold to flip', 'circle-half']]);

/** Where compare's keys go instead of over the photo (the editor's sheet on a phone): given the bar as compare opens, null as it ends. */
let keysTo = /** @type {null | ((el: HTMLElement | null) => boolean | void)} */ (null);
/** @param {(el: HTMLElement | null) => boolean | void} fn true: it took them @returns {() => void} */
export const hostKeys = (fn) => { keysTo = fn; return () => { if (keysTo === fn) keysTo = null; }; };
/** The viewer hands over its parts once mounted. @param {Ctx} c */
export function init(c) { ctx = c; }
/** Whether compare is on. */
export const active = () => !!spec;
/** (Survey draws over the whole editor, never in the viewer's window.) */
export const surveying = () => false;

const norm = (/** @type {any} */ s) => (!s ? { kind: 'current', id: 'current', name: 'Current' } : s.kind === 'variant' && (s.id === 'current' || !s.id) ? { kind: 'current', id: 'current', name: 'Current' } : s);
const nameOf = (/** @type {Source} */ s) => s.name || deps.sources().find((x) => x.kind === s.kind && x.id === s.id)?.name || (s.kind === 'original' ? 'Original' : s.kind === 'current' ? 'Current' : s.id);

/** The router's place changed: compare entered, changed or left. @param {any} r */
export function route(r) {
  if (r?.screen === 'editor' && r.mode === 'compare') { local = false; void enter({ a: norm(r.compare?.a || { kind: 'original', id: 'original' }), b: norm(r.compare?.b), layout: r.compare?.layout || 'split-v' }); }
  else if (spec && !local) leave();
}
/** Enters compare (the top bar's key, the menu, Y): a route with the new frame, else the viewer's own mode. */
export function toggle() {
  if (spec) { if (local) leave(); else deps.back(); return; }
  const want = { a: { kind: 'original', id: 'original', name: 'Original' }, b: { kind: 'current', id: 'current', name: 'Current' }, layout: /** @type {Layout} */ (deps.setting('viewer.compareLayout', 'split-v')) };
  const r = deps.route();
  if (r && r.screen === 'editor') { deps.go({ ...r, mode: 'compare', compare: { a: want.a, b: { kind: 'variant', id: 'current' }, layout: want.layout } }); return; }
  local = true; void enter(/** @type {Spec} */ (want));
}

/** @param {Spec} s */
async function enter(s) {
  if (!ctx) return;
  const first = !spec;
  spec = { a: { ...s.a, name: nameOf(s.a) }, b: { ...s.b, name: nameOf(s.b) }, layout: s.layout };
  if (first) {
    ctx.root.dataset.mode = 'compare';
    deps.Z.dropFine();   // both sides at the full detail: Starfish's memory goes to the other side
    ctx.options();
    A = pane(ctx.root, 'a'); B = pane(ctx.root, 'b');
    for (const p of [A, B]) offs.push(p.onStage(redraw));
    setOther(() => { const a = spec && !flipped && spec.layout === 'flip' ? null : A?.stage() || null, b = B?.stage() || null; return a && b ? (a.stage < b.stage ? a : b) : a || b; });
    buildBar(); buildDivider();
    // another photo opened leaves compare; an edit of the photo redraws a side that shows the current edit (A stays)
    const photoId = deps.photo()?.id;
    let stamp = deps.S.stamp();
    const onPhoto = () => {
      const now = deps.photo();
      if (!now || now.id !== photoId) { if (local) leave(); else deps.back(); return; }
      if (deps.S.stamp() !== stamp && !deps.S.drafting()) { stamp = deps.S.stamp(); if ((shownA || spec?.a)?.kind === 'current') A?.again(); }
    };
    deps.S.events.addEventListener('change', onPhoto); offs.push(() => deps.S.events.removeEventListener('change', onPhoto));
  }
  await setSides();
  layout();
  moved();
}
/** Puts each side's source on its pane: B is the photo itself when it is the current edit (live as you edit). */
async function setSides() {
  if (!spec || !A || !B) return;
  const [a, b] = blind && Math.random() < 0.5 ? [spec.b, spec.a] : [spec.a, spec.b];
  shownA = a; shownB = b;
  const sa = deps.stateOf(a), sb = deps.stateOf(b);
  await A.set(a, sa);
  if (b.kind === 'current') B.show(false); else await B.set(b, sb);
  // (the edit beside the photo as it was: Before and After, as anyone says it; any other two by their names)
  const plain = a.kind === 'original' && b.kind === 'current', na = blind ? 'A' : plain ? 'Before' : a.name, nb = blind ? 'B' : plain ? 'After' : b.name;
  A.label(na); B.label(nb);
  ctx?.root.style.setProperty('--vw-b-label', JSON.stringify(nb));
  if (bar) drawBar();
}

let savedLayout = '';
/** Lays the sides out for the layout: the split's clip and divider, side by side's halves, flip's one picture. */
function layout() {
  if (!spec || !ctx || !A || !B) return;
  const L = spec.layout, root = ctx.root, portrait = root.clientHeight > root.clientWidth;
  root.dataset.layout = L === 'side' ? (portrait ? 'side-v' : 'side-h') : L;
  A.show(L !== 'flip' || flipped); B.show((shownB || spec.b).kind !== 'current');
  if (L === 'split-v') A.clip(`inset(0 ${((1 - at) * 100).toFixed(3)}% 0 0)`);
  else if (L === 'split-h') A.clip(`inset(0 0 ${((1 - at) * 100).toFixed(3)}% 0)`);
  else A.clip('');
  if (divider) { divider.hidden = !L.startsWith('split'); divider.dataset.dir = L === 'split-h' ? 'h' : 'v'; divider.style.transform = ''; divider.style.left = L === 'split-h' ? '0' : `${at * 100}%`; divider.style.top = L === 'split-h' ? `${at * 100}%` : '0'; }
  nearer();
  if (L !== savedLayout) { savedLayout = L; deps.setSetting('viewer.compareLayout', L); }
  requestAnimationFrame(() => { ctx?.measure(); moved(); });
}
/** Every move of the zoom: each side follows, by transform alone. */
export function moved() {
  if (!spec || !ctx) return;
  const v = ctx.view(); A?.sync(v); B?.sync(v); edges(ctx.root, v);
}
/** The shown picture's own edges, from the window's: what stands on the photo (names, the divider's line) keeps to them. @param {HTMLElement} root @param {M.View} v */
export function edges(root, v) {
  const l = v.f.ox + v.tx, t = v.f.oy + v.ty, px = (/** @type {number} */ n) => `${Math.max(0, n).toFixed(1)}px`;
  root.style.setProperty('--pl', px(l)); root.style.setProperty('--pt', px(t)); root.style.setProperty('--pr', px(v.f.W - l - v.f.w * v.z)); root.style.setProperty('--pb', px(v.f.H - t - v.f.h * v.z));
}
/** A name goes as the divider comes near it. */
const nearer = () => { if (ctx) ctx.root.dataset.side = !spec?.layout.startsWith('split') ? '' : at < 0.2 ? 'b' : at > 0.82 ? 'a' : ''; };
/** Hold-to-flip (and the long press in flip): A while held. True when compare took the press. @param {boolean} on */
export function hold(on) { if (!spec || spec.layout !== 'flip') return false; flipped = on; A?.show(on); redraw(); return true; }

/** Leaves compare: the sides and the extra view go, the photo is the editor's again. @param {boolean} [quiet] */
export function leave(quiet = false) {
  if (!spec) return;
  spec = null; shownA = shownB = null; local = false; flipped = false; blind = false; diff = false; hists = false; savedLayout = '';
  for (const f of offs) f(); offs = [];
  closeMenu?.(); closeMenu = null;
  const held = !!bar?.classList.contains('in-room');
  A?.remove(); B?.remove(); A = B = null; bar?.remove(); divider?.remove(); bar = divider = null; menuEl?.remove(); menuEl = null;
  ctx?.root.querySelectorAll('.vw-cmp-hist').forEach((e) => e.remove());
  setOther(null); deps.releaseExtra();
  if (ctx) { ctx.root.classList.remove('vw-diff'); ctx.root.dataset.mode = 'edit'; delete ctx.root.dataset.layout; ctx.root.style.removeProperty('--vw-b-label'); if (!quiet) ctx.options(); }
  redraw();
  if (held) keysTo?.(null);
}

/** Changes the sources or the layout: the router's place is patched (it is not a new place), or the mode's own. @param {Partial<Spec>} patch */
function change(patch) {
  if (!spec) return;
  const next = { ...spec, ...patch };
  if (!local && deps.route()) deps.replace({ compare: { a: next.a, b: next.b.kind === 'current' ? { kind: 'variant', id: 'current' } : next.b, layout: next.layout } });
  else void enter(next);
}

// ---- the bar: A and B, swap, layout, more; Done --------------------------------------------------------------------------
function buildBar() {
  if (!ctx) return;
  bar = h('div', { class: 'vw-cmp-bar', role: 'toolbar', 'aria-label': 'Compare' });
  if (keysTo?.(bar)) bar.classList.add('in-room'); else ctx.chrome.append(bar);
  drawBar();
}
function drawBar() {
  if (!bar || !spec) return;
  const side = (/** @type {'a' | 'b'} */ k) => {
    const s = /** @type {Spec} */ (spec)[k], b = h('button', { type: 'button', class: `vw-cmp-src vw-cmp-${k}`, 'aria-haspopup': 'menu', 'aria-label': `${k.toUpperCase()}: ${s.name}. Choose` }, h('b', {}, k.toUpperCase()), h('span', {}, blind ? '?' : s.name), icon('caret-down', 14));
    b.addEventListener('click', () => pick(k, b));
    return b;
  };
  const key = (/** @type {string} */ label, /** @type {string} */ ic, /** @type {(e?: Event) => void} */ run, pressed = /** @type {boolean | undefined} */ (undefined)) => {
    const b = h('button', { type: 'button', class: 'vw-cmp-key', 'aria-label': label, title: label, ...(pressed !== undefined ? { 'aria-pressed': String(pressed) } : {}) }, icon(ic, 20));
    b.addEventListener('click', run); return b;
  };
  const L = spec.layout, now = LAYOUTS.find((x) => x[0] === L) || LAYOUTS[0];
  const done = h('button', { type: 'button', class: 'vw-cmp-done' }, 'Done');
  done.addEventListener('click', () => { if (local) leave(); else deps.back(); });
  const flipKey = L === 'flip' ? h('button', { type: 'button', class: 'vw-cmp-hold', 'aria-label': 'Hold to show A' }, 'Hold for A') : null;
  if (flipKey) { flipKey.addEventListener('pointerdown', (e) => { e.stopPropagation(); try { flipKey.setPointerCapture(e.pointerId); } catch { /* fine */ } hold(true); }); for (const t of ['pointerup', 'pointercancel']) flipKey.addEventListener(t, () => hold(false)); flipKey.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(!flipped); } }); }
  bar.replaceChildren(
    side('a'),
    key('Swap A and B', 'flip-horizontal', () => change({ a: /** @type {Spec} */ (spec).b, b: /** @type {Spec} */ (spec).a })),
    side('b'),
    h('span', { class: 'vw-cmp-gap' }),
    ...(flipKey ? [flipKey] : []),
    key(`Layout: ${now[1]}`, now[2], (/** @type {Event | undefined} */ e) => layoutMenu(/** @type {HTMLElement} */ (/** @type {any} */ (e)?.currentTarget || bar))),
    key('More', 'dots-three', () => moreMenu()),
    done);
}
let menuEl = /** @type {HTMLElement | null} */ (null), closeMenu = /** @type {(() => void) | null} */ (null);
/** A small menu over the bar. @param {HTMLElement} near @param {[string, () => void, boolean?][]} rows @param {string} label */
function menu(near, rows, label) {
  closeMenu?.();
  const m = h('div', { class: 'vw-menu vw-cmp-menu', role: 'menu', 'aria-label': label });
  let closed = false;
  const away = (/** @type {Event} */ e) => { if (!m.contains(/** @type {Node} */ (e.target))) shutMenu(); };
  const shutMenu = () => {
    if (closed) return;
    closed = true;
    m.remove();
    if (menuEl === m) menuEl = null;
    if (closeMenu === shutMenu) closeMenu = null;
    removeEventListener('pointerdown', away, { capture: true });
  };
  closeMenu = shutMenu;
  for (const [text, run, on] of rows) { const b = h('button', { type: 'button', role: on === undefined ? 'menuitem' : 'menuitemradio', class: 'vw-menu-row', ...(on !== undefined ? { 'aria-checked': String(on) } : {}) }, text); b.addEventListener('click', () => { shutMenu(); run(); }); m.append(b); }
  ctx?.chrome.append(m); menuEl = m; pop(m);
  const r = near.getBoundingClientRect(), pr = /** @type {NonNullable<typeof ctx>} */ (ctx).chrome.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(pr.width - 248, r.left - pr.left))}px`;
  requestAnimationFrame(() => /** @type {HTMLElement | null} */ (m.firstChild)?.focus());
  setTimeout(() => { if (!closed && m.isConnected) addEventListener('pointerdown', away, { capture: true }); }, 0);
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shutMenu(); near.focus(); } });
}
/** The sources to choose from for A or B, grouped as the picker lists them. @param {'a' | 'b'} k @param {HTMLElement} near */
function pick(k, near) {
  const all = deps.sources(), cur = /** @type {Spec} */ (spec)[k], group = { original: '', current: '', variant: 'Variant · ', snapshot: 'Snapshot · ', step: '', version: 'Version · ', photo: 'Photo · ' };
  menu(near, all.map((s) => [`${group[s.kind] || ''}${s.name}`, () => change({ [k]: s }), s.kind === cur.kind && s.id === cur.id]), k === 'a' ? 'Show as A' : 'Show as B');
}
/** @param {HTMLElement} near */
function layoutMenu(near) { menu(near, LAYOUTS.map(([id, name]) => [name, () => change({ layout: id }), spec?.layout === id]), 'Layout'); }
function moreMenu() {
  if (!spec || !bar) return;
  const src = spec.a.kind === 'current' ? spec.b : spec.a, st = deps.stateOf(src);
  /** @type {[string, () => void, boolean?][]} */
  const rows = [];
  if (src.kind !== 'photo' && src.kind !== 'current' && st) rows.push([`Copy settings from ${src === spec.a ? 'A' : 'B'}`, () => { deps.copySettings(st, src.name); }]);
  rows.push(['Histograms', () => { hists = !hists; drawHists(); }, hists]);
  if (deps.setting('diag.methods', false)) {
    rows.push(['Difference', () => { diff = !diff; drawDiff(); }, diff]);
    rows.push(['Blind', () => { blind = !blind; void setSides(); }, blind]);
  }
  menu(/** @type {HTMLElement} */ (bar.lastElementChild?.previousElementSibling || bar), rows, 'More');
}

// ---- the divider: 44 px to grab, a 1 px line; drag moves it, a double tap centres it, a second finger zooms the photo instead -----------------------------------
function buildDivider() {
  if (!ctx) return;
  divider = h('div', { class: 'vw-divider', role: 'slider', tabindex: '0', 'aria-label': 'Divider between A and B', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { class: 'vw-divider-line' }), h('span', { class: 'vw-divider-grip' }, icon('arrows-left-right', 18)));
  ctx.layer.after(divider);
  let g = /** @type {null | { id: number, r: DOMRect, x: number, y: number, at: number, moved: boolean }} */ (null), tapT = 0;
  divider.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (g || !e.isPrimary) return;
    if (e.timeStamp - tapT < 320) { at = 0.5; layout(); tapT = 0; return; }
    tapT = e.timeStamp;
    g = { id: e.pointerId, r: /** @type {NonNullable<typeof ctx>} */ (ctx).root.getBoundingClientRect(), x: e.clientX, y: e.clientY, at, moved: false };   // (measured once, at the start)
    try { divider?.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  divider.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id || !spec) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
    g.moved = true; tapT = 0;
    at = Math.max(0.02, Math.min(0.98, g.at + (spec.layout === 'split-h' ? (e.clientY - g.y) / g.r.height : (e.clientX - g.x) / g.r.width)));   // (by the finger's travel: the line does not jump to it)
    layout();
  });
  const up = (/** @type {PointerEvent} */ e) => { if (g && e.pointerId === g.id) { g = null; divider?.setAttribute('aria-valuenow', String(Math.round(at * 100))); } };
  divider.addEventListener('pointerup', up); divider.addEventListener('pointercancel', up);
  const second = (/** @type {PointerEvent} */ e) => { if (!divider?.isConnected) { removeEventListener('pointerdown', second, true); return; } if (g && e.pointerId !== g.id) { at = g.at; g = null; layout(); } };   // (the two fingers are the zoom's, app/zoom.js)
  addEventListener('pointerdown', second, { capture: true, passive: true });
  divider.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -0.05, ArrowUp: -0.05, ArrowRight: 0.05, ArrowDown: 0.05 }[e.key];
    if (d) { e.preventDefault(); at = Math.max(0.02, Math.min(0.98, at + d)); layout(); divider?.setAttribute('aria-valuenow', String(Math.round(at * 100))); }
    if (e.key === 'Home') { e.preventDefault(); at = 0.5; layout(); }
  });
}

// ---- per side: a small histogram; the methods' Difference ------------------------------------------------------------------
async function drawHists() {
  if (!ctx) return;
  ctx.root.querySelectorAll('.vw-cmp-hist').forEach((e) => e.remove());
  if (!hists || !spec) return;
  for (const [p, which] of /** @type {[ReturnType<typeof pane> | null, string][]} */ ([[A, 'a'], [B, 'b']])) {
    const im = p && !p.el.hidden ? p.pixels() : which === 'b' ? deps.fittedPixels() : null;
    if (!im) continue;
    const c = h('canvas', { class: `vw-cmp-hist vw-cmp-hist-${which}`, width: '128', height: '40', 'aria-hidden': 'true' }), g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
    const hs = histOf(im, Math.max(1, Math.floor(Math.min(im.width, im.height) / 200)));
    g.globalCompositeOperation = 'lighter';
    for (const [bins, col] of /** @type {[Uint32Array, string][]} */ ([[hs.r, '#e8202a'], [hs.g, '#3fae5a'], [hs.b, '#3d7be0']])) {
      const y = heights(bins, false); g.fillStyle = col; g.beginPath(); g.moveTo(0, 40);
      for (let i = 0; i < 256; i++) g.lineTo(i / 2, 40 - y[i] * 38); g.lineTo(128, 40); g.fill();
    }
    ctx.chrome.append(c);
  }
}
async function drawDiff() {
  if (!ctx || !A) return;
  ctx.root.classList.toggle('vw-diff', diff);
  A.el.classList.toggle('vw-pane-diff', diff);   // the side laid over B with `difference`: equal pixels go black
}
/** The panes, for tests and verify. */
export const panes = () => ({ a: A, b: B, spec });
