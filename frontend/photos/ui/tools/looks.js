// @ts-check
// The Looks tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 9), four kinds under one row of names, whatever the sheet's
// height: Profiles (the camera's film simulations, each the roll of film it is: looks/shelf.js; with Amount), Recipes (Fuji's
// own settings as people share them, each a picture of this photo wearing it; the one on shows its settings as the
// camera's Q menu does), Styles (the owner's own and those brought in from Lightroom presets: a tap puts the usual groups
// on, "Part" asks which, "Save" keeps this edit) and LUTs (.cube tables, with their amount). Every one of them is
// found by name with the key beside the names; a star keeps one among the favourites on this phone.
import { env, h } from '../controls/h.js';
import { segmented } from '../controls/basic.js';
import { icon } from '../controls/icons.js';
import { registerTool, toolEvents } from '../editor/sheet.js';
import { openFind } from '../editor/find.js';
import * as deps from '../editor/deps.js';
import { pickGroups } from '../editor/pop.js';
import { strip } from '../looks/strip.js';
import { shelf } from '../looks/shelf.js';
import { importLooks } from '../looks/import.js';
import { lines, own } from './board.js';
import { note, onRefresh } from './kit.js';

const FAV = 't2.looks.fav';
const favs = () => { try { return new Set(/** @type {string[]} */ (JSON.parse(localStorage.getItem(FAV) || '[]'))); } catch { return new Set(); } };
const star = (/** @type {string} */ id) => { const f = favs(); if (f.has(id)) f.delete(id); else f.add(id); try { localStorage.setItem(FAV, JSON.stringify([...f])); } catch { /* not kept */ } for (const l of lists) l(); };
/** @typedef {'profiles' | 'recipes' | 'styles' | 'luts'} Kind */
const KINDS = /** @type {[Kind, string][]} */ ([['profiles', 'Profiles'], ['recipes', 'Recipes'], ['styles', 'Styles'], ['luts', 'LUTs']]);
let show = 'all', what = /** @type {Kind} */ ('profiles');
const lists = /** @type {Set<() => void>} */ (new Set());
/** The kinds this photo has a use for: a JPEG's colours are already the camera's, so no profiles and none of their recipes. */
const kinds = () => KINDS.filter(([k]) => deps.photo()?.kind !== 'jpeg' || k === 'styles' || k === 'luts');
const at = () => (kinds().some(([k]) => k === what) ? what : kinds()[0][0]);
const tell = () => { for (const l of lists) l(); };
/** Another kind in sight, in the sheet's every height. @param {Kind} k */
const turnTo = (k) => { if (k === what) return; what = k; toolEvents.dispatchEvent(new Event('refresh')); tell(); };
/** The groups a style puts on with a tap: what a look is, never the photo's own (its white balance, lens, crop, layers, spots). */
const STYLE_GROUPS = ['light', 'presence', 'color', 'sharpen', 'noise', 'effects', 'look'];
let lastStyle = '', styleAmount = 100, styleBase = /** @type {any} */ (null), stylePhoto = '', styleGroups = STYLE_GROUPS, styleList = /** @type {any[]} */ ([]);

/** Resets style strength state whenever the open photo changes. */
function syncStylePhoto() {
  const pid = deps.photo()?.id || '';
  if (pid !== stylePhoto) { stylePhoto = pid; lastStyle = ''; styleBase = null; styleAmount = 100; }
}

/** Puts a modern doc Style on at `amount` % (0..100), over `base` (when adjusting strength) or current Edit, as one step.
 * @param {any} style @param {string[]} groups @param {number} [amount] @param {string} [gesture] */
function applyStyle(style, groups, amount = styleAmount, gesture = '') {
  syncStylePhoto();
  const cur = deps.doc().edit();
  if (!cur || !style) return;
  if (!gesture) { styleBase = cur; styleGroups = groups; }
  const base = gesture && styleBase ? styleBase : cur;
  const next = style.edit ? deps.styles.styled(base, style, { groups, amount }) : (() => {
    const se = deps.editOfState(style.st);
    return se ? deps.groups.lay(base, deps.groups.pick(se, groups), groups, { whole: true }) : base;
  })();
  deps.doc().replace(next, style.edit ? deps.styles.labelOf(style, { groups, amount }) : `Style · ${style.name}`, gesture || undefined);
}

