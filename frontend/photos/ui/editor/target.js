// @ts-check
// Drag on the photo (from a word's menu in Light and Color, and from the curve and the mixer): a finger put down on a part of
// the photo and moved up (or to the right) lifts what that part is made of, down (or left) lowers it. In Light it is the tone there
// (Blacks, Shadows, Brightness, Highlights or Whites), with the curve open the curve itself at that tone, in Color the colours there (the mixer's
// hue, saturation or lightness, whichever its lines moved last; in black & white how light they turn). A ring marks the
// place, a hair beside it how far, a tag says what; the strip, the curve or the mixer move with it. One drag is one
// step for Undo. Two fingers zoom and move the photo, as do two quick taps: a second finger gives back what the first had moved.
import { h, env, gestureId } from '../controls/h.js';
import { addPoint, movePoint, LINEAR } from '../controls/curve.js';
import { BAND_HUE } from '../tools/kit.js';
import * as deps from './deps.js';
import { colourAt, seenAt, stopPicking } from './pick.js';
import { bandsAt, toneAt } from './part.js';
import { setActive } from '../tools/kit.js';
import { curveChannel, lumaOf } from '../tools/curves.js';
import { mixerBy, setMixerBand } from '../tools/color-editor.js';
import { bwOn } from '../tools/bw.js';

/** @typedef {{ name: string, value: string, hue?: number, at: number, from: number }} Said `at`, `from`: where the value stands and stood, −1..1 */
/** @typedef {{ set: (d: number, g: string, done: boolean) => Said, tap?: (g: string) => void }} Held `tap`: what a finger that did not move does */
const FAR = 200;

