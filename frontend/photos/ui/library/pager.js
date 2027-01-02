// @ts-check
// The cull view's big photo: the one on screen with its neighbours beside it, so a swipe carries the next one in under the
// finger. Two fingers zoom it, one moves it once it is zoomed (with its own weight when let go), a double tap goes to 100 %
// of the sensor at the place tapped, and back. Nothing here knows what a photo is: `url(i)` gives the i-th picture, `full(i)`
// how many pixels across it has at 100 % (0: the picture's own).
import { h } from './dom.js';
import { spring } from '../controls/spring.js';

const GAP = 12, TAP = 12, DOUBLE = 320;
/** @param {HTMLElement} stage @param {{ n: number, url: (i: number) => Promise<string | undefined>, full: (i: number) => number, rejected: (i: number) => boolean, step: (d: number) => void, zoomed: (pct: number) => void }} o
 * `step`: the finger asks for the next (1) or the one before (-1); `zoomed`: how close it is now, 0 when it is whole again */
export function pager(stage, o) {
  const slots = [0, 1, 2].map(() => { const img = /** @type {HTMLImageElement} */ (h('img.lib-cull-img', { alt: '', draggable: 'false', decoding: 'async' })), el = h('div.lib-cull-slot', null, img); stage.append(el); return { el, img, i: -9 }; });
  const slot = (/** @type {number} */ i) => slots[((i % 3) + 3) % 3];
  let at = 0, W = 1, H = 1, raf = 0;
  const z = { k: 1, x: 0, y: 0 };
  const place = () => { for (const s of slots) { s.el.hidden = s.i < 0 || s.i >= o.n || Math.abs(s.i - at) > 1; s.el.style.transform = `translateX(${((s.i - at) * (W + GAP) + run.x).toFixed(1)}px)`; } };
  const run = spring(0, place, { k: 260, c: 30, end: 0.4 });
  const show = () => { slot(at).img.style.transform = z.k === 1 ? '' : `translate(${z.x.toFixed(2)}px,${z.y.toFixed(2)}px) scale(${z.k.toFixed(4)})`; };
  /** The picture as it lies in its place at no zoom, and how far 100 % is. */
  const fit = () => { const p = slot(at).img, nw = p.naturalWidth || 3, nh = p.naturalHeight || 2, s = Math.min(W / nw, H / nh), w = nw * s, hh = nh * s, one = Math.max(o.full(at), p.naturalWidth || 0) / (w * (devicePixelRatio || 1)); return { w, h: hh, one, top: Math.max(4, one * 2) }; };
  /** How far it may be moved at a zoom: its edges stay at the screen's. @param {number} k */
  const room = (k) => { const f = fit(), side = (/** @type {number} */ w, /** @type {number} */ full) => { const o0 = (full - w) / 2; return k * w <= full ? [(full - k * full) / 2, (full - k * full) / 2] : [full - k * (o0 + w), -k * o0]; }; return { x: side(f.w, W), y: side(f.h, H) }; };
  const clamp = (/** @type {number} */ v, /** @type {number[]} */ r) => Math.min(r[1], Math.max(r[0], v));
  const soft = (/** @type {number} */ v, /** @type {number[]} */ r) => { const c = clamp(v, r); return c + (v - c) * 0.35; };
  const halt = () => { cancelAnimationFrame(raf); raf = 0; glide.stop(); };
  const say = () => o.zoomed(z.k > 1.02 ? Math.round((z.k / fit().one) * 100) : 0);
  let from = { k: 1, x: 0, y: 0 }, to = { k: 1, x: 0, y: 0 };
  const glide = spring(0, (t) => { const k = from.k * (to.k / from.k) ** t, q = Math.abs(to.k - from.k) < 1e-4 ? t : (k - from.k) / (to.k - from.k); z.k = k; z.x = from.x + (to.x - from.x) * q; z.y = from.y + (to.y - from.y) * q; show(); }, { k: 300, end: 0.0008, rest: () => { Object.assign(z, to); show(); say(); } });
  /** Glides to a zoom with the point `px`, `py` of the stage kept where it is. @param {number} k @param {number} px @param {number} py */
  const zoomTo = (k, px, py) => { halt(); from = { ...z }; const r = room(k); to = { k, x: clamp(px - ((px - z.x) / z.k) * k, r.x), y: clamp(py - ((py - z.y) / z.k) * k, r.y) }; glide.set(0); glide.to(1); };
  const whole = () => { halt(); z.k = 1; z.x = z.y = 0; show(); o.zoomed(0); };
  /** Let go while moving: it runs on, slows, and comes back from past its edge. @param {number} vx @param {number} vy px a second */
  const throwIt = (vx, vy) => {
    let last = performance.now();
    const r = room(z.k), ax = (/** @type {number} */ v, /** @type {number} */ p, /** @type {number[]} */ b) => { const c = clamp(p, b); return p === c ? -v * 4 : -220 * (p - c) - 30 * v; };
    const turn = (/** @type {number} */ now) => {
      const dt = Math.min(0.04, (now - last) / 1000) / 4; last = now;
      for (let i = 0; i < 4; i++) { vx += ax(vx, z.x, r.x) * dt; vy += ax(vy, z.y, r.y) * dt; z.x += vx * dt; z.y += vy * dt; }
      const home = Math.abs(z.x - clamp(z.x, r.x)) < 0.4 && Math.abs(z.y - clamp(z.y, r.y)) < 0.4, done = home && Math.hypot(vx, vy) < 14;
      if (done) { z.x = clamp(z.x, r.x); z.y = clamp(z.y, r.y); }
      show(); raf = done ? 0 : requestAnimationFrame(turn);
    };
    raf = requestAnimationFrame(turn);
  };

  // ---- fingers
  const pts = /** @type {Map<number, { x: number, y: number }>} */ (new Map());
  /** @type {null | { mode: '' | 'page' | 'pan' | 'pinch', x: number, y: number, x0: number, y0: number, d: number, k: number, v: number, vy: number, t: number, t0: number, far: boolean }} */
  let g = null;
  let tap = { t: 0, x: 0, y: 0 }, box = { left: 0, top: 0 };
  const mid = () => { const [a, b] = [...pts.values()]; return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 } : { ...a, d: 1 }; };
  const begin = (/** @type {'' | 'page' | 'pan' | 'pinch'} */ mode) => { const m = mid(), now = performance.now(); g = { mode, x: m.x, y: m.y, x0: mode === 'page' ? run.x : z.x, y0: z.y, d: m.d, k: z.k, v: 0, vy: 0, t: now, t0: g?.t0 || now, far: !!g }; };
  stage.addEventListener('pointerdown', (e) => {
    if (pts.size > 1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!pts.size) { const r = stage.getBoundingClientRect(); box = { left: r.left, top: r.top }; }
    pts.set(e.pointerId, { x: e.clientX - box.left, y: e.clientY - box.top });
    try { stage.setPointerCapture(e.pointerId); } catch { /* still followed */ }
    halt();
    if (pts.size === 2) { if (Math.abs(run.x) > 1) run.to(0); begin('pinch'); } else { g = null; run.stop(); begin(z.k > 1 ? 'pan' : ''); }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p || !g) return;
    const now = performance.now(), dt = Math.max(1, now - g.t), nx = e.clientX - box.left, ny = e.clientY - box.top;
    if (pts.size === 1) { const a = Math.min(1, dt / 40); g.v += ((nx - p.x) / dt - g.v) * a; g.vy += ((ny - p.y) / dt - g.vy) * a; }
    p.x = nx; p.y = ny; g.t = now;
    const m = mid(), dx = m.x - g.x, dy = m.y - g.y;
    if (Math.hypot(dx, dy) > TAP) g.far = true;
    if (g.mode === 'pinch') {
      const f = fit(), want = g.k * (m.d / g.d), k = want < 1 ? 1 - (1 - want) * 0.5 : want > f.top ? f.top * (want / f.top) ** 0.3 : want, r = room(Math.max(1, k));
      z.k = k; const x = m.x - ((g.x - g.x0) / g.k) * k, y = m.y - ((g.y - g.y0) / g.k) * k;
      z.x = k < 1 ? x : soft(x, r.x); z.y = k < 1 ? y : soft(y, r.y); show(); say();
    } else if (g.mode === 'pan') { const r = room(z.k); z.x = soft(g.x0 + dx, r.x); z.y = soft(g.y0 + dy, r.y); show(); }
    else {
      if (!g.mode && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) { g.mode = 'page'; g.x = m.x; g.x0 = run.x; return; }
      if (g.mode === 'page') { const edge = (at === 0 && g.x0 + dx > 0) || (at === o.n - 1 && g.x0 + dx < 0); run.x = edge ? (g.x0 + dx) * 0.3 : g.x0 + dx; place(); }
    }
  });
  const up = (/** @type {PointerEvent} */ e) => {
    if (!pts.delete(e.pointerId) || !g) return;
    const was = g, lost = e.type !== 'pointerup', idle = performance.now() - was.t > 90;
    if (pts.size) { begin(z.k > 1 ? 'pan' : ''); return; }
    g = null;
    if (was.mode === 'page') {
      const far = run.x, v = idle ? 0 : was.v, d = lost ? 0 : far < -W * 0.28 || (v < -0.35 && far < -16) ? 1 : far > W * 0.28 || (v > 0.35 && far > 16) ? -1 : 0;
      if (d && at + d >= 0 && at + d < o.n) o.step(d); else run.to(0);
      return;
    }
    if (!was.far && !lost && performance.now() - was.t0 < 300) {
      const now = performance.now(), x = e.clientX - box.left, y = e.clientY - box.top;
      if (now - tap.t < DOUBLE && Math.hypot(x - tap.x, y - tap.y) < 40) { tap.t = 0; if (z.k > 1.02) zoomTo(1, x, y); else { const one = fit().one; zoomTo(one > 1.15 ? one : 2, x, y); } return; }
      tap = { t: now, x, y };
    }
    if (z.k < 1) { zoomTo(1, W / 2, H / 2); return; }
    if (z.k > fit().top) { zoomTo(fit().top, was.x, was.y); return; }
    if (z.k < 1.04) { if (z.k > 1) zoomTo(1, W / 2, H / 2); else run.to(0); return; }
    throwIt(idle ? 0 : was.v * 1000, idle ? 0 : was.vy * 1000);
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(), k = Math.min(fit().top, Math.max(1, z.k * Math.exp(-e.deltaY * 0.002))), px = e.clientX - r.left, py = e.clientY - r.top, b = room(k); halt(); z.x = clamp(px - ((px - z.x) / z.k) * k, b.x); z.y = clamp(py - ((py - z.y) / z.k) * k, b.y); z.k = k; show(); say(); }, { passive: false });
  const ro = new ResizeObserver(() => { W = stage.clientWidth || 1; H = stage.clientHeight || 1; whole(); place(); }); ro.observe(stage);

  const load = (/** @type {number} */ i) => {
    const s = slot(i);
    if (i < 0 || i >= o.n || s.i === i) return;
    s.i = i; s.img.removeAttribute('src'); s.img.style.transform = '';
    void o.url(i).then((u) => { if (u && s.i === i) s.img.src = u; }, () => {});
  };
  return {
    /** The i-th is the one on screen: carried in from its side when it is the next one. @param {number} i */
    to(i) {
      const d = i - at;
      W = stage.clientWidth || W; H = stage.clientHeight || H;
      whole(); at = i; load(i);
      const x = Math.abs(d) === 1 && slots.some((s) => s.i === i - d) ? run.x + d * (W + GAP) : 0;
      run.stop(); run.x = x; load(i + 1); load(i - 1); place(); this.mark();
      if (x) run.to(0);
    },
    mark() { for (const s of slots) s.img.classList.toggle('reject', s.i >= 0 && s.i < o.n && o.rejected(s.i)); },
    /** The end of the run: it gives a little and comes back. @param {number} d */
    bump(d) { run.stop(); run.x = -d * 18; place(); run.to(0); },
    zoomed: () => z.k > 1.02,
    /** 100 % at the middle, or the whole photo again. */
    toggle() { const one = fit().one; zoomTo(z.k > 1.02 ? 1 : one > 1.15 ? one : 2, W / 2, H / 2); },
    stop() { ro.disconnect(); halt(); run.stop(); },
  };
}
