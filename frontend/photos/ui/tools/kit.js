// @ts-check
// What the tools are made of (docs/design/EDITOR-ARCHITECTURE.md §4.2, §4.3): sliders generated from the document's
// control table (doc/controls.js CONTROLS, through ui/editor/deps.js), bound to the open photo's document, grouped into
// sections with an edited count, a reset and a before/after; the active control per tab, which the strip (board.js) opens
// and the Dial input mode turns. A control the engine does not
// draw yet is left out (no dead controls): `deps.renders(path)`.
import { slider } from '../controls/slider.js';
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import * as deps from '../editor/deps.js';
import { BAND_HUE } from '../editor/part.js';

/** @typedef {import('../editor/sheet.js').Section} Section @typedef {import('../controls/slider.js').Slider} Slider */
/** @typedef {{ path: string, s: Slider }} Bound */
const bound = /** @type {Set<Bound>} */ (new Set());
/** Each tab's active control (the one the peek row and the dial show), and who hears it change. */
const activeOf = /** @type {Record<string, string>} */ ({});
export const activeEvents = new EventTarget();
/** @param {string} tab */ export const active = (tab) => activeOf[tab] || '';
/** @param {string} tab @param {string} path */
export function setActive(tab, path) {
  if (activeOf[tab] === path) return;
  activeOf[tab] = path;
  activeEvents.dispatchEvent(new CustomEvent('active', { detail: { tab, path } }));
}

export { BAND_HUE };
const hsl = (/** @type {number} */ hh, s = 70, l = 50) => `hsl(${((hh % 360) + 360) % 360} ${s}% ${l}%)`;
/** Track art where colour explains the control (§4.3). @param {string} path @returns {string | undefined} */
export function artOf(path) {
  if (path === 'wb.temp' || path.endsWith('.temp')) return 'linear-gradient(90deg,#3f7dff,#a9c6ff 34%,#fff 50%,#ffd59a 66%,#ff8f1f)';
  if (path === 'wb.tint' || path.endsWith('.tint')) return 'linear-gradient(90deg,#4fd26a,#bfeec6 34%,#fff 50%,#f3bdf0 66%,#e24fd6)';
  const m = /^color\.mixer\.(\w+)\.([hsl])$/.exec(path);
  if (m) {
    const b = BAND_HUE[m[1]] ?? 0;
    if (m[2] === 'h') return `linear-gradient(90deg,${hsl(b - 40, 85, 58)},${hsl(b, 85, 58)},${hsl(b + 40, 85, 58)})`;
    if (m[2] === 's') return `linear-gradient(90deg,#77767a,${hsl(b, 85, 58)})`;
    return `linear-gradient(90deg,#1b1b1b,${hsl(b, 85, 58)},#fff)`;
  }
  const bw = /^color\.bw\.mix\.(\w+)$/.exec(path);   // a B&W mix row: its colour going from dark grey to light grey
  if (bw) { const b = BAND_HUE[bw[1]] ?? 0; return `linear-gradient(90deg,#1c1c1c,${hsl(b, 55, 46)},#e6e6e6)`; }
  if (/\.h$/.test(path) && path.startsWith('color.grading')) return `linear-gradient(90deg,${[0, 60, 120, 180, 240, 300, 360].map((x) => hsl(x, 70, 50)).join(',')})`;
  if (path === 'light.exposure') return 'linear-gradient(90deg,#0b0b0b,#6d6d6d 50%,#f4f4f4)';
  return undefined;
}

/** The colour a mixer's row stands for, in its sign's place. @param {string} path */
const swatchOfBand = (path) => { const m = /^color\.(?:mixer|bw\.mix)\.(\w+)/.exec(path); return m ? `hsl(${BAND_HUE[m[1]] ?? 0} 72% 54%)` : undefined; };

/** The marks on a control's track: where it starts (the photo's start), and where it was shot (Temp, Tint). @param {string} path */
function marksOf(path) {
  const d = deps.doc(), st = Number(d.startOf(path)), shot = d.shotOf(path), c = deps.controlAt(path);
  const out = /** @type {{ v: number, kind: 'def' | 'shot' }[]} */ ([]);
  if (c && Number.isFinite(Number(c.def)) && Number(c.def) !== st && !shot) out.push({ v: Number(c.def), kind: 'def' });
  if (Number.isFinite(st)) out.push({ v: st, kind: shot !== undefined ? 'shot' : 'def' });
  return out;
}

/** A slider bound to a document path: it reads the value, its start and its marks; a drag sets the value (one draft
 * frame a display frame) and one op as it lifts; it follows changes made elsewhere (Undo, a reset, a paste).
 * @param {string} path @param {{ tab?: string, label?: string, readOnly?: boolean, control?: any, travel?: () => number, ruler?: boolean, fling?: boolean, sign?: string }} [o] `sign`: its drawing, when not its path's own */
