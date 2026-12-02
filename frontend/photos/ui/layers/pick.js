// @ts-check
// Object, tap to select (the Layers tab's add menu; engine/seg/object.js, SAM 2.1): the photo encoded once, then each
// tap on the photo adds what is under it (Add) or takes it away (Subtract), a drag draws a box round it (Box), and the
// mask is shown live over the photo as it changes; Done makes the layer, recording the taps and the box so the mask can
// be made again (engine/seg/layer.js `remake`). Taps are kept in mask units' terms of the picture (u, v 0..1 across and
// down the upright, uncropped picture), so a crop or a zoom while picking never moves them.
import * as deps from './deps.js';
import * as store from './store.js';
import { overlay } from './overlay.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';

/** @typedef {{ u: number, v: number, add: boolean }} Tap */
let live = /** @type {null | { stop: () => void }} */ (null);

/** Starts picking an object on the photo open. */
export async function start() {
  live?.stop();
  const ob = await deps.objectStart();
  if (!ob) { toast('Object needs SAM 2.1 and an open photo'); return; }
  const O = ob, { pic } = ob, aspect = pic.width / pic.height;
  let mode = /** @type {'add' | 'sub' | 'box'} */ ('add'), taps = /** @type {Tap[]} */ ([]), box = /** @type {number[] | null} */ (null);
  let mask = /** @type {{ width: number, height: number, data: Uint8Array } | null} */ (null), ctl = /** @type {AbortController | null} */ (null), drag = /** @type {number[] | null} */ (null), busy = false;
  const bar = h('div', { class: 'ly-pick-bar', role: 'toolbar', 'aria-label': 'Select an object' });
  const o = overlay('pick', { draw, down, move, up, label: 'Photo: tap the object to select it' });
  o.el.dataset.tool = 'pick'; o.el.append(bar);
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) bar.addEventListener(t, (e) => e.stopPropagation());   // the bar's own, not a tap
  const say = h('span', { class: 'ly-pick-say', 'aria-live': 'polite' }, 'Reading the photo…');
  const key = (/** @type {typeof mode} */ m, /** @type {string} */ ic, /** @type {string} */ label) => h('button', { type: 'button', class: `ly-seg-key${mode === m ? ' on' : ''}`, 'aria-pressed': String(mode === m), 'data-mode': m, onclick: () => { mode = m; bars(); } }, icon(ic, 16), label);
  function bars() {
    bar.replaceChildren(h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Tap does' }, key('add', 'plus', 'Add'), key('sub', 'subtract', 'Subtract'), key('box', 'square', 'Box')),
      say,
      h('button', { type: 'button', class: 'ly-text-key', disabled: !taps.length && !box, onclick: () => { taps = []; box = null; mask = null; bars(); o.redraw(); } }, icon('arrow-counter-clockwise', 16), 'Clear'),
      h('button', { type: 'button', class: 'ly-text-key', onclick: () => stop() }, icon('x', 16), 'Cancel'),
      h('button', { type: 'button', class: 'ly-text-key primary', disabled: !mask || busy, onclick: () => void done() }, icon('check', 16), 'Done'));
  }
  bars();
  void ob.warm().then((/** @type {any} */ e) => { say.textContent = e ? 'Tap the object' : 'SAM 2.1 could not read the photo'; }, () => { say.textContent = 'SAM 2.1 could not read the photo'; });

  /** Mask units → the picture's (u, v). @param {number[]} q */
  const uv = (q) => [Math.min(1, Math.max(0, q[0])), Math.min(1, Math.max(0, q[1] * aspect))];
  async function ask() {
    ctl?.abort(); const c = (ctl = new AbortController());
    busy = true; bars();
    try {
      const r = await O.preview(taps, box, c.signal);
      if (c.signal.aborted) return;
      mask = r ? r.raster : null; say.textContent = r ? `Selected${r.score != null ? ` · ${Math.round(r.score * 100)}% sure` : ''}` : 'SAM 2.1 is not on this phone';
    } catch (e) { if (/** @type {any} */ (e)?.name !== 'AbortError') { console.warn('pick', e); say.textContent = 'Could not select that'; } }
    finally { if (ctl === c) { busy = false; bars(); o.redraw(); } }
  }
  /** @param {PointerEvent} e @param {any} oo */
  function down(e, oo) { drag = [...uv(oo.where(e).q)]; }
  /** @param {PointerEvent} e @param {any} oo */
  function move(e, oo) { if (mode === 'box' && drag) { const p = uv(oo.where(e).q); box = [Math.min(drag[0], p[0]), Math.min(drag[1], p[1]), Math.max(drag[0], p[0]), Math.max(drag[1], p[1])]; oo.redraw(); } }
  /** @param {PointerEvent} e @param {any} oo */
  function up(e, oo) {
    if (!drag || e.type === 'pointercancel') { drag = null; return; }
    const p = uv(oo.where(e).q);
    if (mode === 'box') { if (box && box[2] - box[0] > 0.01 && box[3] - box[1] > 0.01) void ask(); else box = null; }
    else { taps = [...taps, { u: p[0], v: p[1], add: mode === 'add' }]; void ask(); }
    drag = null; oo.redraw();
  }
  /** The mask tinted over the photo, the taps (green add, red take away) and the box. @param {any} oo */
  function draw(oo) {
    const r = oo.rect(), [ox, oy] = oo.origin(), c = /** @type {HTMLCanvasElement} */ (oo.canvas), W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')); g.clearRect(0, 0, W, H);
    if (mask && r.width > 2) {
      const n = 320, m = Math.max(8, Math.round((n * r.height) / r.width)), im = new ImageData(n, m);
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
        const q = deps.engine.toMask((i + 0.5) / n, (j + 0.5) / m), [u, v] = [q[0], q[1] * aspect];
        if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
        const a = mask.data[Math.floor(v * mask.height) * mask.width + Math.floor(u * mask.width)];
        if (a > 8) im.data.set([60, 140, 255, Math.round(a * 0.55)], (j * n + i) * 4);
      }
      const t = new OffscreenCanvas(n, m); /** @type {OffscreenCanvasRenderingContext2D} */ (t.getContext('2d')).putImageData(im, 0, 0);
      g.drawImage(t, r.left - ox, r.top - oy, r.width, r.height);
    }
    oo.clear();
    const at = (/** @type {number} */ u, /** @type {number} */ v) => oo.at(u, v / aspect);
    for (const t of taps) { const [x, y] = at(t.u, t.v); oo.add('circle', { cx: x, cy: y, r: 9, class: `ly-pick-tap ${t.add ? 'add' : 'sub'}` }); }
    if (box) { const a = at(box[0], box[1]), b = at(box[2], box[3]); oo.add('path', { d: `M${a[0]},${a[1]}L${b[0]},${a[1]}L${b[0]},${b[1]}L${a[0]},${b[1]}Z`, class: 'ly-pick-box' }); }
  }
  async function done() {
    const t = taps, b = box; stop();
    await deps.addAi('object', (/** @type {any} */ x) => store.addLayer('subject', x), toast, (id, name) => store.rename(id, name), { taps: t, box: b, picture: pic });
  }
  function stop() { ctl?.abort(); o.remove(); if (live === me) live = null; }
  const me = { stop };
  live = me;
}
/** Stops picking (the tab closed). */
export const stop = () => live?.stop();
