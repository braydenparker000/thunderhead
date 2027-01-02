// @ts-check
// The strip (docs/design/EDITOR-ARCHITECTURE.md §4.1; the owner's own pick in a working try-out, 2027-01-02: "I love the strip for the
// originality"): a tab's controls side by side as tiles, in one row or two. The tile in hand opens wide: its name over its
// number, the tile itself the track (controls/slider.js); the others give way, each with its sign, and its name or, once
// moved, its value. A finger that comes down on any tile has it at once and moves it in the same stroke. Beside the
// controls stand the tab's larger tools (the curve, the mixer, the wheels) as doors: a tap opens that tool alone over the
// sheet (editor/sheet.js `openSection`). So every tool of a tab is in reach from the sheet's lowest height.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { sign, signOf } from '../controls/signs.js';
import { mapping } from '../controls/slider.js';
import { toolEvents, toolOf } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { active, activeEvents, bindSlider, onRefresh, setActive } from './kit.js';

/** A tile that is no slider: a tool to open (`open`: its section's id), something to do (`run`), a switch or a choice of a
 * few (a control's path: each tap takes the next). @typedef {{ id: string, title: string, icon?: string, open?: string, run?: () => void, path?: string,
 *   on?: () => boolean, edited?: () => boolean, hidden?: () => boolean }} Key */
/** @typedef {string | Key} Item a control's path, or a key */

/** What a narrow tile calls a control whose own name is long. */
const SHORT = /** @type {Record<string, string>} */ ({ Highlights: 'Highs', Saturation: 'Satur.', Brightness: 'Bright', 'Chrome blue': 'Blue', 'Color Chrome': 'Chrome', Sharpening: 'Sharpen', Roundness: 'Round', 'Purple hue from': 'From', 'Purple hue to': 'To', 'Green hue from': 'From', 'Green hue to': 'To' });

/** The board of a tab, for its tool's `peek`. `rows()` says what stands in each row now (a row may follow the tile in hand:
 * a vignette's own four controls). `labels`: a fuller name where the control's own is ambiguous out of its section.
 * @param {string} tab @param {() => Item[][]} rows @param {Record<string, string>} [labels] @returns {(el: HTMLElement) => () => void} */
