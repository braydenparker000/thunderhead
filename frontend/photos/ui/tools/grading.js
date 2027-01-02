// @ts-check
// Color › Color grading (docs/design/EDITOR-ARCHITECTURE.md §4.2; the finished look, 2027-01-02, moved as Lightroom's on a
// phone): one large wheel for the part of the light in hand, the four parts (Shadows, Midtones, Highlights, all of it)
// beside it, each wearing its own tint, its lightness standing at the other side, its hue and strength as numbers that can be typed, and
// Blending and Balance under it. A wheel's drag is drawn as drafts and kept as one step as it lets go.
import { h } from '../controls/h.js';
import { number } from '../controls/number.js';
import { rise } from '../controls/rise.js';
import { sheet } from '../controls/scope.js';
import { hueRing, wheel } from '../controls/wheel.js';
import * as deps from '../editor/deps.js';
import { bindSlider, onRefresh } from './kit.js';

const ZONES = ['shadows', 'midtones', 'highlights', 'global'];
const NAME = /** @type {Record<string, string>} */ ({ shadows: 'Shadows', midtones: 'Midtones', highlights: 'Highlights', global: 'All' });
/** How light an untinted part's disc is drawn. */
const GREY = /** @type {Record<string, number>} */ ({ shadows: 0.14, midtones: 0.38, highlights: 0.8, global: 0.24 });
const ROWS = ['color.grading.blending', 'color.grading.balance'];
const ALL = [...ZONES.flatMap((z) => ['h', 's', 'l'].map((a) => `color.grading.${z}.${a}`)), 'color.grading.blending', 'color.grading.balance'];
let zone = 'shadows';

/** @returns {import('../editor/sheet.js').Section} */
export function gradingSection() {
  return {
    id: 'grading', title: 'Color grading', open: false, paths: () => ALL.filter((p) => deps.renders(p)),
    hidden: () => !ALL.some((p) => deps.renders(p)),
    render(el) {
      const p = (/** @type {string} */ a, z = zone) => `color.grading.${z}.${a}`;
      const val = (/** @type {string} */ a, z = zone) => Number(deps.doc().get(p(a, z))) || 0;
      let gesture = '';
      const tint = (/** @type {number} */ hh, /** @type {number} */ ss, /** @type {string} */ g) => deps.doc().batch([[p('h'), hh], [p('s'), ss]], `${NAME[zone]} tint`, g);
      const w = wheel({ label: NAME[zone], hue: val('h'), sat: val('s'),
        onInput: (hh, ss) => { gesture ||= `w:${zone}:${Date.now()}`; tint(hh, ss, gesture); },
        onCommit: (hh, ss) => { tint(hh, ss, gesture || `w:${zone}:${Date.now()}`); gesture = ''; } });
      const hueN = number({ label: 'Hue', value: val('h'), min: 0, max: 360, step: 1, format: (v) => `${v}°`, cls: 't2-gr-h', onChange: (v) => tint(v % 360, val('s') || 30, `w:${Date.now()}`) });
      const satN = number({ label: 'Strength', value: val('s'), min: 0, max: 100, step: 1, cls: 't2-gr-s', onChange: (v) => tint(val('h'), v, `w:${Date.now()}`) });
      const minis = ZONES.map((z) => {
        const c = h('canvas', { 'aria-hidden': 'true' }), b = h('button', { type: 'button', role: 'tab', class: 't2-gr-z', 'aria-selected': 'false' }, c, h('span', {}, NAME[z]));
        b.addEventListener('click', () => { if (zone === z) return; zone = z; gesture = ''; light(); sync(); });
        return { z, c, b };
      });
      const side = h('div', { class: 't2-gr-l' });
      let lum = /** @type {ReturnType<typeof rise> | null} */ (null);
      const light = () => { const q = p('l'), d = deps.doc(); if (!deps.renders(q)) return; lum = rise({ id: q, label: 'Light', control: /** @type {any} */ (deps.controlAt(q)), value: Number(d.get(q)), start: Number(d.startOf(q)), onInput: (v, g) => deps.doc().input(q, v, g), onCommit: (v, g) => deps.doc().commit(q, v, g), onCompare: (on) => deps.doc().compare([q], on) }); side.replaceChildren(lum.el); };
      const sync = () => {
        w.set(val('h'), val('s'), NAME[zone]); hueN.set(val('h')); satN.set(val('s')); lum?.set(val('l'));
        hueN.el.parentElement?.classList.toggle('off', !val('s'));
        for (const m of minis) {
          const on = m.z === zone, x = sheet(m.c, 32, 32), s = val('s', m.z), l = val('l', m.z);
          m.b.setAttribute('aria-selected', String(on));
          x.strokeStyle = hueRing(x, 16, 16); x.globalAlpha = on ? 1 : 0.55; x.lineWidth = 1.5; x.beginPath(); x.arc(16, 16, 14, 0, 7); x.stroke(); x.globalAlpha = 1;
          x.fillStyle = s ? `hsl(${val('h', m.z)} ${Math.min(90, 30 + s)}% ${50 + l * 0.2}%)` : `rgba(255,255,255,${Math.max(0.06, Math.min(0.95, GREY[m.z] + l * 0.003))})`; x.beginPath(); x.arc(16, 16, 8.5, 0, 7); x.fill();
        }
      };
      el.append(h('div', { class: 't2-gr' }, h('div', { class: 't2-gr-zs', role: 'tablist', 'aria-label': 'Part of the light' }, ...minis.map((m) => m.b)), h('div', { class: 't2-gr-w' }, w.el, hueN.el, satN.el), side),
        h('div', { class: 't2-lines two' }, ...ROWS.filter((q) => deps.renders(q)).map((q) => bindSlider(q, { tab: 'color', travel: () => 300 }).el)));
      light(); sync();
      onRefresh(() => { if (el.isConnected) sync(); });
    },
    edited: () => ALL.filter((x) => deps.doc().edited(x)).length,
    reset: () => deps.doc().reset(ALL, 'Color grading reset'),
    beforeAfter: (on) => deps.doc().compare(ALL, on),
  };
}
