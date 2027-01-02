// @ts-check
// The shelf the profiles stand on: each a roll of film (roll.js). In the small sheet they turn under the finger: the one in the
// middle is the one in the camera, named under the shelf; pushed, they run on and come to rest on a roll, each turning as it
// passes, and the photo takes the film once they rest (never one for every roll that went by). In the list of all, they stand
// four to a row. The same calls as the strip of pictures (strip.js), so the Looks tab fills either one alike.
import { h, env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { spring } from '../controls/spring.js';
import { roll, wordsOf } from './roll.js';

/** @typedef {import('./strip.js').Tile} Tile */
/** @param {{ label: string, empty?: string, grid?: boolean, tall?: number }} o */
export const shelf = (o) => (o.grid ? standing(o) : turning(o));

/** How far apart the rolls are (px), and how long they rest before the photo takes the one in the middle (ms). */
const PX = 74, REST = 140, SLOP = 5;
const mod = (/** @type {number} */ a, /** @type {number} */ n) => ((a % n) + n) % n;

/** The rolls in the small sheet, turned by the finger. @param {{ label: string, empty?: string, tall?: number }} o */
function turning(o) {
  const car = h('div', { class: 't2-car', role: 'listbox', 'aria-label': o.label, tabindex: '0', 'data-drag': '' }), name = h('b', {}), line = h('span', {});
  const el = h('div', { class: 't2-shelf-t' }, car, h('div', { class: 't2-cap', 'aria-live': 'polite' }, name, line));
  /** @typedef {{ t: Tile, b: HTMLElement, r: ReturnType<typeof roll>, hid: boolean }} Stood */
  let stood = /** @type {Stood[]} */ ([]), ids = '', now = -1, rest = 0, held = false;
  const kept = /** @type {Map<string, Stood>} */ (new Map());
  const loops = () => stood.length > 7, n = () => stood.length, at = (/** @type {number} */ i) => (loops() ? mod(i, n()) : Math.max(0, Math.min(n() - 1, i)));
  const P = spring(0, () => lay(), { k: 190, c: 25, end: 0.0015 });
  function lay() {
    const N = n();
    stood.forEach((s, i) => {
      let d = i - P.x;
      if (loops()) d = mod(d + N / 2, N) - N / 2;
      const a = Math.abs(d), hid = a > 3.6;
      if (hid !== s.hid) { s.hid = hid; s.b.style.visibility = hid ? 'hidden' : ''; }
      if (hid) return;
      s.b.style.transform = `translateX(calc(-50% + ${(d * PX + Math.sign(d) * Math.min(1, a) * 8).toFixed(2)}px)) scale(${(1.12 - 0.3 * Math.min(1, a) - 0.05 * Math.min(3, Math.max(0, a - 1))).toFixed(4)})`;
      s.b.style.opacity = Math.max(0, 1 - 0.24 * a).toFixed(3); s.b.style.zIndex = String(20 - Math.round(a * 2));
      s.r.turn(-d * 13);
    });
  }
  const say = () => {
    const t = stood[now]?.t;
    stood.forEach((s, i) => { s.b.classList.toggle('on', i === now); s.b.setAttribute('aria-selected', String(i === now)); });
    name.textContent = t?.name || ''; line.textContent = t ? [wordsOf(t.name), t.tag].filter(Boolean).join(' · ') : '';
  };
  /** The photo takes the roll in the middle, once it has rested there. */
  const settle = (ms = REST) => { clearTimeout(rest); rest = window.setTimeout(() => { if (held) return; const s = stood[now]; if (s && !s.t.on) s.t.pick(); }, ms); };
  const pass = (/** @type {number} */ i) => { const q = at(i); if (q === now) return; now = q; env.tick('detent'); say(); };
  const go = (/** @type {number} */ i) => { P.to(loops() ? Math.round(i) : at(Math.round(i))); pass(Math.round(P.t)); settle(); };
  // ---- the finger
  let id = -1, x = 0, x0 = 0, went = 0, t0 = 0, v = 0, was = 0;
  const down = (/** @type {PointerEvent} */ e) => {
    if (id >= 0 || (e.pointerType === 'mouse' && e.button)) return;
    id = e.pointerId; x = x0 = e.clientX; went = v = 0; t0 = e.timeStamp; held = true; was = P.x; clearTimeout(rest); P.stop(); P.t = P.x;
    try { car.setPointerCapture(id); } catch { /* gone */ }
  };
  const move = (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== id) return;
    const d = e.clientX - x, dt = Math.max(1, e.timeStamp - t0); x = e.clientX; t0 = e.timeStamp; went += Math.abs(d); v = v * 0.5 + (d / dt) * 0.5;
    if (went < SLOP) return;
    let q = was - (x - x0) / PX;
    if (!loops()) { const m = n() - 1; if (q < 0) q *= 0.35; else if (q > m) q = m + (q - m) * 0.35; }
    P.x = P.t = q; lay(); pass(Math.round(q));
  };
  const up = (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== id) return;
    id = -1; held = false;
    if (e.type === 'pointercancel') { go(Math.round(P.x)); return; }
    if (went < SLOP) { const r = car.getBoundingClientRect(), d = x0 - r.left - r.width / 2; go(Math.round(P.x + (d - Math.sign(d) * Math.min(8, Math.abs(d))) / PX)); return; }
    if (e.timeStamp - t0 > 60) v = 0;
    go(P.x - Math.max(-6, Math.min(6, (v * 190) / PX)));   // (pushed: it runs on as far as the push was quick)
  };
  car.addEventListener('pointerdown', down); car.addEventListener('pointermove', move); car.addEventListener('pointerup', up); car.addEventListener('pointercancel', up);
  car.addEventListener('wheel', (e) => { const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; if (!d || !n()) return; e.preventDefault(); if (e.timeStamp - t0 < 90) return; t0 = e.timeStamp; go(Math.round(P.t) + Math.sign(d)); }, { passive: false });
  car.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); go(Math.round(P.t) + d); });
  return {
    el,
    /** @param {Tile[]} tiles */
    set(tiles) {
      const sig = tiles.map((t) => t.id).join('|'), i = tiles.findIndex((t) => t.on);
      if (sig === ids && ids) {
        stood.forEach((s, k) => { s.t = tiles[k]; });
        // (another film put on from elsewhere: undo, a found look, the list of all)
        if (!held && i >= 0 && i !== now) { clearTimeout(rest); const N = n(); P.to(loops() ? Math.round(P.t + mod(i - P.t + N / 2, N) - N / 2) : i); now = i; }
        say(); return;
      }
      ids = sig;
      if (!tiles.length) { stood = []; car.replaceChildren(h('p', { class: 't2-empty' }, o.empty || 'None yet')); name.textContent = line.textContent = ''; return; }
      stood = tiles.map((t) => {
        const k = kept.get(t.id);
        if (k) { k.t = t; return k; }
        const r = roll(t.name, o.tall || 84), s = { t, b: h('div', { class: 't2-ci', role: 'option', 'aria-label': t.name, dataset: { id: t.id } }, r.el), r, hid: false };
        s.b.addEventListener('click', (e) => { if (e.detail === 0) { const k2 = stood.indexOf(s); go(loops() ? P.t + mod(k2 - P.t + n() / 2, n()) - n() / 2 : k2); } });   // (a screen reader's own tap; a finger's is read above)
        kept.set(t.id, s);
        return s;
      });
      car.replaceChildren(...stood.map((s) => s.b));
      now = Math.max(0, i); P.set(now); say();
    },
    update() { /* a roll wears no picture */ },
    refresh() { lay(); },
  };
}

