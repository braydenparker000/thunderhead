// @ts-check
// The editor's frame (docs/design/EDITOR-ARCHITECTURE.md §3, §4): the router on this page, the screen host, the
// packages' screens (the Library, the editor, Export), Settings, and the keys of §4.5. boot.js starts it.
import { start as startRouter, current, go, replace, TABS } from '../../app/router.js';
import { ready as settingsReady } from '../../app/settings.js';
import { undo, redo } from '../../app/told.js';
import { frame as makeFrame, showFirst } from './host.js';
import { registerSettings } from '../settings/screen.js';
import { toast } from './dom.js';
import { on } from '../../app/bus.js';

/** The packages' screen modules, each registering itself with the router as it loads (§7.2). */
const REAL = ['../library/index.js', '../editor/screen.js', '../export/index.js'];   // (the editor screen mounts the viewer, ui/viewer/viewer.js, itself; Layers, Retouch and Crop are its tabs)

/** @param {{ open: (id: string) => Promise<void> }} o */
export function start(o) {
  makeFrame(document.body);
  registerSettings();
  // a photo opened from the new Library (WP9 emits library:open, and names its tile to ui/motion/route.js)
  on('library:open', ({ id }) => { void o.open(id); const r = current(); go({ screen: 'editor', photo: id, tool: r.screen === 'editor' ? r.tool : 'light', mode: 'edit' }); });
  // The packages' screens replace the host's stubs: each registers itself under its name when its module loads.
  for (const m of REAL) import(m).catch((e) => console.error('screen not loaded', m, e));
  const first = startRouter();
  showFirst(first);
  addEventListener('keydown', keys);
  return {
    /** The photos on this phone are known: a deep link opens its photo, or lands on the Library when it is not here
     * (§3.6). @param {{ id: string }[]} all */
    async ready(all) {
      if (first.screen !== 'editor' && !(first.screen === 'export' && Array.isArray(first.photos))) return;
      const firstId = first.screen === 'editor' ? first.photo : /** @type {string[]} */ (first.photos)[0];
      await settingsReady;
      const r = current();
      const id = r.screen === 'editor' ? r.photo : r.screen === 'export' && Array.isArray(r.photos) ? r.photos[0] : '';
      if (r.screen !== first.screen || id !== firstId) return;
      if (all.some((p) => p.id === id)) { void o.open(id); return; }
      go({ screen: 'library' });
      toast('That photo is not on this phone');
    },
  };
}

/** The keys of §4.5 the shell can do today (a field keeps its own keys). @param {KeyboardEvent} e */
function keys(e) {
  const t = /** @type {HTMLElement} */ (e.target);
  if (e.defaultPrevented || t.closest?.('input, textarea, select, [contenteditable]') || e.altKey) return;
  const r = current(), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (document.querySelector('.ed-layer, .t2-pop, .ly-pop, .vw-menu')) return;
  if (r.screen !== 'editor' || r.mode !== 'edit') { if (!mod && k === 'g' && r.screen !== 'library') { e.preventDefault(); go({ screen: 'library' }); } return; }
  if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.shiftKey && k === 'e') { e.preventDefault(); go({ screen: 'export', photos: 'open', from: 'editor' }); return; }
  if (mod) return;
  if (/^[1-9]$/.test(e.key)) { e.preventDefault(); replace({ tool: TABS[Number(e.key) - 1] }); return; }
  if (k === 'y') { e.preventDefault(); go({ ...r, mode: 'compare', compare: { a: { kind: 'original', id: 'original' }, b: { kind: 'variant', id: r.variant || 'current' }, layout: 'split-v' } }); return; }
  if (k === 'g') { e.preventDefault(); go({ screen: 'library' }); }
}
