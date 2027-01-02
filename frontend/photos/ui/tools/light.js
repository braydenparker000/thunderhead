// @ts-check
// The Light tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 1; from boards/EditPlate.js's Light and Curve faces):
// Tone (Exposure, Brightness, Contrast, Highlights, Shadows, Whites, Blacks; Auto stands over every Edit tab,
// editor/tabs.js), Presence (Texture, Clarity, Dehaze),
// Curve (RGB, Luma, R, G, B: curves.js), Levels (input black, midtone and white, output black and white: levels.js).
// Every slider is generated from the document's control table; a section with nothing the engine draws yet is left out.
import { h } from '../controls/h.js';
import { segmented } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { active, controlSection, sliders, onRefresh } from './kit.js';
import { boardFor, door } from './board.js';
import { CHANNELS, curvesSection } from './curves.js';
import { LEVELS, levelsSection } from './levels.js';

const EXPOSURE = ['light.exposure', 'light.brightness', 'light.contrast', 'light.highlights', 'light.shadows', 'light.whites', 'light.blacks'];
const TONEMAP = ['light.agxPreserve'];
const PRESENCE = ['presence.texture', 'presence.clarity', 'presence.dehaze'];

/** Tone mapping choice (Standard / AgX Filmic) and conditional Highlight purity slider. @param {HTMLElement} el */
function tonemapRow(el) {
  if (!deps.renders('light.tonemap')) return;
  const cur = () => String(deps.doc().get('light.tonemap') || 'standard');
  const s = segmented({ label: 'Tone mapping', options: [['standard', 'Standard'], ['agx', 'AgX Filmic']], value: cur(), onChange: (v) => deps.doc().commit('light.tonemap', v, '', `Tone mapping ${v === 'agx' ? 'AgX Filmic' : 'Standard'}`) });
  const wrap = h('div', { class: 't2-agx-opts' });
  sliders(wrap, TONEMAP, { tab: 'light' });
  const sync = () => { const m = cur(); s.set(m); wrap.hidden = m !== 'agx'; };
  el.append(h('div', { class: 't2-field' }, h('span', { class: 't2-field-l' }, 'Tone mapping'), s.el), wrap);
  sync();
  onRefresh(() => { if (s.el.isConnected) sync(); });
}

registerTool('light', {
  title: 'Light', icon: 'sun',
  sections: [
    controlSection({ id: 'exposure', title: 'Tone', tab: 'light', paths: EXPOSURE, also: ['light.tonemap', 'light.agxPreserve'], open: true,
      after: tonemapRow }),
    controlSection({ id: 'presence', title: 'Presence', tab: 'light', paths: PRESENCE, open: true }),
    curvesSection(),
    levelsSection(),
  ],
  peek: boardFor('light', () => [EXPOSURE.filter((p) => p !== 'light.brightness' || active('light') === p || deps.doc().edited(p))]),
  doors: () => [
    door('curves', 'Curve', { mini: 'curve', says: () => CHANNELS.filter((c) => deps.doc().edited(`curves.${c}`)).map((c) => ({ rgb: 'RGB', luma: 'Luma', r: 'Red', g: 'Green', b: 'Blue' })[c]).join(', ') }),
    door('levels', 'Levels', { mini: 'levels', says: () => (LEVELS.some((p) => deps.doc().edited(p)) ? ['levels.black', 'levels.gamma', 'levels.white'].map((p) => String(deps.controlAt(p)?.format?.(Number(deps.doc().get(p))) ?? '')).join('  ') : '') }),
  ],
});
