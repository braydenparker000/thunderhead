// @ts-check
// The strip (docs/design/EDITOR-ARCHITECTURE.md §4.1; the owner's own pick in a working try-out, 2027-01-02: "I love the strip for the
// originality"; drawn to its finish and agreed the same day): a tab's controls side by side in one instrument. The one in
// hand stands wide open, its value large over a fine ruler (controls/slider.js); the others give way, each with its sign,
// and its name or, once moved, its value, and a red hair under it for how far. A finger that comes down on any of them has
// it at once and moves it in the same stroke; let go quickly, it runs on. What else a tab has (the curve, the mixer, the
// wheels) stands behind the tab's word (editor/more.js), not here.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { sign, signOf } from '../controls/signs.js';
import { mapping, slider } from '../controls/slider.js';
import { toolEvents, toolOf } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { active, activeEvents, bindSlider, onRefresh, setActive } from './kit.js';

/** A tile that is no slider: a tool to open (`open`: its section's id), something to do (`run`), a switch or a choice of a
 * few (a control's path: each tap takes the next). @typedef {{ id: string, title: string, icon?: string, open?: string, run?: () => void, path?: string,
 *   on?: () => boolean, tool?: boolean, edited?: () => boolean, hidden?: () => boolean }} Key `on`: whether it is on now; `tool`: one of a few
 * tools of which one is in hand (it wears the white tag) */
/** A control that is not the document's by a path (a spot's size, a colour range's width): `get` its value, `put` a new one (`done`: the
 * finger has let go; `g`: the gesture). @typedef {{ id: string, control: any, sign?: string, start: () => number, get: () => number, put: (v: number, g: string, done: boolean) => void }} Own */
/** @typedef {string | Key | Own} Item a control's path, a control of the caller's own, or a key */

/** A control of the caller's own, in full. @param {string} id @param {string} label what it is called @param {{ min?: number, max?: number, step?: number, def?: number, unit?: string,
 *   format?: (v: number) => string, start?: () => number, sign?: string, get: () => number, put: (v: number, g: string, done: boolean) => void }} o @returns {Own} */
export function own(id, label, o) {
  const def = o.def ?? 0, step = o.step || 1, min = o.min ?? 0;
  return { id, sign: o.sign || signOf(id), get: o.get, put: o.put, start: o.start || (() => def),
    control: { id, label, min, max: o.max ?? 100, step, def, fine: step / 10, unit: o.unit || '', format: o.format || ((/** @type {number} */ v) => `${min < 0 && Math.round(v) > 0 ? '+' : v < -0.5 ? '−' : ''}${Math.abs(Math.round(v))}${o.unit || ''}`) } };
}

/** Controls of the caller's own as a list of lines, two to a row where there is room for their names (the list follows what `list()` holds now).
 * @param {() => Own[]} list @param {(fn: () => void) => () => void} listen @param {{ one?: boolean }} [o] @returns {(el: HTMLElement) => void} */
export const lines = (list, listen, o = {}) => (el) => {
  const box = h('div', { class: `t2-lines${o.one ? '' : ' two'}` }), made = /** @type {Map<string, import('../controls/slider.js').Slider>} */ (new Map());
  let sig = '', stood = false;
  el.append(box);
  const draw = () => {
    const now = list(), key = now.map((c) => c.id).join();
    if (key !== sig) {
      sig = key;
      for (const s of made.values()) s.destroy(); made.clear();
      for (const c of now) made.set(c.id, slider({ control: c.control, value: c.get(), start: c.start(), sign: c.sign, travel: o.one ? undefined : () => Math.max(300, box.clientWidth * 0.9), onInput: (v, how) => c.put(v, how.gesture, false), onCommit: (v, how) => c.put(v, how.gesture, true) }));
      box.replaceChildren(...[...made.values()].map((s) => s.el)); box.hidden = !now.length;
    }
    for (const c of now) { const s = made.get(c.id); if (s && !s.dragging()) { s.setStart(c.start()); s.set(c.get()); } }
  };
  draw();
  const off = listen(() => { if (!box.isConnected) { if (stood) { off(); for (const s of made.values()) s.destroy(); made.clear(); } return; } stood = true; draw(); });
};

