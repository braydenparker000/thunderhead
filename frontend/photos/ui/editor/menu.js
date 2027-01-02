// @ts-check
// The top bar's ⋯ menu (docs/design/EDITOR-ARCHITECTURE.md §4.4): nine signs in a table, and what they open: the history as a
// strip of film (a tap goes to that state), Versions (snapshots and variants), View (what lies over the photo), Copy edits (the group picker),
// Paste, Paste some of it, Styles (the Looks tab's), Match another photo, Import XMP settings, Save XMP sidecar (files.js), Info, Reset all (the global adjustments; layers, retouch and the
// crop only when ticked), Keyboard shortcuts, Settings. Copy and paste work on the edit document's groups
// (doc/groups.js through deps): a paste is one step, named for where it came from and what it laid.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { segmented } from '../controls/basic.js';
import * as deps from './deps.js';
import { pop, row, pickGroups, table } from './pop.js';
import { openInfo } from './info.js';
import { openMatch, importXmp, saveXmp } from './files.js';

/** Fallback in-memory clipboard only if doc/clipboard.js did not load. */
let memClip = /** @type {null | { edit: any, groups: string[], from: { name: string } }} */ (null);
const GROUPS = () => deps.GROUPS;
const names = (/** @type {string[]} */ ids) => ids.map((id) => deps.GROUPS.find((g) => g.id === id)?.label || id).join(', ');
const heldClip = () => deps.clipboard.held() || memClip;
const chosen = () => deps.clipboard.remembered();

/** Copies the open edit's groups into the shared Editor/Library clipboard (asking which when `ask`). @param {boolean} ask */
export async function copy(ask) {
  const e = deps.doc().edit();
  if (!e) return;
  const groups = ask ? await pickGroups({ title: 'Copy settings', groups: GROUPS(), chosen: chosen(), action: 'Copy' }) : chosen();
  if (!groups?.length) return;
  take(groups);
}
/** @param {string[]} groups */
function take(groups) {
  const e = deps.doc().edit();
  const from = deps.photo()?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'a photo';
  const c = deps.clipboard.copy({ name: from, groups });
  if (!c) { deps.clipboard.remember(groups); memClip = { edit: deps.groups.pick(e, groups), groups, from: { name: from } }; }
  else memClip = null;
  deps.say(`Copied ${names(groups)}`);
}
/** Lays what was copied on the open photo, all of it or the groups ticked: one atomic step. @param {boolean} ask */
export async function paste(ask) {
  const e = deps.doc().edit(), c = heldClip();
  if (!c || !e) { deps.say('Nothing copied yet'); return; }
  const groups = ask ? await pickGroups({ title: 'Paste selected', groups: GROUPS().filter((g) => c.groups.includes(g.id)), chosen: c.groups, action: 'Paste' }) : c.groups;
  if (!groups?.length) return;
  if (deps.onDocs() && deps.clipboard.held() && deps.clipboard.paste(groups)) { deps.say(`Pasted ${names(groups)}`); return; }
  const next = deps.groups.lay(e, c.edit, groups, { whole: true });
  const from = c.from?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'a photo';
  deps.doc().replace(next, `Pasted from ${from} (${names(groups)})`);
  deps.say(`Pasted ${names(groups)}`);
}

/** Reset all: ONE atomic replace resetting every global control (ranges, toggles, choices, curves, levels, skin,
 * ranges, calibration, AgX, halation, bloom, profile, LUT), plus layers/retouch/geometry when ticked. */
export async function resetAll() {
  const e = deps.doc().edit();
  if (!e) return;
  const global = deps.GROUPS.filter((g) => g.all).map((g) => g.id);
  const got = await pickGroups({ title: 'Reset all', groups: [{ id: 'global', label: 'Every global adjustment' }, { id: 'layers', label: 'Also the masks' }, { id: 'retouch', label: 'Also the retouch spots' }, { id: 'geometry', label: 'Also the crop and rotation' }],
    chosen: ['global'], action: 'Reset', disabled: ['global'] });
  if (!got) return;
  const groups = [...global, ...got.filter((g) => g !== 'global')];
  const base = deps.freshEdit(e);
  const next = deps.groups.lay(e, base, groups, { whole: true });
  deps.doc().replace(next, got.length > 1 ? 'Reset all (with layers, spots, crop)' : 'Reset all');
  deps.say('Reset all');
}

