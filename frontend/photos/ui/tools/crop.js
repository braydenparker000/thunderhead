// @ts-check
// The Crop tab (EDITOR-ARCHITECTURE.md §4.2 row 6; the finished look, 2027-01-02). In hand: the angle under its needle (Auto from
// the picture's own lines, or a horizon drawn on the photo), the frame's shapes as words (the chosen one tapped again stands on its
// other side), and what turns and flips it. Two rooms: Perspective (four lines, upright in one tap, or two lines drawn along what
// should stand upright) and Frame (a shape of one's own, whether the shape is kept, the lines over the photo, the size that is
// left). The crop is the edit's (engine/crop.js maths); the photo shows whole while the tab is up (ui/layers/cropframe.js).
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import { geo, setGeo, tools, mount as onPhoto, unmount as offPhoto, draw as redraw } from '../layers/cropframe.js';
import { PRESETS, boxOf, fit, guided, outSize, parseRatio, ratioOf, rectOf, shares } from '../layers/cropmath.js';
import { setView, view } from '../layers/view.js';
import { h, toast } from '../layers/dom.js';
import { env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { segmented, toggle } from '../controls/basic.js';
import { slider } from '../controls/slider.js';
import { sheet } from '../controls/scope.js';
import { toolEvents } from '../editor/sheet.js';
import { lines, own } from './board.js';

/** @typedef {import('../layers/engine.js').Crop} Crop */
/** The crop with a new shape: the frame as large as fits, centred. @param {Crop} c @param {string} aspect @param {boolean} portrait */
function shaped(c, aspect, portrait) {
  const [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(c, uw, uh), r = ratioOf(aspect, portrait, bw, bh);
  return { ...c, aspect, portrait, rect: r ? shares(fit(r, bw, bh), bw, bh) : c.rect };
}
const sizeText = () => { const c = geo(), [uw, uh] = deps.engine.uncropped(), [w, hh] = outSize(c, uw, uh, deps.engine.cell()); return `${w.toLocaleString('en-US')} × ${hh.toLocaleString('en-US')} · ${((w * hh) / 1e6).toFixed(1)} MP`; };
/** A sign with its word under it. @param {string} words @param {string} ic @param {string} label @param {(b: HTMLElement) => void} run */
const act = (words, ic, label, run) => h('button', { type: 'button', class: 't2-act', 'aria-label': label, 'aria-pressed': null, onclick: (/** @type {any} */ e) => run(e.currentTarget) }, icon(ic, 23), h('span', {}, words));
const press = (/** @type {HTMLElement} */ b, /** @type {boolean} */ on) => b.setAttribute('aria-pressed', String(on));
/** Follows the crop while `el` stands. @param {HTMLElement} el @param {() => void} sync */
const follow = (el, sync) => { sync(); let stood = false; const off = store.listen(() => { if (!el.isConnected) { if (stood) off(); return; } stood = true; sync(); }); };

/** The frame back to the whole picture, unturned and upright. */
const resetCrop = () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0, rect: null, aspect: 'Original', portrait: false }, 'reset');
const TILTS = ['vertical', 'horizontal', 'scale', 'keystoneAspect'];
const tilted = () => TILTS.filter((k) => /** @type {any} */ (geo())[k]).length;
const cropped = () => { const c = geo(); return Number(!!c.rect) + Number(!!c.quarter) + Number(c.flipH) + Number(c.flipV) + Number(!!c.angle) + tilted(); };

