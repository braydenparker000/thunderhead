// @ts-check
// Survey (docs/design/EDITOR-ARCHITECTURE.md §4.8), a mode of the editor: two to eight photos side by side, each fitted
// in its own pane, to choose between them. Zoom and pan are one for all (a pinch, a drag, a double tap or the wheel on
// any pane moves every pane to the same spot in shares of its own picture: for focus checks). A tap chooses a pane;
// stars, flags and colour labels act on the chosen one (keys as the Library's: 0–5, P X U, 6–9) through the Library's
// store; ✕ takes a photo out of the survey; Edit opens it in the editor. The pictures are each photo's kept picture
// (its edit), else its camera JPEG: nothing is opened, so eight cost no more than eight pictures.
//
// The Library asks for it with `library:survey { ids }` (WP9); this module routes that to the editor's survey mode (the
// router's `mode: 'survey'`, Back leaves it) and draws it over the whole editor screen.
import * as deps from './deps.js';
import { h, icon } from '../shell/dom.js';
import { starRow } from '../controls/glyphs.js';
import { pencil } from '../library/pencil.js';
import { play, reduced } from '../motion/motion.js';

const MAX = 8, LABELS = /** @type {const} */ (['red', 'yellow', 'green', 'blue', 'purple']), INK = { red: '#e8202a', yellow: '#e8c22a', green: '#3fae5a', blue: '#3d7be0', purple: '#9a5ad8' };
let el = /** @type {HTMLElement | null} */ (null), ids = /** @type {string[]} */ ([]), chosen = 0, z = 1, cu = 0.5, cv = 0.5, local = false;
const panes = /** @type {Map<string, { el: HTMLElement, img: HTMLImageElement, wrap: HTMLElement, url: string }>} */ (new Map());

/** Resolves once `library:survey` is heard: the Library waits for it before its first emit (ui/library/deps.js `survey`). */
export const listening = deps.ready.then(() => {
  deps.on('library:survey', (/** @type {{ ids: string[] }} */ d) => open(d.ids));
  deps.onRoute((e) => { const r = e.route; if (r?.screen === 'editor' && r.mode === 'survey' && Array.isArray(r.survey)) show(r.survey); else if (el && !local) close(); });
  const r = deps.route(); if (r?.screen === 'editor' && r.mode === 'survey' && Array.isArray(r.survey)) show(r.survey);
});

/** Opens a survey of `list` (two to eight): the editor's survey mode with the new frame, else a layer of its own.
 * @param {string[]} list */
export function open(list) {
  const want = [...new Set(list)].slice(0, MAX);
  if (want.length < 2) return;
  const r = deps.route();
  if (r) { local = false; deps.go({ screen: 'editor', photo: want[0], tool: r.screen === 'editor' ? r.tool : 'light', mode: 'survey', survey: want }); return; }
  local = true; show(want);
}
/** Whether a survey shows, and of which photos (tests). */
export const shown = () => (el ? { ids: [...ids], chosen: ids[chosen], zoom: z, u: cu, v: cv } : null);

