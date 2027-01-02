// @ts-check
// The zoom and stage badges (docs/design/EDITOR-ARCHITECTURE.md §1.8 P2, §4.9), top right over the photo. The zoom
// readout ("Fit", "100 %") is a key: a tap lists the stops (fit, fill, 50, 100, 200, 400 %) to pick one. The stage names
// what the screen rests on, from app/zoom-note.js: "Preview" (the editing copy), "Full detail" (the sensor's pixels),
// the network's own name (its file's); while a better stage is being made a red dot beats beside its name and a thin bar shows
// how far it has come; when the best is not reached a short reason says why ("Starfish: not enough memory now"). The
// view itself only ever changes whole (zoom.js shows a stage once every part of it is made). In compare the badge covers
// both sides: it names the lower of the two, and each side's own when they differ. Tapping the stage says what it means.
import * as deps from './deps.js';
import { h } from '../shell/dom.js';
import { pop } from '../motion/motion.js';

/** @typedef {{ stage: string, progress: number, why: string, label?: string }} Stage */
const NAME = /** @type {Record<string, string>} */ ({ draft: 'Draft', preview: 'Preview', full: 'Full', starfish: 'Starfish' });
const NEXT = /** @type {Record<string, string>} */ ({ draft: 'Making the preview', preview: 'Making full detail' });
const EXPLAIN = /** @type {Record<string, string>} */ ({
  draft: 'A quick picture while your finger moves; the proper one follows when you stop.',
  preview: 'The editing copy, a third of the sensor: what you see is close, not every pixel.',
  full: 'Every sensor pixel, developed as an export would be.',
});
const RANK = /** @type {Record<string, number>} */ ({ draft: -1, preview: 0, full: 1, starfish: 2 });
let netName = 'Anvil';   // (until the phone says which network it runs)
const stageName = (/** @type {string} */ s) => (s === 'starfish' ? netName : NAME[s]);
const nextName = (/** @type {string} */ s) => (s === 'full' ? `Making ${netName}` : NEXT[s]);
const explainFor = (/** @type {string} */ s) => (s === 'starfish' ? `Every sensor pixel, developed by the ${netName} neural network: the truest there is.` : EXPLAIN[s]);
const syncModel = (/** @type {string} */ n) => { if (n && n !== netName) { netName = n; redraw(); } };
void import(/* computed path: keeps viewer package isolated */ ['/lab/engine', 'neural.js'].join('/')).then((m) => {
  if (m.activeModelName) syncModel(m.activeModelName());
  return m.probeModelName?.();
}).then((n) => { if (n) syncModel(n); }, () => {});
globalThis.addEventListener?.('th-model', (e) => syncModel(/** @type {CustomEvent} */ (e).detail?.name));

/** Another side's stage (compare's A), or null. @type {null | (() => Stage | null)} */
let other = null;
/** Compare tells the badge of its other side (null: none). @param {null | (() => Stage | null)} fn */
export const setOther = (fn) => { other = fn; };
/** Asks the badge to draw again (compare's side changed). */
export const redraw = () => { for (const d of draws) d(); };
const draws = /** @type {Set<() => void>} */ (new Set());

/** The stops of Look closer. */
const CLOSER = /** @type {[string, string][]} */ ([['fit', 'Fit'], ['100', '100%'], ['200', '200%']]);
/** A ring of 14 px that fills as a picture is made. */
function ringOf() {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 14 14'); s.setAttribute('class', 'vw-ring'); s.setAttribute('aria-hidden', 'true');
  for (const k of ['to', 'done']) { const c = document.createElementNS(NS, 'circle'); c.setAttribute('class', k); c.setAttribute('cx', '7'); c.setAttribute('cy', '7'); c.setAttribute('r', '6'); c.setAttribute('pathLength', '1'); s.append(c); }
  return s;
}
/** The badge in `parent`: `pick(id)` zooms to a stop, `view()` is where the zoom stands, `stops()` the stops there.
 * @param {HTMLElement} parent @param {{ pick: (id: string) => void, view: () => any, stops: () => { id: string, label: string, z: number }[] }} o */
