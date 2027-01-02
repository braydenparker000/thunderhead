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
import { DISPLAYS, setView, view } from './view.js';
import { toggle } from '../controls/basic.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { kindIcon, popover } from './list.js';
import { boardFor, own } from '../tools/board.js';
import { startOf } from './add.js';

/** @typedef {import('./deps.js').Section} Section */
const HINT = /** @type {Record<string, string>} */ ({ brush: 'One finger paints · two fingers zoom', linear: 'Drag the lines: the middle moves it, the ends turn it', radial: 'Drag the middle to move it, the rim to size it, the knob to turn it',
  luma: 'Tap the photo to pick a brightness', color: 'Tap the photo to pick a color', all: 'Covers the whole photo', subject: 'The main subject, found once and kept', sky: 'The sky, found once and kept' });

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
      const brushN = (/** @type {'size' | 'hardness' | 'flow'} */ k, /** @type {string} */ label, /** @type {any} */ o) => own(`brush.${k}`, label, { ...o, get: () => view.brush[k], put: (v) => setView({ brush: { ...view.brush, [k]: Math.round(v) } }) });
      const T = {
        size: brushN('size', 'Size', { min: 4, max: 300, def: 60, unit: ' px' }), hardness: brushN('hardness', 'Hardness', { def: 50, sign: 'feather' }), flow: brushN('flow', 'Flow', { min: 1, def: 60 }),
        opacity: own('layer.opacity', 'Opacity', { def: 100, unit: '%', get: () => store.chosen()?.opacity ?? 100, put: (v, g) => { const l = store.chosen(); if (l) store.opacity(l.id, v, `op:${g}`); } }),
        feather: item('feather', 'Feather', 50), smooth: item('feather', 'Smoothness', 50), range: item('range', 'Range', 30), amount: item('amount', 'Part strength', 100, '%'),
        soft: own('mask.feather', 'Soften', { sign: 'midpoint', get: () => store.chosen()?.mask.feather ?? 0, put: (v, g) => { const l = store.chosen(); if (l) store.setMask(l.id, 'feather', v, `mf:${g}`); } }),
        density: own('mask.density', 'Density', { def: 100, unit: '%', get: () => store.chosen()?.mask.density ?? 100, put: (v, g) => { const l = store.chosen(); if (l) store.setMask(l.id, 'density', v, `md:${g}`); } }),
      };
      const paint = (/** @type {boolean} */ erase) => () => setView({ brush: { ...view.brush, erase } });
      const K = {
        paint: { id: 'paint', title: 'Paint', icon: 'paint-brush', tool: true, on: () => !view.brush.erase, run: paint(false) },
        erase: { id: 'erase', title: 'Erase', icon: 'eraser', tool: true, on: () => !!view.brush.erase, run: paint(true) },
        // Auto mask (engine/brush-auto.js): a stroke keeps to the colour and tone where it began (each stroke its own)
        auto: { id: 'auto', title: 'Auto edge', icon: 'magic-wand', on: () => !!view.brush.auto, run: () => setView({ brush: { ...view.brush, auto: !view.brush.auto } }), hidden: () => !deps.caps().autoMask },
        clear: { id: 'clear', title: 'Clear', icon: 'trash', run: () => it({ strokes: [] }, 'strokes cleared'), hidden: () => !I()?.strokes?.length },
        invert: { id: 'invert', title: 'Invert', icon: 'circle-half', on: () => !!I()?.invert, run: () => { const m = I(); if (m) it({ invert: !m.invert }, m.invert ? 'not inverted' : 'inverted'); }, hidden: () => I()?.kind === 'all' },
        whole: { id: 'whole', title: 'Invert all', icon: 'circle-half', on: () => !!L()?.mask.invert, run: () => { const l = L(); if (l) store.setMask(l.id, 'invert', !l.mask.invert); }, hidden: () => !(L() && (L().mask.items.length > 1 || L().mask.invert)) },
      };
      const rows = () => {
        const l = store.chosen(), m = store.chosenItem(), c = deps.caps();
        if (!l || !m) return [];
        if (inHand) return m.kind === 'brush' ? [[K.paint, K.erase, K.auto, K.clear], [T.size, T.hardness, T.flow]] : [[T.range, T.smooth]];
        return [[T.opacity, ...(m.kind === 'linear' || m.kind === 'radial' ? [T.feather] : []), ...(c.layerFeather ? [T.soft, T.density] : []), ...(l.mask.items.length > 1 || (m.amount ?? 100) !== 100 ? [T.amount] : []), K.invert, K.whole]];
      };
      const strip = h('div', {}), above = h('div', {}), below = h('div', {});
      el.replaceChildren(above, strip, below);
      const end = boardFor(inHand ? 'mask-tool' : 'mask-own', rows, {}, store.listen)(strip);
      let was = '';
      const draw = () => {
        const l = store.chosen(), m = store.chosenItem();
        const key = !l || !m ? '' : `${l.id}|${m.id}|${m.kind}|${l.mask.items.map((x) => `${x.id}:${x.kind}:${x.op}`).join(',')}|${view.display}|${view.whileAdjusting}|${JSON.stringify(m.pick || '')}`;
        if (key === was) return;
        was = key;
        if (!l || !m) { above.replaceChildren(); below.replaceChildren(); return; }
        if (inHand) {
          const sw = h('span', { class: `ly-swatch${m.pick ? '' : ' empty'}`, 'aria-hidden': 'true' }); sw.style.background = swatch(m) || 'transparent';
          above.replaceChildren(...(m.kind === 'brush' ? [] : [h('div', { class: 'ly-pick' }, sw, h('span', { class: 'ly-pick-words' }, m.pick ? 'Tap the photo again to change it' : HINT[m.kind] || ''))]));
          return;
        }
        below.replaceChildren(...(m.kind === 'linear' || m.kind === 'radial' ? [h('p', { class: 'ly-hint' }, HINT[m.kind] || '')] : []), ...(deps.caps().combine ? [itemsRow(l, m)] : []), displayRow());
      };
      draw();
      const off = store.listen(() => { if (el.isConnected) draw(); else { off(); end(); } });
    },
    edited: () => { if (inHand) return 0; const l = store.chosen(), m = store.chosenItem(); return (m ? Number(!!m.invert) + Number((m.feather ?? 50) !== 50) + Number((m.range ?? 30) !== 30) + Number((m.amount ?? 100) !== 100) : 0) + (l ? Number(!!l.mask.invert) + Number((l.mask.feather ?? 0) !== 0) + Number((l.mask.density ?? 100) !== 100) : 0); },
    reset() { const l = store.chosen(), m = store.chosenItem(); if (l && m) { store.setItem(l.id, m.id, { invert: false, feather: 50, range: 30, amount: 100 }, 'mask reset'); store.setMask(l.id, 'feather', 0); store.setMask(l.id, 'density', 100); store.setMask(l.id, 'invert', false); } },
    beforeAfter(on) { const l = store.chosen(); if (l) store.beforeAfter(l.id, on); },
  };
}

