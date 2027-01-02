// @ts-check
// The viewer (docs/design/EDITOR-ARCHITECTURE.md §1.8 P5, §3.3, §4.7–4.10, §7.2): the photo in the new frame's photo
// area, one element that persists across tools and modes. It hosts app/zoom.js's photo layer (pan, pinch, double tap,
// momentum, the full detail and Starfish made where the photo rests, each shown only whole), and adds what a
// professional viewer has: zoom stops and a readout to pick one, the stage badge, a minimap, wheel and keys on a desk,
// the rubber band at the edges, Back to fit, before/after on a long press, compare and survey as modes, the viewing
// aids, and a layer for other packages glued to the picture (`overlay`, `transform`, `toPicture`). Nothing here reads
// the layout while a finger moves, and only transform and opacity change then.
//
// Exported (§7.2): mount(el) → unmount; overlay(name, el) → remove; transform(); toPicture(clientX, clientY) → { u, v };
// fromPicture(u, v) → { x, y }; on(fn) → off; zoomTo(stop); toggleZoom(); holdBefore(on); setBefore(fn); compareKey(); onTap(fn) → off (one quiet tap on the photo: tap.js); bus events `viewer:zoom` { zoom, cx, cy } and `viewer:stage` { shown, making, why }.
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h, icon } from '../shell/dom.js';
import { badge as makeBadge } from './badge.js';
import { minimap as makeMap } from './minimap.js';
import { aids as makeAids } from './overlays.js';
import * as cmp from './compare.js';
import { swipe } from './swipe.js';
import { quietTap } from './tap.js';
import './survey.js';   // listens for `library:survey` from the first moment the viewer is loaded

export { attach as scopesAttach } from './scopes.js';

/** @typedef {{ left: number, top: number, width: number, height: number, scale: number }} Transform */
let root = /** @type {HTMLElement | null} */ (null), slot = /** @type {HTMLElement | null} */ (null), layer = /** @type {HTMLElement | null} */ (null);
let host = /** @type {HTMLElement | null} */ (null), offs = /** @type {(() => void)[]} */ ([]);
let box = { left: 0, top: 0, s: 1 }, measured = 0;
const fns = /** @type {Set<() => void>} */ (new Set()), layers = /** @type {Map<string, HTMLElement>} */ (new Map()), aidFns = /** @type {Set<(a: any) => void>} */ (new Set());
let aidsNow = /** @type {ReturnType<typeof makeAids> | null} */ (null);
let emitT = 0;
let before = /** @type {() => any} */ (() => deps.stateOf({ kind: 'original', id: 'original', name: 'Original' }) || deps.S?.versions?.()[0]?.st || null);

/** The window's place on the page, measured when no finger is down (and at layout): a move reads the last one. */
function measure(force = false) {
  if (!root || (!force && (deps.fingers() > 0 || performance.now() - measured < 16))) return box;
  const r = root.getBoundingClientRect(), s = r.width / (root.offsetWidth || 1) || 1;
  box = { left: r.left, top: r.top, s }; measured = performance.now();
  return box;
}
/** Where the zoom stands, in view-math's terms. @returns {M.View} */
const view = () => /** @type {M.View} */ (deps.Z.state());

/** The shown picture's rectangle on the page, and how many times its fitted size it shows (§7.2). @returns {Transform} */
export function transform() {
  if (!root || !deps.Z) return { left: 0, top: 0, width: 1, height: 1, scale: 1 };
  const v = view(), r = M.pictureRect(v, measure());
  return { ...r, scale: v.z };
}
/** A page point as shares of the shown picture (0..1 inside it): exact under zoom, crop, rotation and flips, which the
 * engine lays out inside the picture (view-math.js). @param {number} clientX @param {number} clientY */