/** Small icon action button inside a Variants/Snapshots row (44×44 touch target). @param {string} label @param {string} ic @param {() => void} run @param {{ danger?: boolean, disabled?: boolean }} [o] */
function actKey(label, ic, run, o = {}) {
  const b = h('button', { type: 'button', class: `t2-prow-act${o.danger ? ' danger' : ''}`, 'aria-label': label, disabled: !!o.disabled }, icon(ic, 18));
  b.addEventListener('click', run);
  return b;
}

/** Renders the Snapshots list into `box`. @param {HTMLElement} box @param {() => void} close */
function fillSnapshots(box, close) {
  const draw = () => {
    const list = deps.doc().snapshots();
    box.replaceChildren(row({ label: 'New snapshot', icon: 'plus', run: async () => {
      const name = await deps.askName('Name this snapshot', `Snapshot ${list.length + 1}`);
      if (name === null) return;
      deps.doc().snapshot(name.trim()); deps.say(name.trim() ? `Kept ${name.trim()}` : 'Snapshot kept'); draw();
    } }));
    if (!list.length) box.append(h('p', { class: 't2-empty' }, 'No snapshots yet'));
    for (const s of list) {
      const r = row({ label: s.name, run: () => { deps.doc().applySnapshot(s.id); deps.say(`Applied ${s.name}`); close(); } });
      if (deps.doc().editSnapshot) {
        const ren = actKey(`Rename ${s.name}`, 'pencil-simple', async () => { const n = await deps.askName('Rename snapshot', s.name); if (n?.trim()) { deps.doc().editSnapshot?.(s.id, n.trim()); draw(); } });
        const del = actKey(`Delete ${s.name}`, 'trash', () => { deps.doc().editSnapshot?.(s.id); deps.say(`Deleted ${s.name}`); draw(); }, { danger: true });
        box.append(h('div', { class: 't2-prow-wrap' }, r, ren, del));
      } else box.append(r);
    }
  };
  draw();
}

/** Renders the Variants list into `box`. @param {HTMLElement} box @param {() => void} close */
function fillVariants(box, close) {
  const draw = () => {
    const list = deps.doc().variants();
    box.replaceChildren(row({ label: 'New variant', icon: 'plus', run: async () => {
      const name = await deps.askName('Name this variant', `Variant ${list.length + 1}`);
      if (name === null) return;
      const id = deps.doc().newVariant(undefined, name.trim() || undefined);
      if (id) { deps.say(`Created ${name.trim() || `Variant ${list.length + 1}`}`); draw(); }
      else deps.say('Variant limit reached');
    } }));
    for (const v of list) {
      const r = row({ label: v.name, on: v.current, run: () => { if (!v.current) { deps.doc().switchVariant(v.id); deps.say(v.name); } close(); } });
      const ren = actKey(`Rename ${v.name}`, 'pencil-simple', async () => { const n = await deps.askName('Rename variant', v.name); if (n?.trim()) { deps.doc().renameVariant(v.id, n.trim()); draw(); } });
      const del = actKey(`Delete ${v.name}`, 'trash', () => { deps.doc().deleteVariant(v.id); deps.say(`Deleted ${v.name}`); draw(); }, { danger: true, disabled: list.length < 2 });
      box.append(h('div', { class: 't2-prow-wrap' }, r, ren, del));
    }
  };
  draw();
}

/** The Versions sheet: kept states of this edit, and other edits of the same photo. @param {'snapshots' | 'variants'} [start] */
export function openVersions(start = 'snapshots') {
  pop({
    title: 'Versions',
    body: (el, close) => {
      let tab = start;
      const slot = h('div', { class: 't2-ver-slot' });
      const draw = () => { if (tab === 'variants') fillVariants(slot, close); else fillSnapshots(slot, close); };
      const seg = segmented({ label: 'Versions', options: [['snapshots', 'Snapshots'], ['variants', 'Variants']], value: tab, small: true, onChange: (v) => { tab = /** @type {any} */ (v); draw(); } });
      el.append(seg.el, slot);
      draw();
    },
  });
}

/** The history as a strip of film: the photo after each change, the change's name under it; what was undone is dim. A tap goes there.
 * @param {HTMLElement} el @param {any} viewer */
