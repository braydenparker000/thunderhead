// @ts-check
// The Light tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 1; from boards/EditPlate.js's Light and Curve faces):
// Tone (Exposure, Brightness, Contrast, Highlights, Shadows, Whites, Blacks; Auto stands over every Edit tab,
// editor/tabs.js), Presence (Texture, Clarity, Dehaze),
// Curves (RGB, Luma, R, G, B), Levels (input black, midtone and white, output black and white, over the histogram).
// Every slider is generated from the document's control table; a section with nothing the engine draws yet is left out.
import { h } from '../controls/h.js';
import { segmented } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { controlSection, wip, sliders, onRefresh } from './kit.js';
import { boardFor, door } from './board.js';
import { curvesSection } from './curves.js';

const EXPOSURE = ['light.exposure', 'light.brightness', 'light.contrast', 'light.highlights', 'light.shadows', 'light.whites', 'light.blacks'];
const TONEMAP = ['light.agxPreserve'];
const PRESENCE = ['presence.texture', 'presence.clarity', 'presence.dehaze'];
const LEVELS = ['levels.black', 'levels.gamma', 'levels.white', 'levels.outBlack', 'levels.outWhite'];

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

/** The levels' histogram strip: the photo's luma with the input points marked (black, midtone, white). @param {HTMLElement} el */
function levelsHistogram(el) {
  const c = h('canvas', { class: 't2-lv-hist', width: '512', height: '96', 'aria-hidden': 'true' });
  el.append(c);
  const visible = () => c.isConnected && !c.closest('[hidden]') && c.getClientRects().length > 0;
  const paint = async () => {
    if (!visible()) return;
    const hg = await deps.engine.histogram(), g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, 512, 96);
    if (hg) {
      let top = 1; const lum = new Float64Array(256);
      for (let i = 0; i < 256; i++) { lum[i] = (hg.r[i] + hg.g[i] + hg.b[i]) / 3; if (i > 2 && i < 253) top = Math.max(top, lum[i]); }
      g.fillStyle = 'rgba(242,242,242,0.28)'; g.beginPath(); g.moveTo(0, 96);
      for (let i = 0; i < 256; i++) g.lineTo(i * 2, 96 - Math.min(1, lum[i] / top) * 90);
      g.lineTo(512, 96); g.fill();
    }
    const d = deps.doc(), b = Number(d.get('levels.black')), w = Number(d.get('levels.white')), gm = Number(d.get('levels.gamma'));
    const mid = b + (w - b) * Math.pow(0.5, 1 / gm);
    for (const [x, col] of /** @type {[number, string][]} */ ([[b, '#0b0b0b'], [mid, '#8e8e8e'], [w, '#f2f2f2']])) { g.fillStyle = col; g.strokeStyle = '#ff4322'; g.lineWidth = 2; g.beginPath(); g.moveTo(x * 2, 96); g.lineTo(x * 2 - 7, 84); g.lineTo(x * 2 + 7, 84); g.closePath(); g.fill(); g.stroke(); }
  };
  void paint();
  onRefresh(() => { if (visible() && !deps.drafting()) void paint(); });
}

registerTool('light', {
  title: 'Light', icon: 'sun',
  sections: [
    controlSection({ id: 'exposure', title: 'Tone', tab: 'light', paths: EXPOSURE, also: ['light.tonemap', 'light.agxPreserve'], open: true,
      after: tonemapRow }),
    controlSection({ id: 'presence', title: 'Presence', tab: 'light', paths: PRESENCE, open: true }),
    curvesSection(),
    controlSection({ id: 'levels', title: 'Levels', tab: 'light', paths: LEVELS, open: false,
      before: (el) => { const w = wip(LEVELS); if (w) el.append(w); levelsHistogram(el); } }),
  ],
  peek: boardFor('light', () => [EXPOSURE.filter((p) => p !== 'light.brightness'), ['light.brightness', ...PRESENCE, door('curves', 'Curve', 'curve'), door('levels', 'Levels', 'levels')]]),
});