export function boardFor(tab, rows, labels = {}) {
  const shown = (/** @type {Item} */ it) => (typeof it === 'string' ? deps.renders(it) && !!deps.controlAt(it) : !it.hidden?.() && (!it.path || deps.renders(it.path)));
  const idOf = (/** @type {Item} */ it) => (typeof it === 'string' ? it : it.id);
  return (el) => {
    /** @typedef {{ el: HTMLElement, set: () => void, on: (yes: boolean) => void, grab?: (e: PointerEvent) => void, destroy: () => void }} Tile */
    const tiles = /** @type {Map<string, Tile>} */ (new Map());
    const board = h('div', { class: 't2-board', role: 'group', 'aria-label': 'Controls' });
    el.replaceChildren(board);

    /** @param {string} p @returns {Tile} */
    const control = (p) => {
      const c = /** @type {any} */ (deps.controlAt(p)), name = labels[p] || c.label, m = mapping(c, c.unit === 'K' ? 'log' : 'linear'), zero = c.min < 0 && c.max > 0 ? m.pos(0) : 0;
      const mark = sign(signOf(p), 24), short = SHORT[name] || name, says = h('span', { class: 't2-tl-l' }, short), fill = h('i', { class: 't2-tl-fill' });
      const face = h('button', { type: 'button', class: 't2-tl-face', 'aria-label': name }, fill, mark.el, says);
      const box = h('div', { class: 't2-tl', dataset: { path: p } }, face);
      let s = /** @type {import('../controls/slider.js').Slider | null} */ (null);
      face.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); setActive(tab, p); s?.grab(e); });
      face.addEventListener('click', (e) => { if (e.detail === 0) { setActive(tab, p); s?.track.focus({ preventScroll: true }); } });   // (from a keyboard: on to its slider)
      const set = () => {
        const d = deps.doc(), v = Number(d.get(p)), at = Math.max(0, Math.min(1, m.pos(v))), moved = d.edited(p), t = moved ? c.format(v) : short;
        mark.set(zero ? (at - zero) / (at < zero ? zero : 1 - zero) : 2 * at - 1);
        fill.style.transform = `translateX(${(Math.min(zero, at) * 100).toFixed(2)}%) scaleX(${moved ? Math.abs(at - zero).toFixed(4) : 0})`;
        if (says.textContent !== t) says.textContent = t;
        box.classList.toggle('edited', moved);
        face.setAttribute('aria-label', moved ? `${name}, ${c.format(v)}` : name);
      };
      return {
        el: box, set, grab: (e) => s?.grab(e),
        on: (yes) => {
          if (yes && !s) { s = bindSlider(p, { tab, label: labels[p], travel: () => board.clientWidth - 24 }); box.append(s.el); }
          box.classList.toggle('on', yes); face.tabIndex = yes ? -1 : 0;
          if (s) { s.el.inert = !yes; s.active(yes); }
        },
        destroy: () => s?.destroy(),
      };
    };
    /** @param {Key} k @returns {Tile} */
    const key = (k) => {
      const c = k.path ? /** @type {any} */ (deps.controlAt(k.path)) : null, says = h('span', { class: 't2-tl-l' }, k.title);
      const face = h('button', { type: 'button', class: 't2-tl-face', 'aria-label': k.title }, k.icon ? icon(k.icon, 24) : sign(signOf(k.path || ''), 24).el, says);
      const box = h('div', { class: `t2-tl ${k.path ? 'choice' : 'door'}`, dataset: { key: k.id } }, face);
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
          if (c) { const t = `${k.title} ${word(c, v)}`; if (face.getAttribute('aria-label') !== t) { face.setAttribute('aria-label', t); says.replaceChildren(h('b', {}, word(c, v)), ` ${k.title}`); } }
          else face.setAttribute('aria-label', moved ? `${k.title}, changed` : k.title);
        },
      };
    };
    const word = (/** @type {any} */ c, /** @type {any} */ v) => (c.type === 'toggle' ? (v ? 'On' : 'Off') : String(v)[0].toUpperCase() + String(v).slice(1));
    const edited = (/** @type {string} */ id) => { const s = toolSection(tab, id); try { return !!s && s.edited() > 0; } catch { return false; } };

    /** Which tiles stand in which row, drawn again only when that changes: those that come slide in, one after the other. */
    let sig = '';
    const lay = (first = false) => {
      const now = rows().map((r) => r.filter(shown)).filter((r) => r.length), s = now.map((r) => r.map(idOf).join()).join('|');
      if (s === sig) return;
      sig = s;
      const keep = new Set(now.flat().map(idOf)), list = now.flat().filter((it) => typeof it === 'string');
      for (const [id, t] of tiles) if (!keep.has(id)) { t.destroy(); tiles.delete(id); }
      const at = active(tab);
      if (!list.includes(at)) { const p = /** @type {string} */ (list[0] || ''); if (first) queueMicrotask(() => setActive(tab, p)); else setActive(tab, p); }
      board.replaceChildren(...now.map((r) => {
        const row = h('div', { class: 't2-tl-row' }); let k = 0;
        for (const it of r) {
          const id = idOf(it); let t = tiles.get(id);
          if (!t) { t = typeof it === 'string' ? control(it) : key(it); tiles.set(id, t); if (!first) { t.el.classList.add('in'); t.el.style.setProperty('--k', String(k++)); } }
          row.append(t.el);
        }
        return row;
      }));
      board.dataset.rows = String(now.length);
    };
    const fill = () => { for (const t of tiles.values()) t.set(); };
    const mark = () => {
      const at = active(tab);
      for (const [id, t] of tiles) t.on(id === at);
      for (const r of board.children) r.classList.toggle('has', !!r.querySelector('.t2-tl.on'));
    };
    lay(true); mark(); fill();
    const hear = (/** @type {Event} */ e) => { if (/** @type {CustomEvent} */ (e).detail.tab !== tab) return; lay(); mark(); fill(); };
    activeEvents.addEventListener('active', hear);
    const off = onRefresh(() => { lay(); mark(); fill(); });
    return () => { activeEvents.removeEventListener('active', hear); off(); for (const t of tiles.values()) t.destroy(); tiles.clear(); };
  };
}
/** A section of a tab by its id. @param {string} tab @param {string} id */
const toolSection = (tab, id) => toolOf(tab)?.sections.find((s) => s.id === id);
/** A door to a section of the same tab. @param {string} open @param {string} title @param {string} ic @returns {Key} */
export const door = (open, title, ic) => ({ id: `door:${open}`, title, icon: ic, open, hidden: () => !!toolSectionHidden(open) });
const toolSectionHidden = (/** @type {string} */ id) => { for (const t of ['light', 'color', 'detail', 'effects', 'optics']) { const s = toolSection(t, id); if (s) return s.hidden?.(); } return true; };
