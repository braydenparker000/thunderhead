// @ts-check
// Which pipeline draws (docs/design/EDITOR-ARCHITECTURE.md §9.1): `render.pipeline`, 'graph' by default, 'classic' the
// escape hatch kept one release (full.js, proxy-hq.js). Read from the editor's settings where the page has them; the
// engine does not import the editor (§9), so the reader is fetched lazily by its absolute path, or given (`readWith`).
let reader = /** @type {(() => unknown) | null} */ (null);
/** Gives the reader (tests, or the editor at start). @param {() => unknown} f */
export const readWith = (f) => { reader = f; };
/** 'graph' or 'classic'. @returns {Promise<'graph' | 'classic'>} */
export async function pipeline() {
  try {
    if (!reader) { const s = await import(/* @vite-ignore */ '/lab/editor/app/settings.js'); reader = () => s.setting('render.pipeline'); }
    return reader() === 'classic' ? 'classic' : 'graph';
  } catch { return 'graph'; }   // (no such setting yet, or no editor on this page)
}
