// @ts-check
// The top bar's ⋯ menu (docs/design/EDITOR-ARCHITECTURE.md §4.4) and the sheets it opens: History (each change by name,
// a tap goes to that state), Snapshots (named states: today's versions), Variants, Copy settings… (the group picker),
// Paste, Paste selected…, Styles (the Looks tab's), Match to…, Import XMP settings…, Save XMP sidecar (files.js), Info, Reset all (the global adjustments; layers, retouch and the
// crop only when ticked), Keyboard shortcuts, Settings. Copy and paste work on the edit document's groups
// (doc/groups.js through deps): a paste is one step, named for where it came from and what it laid.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import * as deps from './deps.js';
import { pop, row, pickGroups } from './pop.js';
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
  const got = await pickGroups({ title: 'Reset all', groups: [{ id: 'global', label: 'Every global adjustment' }, { id: 'layers', label: 'Also the layers' }, { id: 'retouch', label: 'Also the retouch spots' }, { id: 'geometry', label: 'Also the crop and rotation' }],
    chosen: ['global'], action: 'Reset', disabled: ['global'] });
  if (!got) return;
  const groups = [...global, ...got.filter((g) => g !== 'global')];
  const base = deps.freshEdit(e);
  const next = deps.groups.lay(e, base, groups, { whole: true });
  deps.doc().replace(next, got.length > 1 ? 'Reset all (with layers, spots, crop)' : 'Reset all');
  deps.say('Reset all');
}

/** The History list: a tap goes to that state (one op of Undo away from where it was). */
export function openHistory() {
  pop({
    title: 'History',
    body: (el, close) => {
      const x = deps.doc().history();
      const list = h('div', { class: 't2-plist' });
      list.append(row({ label: x.base || 'Opened', line: 'As opened', on: x.at === 0, icon: 'clock-counter-clockwise', run: () => { deps.doc().goto(0); close(); } }));
      x.items.forEach((it, i) => list.append(row({ label: it.label, line: i + 1 > x.at ? 'Undone' : it.t ? ago(it.t) : '', on: i + 1 === x.at, run: () => { deps.doc().goto(i + 1); close(); } })));
      if (!x.items.length) list.append(h('p', { class: 't2-empty' }, 'No changes yet'));
      el.append(list);
      requestAnimationFrame(() => list.querySelector('.on')?.scrollIntoView({ block: 'center' }));
    },
  });
}
const ago = (/** @type {number} */ t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'Just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
/** Small icon action button inside a Variants/Snapshots row (44×44 touch target). @param {string} label @param {string} ic @param {() => void} run @param {{ danger?: boolean, disabled?: boolean }} [o] */
function actKey(label, ic, run, o = {}) {
  const b = h('button', { type: 'button', class: `t2-prow-act${o.danger ? ' danger' : ''}`, 'aria-label': label, disabled: !!o.disabled }, icon(ic, 18));
  b.addEventListener('click', run);
  return b;
}

/** Snapshots: named states of this photo: keep named, apply, rename, or delete. */
export function openSnapshots() {
  pop({
    title: 'Snapshots',
    body: (el, close) => {
      const draw = () => {
        const list = deps.doc().snapshots();
        el.replaceChildren(row({ label: 'Keep named snapshot…', line: 'Save this edit state under a name', icon: 'camera', run: async () => {
          const name = await deps.askName('Name this snapshot', `Snapshot ${list.length + 1}`);
          if (name === null) return;
          deps.doc().snapshot(name.trim()); deps.say(name.trim() ? `Snapshot · ${name.trim()}` : 'Snapshot kept'); draw();
        } }));
        if (!list.length) el.append(h('p', { class: 't2-empty' }, 'No snapshots yet'));
        for (const s of list) {
          const r = row({ label: s.name, run: () => { deps.doc().applySnapshot(s.id); deps.say(`Applied ${s.name}`); close(); } });
          if (deps.doc().editSnapshot) {
            const ren = actKey(`Rename ${s.name}`, 'pencil-simple', async () => { const n = await deps.askName('Rename snapshot', s.name); if (n?.trim()) { deps.doc().editSnapshot?.(s.id, n.trim()); draw(); } });
            const del = actKey(`Delete ${s.name}`, 'trash', () => { deps.doc().editSnapshot?.(s.id); deps.say(`Deleted ${s.name}`); draw(); }, { danger: true });
            el.append(h('div', { class: 't2-prow-wrap' }, r, ren, del));
          } else el.append(r);
        }
      };
      draw();
    },
  });
}

/** Variants (virtual copies): create, switch, rename, and delete independent edits of one photo. */
export function openVariants() {
  pop({
    title: 'Variants',
    body: (el, close) => {
      const draw = () => {
        const list = deps.doc().variants();
        el.replaceChildren(row({ label: 'New virtual copy', line: 'Branch an independent edit from here', icon: 'plus', run: async () => {
          const name = await deps.askName('Name this variant', `Variant ${list.length + 1}`);
          if (name === null) return;
          const id = deps.doc().newVariant(undefined, name.trim() || undefined);
          if (id) { deps.say(`Created ${name.trim() || `Variant ${list.length + 1}`}`); draw(); }
          else deps.say('Variant limit reached');
        } }));
        for (const v of list) {
          const r = row({ label: v.name, line: v.current ? 'Current' : 'Tap to switch', on: v.current, icon: 'squares-four', run: () => { if (!v.current) { deps.doc().switchVariant(v.id); deps.say(`Variant · ${v.name}`); } close(); } });
          const ren = actKey(`Rename ${v.name}`, 'pencil-simple', async () => { const n = await deps.askName('Rename variant', v.name); if (n?.trim()) { deps.doc().renameVariant(v.id, n.trim()); draw(); } });
          const del = actKey(`Delete ${v.name}`, 'trash', () => { deps.doc().deleteVariant(v.id); deps.say(`Deleted ${v.name}`); draw(); }, { danger: true, disabled: list.length < 2 });
          el.append(h('div', { class: 't2-prow-wrap' }, r, ren, del));
        }
      };
      draw();
    },
  });
}

const KEYS = [
  ['Ctrl Z / Ctrl Shift Z', 'Undo / redo'], ['1 – 9', 'Tools'], ['\\', 'Before / after'], ['Y', 'Compare split / side by side'],
  ['Z or Space', '100 % / fit'], ['H', 'Scopes (histogram, waveform, vectorscope)'], ['J', 'Clipping warning'], ['F', 'The photo alone / the controls back'],
  ['P / X / U', 'Pick / reject / unflag'], ['Alt 0 – 5', 'Rate 0–5 stars'], ['Ctrl C / Ctrl V', 'Copy / paste settings'], ['Ctrl Shift V', 'Paste selected'],
  ['Ctrl Shift E', 'Export'], ['← →  on a slider', 'Step (Shift ×10, Alt fine)'], ['Delete on a slider', 'Reset it'], ['Esc / G', 'Back'],
];
export function openKeys() {
  pop({ title: 'Keyboard shortcuts', body: (el) => el.append(h('dl', { class: 't2-keys' }, ...KEYS.flatMap(([k, v]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, v)]))) });
}