/** What a narrow tile calls a control whose own name is long. */
const SHORT = /** @type {Record<string, string>} */ ({ Contrast: 'Contr.', Highlights: 'Highs', Shadows: 'Shad.', Exposure: 'Expo.', Vibrance: 'Vibr.', Saturation: 'Satur.', Hardness: 'Hard.', Brightness: 'Bright', Distortion: 'Distort', 'Dark corners': 'Corners', 'Purple fringe': 'Purple', 'Green fringe': 'Green', 'Grain size': 'Size', Midpoint: 'Mid', Vignette: 'Vign.', Halation: 'Halat.', 'Edges only': 'Edges', 'Fine detail': 'Fine', 'Chrome blue': 'Blue', 'Color Chrome': 'Chrome', Sharpening: 'Sharpen', Roundness: 'Round', 'Purple hue from': 'From', 'Purple hue to': 'To', 'Green hue from': 'From', 'Green hue to': 'To', 'Black point': 'Black', 'White point': 'White', 'Shadow tint': 'Shadows', Lightness: 'Light', Luminance: 'Light', 'Lightness range': 'Lights', 'Saturation range': 'Satur.', Smoothness: 'Smooth', Uniformity: 'Even', 'Brush size': 'Size', 'Part strength': 'Strength' });

/** The board of a tab, for its tool's `peek`. `rows()` says what stands in each row now (a row may follow the tile in hand:
 * a vignette's own four controls). `labels`: a fuller name where the control's own is ambiguous out of its section.
 * `listen`: what tells it of changes, where that is not the document (the masks' store, a tool's own settings).
 * @param {string} tab @param {() => Item[][]} rows @param {Record<string, string>} [labels] @param {(fn: () => void) => () => void} [listen] @returns {(el: HTMLElement) => () => void} */
