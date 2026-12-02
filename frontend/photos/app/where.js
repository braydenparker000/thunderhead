// @ts-check
// Where the editor lives (docs/design/EDITOR-ARCHITECTURE.md §3.7, §3.8). The editor's own base path is this one
// constant: the move from /lab/editor/ to /photos/ (§3.8 step 1) changes `HOME` here and nothing else in the
// editor's modules. The engine it loads stays at /lab/engine/ (imported by that absolute path everywhere).

/** The editor's own base path: its page, and the folder its modules, styles and assets are served from. */
export const HOME = '/lab/editor/';
/** The engine's base path (every editor → engine import is absolute, so the editor's folder can move). */
export const ENGINE = '/lab/engine/';
/** Thunderhead home, the shell (§3.7: the Library's back arrow returns there). */
export const SHELL = '/';

/** A path inside the editor's folder, e.g. `at('assets/plate.webp')` → `/lab/editor/assets/plate.webp`.
 * @param {string} [path] relative to the editor's folder, no leading slash */
export const at = (path = '') => HOME + path.replace(/^\/+/, '');
/** Whether an address (a pathname, or a whole URL of this origin) is in the editor's folder. @param {string} path */
export const inside = (path) => (path.startsWith('/') ? path : new URL(path, location.origin).pathname).startsWith(HOME);
