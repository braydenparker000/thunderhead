// @ts-check
// The Looks tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 9; from boards/LooksPlate.js and the Edit board's Profile
// face): Profiles (the camera's profiles and film simulations, each a tile of this photo wearing it, with Amount),
// Styles (the owner's own and those brought in from Lightroom presets: a tap puts the usual groups on, "Apply part…"
// asks which groups, "Save as style" keeps this edit), LUTs (.cube tables, with their amount), Fuji recipes, and Import.
// A search field and a favourites filter (a star on a tile, kept on this phone) narrow every list.
import { h } from '../controls/h.js';
import { segmented } from '../controls/basic.js';
import { slider } from '../controls/slider.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { pickGroups } from '../editor/pop.js';
import { strip } from '../looks/strip.js';
import { importLooks } from '../looks/import.js';
import { sliders, key, note, onRefresh } from './kit.js';

const FAV = 't2.looks.fav';
const favs = () => { try { return new Set(/** @type {string[]} */ (JSON.parse(localStorage.getItem(FAV) || '[]'))); } catch { return new Set(); } };
const star = (/** @type {string} */ id) => { const f = favs(); if (f.has(id)) f.delete(id); else f.add(id); try { localStorage.setItem(FAV, JSON.stringify([...f])); } catch { /* not kept */ } lists.forEach((l) => l()); };
let query = '', kind = 'all';
const lists = /** @type {Set<() => void>} */ (new Set());
const match = (/** @type {string} */ name, /** @type {string} */ id) => (!query || name.toLowerCase().includes(query.toLowerCase())) && (kind !== 'fav' || favs().has(id));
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

/** A section listing tiles. @param {string} id @param {string} title @param {(el: HTMLElement, s: ReturnType<typeof strip>) => () => void} fill @param {{ open?: boolean, grid?: boolean, paths?: string[], hidden?: () => boolean, empty?: string }} [o]
 * @returns {import('../editor/sheet.js').Section} */
function tileSection(id, title, fill, o = {}) {
  return {
    id, title, open: o.open,
    hidden: o.hidden,
    render(el) {
      const s = strip({ label: title, empty: o.empty || 'Nothing here matches', grid: o.grid, onScroll: (on) => deps.tilesScrolling(on) });
      el.append(s.el);
      const draw = fill(el, s);
      lists.add(draw); draw();
      let made = deps.engine.stamp(), pid = deps.photo()?.id || '';
      onRefresh(() => {
        if (!el.isConnected) { lists.delete(draw); return; }
        const curPid = deps.photo()?.id || '';
        if (curPid !== pid) { pid = curPid; syncStylePhoto(); draw(); } else s.refresh();
      });
      const offTile = deps.onTile((key, url) => {
        if (!el.isConnected) { offTile(); return; }
        s.update(key, url);
      });
      const off = deps.onSession(() => {
        if (!el.isConnected) { off(); offTile(); lists.delete(draw); return; }
        const curPid = deps.photo()?.id || '';
        if (curPid !== pid) { pid = curPid; syncStylePhoto(); draw(); return; }
        if (!deps.drafting() && deps.engine.stamp() !== made) { made = deps.engine.stamp(); s.refresh(); }
      });
    },
    edited: () => (o.paths || []).filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(o.paths || [], `${title} reset`),
    beforeAfter: (on) => deps.doc().compare(o.paths || [], on),
  };
}

/** Brings looks in and says what happened. */
const bringIn = async () => { const line = await importLooks(); if (line) { deps.say(line); await deps.engine.keptReady(); lists.forEach((l) => l()); } };
const saveKey = () => key('Save this edit as a style', async () => {
  const name = await deps.askName('Name this style', `My style ${styleList.length + 1}`);
  if (!name?.trim()) return;
  const saved = await deps.styles.saveCurrent(name.trim());
  if (!saved) await deps.engine.addMine(name.trim(), deps.engine.state());
  deps.say(`Saved ${name.trim()}`); lists.forEach((l) => l());
}, { icon: 'plus', text: 'Save as style' });
const importKey = () => key('Import looks: .cube, .xmp, a .zip pack, or a .zip of camera profiles', bringIn, { icon: 'upload-simple', text: 'Import' });

