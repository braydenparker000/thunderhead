// @ts-check
// A row of look tiles (docs/design/EDITOR-ARCHITECTURE.md §4.11: boards/Strip.js kept, moved): each a small picture of
// the open photo wearing the look (app/tiles.js through deps: made one at a time when the page is idle, never while a
// finger works a control), its name under it, the one on marked, a star to keep it among the favourites. A tile asks for
// its picture only once it scrolls into view, so a long list of looks costs only what is seen.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

/** @typedef {{ id: string, name: string, tag?: string, on?: boolean, fav?: boolean, src: () => string, pick: () => void, star?: () => void }} Tile */

/** A strip of tiles. `refresh()` asks each seen tile for its picture again (one made since). @param {{ label: string, empty?: string }} o */
export function strip(o) {
  const row = h('div', { class: 't2-strip', role: 'listbox', 'aria-label': o.label });
  const seen = /** @type {Set<Element>} */ (new Set());
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) { if (e.isIntersecting) { seen.add(e.target); paint(/** @type {HTMLElement} */ (e.target)); } else seen.delete(e.target); } }, { root: row, rootMargin: '0px 200px' }) : null;
  /** @type {Map<Element, Tile>} */
  const byEl = new Map();
  const paint = (/** @type {HTMLElement} */ el) => {
    const t = byEl.get(el), img = /** @type {HTMLImageElement} */ (el.querySelector('img'));
    if (!t || !img) return;
    const src = t.src();
    if (src && img.getAttribute('src') !== src) img.src = src;
  };
  return {
    el: row,
    /** @param {Tile[]} tiles */
    set(tiles) {
      io?.disconnect(); byEl.clear(); seen.clear();
      if (!tiles.length) { row.replaceChildren(h('p', { class: 't2-empty' }, o.empty || 'None yet')); return; }
      row.replaceChildren(...tiles.map((t) => {
        const img = h('img', { alt: '', class: 't2-tile-img', decoding: 'async' });
        const b = h('button', { type: 'button', role: 'option', class: `t2-tile${t.on ? ' on' : ''}`, 'aria-selected': String(!!t.on), dataset: { id: t.id } },
          h('span', { class: 't2-tile-pic' }, img, t.tag ? h('span', { class: 't2-tile-tag' }, t.tag) : null), h('span', { class: 't2-tile-name' }, t.name));
        b.addEventListener('click', t.pick);
        const wrap = h('div', { class: 't2-tile-wrap' }, b);
        if (t.star) {
          const s = h('button', { type: 'button', class: `t2-tile-star${t.fav ? ' on' : ''}`, 'aria-label': `${t.fav ? 'Remove' : 'Add'} ${t.name} ${t.fav ? 'from' : 'to'} favourites`, 'aria-pressed': String(!!t.fav) }, icon(t.fav ? 'star-fill' : 'star', 16));
          s.addEventListener('click', (e) => { e.stopPropagation(); t.star?.(); });
          wrap.append(s);
        }
        byEl.set(b, t);
        if (io) io.observe(b); else paint(b);
        return wrap;
      }));
      if (!io) for (const b of byEl.keys()) paint(/** @type {HTMLElement} */ (b));
    },
    refresh() { for (const el of seen) paint(/** @type {HTMLElement} */ (el)); },
  };
}