/** A key of a segmented choice. @param {string} words @param {boolean} on @param {() => void} run @param {string} [ic] */
const segKey = (words, on, run, ic) => h('button', { type: 'button', class: `ly-seg-key${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: run }, ic ? icon(ic, 16) : null, words);
/** How the mask shows on the photo. */
function displayRow() {
  return h('div', { class: 'ly-display' },
    h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Show the mask as' }, ...DISPLAYS.map(([k, words]) => segKey(words, view.display === k, () => setView({ display: k })))),
    toggle({ label: 'Keep it in sight while I adjust', on: view.whileAdjusting, onChange: (on) => setView({ whileAdjusting: on }) }).el);
}
/** The mask's items with their modes, where the engine combines items. @param {M.Layer} l @param {M.MaskItem} m */
function itemsRow(l, m) {
  const MODES = /** @type {const} */ (['add', 'subtract', 'intersect']), WORD = { add: 'Add', subtract: 'Subtract', intersect: 'Intersect' };
  const rows = l.mask.items.map((x, k) => h('div', { class: `ly-item${x.id === m.id ? ' chosen' : ''}`, onclick: () => store.chooseItem(x.id) },
    h('span', { class: `ly-kind k-${x.kind}`, 'aria-hidden': 'true' }, icon(kindIcon(x.kind), 16)), h('span', { class: 'ly-item-name' }, M.NAMES[x.kind]),
    k ? h('button', { type: 'button', class: `ly-mode m-${x.op}`, 'aria-label': `Mode: ${WORD[x.op]}, tap to change`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.setItem(l.id, x.id, { op: MODES[(MODES.indexOf(x.op) + 1) % 3] }, `mask item ${MODES[(MODES.indexOf(x.op) + 1) % 3]}`); } }, WORD[x.op]) : h('span', { class: 'ly-mode base' }, 'Base'),
    k ? h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': `Remove ${M.NAMES[x.kind]} from the mask`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.removeItem(l.id, x.id); } }, icon('x', 16)) : null));
  /** Adds an AI mask item (Subject, Background, Sky) to this layer in mode `op`. @param {'subject' | 'background' | 'sky'} aiKind @param {'add' | 'subtract' | 'intersect'} op */
  const addAiItem = (aiKind, op) => {
    const itemKind = aiKind === 'sky' ? 'sky' : 'subject', pid = deps.engine.id();
    void deps.addAi(aiKind, (/** @type {any} */ o) => (deps.engine.id() === pid ? store.addItem(l.id, M.newItem(itemKind, { ...o, op })) : ''), toast);
  };
  const more = h('button', { type: 'button', class: 'ly-text-key', 'aria-haspopup': 'menu', onclick: (/** @type {MouseEvent} */ e) => {
    const kinds = M.KINDS.filter((k) => deps.caps().kinds.includes(k) && k !== 'all' && k !== 'subject' && k !== 'sky');
    const aiRows = store.segmentation() ? /** @type {[string, string, () => void][]} */ ([
      ['user', 'Add subject', () => addAiItem('subject', 'add')],
      ['cloud', 'Add sky', () => addAiItem('sky', 'add')],
      ['subtract', 'Subtract subject', () => addAiItem('subject', 'subtract')],
      ['subtract', 'Subtract sky', () => addAiItem('sky', 'subtract')],
      ['intersect', 'Intersect with subject', () => addAiItem('subject', 'intersect')],
      ['intersect', 'Intersect with sky', () => addAiItem('sky', 'intersect')],
    ]) : [];
    popover(/** @type {HTMLElement} */ (e.currentTarget), 'Add to the mask', [
      ...kinds.map((k) => /** @type {[string, string, () => void]} */ ([kindIcon(k), `Add ${M.NAMES[k].toLowerCase()}`, () => store.addItem(l.id, M.newItem(k, startOf(k)))])),
      ['subtract', 'Subtract a brush', () => store.addItem(l.id, M.newItem('brush', { op: 'subtract' }))],
      ['intersect', 'Intersect with luminance range', () => store.addItem(l.id, M.newItem('luma', { op: 'intersect' }))],
      ['intersect', 'Intersect with color range', () => store.addItem(l.id, M.newItem('color', { op: 'intersect' }))],
      ...aiRows,
    ]);
  } }, icon('plus', 16), 'Add to mask');
  return h('div', { class: 'ly-items' }, ...rows, more);
}