const filterSection = /** @type {import('../editor/sheet.js').Section} */ ({
  id: 'find', title: 'Find', bare: true,
  render(el) {
    const field = h('input', { type: 'search', class: 't2-search', placeholder: 'Search looks', 'aria-label': 'Search looks', enterkeyhint: 'search' });
    field.addEventListener('input', () => { query = field.value; lists.forEach((l) => l()); });
    const seg = segmented({ label: 'Show', options: [['all', 'All'], ['film', 'Film'], ['bw', 'B&W'], ['fav', 'Favorites']], value: kind, small: true, onChange: (v) => { kind = v; lists.forEach((l) => l()); } });
    // with nothing to look through (a JPEG, no style, no LUT) there is nothing to search or sort: only what brings one in
    const draw = () => { field.hidden = seg.el.hidden = !(deps.engine.looks().length || styleList.length || deps.engine.kept('cube').length); };
    el.append(h('div', { class: 't2-row t2-find' }, field, importKey()), seg.el);
    draw(); lists.add(draw);
    void deps.styles.list().then((all) => { styleList = all; draw(); }, () => {});
    onRefresh(() => { if (el.isConnected) draw(); else lists.delete(draw); });
  },
  edited: () => 0, reset: () => {}, beforeAfter: () => {},
});

/** What a recipe put on, said as the old Looks board said it: its name, the film simulation, and the parts of the
 * recipe that are only near here, or not here at all (app/recipe-map.js's notes). @param {any} r @param {string[]} left */
function wornLine(r, left) {
  const film = deps.engine.looks().find((l) => l.id === deps.engine.look())?.label || '', names = (/** @type {string[]} */ l) => l.map((t) => t.split(':')[0]).join(', ');
  const none = (left || []).filter((t) => /not applied|not replicated|no profile/.test(t)), near = (left || []).filter((t) => !none.includes(t));
  return [r.name, film, near.length ? `near only: ${names(near)}` : '', none.length ? `not here: ${names(none)}` : ''].filter(Boolean).join(' · ');
}

