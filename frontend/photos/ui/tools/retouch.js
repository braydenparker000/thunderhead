// @ts-check
// The Retouch tab (EDITOR-ARCHITECTURE.md §4.2 row 8): heal, clone and remove spots (engine/heal.js through today's
// session, or WP5's document over it). The tool section chooses the kind and the size, feather and opacity the next
// spot takes (the chosen spot takes them too); Rings (each spot marked on the photo) and Find dust (the photo's fine detail alone, white on black above a threshold, where specks stand out); the
// Spots section, there once there is one, lists them, each deleted alone, with Undo and Clear all. On the photo: ui/layers/spots.js.
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import * as spots from '../layers/spots.js';
import { setView, sizing, view } from '../layers/view.js';
import { h, toast } from '../layers/dom.js';
import { icon } from '../layers/icons.js';
import { env } from '../controls/h.js';
import { boardFor, lines, own } from './board.js';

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
    if (j < 0 && k !== 'opacity') { const R = { ...view.retouch, [k]: v }; sizing(R.size, 1 - R.feather / 100); }   // (the next spot's width, on the photo; the chosen one shows its own)
    setView({ retouch: { ...view.retouch, [k]: v } });
    if (j < 0) return;
    if (k === 'size') { const s = spots.list()[j], t = deps.viewer.transform(), [u, w] = deps.engine.toShown(s.x, s.y), e = deps.engine.toMask(u + v / 2 / t.width, w); spots.patch(j, { r: +Math.hypot(e[0] - s.x, e[1] - s.y).toFixed(5) }, 'Spot size', `spot:${g}`); }
    else spots.patch(j, { [k]: v / 100 }, `Spot ${k}`, `spot:${g}`);
  } });
const set = (/** @type {Partial<typeof view.retouch>} */ p) => setView({ retouch: { ...view.retouch, ...p } });
const SET = { size: setting('size', 'Size', { min: 8, max: 300, def: 40, unit: ' px' }), feather: setting('feather', 'Feather', { def: 50, unit: '%' }), opacity: setting('opacity', 'Opacity', { def: 100, unit: '%' }),
  level: own('retouch.level', 'Threshold', { def: 30, sign: 'over', get: () => view.retouch.level ?? 30, put: (v) => set({ level: Math.round(v) }) }) };
