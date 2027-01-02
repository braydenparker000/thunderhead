// @ts-check
// Drag on the photo (the round key at the photo's corner in Light and Color): a finger put down on a part of the photo and moved up
// or down changes what that part is made of. In Light it is the tone there (Blacks, Shadows, Brightness, Highlights or
// Whites), with the curve open the curve itself at that tone, in Color the colours there (the mixer's hue, saturation or
// lightness, whichever its faders move; in black & white how light they turn). A tag over the finger says what and how much;
// the strip or the faders move with it. One drag is one step for Undo. The key again, or another tool, puts it away.
import { h, env, gestureId } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { addPoint, movePoint, LINEAR } from '../controls/curve.js';
import * as deps from './deps.js';
import { colourAt, photoEl, stopPicking } from './pick.js';
import { bandsAt, toneAt } from './part.js';
import { setActive } from '../tools/kit.js';
import { curveChannel, lumaOf } from '../tools/curves.js';
import { mixerBy } from '../tools/color-editor.js';
import { bwOn } from '../tools/bw.js';

/** @param {{ tab: () => string, alone: () => string }} sheet what is up now */
export function target(sheet) {
  let layer = /** @type {HTMLElement | null} */ (null), im = /** @type {ImageData | null} */ (null), stamp = -1;
  const btn = h('button', { type: 'button', class: 't2-aim', 'aria-pressed': 'false', 'aria-label': 'Drag on the photo to change that part', title: 'Drag on the photo' }, icon('target', 24));
  const fits = () => ['light', 'color'].includes(sheet.tab());
  /** The photo's pixels as shown now, read ahead so a finger does not wait for them; one reading at a time (a second one asked for
   * beside it can come back with nothing), asked again when it does. @type {Promise<ImageData | null> | null} */
  let reading = null;
  const read = () => (reading ||= deps.engine.pixels().catch(() => null).then((x) => { reading = null; if (x && layer) { im = x; layer.dataset.ready = ''; } else if (!x) stamp = -1; return x; }));
  const look = () => { if (!layer || deps.drafting() || stamp === deps.engine.stamp()) return; stamp = deps.engine.stamp(); void read(); };
  const pixels = async () => { for (let i = 0; i < 3 && layer; i++) { const x = await read(); if (x) return x; } return null; };
  const off = deps.onSession(look);
  const stop = () => { layer?.remove(); layer = null; im = null; stamp = -1; btn.setAttribute('aria-pressed', 'false'); };

  /** What a drag from a colour moves: `set(d)` lays a change of d (−100..100) and gives the words for the tag.
   * @param {number[]} rgb @returns {null | { set: (d: number, g: string, done: boolean) => string }} */
  function held(rgb) {
    const d = deps.doc(), l = lumaOf(rgb);
    if (sheet.tab() === 'color') {
      const mono = bwOn(), by = mixerBy(), bands = bandsAt(rgb);
      if (!bands.length) { deps.say('There is no color there'); return null; }
      const own = bands.map(([b, w]) => { const p = mono ? `color.bw.mix.${b}` : `color.mixer.${b}.${by}`, c = /** @type {any} */ (deps.controlAt(p)); return { b, w, p, c, v: Number(d.get(p)) }; });
      return { set: (n, g) => {
        const now = own.map((o) => ({ ...o, to: Math.max(o.c.min, Math.min(o.c.max, Math.round(o.v + n * o.w))) })), words = now.map((o) => `${o.b[0].toUpperCase() + o.b.slice(1)} ${o.c.format(o.to)}`).join('   ');
        deps.doc().batch(now.map((o) => /** @type {[string, any]} */ ([o.p, o.to])), words, g);   // (two colours at once: one change, so one step)
        return words;
      } };
    }
    if (sheet.alone() === 'curves') {
      const ch = curveChannel(), p = `curves.${ch}`, x = ch === 'r' ? rgb[0] : ch === 'g' ? rgb[1] : ch === 'b' ? rgb[2] : l;
      const was = /** @type {import('../controls/curve.js').Pts} */ (d.get(p) || LINEAR), [next, at] = addPoint(was, x);
      const i = at >= 0 ? at : was.reduce((b, q, k) => (Math.abs(q[0] - x) < Math.abs(was[b][0] - x) ? k : b), 0), y = next[i][1];
      return { set: (n, g, done) => { const to = movePoint(next, i, next[i][0], y + n / 255); (done ? deps.doc().commit : deps.doc().input)(p, to, g, 'Curve'); return `In ${Math.round(to[i][0] * 255)}   Out ${Math.round(to[i][1] * 255)}`; } };
    }
    const p = toneAt(l), c = /** @type {any} */ (deps.controlAt(p)), v = Number(d.get(p));
    setActive('light', p);
    return { set: (n, g, done) => { const to = Math.max(c.min, Math.min(c.max, Math.round(v + n))); (done ? deps.doc().commit : deps.doc().input)(p, to, g); return `${c.label} ${c.format(to)}`; } };
  }

  function start() {
    const host = photoEl();
    if (!host) return;
    stopPicking();
    const tag = h('div', { class: 't2-aim-tag', hidden: true });
    const l = h('div', { class: 't2-aim-layer', role: 'application', 'aria-label': 'Drag up or down on a part of the photo' }, tag);
    layer = l; host.append(l); btn.setAttribute('aria-pressed', 'true'); look();
    deps.say('Drag up or down on any part of the photo');
    /** @type {null | { id: number, x: number, y: number, y0: number, g: string, w: ReturnType<typeof held>, got: Promise<unknown>, n: number, last: number, raf: number }} */
    let g = null;
    const place = (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ words) => {
      const r = l.getBoundingClientRect();
      tag.hidden = false; tag.textContent = words;
      const half = tag.offsetWidth / 2 + 8;
      tag.style.transform = `translate(${Math.max(half, Math.min(r.width - half, x - r.left)).toFixed(1)}px, ${Math.max(44, y - r.top - 56).toFixed(1)}px) translate(-50%, -50%)`;
    };
    l.addEventListener('pointerdown', (e) => {
      if (g) { const q = g; g = null; cancelAnimationFrame(q.raf); tag.hidden = true; void q.got.then(() => deps.doc().drop(q.g)); return; }   // a second finger: not a drag after all, so what it moved goes back
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const pt = deps.viewer()?.toPicture?.(e.clientX, e.clientY);
      if (!pt || !(pt.u >= 0 && pt.u <= 1 && pt.v >= 0 && pt.v <= 1)) return;
      const id = gestureId(), take = (/** @type {ImageData | null} */ x) => { if (x) { im = x; me.w = held(colourAt(x, pt.u, pt.v)); } };
      const me = /** @type {{ id: number, x: number, y: number, y0: number, g: string, w: ReturnType<typeof held>, got: Promise<unknown>, n: number, last: number, raf: number }} */ ({ id: e.pointerId, x: e.clientX, y: e.clientY, y0: e.clientY, g: id, w: null, n: 0, last: 0, raf: 0, got: Promise.resolve() });
      g = me;
      try { l.setPointerCapture(e.pointerId); } catch { /* still followed */ }
      if (im) take(im);
      else me.got = pixels().then((x) => { take(x); if (g === me && me.w) place(me.x, me.y, me.w.set(Math.round(me.n), id, false)); });   // (the key was pressed this moment and the photo is still being read, which waits for a finger to lift: the drag then counts from where it began)
      if (me.w || !im) place(e.clientX, e.clientY, me.w ? me.w.set(0, id, false) : '…');
    });
    l.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      g.n = Math.max(-200, Math.min(200, (g.y0 - e.clientY) * 0.55 * env.sensitivity()));
      g.x = e.clientX; g.y = e.clientY;
      if (!g.raf) g.raf = requestAnimationFrame(() => { if (!g) return; g.raf = 0; const n = Math.round(g.n); if (n !== g.last) { if (n * g.last < 0 || n === 0) env.tick('detent'); g.last = n; } if (g.w) place(g.x, g.y, g.w.set(n, g.g, false)); });
    });
    const end = (/** @type {PointerEvent} */ e) => {
      if (!g || e.pointerId !== g.id) return;
      const q = g; g = null; cancelAnimationFrame(q.raf); tag.hidden = true;
      const n = Math.round(q.n);
      void q.got.then(() => { if (!q.w || !layer) return; if (!n) { deps.doc().drop(q.g); return; } q.w.set(n, q.g, true); env.tick('done'); });
    };
    l.addEventListener('pointerup', end); l.addEventListener('pointercancel', end);
  }
  btn.addEventListener('click', () => { if (layer) stop(); else start(); });
  return {
    el: btn, stop, on: () => !!layer, toggle: () => btn.click(),
    /** The tool changed: the key shows where it fits, and the drag goes with its tab. */
    sync() { btn.hidden = !fits(); stop(); },
    end: () => { off(); stop(); btn.remove(); },
  };
}
