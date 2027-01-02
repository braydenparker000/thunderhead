// @ts-check
// The chosen mask's two sections. The first is the tool in hand, shown only where there is one: the brush (paint or
// erase, its size, hardness and flow) or a range's picked tone, its width and smoothness. The other, Mask, is the mask
// itself: its opacity, a gradient's feather, Invert, its density, and how it shows on the photo (the engine's red overlay,
// the mask in greys, its edges, or nothing; and whether it stays while a slider moves). The on-photo handles are the overlays' (overlays.js). Where the engine combines several items in
// one mask (deps.js `caps().combine`), the items are listed with their add / subtract / intersect mode and more can be
// added, "intersect with a range" among them; until then that part is not offered at all.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { DISPLAYS, setView, sizing, view } from './view.js';
import { segmented, toggle } from '../controls/basic.js';
import { env } from '../controls/h.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { kindIcon } from './list.js';
import { lines, own } from '../tools/board.js';
import { startOf, wordOf } from './add.js';
import { pop } from '../editor/pop.js';

/** @typedef {import('./deps.js').Section} Section */
/** The picked tone as a swatch's colour: a lightness as grey, a colour (Oklab a, b over lightness) at a middle lightness.
 * @param {M.MaskItem} m */
export function swatch(m) {
  const p = m.pick; if (!p) return '';
  if (m.kind === 'luma') { const g = Math.round(255 * Math.pow(Math.max(0, Math.min(1, p[0])), 1)); return `rgb(${g},${g},${g})`; }
  const L = 0.7, a = p[0] * L, b = p[1] * L, l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  const g8 = (/** @type {number} */ x) => Math.round(255 * Math.max(0, Math.min(1, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)));
  return `rgb(${lin.map(g8).join(',')})`;
}

const TOOLS = ['brush', 'luma', 'color'];
/** The chosen mask's tool in hand ('tool': the brush, a range's pick) or the mask itself ('mask').
 * @param {'tool' | 'mask'} part @returns {Section} */