/** The owner's styles, read again. */
const readStyles = () => deps.styles.list().then((all) => { styleList = all; tell(); }, tell);
/** Brings looks in and says what happened. */
const bringIn = async () => { const line = await importLooks(); if (line) { deps.say(line); await deps.engine.keptReady(); await readStyles(); } };
/** Keeps this edit as a style, under a name asked for. */
const keepStyle = async () => {
  const name = await deps.askName('Name this style', `My style ${styleList.length + 1}`);
  if (!name?.trim()) return;
  const saved = await deps.styles.saveCurrent(name.trim());
  if (!saved) await deps.engine.addMine(name.trim(), deps.engine.state());
  deps.say(`Saved ${name.trim()}`); await readStyles();
};

/** What a recipe put on, said: its name and its film. What is only near here is marked on its settings (qMenu). @param {any} r @param {string[]} left */
const wornLine = (r, left) => (left.some((t) => /no profile/.test(t)) ? `${r.name}, without its film: no such profile here` : [r.name, deps.engine.looks().find((l) => l.id === deps.engine.look())?.label || ''].filter(Boolean).join(' · '));

let R = /** @type {any} */ (null), sensor = '', wornId = '', wornOn = '', wornLeft = /** @type {string[]} */ ([]), reading = /** @type {Promise<unknown> | null} */ (null), failed = false;
/** The recipes' list, read the first time it is wanted. */
const readRecipes = () => (reading ||= deps.recipes().then((m) => m.load().then(() => { R = m; failed = false; sensor ||= m.groups()[0]?.sensor || ''; tell(); })).catch(() => { reading = null; failed = true; tell(); }));
const wearRecipe = (/** @type {any} */ r) => { wornId = r.id; wornOn = deps.photo()?.id || ''; wornLeft = R.wear(r) || []; deps.say(wornLine(r, wornLeft)); tell(); };
const putStyle = (/** @type {any} */ l) => { syncStylePhoto(); lastStyle = l.id; styleAmount = 100; applyStyle(l, l.groups?.length ? l.groups : STYLE_GROUPS, 100); tell(); };

/** @typedef {import('../looks/strip.js').Tile} Tile */
/** What each kind has to show, in this photo's picture or as its roll. @type {Record<Kind, () => Tile[]>} */
const TILES = {
  profiles: () => {
    const on = deps.engine.look(), fav = favs();
    return deps.engine.looks().filter((l) => (show === 'film' ? !/^Adobe/.test(l.label) : show === 'bw' ? l.mono : show === 'fav' ? fav.has(l.id) : true))
      .map((l) => ({ id: l.id, tileKey: `look:${l.id}`, name: l.label, tag: l.asShot ? 'As shot' : '', on: l.id === on, fav: fav.has(l.id), star: () => star(l.id), src: () => '', pick: () => { deps.engine.pickLook(l.id); tell(); } }));
  },
  recipes: () => {
    if (!R) { void readRecipes(); return []; }
    const fav = favs(), here = wornOn === deps.photo()?.id ? wornId : '';
    return R.list().filter((/** @type {any} */ r) => (sensor === 'fav' ? fav.has(r.id) : r.sensor === sensor)).map((/** @type {any} */ r) => ({ id: r.id, tileKey: `fxw:${r.id}`, name: r.name, on: r.id === here, fav: fav.has(r.id), star: () => star(r.id),
      src: () => deps.engine.tile(`fxw:${r.id}`, () => { const w = R.worn(r); return w.edit || w.st; }, 168) || deps.engine.jpeg(), pick: () => wearRecipe(r) }));
  },
  styles: () => { syncStylePhoto(); return [{ id: '+save', name: 'Save edit', icon: 'plus', src: () => '', pick: () => void keepStyle() }, ...styleList.map((l) => ({ id: l.id, tileKey: `mine:${l.id}`, name: l.name, tag: l.pack || l.group || '', on: l.id === lastStyle, fav: favs().has(l.id), star: () => star(l.id),
    src: () => deps.engine.tile(`mine:${l.id}`, () => deps.stylePreviewState(l, 100), 168) || deps.engine.jpeg(), pick: () => putStyle(l) })), ...(styleList.length ? [] : [{ id: '+in', name: 'Import', icon: 'file-arrow-up', src: () => '', pick: () => void bringIn() }])]; },
  luts: () => { const on = deps.engine.cubeOn(); const all = deps.engine.kept('cube'); return [...(all.length ? [] : [{ id: '+in', name: 'Import', icon: 'file-arrow-up', src: () => '', pick: () => void bringIn() }]), ...all.map((l) => ({ id: l.id, tileKey: `cube:${l.id}`, name: l.name, tag: l.pack || '', on: l.id === on, fav: favs().has(l.id), star: () => star(l.id),
    src: () => deps.engine.tile(`cube:${l.id}`, { ...deps.engine.state(), cube: l.id }, 168, { cube: 1 }) || deps.engine.jpeg(), pick: () => { deps.engine.pickCube(l.id); tell(); } }))]; },
};
const EMPTY = /** @type {Record<Kind, string>} */ ({ profiles: 'None of these here', recipes: 'Reading the recipes…', styles: 'Save an edit as a style to put it on any photo in one tap', luts: 'Import a .cube file to see it on your photo' });