// ---- the shape ---------------------------------------------------------------------------------------------------------
/** The other side up: a shape that is its own preset (4:5, 5:4) becomes that one. */
function swap() {
  const g = geo(), a = g.aspect || 'Original', p = parseRatio(a), other = p ? `${p[1]}:${p[0]}` : '';
  if (a === 'Free') {   // (a free frame: its own sides changed over, about its middle)
    const [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(g, uw, uh), r = rectOf(g, bw, bh), k = Math.min(1, bw / r.h, bh / r.w), w = r.h * k, hh = r.w * k;
    setGeo({ ...g, rect: shares({ x: Math.max(0, Math.min(bw - w, r.x + r.w / 2 - w / 2)), y: Math.max(0, Math.min(bh - hh, r.y + r.h / 2 - hh / 2)), w, h: hh }, bw, bh) }, 'swapped');
  } else if (PRESETS.includes(other)) setGeo(shaped(g, g.portrait ? a : other, false), g.portrait ? a : other);
  else if (p && p[0] === p[1]) return;
  else if (p) setGeo(shaped(g, `${p[1]}:${p[0]}`, false), 'swapped');
  else setGeo(shaped(g, a, !g.portrait), 'swapped');
  env.tick('detent');
}
/** @type {import('../layers/deps.js').Section} */
const aspect = {
  id: 'aspect', title: 'Shape', bare: true,
  render(el) {
    const row = h('div', { class: 't2-seg', role: 'radiogroup', 'aria-label': 'Shape' });
    const word = (/** @type {string} */ a) => h('button', { type: 'button', role: 'radio', class: 't2-seg-b', 'aria-checked': 'false', dataset: { shape: a }, onclick: () => {
      if ((geo().aspect || 'Original') === a && a !== 'Free') { swap(); return; }
      setGeo(shaped(geo(), a, false), a); env.tick('detent');
    } }, a);
    const more = h('button', { type: 'button', class: 'ly-shape-k', 'aria-label': 'Frame: own shape, lines, size', onclick: () => open('frame') }, icon('sliders-horizontal', 21));
    el.replaceChildren(h('div', { class: 'ly-shapes' }, row, more));
    let was = '', on = '';
    follow(el, () => {
      const now = geo().aspect || 'Original', list = PRESETS.includes(now) ? PRESETS : [...PRESETS, now], key = list.join();
      if (key !== was) { was = key; on = ''; row.replaceChildren(...list.map(word)); }
      if (now === on) return;
      for (const b of /** @type {HTMLElement[]} */ ([...row.children])) { const yes = b.dataset.shape === now; b.setAttribute('aria-checked', String(yes)); b.tabIndex = yes ? 0 : -1; if (yes && row.clientWidth) row.scrollTo({ left: b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2, behavior: on ? 'smooth' : 'auto' }); }
      on = now;
    });
    row.addEventListener('keydown', (e) => {
      const l = /** @type {HTMLElement[]} */ ([...row.children]), i = l.indexOf(/** @type {HTMLElement} */ (document.activeElement)), to = l[i + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : NaN)];
      if (to) { e.preventDefault(); to.focus(); to.click(); }
    });
  },
  edited: () => Number(!!geo().rect),
  reset: () => setGeo({ ...geo(), rect: null, aspect: 'Original', portrait: false }, 'frame reset'),
  beforeAfter: (on) => document.querySelector('.ly-crop')?.classList.toggle('noframe', on),
};
const open = (/** @type {string} */ section) => toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab: 'crop', section } }));