export function maskSection(part) {
  const inHand = part === 'tool';
  return {
    id: inHand ? 'mask-tool' : 'mask', title: 'Mask', bare: inHand,
    hidden: () => { const m = store.chosenItem(); return !m || (inHand && !TOOLS.includes(m.kind)); },
    render(el) {
      const L = () => /** @type {M.Layer} */ (store.chosen()), I = () => /** @type {M.MaskItem} */ (store.chosenItem());
      const it = (/** @type {Partial<M.MaskItem>} */ p, /** @type {string} */ what, /** @type {string} */ g = '', text = '') => { const l = store.chosen(), m = store.chosenItem(); if (l && m) store.setItem(l.id, m.id, p, what, g, text); };
      /** An item's own number. @param {'feather' | 'range' | 'amount'} k @param {string} label @param {number} def @param {string} [unit] */
      const item = (k, label, def, unit = '') => own(`item.${k}`, label, { def, unit, get: () => store.chosenItem()?.[k] ?? def, put: (v, g) => it({ [k]: Math.round(v) }, `· ${label}`, `item:${k}:${g}`, `${Math.round(v)}${unit}`) });
      const brushN = (/** @type {'size' | 'hardness' | 'flow'} */ k, /** @type {string} */ label, /** @type {any} */ o) => own(`brush.${k}`, label, { ...o, get: () => view.brush[k], put: (v) => { const b = { ...view.brush, [k]: Math.round(v) }; if (k !== 'flow') sizing(b.size, b.hardness / 100); setView({ brush: b }); } });
      const T = {
        size: brushN('size', 'Size', { min: 4, max: 300, def: 60, unit: ' px' }), hardness: brushN('hardness', 'Hardness', { def: 50, sign: 'feather' }), flow: brushN('flow', 'Flow', { min: 1, def: 60 }),
        opacity: own('layer.opacity', 'Opacity', { def: 100, unit: '%', get: () => store.chosen()?.opacity ?? 100, put: (v, g) => { const l = store.chosen(); if (l) store.opacity(l.id, v, `op:${g}`); } }),
        feather: item('feather', 'Feather', 50), smooth: item('feather', 'Smoothness', 50), range: item('range', 'Range', 30), amount: item('amount', 'Part strength', 100, '%'),
        soft: own('mask.feather', 'Soften', { sign: 'midpoint', get: () => store.chosen()?.mask.feather ?? 0, put: (v, g) => { const l = store.chosen(); if (l) store.setMask(l.id, 'feather', v, `mf:${g}`); } }),
        density: own('mask.density', 'Density', { def: 100, unit: '%', get: () => store.chosen()?.mask.density ?? 100, put: (v, g) => { const l = store.chosen(); if (l) store.setMask(l.id, 'density', v, `md:${g}`); } }),
      };
      const sl = h('div', {}), above = h('div', {}), below = h('div', {});
      el.replaceChildren(above, sl, below);
      lines(() => {
        const l = store.chosen(), m = store.chosenItem(), c = deps.caps();
        if (!l || !m) return [];
        if (inHand) return m.kind === 'brush' ? [T.size, T.hardness, T.flow] : [T.range, T.smooth];
        return [T.opacity, ...(m.kind === 'linear' || m.kind === 'radial' ? [T.feather] : []), ...(c.layerFeather ? [T.soft, T.density] : []), ...(l.mask.items.length > 1 || (m.amount ?? 100) !== 100 ? [T.amount] : [])];
      }, store.listen)(sl);
      const paint = (/** @type {string} */ k, /** @type {string} */ words, /** @type {string} */ ic, /** @type {() => boolean} */ on, /** @type {() => void} */ run) => h('button', { type: 'button', class: 't2-act', dataset: { id: k }, 'aria-pressed': String(on()), onclick: () => { env.tick('detent'); run(); } }, icon(ic, 24), h('span', {}, words));
      let was = '';
      const draw = () => {
        const l = L(), m = I(), b = view.brush;
        const key = !l || !m ? '' : `${l.id}|${m.id}|${m.kind}|${!!m.invert}|${l.mask.invert}|${l.mask.items.map((x) => `${x.id}:${x.kind}:${x.op}`).join(',')}|${view.display}|${view.whileAdjusting}|${JSON.stringify(m.pick || '')}|${b.erase}|${b.auto}|${m.strokes?.length || 0}`;
        if (key === was) return;
        was = key;
        if (!l || !m) { above.replaceChildren(); below.replaceChildren(); return; }
        if (inHand) {
          if (m.kind === 'brush') above.replaceChildren(h('div', { class: 't2-acts boxed', role: 'group', 'aria-label': 'Brush' },
            paint('paint', 'Paint', 'paint-brush', () => !b.erase, () => setView({ brush: { ...view.brush, erase: false } })), paint('erase', 'Erase', 'eraser', () => !!b.erase, () => setView({ brush: { ...view.brush, erase: true } })),
            // Edges (engine/brush-auto.js): a stroke keeps to the colour and tone where it began (each stroke its own)
            ...(deps.caps().autoMask ? [paint('auto', 'Edges', 'magic-wand', () => !!b.auto, () => setView({ brush: { ...view.brush, auto: !view.brush.auto } }))] : []),
            ...(m.strokes?.length ? [h('button', { type: 'button', class: 't2-act', dataset: { id: 'clear' }, onclick: () => it({ strokes: [] }, 'strokes cleared') }, icon('trash', 24), h('span', {}, 'Clear'))] : [])));
          else { const sw = h('i', { class: `ly-swatch${m.pick ? '' : ' empty'}` }); sw.style.background = swatch(m) || 'none'; above.replaceChildren(h('div', { class: 'ly-frows' }, h('div', { class: 'ly-frow' }, h('span', {}, m.pick ? 'Picked' : 'Tap the photo to pick'), sw))); }
          return;
        }
        const many = l.mask.items.length > 1;
        below.replaceChildren(h('div', { class: 'ly-frows ly-opts' },
          ...(m.kind === 'all' ? [] : [toggle({ label: many ? 'Invert this part' : 'Invert', on: !!m.invert, onChange: (on) => it({ invert: on }, on ? 'inverted' : 'not inverted') }).el]),
          ...(many || l.mask.invert ? [toggle({ label: 'Invert the whole mask', on: !!l.mask.invert, onChange: (on) => store.setMask(l.id, 'invert', on) }).el] : []),
          h('div', { class: 'ly-frow' }, h('span', {}, 'Show as'), segmented({ label: 'Show the mask as', options: DISPLAYS, value: view.display, onChange: (/** @type {any} */ k) => setView({ display: k, adjusting: false }) }).el),
          toggle({ label: 'Keep showing it while I adjust', on: view.whileAdjusting, onChange: (on) => setView({ whileAdjusting: on }) }).el),
        ...(deps.caps().combine ? [parts(l, m)] : []));
      };
      draw();
      const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
    },
    edited: () => { if (inHand) return 0; const l = store.chosen(), m = store.chosenItem(); return (m ? Number(!!m.invert) + Number((m.feather ?? 50) !== 50) + Number((m.range ?? 30) !== 30) + Number((m.amount ?? 100) !== 100) : 0) + (l ? Number(!!l.mask.invert) + Number((l.mask.feather ?? 0) !== 0) + Number((l.mask.density ?? 100) !== 100) : 0); },
    reset() { const l = store.chosen(), m = store.chosenItem(); if (l && m) { store.setItem(l.id, m.id, { invert: false, feather: 50, range: 30, amount: 100 }, 'mask reset'); store.setMask(l.id, 'feather', 0); store.setMask(l.id, 'density', 100); store.setMask(l.id, 'invert', false); } },
    beforeAfter(on) { const l = store.chosen(); if (l) store.beforeAfter(l.id, on); },
  };
}

