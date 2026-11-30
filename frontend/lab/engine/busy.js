// @ts-check
// Whether the page is busy being touched: a finger down, or a control still running on after it. A page that uses the
// engine says so here (the editor: app/pace.js for its fingers, app/session.js for the tone dial running on), and the
// engine's long GPU work reads it without knowing who said it (net-pace.js: the network lets a frame through after
// every submission while it is so). Nothing is said by default, so a page or a thread that never says is never busy.

const said = /** @type {Set<() => boolean>} */ (new Set());
/** `f` says, whenever asked, whether the page is busy now. Returns the way to stop it saying. @param {() => boolean} f */
export function sayBusy(f) { said.add(f); return () => { said.delete(f); }; }
/** Whether anything that says is busy now (one that throws says no). */
export const busy = () => { for (const f of said) { try { if (f()) return true; } catch { /* not busy, for it */ } } return false; };