export function bindSlider(path, o = {}) {
  const c = o.control || deps.controlAt(path);
  if (!c) throw new RangeError(`no control at ${path}`);
  const d = deps.doc();
  const s = slider({
    control: c, value: Number(d.get(path)), start: Number(d.startOf(path)), marks: marksOf(path), label: o.label, art: artOf(path), readOnly: o.readOnly,
    onInput: (v, how) => deps.doc().input(path, v, how.gesture),
    onCommit: (v, how) => deps.doc().commit(path, v, how.gesture),
    onCompare: (on) => deps.doc().compare([path], on),
    onActivate: () => { if (o.tab) setActive(o.tab, path); },
    swatch: o.sign ? undefined : swatchOfBand(path), travel: o.travel, ruler: o.ruler, fling: o.fling, sign: o.sign,
  });
  s.el.dataset.path = path;
  const b = { path, s };
  bound.add(b);
  if (o.tab && !active(o.tab)) activeOf[o.tab] = path;
  return s;
}
let queued = 0;
/** Every bound slider follows the document (once a display frame, never the one under the finger). */
export function refreshAll() {
  queued = 0;
  const d = deps.doc();
  for (const b of [...bound]) {
    if (!b.s.el.isConnected) { if (!document.contains(b.s.el)) bound.delete(b); continue; }
    const v = Number(d.get(b.path));
    if (Number.isFinite(v)) b.s.set(v);
    const st = Number(d.startOf(b.path));
    if (Number.isFinite(st)) b.s.setStart(st);
  }
  hooks.forEach((f) => f());
}
const hooks = /** @type {Set<() => void>} */ (new Set());
/** `fn` hears every document change (after the sliders), once a frame. @param {() => void} fn */
export const onRefresh = (fn) => { hooks.add(fn); return () => hooks.delete(fn); };
export const scheduleRefresh = () => { if (!queued) queued = requestAnimationFrame(refreshAll); };

/** Sliders of `paths` (those the engine draws) in `el`, under a sub-heading when given. @param {HTMLElement} el @param {string[]} paths
 * @param {{ tab?: string, sub?: string, labels?: Record<string, string>, one?: boolean }} [o] `one`: one to a row */
export function sliders(el, paths, o = {}) {
  const list = paths.filter((p) => deps.renders(p) && deps.controlAt(p));
  if (o.sub && list.length) el.append(h('h3', { class: 't2-sub' }, o.sub));
  // (two to a row where there is room for their names; a finger's travel stays a whole line's, so half a line is as fine as a whole one)
  const box = h('div', { class: `t2-lines${o.one ? '' : ' two'}` });
  for (const p of list) box.append(bindSlider(p, { tab: o.tab, label: o.labels?.[p], travel: o.one ? undefined : () => Math.max(300, box.clientWidth * 0.9) }).el);
  if (list.length) el.append(box);
  return list;
}

/** A section of sliders generated from the control table. `before`/`after` add the tool's own parts (a menu, a curve).
 * `also`: paths its parts set (counted, reset and compared with the sliders). `strip`: its controls as a strip of tiles (board.js) in place of rows. @param {{ id: string, title: string, tab: string, paths: string[], strip?: (el: HTMLElement) => void,
 *   also?: string[], keys?: () => HTMLElement[], before?: (el: HTMLElement) => void, after?: (el: HTMLElement) => void, open?: boolean, labels?: Record<string, string>, show?: () => boolean }} o @returns {Section} */
export function controlSection(o) {
  const all = () => [...o.paths, ...(o.also || [])].filter((p) => deps.renders(p));
  return {
    id: o.id, title: o.title, open: o.open, keys: o.keys,
    hidden: () => (o.show ? !o.show() : !all().length), paths: all,
    render: (el) => { o.before?.(el); if (o.strip) { const box = h('div', { class: 't2-in-strip' }); el.append(box); o.strip(box); } else sliders(el, o.paths, { tab: o.tab, labels: o.labels }); o.after?.(el); },
    edited: () => all().filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(all(), `${o.title} reset`),
    beforeAfter: (on) => deps.doc().compare(all(), on),
  };
}

/** A small key (an icon and/or words), 44 px tall. @param {string} label @param {() => void} run @param {{ icon?: string, text?: string, pressed?: boolean, cls?: string }} [o] */
export function key(label, run, o = {}) {
  const b = h('button', { type: 'button', title: label, class: `t2-key${o.cls ? ` ${o.cls}` : ''}`, 'aria-label': o.text ? null : label, 'aria-pressed': o.pressed === undefined ? null : String(o.pressed) },
    o.icon ? icon(o.icon, 18) : null, o.text ? h('span', {}, o.text) : null);
  b.addEventListener('click', run);
  return b;
}
/** A note in a section ("Shows after the engine update", a hint). @param {string} text */
export const note = (text) => h('p', { class: 't2-note' }, text);
/** The badge on a part shown with `?wip=1` that the engine does not draw yet. @param {string[]} paths */
export const wip = (paths) => (paths.some((p) => !deps.doc().renders(p)) ? h('p', { class: 't2-wip' }, 'Preview: the engine draws this after its update (WP3)') : null);