export const toPicture = (clientX, clientY) => M.toShown(transform(), clientX, clientY);
/** Shares of the shown picture as a page point. @param {number} u @param {number} v */
export const fromPicture = (u, v) => M.toClient(transform(), u, v);
/** The shown picture in the window's own pixels (W × H), and how many times its fitted size (`z`): nothing is measured. */
export const place = () => { if (!root || !deps.Z) return null; const v = view(); return { left: v.f.ox + v.tx, top: v.f.oy + v.ty, width: v.f.w * v.z, height: v.f.h * v.z, W: v.f.W, H: v.f.H, z: v.z }; };
/** Puts a small thing of the editor's over the photo, among the viewer's own keys (the corner histogram). @param {HTMLElement} el */
export const corner = (el) => { chromeEl?.append(el); return () => el.remove(); };
let chromeEl = /** @type {HTMLElement | null} */ (null);
const taps = /** @type {Set<() => void>} */ (new Set());
/** Hears one quiet tap on the photo (tap.js: not a double tap, a hold, a pan, a pinch or a tool's own); returns what stops it. @param {() => void} fn */
export const onTap = (fn) => { taps.add(fn); return () => taps.delete(fn); };
/** The edit the picture on the screen was made from (null where nobody says), and each new picture told: a brush's wet paint
 * stands until its stroke is in it (layers/wet.js). */
export const shownEdit = () => /** @type {any} */ (deps.drawer()).shownEdit?.() || null;
/** @param {() => void} fn @returns {() => void} */
export const onShown = (fn) => { deps.stageEvents.addEventListener('layer', fn); return () => deps.stageEvents.removeEventListener('layer', fn); };
/** Hears every move of the photo and every change of its layout; returns what stops it. @param {() => void} fn */
export const on = (fn) => { fns.add(fn); return () => fns.delete(fn); };
const told = () => { for (const f of fns) { try { f(); } catch (e) { console.error('viewer listener', e); } } };

/** Lays an element over the photo, glued to it (a crop frame, mask handles, spot rings): it fills the photo's window and
 * draws from `transform()`; `on` tells it when to draw again. Returns what takes it away. @param {string} name @param {HTMLElement} el */
export function overlay(name, el) {
  layers.get(name)?.remove();
  el.classList.add('vw-overlay'); el.dataset.overlay = name; layers.set(name, el);
  layer?.append(el);
  requestAnimationFrame(told);
  return () => { el.remove(); if (layers.get(name) === el) layers.delete(name); };
}
let released = false, pauseDrawer = /** @type {null | ((paused: boolean) => void)} */ (null);
/** The photo back in the window after a tab laid it in its own slot (Crop's uncropped picture). */
export function reclaim() { if (!slot) { released = false; return; } slot.dataset.keep = 'photo'; document.dispatchEvent(new CustomEvent('dc:keep', { detail: slot })); released = false; pauseDrawer?.(false); }
/** The window lets the photo go to a tab's own slot (session.js puts it in the first [data-keep="photo"] it finds). */
export function release() { released = true; pauseDrawer?.(true); if (slot) slot.dataset.keep = 'photo-away'; }
/** A CSS filter on the photo (Retouch's dust view): zoom.js lays its window's filter on the photo. @param {string} css */
export function filter(css) { if (slot) slot.style.filter = css; const g = /** @type {HTMLElement | null | undefined} */ (root?.querySelector('.vw-graph-wrap')); if (g) g.style.filter = css; }   // (the graph draws on canvases of its own)

// ---- zoom ------------------------------------------------------------------------------------------------------------
/** Zooms to a stop ('fit', 'fill', '50', '100', '200', '400') or a scale, about the window's middle or a page point.
 * @param {string | number} to @param {number} [cx] @param {number} [cy] */
export function zoomTo(to, cx, cy) {
  if (!deps.Z) return;
  const v = view(), z = typeof to === 'number' ? to : to === 'fit' ? 1 : to === 'fill' ? Math.max(v.f.W / v.f.w, v.f.H / v.f.h) : (Number(to) / 100) * v.full;
  deps.Z.zoomTo(z, cx, cy, true);
}
/** Fit ⇄ 100 % (the Z key, the tools' 100 % key). */
/** @param {number} [cx] @param {number} [cy] about a page point */
export function toggleZoom(cx, cy) { zoomTo(view().z > 1.02 ? 'fit' : '100', cx, cy); }
/** Whether the photo is zoomed past fit, and to what per cent of 100 %. */
export const zoomed = () => { const v = view(); return { on: v.z > 1.02, pct: Math.round(M.percent(v) * 100), label: M.label(v) }; };