/** @typedef {import('./board.js').Key} Key */
const pick = (/** @type {typeof TOOLS[number][0]} */ t) => { set({ tool: t }); const j = spots.chosen(); if (j >= 0 && spots.list()[j].tool !== t && t !== 'Remove') spots.patch(j, { tool: t }, `Spot · ${t}`); };
/** The ways of healing, and the dust finder, as one box of keys. @param {HTMLElement} el */
function ways(el) {
  const keys = [...TOOLS.map(([t, ic]) => ({ id: t, title: t, ic, on: () => view.retouch.tool === t, run: () => pick(t) })), { id: 'dust', title: 'Find dust', ic: 'search', on: () => !!view.retouch.dust, run: () => set({ dust: !view.retouch.dust }) }];
  const bs = keys.map((k) => h('button', { type: 'button', class: 't2-act', dataset: { id: k.id }, onclick: () => { env.tick('detent'); k.run(); } }, icon(k.ic, 24), h('span', {}, k.title)));
  const draw = () => bs.forEach((b, i) => b.setAttribute('aria-pressed', String(keys[i].on())));
  draw(); el.append(h('div', { class: 't2-acts boxed', role: 'group', 'aria-label': 'Heal with' }, ...bs));
  return draw;
}
const KEYS = /** @type {Key[]} */ ([
  // (Remove's region: brushed, a stroke the size wide, or lassoed, drawn round, any shape)
  { id: 'lasso', title: 'Lasso', icon: 'select', on: () => !!view.retouch.lasso, run: () => set({ lasso: !view.retouch.lasso }), hidden: () => view.retouch.tool !== 'Remove' },
  { id: 'rings', title: 'Rings', icon: 'eye', on: () => !!view.retouch.rings, run: () => set({ rings: !view.retouch.rings }), hidden: () => !spots.list().length },
  { id: 'all', title: 'Spots', icon: 'stack', open: 'spots', hidden: () => spots.list().length < 2 },
  { id: 'gone', title: 'Delete', icon: 'trash', run: () => { const i = spots.chosen(); if (i >= 0) { spots.remove(i); env.tick('done'); } }, hidden: () => spots.chosen() < 0 },
]);
const sizes = () => [SET.size, ...(view.retouch.dust ? [SET.level] : [SET.feather, SET.opacity])];
/** The tool under the photo: what heals, then the next spot's size, feather and strength (the chosen one takes them too). @param {HTMLElement} el */
function peek(el) {
  const top = h('div', {}), under = h('div', {}), draw = ways(top);
  el.append(top, under);
  const end = boardFor('retouch', () => [[...sizes(), ...KEYS]], {}, store.listen)(under), off = store.listen(draw);
  return () => { off(); end(); top.remove(); under.remove(); };
}
/** @type {import('../layers/deps.js').Section} */
const tool = {
  id: 'spot', title: 'Spot', bare: true,
  render(el) {
    const draw = ways(el), box = h('div', {});
    el.append(box); lines(sizes, store.listen)(box);
    const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
  },
  edited: () => 0,
  reset: () => set({ size: 40, feather: 50, opacity: 100 }),
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};
/** @type {import('../layers/deps.js').Section} */
const list = {
  id: 'spots', title: 'Spots', hidden: () => !spots.list().length,
  render(el) {
    let was = '';
    const draw = () => {
      const s = spots.list(), i = spots.chosen(), key = `${s.length}|${i}|${s.map((x) => `${x.tool}:${Math.round(x.feather * 100)}:${Math.round(x.opacity * 100)}:${!!x.path}`).join(',')}`;
      if (key === was) return;
      was = key;
      el.replaceChildren(h('div', { class: 'ly-parts-l', role: 'listbox', 'aria-label': 'Spots' }, ...s.map((x, k) => h('div', { class: `ly-part${k === i ? ' chosen' : ''}` },
        h('button', { type: 'button', class: 'ly-part-n', role: 'option', 'aria-selected': String(k === i), onclick: () => spots.choose(k) }, icon(TOOLS.find((t) => t[0] === x.tool)?.[1] || 'bandaids', 20), h('span', {}, `${x.tool}${x.path ? ' stroke' : ''} ${k + 1}`)),
        h('span', { class: 'ly-part-s' }, x.opacity < 1 ? `${Math.round(x.opacity * 100)}%` : ''),
        h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': `Delete ${x.tool} ${k + 1}`, onclick: () => spots.remove(k) }, icon('x', 18))))));
    };
    draw();
    const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
  },
  edited: () => spots.list().length,
  reset: () => { const n = spots.list().length; spots.clear(); toast(`${n} spot${n > 1 ? 's' : ''} deleted`, { label: 'Undo', run: () => store.undo() }); },
  /** The photo without its spots while held. */
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};

/** For Find a tool: each way of healing, and the dust finder. */
const finds = () => {
  const go = (/** @type {() => void} */ run) => () => { document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'retouch' })); run(); };
  return [{ id: 'heal/heal', name: 'Heal', icon: 'bandaids', words: 'spot blemish fix skin repair', run: go(() => pick('Heal')) }, { id: 'heal/clone', name: 'Clone', icon: 'stamp', words: 'stamp copy paint', run: go(() => set({ tool: 'Clone' })) },
    { id: 'heal/remove', name: 'Remove', icon: 'vanish', words: 'erase delete object person wire', run: go(() => set({ tool: 'Remove' })) }, { id: 'heal/dust', name: 'Find dust', icon: 'search', words: 'sensor spots clean visualize', run: go(() => set({ dust: true })) }];
};
export const TOOL = { title: 'Heal', icon: 'bandaids', finds, peek, sections: [tool, list], mount() { void deps.docReady(); spots.mount(); }, unmount() { spots.unmount(); } };
void deps.registerTool('retouch', TOOL);
