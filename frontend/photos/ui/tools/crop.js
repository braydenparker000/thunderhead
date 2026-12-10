// @ts-check
// The Crop tab (EDITOR-ARCHITECTURE.md §4.2 row 6): the frame's shape (presets, a ratio typed, lock, swap, its overlay,
// the size it leaves in pixels), straighten (a ruler dragged like a dial, fine when held first, Auto from the
// picture's own lines, or a horizon drawn on the photo), quarter turns and flips, and keystone (Vertical, Horizontal,
// Scale, and guided: two lines drawn along what should stand upright). The crop is the edit's (engine/crop.js maths,
// unchanged); the photo shows whole while the tab is up (ui/layers/cropframe.js). Keystone Aspect is not offered:
// the engine does not draw it yet.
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
/** A section that updates only when its key changes (never rebuilding under a finger or while typing). @param {string} id @param {string} title @param {() => (Node | null)[]} body @param {Partial<import('../layers/deps.js').Section> & { keyOf?: () => string }} [more] */
function section(id, title, body, more = {}) {
  const { keyOf, ...rest } = more;
  return /** @type {import('../layers/deps.js').Section} */ ({
    id, title, edited: () => 0, reset: () => {}, beforeAfter: () => {}, ...rest,
    render(el) {
      let busy = false, lastKey = '';
      const draw = () => {
        if (busy || (document.activeElement instanceof HTMLInputElement && el.contains(document.activeElement))) return;
        const k = keyOf ? keyOf() : '';
        if (keyOf && k === lastKey) return;
        lastKey = k;
        el.replaceChildren(.../** @type {Node[]} */ (body().filter(Boolean)));
      };
      el.addEventListener('pointerdown', () => { busy = true; });
      for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => { busy = false; requestAnimationFrame(draw); });
      draw(); const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
    },
  });
}
const key = (/** @type {string} */ words, /** @type {boolean} */ on, /** @type {() => void} */ run, /** @type {string} */ ic = '', /** @type {string} */ label = '') => h('button', { type: 'button', class: `ly-chip${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': label || null, onclick: run }, ic ? icon(ic, 16) : null, words);

const aspect = section('aspect', 'Crop', () => {
  const c = geo(), custom = !PRESETS.includes(c.aspect || 'Original');
  let wIn = /** @type {HTMLInputElement} */ (/** @type {unknown} */ (null)), hIn = wIn;
  const apply = () => { const p = parseRatio(`${wIn.value}:${hIn.value}`); if (!p) { toast('Type two numbers, like 7 and 5'); return; } setGeo(shaped(geo(), `${p[0]}:${p[1]}`, false), `${p[0]}:${p[1]}`); };
  const pc = custom ? parseRatio(c.aspect || '') : null;
  return [
    h('div', { class: 'ly-chips', role: 'group', 'aria-label': 'Aspect' }, ...PRESETS.map((a) => key(a, (c.aspect || 'Original') === a, () => setGeo(shaped(geo(), a, a === 'Original' ? !!geo().portrait : false), a)))),
    h('div', { class: 'ly-ratio' },
      h('span', { class: 'ly-ratio-label' }, 'Custom'),
      wIn = h('input', { class: 'ly-num', type: 'text', inputmode: 'decimal', 'aria-label': 'Ratio width', value: pc ? String(pc[0]) : '', placeholder: 'W' }),
      h('span', { class: 'ly-ratio-colon', 'aria-hidden': 'true' }, ':'),
      hIn = h('input', { class: 'ly-num', type: 'text', inputmode: 'decimal', 'aria-label': 'Ratio height', value: pc ? String(pc[1]) : '', placeholder: 'H', onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') apply(); } }),
      h('button', { type: 'button', class: 'ly-text-key', onclick: apply }, 'Set'),
      key('', view.cropLocked && c.aspect !== 'Free', () => { const on = !(view.cropLocked && geo().aspect !== 'Free'); setView({ cropLocked: on }); if (!on) setGeo({ ...geo(), aspect: 'Free' }, 'Free'); else { const g = geo(), [uw, uh] = deps.engine.uncropped(), [bw, bh] = boxOf(g, uw, uh), r = rectOf(g, bw, bh); setGeo({ ...g, aspect: `${+(r.w / r.h).toFixed(3)}:1`, portrait: false }, 'locked'); } }, view.cropLocked && c.aspect !== 'Free' ? 'lock-simple' : 'lock-simple-open', view.cropLocked && c.aspect !== 'Free' ? 'Shape locked' : 'Shape free'),
      key('', !!c.portrait, () => setGeo(shaped(geo(), geo().aspect || 'Original', !geo().portrait), 'swapped'), 'swap', 'Swap orientation')),
    h('div', { class: 'ly-chips small', role: 'group', 'aria-label': 'Overlay' }, h('span', { class: 'ly-chips-label' }, 'Overlay'),
      ...[['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['grid', 'Grid'], ['none', 'None']].map(([k, w]) => key(w, view.cropGrid === k, () => { setView({ cropGrid: k }); redraw(); }))),
    h('div', { class: 'ly-size' }, icon('crop', 16), h('span', { 'aria-live': 'polite' }, sizeText()),
      h('button', { type: 'button', class: 'ly-text-key', onclick: () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0, rect: null, aspect: 'Original', portrait: false }, 'reset') }, icon('arrow-counter-clockwise', 16), 'Reset crop')),
  ];
}, {
  keyOf: () => { const c = geo(); return `${c.aspect}|${!!c.portrait}|${view.cropLocked}|${view.cropGrid}|${sizeText()}`; },
  edited: () => Number(!!geo().rect), reset: () => setGeo({ ...geo(), rect: null, aspect: 'Original', portrait: false }, 'frame reset'),
  beforeAfter: (on) => document.querySelector('.ly-crop')?.classList.toggle('noframe', on),
});

/** The straighten ruler: ticks every degree (long every 5°), the angle under the red mark; a drag moves it by the finger's
 * travel (0.1° a px; held still first, 0.01°), two taps reset, arrows step a tenth. */
function ruler() {
  const c = geo(), track = h('div', { class: 'ly-ruler-ticks' }), el = h('div', { class: 'ly-ruler', role: 'slider', tabindex: '0', 'aria-label': 'Straighten', 'aria-valuemin': '-45', 'aria-valuemax': '45', 'aria-valuenow': String(c.angle), 'aria-valuetext': `${c.angle.toFixed(2)}°` },
    track, h('span', { class: 'ly-ruler-mark', 'aria-hidden': 'true' }));
  for (let d = -45; d <= 45; d++) track.append(h('span', { class: `ly-tick${d % 5 ? '' : ' long'}${d === 0 ? ' zero' : ''}` }, d % 15 ? '' : `${d}°`));
  const place = (/** @type {number} */ a) => { track.style.transform = `translateX(${-(a + 45) * 12}px)`; el.setAttribute('aria-valuenow', String(a)); el.setAttribute('aria-valuetext', `${a.toFixed(2)}°`); };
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
  id: 'straighten', title: 'Straighten',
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
    const hint = h('p', { class: 'ly-hint' }, icon('line-segment', 16), 'Draw along something level: the photo turns to match');
    el.replaceChildren(h('div', { class: 'ly-angle' }, val), rl.el, h('div', { class: 'ly-chips' }, autoBtn, horizonBtn), hint);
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

const rotate = section('rotate', 'Rotate & flip', () => {
  const c = geo(), turn = (/** @type {number} */ d) => { const g = geo(); setGeo(shaped({ ...g, quarter: (g.quarter + d + 4) % 4 }, g.aspect || 'Original', g.aspect && g.aspect !== 'Original' && g.aspect !== 'Free' ? !g.portrait : !!g.portrait), d > 0 ? 'rotated right' : 'rotated left'); };
  return [h('div', { class: 'ly-chips' },
    key('Left', false, () => turn(-1), 'arrow-counter-clockwise', 'Rotate left 90°'), key('Right', false, () => turn(1), 'arrow-clockwise', 'Rotate right 90°'),
    key('Flip', c.flipH, () => setGeo({ ...geo(), flipH: !geo().flipH }, 'flipped across'), 'flip-horizontal', 'Flip horizontally'),
    key('Flip', c.flipV, () => setGeo({ ...geo(), flipV: !geo().flipV }, 'flipped down'), 'flip-vertical', 'Flip vertically'))];
}, { keyOf: () => { const c = geo(); return `${c.quarter}|${!!c.flipH}|${!!c.flipV}`; }, edited: () => Number(!!geo().quarter) + Number(geo().flipH) + Number(geo().flipV), reset: () => setGeo({ ...geo(), quarter: 0, flipH: false, flipV: false }, 'rotation reset') });

/** @type {import('../layers/deps.js').Section} */
const keystone = {
  id: 'keystone', title: 'Keystone',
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
      el.replaceChildren(...rows, h('div', { class: 'ly-chips' }, guide, h('span', { class: 'ly-note' }, 'Draw two lines along what should stand upright')));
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

export const TOOL = { title: 'Crop', icon: 'crop', sections: [aspect, straighten, rotate, keystone], mount() { void deps.docReady(); onPhoto(); }, unmount() { offPhoto(); } };
void deps.registerTool('crop', TOOL);
