// @ts-check
// The Crop tab (EDITOR-ARCHITECTURE.md §4.2 row 6). What a crop is made with stands together and always open: straighten
// (a ruler dragged like a dial, fine when held first, Auto from the picture's own lines, or a horizon drawn on the
// photo), the frame's shape (presets in one row), quarter turns, flips and the shape's swap, and the size it leaves in
// pixels. Under them, closed until wanted: Perspective (Vertical, Horizontal, Scale, Aspect, and guided: two lines drawn
// along what should stand upright) and Frame options (a ratio typed, the lock, the overlay). The crop is the edit's
// (engine/crop.js maths); the photo shows whole while the tab is up (ui/layers/cropframe.js).
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import { geo, setGeo, tools, mount as onPhoto, unmount as offPhoto, draw as redraw } from '../layers/cropframe.js';
import { PRESETS, boxOf, fit, outSize, parseRatio, ratioOf, rectOf, shares } from '../layers/cropmath.js';
import { setView, view } from '../layers/view.js';
import { h, toast } from '../layers/dom.js';
import { icon } from '../layers/icons.js';

/** @typedef {import('../layers/engine.js').Crop} Crop */
/** The crop with a new shape: the frame as large as fits, centred. @param {Crop} c @param {string} aspect @param {boolean} portrait */
function shaped(c, aspect, portrait) {
  const [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(c, uw, uh), r = ratioOf(aspect, portrait, bw, bh);
  return { ...c, aspect, portrait, rect: r ? shares(fit(r, bw, bh), bw, bh) : c.rect };
}
const sizeText = () => { const c = geo(), [uw, uh] = deps.engine.uncropped(), [w, hh] = outSize(c, uw, uh, deps.engine.cell()); return `${w.toLocaleString('en-US')} × ${hh.toLocaleString('en-US')} px · ${((w * hh) / 1e6).toFixed(1)} MP`; };
const key = (/** @type {string} */ words, /** @type {boolean} */ on, /** @type {() => void} */ run, /** @type {string} */ ic = '', /** @type {string} */ label = '') => h('button', { type: 'button', class: `ly-chip${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': label || null, onclick: run }, ic ? icon(ic, 22) : null, words);
/** A key with its word under its icon. @param {string} words @param {string} ic @param {string} label @param {() => void} run */
const act = (words, ic, label, run) => h('button', { type: 'button', class: 'ly-act', 'aria-label': label, 'aria-pressed': null, onclick: run }, icon(ic, 26), h('span', {}, words));
/** A shape as a frame in its own proportion over its name. @param {string} a @param {() => void} run */
function shapeKey(a, run) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 34 34', width: '34', height: '34', 'aria-hidden': 'true', class: 'ly-shape-i' })) svg.setAttribute(k, v);
  if (a === 'Free') p.setAttribute('class', 'free');
  svg.append(p);
  let was = 0;
  return { el: h('button', { type: 'button', class: 'ly-chip ly-shape', 'aria-pressed': 'false', onclick: run }, svg, h('span', {}, a)),
    /** @param {number} r its width over its height */
    shape(r) { if (r === was) return; was = r; const w = r >= 1 ? 27 : 27 * r, hh = r >= 1 ? 27 / r : 27, x = (34 - w) / 2, y = (34 - hh) / 2; p.setAttribute('d', a === 'Free' ? 'M5 11V6h5M24 6h5v5M29 23v5h-5M10 28H5v-5' : `M${x.toFixed(2)} ${y.toFixed(2)}h${w.toFixed(2)}v${hh.toFixed(2)}h${(-w).toFixed(2)}z`); } };
}
const setOn = (/** @type {HTMLElement} */ b, /** @type {boolean} */ on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };

/** The frame back to the whole picture, unturned and upright. */
const resetCrop = () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0, rect: null, aspect: 'Original', portrait: false }, 'reset');
const cropped = () => { const c = geo(); return !!(c.rect || c.quarter || c.flipH || c.flipV || c.angle || c.vertical || c.horizontal || c.scale || /** @type {any} */ (c).keystoneAspect); };

/** @type {import('../layers/deps.js').Section} */
const aspect = {
  id: 'aspect', title: 'Shape', bare: true,
  render(el) {
    const shapes = PRESETS.map((a) => /** @type {const} */ ([a, shapeKey(a, () => setGeo(shaped(geo(), a, a === 'Original' ? !!geo().portrait : false), a))]));
    el.replaceChildren(h('div', { class: 'ly-chips line ly-shapes', role: 'group', 'aria-label': 'Shape' }, ...shapes.map(([, k]) => k.el)));
    const sync = () => {
      const c = geo(), now = c.aspect || 'Original', [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(c, uw, uh);
      for (const [a, k] of shapes) { setOn(k.el, now === a); k.shape((a !== 'Free' && ratioOf(a, a === now || a === 'Original' ? !!c.portrait : false, bw, bh)) || 1); }
    };
    sync();
    const off = store.listen(() => { if (el.isConnected) sync(); else off(); });
  },
  edited: () => Number(!!geo().rect),
  reset: () => setGeo({ ...geo(), rect: null, aspect: 'Original', portrait: false }, 'frame reset'),
  beforeAfter: (on) => document.querySelector('.ly-crop')?.classList.toggle('noframe', on),
};
/** @type {import('../layers/deps.js').Section} */
const frame = {
  id: 'frame', title: 'Frame options', open: false,
  render(el) {
    const wIn = h('input', { class: 'ly-num', type: 'text', inputmode: 'decimal', 'aria-label': 'Ratio width', placeholder: 'W' });
    const hIn = h('input', { class: 'ly-num', type: 'text', inputmode: 'decimal', 'aria-label': 'Ratio height', placeholder: 'H' });
    const apply = () => { const p = parseRatio(`${wIn.value}:${hIn.value}`); if (!p) { toast('Type two numbers, like 7 and 5'); return; } setGeo(shaped(geo(), `${p[0]}:${p[1]}`, false), `${p[0]}:${p[1]}`); };
    hIn.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') apply(); });
    const lockBtn = key('', false, () => {
      const on = !(view.cropLocked && geo().aspect !== 'Free');
      setView({ cropLocked: on });
      if (!on) setGeo({ ...geo(), aspect: 'Free' }, 'Free');
      else { const g = geo(), [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(g, uw, uh), r = rectOf(g, bw, bh); setGeo({ ...g, aspect: `${+(r.w / r.h).toFixed(3)}:1`, portrait: false }, 'locked'); }
    }, 'lock-simple-open', 'Shape free');
    const gridBtns = /** @type {[string, HTMLButtonElement][]} */ ([['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['grid', 'Grid'], ['none', 'None']].map(([k, w]) => [k, key(w, false, () => { setView({ cropGrid: k }); redraw(); })]));
    el.replaceChildren(
      h('div', { class: 'ly-ratio' }, h('span', { class: 'ly-ratio-label' }, 'Own shape'), wIn, h('span', { class: 'ly-ratio-colon', 'aria-hidden': 'true' }, ':'), hIn, h('button', { type: 'button', class: 'ly-text-key', onclick: apply }, 'Set'), lockBtn),
      h('div', { class: 'ly-chips-label' }, 'Lines over the photo'),
      h('div', { class: 'ly-chips line', role: 'group', 'aria-label': 'Overlay' }, ...gridBtns.map(([, b]) => b)),
    );
    let lastLocked = /** @type {boolean | null} */ (null);
    const sync = () => {
      const c = geo(), aNow = c.aspect || 'Original', locked = !!(view.cropLocked && c.aspect !== 'Free');
      setOn(lockBtn, locked);
      if (locked !== lastLocked) {
        lastLocked = locked;
        lockBtn.setAttribute('aria-label', locked ? 'Shape locked' : 'Shape free');
        lockBtn.replaceChildren(icon(locked ? 'lock-simple' : 'lock-simple-open', 18));
      }
      for (const [k, b] of gridBtns) setOn(b, view.cropGrid === k);
      const typing = document.activeElement === wIn || document.activeElement === hIn;
      if (!typing) {
        const pc = !PRESETS.includes(aNow) ? parseRatio(aNow) : null;
        wIn.value = pc ? String(pc[0]) : ''; hIn.value = pc ? String(pc[1]) : '';
      }
    };
    sync();
    const off = store.listen(() => { if (el.isConnected) sync(); else off(); });
  },
  edited: () => 0, reset: () => {}, beforeAfter: () => {},
};

/** The straighten ruler: ticks every degree (long every 5°), the angle at the needle; a drag moves it by the finger's
 * travel (0.1° a px; held still first, 0.01°), two taps reset, arrows step a tenth. */
function ruler() {
  const c = geo(), track = h('div', { class: 'ly-ruler-ticks' }), el = h('div', { class: 'ly-ruler', role: 'slider', tabindex: '0', 'aria-label': 'Straighten', 'aria-valuemin': '-45', 'aria-valuemax': '45', 'aria-valuenow': String(c.angle), 'aria-valuetext': `${c.angle.toFixed(2)}°` },
    h('div', { class: 'ly-ruler-lens' }, track), h('span', { class: 'ly-ruler-mark', 'aria-hidden': 'true' }));
  for (let d = -45; d <= 45; d++) track.append(h('span', { class: `ly-tick${d % 5 ? '' : ' long'}${d === 0 ? ' zero' : ''}` }, d % 5 ? '' : h('span', { class: 'ly-tick-l' }, `${d}`)));
  const ticks = [...track.children];
  let told = NaN;
  /** The lines between level and the mark turn red: how far it has been turned. @param {number} a */
  const redden = (a) => { const k = Math.trunc(a) + (a ? Math.sign(a) * 0.5 : 0); if (k === told) return; told = k; ticks.forEach((t, i) => t.classList.toggle('in', !!k && (i - 45) * (i - 45 - k) <= 0)); };
  const place = (/** @type {number} */ a) => { redden(a); track.style.transform = `translateX(${-(a + 45) * 12}px)`; el.setAttribute('aria-valuenow', String(a)); el.setAttribute('aria-valuetext', `${a.toFixed(2)}°`); };
  place(c.angle);
  let g = /** @type {any} */ (null), last = 0;
  el.addEventListener('pointerdown', (e) => { g = { id: e.pointerId, x: e.clientX, a: geo().angle, fine: false, moved: false, gest: `angle:${Date.now()}`, t: setTimeout(() => { if (g && !g.moved) { g.fine = true; el.classList.add('fine'); } }, 350) }; el.setPointerCapture?.(e.pointerId); });
  el.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x; if (!g.moved && Math.abs(dx) < 4) return;
    g.moved = true; clearTimeout(g.t);
    const a = Math.max(-45, Math.min(45, Math.round((g.a - dx * (g.fine ? 0.01 : 0.1)) * 100) / 100));
    place(a); setGeo({ ...geo(), angle: a }, `straightened ${a.toFixed(2)}°`, g.gest);
  });
  const end = (/** @type {PointerEvent} */ e) => { if (!g || e.pointerId !== g.id) return; clearTimeout(g.t); el.classList.remove('fine'); if (!g.moved && e.type === 'pointerup') { const t = performance.now(); if (t - last < 320) setGeo({ ...geo(), angle: 0 }, 'straighten reset'); last = t; } g = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (e) => { const s = e.key === 'ArrowRight' ? 0.1 : e.key === 'ArrowLeft' ? -0.1 : 0; if (!s) return; e.preventDefault(); const a = Math.max(-45, Math.min(45, Math.round((geo().angle + s * (e.shiftKey ? 10 : 1)) * 100) / 100)); setGeo({ ...geo(), angle: a }, `straightened ${a.toFixed(2)}°`); });
  return { el, place, dragging: () => !!g };
}
/** @type {import('../layers/deps.js').Section} */
const straighten = {
  id: 'straighten', title: 'Straighten', bare: true,
  render(el) {
    const val = h('span', { class: 'ly-angle-value', 'aria-hidden': 'true' }, '');
    const rl = ruler();
    const autoBtn = key('Auto', false, () => {
      const pid = deps.engine.id();
      void deps.engine.level().then((/** @type {number} */ t) => {
        if (deps.engine.id() !== pid) return;
        const g = geo(), a = Math.max(-45, Math.min(45, +((g.flipH !== g.flipV ? t : -t)).toFixed(2)));
        setGeo({ ...g, angle: a }, `auto level ${a.toFixed(2)}°`);
      });
    }, 'magic-wand', 'Straighten from the photo’s own lines');
    const horizonBtn = key('Draw horizon', tools.line === 'horizon', () => { tools.line = tools.line === 'horizon' ? '' : 'horizon'; tools.lines = []; tools.onDone = () => store.tell(); store.tell(); redraw(); }, 'ruler');
    const hint = h('p', { class: 'ly-hint' }, icon('line-segment', 16), 'Draw along something level and the photo turns to match');
    el.replaceChildren(h('div', { class: 'ly-angle' }, autoBtn, val, horizonBtn), rl.el, hint);
    const sync = () => {
      const c = geo();
      val.textContent = `${c.angle > 0 ? '+' : c.angle < 0 ? '−' : ''}${Math.abs(c.angle).toFixed(2)}°`;
      if (!rl.dragging()) rl.place(c.angle);
      const on = tools.line === 'horizon';
      horizonBtn.classList.toggle('on', on); horizonBtn.setAttribute('aria-pressed', String(on));
      hint.hidden = !on;
    };
    sync();
    const off = store.listen(() => { if (el.isConnected) sync(); else off(); });
  },
  edited: () => Number(geo().angle !== 0),
  reset: () => setGeo({ ...geo(), angle: 0 }, 'straighten reset'),
  beforeAfter: () => {},
};

/** @type {import('../layers/deps.js').Section} */
const rotate = {
  id: 'rotate', title: 'Turn and flip', bare: true,
  render(el) {
    const turn = (/** @type {number} */ d) => { const g = geo(); setGeo(shaped({ ...g, quarter: (g.quarter + d + 4) % 4 }, g.aspect || 'Original', g.aspect && g.aspect !== 'Original' && g.aspect !== 'Free' ? !g.portrait : !!g.portrait), d > 0 ? 'rotated right' : 'rotated left'); };
    const flipH = act('Mirror', 'flip-horizontal', 'Flip horizontally', () => setGeo({ ...geo(), flipH: !geo().flipH }, 'flipped across'));
    const flipV = act('Flip', 'flip-vertical', 'Flip vertically', () => setGeo({ ...geo(), flipV: !geo().flipV }, 'flipped down'));
    const swap = act('Swap', 'swap', 'Swap orientation', () => setGeo(shaped(geo(), geo().aspect || 'Original', !geo().portrait), 'swapped'));
    const size = h('span', { 'aria-live': 'polite' }, ''), reset = h('button', { type: 'button', class: 'ly-text-key', onclick: resetCrop }, 'Reset');
    el.replaceChildren(
      h('div', { class: 'ly-acts' }, act('Left', 'arrow-u-up-left', 'Rotate left 90°', () => turn(-1)), act('Right', 'arrow-u-up-right', 'Rotate right 90°', () => turn(1)), flipH, flipV, swap),
      h('div', { class: 'ly-size' }, size, reset));
    const sync = () => { const c = geo(); setOn(flipH, !!c.flipH); setOn(flipV, !!c.flipV); setOn(swap, !!c.portrait); size.textContent = sizeText(); reset.disabled = !cropped(); };
    sync();
    const off = store.listen(() => { if (el.isConnected) sync(); else off(); });
  },
  edited: () => Number(!!geo().quarter) + Number(geo().flipH) + Number(geo().flipV),
  reset: () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false }, 'rotation reset'),
  beforeAfter: () => {},
};

/** @type {import('../layers/deps.js').Section} */
const keystone = {
  id: 'keystone', title: 'Perspective', open: false,
  render(el) {
    let made = false, sl = /** @type {Record<string, any>} */ ({}), g = '';
    const draw = async () => {
      const c = /** @type {any} */ (geo());
      if (made) { for (const k of Object.keys(sl)) sl[k]?.set?.(c[k] ?? 0); el.querySelector('.ly-guided')?.classList.toggle('on', tools.line === 'guided'); return; }
      made = true;
      const make = await deps.sliderFn(), rows = [];
      for (const [k, label] of [['vertical', 'Vertical'], ['horizontal', 'Horizontal'], ['scale', 'Scale'], ['keystoneAspect', 'Aspect']]) {
        const s = make({ control: { id: `geometry.${k}`, label, min: -100, max: 100, step: 1, def: 0, fine: 0.1, format: (/** @type {number} */ v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}` }, value: c[k] ?? 0, start: 0,
          onInput: (/** @type {number} */ v) => { g ||= `key:${k}:${Date.now()}`; setGeo({ ...geo(), [k]: Math.round(v) }, `${label} ${Math.round(v)}`, g); },
          onCommit: (/** @type {number} */ v) => { setGeo({ ...geo(), [k]: Math.round(v) }, `${label} ${Math.round(v)}`, g || `key:${k}:${Date.now()}`); g = ''; } });
        sl[k] = s; rows.push(s.el || s);
      }
      const guide = h('button', { type: 'button', class: `ly-chip ly-guided${tools.line === 'guided' ? ' on' : ''}`, onclick: () => { tools.line = tools.line === 'guided' ? '' : 'guided'; tools.lines = []; tools.onDone = () => store.tell(); store.tell(); redraw(); } }, icon('perspective', 16), 'Guided');
      el.replaceChildren(...rows, h('div', { class: 'ly-chips' }, guide), h('p', { class: 'ly-hint' }, 'Guided: draw two lines along what should stand upright'));
    };
    void draw();
    const off = store.listen(() => { if (el.isConnected) void draw(); else off(); });
  },
  edited: () => ['vertical', 'horizontal', 'scale', 'keystoneAspect'].filter((k) => /** @type {any} */ (geo())[k]).length,
  reset: () => setGeo({ ...geo(), vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0 }, 'keystone reset'),
  beforeAfter: () => {},
};
// before/after: the crop's tab shows the whole picture already; the eye shows it with nothing turned, tilted or flipped
for (const sec of [straighten, rotate, keystone]) {
  sec.beforeAfter = (on) => {
    const root = /** @type {HTMLElement | null} */ (document.querySelector('.ly-crop-pic'));
    if (root) root.classList.toggle('plain', on);
  };
}

export const TOOL = { title: 'Crop', icon: 'crop', sections: [straighten, aspect, rotate, keystone, frame], mount() { void deps.docReady(); onPhoto(); }, unmount() { offPhoto(); } };
void deps.registerTool('crop', TOOL);
