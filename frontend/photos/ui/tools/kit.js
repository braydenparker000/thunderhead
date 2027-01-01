// @ts-check
// What the tools are made of (docs/design/EDITOR-ARCHITECTURE.md §4.2, §4.3): sliders generated from the document's
// control table (doc/controls.js CONTROLS, through ui/editor/deps.js), bound to the open photo's document, grouped into
// sections with an edited count, a reset and a before/after; the tab's peek row (its most-used controls as dials over
// the active one's slider); the active control per tab, which the Dial input mode turns. A control the engine does not
// draw yet is left out (no dead controls): `deps.renders(path)`.
import { slider } from '../controls/slider.js';
import { h } from '../controls/h.js';
import { toneDisc } from '../controls/tone.js';
import { icon } from '../controls/icons.js';
import * as deps from '../editor/deps.js';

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

// The colour each mixer band stands for (hue in degrees): its rows' tracks are drawn in it.
export const BAND_HUE = /** @type {Record<string, number>} */ ({ red: 0, orange: 30, yellow: 55, green: 120, aqua: 180, blue: 220, purple: 275, magenta: 320 });
const hsl = (/** @type {number} */ hh, s = 70, l = 50) => `hsl(${((hh % 360) + 360) % 360} ${s}% ${l}%)`;
/** Track art where colour explains the control (§4.3). @param {string} path @returns {string | undefined} */
export function artOf(path) {
  if (path === 'wb.temp' || path.endsWith('.temp')) return 'linear-gradient(90deg,#2d5fd0,#7ea6ea 30%,#d9dde4 44%,#ecd9a8 56%,#f0b23c 78%,#e7831c)';
  if (path === 'wb.tint' || path.endsWith('.tint')) return 'linear-gradient(90deg,#3c9c48,#9cc9a0 35%,#d5d5d5 50%,#d8a3d4 65%,#b748b0)';
  const m = /^color\.mixer\.(\w+)\.([hsl])$/.exec(path);
  if (m) {
    const b = BAND_HUE[m[1]] ?? 0;
    if (m[2] === 'h') return `linear-gradient(90deg,${hsl(b - 40)},${hsl(b)},${hsl(b + 40)})`;
    if (m[2] === 's') return `linear-gradient(90deg,${hsl(b, 0, 52)},${hsl(b, 85, 50)})`;
    return `linear-gradient(90deg,${hsl(b, 60, 14)},${hsl(b, 70, 48)},${hsl(b, 70, 82)})`;
  }
  const bw = /^color\.bw\.mix\.(\w+)$/.exec(path);   // a B&W mix row: its colour going from dark grey to light grey
  if (bw) { const b = BAND_HUE[bw[1]] ?? 0; return `linear-gradient(90deg,#1c1c1c,${hsl(b, 55, 46)},#e6e6e6)`; }
  if (/\.h$/.test(path) && path.startsWith('color.grading')) return `linear-gradient(90deg,${[0, 60, 120, 180, 240, 300, 360].map((x) => hsl(x, 70, 50)).join(',')})`;
  if (path === 'presence.saturation' || path === 'presence.vibrance') return 'linear-gradient(90deg,#6c6c6c,#9a8f86 50%,#d9583d 75%,#2f9be0)';
  if (path === 'light.exposure') return 'linear-gradient(90deg,#0b0b0b,#6d6d6d 50%,#f4f4f4)';
  return undefined;
}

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
 * @param {string} path @param {{ tab?: string, label?: string, readOnly?: boolean, control?: any }} [o] */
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
 * @param {{ tab?: string, sub?: string, labels?: Record<string, string> }} [o] */
export function sliders(el, paths, o = {}) {
  const list = paths.filter((p) => deps.renders(p) && deps.controlAt(p));
  if (o.sub && list.length) el.append(h('h3', { class: 't2-sub' }, o.sub));
  for (const p of list) el.append(bindSlider(p, { tab: o.tab, label: o.labels?.[p] }).el);
  return list;
}

/** A section of sliders generated from the control table. `before`/`after` add the tool's own parts (a menu, a curve).
 * `also`: paths its parts set (counted, reset and compared with the sliders). @param {{ id: string, title: string, tab: string, paths: string[],
 *   also?: string[], keys?: () => HTMLElement[], before?: (el: HTMLElement) => void, after?: (el: HTMLElement) => void, open?: boolean, labels?: Record<string, string>, show?: () => boolean }} o @returns {Section} */