/** The pictures (or the rolls) of a kind in `el`, kept up with the photo, its tiles and the list. @param {HTMLElement} el @param {Kind} k @param {boolean} grid @returns {() => void} takes it away */
function fill(el, k, grid) {
  const s = k === 'profiles' ? shelf({ label: 'Profiles', grid, empty: EMPTY[k], tall: 84 }) : strip({ label: KINDS.find(([x]) => x === k)?.[1] || '', grid, empty: EMPTY[k], onScroll: (on) => deps.tilesScrolling(on) });
  el.append(s.el);
  let sig = '', made = deps.engine.stamp(), pid = deps.photo()?.id || '';
  const draw = () => {
    if (k === 'recipes' && failed && !R) { s.el.replaceChildren(note('The recipes could not be read: try again with a signal.')); return; }
    const t = TILES[k](), now = `${pid}|${t.map((x) => `${x.id}${x.on ? '!' : ''}${x.fav ? '*' : ''}`).join()}`;
    if (now === sig && k !== 'profiles') return;
    sig = now; s.set(t);
  };
  draw(); lists.add(draw);
  const offTile = deps.onTile((key, url) => s.update(key, url));
  const off = deps.onSession(() => {
    const cur = deps.photo()?.id || '';
    if (cur !== pid) { pid = cur; syncStylePhoto(); draw(); return; }
    if (!deps.drafting() && deps.engine.stamp() !== made) { made = deps.engine.stamp(); s.refresh(); if (k === 'profiles' || k === 'luts') draw(); }
  });
  return () => { lists.delete(draw); off(); offTile(); s.el.remove(); };
}