export function badge(parent, o) {
  const pct = h('button', { type: 'button', class: 'vw-pct', 'aria-label': 'Zoom', 'aria-haspopup': 'menu' });
  const ring = ringOf(), name = h('span', { class: 'vw-stage-name' }), pc = h('b', { class: 'vw-stage-pc' });
  const why = h('span', { class: 'vw-stage-why' });
  const stage = h('button', { type: 'button', class: 'vw-stage', 'aria-live': 'polite' }, ring, name, pc);
  const el = h('div', { class: 'vw-badge' }, h('div', { class: 'vw-badge-row' }, stage, pct), why);
  // look closer: the stops in a row, over the photo's foot
  const keys = CLOSER.map(([id, label]) => { const b = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false' }, label); b.addEventListener('click', () => o.pick(id)); return b; });
  const row = h('div', { class: 'vw-closer', role: 'radiogroup', 'aria-label': 'Zoom' }, ...keys);
  parent.append(el, row);
  let shown = '';
  const draw = () => {
    if (!el.isConnected) return;
    const v = o.view(), zoomedIn = v.z > 1.02, p = v.z / v.full;
    const txt = !zoomedIn ? 'Fit' : `${p < 0.1 ? (p * 100).toFixed(1) : Math.round(p * 100)}%`;
    if (pct.textContent !== txt) pct.textContent = txt;
    const me = /** @type {Stage} */ (deps.stage()), a = other?.() || null;
    const low = a && RANK[a.stage] < RANK[me.stage] ? a : me, making = Math.min(me.progress, a ? a.progress : 1) < 1 || !!me.label;   // (a stage is there once its picture is, not once it is worked out)
    const sides = a && a.stage !== me.stage ? `A ${stageName(a.stage)} · B ${stageName(me.stage)}` : stageName(low.stage) + (a ? ' · both' : '');
    const label = making ? `${(me.progress < 1 && me.label) || nextName(low.progress < 1 ? low.stage : me.progress < 1 ? me.stage : low.stage) || stageName(low.stage)}…` : sides;   // (the graph names what it makes where the ladder's words do not: "Making the better copy")
    // fitted, the stage says nothing unless something is being made for the screen: the readout alone stands
    const show = zoomedIn || making || !!deps.making();
    stage.hidden = !show;
    if (name.textContent !== label) name.textContent = label;
    el.dataset.stage = low.stage; stage.classList.toggle('busy', making);
    const prog = Math.max(0, Math.min(1, Math.min(me.progress, a ? a.progress : 1)));
    /** @type {SVGElement} */ (ring.lastChild).style.strokeDashoffset = String(making ? 1 - Math.max(0.04, prog) : 0);
    const pt = making && prog > 0 ? `${Math.round(prog * 100)}%` : ''; if (pc.textContent !== pt) pc.textContent = pt;
    const stops = o.stops(); CLOSER.forEach(([id], i) => keys[i].setAttribute('aria-checked', String(id === 'fit' ? !zoomedIn : zoomedIn && Math.abs((stops.find((x) => x.id === id)?.z || 0) - v.z) / v.z < 0.01)));
    const reason = ((zoomedIn && !making ? (a?.why || me.why) : '') || deps.pipelineNote()).replace(/Starfish/g, netName);   // (the engine still calls every network by the first one's name; a photo the graph could not draw says "Standard pipeline: …", fitted too)
    el.classList.toggle('fit', !zoomedIn); el.classList.toggle('idle', !show && !reason);   // (on a touch screen the key goes while the photo is fitted and still: a double tap or a pinch zooms, viewer.css)
    why.hidden = !reason; if (why.textContent !== reason) why.textContent = reason;
    const key = `${label}|${reason}`;
    if (key !== shown) { shown = key; stage.setAttribute('aria-label', `${label}${reason ? `. ${reason}` : ''}`); }
  };
  const menu = () => {
    closeMenu();
    const list = h('div', { class: 'vw-menu vw-stops', role: 'menu', 'aria-label': 'Zoom' });
    const v = o.view();
    for (const s of o.stops()) {
      const on = Math.abs(s.z - v.z) / s.z < 0.01;
      const b = h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(on), class: 'vw-menu-row' }, s.label);
      b.addEventListener('click', () => { closeMenu(); o.pick(s.id); });
      list.append(b);
    }
    el.append(list); pop(list); open = list;
    requestAnimationFrame(() => /** @type {HTMLElement | null} */ (list.querySelector('[aria-checked=true]') || list.firstChild)?.focus());
    setTimeout(() => addEventListener('pointerdown', outside, { capture: true }), 0);
  };
  let open = /** @type {HTMLElement | null} */ (null);
  const outside = (/** @type {Event} */ e) => { if (open && !open.contains(/** @type {Node} */ (e.target))) closeMenu(); };
  const closeMenu = () => { open?.remove(); open = null; removeEventListener('pointerdown', outside, { capture: true }); };
  pct.addEventListener('click', () => (open ? closeMenu() : menu()));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); closeMenu(); pct.focus(); } });
  stage.addEventListener('click', () => {
    const s = el.dataset.stage || 'preview';
    explain.textContent = `${stageName(s)}: ${explainFor(s)}`; explain.hidden = false; pop(explain);
    clearTimeout(hideT); hideT = window.setTimeout(() => { explain.hidden = true; }, 3200);
  });
  const explain = h('div', { class: 'vw-explain', role: 'status', hidden: true });
  el.append(explain);
  let hideT = 0;
  const onStage = () => draw();
  deps.stageEvents.addEventListener('stage', onStage);
  const offMaking = deps.onMaking(draw);
  draws.add(draw); draw();
  return {
    el, draw,
    remove: () => { closeMenu(); draws.delete(draw); deps.stageEvents.removeEventListener('stage', onStage); offMaking?.(); el.remove(); row.remove(); },
  };
}
