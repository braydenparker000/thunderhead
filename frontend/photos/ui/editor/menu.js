// @ts-check
// The top bar's ⋯ menu (docs/design/EDITOR-ARCHITECTURE.md §4.4) and the sheets it opens: History (each change by name,
// a tap goes to that state), Snapshots (named states: today's versions), Variants, Copy settings… (the group picker),
// Paste, Paste selected…, Styles (the Looks tab's), Match to…, Import XMP settings…, Save XMP sidecar (files.js), Info, Reset all (the global adjustments; layers, retouch and the
// crop only when ticked), Keyboard shortcuts, Settings. Copy and paste work on the edit document's groups
// (doc/groups.js through deps): a paste is one step, named for where it came from and what it laid.
import { h } from '../controls/h.js';
import * as deps from './deps.js';
import { pop, row, pickGroups } from './pop.js';
import { openInfo } from './info.js';
import { openMatch, importXmp, saveXmp } from './files.js';

/** What was copied: a part of an Edit, its groups and the photo's name. Kept for this visit (and this tab). */
let clip = /** @type {null | { part: any, groups: string[], from: string }} */ (null);
const GROUPS = () => deps.GROUPS.filter((g) => g.id !== 'process');
const names = (/** @type {string[]} */ ids) => ids.map((id) => deps.GROUPS.find((g) => g.id === id)?.label || id).join(', ');
const CHOSEN = 't2.copy.groups';
const chosen = () => { try { return JSON.parse(localStorage.getItem(CHOSEN) || 'null') || deps.DEFAULT_GROUPS; } catch { return deps.DEFAULT_GROUPS; } };

/** Copies the open edit's groups (asking which when `ask`). @param {boolean} ask */
export async function copy(ask) {
  const e = deps.doc().edit();
  if (!e) return;
  const groups = ask ? await pickGroups({ title: 'Copy settings', groups: GROUPS(), chosen: chosen(), action: 'Copy' }) : chosen();
  if (!groups?.length) return;
  try { localStorage.setItem(CHOSEN, JSON.stringify(groups)); } catch { /* not kept */ }
  clip = { part: deps.groups.pick(e, groups), groups, from: deps.photo()?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'a photo' };
  deps.say(`Copied ${names(groups)}`);
}
/** Lays what was copied on the open photo, all of it or the groups ticked: one step. @param {boolean} ask */
export async function paste(ask) {
  const e = deps.doc().edit();
  if (!clip || !e) { deps.say('Nothing copied yet'); return; }
  const groups = ask ? await pickGroups({ title: 'Paste selected', groups: GROUPS().filter((g) => clip?.groups.includes(g.id)), chosen: clip.groups, action: 'Paste' }) : clip.groups;
  if (!groups?.length) return;
  deps.doc().replace(deps.groups.lay(e, clip.part, groups, { whole: true }), `Pasted from ${clip.from} (${names(groups)})`);
  deps.say(`Pasted ${names(groups)}`);
}