/** The row over them all: the kinds, the one in sight under a red line, and a key that finds any look by its name. */
function head() {
  const line = h('i', { class: 't2-sub-line', 'aria-hidden': 'true' }), list = h('div', { class: 't2-subs-list', role: 'tablist', 'aria-label': 'Looks' });
  const find = h('button', { type: 'button', class: 't2-sub-k', 'aria-label': 'Find a look' }, icon('search', 24)), bring = h('button', { type: 'button', class: 't2-sub-k', 'aria-label': 'Import looks: .cube, .xmp, a .zip pack, or a .zip of camera profiles' }, icon('file-arrow-up', 24));
  find.addEventListener('click', findLook); bring.addEventListener('click', () => void bringIn());
  let was = '', keys = /** @type {[Kind, HTMLElement][]} */ ([]);
  const under = () => { const b = keys.find(([k]) => k === at())?.[1]; if (b?.offsetWidth) line.style.transform = `translateX(${b.offsetLeft + 6}px) scaleX(${((b.offsetWidth - 12) / 100).toFixed(4)})`; };
  const draw = () => {
    const ks = kinds(), sig = ks.map(([k]) => k).join();
    if (sig !== was) {
      was = sig;
      keys = ks.map(([k, n]) => { const b = h('button', { type: 'button', role: 'tab', class: 't2-sub-tab', dataset: { look: k } }, icon('caret-down', 10), h('span', { class: 't2-tab-l' }, n)); b.addEventListener('click', () => (k === at() ? toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab: 'looks', section: k } })) : turnTo(k))); return [k, b]; });
      list.replaceChildren(...keys.map(([, b]) => b), line);
    }
    for (const [k, b] of keys) { const on = k === at(); b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    under();
  };
  list.addEventListener('keydown', (e) => { const i = keys.findIndex(([k]) => k === at()), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1; if (!keys[j]) return; e.preventDefault(); turnTo(keys[j][0]); keys[j][1].focus(); });
  const ro = new ResizeObserver(under); ro.observe(list);
  draw(); lists.add(draw);
  return { el: h('div', { class: 't2-subs t2-looks-head' }, list, find, bring), end: () => { lists.delete(draw); ro.disconnect(); } };
}
/** Finds any profile, recipe, style or LUT by its name. */
function findLook() {
  const go = (/** @type {Kind} */ k, /** @type {() => void} */ run) => () => { turnTo(k); run(); };
  const all = (/** @type {any[]} */ l, /** @type {Kind} */ k, /** @type {string} */ where, /** @type {string} */ ic, /** @type {(x: any) => void} */ pick) => l.map((x) => ({ id: `${k}/${x.id}`, name: x.label || x.name, where: x.sensor || where, icon: ic, words: `${where} ${x.pack || ''} ${x.group || ''} ${x.set?.filmSimulation || ''} ${x.mono ? 'black and white bw' : ''}`, run: go(k, () => pick(x)) }));
  const raw = deps.photo()?.kind !== 'jpeg', open = () => openFind([
    ...(raw ? all(deps.engine.looks(), 'profiles', 'Profile', 'cassette', (l) => { show = 'all'; deps.engine.pickLook(l.id); tell(); }) : []),
    ...all(styleList, 'styles', 'Style', 'sparkle', putStyle), ...all(deps.engine.kept('cube'), 'luts', 'LUT', 'cube', (l) => { deps.engine.pickCube(l.id); tell(); }),
    ...(raw && R ? all(R.list(), 'recipes', 'Recipe', 'camera', (r) => { sensor = r.sensor; wearRecipe(r); }) : []),
  ], { title: 'Find a look', hint: raw ? 'Velvia, Kodak, faded…' : 'The name of a style or LUT' });
  if (raw && !R) void readRecipes()?.then(open); else open();
}

/** One of the document's own controls as a line. @param {string} path @returns {() => import('./board.js').Own[]} */
const lineOf = (path) => () => { const c = deps.controlAt(path); return c ? [{ id: path, control: { ...c, label: 'Amount' }, sign: 'strength', start: () => Number(deps.doc().startOf(path)) || 0, get: () => Number(deps.doc().get(path)) || 0, put: (v, g, done) => (done ? deps.doc().commit(path, v, g, '') : deps.doc().input(path, v, g)) }] : []; };
const styleLine = () => [own('style.amount', 'Amount', { def: 100, unit: '%', sign: 'strength', get: () => styleAmount, put: (v, g) => {
  syncStylePhoto(); styleAmount = Math.round(v); const cur = styleOf(lastStyle); if (cur && styleBase) applyStyle(cur, styleGroups, styleAmount, `st:${lastStyle}:${g}`);
} })];
/** What else the style that is on can do. */
const STYLE_KEYS = /** @type {[string, string, () => Promise<void>][]} */ ([['Part of it', 'sliders-horizontal', async () => {
  syncStylePhoto();
  const look = styleOf(lastStyle); if (!look) return;
  const got = await pickGroups({ title: `Apply ${look.name}`, groups: deps.GROUPS, chosen: look.groups?.length ? look.groups : STYLE_GROUPS, action: 'Apply' });
  if (got?.length) applyStyle(look, got, styleAmount);
}], ['Delete style', 'trash', async () => { if (!lastStyle) return; await deps.styles.deleteStyle(lastStyle); lastStyle = ''; styleBase = null; await readStyles(); }]]);
/** How strong the look that is on is, as a line: there while there is one. @param {Kind} k @returns {() => import('./board.js').Own[]} */
const strengthOf = (k) => ({ profiles: lineOf('look.amount'), recipes: () => [], styles: () => (lastStyle ? styleLine() : []), luts: () => (deps.engine.cubeOn() ? lineOf('look.lut.amount')() : []) })[k];
const heard = (/** @type {() => void} */ fn) => { lists.add(fn); const off = onRefresh(fn); return () => { lists.delete(fn); /** @type {any} */ (off)?.(); }; };
/** The recipe on this photo now, or null. */
const worn = () => (R && wornOn === deps.photo()?.id ? R.list().find((/** @type {any} */ r) => r.id === wornId) : null) || null;
const styleOf = (/** @type {string} */ id) => styleList.find((x) => x.id === id) || deps.engine.keptGet(id);

