// @ts-check
// An export the page did not live to finish (it was closed, or the phone took the tab back): ui/export/runner.js keeps
// its plan in localStorage until it ends; the Export screen offers to carry on from it, and so does the Library, once
// a visit (the old Library's "The export of … did not finish · tap here to carry on"). Small on purpose: the Library
// reads it without loading the export's modules.
import * as store from './store.js';

export const KEY = 'th.editor.export.run';
/** @typedef {{ photos: string[], recipes: string[], best: boolean, tta: 1 | 4, done: string[], at: number, total: number }} Kept */
/** The plan left, if any of its photos are still here (`store` loaded); null when there is none. @returns {Kept | null} */
export function leftOff() {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!k || !Array.isArray(k.photos) || !k.photos.length) return null;
    const here = new Set(store.photos().map((p) => p.id)), photos = k.photos.filter((/** @type {string} */ id) => here.has(id));
    return photos.length ? { ...k, photos, done: Array.isArray(k.done) ? k.done : [], total: Number(k.total) || 0 } : null;
  } catch { return null; }
}
/** Lets the plan go (Discard, or the export ended). */
export const forget = () => { try { localStorage.removeItem(KEY); } catch { /* private window */ } };