const GRIDS = /** @type {[string, string][]} */ ([['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['grid', 'Grid'], ['none', 'None']]);
/** @type {import('../layers/deps.js').Section} */
const frame = {
  id: 'frame', title: 'Frame', open: false,
  render(el) {
    const field = (/** @type {string} */ label, /** @type {string} */ ph) => h('input', { class: 'ly-num', type: 'text', inputmode: 'decimal', enterkeyhint: 'done', 'aria-label': label, placeholder: ph });
    const wIn = field('Ratio width', 'W'), hIn = field('Ratio height', 'H');
    const apply = () => { if (!wIn.value.trim() || !hIn.value.trim()) return; const p = parseRatio(`${wIn.value}:${hIn.value}`); if (!p) { toast('Two numbers, like 7 and 5'); return; } const a = `${p[0]}:${p[1]}`; if (a !== geo().aspect) setGeo(shaped(geo(), a, false), a); };
    for (const f of [wIn, hIn]) {
      f.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { e.stopPropagation(); if (e.key === 'Enter') { if (f === wIn && !hIn.value) hIn.focus(); else f.blur(); } });
      f.addEventListener('focus', () => f.select()); f.addEventListener('change', apply);
    }
    const lock = toggle({ label: 'Keep the shape', on: true, onChange: (on) => {
      setView({ cropLocked: on });
      if (!on) { setGeo({ ...geo(), aspect: 'Free' }, 'Free'); return; }
      const g = geo(), [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(g, uw, uh), r = rectOf(g, bw, bh); setGeo({ ...g, aspect: `${+(r.w / r.h).toFixed(3)}:1`, portrait: false }, 'locked');
    } });
    const grid = segmented({ label: 'Lines over the photo', options: GRIDS, value: view.cropGrid, onChange: (k) => { setView({ cropGrid: k }); redraw(); } }), size = h('b', { 'aria-live': 'polite' });
    const turn = h('button', { type: 'button', class: 't2-act', 'aria-label': 'Swap the sides', onclick: swap }, icon('swap', 22));
    el.replaceChildren(h('div', { class: 'ly-frows' },
      h('div', { class: 'ly-frow' }, h('span', {}, 'Own shape'), wIn, h('i', { 'aria-hidden': 'true' }, ':'), hIn, turn),
      lock.el, h('div', { class: 'ly-frow seg' }, h('span', {}, 'Lines'), grid.el),
      h('div', { class: 'ly-frow' }, h('span', {}, 'Size'), size)));
    follow(el, () => {
      const c = geo(), now = c.aspect || 'Original';
      lock.set(!!(view.cropLocked && now !== 'Free')); grid.set(view.cropGrid); size.textContent = sizeText();
      if (document.activeElement === wIn || document.activeElement === hIn) return;
      const pc = now === 'Original' || now === 'Free' ? null : parseRatio(now); wIn.value = pc ? String(pc[0]) : ''; hIn.value = pc ? String(pc[1]) : '';
    });
  },
  edited: cropped, reset: resetCrop, beforeAfter: (on) => document.querySelector('.ly-crop')?.classList.toggle('noframe', on),
};

// ---- the angle -----------------------------------------------------------------------------------------------------------
/** What looks for lines in the photo: one at a time, its key turning as it looks; a crop changed meanwhile keeps what the owner did. @template T
 * @param {() => Promise<T>} find @param {(found: T) => void | Promise<void>} then @param {HTMLElement} [key] */
async function look(find, then, key) {
  if (looking) return;
  looking = true; key?.setAttribute('aria-busy', 'true');
  const pid = deps.engine.id(), was = JSON.stringify(geo());
  try { const found = await find(); if (deps.engine.id() === pid && JSON.stringify(geo()) === was) await then(found); } finally { looking = false; key?.removeAttribute('aria-busy'); }
}
let looking = false;
/** Straightens from the photo's own lines (engine/level.js `tilt`). @param {HTMLElement} [key] */
const levelled = (key) => look(() => deps.engine.level(), straight, key);
/** @param {number} t */
function straight(t) {
  const g = geo(), a = Math.max(-45, Math.min(45, +((g.flipH !== g.flipV ? t : -t)).toFixed(2)));
  if (Math.abs(a - g.angle) < 0.05) { toast('Already level'); return; }
  setGeo({ ...g, angle: a }, `auto level ${a.toFixed(2)}°`); env.tick('done');
}
/** One tap for buildings: finds the walls that should stand upright (engine/level.js `uprights`) and sets Vertical and the
 * angle so that they do; a photo without such lines is only straightened. */
const upright = (/** @type {HTMLElement} */ key) => look(() => deps.engine.uprights(), stood, key);
/** @param {any} found */
async function stood(found) {
  if (!found) { toast('No upright lines here, straightened instead'); straight(await deps.engine.level()); return; }
  const [w, hh] = deps.engine.uncropped(), r = guided(found.map((/** @type {[number, number][]} */ l) => l.map(([u, v]) => [u * w, v * hh])), { ...geo(), vertical: 0, angle: 0 }, w, hh);
  setGeo(r.crop, `upright (Vertical ${Math.round(r.crop.vertical)}, ${r.crop.angle.toFixed(1)}°)`); env.tick('done');
}
document.addEventListener('tools:upright', () => void look(() => deps.engine.uprights(), stood));

/** A line drawn on the photo, for `what`; asked for again, it is put away. @param {'horizon' | 'guided'} what */
function draws(what) {
  tools.line = tools.line === what ? '' : what; tools.lines = []; tools.onDone = () => { env.tick('done'); store.tell(); };
  store.tell(); redraw();
}
const SPAN = 45, PX = 9;
const degrees = (/** @type {number} */ v) => `${v > 0.004 ? '+' : v < -0.004 ? '−' : ''}${Math.abs(v).toFixed(Math.abs(v * 10 - Math.round(v * 10)) > 0.01 ? 2 : 1)}°`;
/** The angle: a scale that runs under a needle that stays, its number over it. The slider's own touch (controls/slider.js): a slow finger
 * is fine, a quick one runs on, two taps level it, a tap on the number types it. */
function angle() {
  const c = h('canvas', { class: 'ly-ang-c', 'aria-hidden': 'true' });
  let p = 0.5, W = 0, felt = 0, held = () => false;
  const paint = () => {
    if (!W) return;
    const x = sheet(c, W, 30), v = (p - 0.5) * 2 * SPAN, m = W / 2;
    for (let q = Math.max(-SPAN, Math.ceil(v - m / PX)); q <= Math.min(SPAN, v + m / PX); q++) {
      const at = m + (q - v) * PX, f = Math.max(0, 1 - ((at - m) / m) ** 2), long = q % 5 === 0;
      x.fillStyle = `rgba(255,255,255,${((q === 0 ? 1 : long ? 0.62 : 0.32) * f).toFixed(3)})`; x.fillRect(at - 0.5, 27 - (long ? 12 : 7), 1, long ? 12 : 7);
    }
    x.fillStyle = getComputedStyle(c).getPropertyValue('--ed-red') || '#f0193c'; x.fillRect(m - 0.75, 6, 1.5, 23);
  };
  const put = (/** @type {number} */ v, /** @type {string} */ g) => setGeo({ ...geo(), angle: +v.toFixed(2) }, `straightened ${v.toFixed(1)}°`, `angle:${g}`);
  const turning = (/** @type {boolean} */ on) => { if (tools.turning === on) return; tools.turning = on; redraw(); };
  const s = slider({ label: 'Straighten', control: { id: 'geometry.angle', label: 'Straighten', min: -SPAN, max: SPAN, step: 0.1, def: 0, fine: 0.01, format: degrees }, value: geo().angle, start: 0, marks: [], travel: () => 2 * SPAN * PX, runs: true, fling: true,
    onPlace: (at) => { p = at; const d = Math.round((at - 0.5) * 2 * SPAN); if (d !== felt && held()) env.tick('detent'); felt = d; paint(); },
    onInput: (v, how) => { turning(true); put(v, how.gesture); }, onCommit: (v, how) => { put(v, how.gesture); turning(false); },
    onCompare: (on) => plain(on) });
  held = s.dragging;
  s.el.classList.add('ly-ang'); s.track.append(c);
  const ro = new ResizeObserver(() => { const w = s.el.clientWidth; if (w !== W) { W = w; paint(); } }); ro.observe(s.el);
  return s;
}
/** @type {import('../layers/deps.js').Section} */
const straighten = {
  id: 'straighten', title: 'Straighten', bare: true,
  render(el) {
    const s = angle(), horizon = act('Horizon', 'ruler', 'Draw a level line on the photo', () => draws('horizon'));
    el.replaceChildren(h('div', { class: 'ly-angle' }, act('Auto', 'magic-wand', 'Straighten from the photo’s own lines', (b) => void levelled(b)), s.el, horizon));
    follow(el, () => { if (!s.dragging()) s.set(geo().angle); press(horizon, tools.line === 'horizon'); });
  },
  edited: () => Number(geo().angle !== 0),
  reset: () => setGeo({ ...geo(), angle: 0 }, 'straighten reset'),
  beforeAfter: () => {},
};

/** @type {import('../layers/deps.js').Section} */
const rotate = {
  id: 'rotate', title: 'Turn and flip', bare: true,
  render(el) {
    const turn = (/** @type {number} */ d) => {
      const g = geo(), a = g.aspect || 'Original', p = parseRatio(a), other = p ? `${p[1]}:${p[0]}` : '', next = { ...g, quarter: (g.quarter + d + 4) % 4 };
      setGeo(g.rect && PRESETS.includes(other) ? shaped(next, other, false) : shaped(next, a, a !== 'Original' && a !== 'Free' ? !g.portrait : !!g.portrait), d > 0 ? 'rotated right' : 'rotated left'); env.tick('detent');
    };
    const flipH = act('Mirror', 'flip-horizontal', 'Flip horizontally', () => { setGeo({ ...geo(), flipH: !geo().flipH }, 'flipped across'); env.tick('detent'); });
    const flipV = act('Flip', 'flip-vertical', 'Flip vertically', () => { setGeo({ ...geo(), flipV: !geo().flipV }, 'flipped down'); env.tick('detent'); });
    const tilt = act('Perspective', 'perspective', 'Perspective', () => open('keystone'));
    el.replaceChildren(h('div', { class: 't2-acts' }, act('Upright', 'upright', 'Stand the walls upright', (b) => void upright(b)), act('Left', 'arrow-u-up-left', 'Rotate left 90°', () => turn(-1)), act('Right', 'arrow-u-up-right', 'Rotate right 90°', () => turn(1)), flipH, flipV, tilt));
    follow(el, () => { const c = geo(); press(flipH, !!c.flipH); press(flipV, !!c.flipV); press(tilt, !!tilted()); });
  },
  edited: () => Number(!!geo().quarter) + Number(geo().flipH) + Number(geo().flipV),
  reset: () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false }, 'rotation reset'),
  beforeAfter: () => {},
};

const tilts = /** @type {[string, string][]} */ ([['vertical', 'Vertical'], ['horizontal', 'Horizontal'], ['scale', 'Scale'], ['keystoneAspect', 'Stretch']]).map(([k, label]) => own(`geometry.${k}`, label, { min: -100,
  get: () => /** @type {any} */ (geo())[k] ?? 0, put: (v, g) => setGeo({ ...geo(), [k]: Math.round(v) }, `${label} ${Math.round(v)}`, `key:${k}:${g}`) }));
/** @type {import('../layers/deps.js').Section} */
const keystone = {
  id: 'keystone', title: 'Perspective', open: true,
  render(el) {
    const guide = act('Two lines', 'line-segment', 'Draw two lines along what should stand upright', () => draws('guided'));
    lines(() => tilts, store.listen)(el);
    el.append(h('div', { class: 't2-acts boxed' }, act('Upright', 'upright', 'Stand the walls upright', (b) => void upright(b)), guide));
    follow(el, () => press(guide, tools.line === 'guided'));
  },
  edited: tilted,
  reset: () => setGeo({ ...geo(), vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0 }, 'keystone reset'),
  beforeAfter: () => {},
};
/** Before and after: the tab shows the whole picture already; held, it shows with nothing turned, tilted or flipped. @param {boolean} on */
const plain = (on) => document.querySelector('.ly-crop-pic')?.classList.toggle('plain', on);
for (const sec of [straighten, rotate, keystone]) sec.beforeAfter = plain;

/** What a crop is made with, under the photo. @param {HTMLElement} el */
function peek(el) {
  const parts = [straighten, aspect, rotate].map((s) => { const box = h('div', {}); el.append(box); s.render(box); return box; });
  return () => { for (const p of parts) p.remove(); };
}
// (a room's own lines over the photo, and no line tool left in hand as it opens or closes)
toolEvents.addEventListener('room', (e) => { const id = /** @type {CustomEvent} */ (e).detail; if (tools.room === id) return; tools.room = id; if (tools.line) { tools.line = ''; tools.lines = []; store.tell(); } redraw(); });

export const TOOL = { title: 'Crop', icon: 'crop', peek, sections: [straighten, aspect, rotate, keystone, frame], mount() { void deps.docReady(); onPhoto(); }, unmount() { tools.turning = false; offPhoto(); } };
void deps.registerTool('crop', TOOL);