/** The menu itself. @param {{ histogram: () => void, narrow: boolean }} o */
export function openMenu(o) {
  pop({
    title: 'Photo',
    body: (el, close) => {
      const go = (/** @type {() => void} */ f) => () => { close(); f(); };
      const c = heldClip(), p = deps.photo(), f = deps.fuji(), what = deps.starts.forWhat(p?.shot), hasStart = !!deps.starts.startFor(p?.shot);
      el.append(
        ...(o.narrow ? [row({ label: 'Scopes', icon: 'chart-bar', run: go(o.histogram) })] : []),
        row({ label: 'History', icon: 'clock-counter-clockwise', run: go(openHistory) }),
        row({ label: 'Snapshots', icon: 'camera', run: go(openSnapshots) }),
        row({ label: 'Variants', icon: 'squares-four', run: go(openVariants) }),
        row({ label: 'Copy settings…', icon: 'copy', run: go(() => copy(true)) }),
        row({ label: 'Paste', line: c ? `${c.from?.name || 'Photo'}: ${names(c.groups)}` : 'Nothing copied yet', icon: 'clipboard-text', run: go(() => paste(false)) }),
        row({ label: 'Paste selected…', icon: 'clipboard-text', run: go(() => paste(true)) }),
        row({ label: 'Styles', line: 'In the Looks tab', icon: 'film-strip', run: go(() => document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'looks' }))) }),
        ...(f ? [row({ label: 'Match camera recipe', line: `${f.filmSimulation || 'Fujifilm'} · in-camera tone, color, grain & WB`, icon: 'sliders-horizontal', run: go(() => { void deps.matchCameraRecipe(); }) })] : []),
        row({ label: 'Match to…', line: 'Another photo’s white balance and exposure', icon: 'arrows-left-right', run: go(openMatch) }),
        ...(what ? [row({ label: `Save as default for ${what}`, line: 'New photos from this camera and lens start here', icon: 'camera', run: go(() => { if (deps.starts.keepStart(p?.shot, deps.engine.state())) deps.say(`Default saved for ${what}`); }) })] : []),
        ...(what && hasStart ? [row({ label: `Clear default for ${what}`, icon: 'trash', run: go(() => { deps.starts.dropStart(p?.shot); deps.say(`Cleared default for ${what}`); }) })] : []),
        row({ label: 'Import XMP settings…', line: 'From Lightroom, Camera Raw or this editor', icon: 'file-arrow-up', run: go(() => importXmp()) }),
        row({ label: 'Save XMP sidecar', line: 'This edit for other editors', icon: 'file-arrow-down', run: go(saveXmp) }),
        row({ label: 'Info', line: 'Camera, lens, file, edit', icon: 'info', run: go(openInfo) }),
        row({ label: 'Reset all…', icon: 'arrow-counter-clockwise', danger: true, run: go(resetAll) }),
        row({ label: 'Keyboard shortcuts', icon: 'keyboard', run: go(openKeys) }),
        row({ label: 'Settings', icon: 'gear-six', run: go(deps.openSettings) }),
      );
    },
  });
}
