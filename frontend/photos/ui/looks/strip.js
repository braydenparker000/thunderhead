// @ts-check
// A row of look tiles (docs/design/EDITOR-ARCHITECTURE.md §4.11: boards/Strip.js kept, moved): each a small picture of
// the open photo wearing the look (app/tiles.js through deps: made one at a time when the page is idle, never while a
// finger works a control), its name under it, the one on marked, a star to keep it among the favourites. A tile asks for
// its picture only once it scrolls into view, so a long list of looks costs only what is seen.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

/** @typedef {{ id: string, tileKey?: string, name: string, tag?: string, on?: boolean, fav?: boolean, src: () => string, pick: () => void, star?: () => void, icon?: string }} Tile `icon`: a key among the
 * pictures (Save, Import) */

/** A strip (or grid when `o.grid`) of tiles. `refresh()` asks each seen tile for its picture again; `update(key, url)`
 * updates only the single matching tile in place when a background tile finishes.
 * @param {{ label: string, empty?: string, grid?: boolean, onScroll?: (active: boolean) => void }} o */
export function strip(o) {
  const row = h('div', { class: o.grid ? 't2-strip t2-strip-grid' : 't2-strip', role: 'listbox', 'aria-label': o.label });
  const seen = /** @type {Set<Element>} */ (new Set());
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) { if (e.isIntersecting) { seen.add(e.target); paint(/** @type {HTMLElement} */ (e.target)); } else seen.delete(e.target); } }, o.grid ? { root: null, rootMargin: '120px 0px' } : { root: row, rootMargin: '0px 120px' }) : null;
  /** @type {Map<Element, Tile>} */
  const byEl = new Map();
  /** @type {Map<string, HTMLImageElement>} */
  const byKey = new Map();
  let scrollT = 0;
  if (o.onScroll) {
    const bump = () => {
      if (!scrollT) o.onScroll?.(true);
      clearTimeout(scrollT);
      scrollT = window.setTimeout(() => { scrollT = 0; o.onScroll?.(false); }, 140);
    };
    row.addEventListener('scroll', bump, { passive: true });
    if (o.grid) {
      let host = /** @type {Element | null} */ (null);
      const bindHost = () => {
        const next = row.closest('.t2-sheet-body');
        if (next && next !== host) { host?.removeEventListener('scroll', bump); host = next; host.addEventListener('scroll', bump, { passive: true }); }
      };
      requestAnimationFrame(bindHost);
    }
  }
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
      io?.disconnect(); byEl.clear(); byKey.clear(); seen.clear();
      if (!tiles.length) { row.replaceChildren(h('p', { class: 't2-empty' }, o.empty || 'None yet')); return; }
      row.replaceChildren(...tiles.map((t) => {
        if (t.icon) { const k = h('button', { type: 'button', class: 't2-tile key', dataset: { id: t.id } }, icon(t.icon, 24), h('span', {}, t.name)); k.addEventListener('click', t.pick); return h('div', { class: 't2-tile-wrap' }, k); }
        const img = h('img', { alt: '', class: 't2-tile-img', decoding: 'async' });
        const b = h('button', { type: 'button', role: 'option', class: `t2-tile${t.on ? ' on' : ''}`, 'aria-selected': String(!!t.on), dataset: { id: t.id } },
          h('span', { class: 't2-tile-pic' }, img, t.tag ? h('span', { class: 't2-tile-tag' }, t.tag) : null), h('span', { class: 't2-tile-name' }, t.name));
        b.addEventListener('click', t.pick);
        const wrap = h('div', { class: 't2-tile-wrap' }, b);
        if (t.star) {
          const s = h('button', { type: 'button', class: `t2-tile-star${t.fav ? ' on' : ''}`, 'aria-label': `${t.fav ? 'Remove' : 'Add'} ${t.name} ${t.fav ? 'from' : 'to'} favourites`, 'aria-pressed': String(!!t.fav), 'data-over': '' }, icon(t.fav ? 'star-fill' : 'star', 16));   // (data-over: laid on the tile's corner on purpose, th/report/watch.js)
          s.addEventListener('click', (e) => { e.stopPropagation(); t.star?.(); });
          wrap.append(s);
        }
        byEl.set(b, t);
        if (t.tileKey) byKey.set(t.tileKey, img);
        if (io) io.observe(b); else paint(b);
        return wrap;
      }));
      if (!io) for (const b of byEl.keys()) paint(/** @type {HTMLElement} */ (b));
    },
    /** Updates a single tile image in place without refreshing other tiles or re-rendering panels. @param {string} key @param {string} url */
    update(key, url) {
      const img = byKey.get(key);
      if (img && url && img.getAttribute('src') !== url) img.src = url;
    },
    refresh() { for (const el of seen) paint(/** @type {HTMLElement} */ (el)); },
  };
}
