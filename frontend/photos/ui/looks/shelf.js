// @ts-check
// The shelf the profiles stand on: each a roll of film (roll.js) with its name under it, the one in the camera lifted and named on
// a white tag. Pushed along, the rolls turn as they pass, as things on a shelf do; one that is picked twists round to face
// you. The same calls as the strip of pictures (strip.js), so the Looks tab fills either one alike.
import { h, env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { roll } from './roll.js';

/** @typedef {import('./strip.js').Tile} Tile */
/** @param {{ label: string, empty?: string, grid?: boolean, tall?: number }} o */
export function shelf(o) {
  const row = h('div', { class: `t2-shelf${o.grid ? ' grid' : ''}`, role: 'listbox', 'aria-label': o.label }), still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** @typedef {{ t: Tile, b: HTMLElement, w: HTMLElement, r: ReturnType<typeof roll>, twist: number }} Stood `w`: what stands on the shelf: the roll, in the grid with its star */
  let stood = /** @type {Stood[]} */ ([]), raf = 0, ids = '';
  const kept = /** @type {Map<string, Stood>} */ (new Map());
  /** Each roll turned by where it stands: those to the right show their left side, as from the middle of the shelf. */
  const turn = () => {
    raf = 0;
    const w = row.clientWidth, x0 = row.scrollLeft + w / 2;
    if (!w) return;
    let more = false;
    for (const s of stood) {
      const d = (s.w.offsetLeft + s.w.offsetWidth / 2 - x0) / (w / 2);
      if (Math.abs(d) > 1.4) { s.twist = 0; continue; }
      s.r.turn((o.grid ? 14 : 28) * d + 34 * s.twist);
      if (s.twist) more = true;
    }
    if (more) ask();
  };
  const ask = () => { if (!raf) raf = requestAnimationFrame(turn); };
  row.addEventListener('scroll', () => { if (!still()) ask(); }, { passive: true });
  new ResizeObserver(ask).observe(row);
  /** The one just picked swings round and settles. @param {Stood} s */
  const twist = (s) => {
    if (still()) return;
    const t0 = performance.now(), go = () => { const t = (performance.now() - t0) / 1000; s.twist = t > 0.9 || !s.b.isConnected ? 0 : Math.exp(-5 * t) * Math.sin(13 * t); ask(); if (s.twist) requestAnimationFrame(go); };
    requestAnimationFrame(go);
  };
  const mark = () => { for (const s of stood) { const on = !!s.t.on; if (on && !s.b.classList.contains('on') && ids) twist(s); s.b.classList.toggle('on', on); s.b.setAttribute('aria-selected', String(on)); } };
  return {
    el: row,
    /** @param {Tile[]} tiles */
    set(tiles) {
      const now = tiles.map((t) => `${t.id}${t.fav ? '*' : ''}`).join('|');
      if (now === ids && ids) { stood.forEach((s, i) => { s.t = tiles[i]; }); mark(); return; }   // (only which one is on)
      const first = !ids;
      if (!tiles.length) { ids = ''; stood = []; row.replaceChildren(h('p', { class: 't2-empty' }, o.empty || 'None yet')); return; }
      stood = tiles.map((t) => {
        const was = kept.get(t.id);
        if (was) { was.t = t; return was; }
        const r = roll(t.name, o.tall || 108), b = h('button', { type: 'button', role: 'option', class: 't2-roll-b', dataset: { id: t.id } }, r.el, h('span', { class: 't2-roll-n' }, h('span', {}, t.name)));
        const s = { t, b, w: b, r, twist: 0 };
        b.addEventListener('click', () => { s.t.pick(); env.tick('detent'); if (!o.grid) row.scrollTo({ left: s.w.offsetLeft + s.w.offsetWidth / 2 - row.clientWidth / 2, behavior: still() ? 'auto' : 'smooth' }); });
        kept.set(t.id, s);
        return s;
      });
      row.replaceChildren(...stood.map((s) => {
        s.w = s.b;
        if (!o.grid || !s.t.star) return s.b;
        const k = h('button', { type: 'button', class: `t2-tile-star${s.t.fav ? ' on' : ''}`, 'aria-label': `${s.t.fav ? 'Remove' : 'Add'} ${s.t.name} ${s.t.fav ? 'from' : 'to'} favourites`, 'aria-pressed': String(!!s.t.fav) }, icon('star', 18));
        k.addEventListener('click', () => s.t.star?.());
        s.w = h('div', { class: 't2-roll-w' }, s.b, k);
        return s.w;
      }));
      ids = first ? '' : now; mark(); ids = now;
      if (first && !o.grid) requestAnimationFrame(() => { const on = stood.find((s) => s.t.on); if (on) row.scrollLeft = on.w.offsetLeft + on.w.offsetWidth / 2 - row.clientWidth / 2; ask(); });
      ask();
    },
    update() { /* a roll wears no picture */ },
    refresh() { ask(); },
  };
}