/** The rolls in the list of all, four to a row, each with its star. @param {{ label: string, empty?: string, tall?: number }} o */
function standing(o) {
  const row = h('div', { class: 't2-shelf', role: 'listbox', 'aria-label': o.label });
  let stood = /** @type {{ t: Tile, b: HTMLElement }[]} */ ([]), ids = '';
  const mark = () => { for (const s of stood) { s.b.classList.toggle('on', !!s.t.on); s.b.setAttribute('aria-selected', String(!!s.t.on)); } };
  return {
    el: row,
    /** @param {Tile[]} tiles */
    set(tiles) {
      const sig = tiles.map((t) => `${t.id}${t.fav ? '*' : ''}`).join('|');
      if (sig === ids && ids) { stood.forEach((s, i) => { s.t = tiles[i]; }); mark(); return; }
      ids = sig; stood = [];
      if (!tiles.length) { row.replaceChildren(h('p', { class: 't2-empty' }, o.empty || 'None yet')); return; }
      row.replaceChildren(...tiles.map((t) => {
        const s = { t, b: h('button', { type: 'button', role: 'option', class: 't2-roll-b', dataset: { id: t.id } }, roll(t.name, o.tall || 84).el, h('span', { class: 't2-roll-n' }, t.name)) };
        s.b.addEventListener('click', () => { env.tick('detent'); s.t.pick(); });
        stood.push(s);
        if (!t.star) return s.b;
        const k = h('button', { type: 'button', class: `t2-tile-star${t.fav ? ' on' : ''}`, 'aria-label': `${t.fav ? 'Remove' : 'Add'} ${t.name} ${t.fav ? 'from' : 'to'} favourites`, 'aria-pressed': String(!!t.fav) }, icon(t.fav ? 'star-fill' : 'star', 18));
        k.addEventListener('click', () => s.t.star?.());
        return h('div', { class: 't2-roll-w' }, s.b, k);
      }));
      mark();
    },
    update() { /* a roll wears no picture */ },
    refresh() { /* nor does it change */ },
  };
}
