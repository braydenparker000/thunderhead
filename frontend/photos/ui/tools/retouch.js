// @ts-check
// The Retouch tab (EDITOR-ARCHITECTURE.md §4.2 row 8): heal, clone and remove spots (engine/heal.js through today's
// session, or WP5's document over it). The tool section chooses the kind and the size, feather and opacity the next
// spot takes (the chosen spot takes them too); Rings (each spot marked on the photo) and Find dust (the photo's fine detail alone, white on black above a threshold, where specks stand out); the
// Spots section, there once there is one, lists them, each deleted alone, with Undo and Clear all. On the photo: ui/layers/spots.js.
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import * as spots from '../layers/spots.js';
import { setView, view } from '../layers/view.js';
import { h, toast } from '../layers/dom.js';
import { icon } from '../layers/icons.js';
import { boardFor, own } from './board.js';

const TOOLS = /** @type {const} */ ([['Heal', 'bandaids'], ['Clone', 'stamp'], ['Remove', 'vanish']]);
/** The chosen spot's size on screen, in px across. */
function sizeOf(/** @type {number} */ i) {
  const s = spots.list()[i]; if (!s) return view.retouch.size;
  const a = deps.engine.toShown(s.x, s.y), b = deps.engine.toShown(s.x + s.r, s.y);
  const t = deps.viewer.transform();
  return Math.round(2 * Math.hypot((b[0] - a[0]) * t.width, (b[1] - a[1]) * t.height));
}
/** A setting of the next spot, or of the chosen one, which takes it too. @param {'size' | 'feather' | 'opacity'} k @param {string} label @param {any} o */
const setting = (k, label, o) => own(`retouch.${k}`, label, { ...o,
  get: () => { const i = spots.chosen(), s = spots.list()[i]; return !s ? view.retouch[k] : k === 'size' ? sizeOf(i) : Math.round(s[k] * 100); },
  put: (/** @type {number} */ x, /** @type {string} */ g) => {
    const v = Math.round(x), j = spots.chosen();
    setView({ retouch: { ...view.retouch, [k]: v } });
    if (j < 0) return;
    if (k === 'size') { const s = spots.list()[j], t = deps.viewer.transform(), [u, w] = deps.engine.toShown(s.x, s.y), e = deps.engine.toMask(u + v / 2 / t.width, w); spots.patch(j, { r: +Math.hypot(e[0] - s.x, e[1] - s.y).toFixed(5) }, 'Spot size', `spot:${g}`); }
    else spots.patch(j, { [k]: v / 100 }, `Spot ${k}`, `spot:${g}`);
  } });
const set = (/** @type {Partial<typeof view.retouch>} */ p) => setView({ retouch: { ...view.retouch, ...p } });
const SET = { size: setting('size', 'Size', { min: 8, max: 300, def: 40, unit: ' px' }), feather: setting('feather', 'Feather', { def: 50, unit: '%' }), opacity: setting('opacity', 'Opacity', { def: 100, unit: '%' }),
  level: own('retouch.level', 'Threshold', { def: 30, sign: 'over', get: () => view.retouch.level ?? 30, put: (v) => set({ level: Math.round(v) }) }) };
/** @typedef {import('./board.js').Key} Key */
const KIND = /** @type {Key[]} */ (TOOLS.map(([t, ic]) => ({ id: t, title: t, icon: ic, tool: true, on: () => view.retouch.tool === t,
  run: () => { set({ tool: t }); const j = spots.chosen(); if (j >= 0 && spots.list()[j].tool !== t) spots.patch(j, { tool: t }, `Spot · ${t}`); } })));