export function historyRoom(el, viewer) {
  const film = h('div', { class: 't2-fs', role: 'listbox', 'aria-label': 'History' }), seen = new Map();
  const keep = h('button', { type: 'button', class: 't2-fs-k' }, icon('plus', 18), 'Keep this version'), all = h('button', { type: 'button', class: 't2-fs-k' }, 'Versions', icon('caret-right', 14));
  keep.addEventListener('click', () => { const n = deps.doc().snapshots().length + 1; deps.doc().snapshot(`Snapshot ${n}`); deps.tick('done'); deps.say(`Kept as Snapshot ${n}`); });
  all.addEventListener('click', () => openVersions());
  el.append(film, h('div', { class: 't2-fs-ks' }, keep, all));
  let sig = '', lastAt = -1;
  const w = () => { const p = viewer.place?.(); return Math.round(Math.max(50, Math.min(112, 74 * (p ? p.width / p.height : 1.5)))); };
  /** A step's picture, made only once it comes into sight. */
  const sight = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { const b = /** @type {HTMLElement} */ (e.target); sight.unobserve(b); picture(b); } }, { root: film, rootMargin: '0px 120px' });
  const picture = (/** @type {HTMLElement} */ b) => { const key = `step:${deps.photo()?.id || ''}:${b.dataset.i}:${b.dataset.k}`; seen.set(key, b); const url = deps.engine.tile(key, () => viewer.stateAt(Number(b.dataset.i)), Math.round(w() * Math.min(3, devicePixelRatio || 1))); if (url) show(key, url); };
  const show = (/** @type {string} */ key, /** @type {string} */ url) => { const im = /** @type {HTMLImageElement | null} */ (seen.get(key)?.querySelector('img')); if (im && url) { im.src = url; im.classList.add('on'); } };
  const draw = () => {
    const x = deps.doc().history(), steps = [{ label: x.base || 'Opened', t: 0 }, ...x.items], now = steps.map((s) => `${s.label}${s.t}`).join('|');
    film.style.setProperty('--w', `${w()}px`);
    if (now !== sig) {
      sig = now; seen.clear(); sight.disconnect();
      film.replaceChildren(...steps.map((s, i) => {
        const b = h('button', { type: 'button', role: 'option', dataset: { i: String(i), k: String(s.t || 0) } }, h('i', {}, h('img', { alt: '' })), h('span', {}, s.label));
        b.addEventListener('click', () => { deps.tick('detent'); deps.doc().goto(i); });
        sight.observe(b);
        return b;
      }));
    }
    [...film.children].forEach((b, i) => { b.setAttribute('aria-selected', String(i === x.at)); b.classList.toggle('later', i > x.at); });
    if (x.at !== lastAt) { const first = lastAt < 0; lastAt = x.at; requestAnimationFrame(() => { const b = /** @type {HTMLElement | undefined} */ (film.children[x.at]); if (b) film.scrollTo({ left: b.offsetLeft - (film.clientWidth - b.offsetWidth) / 2, behavior: first ? 'auto' : 'smooth' }); }); }
  };
  const offTile = deps.onTile(show), offDoc = deps.doc().onChange(draw);
  draw();
  return () => { offTile?.(); offDoc?.(); sight.disconnect(); };
}

/** Copy edits: which parts, and what else can be done with another photo's edit. */
export async function openCopyMatch() {
  const e = deps.doc().edit();
  if (!e) return;
  const c = heldClip(), f = deps.fuji();
  const groups = await pickGroups({ title: 'Copy edits', groups: GROUPS(), chosen: chosen(), action: 'Copy', rows: (close) => {
    const go = (/** @type {() => void} */ run) => () => { close(); run(); };
    return [
      ...(c ? [row({ label: 'Paste', line: c.from?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'a photo', icon: 'clipboard-text', run: go(() => void paste(false)) }), row({ label: 'Paste some of it', icon: 'clipboard-text', run: go(() => void paste(true)) })] : []),
      row({ label: 'Match another photo', icon: 'arrows-left-right', run: go(openMatch) }),
      ...(f ? [row({ label: 'Match the camera’s recipe', line: f.filmSimulation || '', icon: 'film-strip', run: go(() => { void deps.matchCameraRecipe(); }) })] : []),
    ];
  } });
  if (groups?.length) take(groups);
}

