// @ts-check
// The Library's grid (EDITOR-ARCHITECTURE.md §4.6), virtualised: only the tiles near the screen are in the page (a few
// screens' worth, whatever the roll's length), placed by transform in one tall space, and moved to other photos as
// they scroll out, so 5,000 photos scroll like 50. Every photo is shown whole, in rows that fill the width (rows.js),
// by the proportion its record keeps: arithmetic, never measured from the page, so scrolling reads one number
// (scrollTop) and writes transforms: no layout thrash. A change to one photo repaints its tile alone (`refresh`). Sections keep their header pinned at the top
// (one pinned copy, pushed up by the next). Touch: a tap opens (or toggles in select mode); a hold selects and a drag
// after it paints a run (§4.6 "drag across selects a run"); two fingers pinch the tile size; the right edge scrubs.
import { h, icon } from './dom.js';
import * as thumbs from './thumbs.js';
import { LABEL_INK } from './model.js';
import { HEAD, headOf, lay, under } from './rows.js';

const HOLD = 420, SLOP = 9, FOOT = 84;   // (FOOT: the keys over the grid's end, library.css .lib-scrub)
/** @typedef {import('./model.js').Row} Row @typedef {import('./model.js').View} View */
/** @typedef {{ open: (id: string, el: HTMLElement) => void, hold: (id: string) => void, toggle: (id: string, range: boolean) => void, paint: (ids: string[], on: boolean, base: Set<string>) => void,
 *   selected: (id: string) => boolean, selecting: () => boolean, base: () => Iterable<string>, section: (key: string) => void, pinch: (dir: 1 | -1) => void, scrolled: () => void,
 *   stackToggle?: (stackId: string) => void, stackOpen?: (stackId: string) => boolean }} Hooks */

export class Grid {
  /** @param {HTMLElement} host @param {Hooks} hooks */
  constructor(host, hooks) {
    this.hooks = hooks;
    this.view = /** @type {View} */ ({ rows: [], sections: [], total: 0 });
    this.cols = 4; this.w = 0; this.hgt = 0; this.total = 0; this.dpr = devicePixelRatio || 1;
    this.lay = lay([], [], 360, 4); this.secY = /** @type {number[]} */ ([]);
    this.live = /** @type {Map<string, HTMLElement>} */ (new Map()); this.heads = /** @type {Map<string, HTMLElement>} */ (new Map());
    this.pool = /** @type {HTMLElement[]} */ ([]); this.headPool = /** @type {HTMLElement[]} */ ([]);
    this.at = /** @type {Map<string, number>} */ (new Map());   // id → its index in the view
    /** @type {HTMLElement} */ this.space = h('div.lib-space');
    /** @type {HTMLElement} */ this.scroll = h('div.lib-scroll', { tabindex: '-1' }, this.space);
    /** @type {HTMLElement} */ this.pin = h('div.lib-pin', { 'aria-hidden': 'true' }, h('span.lib-pin-title'), h('span.lib-pin-n'));
    /** @type {HTMLElement} */ this.thumb = h('div.lib-scrub-thumb', { 'aria-hidden': 'true' }, h('span.lib-scrub-bubble'));
    /** @type {HTMLElement} */ this.scrub = h('div.lib-scrub', { role: 'scrollbar', 'aria-label': 'Scrub through the photos', 'aria-orientation': 'vertical', 'aria-controls': 'lib-scroll', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, this.thumb);
    this.el = h('div.lib-grid', null, this.scroll, this.pin, this.scrub);
    host.append(this.el);
    this.queued = 0; this.away = false;
    /** @type {{ id: string, offset: number } | null} */ this.kept = null;
    this.scroll.addEventListener('scroll', () => { this.later(); this.hooks.scrolled(); this.showScrub(); }, { passive: true });
    this.ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.measure()) : null;
    this.ro?.observe(this.scroll);
    /** @type {(() => void) | null} */ this.stopGestures = null;
    this.gestures();
    this.scrubbing();
  }
  /** Draws on the next frame (one draw a frame, however many scroll events came). */
  later() { if (!this.queued) this.queued = requestAnimationFrame(() => { this.queued = 0; this.draw(); }); }

