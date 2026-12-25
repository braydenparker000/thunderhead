// What the site needs at deploy but the repository doesn't hold: config.js (API address, build,
// commit, repository address) and the API host in the CSP's connect-src of the shell and the
// sign-in pages (SECURITY.md §4.1). Used by stage.mjs for real and by serve.mjs for the tests.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export { lookBudgets, lookTag, stageLook, TAGGED, themeJs } from './look-config.mjs';

const UI = fileURLToPath(new URL('../frontend/ui/', import.meta.url));
const SHELL = readFileSync(`${UI}csp.txt`, 'utf8').trim();
const SIGNIN = readFileSync(`${UI}csp-signin.txt`, 'utf8').trim();

/** App routes without a page of their own: each gets a copy of the shell (storage hosting has no
 * SPA fallback). An existing page (e.g. astra/) is never overwritten. */
export const APP_ROUTES = ['music', 'guitar', 'podcasts', 'media', 'settings', 'settings/password', 'settings/agents', 'settings/devices', 'settings/memory', 'settings/photos', 'settings/workshop', 'share'];

/** The content type of every file kind the site may hold. stage.mjs refuses any other kind, and
 * deploy.sh uploads each kind with exactly this type, so nothing depends on the uploader guessing
 * (a guessed gzip content-encoding would break the player's own decompression of `.json.gz`). */
export const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  // a network's passes and weights (lab/engine/nets/): read by the engine with fetch
  '.wgsl': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream',
  // (2026-12-02) the AI mask networks (the model store, /seg-models/: scripts/deploy-models.sh uploads them with these): read by the worker with fetch
  '.onnx': 'application/octet-stream', '.tflite': 'application/octet-stream',
  // (2026-12-02) a best-quality network's external weights (seg/best.js: SAM 2.1's `<graph>.onnx_data`)
  '.onnx_data': 'application/octet-stream',
};

/** The API's origin, checked: https only (plain http only for a local test host). */
export function apiOrigin(raw) {
  if (!raw) return '';
  const u = new URL(raw);
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error(`API address must be https: ${raw}`);
  return u.origin;
}

/** A preview build's branch name, as shown on its label: letters, digits and `._/-`, at most 80. */
export function previewName(raw) {
  if (!raw) return '';
  if (!/^[A-Za-z0-9._/-]{1,80}$/.test(raw)) throw new Error(`not a branch name: ${JSON.stringify(raw)}`);
  return raw;
}

/** @param {{ api?: string, build?: number, commit?: string, repo_url?: string, preview?: string }} c */
export function configJs({ api = '', build = 0, commit = 'dev', repo_url = '', preview = '' } = {}) {
  const value = { api: apiOrigin(api), build, commit, repo_url, ...(preview ? { preview: previewName(preview) } : {}) };
  return `// Written by scripts/stage.mjs at deploy. Public values only.\nexport const CONFIG = ${JSON.stringify(value)};\n`;
}

/** Ported pages whose data has moved to the new Worker and that call it themselves (SECURITY.md
 * §4.4 rule 4): their CSP's connect-src gains the API host at stage time. Music's library moved
 * through its own service worker; its page calls the API only to report an error and to send its
 * playback log (th/music/report.js), and My Media's only to report an error. Astra's page (and its
 * lab) asks the API for a film's address with the owner's session (astra/src/addons/worker-api.js);
 * its CSP already allows any https: host, and names the API's own host too, as the rule asks.
 * Podcasts' page already allows any https: host. */
export const MOVED_PAGES = ['guitar/index.html', 'music/index.html', 'media/index.html', 'astra/index.html', 'astra/lab/index.html'];

/** New apps with a page of their own (Study, P7): their CSP's connect-src names the API host too,
 * after 'self' (no live socket). */
export const OWN_PAGES = ['study/index.html', 'lab/selftest/index.html'];   // the phone's self-test sends its report to the Worker (docs/engineering/TRUTH.md)

/** Adds the API host to the CSP of the shell and sign-in pages, and of a moved ported page or a new
 * app's own page (by its path); other pages are left alone. */