/** What lies over the photo while you look: the scopes, the warnings, the grid. @param {any} viewer @param {null | { on: () => boolean, flip: () => void }} [hist] the histogram at the photo's corner */
export function openView(viewer, hist) {
  pop({
    title: 'View',
    body: (el) => {
      const draw = () => {
        const r = viewer.viewRows?.();
        if (!r) return;
        el.replaceChildren(h('div', { class: 't2-plist' }, ...[...(hist ? [{ id: 'corner', label: 'Histogram', ...hist }] : []), ...r.switches].map((/** @type {any} */ s) => {
          const b = h('button', { type: 'button', role: 'switch', class: 't2-prow', 'aria-checked': String(s.on()) }, h('span', { class: 't2-prow-l' }, s.label), h('em', { class: 't2-switch' }, h('em', { class: 't2-switch-knob' })));
          b.addEventListener('click', () => { deps.tick('detent'); const many = s.id === 'clip'; s.flip(); if (many) draw(); else b.setAttribute('aria-checked', String(s.on())); });
          return b;
        })), ...[r.grid, r.cells].filter(Boolean).map((/** @type {any} */ g) => h('div', { class: 't2-prow t2-prow-pick' }, h('span', {}, g.label), segmented({ label: g.label, options: g.options, value: g.now, small: true, onChange: (/** @type {string} */ v) => { g.set(v); if (g === r.grid) draw(); } }).el)));
      };
      draw();
    },
  });
}

/** Presets, camera defaults and XMP sidecar sheet. */
export function openPresetsXmp() {
  pop({
    title: 'Presets',
    body: (el, close) => {
      const go = (/** @type {() => void} */ f) => () => { close(); f(); };
      const p = deps.photo(), what = deps.starts.forWhat(p?.shot), hasStart = !!deps.starts.startFor(p?.shot);
      el.append(
        row({ label: 'Styles', icon: 'film-strip', run: go(() => document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'looks' }))) }),
        ...(what ? [row({ label: 'Save as camera default', icon: 'camera', run: go(() => { if (deps.starts.keepStart(p?.shot, deps.engine.state())) deps.say(`Default saved for ${what}`); }) })] : []),
        ...(what && hasStart ? [row({ label: `Clear default for ${what}`, icon: 'trash', run: go(() => { deps.starts.dropStart(p?.shot); deps.say(`Cleared default for ${what}`); }) })] : []),
        row({ label: 'Import XMP settings', icon: 'file-arrow-up', run: go(() => void importXmp()) }),
        row({ label: 'Save XMP sidecar', icon: 'file-arrow-down', run: go(saveXmp) }),
      );
    },
  });
}

const KEYS = [
  ['Ctrl Z / Ctrl Shift Z', 'Undo / redo'], ['1 – 9', 'Tools'], ['\\', 'Before / after'], ['Y', 'Compare split / side by side'],
  ['Z or Space', '100 % / fit'], ['H', 'Scopes (histogram, waveform, vectorscope)'], ['J', 'Clipping warning'], ['F', 'The photo alone / the controls back'], ['/', 'Find a tool'], ['T', 'Drag on the photo'],
  ['P / X / U', 'Pick / reject / unflag'], ['Alt 0 – 5', 'Rate 0–5 stars'], ['Ctrl C / Ctrl V', 'Copy / paste settings'], ['Ctrl Shift V', 'Paste selected'],
  ['Ctrl Shift E', 'Export'], ['← →  on a slider', 'Step (Shift ×10, Alt fine)'], ['Delete on a slider', 'Reset it'], ['Esc / G', 'Back'],
];
export function openKeys() {
  pop({ title: 'Keyboard shortcuts', body: (el) => el.append(h('dl', { class: 't2-keys' }, ...KEYS.flatMap(([k, v]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, v)]))) });
}

/** The menu: nine things to do with the photo. @param {{ viewer: () => any, compare: () => void, closer: () => void, view: () => void, find: () => void, history: () => void }} o */
export function openMenu(o) {
  pop({
    title: deps.photo()?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'Photo',
    body: (el, close) => {
      const go = (/** @type {() => void} */ f) => () => { close(); f(); };
      el.append(table([
        { id: 'compare', label: 'Compare', icon: 'compare', run: go(o.compare) }, { id: 'closer', label: 'Look closer', icon: 'zoom', run: go(o.closer) }, { id: 'view', label: 'View', icon: 'chart-bar', run: go(o.view) },
        { id: 'find', label: 'Find a tool', icon: 'search', run: go(o.find) }, { id: 'history', label: 'History', icon: 'clock-counter-clockwise', run: go(o.history) }, { id: 'copy', label: 'Copy edits', icon: 'copy', run: go(() => void openCopyMatch()) },
        { id: 'presets', label: 'Presets', icon: 'film-strip', run: go(openPresetsXmp) }, { id: 'info', label: 'Info', icon: 'info', run: go(() => openInfo({ openKeys })) }, { id: 'settings', label: 'Settings', icon: 'gear-six', run: go(deps.openSettings) },
      ]));
    },
  });
}