/** Leaving the editor resets local viewer zoom to fit (zoom stays local state and never pushes history entries). */
function navigated() { if (deps.route()?.screen !== 'editor' && view().z > 1.02) zoomTo('fit'); }

/** What the viewer tells the other packages as the photo moves: `viewer:zoom`, at most once a display frame. */
function moved() {
  told();
  if (emitT) return;
  emitT = requestAnimationFrame(() => {
    emitT = 0; const v = view(), c = M.centre(v);
    deps.emit('viewer:zoom', { zoom: M.percent(v), cx: c.u, cy: c.v });
  });
}

// ---- before/after (§4.4): the photo as it was, while held ----------------------------------------------------------------
let beforePane = /** @type {ReturnType<typeof cmp.pane> | null} */ (null), beforeHeld = false;
/** Shows the edit before (the original; with a layer selected, WP8 says what "before" is: `setBefore`) while `on`.
 * @param {boolean} on */
export function holdBefore(on) {
  if (!root) return;
  beforeHeld = on;
  if (!on) { beforePane?.show(false); return; }
  const st = before();
  if (!st) return;
  cmp.edges(root, view());
  beforePane ||= cmp.pane(/** @type {HTMLElement} */ (root), 'before');
  beforePane.label('Before');
  void beforePane.set({ kind: 'original', id: 'before', name: 'Before' }, st).then(() => { if (beforeHeld) beforePane?.show(true); });
}
/** WP8's hook: what before/after compares with (the edit without the selected layer); null puts back the original.
 * @param {(() => any) | null} fn */
export function setBefore(fn) { before = fn || (() => deps.stateOf({ kind: 'original', id: 'original', name: 'Original' }) || deps.S?.versions?.()[0]?.st || null); }

/** Compare's key for the top bar (WP7's slots): enters compare, or leaves it. */
export function compareKey() {
  const k = h('button', { type: 'button', class: 'ed-key ed-key-icon vw-cmp-key', 'aria-label': 'Compare', 'aria-pressed': String(cmp.active()) }, icon('columns', 22));
  k.addEventListener('click', () => cmp.toggle());
  return k;
}
/** Enters or leaves compare mode (Y key). */
export const toggleCompare = () => cmp.toggle();
/** Turns a viewing aid on or off (e.g. 'scope' for H / top-bar histogram, 'falseColor', 'clip'). @param {string} k @param {boolean} [on] */
export const toggleAid = (k, on) => { aidsNow?.toggle(k, on); };
/** Current viewing aids state, or null when unmounted. */
export const aidState = () => aidsNow?.state() || null;
/** What the View menu holds, for whoever shows it: switches, and the grid's choices. */
export const viewRows = () => aidsNow?.rows() || null;
/** A place for compare's keys: `fn(el)` is given them as compare opens, `fn(null)` as it closes. @param {(el: HTMLElement | null) => void} fn */
export const onCompare = (fn) => cmp.hostKeys(fn);
/** Whether compare is on. */
export const comparing = () => cmp.active();
/** Look closer: the zoom's stops as keys over the photo. @param {boolean} on */
export const closer = (on) => { if (root) root.toggleAttribute('data-closer', on); badgeNow?.draw(); };
let badgeNow = /** @type {ReturnType<typeof makeBadge> | null} */ (null);
/** The edit as it stood after a step of the history (0: as it was opened). @param {number} i */
export const stateAt = (i) => deps.stateOf({ kind: 'step', id: String(i), name: '' });
/** Hears changes to viewing aids (returns unsubscribe). @param {(a: any) => void} fn */
export const onAid = (fn) => { aidFns.add(fn); return () => aidFns.delete(fn); };