export function boardFor(tab, rows, labels = {}, listen = onRefresh) {
  const shown = (/** @type {Item} */ it) => (typeof it === 'string' ? deps.renders(it) && !!deps.controlAt(it) : 'put' in it ? true : !it.hidden?.() && (!it.path || deps.renders(it.path)));
  const idOf = (/** @type {Item} */ it) => (typeof it === 'string' ? it : it.id);
  return (el) => {
    /** @typedef {{ el: HTMLElement, set: () => void, on: (yes: boolean) => void, grab?: (e: PointerEvent) => void, destroy: () => void }} Tile */
    const tiles = /** @type {Map<string, Tile>} */ (new Map());
    const board = h('div', { class: 't2-board', role: 'group', 'aria-label': 'Controls' });
    el.replaceChildren(board);

    const isKey = (/** @type {Item} */ it) => typeof it !== 'string' && !('put' in it);
    /** @param {string | Own} it @returns {Tile} */
    const control = (it) => {
      const own = typeof it === 'string' ? null : it, p = own ? own.id : /** @type {string} */ (it);
      const c = /** @type {any} */ (own ? own.control : deps.controlAt(p)), name = labels[p] || c.label, m = mapping(c, c.unit === 'K' ? 'log' : 'linear'), zero = c.min < 0 && c.max > 0 ? m.pos(0) : 0;
      const now = () => { if (own) { const v = own.get(); return { v, moved: Math.abs(v - own.start()) > 1e-6 }; } const d = deps.doc(); return { v: Number(d.get(p)), moved: d.edited(p) }; };
      const travel = () => Math.max(260, board.clientWidth * 0.92);
      const made = () => (own ? slider({ control: c, label: name, value: own.get(), start: own.start(), sign: own.sign, travel, ruler: true, fling: true, onInput: (v, how) => own.put(v, how.gesture, false), onCommit: (v, how) => own.put(v, how.gesture, true) })
        : bindSlider(p, { tab, label: labels[p], travel, ruler: true, fling: true }));
      const mark = sign(own?.sign || signOf(p), 22), short = SHORT[name] || name, says = h('span', { class: 't2-tl-l' }, short), fill = h('i', { class: 't2-tl-fill' });
      const face = h('button', { type: 'button', class: 't2-tl-face', 'aria-label': name }, fill, mark.el, says);
      const box = h('div', { class: 't2-tl', dataset: { path: p } }, face);
      let s = /** @type {import('../controls/slider.js').Slider | null} */ (null);
      face.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); setActive(tab, p); s?.grab(e); });
      face.addEventListener('click', (e) => { if (e.detail === 0) { setActive(tab, p); s?.track.focus({ preventScroll: true }); } });   // (from a keyboard: on to its slider)
      const set = () => {
        const { v, moved } = now(), at = Math.max(0, Math.min(1, m.pos(v))), t = moved ? c.format(v) : short;
        mark.set(zero ? (at - zero) / (at < zero ? zero : 1 - zero) : 2 * at - 1);
        const rest = Math.max(0, Math.min(1, m.pos(own ? own.start() : Number(deps.doc().startOf(p)))));
        fill.style.transform = `translateX(${(Math.min(rest, at) * 100).toFixed(2)}%) scaleX(${moved ? Math.abs(at - rest).toFixed(4) : 0})`;
        if (says.textContent !== t) says.textContent = t;
        box.classList.toggle('edited', moved);
        face.setAttribute('aria-label', moved ? `${name}, ${c.format(v)}` : name);
        if (own && s) { s.setStart(own.start()); s.set(v); }
      };
      return {
        el: box, set, grab: (e) => s?.grab(e),
        on: (yes) => {
          const opened = yes && !box.classList.contains('on');
          if (yes && !s) { s = made(); box.append(s.el); }
          if (opened) s?.nod();
          box.classList.toggle('on', yes); face.tabIndex = yes ? -1 : 0;
          if (s) { s.el.inert = !yes; if (!yes) s.active(false); s.el.classList.toggle('active', yes); }   // (its strip's own mark: a strip out of sight, drawn again with the photo, does not take the row in hand elsewhere)
        },
        destroy: () => s?.destroy(),
      };
    };
    /** @param {Key} k @returns {Tile} */
    const key = (k) => {
      const c = k.path ? /** @type {any} */ (deps.controlAt(k.path)) : null, says = h('span', { class: 't2-tl-l' }, k.title);
      const face = h('button', { type: 'button', class: 't2-tl-face', 'aria-label': k.title }, k.icon ? icon(k.icon, 22) : sign(signOf(k.path || ''), 22).el, says);
      const box = h('div', { class: `t2-tl ${k.path || k.on ? 'choice' : 'door'}`, dataset: { key: k.id } }, face);
      if (k.tool) box.classList.add('tool');
      face.addEventListener('click', () => {
        if (k.path && c) {
          const d = deps.doc(), v = d.get(k.path), next = c.type === 'toggle' ? !v : c.options[(c.options.indexOf(v) + 1) % c.options.length];
          d.commit(k.path, next, '', `${k.title} ${word(c, next)}`); deps.tick('detent');
        } else if (k.open) toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab, section: k.open } }));
        else k.run?.();
      });
      return {
        el: box, on: () => {}, destroy: () => {},
        set: () => {
          const v = k.path ? deps.doc().get(k.path) : null, moved = k.edited?.() ?? (k.path ? deps.doc().edited(k.path) : edited(k.open || ''));
          box.classList.toggle('edited', moved); box.classList.toggle('lit', k.on?.() ?? (c?.type === 'toggle' && !!v));
          if (k.on) face.setAttribute('aria-pressed', String(k.on()));
          if (c) { const t = `${k.title} ${word(c, v)}`; if (face.getAttribute('aria-label') !== t) { face.setAttribute('aria-label', t); says.replaceChildren(h('b', {}, word(c, v)), ` ${k.title}`); } }
          else { face.setAttribute('aria-label', moved && k.open ? `${k.title}, changed` : k.title); if (says.textContent !== k.title) says.textContent = k.title; }
        },
      };
    };
    const word = (/** @type {any} */ c, /** @type {any} */ v) => (c.type === 'toggle' ? (v ? 'On' : 'Off') : String(v)[0].toUpperCase() + String(v).slice(1));
    const edited = (/** @type {string} */ id) => { const s = toolSection(tab, id); try { return !!s && s.edited() > 0; } catch { return false; } };

    /** Which tiles stand in which row, drawn again only when that changes: those that come slide in, one after the other. */
    let sig = '';
    const lay = (first = false) => {
      const now = rows().map((r) => r.filter(shown)).filter((r) => r.length), s = now.map((r) => r.map(idOf).join()).join('|');
      // (a row that took the place of another's: the tile in hand stays in hand while it still stands somewhere)
      if (s === sig) return;
      sig = s;
      const keep = new Set(now.flat().map(idOf)), list = now.flat().filter((it) => !isKey(it)).map(idOf);
      for (const [id, t] of tiles) if (!keep.has(id)) { t.destroy(); tiles.delete(id); }
      const at = active(tab);
      if (!list.includes(at)) { const p = /** @type {string} */ (list[0] || ''); if (first) queueMicrotask(() => setActive(tab, p)); else setActive(tab, p); }
      board.replaceChildren(...now.map((r) => {
        const row = h('div', { class: 't2-tl-row' }); let k = 0;
        for (const it of r) {
          const id = idOf(it); let t = tiles.get(id);
          if (!t) { t = isKey(it) ? key(/** @type {Key} */ (it)) : control(/** @type {string | Own} */ (it)); tiles.set(id, t); if (!first) { t.el.classList.add('in'); t.el.style.setProperty('--k', String(k++)); } }
          row.append(t.el);
        }
        return row;
      }));
      board.dataset.rows = String(now.length);
      fit();
    };
    /** How wide a closed tile and the open one are in each row: the closed ones share what the open one leaves. */
    const fit = () => {
      const W = board.clientWidth;
      if (!W) return;
      for (const r of /** @type {HTMLElement[]} */ ([...board.children])) {
        const n = r.children.length, has = r.classList.contains('has'), sml = !has ? W / n : n > 4 ? Math.max(36, Math.min(42, (W - 148) / (n - 1))) : n > 3 ? 54 : 72;
        r.style.setProperty('--sml', `${sml.toFixed(2)}px`); r.style.setProperty('--big', `${(has ? W - 2 - sml * (n - 1) : W / n).toFixed(2)}px`);
      }
    };
    const wide = new ResizeObserver(fit); wide.observe(board);
    const fill = () => { for (const t of tiles.values()) t.set(); };
    const mark = () => {
      const at = active(tab);
      for (const [id, t] of tiles) t.on(id === at);
      for (const r of board.children) r.classList.toggle('has', !!r.querySelector('.t2-tl.on'));
      fit();
    };
    lay(true); mark(); fill();
    const hear = (/** @type {Event} */ e) => { if (/** @type {CustomEvent} */ (e).detail.tab !== tab) return; lay(); mark(); fill(); };
    activeEvents.addEventListener('active', hear);
    const end = () => { activeEvents.removeEventListener('active', hear); off(); wide.disconnect(); for (const t of tiles.values()) t.destroy(); tiles.clear(); };
    let stood = false;   // (one in a section goes when its tab is drawn afresh)
    const off = listen(() => { if (!board.isConnected) { if (stood) end(); return; } stood = true; lay(); mark(); fill(); });
    return end;
  };
}
/** A section of a tab by its id. @param {string} tab @param {string} id */
const toolSection = (tab, id) => toolOf(tab)?.sections.find((s) => s.id === id);
/** A door to a section of the same tab, for its menu. @param {string} open @param {string} title @param {{ icon?: string, sign?: string, mini?: string, says?: () => string }} [o] @returns {import('../editor/sheet.js').Door} */
export const door = (open, title, o = {}) => ({ id: open, title, open, ...o, says: o.says || (() => { for (const t of TABS) { const s = toolSection(t, open); if (s) return s.edited() ? 'On' : ''; } return ''; }), hidden: () => toolSectionHidden(open) });
const toolSectionHidden = (/** @type {string} */ id) => { for (const t of TABS) { const s = toolSection(t, id); if (s) return !!s.hidden?.(); } return true; };
const TABS = ['light', 'color', 'detail', 'effects', 'optics'];