/** What the mask is made of, a line each, with how each part joins the ones above it. @param {M.Layer} l @param {M.MaskItem} m */
function parts(l, m) {
  const MODES = /** @type {const} */ (['add', 'subtract', 'intersect']), WORD = { add: 'Add', subtract: 'Subtract', intersect: 'Overlap' };
  const many = l.mask.items.length > 1;
  const rows = l.mask.items.map((x, k) => h('div', { class: `ly-part${many && x.id === m.id ? ' chosen' : ''}` },
    h('button', { type: 'button', class: 'ly-part-n', 'aria-pressed': String(x.id === m.id), onclick: () => store.chooseItem(x.id) }, icon(kindIcon(x.kind), 20), h('span', {}, M.NAMES[x.kind])),
    k ? h('button', { type: 'button', class: 'ly-part-m', 'aria-label': `${WORD[x.op]}, tap to change`, onclick: () => { const op = MODES[(MODES.indexOf(x.op) + 1) % 3]; env.tick('detent'); store.setItem(l.id, x.id, { op }, `mask item ${op}`); } }, WORD[x.op]) : null,
    k ? h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': `Remove ${M.NAMES[x.kind]} from the mask`, onclick: () => store.removeItem(l.id, x.id) }, icon('x', 18)) : null));
  const more = h('button', { type: 'button', class: 'ly-part ly-part-add', onclick: () => addPart(l) }, icon('plus', 20), h('span', {}, 'Add a part'));
  return h('div', { class: 'ly-parts-l' }, ...rows, more);
}
/** Another part for the mask: how it joins, then what it is. @param {M.Layer} l */
function addPart(l) {
  let op = /** @type {'add' | 'subtract' | 'intersect'} */ ('add');
  const ai = ['subject', 'sky', 'background', 'people'], draws = ['brush', 'linear', 'radial', 'color', 'luma'], kinds = [...(store.segmentation() ? ai : []), ...draws.filter((k) => deps.caps().kinds.includes(k))];
  pop({ title: 'Add a part', body: (el, close) => {
    const run = (/** @type {string} */ k) => {
      close();
      if (!ai.includes(k)) { store.addItem(l.id, M.newItem(/** @type {any} */ (k), { ...startOf(k), op })); return; }
      const pid = deps.engine.id();
      void deps.addAi(k, (/** @type {any} */ o) => (deps.engine.id() === pid ? store.addItem(l.id, M.newItem(k === 'sky' ? 'sky' : 'subject', { ...o, op })) : ''), toast);
    };
    el.append(h('div', { class: 'ly-join' }, segmented({ label: 'How it joins', options: [['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Overlap']], value: op, onChange: (/** @type {any} */ v) => { op = v; } }).el),
      h('div', { class: 'ly-kinds' }, ...kinds.map((k) => h('button', { type: 'button', class: 't2-act', dataset: { kind: k }, onclick: () => run(k) }, icon(kindIcon(k), 26), h('span', {}, wordOf(k))))));
  } });
}