// ---- mount ------------------------------------------------------------------------------------------------------------
/** Hosts the photo in `el` (the new frame's photo area). Returns what puts it away. @param {HTMLElement} el */
export async function mount(el) {
  await deps.ready; await deps.drawReady;
  if (root) unmount();
  host = el;
  root = h('div', { class: 'vw', dataset: { mode: 'edit' } });
  slot = h('div', { class: 'vw-slot', dataset: { keep: 'photo', zoom: '' } });
  layer = h('div', { class: 'vw-layers' });
  const chrome = chromeEl = h('div', { class: 'vw-chrome' });
  root.append(slot, layer, chrome);
  for (const o of layers.values()) layer.append(o);   // overlays a tab laid before this mount (or the one before) made its layer
  el.append(root);
  document.documentElement.dataset.viewer = 'on';
  deps.Z.host(root);
  const b = badgeNow = makeBadge(chrome, { pick: (id) => zoomTo(id), view, stops: () => M.stops(view()) });
  const map = makeMap(chrome, { view, centreOn: (u, v) => deps.Z.centreOn(view().z, u, v, false), picture: () => deps.S.jpeg() });
  const aids = makeAids({ root, layer: /** @type {HTMLElement} */ (layer), chrome, view, transform, toPicture, onAid: (st) => { for (const fn of aidFns) { try { fn(st); } catch { /* listener */ } } } });
  aidsNow = aids;
  // the drawing (deps.js `drawer`: the render graph's, or classic): the zoom moves the photo for both, and makes the detail
  // itself only for classic; the graph's viewport is told the view once it rests
  let dr = deps.drawer(), attached = false, detach = () => {}, restT = 0;
  const topTier = () => (!cmp.active() ? 'best' : 'full');   // (Anvil is the one finished picture: no setting lowers it)
  const bindDrawer = (/** @type {boolean} */ on) => {
    if (!on) { clearTimeout(restT); restT = 0; if (attached) { attached = false; const d = detach; detach = () => {}; d(); } return; }
    if (attached || !root) return;
    dr = deps.drawer(); attached = true; dr.cap(topTier()); detach = dr.attach({ root, view }); options();
  };
  pauseDrawer = (paused) => {
    if (paused) { if (attached && dr.pause) dr.pause(true); else bindDrawer(false); return; }
    const n = deps.drawer();
    if (attached && n === dr && dr.pause) { dr.pause(false); return; }
    bindDrawer(false); dr = n; bindDrawer(true);
  };
  const swap = () => { if (released) return; const n = deps.drawer(); if (n === dr && attached) return; bindDrawer(false); dr = n; bindDrawer(true); };
  deps.drawerEvents.addEventListener('change', swap); offs.push(() => { deps.drawerEvents.removeEventListener('change', swap); pauseDrawer = null; bindDrawer(false); });
  const drawMoved = () => { if (!attached || released) return; dr.moved(false); clearTimeout(restT); restT = window.setTimeout(function rest() { if (!attached || released) return; if (deps.fingers() > 0) { restT = window.setTimeout(rest, 120); return; } dr.moved(true); }, 140); };
  const options = () => {
    const top = !cmp.active();
    deps.Z.options({ doubleTap: String(deps.setting('ui.doubleTap', '100')), top: top ? 'starfish' : 'full', external: dr.kind === 'graph',
      why: cmp.active() ? 'Full detail only while comparing' : '', detailFrom: cmp.active() ? 0.999 : 0.37 });
    dr.cap(top ? 'best' : 'full');
  };
  if (!released) bindDrawer(true); else options();
  offs = [
    ...offs,
    deps.Z.onView(() => { moved(); drawMoved(); map.draw(); b.draw(); aids.moved(); cmp.moved(); }),
    deps.settingEvents.addEventListener ? (() => { const f = (/** @type {Event} */ e) => { options(); aids.settings(/** @type {CustomEvent} */ (e).detail?.key); }; deps.settingEvents.addEventListener('change', f); return () => deps.settingEvents.removeEventListener('change', f); })() : () => {},
    deps.onRoute((e) => { cmp.route(e.route); if (e.route?.screen !== 'editor') navigated(); options(); requestAnimationFrame(() => { measure(true); told(); }); }),
    deps.on('viewer:mode', () => options()),
  ];
  const ro = new ResizeObserver(() => { measure(true); told(); map.draw(); aids.moved(); });
  ro.observe(root); offs.push(() => ro.disconnect());
  // gestures the zoom does not hear itself: the wheel and a trackpad's pinch, keys, a long press
  const wheel = (/** @type {WheelEvent} */ e) => {
    if (cmp.surveying()) return;
    e.preventDefault();
    const v = view(), mouse = e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 40 && !e.deltaX && Number.isInteger(e.deltaY));
    if (e.ctrlKey || mouse) { measure(true); deps.Z.zoomTo(v.z * M.wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), e.clientX, e.clientY, false); }
    else if (v.z > 1.02) deps.Z.panBy(-e.deltaX, -e.deltaY);
  };
  root.addEventListener('wheel', wheel, { passive: false });
  // (a finger on what a tool laid over the photo is the tool's: there two fingers zoom and move it, app/zoom.js. Until 2027-01-02 nothing
  // said so, and the photo could not be zoomed under a mask, a spot or a drag on the photo)
  root.addEventListener('pointerdown', (e) => {
    measure(true);
    const t = e.target instanceof Element ? e.target : null, line = !!t?.closest('.vw-divider');
    if (slot && (line || deps.fingers() <= 1)) slot.dataset.zoom = line || t?.closest('.vw-overlay:not([data-tool="none"]):not(.ly-crop)') ? 'tool' : '';   // (compare's line too, whichever finger is on it)
  }, { capture: true, passive: true });
  offs.push(swipe(root, slot, view));   // one finger across the photo at fit: the next or previous photo (swipe.js)
  offs.push(quietTap(root, () => { for (const f of taps) f(); }));   // one tap: the editor hides or shows its controls
  const press = longPress(root, (on, e) => { if (aids.probing()) aids.probe(on ? e : null); else if (!cmp.hold(on) && !cmp.active()) holdBefore(on); });
  offs.push(press);
  const keys = (/** @type {KeyboardEvent} */ e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (e.defaultPrevented || !root?.isConnected || root.closest('[hidden]') || e.ctrlKey || e.metaKey || e.altKey || t.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.ed-layer, .t2-pop, .ly-pop, .vw-menu')) return;
    const v = view(), step = 80;
    const act = /** @type {Record<string, () => void>} */ ({
      '+': () => zoomTo(M.nextStop(v, 1).z), '=': () => zoomTo(M.nextStop(v, 1).z), '-': () => zoomTo(M.nextStop(v, -1).z),
      j: () => aids.toggle('clip'), ...(v.z > 1.02 ? { arrowleft: () => deps.Z.panBy(step, 0, true), arrowright: () => deps.Z.panBy(-step, 0, true), arrowup: () => deps.Z.panBy(0, step, true), arrowdown: () => deps.Z.panBy(0, -step, true) } : {}),
    })[e.key.toLowerCase()];
    if (act) { e.preventDefault(); act(); }
  };
  document.addEventListener('keydown', keys); offs.push(() => document.removeEventListener('keydown', keys));
  // the stage, for the other packages (bus `viewer:stage`)
  const st = () => { const s = deps.stage(); deps.emit('viewer:stage', { shown: s.stage, making: s.progress < 1 ? deps.making() || 'next' : null, why: s.why }); };
  deps.stageEvents.addEventListener('stage', st); offs.push(() => deps.stageEvents.removeEventListener('stage', st));
  // Settings › Diagnostics › Check 100 % against export (`diag.zoomVerify`): at rest at 100 %, verify.js runs and its mark
  // sits under the badge (a tap opens the report)
  let vfT = 0, vfFor = '';
  const vf = () => {
    clearTimeout(vfT);
    const s = deps.stage(), v = view(), key = `${deps.S?.stamp?.()}|${Math.round(v.tx)}|${Math.round(v.ty)}`;
    if (!deps.setting('diag.zoomVerify', false) || s.progress < 1 || s.stage === 'preview' || Math.abs(M.percent(v) - 1) > 0.001 || key === vfFor) return;
    vfT = window.setTimeout(async () => {
      vfFor = key;
      const m = await import('./verify.js'), r = await m.verify();
      chrome.querySelector('.vw-vf-mark')?.remove();
      if (!r || !root) return;
      const mark = h('button', { type: 'button', class: `vw-vf-mark ${r.pass ? 'pass' : 'fail'}`, 'aria-label': r.pass ? '100 % matches the export: details' : `Does not match the export: ${r.why}` }, r.pass ? '= export' : '≠ export');
      mark.addEventListener('click', () => m.showReport(r));
      chrome.append(mark);
    }, 600);
  };
  deps.stageEvents.addEventListener('stage', vf); offs.push(() => { clearTimeout(vfT); deps.stageEvents.removeEventListener('stage', vf); });
  offs.push(() => { b.remove(); map.remove(); aids.remove(); if (aidsNow === aids) aidsNow = null; });
  cmp.init({ root, slot, layer: /** @type {HTMLElement} */ (layer), chrome, view, measure: () => measure(true), options });
  // the session puts the photo in the window (and zoom.js its layer round it)
  document.dispatchEvent(new CustomEvent('dc:keep', { detail: slot }));
  requestAnimationFrame(() => { measure(true); told(); });
  const r = deps.route(); if (r) cmp.route(r);
  return unmount;
}
/** Puts the viewer away: the photo's layer goes back to the old frame, the extra views are let go. */
export function unmount() {
  if (!root) return;
  for (const f of offs) { try { f(); } catch (e) { console.error(e); } }
  offs = []; cmp.leave(true); beforePane?.remove(); beforePane = null; aidsNow = null;
  deps.Z.host(null); deps.releaseExtra();
  root.remove(); root = slot = layer = host = chromeEl = null;
  delete document.documentElement.dataset.viewer;
}
/** The element the viewer is mounted in, and its own (tests). */
export const elements = () => ({ host, root, slot, layer });

