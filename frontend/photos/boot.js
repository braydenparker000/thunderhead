// @ts-check
// The editor's page (docs/design/EDITOR-ARCHITECTURE.md §3, §4.1): one document, one router (app/router.js), the
// screens the shell hosts (ui/shell/start.js: the Library, the editor, Export, Settings). The app is wired to the
// engine (app/session.js): imported RAFs live on the phone (app/store.js) and open, developed, in the editor.
import { prefOn } from '/th/pref.js';
import { init } from './app/store.js';
import { open as openPhoto, saveNow } from './app/session.js';
import { warm } from './app/decoder.js';
import { isolate } from '/lab/engine/isolate.js';
import { fresh } from '/lab/engine/fresh.js';
import { HOME } from './app/where.js';
import { start } from './ui/shell/start.js';
import { current } from './app/router.js';

// the app decodes RAFs on every core once the page is cross-origin isolated
isolate(HOME);
const nav = start({ open: openPhoto });
const atLibrary = () => current().screen === 'library';
addEventListener('contextmenu', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('input, textarea')) e.preventDefault(); });   // a long press is the app's own (hold to compare), not the browser's menu
// Kept for use with no signal: with one, the service worker fetches what this release's editor is made of, once
// (sw.js `keepEditor`: only the files that changed since the release before), unless the owner turned that off
// (Settings > Photos > Editor) or the phone is saving data.
if (navigator.onLine !== false && prefOn('photos.offline', true) && !(/** @type {any} */ (navigator).connection?.saveData)) navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: 'keepEditor' }), () => {});
// A new release is taken when the editor opens, not when the shell next finds a moment (lab/engine/fresh.js): at
// once if it was already waiting (the address keeps its ask, so the same photo opens), else when the Library shows.
const began = Date.now();
fresh({ rest: () => atLibrary() || Date.now() - began < 1500 });
// Android may take a tab in the background without a word: the edit is written the moment the page is hidden,
// not left to the timer that follows a change (session.js `save`).
const keepNow = () => { saveNow().catch((e) => console.warn('edit not saved on leaving', e)); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keepNow(); });
addEventListener('pagehide', keepNow);
init().catch((e) => console.warn('photos:', e)).then((all) => {
  if (all?.length) warm();   // the decoder starts while the Library is looked at (decoder.js)
  // the legacy edit records this phone still has, made documents in the background, 20 at a time, when the page is idle (doc/store.js)
  if (all?.length) setTimeout(() => { void Promise.all([import('./app/doc/store.js'), import('./app/pace.js')]).then(([d, p]) => d.migrateAll({ pause: () => new Promise((r) => { p.idle(() => r(undefined)); }) })).catch((e) => console.warn('edits not migrated', e)); }, 4000);
  void nav.ready(all || []);   // the router shows what the address asks (a deep link included)
});
// Once for each release: the known photo developed on this phone's own graphics chip and held against the
// reference (engine/checked.js), a while after the Library shows and only if it is still what shows.
setTimeout(() => { if (atLibrary()) import('/lab/engine/checked.js').then((m) => m.onceForBuild()).catch((e) => console.warn('the picture check:', e)); }, 12_000);