/** Reset all (the orchestrator's ruling, wave 1): the global adjustments; layers, retouch and the crop only when ticked. */
export async function resetAll() {
  const e = deps.doc().edit();
  if (!e) return;
  const global = deps.GROUPS.filter((g) => g.all && g.id !== 'process').map((g) => g.id);
  const got = await pickGroups({ title: 'Reset all', groups: [{ id: 'global', label: 'Every global adjustment' }, { id: 'layers', label: 'Also the layers' }, { id: 'retouch', label: 'Also the retouch spots' }, { id: 'geometry', label: 'Also the crop and rotation' }],
    chosen: ['global'], action: 'Reset', disabled: ['global'] });
  if (!got) return;
  const groups = [...global, ...got.filter((g) => g !== 'global')];
  const paths = deps.CONTROLS.filter((c) => c.type === 'range' && groups.includes(deps.GROUPS.find((g) => g.paths.some((p) => c.path === p || c.path.startsWith(`${p}.`)))?.id || '')).map((c) => c.path);
  const extra = [...(groups.includes('light') ? ['curves'] : []), 'wb.mode'];
  deps.doc().reset([...paths, ...extra], 'Reset all');
  if (got.length > 1) {
    const now = deps.doc().edit(), empty = /** @type {any} */ ({ layers: [], retouch: [], geometry: { quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: null, aspect: 'Original', portrait: false } });
    if (now) deps.doc().replace(deps.groups.lay(now, empty, got.filter((g) => g !== 'global'), { whole: true }), 'Reset all (with layers, spots, crop)');
  }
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

/** Snapshots: named states of this photo (today's versions): keep the edit as it is, or put one back on. */
export function openSnapshots() {
  pop({
    title: 'Snapshots',
    body: (el, close) => {
      const draw = () => {
        el.replaceChildren(row({ label: 'Keep this state', line: 'A snapshot to come back to', icon: 'camera', run: () => { deps.doc().snapshot(''); deps.say('Snapshot kept'); draw(); } }));
        for (const s of deps.doc().snapshots()) el.append(row({ label: s.name, run: () => { deps.doc().applySnapshot(s.id); close(); } }));
      };
      draw();
    },
  });
}
/** Variants (virtual copies). Until the document is written (wave 2), a photo has its one edit. */
export function openVariants() {
  pop({
    title: 'Variants',
    body: (el) => {
      for (const v of deps.doc().variants()) el.append(row({ label: v.name, on: v.current, run: () => deps.doc().switchVariant(v.id) }));
      el.append(h('p', { class: 't2-note' }, 'More variants of a photo come with the edit document’s storage. Snapshots keep named states meanwhile.'));
    },
  });
}

const KEYS = [['Ctrl Z / Ctrl Shift Z', 'Undo / redo'], ['1 – 9', 'Tools'], ['\\', 'Before / after'], ['Z or Space', '100 % / fit'], ['H', 'Histogram'], ['Ctrl C / Ctrl V', 'Copy / paste settings'], ['Ctrl Shift V', 'Paste selected'], ['Ctrl Shift E', 'Export'], ['← →  on a slider', 'Step (Shift ×10, Alt fine)'], ['Delete on a slider', 'Reset it'], ['Esc / G', 'Back']];
export function openKeys() {
  pop({ title: 'Keyboard shortcuts', body: (el) => el.append(h('dl', { class: 't2-keys' }, ...KEYS.flatMap(([k, v]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, v)]))) });
}

/** The menu itself. @param {{ histogram: () => void, narrow: boolean }} o */
export function openMenu(o) {
  pop({
    title: 'Photo',
    body: (el, close) => {
      const go = (/** @type {() => void} */ f) => () => { close(); f(); };
      el.append(
        ...(o.narrow ? [row({ label: 'Histogram', icon: 'chart-bar', run: go(o.histogram) })] : []),
        row({ label: 'History', icon: 'clock-counter-clockwise', run: go(openHistory) }),
        row({ label: 'Snapshots', icon: 'camera', run: go(openSnapshots) }),
        row({ label: 'Variants', icon: 'squares-four', run: go(openVariants) }),
        row({ label: 'Copy settings…', icon: 'copy', run: go(() => copy(true)) }),
        row({ label: 'Paste', line: clip ? `${clip.from}: ${names(clip.groups)}` : 'Nothing copied yet', icon: 'clipboard-text', run: go(() => paste(false)) }),
        row({ label: 'Paste selected…', icon: 'clipboard-text', run: go(() => paste(true)) }),
        row({ label: 'Styles', line: 'In the Looks tab', icon: 'film-strip', run: go(() => document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'looks' }))) }),
        row({ label: 'Match to…', line: 'Another photo’s white balance and exposure', icon: 'arrows-left-right', run: go(openMatch) }),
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