/** A long press on the photo (350 ms, still, one finger): `fn(true, e)` then `fn(false)` on lift. Two fingers, a move or a
 * pinch cancel it. @param {HTMLElement} el @param {(on: boolean, e: PointerEvent) => void} fn */
function longPress(el, fn) {
  let t = 0, on = false, id = -1, x = 0, y = 0;
  const active = /** @type {Set<number>} */ (new Set());
  const cancel = (/** @type {PointerEvent | null} */ e) => { clearTimeout(t); t = 0; id = -1; if (on) { on = false; fn(false, /** @type {any} */ (e)); } };
  const down = (/** @type {PointerEvent} */ e) => {
    active.add(e.pointerId);
    if (active.size > 1 || (e.target instanceof Element && e.target.closest('.vw-chrome button, .vw-overlay:not([data-tool="none"]), .vw-divider, .t2-pop, .ly-pop, .vw-menu, .t2-sheet, button, input'))) { cancel(e); return; }
    id = e.pointerId; x = e.clientX; y = e.clientY;
    clearTimeout(t);
    t = window.setTimeout(() => { t = 0; if (active.size === 1 && id === e.pointerId) { on = true; fn(true, e); } }, 350);
  };
  const move = (/** @type {PointerEvent} */ e) => { if (e.pointerId !== id) return; if (on) { fn(true, e); return; } if (Math.hypot(e.clientX - x, e.clientY - y) > 8) { clearTimeout(t); t = 0; } };
  const up = (/** @type {PointerEvent} */ e) => { active.delete(e.pointerId); if (e.pointerId === id) cancel(e); };
  const onBlur = () => { active.clear(); cancel(null); };
  el.addEventListener('pointerdown', down, { passive: true }); el.addEventListener('pointermove', move, { passive: true });
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  addEventListener('blur', onBlur);
  return () => { active.clear(); cancel(null); removeEventListener('blur', onBlur); el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
}
