// @ts-check
// Color › Color grading (docs/design/EDITOR-ARCHITECTURE.md §4.2; from boards/GradeWheel.js): the 3-way colour balance
// and Global, as Capture One and Lightroom show it. Four small wheels side by side (Shadows, Midtones, Highlights,
// Global) show each zone's tint at a glance; a tap makes one the big wheel, whose puck is dragged by its travel, with its
// hue, saturation and luminance as sliders under it for exact numbers; then Blending and Balance. A wheel's drag is drawn
// as drafts and kept as one step as it lets go.
import { h } from '../controls/h.js';
import { wheel, placeOf } from '../controls/wheel.js';
import * as deps from '../editor/deps.js';
import { sliders, onRefresh } from './kit.js';

const ZONES = ['shadows', 'midtones', 'highlights', 'global'];
const NAME = /** @type {Record<string, string>} */ ({ shadows: 'Shadows', midtones: 'Midtones', highlights: 'Highlights', global: 'Global' });
const ALL = [...ZONES.flatMap((z) => ['h', 's', 'l'].map((a) => `color.grading.${z}.${a}`)), 'color.grading.blending', 'color.grading.balance'];
let zone = 'shadows';

/** @returns {import('../editor/sheet.js').Section} */
export function gradingSection() {
  return {
    id: 'grading', title: 'Color grading', open: false,
    hidden: () => !ALL.some((p) => deps.renders(p)),
    render(el) {
      const minis = h('div', { class: 't2-minis', role: 'tablist', 'aria-label': 'Zone' });
      const big = h('div', { class: 't2-wheel-big' });
      const rows = h('div', {});
      const rest = h('div', {});
      el.append(minis, big, rows, rest);
      sliders(rest, ['color.grading.blending', 'color.grading.balance'], { tab: 'color' });
      const p = (/** @type {string} */ a, z = zone) => `color.grading.${z}.${a}`;
      const val = (/** @type {string} */ a, z = zone) => Number(deps.doc().get(p(a, z))) || 0;
      /** @type {ReturnType<typeof wheel> | null} */
      let w = null;
      let gesture = '';
      const draw = () => {
        minis.replaceChildren(...ZONES.map((z) => {
          const dot = h('span', { class: 't2-mini-dot' }), disc = h('span', { class: 't2-mini-disc' }, dot);
          const at = placeOf(val('h', z), val('s', z), 20);
          dot.style.transform = `translate(${at.x.toFixed(1)}px, ${(-at.y).toFixed(1)}px)`;
          const edited = ['h', 's', 'l'].some((a) => deps.doc().edited(p(a, z)));
          const b = h('button', { type: 'button', role: 'tab', class: `t2-mini${z === zone ? ' on' : ''}${edited ? ' edited' : ''}`, 'aria-selected': String(z === zone) }, disc, h('span', { class: 't2-mini-l' }, NAME[z]));
          b.addEventListener('click', () => { zone = z; draw(); });
          return b;
        }));
        w = wheel({ label: NAME[zone], hue: val('h'), sat: val('s'), size: 176,
          onInput: (hh, ss) => { gesture ||= `w:${zone}:${Date.now()}`; deps.doc().batch([[p('h'), hh], [p('s'), ss]], `${NAME[zone]} tint`, gesture); },
          onCommit: (hh, ss) => { deps.doc().batch([[p('h'), hh], [p('s'), ss]], `${NAME[zone]} tint`, gesture || `w:${zone}:${Date.now()}`); gesture = ''; } });
        big.replaceChildren(w.el);
        rows.replaceChildren();
        sliders(rows, ['h', 's', 'l'].map((a) => p(a)), { tab: 'color', labels: { [p('h')]: 'Hue', [p('s')]: 'Saturation', [p('l')]: 'Luminance' } });
      };
      draw();
      onRefresh(() => {
        if (!el.isConnected) return;
        w?.set(val('h'), val('s'));
        ZONES.forEach((z, i) => {
          const b = /** @type {HTMLElement | undefined} */ (minis.children[i]);
          if (!b) return;
          const at = placeOf(val('h', z), val('s', z), 20), dot = /** @type {HTMLElement} */ (b.querySelector('.t2-mini-dot'));
          dot.style.transform = `translate(${at.x.toFixed(1)}px, ${(-at.y).toFixed(1)}px)`;
          b.classList.toggle('edited', ['h', 's', 'l'].some((a) => deps.doc().edited(p(a, z))));
        });
      });
    },
    edited: () => ALL.filter((x) => deps.doc().edited(x)).length,
    reset: () => deps.doc().reset(ALL, 'Color grading reset'),
    beforeAfter: (on) => deps.doc().compare(ALL, on),
  };
}