const SHOW = /** @type {Key[]} */ ([
  // (Remove's region: brushed, a stroke the size wide, or lassoed, drawn round, any shape)
  { id: 'lasso', title: 'Lasso', icon: 'select', on: () => !!view.retouch.lasso, run: () => set({ lasso: !view.retouch.lasso }), hidden: () => view.retouch.tool !== 'Remove' },
  { id: 'rings', title: 'Rings', icon: 'eye', on: () => !!view.retouch.rings, run: () => set({ rings: !view.retouch.rings }) },
  { id: 'dust', title: 'Find dust', icon: 'search', on: () => !!view.retouch.dust, run: () => set({ dust: !view.retouch.dust }) },
]);
/** The whole tool in two rows: which one is in hand, then its size, feather and strength, and what shows on the photo. */
const strip = boardFor('retouch', () => [[...KIND, ...SHOW.slice(0, 1)], [SET.size, SET.feather, SET.opacity, ...(view.retouch.dust ? [SET.level] : []), ...SHOW.slice(1)]], {}, store.listen);
/** @type {import('../layers/deps.js').Section} */
const tool = {
  id: 'spot', title: 'Spot', bare: true,
  render(el) {
    const box = h('div', {}), hint = h('p', { class: 'ly-hint' });
    el.replaceChildren(box, hint);
    strip(box);
    const say = () => { hint.textContent = view.retouch.tool === 'Remove' ? (view.retouch.lasso ? 'Draw round what to remove' : 'Paint over what to remove') : 'Tap a spot, or drag along a scratch'; };
    say();
    const off = store.listen(() => { if (el.isConnected) say(); else off(); });
  },
  edited: () => 0,
  reset: () => set({ size: 40, feather: 50, opacity: 100 }),
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};
/** @type {import('../layers/deps.js').Section} */
const list = {
  id: 'spots', title: 'Spots', hidden: () => !spots.list().length,
  render(el) {
    let lastKey = '';
    const draw = () => {
      const s = spots.list(), i = spots.chosen();
      const pl = s.some((x) => x.path) ? spots.places() : 0;
      const key = `${s.length}|${i}|${pl}|${s.map((x) => `${x.tool}:${Math.round(x.feather * 100)}:${Math.round(x.opacity * 100)}:${!!x.path}`).join(',')}`;
      if (key === lastKey) return;
      lastKey = key;
      el.replaceChildren(
        h('div', { class: 'ly-list-head' }, h('span', { class: 'ly-count' }, `${s.length} of ${spots.MOST}`, s.some((x) => x.path) ? ` · ${pl} of ${spots.MOST} places` : ''),
          h('button', { type: 'button', class: 'ly-text-key', disabled: !s.length, onclick: () => { spots.remove(s.length - 1); } }, icon('arrow-counter-clockwise', 16), 'Undo spot'),
          h('button', { type: 'button', class: 'ly-text-key danger', disabled: !s.length, onclick: () => { const n = s.length; spots.clear(); toast(`${n} spots cleared`, { label: 'Undo', run: () => store.undo() }); } }, icon('trash', 16), 'Clear all')),
        s.length ? h('div', { class: 'ly-list', role: 'listbox', 'aria-label': 'Spots' }, ...s.map((x, k) => h('div', { class: `ly-row spot${k === i ? ' chosen' : ''}`, role: 'option', 'aria-selected': String(k === i), tabindex: '0', onclick: () => spots.choose(k) },
          h('span', { class: `ly-kind k-${x.tool.toLowerCase()}`, 'aria-hidden': 'true' }, icon(TOOLS.find((t) => t[0] === x.tool)?.[1] || 'bandaids', 18)),
          h('span', { class: 'ly-row-text' }, h('span', { class: 'ly-row-name' }, `${x.tool} ${x.path ? 'stroke ' : ''}${k + 1}`), h('span', { class: 'ly-row-sub' }, `${Math.round(x.feather * 100)}% feather · ${Math.round(x.opacity * 100)}% opacity`)),
          h('button', { type: 'button', class: 'ly-more', 'aria-label': `Delete ${x.tool} ${k + 1}`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); spots.remove(k); } }, icon('x', 18)))))
          : h('p', { class: 'ly-empty' }, 'No spots yet. Tap the photo where a speck is.'));
    };
    draw();
    const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
  },
  edited: () => spots.list().length,
  reset: () => spots.clear(),
  /** The photo without its spots while held. */
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};

/** For Find a tool: each way of healing, and the dust finder. */
const finds = () => {
  const go = (/** @type {() => void} */ run) => () => { document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'retouch' })); run(); };
  return [{ id: 'heal/heal', name: 'Heal', icon: 'bandaids', words: 'spot blemish fix skin repair', run: go(() => set({ tool: 'Heal' })) }, { id: 'heal/clone', name: 'Clone', icon: 'stamp', words: 'stamp copy paint', run: go(() => set({ tool: 'Clone' })) },
    { id: 'heal/remove', name: 'Remove', icon: 'vanish', words: 'erase delete object person wire', run: go(() => set({ tool: 'Remove' })) }, { id: 'heal/dust', name: 'Find dust', icon: 'search', words: 'sensor spots clean visualize', run: go(() => set({ dust: true })) }];
};
export const TOOL = { title: 'Heal', icon: 'bandaids', finds, peek: strip, sections: [tool, list], mount() { void deps.docReady(); spots.mount(); }, unmount() { spots.unmount(); } };
void deps.registerTool('retouch', TOOL);