/** A recipe's settings as the camera's Q menu lays them out: what each is set to over what it is called; with no recipe on, the same
 * table with nothing set, so that what is under the finger stays where it is when one is put on. @param {any} r @param {boolean} [all] its advice for the shot too */
function qMenu(r, all) {
  const q = r?.set || {}, wb = q.whiteBalance || {}, n = (/** @type {unknown} */ v) => (typeof v === 'number' ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}` : ''), ev = q.exposureCompensation;
  const cells = /** @type {[string, string][]} */ ([['Film', q.filmSimulation || ''], ['D range', q.dRangePriority ? `DRP ${q.dRangePriority}` : q.dynamicRange ? `DR${String(q.dynamicRange).replace(/\D/g, '') || ' Auto'}` : ''],
    ['White bal.', wb.kelvin ? `${wb.kelvin} K` : wb.mode || ''], ['Shift', wb.red || wb.blue ? `R${n(wb.red || 0) || 0} B${n(wb.blue || 0) || 0}` : ''], ['Highlight', n(q.highlight)], ['Shadow', n(q.shadow)], ['Color', n(q.color)], ['Sharp', n(q.sharpness)],
    ['Noise', n(q.noiseReduction)], ['Clarity', n(q.clarity)], ['Grain', q.grain?.strength && !/off/i.test(q.grain.strength) ? `${q.grain.strength}${q.grain.size ? ` ${q.grain.size}` : ''}` : r ? 'Off' : ''], ['Chrome', q.colorChrome || ''], ['FX blue', q.colorChromeBlue || ''], ['Expose by', ev ? (ev.min === ev.max ? n(+ev.min.toFixed(1)) : `${n(+ev.min.toFixed(1))} to ${n(+ev.max.toFixed(1))}`) : '']]);
  // what this editor only comes near to (app/recipe-map.js says which) has a ≈; the exposure is advice for the shot, so it is dimmed
  const near = [['D range', /^(D-Range|Dynamic)/], ['Film', /colour filter|no profile/], ['White bal.', /^White balance/]].filter(([, re]) => wornLeft.some((t) => /** @type {RegExp} */ (re).test(t))).map(([k]) => k);
  return h('div', { class: 't2-q', role: 'group', 'aria-label': r ? `${r.name}: its camera settings` : 'No recipe on' }, ...cells.filter(([k, v]) => (k === 'Expose by' ? all && v : true)).map(([k, v], i) => h('div', { class: `t2-q-c${k === 'Film' || k === 'Grain' ? ' wide' : ''}${k === 'Expose by' ? ' tip' : ''}` }, h('b', {}, near.includes(k) ? `≈ ${v}` : v || '–'), h('span', {}, k))));
}

/** A kind's section: there while that kind is in sight. @param {Kind} k @param {string[]} paths @param {{ above?: (el: HTMLElement) => void, below?: (el: HTMLElement) => void }} o @returns {import('../editor/sheet.js').Section} */
const part = (k, paths, o) => ({
  id: k, title: KINDS.find(([x]) => x === k)?.[1] || '', bare: true, hidden: () => at() !== k,
  render(el) { o.above?.(el); const end = fill(el, k, true); o.below?.(el); onRefresh(() => { if (!el.isConnected) end(); }); },
  edited: () => paths.filter((p) => deps.doc().edited(p)).length,
  reset: () => deps.doc().reset(paths, `${KINDS.find(([x]) => x === k)?.[1]} reset`),
  beforeAfter: (on) => deps.doc().compare(paths, on),
});
/** Something in `el` shown while `when()`. @param {HTMLElement} el @param {HTMLElement} box @param {() => boolean} when */
const only = (el, box, when) => { el.append(box); const sync = () => { box.hidden = !when(); }; sync(); lists.add(sync); onRefresh(() => { if (el.isConnected) sync(); else lists.delete(sync); }); };

/** Find a tool goes to a kind by its section's name (editor/find.js). */
toolEvents.addEventListener('looks:show', (e) => turnTo(/** @type {CustomEvent} */ (e).detail));

registerTool('looks', {
  title: 'Looks', icon: 'cassette',
  sections: [
    { id: 'find', title: 'Looks', bare: true, edited: () => 0, reset: () => {}, beforeAfter: () => {}, render(el) { const top = head(); el.append(top.el); onRefresh(() => { if (!el.isConnected) top.end(); }); } },
    part('profiles', ['look.profile', 'look.amount'], {
      above: (el) => {
        lines(strengthOf('profiles'), heard, { one: true })(el);
        const seg = segmented({ label: 'Show', options: [['all', 'All'], ['film', 'Film'], ['bw', 'B&W'], ['fav', 'Favorites']], value: show, small: true, onChange: (v) => { show = v; tell(); } });
        el.append(seg.el);
      },
    }),
    part('recipes', [], {
      above: (el) => {
        const q = h('div', {}), groups = h('div', { class: 't2-seg', role: 'group', 'aria-label': 'Which camera they were made for' });
        el.append(q, groups);
        let was = '';
        const draw = () => {
          const here = worn(), sig = `${!!R}|${sensor}|${here?.id || ''}`;
          if (sig === was) return;
          was = sig; q.replaceChildren(...(here ? [qMenu(here, true)] : []));
          if (!R) return;
          groups.replaceChildren(...[{ sensor: 'fav', count: 0 }, ...R.groups()].map((/** @type {any} */ g) => {
            const on = g.sensor === sensor, b = h('button', { type: 'button', class: 't2-seg-b', 'aria-checked': String(on), role: 'radio' }, g.sensor === 'fav' ? 'Favorites' : g.sensor);
            b.addEventListener('click', () => { sensor = g.sensor; tell(); });
            return b;
          }));
        };
        draw(); lists.add(draw); onRefresh(() => { if (el.isConnected) draw(); else lists.delete(draw); });
      },
    }),
    part('styles', [], { above: (el) => { lines(strengthOf('styles'), heard, { one: true })(el); const box = h('div', { class: 't2-acts boxed' }, ...STYLE_KEYS.map(([n, ic, run]) => h('button', { type: 'button', class: 't2-act', onclick: () => void run() }, icon(ic, 24), h('span', {}, n)))); only(el, box, () => !!lastStyle); } }),
    part('luts', ['look.lut.id', 'look.lut.amount'], { above: (el) => { lines(strengthOf('luts'), heard, { one: true })(el); } }),
  ],
  peek: (el) => {
    const top = head(), box = h('div', { class: 't2-looks-peek' }), under = h('div', { class: 't2-looks-under' });
    el.append(top.el, box, under);
    let k = '', card = '', end = () => {};
    const draw = () => {
      if (at() !== k) {
        end(); k = at(); card = ''; box.dataset.kind = k; end = fill(box, /** @type {Kind} */ (k), false);
        under.replaceChildren(); lines(strengthOf(/** @type {Kind} */ (k)), heard, { one: true })(under);
        if (!env.reduced()) box.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: getComputedStyle(box).getPropertyValue('--ed-spring') || 'ease-out' });
      }
      const r = k === 'recipes' ? worn() : null, sig = k === 'recipes' ? `q${r?.id || ''}|${wornLeft.length}` : '';
      if (sig !== card) { card = sig; under.querySelector('.t2-q')?.remove(); if (sig) under.append(qMenu(r)); }
    };
    draw(); lists.add(draw); void readStyles();
    return () => { lists.delete(draw); end(); top.end(); };
  },
});