/** Draws the survey of `list`. @param {string[]} list */
function show(list) {
  const fresh = !el;
  if (!el) build();
  ids = list.filter((id) => deps.record(id)).slice(0, MAX); chosen = Math.min(chosen, ids.length - 1);
  if (ids.length < 2 && !fresh) { leave(); return; }
  for (const [id, p] of panes) if (!ids.includes(id)) { deps.dropPicture(p.url); p.el.remove(); panes.delete(id); }
  const grid = /** @type {HTMLElement} */ (el?.querySelector('.vw-sv-grid'));
  ids.forEach((id) => { if (!panes.has(id)) panes.set(id, paneOf(id)); grid.append(/** @type {any} */ (panes.get(id)).el); });
  grid.dataset.n = String(ids.length);
  /** @type {HTMLElement} */ (el?.querySelector('.vw-sv-title')).textContent = `Survey · ${ids.length}`;
  marks(); requestAnimationFrame(measure);
  if (fresh && el && !reduced()) play(el, [{ opacity: 0 }, { opacity: 1 }], { ms: 180 });
}
function build() {
  const done = h('button', { type: 'button', class: 'vw-sv-done' }, 'Done');
  done.addEventListener('click', leave);
  const bar = h('header', { class: 'vw-sv-bar' }, h('div', { class: 'vw-sv-title' }), h('span', { class: 'vw-sv-hint' }, 'Pinch or drag any photo: all follow'), done);
  const grid = h('div', { class: 'vw-sv-grid', role: 'listbox', 'aria-label': 'Photos in the survey', tabindex: '0' });
  const foot = h('div', { class: 'vw-sv-foot' });
  el = h('div', { class: 'vw-survey', role: 'dialog', 'aria-label': 'Survey' }, bar, grid, foot);
  (deps.screenEl('editor') || document.body).append(el);
  gestures(grid);
  addEventListener('keydown', keys, true);
}
/** @param {string} id */
function paneOf(id) {
  const rec = deps.record(id), img = h('img', { class: 'vw-sv-img', alt: rec?.name || '', draggable: 'false' }), wrap = h('div', { class: 'vw-sv-wrap' }, img);
  const x = h('button', { type: 'button', class: 'vw-sv-x', 'aria-label': `Take ${rec?.name || 'it'} out of the survey` }, icon('x', 16));
  const name = h('div', { class: 'vw-sv-name' }), info = h('div', { class: 'vw-sv-info' }, name);
  const p = { el: h('div', { class: 'vw-sv-pane', role: 'option', 'aria-selected': 'false', dataset: { id } }, wrap, info, x), img, wrap, url: '' };
  x.addEventListener('click', (e) => { e.stopPropagation(); remove(id); });
  void deps.pictureOf(id).then((u) => { p.url = u; img.src = u; img.decode().then(measure, () => {}); });
  return p;
}
/** Takes a photo out (two at least stay; one left ends the survey). @param {string} id */
function remove(id) {
  const next = ids.filter((x) => x !== id);
  if (next.length < 2) { leave(); return; }
  if (!local && deps.route()) deps.replace({ survey: next, photo: next[0] }); else show(next);
}
/** The chosen pane's marks and the foot: stars, flags, labels, Edit. */
function marks() {
  if (!el) return;
  ids.forEach((id, i) => {
    const p = panes.get(id), rec = deps.record(id); if (!p) return;
    p.el.setAttribute('aria-selected', String(i === chosen)); p.el.classList.toggle('reject', rec?.flag === 'reject');
    const name = /** @type {HTMLElement} */ (p.el.querySelector('.vw-sv-name'));
    if (p.el.dataset.flag !== (rec?.flag || 'none')) { p.el.dataset.flag = rec?.flag || 'none'; p.el.querySelector('.pen')?.remove(); if (rec?.flag === 'pick' || rec?.flag === 'reject') p.el.append(pencil(rec.flag === 'pick' ? 'tick' : 'cross', id)); }
    name.replaceChildren(.../** @type {Node[]} */ ([h('span', {}, rec?.name || id), h('span', { class: 'vw-sv-stars' }, rec?.rating ? starRow(rec.rating, 13) : ''), rec?.label && rec.label !== 'none' ? h('i', { class: 'vw-sv-dot', style: `background:${INK[/** @type {keyof typeof INK} */ (rec.label)]}` }) : null].filter(Boolean)));
  });
  const id = ids[chosen], rec = deps.record(id), foot = /** @type {HTMLElement} */ (el.querySelector('.vw-sv-foot'));
  const set = (/** @type {any} */ patch) => { void deps.mark(id, patch).then(marks); };
  const stars = h('div', { class: 'vw-sv-rate', role: 'radiogroup', 'aria-label': 'Rating' }, ...[1, 2, 3, 4, 5].map((n) => { const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String((rec?.rating || 0) === n), 'aria-label': `${n} star${n > 1 ? 's' : ''}`, class: (rec?.rating || 0) >= n ? 'on' : '' }, icon((rec?.rating || 0) >= n ? 'star-fill' : 'star', 22)); b.addEventListener('click', () => set({ rating: (rec?.rating || 0) === n ? 0 : n })); return b; }));
  const flag = (/** @type {string} */ f, /** @type {string} */ label) => { const b = h('button', { type: 'button', class: 'vw-sv-flag', 'aria-pressed': String(rec?.flag === f), 'aria-label': label }, pencil(f === 'pick' ? 'tick' : 'stop')); b.addEventListener('click', () => set({ flag: rec?.flag === f ? 'none' : f })); return b; };
  const labels = h('div', { class: 'vw-sv-labels', role: 'group', 'aria-label': 'Colour label' }, ...LABELS.map((l) => { const b = h('button', { type: 'button', 'aria-label': `${l} label`, 'aria-pressed': String(rec?.label === l) }, h('i', { style: `background:${INK[l]}` })); b.addEventListener('click', () => set({ label: rec?.label === l ? 'none' : l })); return b; }));
  const edit = h('button', { type: 'button', class: 'vw-sv-edit' }, 'Edit');
  edit.addEventListener('click', () => { const pick = id; leave(); setTimeout(() => deps.openInEditor(pick), 0); });
  foot.replaceChildren(stars, flag('pick', 'Pick'), flag('reject', 'Reject'), labels, edit);
}
/** Every pane at the shared zoom and spot (each in shares of its own picture), by transform alone. */
const sizes = /** @type {WeakMap<HTMLElement, [number, number]>} */ (new WeakMap());
/** Each pane's size, measured when the grid or a picture changes, never while a finger moves. */
function measure() { for (const p of panes.values()) sizes.set(p.el, [p.el.clientWidth || 1, p.el.clientHeight || 1]); sync(); }
function sync() {
  for (const p of panes.values()) {
    const [W, H] = sizes.get(p.el) || [1, 1], iw = p.img.naturalWidth || 3, ih = p.img.naturalHeight || 2, k = Math.min(W / iw, H / ih), w = iw * k, hh = ih * k;
    const tx = W / 2 - (W - w) / 2 - cu * w * z, ty = H / 2 - (H - hh) / 2 - cv * hh * z;
    const lim = (/** @type {number} */ t, /** @type {number} */ size, /** @type {number} */ room, /** @type {number} */ o) => (size <= room ? (room - size) / 2 - o : Math.max(room - size - o, Math.min(-o, t)));
    Object.assign(p.wrap.style, { left: `${(W - w) / 2}px`, top: `${(H - hh) / 2}px`, width: `${w}px`, height: `${hh}px`, transform: `translate(${lim(tx, w * z, W, (W - w) / 2)}px, ${lim(ty, hh * z, H, (H - hh) / 2)}px) scale(${z})` });
    p.img.classList.toggle('px', z > 2.5);
  }
}
/** Pinch, drag, double tap and wheel on any pane move all; a tap chooses. @param {HTMLElement} grid */
function gestures(grid) {
  const pts = /** @type {Map<number, { x: number, y: number }>} */ (new Map());
  let g = /** @type {null | { z: number, u: number, v: number, d: number, x: number, y: number, w: number, far: number }} */ (null), lastTap = 0;
  const mid = () => { const [a, b = a] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  const begin = (/** @type {PointerEvent} */ e) => { const m = mid(), pane = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('.vw-sv-pane')); g = { z, u: cu, v: cv, d: m.d, x: m.x, y: m.y, w: pane?.clientWidth || 200, far: g?.far || 0 }; };
  grid.addEventListener('pointerdown', (e) => { if (/** @type {HTMLElement} */ (e.target).closest('button')) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { grid.setPointerCapture(e.pointerId); } catch { /* fine */ } begin(e); });
  grid.addEventListener('pointermove', (e) => {
    if (!g || !pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const m = mid(); g.far = Math.max(g.far, Math.hypot(m.x - g.x, m.y - g.y));
    if (pts.size > 1) z = Math.max(1, Math.min(8, (g.z * m.d) / g.d));
    if (z > 1.01) { cu = Math.max(0, Math.min(1, g.u - (m.x - g.x) / (g.w * z))); cv = Math.max(0, Math.min(1, g.v - (m.y - g.y) / (g.w * z * 0.66))); }
    sync();
  });
  const up = (/** @type {PointerEvent} */ e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size) { begin(e); return; }
    const was = g; g = null;
    if (!was || was.far > 8) return;
    const pane = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.('.vw-sv-pane')) || /** @type {HTMLElement | null} */ (document.elementFromPoint(e.clientX, e.clientY)?.closest('.vw-sv-pane') || null);
    if (pane) { chosen = Math.max(0, ids.indexOf(pane.dataset.id || '')); marks(); }
    if (e.timeStamp - lastTap < 320 && pane) {   // a double tap: in to the spot tapped, or back to fit
      const r = /** @type {HTMLElement} */ (pane.querySelector('.vw-sv-wrap')).getBoundingClientRect();
      if (z > 1.01) z = 1; else { z = 4; cu = (e.clientX - r.left) / r.width; cv = (e.clientY - r.top) / r.height; }
      sync(); lastTap = 0; return;
    }
    lastTap = e.timeStamp;
  };
  grid.addEventListener('pointerup', up); grid.addEventListener('pointercancel', up);
  grid.addEventListener('wheel', (e) => { e.preventDefault(); z = Math.max(1, Math.min(8, z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)))); sync(); }, { passive: false });
  surveyRo?.disconnect();
  surveyRo = new ResizeObserver(measure);
  surveyRo.observe(grid);
}
let surveyRo = /** @type {ResizeObserver | null} */ (null);
/** @param {KeyboardEvent} e */
function keys(e) {
  if (!el || e.ctrlKey || e.metaKey || e.altKey || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea')) return;
  const k = e.key.toLowerCase(), id = ids[chosen], rec = deps.record(id);
  const set = (/** @type {any} */ patch) => { void deps.mark(id, patch).then(marks); };
  /** @type {Record<string, () => void>} */
  const act = { arrowright: () => { chosen = (chosen + 1) % ids.length; marks(); }, arrowleft: () => { chosen = (chosen - 1 + ids.length) % ids.length; marks(); },
    p: () => set({ flag: 'pick' }), x: () => set({ flag: 'reject' }), u: () => set({ flag: 'none' }), delete: () => remove(id), backspace: () => remove(id), enter: () => { leave(); deps.openInEditor(id); }, escape: () => leave() };
  if (act[k]) { e.preventDefault(); e.stopPropagation(); act[k](); return; }
  if (/^[0-5]$/.test(k)) { e.preventDefault(); e.stopPropagation(); set({ rating: Number(k) }); return; }
  if (/^[6-9]$/.test(k)) { e.preventDefault(); e.stopPropagation(); const l = LABELS[Number(k) - 6]; set({ label: rec?.label === l ? 'none' : l }); }
}
/** Leaves the survey: Back with the new frame (it is a rung), else the layer goes. */
function leave() { if (!local && deps.route()?.mode === 'survey') deps.back(); else close(); }
function close() {
  surveyRo?.disconnect(); surveyRo = null;
  removeEventListener('keydown', keys, true);
  for (const p of panes.values()) deps.dropPicture(p.url);
  panes.clear(); el?.remove(); el = null; ids = []; chosen = 0; z = 1; cu = cv = 0.5; local = false;
}