  /** A new view (filter, sort, stacks changed): laid out again, the tiles that stay keep their element. @param {View} view */
  setView(view) { this.view = view; this.mixed = view.rows.some((r) => r.kind === 'jpeg') && view.rows.some((r) => r.kind !== 'jpeg');   // (a JPEG is marked only among RAWs: alone, it says nothing)
    this.at = new Map(view.rows.map((r, i) => [r.id, i])); this.layout(); this.draw(true); }
  /** @param {number} cols */
  setCols(cols) { if (cols === this.cols) return; const a = this.anchor(); this.cols = cols; this.layout(); if (!(a && this.scrollTo(a.id, a.offset, true))) this.draw(true); }   // (drawn once: a second draw read the scroll place over the tiles just laid, a layout of them all)
  /** The size changed (a turn of the phone, the screen shown again): laid out again, the same photo at the top. A screen
   * hidden (kept alive by the shell) has no size and loses its scroll: the place kept before is used when it shows. */
  measure() {
    const w = this.scroll.clientWidth, hh = this.scroll.clientHeight;
    if (!w || !hh) { this.away = true; return; }
    if (w === this.w && hh === this.hgt && !this.away) return;
    const a = this.away ? this.kept : this.anchor(); this.away = false; this.w = w; this.hgt = hh; this.layout(); if (!(a && this.scrollTo(a.id, a.offset, true))) this.draw(true);
  }
  layout() {
    const w = this.w || this.scroll.clientWidth || 360;
    this.lay = lay(this.view.rows, this.view.sections, w, this.cols); this.secY = this.lay.heads;
    this.total = this.lay.total + 96;   // room under the last row for the keys over it
    this.space.style.height = `${this.total}px`;
    this.el.classList.toggle('tiny', this.lay.height < 52);
  }
  /** Where the item at index `i` is drawn. @param {number} i */
  place(i) { const { x, y, w, h: hh } = this.lay; return { x: x[i], y: y[i], w: w[i], h: hh[i] }; }
  /** The section holding item `i` (binary search). @param {number} i */
  secOf(i) { const S = this.view.sections; let lo = 0, hi = S.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m].start <= i) lo = m; else hi = m - 1; } return lo; }
  /** The section at height `y`. @param {number} y */
  secAt(y) { const Y = this.secY; let lo = 0, hi = Y.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (Y[m] <= y) lo = m; else hi = m - 1; } return lo; }
  /** The item under a point of the space, or -1. @param {number} x @param {number} y */
  hit(x, y) { return under(this.lay, x, y); }

  /** Puts the tiles and headers near the screen in place; `all` repaints those already there. @param {boolean} [all] */
  draw(all = false) {
    const top = this.scroll.scrollTop, vh = this.hgt || this.scroll.clientHeight || 800, from = Math.max(0, top - vh * 0.75), to = top + vh * 1.75, want = new Set(), heads = new Set();
    const S = this.view.sections, rows = this.view.rows;
    for (let s = S.length ? this.secAt(from) : 0; s < S.length && this.secY[s] < to; s++) if (this.secY[s] + headOf(S[s]) > from) { heads.add(S[s].key); this.headAt(s); }
    const L = this.lay.lines;
    for (let k = this.lay.lineAt(from); k < L.length && L[k].y < to; k++) for (let i = L[k].start; i < L[k].start + L[k].count; i++) { want.add(rows[i].id); this.tileAt(i, all); }
    for (const [id, el] of this.live) if (!want.has(id)) { this.live.delete(id); el.remove(); el.dataset.id = ''; if (this.pool.length < 64) this.pool.push(el); }
    for (const [k, el] of this.heads) if (!heads.has(k)) { this.heads.delete(k); el.remove(); this.headPool.push(el); }
    this.pinAt(top);
    if (this.w && !this.away) this.kept = this.anchor(top);   // (with the scroll place read before the tiles were laid: reading it again here was a forced layout of every tile, each draw; the phone's reports of 2026-12, 544 ms)
  }
  /** @param {number} i @param {boolean} all */
  tileAt(i, all) {
    const r = this.view.rows[i], { x, y, w, h: hh } = this.place(i);
    let el = this.live.get(r.id);
    const fresh = !el;
    if (!el) { el = /** @type {HTMLElement} */ (this.pool.pop() || this.makeTile()); this.live.set(r.id, el); el.dataset.id = r.id; this.space.append(el); }
    const t = `translate(${x}px,${y}px)`, sw = `${w}px`, sh = `${hh}px`;
    if (el.style.transform !== t) el.style.transform = t;
    if (el.style.width !== sw) el.style.width = sw;
    if (el.style.height !== sh) el.style.height = sh;
    if (fresh || all) this.paintTile(el, r, i);
  }
  /** @returns {HTMLElement} */
  makeTile() {
    const el = h('div.lib-tile', { role: 'gridcell', tabindex: '0' }, h('canvas.lib-pic'), h('span.lib-b', null, h('span.lib-b-flag'), h('span.lib-b-stars'), h('i.lib-b-label'), h('span.lib-b-edit', null, icon('sliders-horizontal', 13)), h('span.lib-b-out', null, icon('export', 13)), h('span.lib-b-kind'), h('span.lib-b-count')), h('span.lib-check', null, icon('check', 15)), h('span.lib-b-missing', null, icon('warn', 16), 'Missing'));
    return el;
  }
  /** Draws a tile's picture and badges (only what changed since it was last drawn). @param {HTMLElement} el @param {Row} r @param {number} i its index */
  paintTile(el, r, i) {
    // (decoded in steps of 48 px, so a row a little taller or shorter takes the picture already decoded)
    const { w, h: hh } = this.place(i), cw = Math.max(1, Math.round(w * this.dpr)), ch = Math.max(1, Math.round(hh * this.dpr)), px = Math.min(480, Math.ceil(Math.min(cw, ch) / 48) * 48);
    const c = /** @type {HTMLCanvasElement} */ (el.firstChild), ver = thumbs.verOf(r.p), pic = `${r.id}@${cw}x${ch}@${ver}`;
    const stOpen = !!(r.stack && r.count > 1 && this.hooks.stackOpen?.(r.stack));
    const sig = [r.rating, r.flag, r.label, r.edited, r.exported, r.kind, r.count, stOpen ? 1 : 0, r.missing, r.name, this.mixed ? 1 : 0].join('|');
    if (/** @type {any} */ (el)._sig !== sig) {
      /** @type {any} */ (el)._sig = sig;
      const [, line, , miss] = /** @type {HTMLElement[]} */ ([...el.children]), [flag, stars, lab, ed, out, kind, cnt] = /** @type {HTMLElement[]} */ ([...line.children]);
      stars.replaceChildren(...(r.rating ? [String(r.rating), icon('star-fill', 10)] : []));
      flag.replaceChildren(...(r.flag === 'pick' ? [icon('pick', 13)] : r.flag === 'reject' ? [icon('reject', 13)] : []));
      kind.textContent = r.kind === 'jpeg' && this.mixed ? 'JPG' : r.kind === 'stack' ? 'Merged' : '';
      cnt.textContent = r.count > 1 ? String(r.count) : '';
      cnt.dataset.stack = r.count > 1 ? r.stack : '';
      cnt.classList.toggle('open', stOpen);
      cnt.title = r.count > 1 ? (stOpen ? 'Collapse stack' : `Expand stack of ${r.count}`) : '';
      lab.style.background = LABEL_INK[r.label]; lab.hidden = r.label === 'none'; ed.hidden = !r.edited; out.hidden = !r.exported;
      line.hidden = !(r.rating || r.flag !== 'none' || r.label !== 'none' || r.edited || r.exported || r.count > 1 || kind.textContent);
      miss.hidden = !r.missing;
      el.classList.toggle('reject', r.flag === 'reject');
      el.setAttribute('aria-label', [r.name.replace(/\.(raf|jpe?g)$/i, ''), r.rating ? `${r.rating} star${r.rating > 1 ? 's' : ''}` : '', r.flag !== 'none' ? r.flag : '', r.label !== 'none' ? `${r.label} label` : '', r.edited ? 'edited' : '', r.count > 1 ? `stack of ${r.count}` : '', r.missing ? 'original missing' : ''].filter(Boolean).join(', '));
    }
    this.mark(el, this.hooks.selected(r.id));
    if (/** @type {any} */ (el)._pic === pic) return;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const now = thumbs.now(r.id, px, ver);
    if (now && thumbs.paint(c, now)) { /** @type {any} */ (el)._pic = pic; return; }
    c.getContext('2d')?.clearRect(0, 0, cw, ch); /** @type {any} */ (el)._pic = '';
    thumbs.get(r.id, px, ver, r.ar).then((bm) => { if (bm && el.dataset.id === r.id && c.width === cw && c.height === ch && thumbs.paint(c, bm)) /** @type {any} */ (el)._pic = pic; });
  }
  /** @param {number} s */
  headAt(s) {
    const S = this.view.sections[s];
    let el = this.heads.get(S.key);
    if (!el) {
      el = /** @type {HTMLElement} */ (this.headPool.pop() || h('div.lib-head', null, h('h2.lib-head-title'), h('span.lib-head-n'), h('button.lib-head-sel', { type: 'button', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); this.hooks.section(/** @type {HTMLElement} */ (e.currentTarget).dataset.key || ''); } }, 'Select')));
      this.heads.set(S.key, el); this.space.append(el);
    }
    const sig = `${S.key}|${S.title}|${S.count}|${this.secY[s]}`;
    if (/** @type {any} */ (el)._sig === sig) return;   // (drawn each frame while scrolling: written only when it changed)
    /** @type {any} */ (el)._sig = sig;
    const [t, n, b] = /** @type {HTMLElement[]} */ ([...el.children]);
    t.replaceChildren(...(S.day ? [h('b', null, S.day[0]), h('span', null, h('span', null, S.day[1]), h('span', null, S.day[2]))] : [S.title])); if (S.day) t.setAttribute('aria-label', S.title); else t.removeAttribute('aria-label');
    el.classList.toggle('day', !!S.day); n.textContent = S.count.toLocaleString('en-US'); b.dataset.key = S.key; b.setAttribute('aria-label', `Select all of ${S.title}`);
    el.style.transform = `translateY(${this.secY[s]}px)`;
  }
  /** The pinned header: the section at the top, pushed up by the next one. @param {number} top */
  pinAt(top) {
    const S = this.view.sections;
    const s = S.length ? this.secAt(top) : -1;
    if (s < 0 || top <= this.secY[s] + headOf(S[s]) - HEAD) { this.pin.hidden = true; return; }   // (a day's own header is still in sight)
    const next = this.secY[s + 1] ?? Infinity, push = Math.min(0, next - top - HEAD);
    this.pin.hidden = false;
    const t = /** @type {HTMLElement} */ (this.pin.firstChild), n = /** @type {HTMLElement} */ (this.pin.lastChild), c = S[s].count.toLocaleString('en-US'), tr = `translateY(${push}px)`;
    const d = S[s].day;
    if (t.dataset.key !== S[s].key || (!d && t.textContent !== S[s].title)) { t.dataset.key = S[s].key; t.replaceChildren(...(d ? [h('b', null, d[0]), `${d[1]}, ${d[2]}`] : [S[s].title])); }
    if (n.textContent !== c) n.textContent = c;
    if (this.pin.style.transform !== tr) this.pin.style.transform = tr;
  }
  /** Repaints these photos' tiles if they are on screen (a rating changed: one tile); `view` the same order, its rows made
   * again. A photo whose proportion changed (cropped, or read for the first time) moves the ones after it: laid out
   * again, the same photo at the top. @param {string[]} ids @param {View} [view] */
  refresh(ids, view = this.view) {
    const was = this.view; this.view = view;
    if (ids.some((id) => { const i = this.at.get(id); return i != null && was.rows[i].ar !== view.rows[i].ar; })) { const a = this.anchor(); this.layout(); if (!(a && this.scrollTo(a.id, a.offset, true))) this.draw(true); return; }
    for (const id of ids) { const el = this.live.get(id), i = this.at.get(id); if (el && i != null) this.paintTile(el, view.rows[i], i); }
  }
  /** Every tile on screen's selection mark again. */
  marks() { for (const [id, el] of this.live) this.mark(el, this.hooks.selected(id)); }
  /** @param {HTMLElement} el @param {boolean} on */
  mark(el, on) { if (el.classList.contains('on') !== on) { el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); } else if (!el.hasAttribute('aria-selected')) el.setAttribute('aria-selected', String(on)); }
  /** The tile element of a photo when it is on screen (the shared element of §3.5). @param {string} id */
  tile(id) { return this.live.get(id) || null; }
  /** The first photo at the top and how far down it is, to come back to (§3.4). */
  anchor(top = this.scroll.scrollTop) {
    const i = this.hit(0, Math.max(top, 0) + HEAD + 1);
    const at = i >= 0 ? i : this.view.sections.length ? this.view.sections[this.secAt(top)].start : -1;
    if (at < 0 || !this.view.rows[at]) return null;
    return { id: this.view.rows[at].id, offset: this.place(at).y - top };
  }
  /** Scrolls so that the photo is `offset` below the top (its tile in view when it is not there); `all` repaints the tiles already there. @param {string} id @param {number} [offset] @param {boolean} [all] */
  scrollTo(id, offset, all = false) {
    const i = this.at.get(id);
    if (i == null) return false;
    const y = this.place(i).y, vh = this.hgt || this.scroll.clientHeight;
    this.scroll.scrollTop = offset != null ? y - offset : Math.max(0, y - vh / 3);
    this.draw(all);
    return true;
  }

  showScrub() {
    const max = this.total - (this.hgt || 1);
    if (max < (this.hgt || 1) * 3) { this.scrub.hidden = true; return; }   // a short roll has no need of one
    this.scrub.hidden = false; this.scrub.classList.add('awake');
    clearTimeout(this.sleepT); this.sleepT = /** @type {any} */ (setTimeout(() => this.scrub.classList.remove('awake'), 1400));
    const f = Math.max(0, Math.min(1, this.scroll.scrollTop / max)), track = (this.hgt || 1) - 56 - FOOT;
    this.thumb.style.transform = `translateY(${f * track}px)`;
    this.scrub.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    const S = this.view.sections; /** @type {HTMLElement} */ (this.thumb.firstChild).textContent = S.length ? S[this.secAt(this.scroll.scrollTop)].title : '';
  }
  scrubbing() {
    let on = false;
    const to = (/** @type {PointerEvent} */ e) => { const r = this.scrub.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientY - r.top - 28) / (r.height - 56))); this.scroll.scrollTop = f * (this.total - this.hgt); };
    this.scrub.addEventListener('pointerdown', (e) => { on = true; this.scrub.setPointerCapture(e.pointerId); this.scrub.classList.add('held'); to(e); e.preventDefault(); });
    this.scrub.addEventListener('pointermove', (e) => { if (on) to(e); });
    const up = () => { on = false; this.scrub.classList.remove('held'); };
    this.scrub.addEventListener('pointerup', up); this.scrub.addEventListener('pointercancel', up);
    this.scrub.addEventListener('keydown', (e) => { const k = /** @type {Record<string, number>} */ ({ PageDown: 1, PageUp: -1, ArrowDown: 0.25, ArrowUp: -0.25 })[e.key]; if (k) { e.preventDefault(); this.scroll.scrollTop += k * this.hgt; } });
  }

  /** Taps, holds, paints, pinches. */
  gestures() {
    const sc = this.scroll, pts = /** @type {Map<number, { x: number, y: number }>} */ (new Map());
    /** @type {null | { id: string, i: number, x: number, y: number, t: number, timer: number, held: boolean, moved: boolean, pointer: number }} */
    let press = null;
    /** @type {null | { from: number, on: boolean, base: Set<string>, last: number, x: number, y: number }} */
    let paint = null;
    let pinch = /** @type {null | { d: number }} */ (null), auto = 0;
    /** @type {any} */ this.sleepT = 0;
    const local = (/** @type {{ clientX: number, clientY: number }} */ e) => { const r = sc.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top + sc.scrollTop }; };
    const paintTo = (/** @type {number} */ i) => {
      if (!paint || i < 0 || i === paint.last) return;
      paint.last = i;
      const [a, b] = paint.from < i ? [paint.from, i] : [i, paint.from];
      this.hooks.paint(this.view.rows.slice(a, b + 1).map((r) => r.id), paint.on, paint.base);
    };
    const edge = () => {   // a paint held near the top or bottom scrolls on
      if (!paint) { auto = 0; return; }
      const r = sc.getBoundingClientRect(), y = paint.y - r.top, v = y < 56 ? -(56 - y) / 3 : y > r.height - 56 ? (y - r.height + 56) / 3 : 0;
      if (v) { sc.scrollTop += v; const p = local({ clientX: paint.x, clientY: paint.y }); paintTo(this.hit(p.x, p.y)); }
      auto = requestAnimationFrame(edge);
    };
    sc.addEventListener('pointerdown', (e) => {
      const badge = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.('.lib-b-count'));
      if (badge?.dataset.stack && this.hooks.stackToggle) { e.stopPropagation(); e.preventDefault(); this.hooks.stackToggle(badge.dataset.stack); return; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) { if (press) clearTimeout(press.timer); press = null; const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) }; return; }
      if (e.button > 0 || pts.size > 1) return;
      const tile = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('.lib-tile'));
      if (!tile?.dataset.id) return;
      const id = tile.dataset.id, i = this.at.get(id) ?? -1;
      press = { id, i, x: e.clientX, y: e.clientY, t: performance.now(), held: false, moved: false, pointer: e.pointerId, timer: /** @type {any} */ (setTimeout(() => {
        if (!press || press.moved) return;
        press.held = true;
        const was = this.hooks.selecting(), base = new Set(this.hooks.base()), on = !was || !base.has(id);
        if (!was) this.hooks.hold(id);   // select mode on, with this photo
        paint = { from: i, on, base, last: -1, x: press.x, y: press.y };
        paintTo(i);
        try { sc.setPointerCapture(press.pointer); } catch { /* gone */ }
        auto = requestAnimationFrame(edge);
      }, HOLD)) };
    });
    sc.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d / pinch.d > 1.3) { this.hooks.pinch(-1); pinch.d = d; } else if (d / pinch.d < 0.77) { this.hooks.pinch(1); pinch.d = d; }
        return;
      }
      if (!press || e.pointerId !== press.pointer) return;
      if (!press.held && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) { press.moved = true; clearTimeout(press.timer); }
      if (paint) { paint.x = e.clientX; paint.y = e.clientY; const p = local(e); paintTo(this.hit(p.x, p.y)); }
    });
    const end = (/** @type {PointerEvent} */ e, /** @type {boolean} */ cancel) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!press || e.pointerId !== press.pointer) return;
      clearTimeout(press.timer); cancelAnimationFrame(auto);
      const p = press; press = null;
      if (paint) { paint = null; return; }
      if (cancel || p.moved || p.held) return;
      const el = this.live.get(p.id);
      if (this.hooks.selecting()) this.hooks.toggle(p.id, e.shiftKey);
      else if (e.shiftKey || e.metaKey || e.ctrlKey) { this.hooks.hold(p.id); }
      else if (el) this.hooks.open(p.id, el);
    };
    sc.addEventListener('pointerup', (e) => end(e, false));
    sc.addEventListener('pointercancel', (e) => end(e, true));
    // while a paint runs, a finger's move paints rather than scrolls (cheap when none runs)
    sc.addEventListener('touchmove', (e) => { if (paint || pinch) e.preventDefault(); }, { passive: false });
    sc.addEventListener('contextmenu', (e) => e.preventDefault());   // a hold is the Library's (select), not the browser's menu
    sc.addEventListener('keydown', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest?.('.lib-tile');
      if (!(el instanceof HTMLElement) || !el.dataset.id || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      if (this.hooks.selecting()) this.hooks.toggle(el.dataset.id, e.shiftKey); else this.hooks.open(el.dataset.id, el);
    });
    this.stopGestures = () => {
      if (press) { clearTimeout(press.timer); press = null; }
      if (auto) cancelAnimationFrame(auto); auto = 0; paint = null; pinch = null; pts.clear();
    };
  }
  /** Releases observers, pending frames/timers, and tile pools when the Library unmounts. */
  destroy() {
    this.ro?.disconnect(); this.ro = null;
    if (this.queued) { cancelAnimationFrame(this.queued); this.queued = 0; }
    clearTimeout(this.sleepT); this.sleepT = 0;
    this.stopGestures?.(); this.stopGestures = null;
    this.live.clear(); this.heads.clear(); this.pool.length = 0; this.headPool.length = 0;
  }
  /** Alias for `destroy()` so callers using either screen lifecycle name clean up safely. */
  unmount() { this.destroy(); }
  /** How many elements the grid has in the page (tests: bounded whatever the roll's length). */
  nodes() { return this.space.querySelectorAll('*').length; }
}