export function controlSection(o) {
  const all = () => [...o.paths, ...(o.also || [])].filter((p) => deps.renders(p));
  return {
    id: o.id, title: o.title, open: o.open, keys: o.keys,
    hidden: () => (o.show ? !o.show() : !all().length),
    render: (el) => { o.before?.(el); sliders(el, o.paths, { tab: o.tab, labels: o.labels }); o.after?.(el); },
    edited: () => all().filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(all(), `${o.title} reset`),
    beforeAfter: (on) => deps.doc().compare(all(), on),
  };
}

/** The peek height of a tab (§4.1): its most-used controls as dials (a drawing of the tones it moves, a red arc on the rim
 * for how far: controls/tone.js; its name under it), and the active one's value and slider under them, the name said
 * once. A tap on a dial makes it the active one; on the active one, two taps put it back and a hold shows the photo
 * without it, as the slider's own label does in the full list. `labels`: a fuller name where the control's own is
 * ambiguous out of its section (two Amounts). @param {string} tab @param {string[]} paths @param {Record<string, string>} [labels]
 * @returns {(el: HTMLElement) => () => void} */
export function peekFor(tab, paths, labels = {}) {
  return (el) => {
    const list = paths.filter((p) => deps.renders(p) && deps.controlAt(p));
    if (!active(tab) || !list.includes(active(tab))) activeOf[tab] = list[0] || '';
    const chips = h('div', { class: 't2-chips', role: 'tablist', 'aria-label': 'Controls' });
    const slot = h('div', { class: 't2-peek-slider' });
    el.replaceChildren(chips, slot);
    /** @type {Map<string, HTMLElement>} */
    const byPath = new Map(), discs = /** @type {Map<string, ReturnType<typeof toneDisc>>} */ (new Map());
    for (const p of list) {
      const c = /** @type {any} */ (deps.controlAt(p));
      const disc = toneDisc(p); discs.set(p, disc);
      const b = h('button', { type: 'button', role: 'tab', class: 't2-chip', 'aria-selected': 'false', dataset: { path: p } }, disc.el, h('span', { class: 't2-chip-l' }, labels[p] || c.label));
      let held = false, showing = false, last = -1e9, timer = 0;   // (held: the click that ends a hold is not a tap)
      const letGo = () => { clearTimeout(timer); if (showing) { showing = false; deps.doc().compare([p], false); } };
      b.addEventListener('pointerdown', () => { held = false; clearTimeout(timer); timer = window.setTimeout(() => { if (p === active(tab) && deps.doc().edited(p)) { held = showing = true; deps.doc().compare([p], true); } }, 350); });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, letGo);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        if (held) { held = false; return; }
        if (p === active(tab) && e.timeStamp - last < 320 && deps.doc().edited(p)) { last = -1e9; deps.doc().reset([p], `${labels[p] || c.label} reset`); return; }
        last = e.timeStamp; setActive(tab, p);
      });
      chips.append(b); byPath.set(p, b);
    }
    let s = /** @type {Slider | null} */ (null);
    const fill = () => {
      const d = deps.doc();
      for (const [p, b] of byPath) {
        const c = /** @type {any} */ (deps.controlAt(p)), on = p === active(tab), edited = d.edited(p), v = Number(d.get(p)), st = Number(d.startOf(p)), way = v > st ? c.max - st : st - c.min;
        discs.get(p)?.set(edited && way ? (v - st) / way : 0);
        b.setAttribute('aria-label', `${labels[p] || c.label}${edited ? `, ${c.format(Number(d.get(p)))}` : ''}`);
        b.classList.toggle('edited', edited); b.setAttribute('aria-selected', String(on)); b.classList.toggle('on', on);
      }
    };
    const showActive = () => {
      s?.destroy();
      const p = active(tab);
      s = p ? bindSlider(p, { tab, label: labels[p] }) : null;
      if (s) slot.replaceChildren(s.el);
      fill();
      byPath.get(p)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    showActive();
    const hear = (/** @type {Event} */ e) => { if (/** @type {CustomEvent} */ (e).detail.tab === tab) showActive(); };
    activeEvents.addEventListener('active', hear);
    const off = onRefresh(fill);
    return () => { activeEvents.removeEventListener('active', hear); off(); s?.destroy(); };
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
