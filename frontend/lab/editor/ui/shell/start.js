// @ts-check
// The new frame, switched on (?shell=2, or Settings › Interface › Layout): the router on this page, the screen host,
// the old boards in the new chrome where no new screen exists yet (legacy.js), Settings, and the keys of §4.5. boot.js
// imports this only with the switch on; without it nothing here loads.
import { start as startRouter, current, go, replace, TABS } from '../../app/router.js';
import { ready as settingsReady } from '../../app/settings.js';
import { undo, redo } from '../../app/told.js';
import { frame as makeFrame, showFirst } from './host.js';
import { legacyScreens } from './legacy.js';
import { registerSettings } from '../settings/screen.js';
import { toast } from './dom.js';
import { on } from '../../app/bus.js';

/** The packages' screen modules, each registering itself with the router as it loads (§7.2). */
const REAL = ['../library/index.js', '../editor/screen.js', '../export/index.js'];   // (the editor screen mounts the viewer, ui/viewer/viewer.js, itself; Layers, Retouch and Crop are its tabs)

/** @param {{ frame: HTMLElement, stage: HTMLElement, show: (board: string) => Promise<void>, now: () => string, open: (id: string) => Promise<void> }} o */
export function start(o) {
  document.body.classList.add('ed-new');
  makeFrame(document.body);
  legacyScreens({ frame: o.frame, stage: o.stage, board: o.show, now: o.now });
  registerSettings();
  // a photo opened from the new Library (WP9 emits library:open, and names its tile to ui/motion/route.js)
  on('library:open', ({ id }) => { void o.open(id); const r = current(); go({ screen: 'editor', photo: id, tool: r.screen === 'editor' ? r.tool : 'light', mode: 'edit' }); });
  // The packages' real screens replace the stubs and the old boards as they land: each registers itself under its
  // name when its module loads (?real=0 keeps the old boards, to compare). A module not there yet changes nothing.
  if (new URLSearchParams(location.search).get('real') !== '0') for (const m of REAL) import(m).catch(() => {});
  const first = startRouter();
  showFirst(first);
  addEventListener('keydown', keys);
  return {
    /** The photos on this phone are known: a deep link opens its photo, or lands on the Library when it is not here
     * (§3.6). @param {{ id: string }[]} all */
    async ready(all) {
      await settingsReady;
      const r = current();
      if (r.screen !== 'editor' && !(r.screen === 'export' && Array.isArray(r.photos))) return;
      const id = r.screen === 'editor' ? r.photo : /** @type {string[]} */ (r.photos)[0];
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
  if (r.screen !== 'editor' || r.mode !== 'edit' || document.querySelector('.ed-layer')) { if (!mod && k === 'g' && r.screen !== 'library') { e.preventDefault(); go({ screen: 'library' }); } return; }
  if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.shiftKey && k === 'e') { e.preventDefault(); go({ screen: 'export', photos: 'open', from: 'editor' }); return; }
  if (mod) return;
  if (/^[1-9]$/.test(e.key)) { e.preventDefault(); replace({ tool: TABS[Number(e.key) - 1] }); return; }
  if (k === 'y') { e.preventDefault(); go({ ...r, mode: 'compare', compare: { a: { kind: 'original', id: 'original' }, b: { kind: 'variant', id: r.variant || 'current' }, layout: 'split-v' } }); return; }
  if (k === 'g') { e.preventDefault(); go({ screen: 'library' }); }
}