registerTool('looks', {
  title: 'Looks', icon: 'cassette',
  sections: [
    filterSection,
    tileSection('profiles', 'Profiles', (el, s) => {
      const amount = h('div', {}); el.append(amount); sliders(amount, ['look.amount'], { tab: 'looks' });
      return () => {
        amount.hidden = !deps.engine.looks().length;   // (a JPEG has no profile table for Amount to scale)
        const on = deps.engine.look(), st = deps.engine.state();
        const all = deps.engine.looks().filter((l) => (kind === 'film' ? !/^Adobe/.test(l.label) : kind === 'bw' ? l.mono : true) && match(l.label, l.id));
        s.set(all.map((l) => ({ id: l.id, tileKey: `look:${l.id}`, name: l.label, tag: l.asShot ? 'As shot' : '', on: l.id === on, fav: favs().has(l.id), star: () => star(l.id),
            src: () => deps.engine.tile(`look:${l.id}`, st ? { ...deps.engine.state(), profile: l.id } : null, 168, { amount: 1 }) || deps.engine.jpeg(), pick: () => { deps.engine.pickLook(l.id); lists.forEach((x) => x()); } })));
      };
    }, { open: true, paths: ['look.profile', 'look.amount'], hidden: () => deps.photo()?.kind === 'jpeg' }),   // (a JPEG's colours are already the camera's: it has no profiles)
    tileSection('styles', 'Styles', (el, s) => {
      const findStyle = (/** @type {string} */ id) => styleList.find((x) => x.id === id) || deps.engine.keptGet(id);
      let amtGest = '';
      const strength = slider({
        control: { id: 'style.amount', label: 'Strength', min: 0, max: 100, step: 1, def: 100, fine: 0.5, format: (v) => `${Math.round(v)}%` },
        value: styleAmount, start: 100,
        onInput: (v) => { syncStylePhoto(); styleAmount = Math.round(v); const cur = findStyle(lastStyle); if (cur && styleBase) { amtGest ||= `st:${lastStyle}:${Date.now()}`; applyStyle(cur, styleGroups, styleAmount, amtGest); } },
        onCommit: (v) => { syncStylePhoto(); styleAmount = Math.round(v); const cur = findStyle(lastStyle); if (cur && styleBase) applyStyle(cur, styleGroups, styleAmount, amtGest || `st:${lastStyle}:${Date.now()}`); amtGest = ''; },
      });
      const part = key('Apply part of the last style tapped', async () => {
        syncStylePhoto();
        const look = findStyle(lastStyle); if (!look) { deps.say('Tap a style first'); return; }
        const got = await pickGroups({ title: `Apply ${look.name}`, groups: deps.GROUPS, chosen: look.groups?.length ? look.groups : STYLE_GROUPS, action: 'Apply' });
        if (got?.length) applyStyle(look, got, styleAmount);
      }, { text: 'Apply part…' });
      const save = saveKey();
      const del = key('Delete the last style tapped', async () => { if (!lastStyle) return; await deps.styles.deleteStyle(lastStyle); lastStyle = ''; styleBase = null; lists.forEach((l) => l()); }, { icon: 'trash' });
      el.prepend(h('div', { class: 't2-row' }, save, part, del));
      el.append(strength.el);
      const paint = () => {
        syncStylePhoto();
        strength.set(styleAmount); strength.el.hidden = part.hidden = del.hidden = !lastStyle;   // (they are about the style tapped last)
        const shown = styleList.filter((l) => match(l.name, l.id) && (kind !== 'bw' || !!l.edit?.color?.bw?.on));
        s.set(shown.map((l) => ({ id: l.id, tileKey: `mine:${l.id}`, name: l.name, tag: l.pack || l.group || '', on: l.id === lastStyle, fav: favs().has(l.id), star: () => star(l.id),
          src: () => deps.engine.tile(`mine:${l.id}`, () => deps.stylePreviewState(l, 100), 168) || deps.engine.jpeg(),
          pick: () => { syncStylePhoto(); lastStyle = l.id; styleAmount = 100; strength.set(100); applyStyle(l, l.groups?.length ? l.groups : STYLE_GROUPS, 100); paint(); } })));
      };
      return () => { void deps.styles.list().then((all) => { styleList = all; paint(); }); };
    }, { empty: 'Save an edit as a style to put it on any photo in one tap.' }),
    tileSection('luts', 'LUTs', (el, s) => {
      const amount = h('div', {}); el.append(amount); sliders(amount, ['look.lut.amount'], { tab: 'looks', labels: { 'look.lut.amount': 'Amount' } });
      return () => { const on = deps.engine.cubeOn(); amount.hidden = !on; s.set(deps.engine.kept('cube').filter((l) => match(l.name, l.id) && kind !== 'bw').map((l) => ({ id: l.id, tileKey: `cube:${l.id}`, name: l.name, tag: l.pack || '', on: l.id === on, fav: favs().has(l.id), star: () => star(l.id),
        src: () => deps.engine.tile(`cube:${l.id}`, { ...deps.engine.state(), cube: l.id }, 168, { cube: 1 }) || deps.engine.jpeg(), pick: () => { deps.engine.pickCube(l.id); lists.forEach((x) => x()); } }))); };
    }, { paths: ['look.lut.id', 'look.lut.amount'], empty: 'Import a .cube file to see it on your photo.' }),
    tileSection('recipes', 'Fuji recipes', (el, s) => {
      /** @type {any} */ let R = null, group = '';
      const groupsRow = h('div', { class: 't2-chips' }); el.prepend(groupsRow);
      const draw = () => {
        if (!R) { s.set([]); return; }
        const gs = R.groups(); group ||= gs[0]?.sensor || '';
        groupsRow.replaceChildren(...gs.map((/** @type {any} */ g) => { const b = h('button', { type: 'button', class: `t2-chip${g.sensor === group ? ' on' : ''}` }, h('span', { class: 't2-chip-l' }, g.sensor), h('span', { class: 't2-chip-v' }, String(g.count))); b.addEventListener('click', () => { group = g.sensor; draw(); }); return b; }));
        s.set(R.list().filter((/** @type {any} */ r) => r.sensor === group && match(r.name, r.id)).map((/** @type {any} */ r) => ({ id: r.id, tileKey: `fxw:${r.id}`, name: r.name, fav: favs().has(r.id), star: () => star(r.id),
          src: () => deps.engine.tile(`fxw:${r.id}`, () => { const w = R.worn(r); return w.edit || w.st; }, 168) || deps.engine.jpeg(), pick: () => deps.say(wornLine(r, R.wear(r))) })));
      };
      deps.recipes().then((m) => m.load().then(() => { R = m; draw(); })).catch(() => s.el.replaceChildren(note('The recipes could not be read: try again with a signal.')));
      return draw;
    }, { grid: true, hidden: () => deps.photo()?.kind === 'jpeg' }),
  ],
  // the camera's profiles where the photo has them (a RAF); a JPEG shows the owner's own styles and LUTs, and with none of
  // either, the two keys that make or bring in the first one
  peek: (el) => {
    const s = strip({ label: 'Looks', onScroll: (on) => deps.tilesScrolling(on) });
    const none = h('div', { class: 't2-none' }, h('p', {}, 'Keep this edit as a style, or bring in presets and LUTs.'), saveKey(), importKey());
    el.append(s.el, none);
    /** @returns {import('../looks/strip.js').Tile[]} */
    const profiles = () => { const on = deps.engine.look(); return deps.engine.looks().map((l) => ({ id: l.id, tileKey: `look:${l.id}`, name: l.label, on: l.id === on, src: () => deps.engine.tile(`look:${l.id}`, { ...deps.engine.state(), profile: l.id }, 168, { amount: 1 }) || deps.engine.jpeg(), pick: () => { deps.engine.pickLook(l.id); draw(); } })); };
    /** @returns {import('../looks/strip.js').Tile[]} */
    const own = () => { const on = deps.engine.cubeOn(); return [
      ...styleList.map((l) => ({ id: l.id, tileKey: `mine:${l.id}`, name: l.name, on: l.id === lastStyle, src: () => deps.engine.tile(`mine:${l.id}`, () => deps.stylePreviewState(l, 100), 168) || deps.engine.jpeg(), pick: () => { syncStylePhoto(); lastStyle = l.id; styleAmount = 100; applyStyle(l, l.groups?.length ? l.groups : STYLE_GROUPS, 100); draw(); } })),
      ...deps.engine.kept('cube').map((l) => ({ id: l.id, tileKey: `cube:${l.id}`, name: l.name, on: l.id === on, src: () => deps.engine.tile(`cube:${l.id}`, { ...deps.engine.state(), cube: l.id }, 168, { cube: 1 }) || deps.engine.jpeg(), pick: () => { deps.engine.pickCube(l.id); draw(); } })),
    ]; };
    const draw = () => { const p = profiles(), t = p.length ? p : own(); s.el.hidden = !t.length; none.hidden = !!t.length; s.set(t); };
    draw(); lists.add(draw);
    void deps.styles.list().then((all) => { styleList = all; if (el.isConnected) draw(); });
    let made = deps.engine.stamp();
    const offTile = deps.onTile((key, url) => s.update(key, url));
    const off = deps.onSession(() => { if (!deps.drafting() && deps.engine.stamp() !== made) { made = deps.engine.stamp(); s.refresh(); } });
    return () => { lists.delete(draw); off(); offTile(); };
  },
});