/** @param {{ tab: () => string, alone: () => string, changed: (on: boolean) => void }} sheet what is up now */
export function target(sheet) {
  let layer = /** @type {HTMLElement | null} */ (null), gone = () => {}, im = /** @type {ImageData | null} */ (null), seen = /** @type {import('./pick.js').Seen | null} */ (null), stamp = -1;
  const fits = () => ['light', 'color'].includes(sheet.tab()) && ['', 'aim', 'curves', 'mixer', 'bw'].includes(sheet.alone());
  /** The photo's pixels as shown now, read ahead so a finger does not wait for them; one reading at a time (a second one asked for
   * beside it can come back with nothing), asked again when it does: a few times by itself, over a photo still being drawn. @type {Promise<ImageData | null> | null} */
  let reading = null;
  let again = 0, misses = 0;
  const read = () => (reading ||= deps.engine.pixels().catch(() => null).then((x) => { reading = null; if (x && layer) { im = x; misses = 0; layer.dataset.ready = ''; } else if (!x) { stamp = -1; clearTimeout(again); if (layer && ++misses < 20) again = window.setTimeout(look, 300); } return x; }));
  const look = () => { if (!layer || deps.drafting() || stamp === deps.engine.stamp()) return; stamp = deps.engine.stamp(); void read(); };
  const pixels = async () => { for (let i = 0; i < 3 && layer; i++) { const x = await read(); if (x) return x; } return null; };
  /** What is on the screen: it will do until the whole frame has come (behind other work that took seconds). */
  const glance = () => { const l = layer; return deps.engine.near().then((x) => { if (x && l && layer === l) { seen = x; l.dataset.ready = ''; } }); };
  const off = deps.onSession(look);
  const stop = () => { if (!layer) return; gone(); gone = () => {}; layer = null; im = seen = null; stamp = -1; misses = 0; clearTimeout(again); sheet.changed(false); };

  /** What a drag from a colour moves: `set(d)` lays a change of d (−100..100) and says what it came to.
   * @param {number[]} rgb @returns {null | Held} */
  function held(rgb) {
    const d = deps.doc(), l = lumaOf(rgb), share = (/** @type {any} */ c, /** @type {number} */ v) => (v >= 0 ? v / (c.max || 1) : -v / (c.min || -1));
    if (sheet.tab() === 'color') {
      const mono = bwOn(), by = mixerBy(), bands = bandsAt(rgb);
      if (!bands.length) { deps.say('There is no color there'); return null; }
      const own = bands.map(([b, w]) => { const p = mono ? `color.bw.mix.${b}` : `color.mixer.${b}.${by}`, c = /** @type {any} */ (deps.controlAt(p)); return { b, w, p, c, v: Number(d.get(p)) }; });
      const most = own.reduce((a, b) => (b.w > a.w ? b : a));
      if (!mono) setMixerBand(most.b);
      return { set: (n, g) => {
        const now = own.map((o) => ({ ...o, to: Math.max(o.c.min, Math.min(o.c.max, Math.round(o.v + n * o.w))) })), name = (/** @type {{ b: string }} */ o) => o.b[0].toUpperCase() + o.b.slice(1);
        deps.doc().batch(now.map((o) => /** @type {[string, any]} */ ([o.p, o.to])), now.map((o) => `${name(o)} ${o.c.format(o.to)}`).join(', '), g);   // (two colours at once: one change, so one step)
        const me = /** @type {typeof now[0]} */ (now.find((o) => o.p === most.p));
        return { name: name(me), value: me.c.format(me.to), hue: BAND_HUE[me.b], at: share(me.c, me.to), from: share(me.c, me.v) };
      } };
    }
    if (sheet.alone() === 'curves') {
      const ch = curveChannel(), p = `curves.${ch}`, x = ch === 'r' ? rgb[0] : ch === 'g' ? rgb[1] : ch === 'b' ? rgb[2] : l;
      const was = /** @type {import('../controls/curve.js').Pts} */ (d.get(p) || LINEAR), [next, at] = addPoint(was, x);
      const i = at >= 0 ? at : was.reduce((b, q, k) => (Math.abs(q[0] - x) < Math.abs(was[b][0] - x) ? k : b), 0), y = next[i][1];
      return { tap: (g) => { deps.doc().commit(p, next, g, 'Curve'); }, set: (n, g, done) => { const to = movePoint(next, i, next[i][0], y + n / 255); (done ? deps.doc().commit : deps.doc().input)(p, to, g, 'Curve'); return { name: String(Math.round(to[i][0] * 255)), value: String(Math.round(to[i][1] * 255)), at: to[i][1] * 2 - 1, from: y * 2 - 1 }; } };
    }
    const p = toneAt(l), c = /** @type {any} */ (deps.controlAt(p)), v = Number(d.get(p));
    setActive('light', p);
    return { set: (n, g, done) => { const to = Math.max(c.min, Math.min(c.max, Math.round(v + n))); (done ? deps.doc().commit : deps.doc().input)(p, to, g); return { name: c.label, value: c.format(to), at: share(c, to), from: share(c, v) }; } };
  }

  function start() {
    const vw = deps.viewer();
    if (!vw?.overlay) return;
    stopPicking();
    const name = h('span'), val = h('b'), sw = h('i', { class: 't2-aim-sw' }), fill = h('i', { class: 't2-aim-fill' }), mark = h('i', { class: 't2-aim-mark' });
    const spot = h('div', { class: 't2-aim-spot', hidden: true }, h('i', { class: 't2-aim-ring' }), h('div', { class: 't2-aim-bar' }, fill, mark), h('div', { class: 't2-aim-tag' }, sw, name, val));
    const l = h('div', { class: 't2-aim-layer', role: 'application', 'aria-label': 'Drag up or down on a part of the photo' }, spot);
    layer = l; gone = vw.overlay('aim', l); look(); sheet.changed(true); void glance();
    /** @typedef {null | { id: number, x: number, y: number, x0: number, y0: number, axis: '' | 'x' | 'y', g: string, w: Held | null, got: Promise<unknown>, n: number, last: number, raf: number, box: DOMRect }} G */
    let g = /** @type {G} */ (null), tap = { t: -1e9, x: 0, y: 0 }, hide = 0;
    const words = (/** @type {Said | null} */ s) => {
      name.textContent = s ? s.name : ''; val.textContent = s ? s.value : '…'; sw.hidden = s?.hue === undefined;
      if (s?.hue !== undefined) sw.style.background = `hsl(${s.hue} 82% 56%)`;
      const at = s ? s.at : 0, a = Math.max(at, 0), b = Math.min(at, 0);
      mark.style.transform = `translateY(${(-at * 58).toFixed(1)}px)`; fill.style.transform = `translateY(${((1 - a) * 58).toFixed(1)}px) scaleY(${((a - b) / 2).toFixed(4)})`;
    };
    const place = () => {   // (the ring stays where the finger went down; the hair and the tag stand on the side with room)
      if (!g) return;
      const x = g.x0 - g.box.left, y = g.y0 - g.box.top, up = Math.max(0, 66 - y) - Math.max(0, y + 66 - g.box.height);
      clearTimeout(hide); spot.hidden = false; spot.classList.remove('bye'); spot.classList.toggle('left', x > g.box.width - 200); spot.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      for (const q of /** @type {HTMLElement[]} */ ([mark.parentElement, name.parentElement])) q.style.marginTop = `${up}px`;
    };
    const bye = () => { spot.classList.add('bye'); hide = window.setTimeout(() => { spot.hidden = true; }, 260); };
    l.addEventListener('pointerdown', (e) => {
      if (g) { const q = g; g = null; cancelAnimationFrame(q.raf); bye(); void q.got.then(() => deps.doc().drop(q.g)); return; }   // a second finger: not a drag after all, so what it moved goes back
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const pt = vw.toPicture(e.clientX, e.clientY);
      if (!pt || !(pt.u >= 0 && pt.u <= 1 && pt.v >= 0 && pt.v <= 1)) return;
      const id = gestureId(), take = () => { if (layer !== l) return false; const rgb = im ? colourAt(im, pt.u, pt.v) : seenAt(seen, pt.u, pt.v); if (rgb) me.w = held(rgb); return !!rgb; };
      const me = /** @type {NonNullable<G>} */ ({ id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, axis: '', g: id, w: null, n: 0, last: 0, raf: 0, got: Promise.resolve(), box: l.getBoundingClientRect() });
      g = me;
      const had = take();
      if (!had) me.got = glance().then(async () => { if (!take()) { im = (await pixels()) || im; take(); } }).then(() => { if (g === me && me.w) words(me.w.set(Math.round(me.n), id, false)); });   // (opened this moment, and the photo is still being read, which waits for a finger to lift: the drag then counts from where it began)
      if (me.w || !had) { place(); words(me.w ? me.w.set(0, id, false) : null); env.tick('detent'); }
    });
    l.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x0, dy = g.y0 - e.clientY;
      if (!g.axis) { if (Math.hypot(dx, dy) < 5) return; g.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y'; }
      const far = g.axis === 'x' ? dx : dy;
      g.n = Math.max(-FAR, Math.min(FAR, (far - Math.sign(far) * 5) * 0.55 * env.sensitivity()));
      if (!g.raf) g.raf = requestAnimationFrame(() => { if (!g) return; g.raf = 0; const n = Math.round(g.n); if (n === g.last) return; if (n * g.last < 0 || n === 0) env.tick('detent'); g.last = n; if (g.w) words(g.w.set(n, g.g, false)); });
    });
    const end = (/** @type {PointerEvent} */ e) => {
      if (!g || e.pointerId !== g.id) return;
      const q = g; g = null; cancelAnimationFrame(q.raf); bye();
      const n = Math.round(q.n);
      void q.got.then(() => { if (!q.w || !layer) return; if (!n) { if (q.w.tap && !q.axis && e.type === 'pointerup') q.w.tap(q.g); else deps.doc().drop(q.g); return; } q.w.set(n, q.g, true); env.tick('done'); });
      if (n || q.axis || e.type !== 'pointerup' || q.w?.tap) return;
      if (e.timeStamp - tap.t < 320 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 36) { tap.t = -1e9; vw.toggleZoom(e.clientX, e.clientY); } else tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    };
    l.addEventListener('pointerup', end); l.addEventListener('pointercancel', end);
  }
  return {
    stop, on: () => !!layer, start: () => { if (!layer && fits()) start(); }, toggle: () => { if (layer) stop(); else if (fits()) start(); },
    /** The tool changed: the drag goes with it. */
    sync() { if (layer && !fits()) stop(); },
    end: () => { off(); stop(); },
  };
}