export function withApi(html, api, path = '') {
  const origin = apiOrigin(api);
  if (!origin) return html;
  return html.replace(/(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")/, (m, a, csp, b) => {
    if (OWN_PAGES.includes(path)) return a + csp.replace("connect-src 'self'", `connect-src 'self' ${origin}`) + b;
    if (MOVED_PAGES.includes(path) && csp.includes("connect-src 'self' "))
      return a + csp.replace("connect-src 'self' ", `connect-src 'self' ${origin} `) + b;
    // The shell also opens the live socket (wss://, API.md §12) to the same host.
    if (csp === SHELL)
      return a + csp.replace("connect-src 'self'", `connect-src 'self' ${origin} ${origin.replace(/^https:/, 'wss:')}`) + b;
    if (csp === SIGNIN) return a + csp.replace("connect-src 'none'", `connect-src ${origin}`) + b;
    return m;
  });
}

/** Ported app folders (P1b) and the old shared files: outside the shell's precache, and the shell
 * worker never intercepts them (ARCHITECTURE.md §8.1). Keep in step with PORTED in frontend/sw.js. */
export const PORTED = ['music', 'guitar', 'podcasts', 'astra', 'media', 'assets'];

/** sw.js with its build number (the cache it fills is th-<build>). */
export function swJs(source, build) {
  const next = source.replace(/^const BUILD = \d+;$/m, `const BUILD = ${build};`);
  if (next === source && !/^const BUILD = \d+;$/m.test(source)) throw new Error('sw.js has no "const BUILD = <n>;" line');
  return next;
}

/** The editor's lab/engine/build.js with the release it is part of (a commit's first letters; a test's number). */
export function labBuildJs(source, build) {
  const next = source.replace(/^export const BUILD = '[^']*';$/m, `export const BUILD = '${String(build).replace(/[^0-9a-z.-]/gi, '')}';`);
  if (next === source && !/^export const BUILD = '[^']*';$/m.test(source)) throw new Error("lab/engine/build.js has no \"export const BUILD = '…';\" line");
  return next;
}

/** Whether a staged file belongs in /precache.json: everything the shell and its pages use, but not
 * vendor/ (its own cache), the route stubs (copies of index.html), the ported folders, the worker
 * scripts themselves, or text files no page loads. */
export function precached(path) {
  if (keptLab(path)) return false; // The editor (photos/) is kept after it has been opened, not precached.
  if (path.startsWith('lab/')) return false; // Tuning labs load only when requested, never for offline boot.
  if (segModel(path)) return false; // (2026-12-02) the AI networks (1.4 GB, the model store's local copy too): fetched only when asked for
  const top = path.split('/')[0];
  // (2026-11-20) look/, Ink and Lamp: off unless chosen, and kept for good once loaded (sw.js), as vendor/ is.
  if (top === 'vendor' || top === 'look' || PORTED.includes(top)) return false;
  if (path.startsWith('worlds/menu/')) return false; // (2026-12-25) the plus's menu: fetched as the book opens, kept beside the room's own files (worlds/cloud.js)
  if (APP_ROUTES.some((r) => path === `${r}/index.html`)) return false;
  if (['sw.js', 'sw-kill.js', 'precache.json'].includes(path)) return false;
  return !path.endsWith('.txt');
}

/** The new editor's own files (photos/ and the engine it loads, lab/engine/): left out of the precache (13 MB
 * at every release would be dear), kept instead once the editor has been opened, for use with no signal
 * (sw.js `keepEditor`). */
export const keptLab = (path) => path.startsWith('photos/') || (path.startsWith('lab/engine/') && !/^lab\/engine\/nets\/[^/]+\/(?:pure_|xd_)?f32\//.test(path));   // a network's copy for a GPU without half floats is fetched when one asks: a phone has them
// (2026-12-02) Less the AI mask networks: fetched only when a mask needs one, after the owner agrees, and kept in their own
// cache (engine/seg/files.js), so never in a release's list. They are served from the model store (/seg-models/,
// scripts/deploy-models.sh) and stage.mjs leaves their local copies out of the release; this keeps them out regardless.
export const segModel = (path) => path.startsWith('lab/engine/seg/models/') || path.startsWith('seg-models/');
/** /lab/offline.json: those files with their sizes and hashes, so a later release fetches only what changed.
 * @param {number} build @param {{ path: string, size: number, hash: string }[]} list */
export function labJson(build, list) {
  return `${JSON.stringify({ build, files: list.filter((f) => keptLab(f.path) && !segModel(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1)) })}\n`;
}

/** /precache.json: the release's files with their sizes and hashes, so a later release copies the unchanged ones
 * from the release before's cache and fetches only what changed (sw.js `install`).
 * @param {number} build @param {{ path: string, size: number, hash: string }[]} list */
export function precacheJson(build, list) {
  const files = list.filter((f) => precached(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  return `${JSON.stringify({ build, files })}\n`;
}
