// @ts-check
// The editor test page (docs/design/EDITOR.md). Fits the design frame to the screen the way the app
// will: full width, and the photo area gives up whatever height the phone lacks (--cut, used by the
// boards' photo and plate positions), so the camera plate ends at the bottom of the screen.
// /lab/editor/ plays the screens as one app: Library first, EDIT › into the editor, the dial in the corner
// changes tool (boards/ToolDial.js), Export from the header, back arrows and the phone's back gesture go back.
// /lab/editor/screens/ keeps each screen on its own page. The app is wired to the engine (app/session.js):
// imported RAFs live on the phone (app/store.js) and open, developed, in Edit. Culling's EDIT › opens the photo on
// screen itself (boards/LibraryPlate.js); the header's Undo says what it took back (app/told.js).
import { prefOn } from '/th/pref.js';
import { mount, preload } from './dc.js';
import { init } from './app/store.js';
import { open as openPhoto, pickWhite, saveNow } from './app/session.js';
import { undo } from './app/told.js';
import { warm } from './app/decoder.js';
import { isolate } from '/lab/engine/isolate.js';
import { fresh } from '/lab/engine/fresh.js';
import { HOME } from './app/where.js';

// The new frame (docs/design/EDITOR-ARCHITECTURE.md §3, §4.1) is the app since the switch-over (2026-12-02). The old
// layout stays for one release: ?shell=1 for this visit, or Settings › Interface › Layout › Classic kept on this phone
// (app/settings.js mirrors it to localStorage as '1', so it is known before anything is drawn).
const asked0 = new URLSearchParams(location.search);
const shell2 = document.body.dataset.board === 'App' && (asked0.get('shell') === '2' || (asked0.get('shell') !== '1' && (() => { try { return localStorage.getItem('th.editor.shell') !== '1'; } catch { return true; } })()));
if (shell2) document.documentElement.dataset.shell = '2';
const frame = /** @type {HTMLElement} */ (document.getElementById('frame') || document.getElementById('stage'));
const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
const fit = () => {
  // the layout's size: a page the browser has magnified is not a smaller screen (the app's own zoom is the photo's)
  const m = window.visualViewport?.scale || 1, vw = (window.visualViewport?.width || innerWidth) * m, vh = (window.visualViewport?.height || innerHeight) * m;
  const s = vw / 412, cut = Math.max(0, Math.min(260, 915 - vh / s));
  frame.style.setProperty('--cut', `${cut}px`);
  frame.style.height = `${915 - cut}px`;
  frame.style.transform = `translateY(${Math.max(0, (vh - (915 - cut) * s) / 2)}px) scale(${s})`;
};
if (!shell2) {   // with the new frame the board is fitted into its screen's slot instead (ui/shell/legacy.js)
  addEventListener('resize', fit);
  window.visualViewport?.addEventListener('resize', fit);
  fit();
}

const board = document.body.dataset.board || 'EditPlate';
if (board !== 'App') mount(stage, board);
else {
  // the app decodes RAFs on every core once the page is cross-origin isolated (the screens pages don't decode)
  isolate(HOME);
  // Every board is loaded before the first is drawn, in the order index.html carried their templates until each
  // board registered its own (dc.js `register`, wave 0): what each module does as it loads happens as it did.
  preload(['EditPlate', 'CurveOverlay', 'DialPlate', 'GradeWheel', 'Strip', 'Row', 'Barrel', 'ToolDial', 'CropPlate', 'MaskPlate', 'LooksPlate', 'LibraryPlate', 'ExportPlate', 'ViewTools', 'HealPlate']);
  const BOARDS = /** @type {Record<string, string>} */ ({ Library: 'LibraryPlate', Edit: 'EditPlate', Crop: 'CropPlate', Masks: 'MaskPlate', Looks: 'LooksPlate', Heal: 'HealPlate', Versions: 'ViewTools', Export: 'ExportPlate' });
  let current = '';
  /** Shows a board on the stage; resolves once it is drawn. @param {string} name */
  const show = (name) => {
    current = name;
    pickWhite(false);   // the eyedropper's ask is the Edit board's: it goes with it
    frame.dataset.board = name; document.dispatchEvent(new CustomEvent('editor:board', { detail: name }));
    stage.replaceChildren();
    if (!shell2) { stage.classList.remove('enter'); void stage.offsetWidth; stage.classList.add('enter'); }   // (the new frame moves through ui/motion instead)
    return mount(stage, BOARDS[name]);
  };
  /** With the new frame: the router and the shell (ui/shell/start.js); without: the boards' own navigation, as it was. */
  const nav = shell2 ? import('./ui/shell/start.js').then((m) => m.start({ frame, stage, show, now: () => current, open: openPhoto })) : null;
  const atLibrary = () => (shell2 ? current === 'Library' : history.state?.name === 'Library');
  if (!shell2) {
    mount(/** @type {HTMLElement} */ (document.getElementById('tooldial')), 'ToolDial');   // the tool dial, the app's own: it hears which board shows and asks for another with editor:open
    const go = (/** @type {string} */ name) => { if (!BOARDS[name] || name === current) return; history.pushState({ name }, ''); show(name); };
    addEventListener('popstate', (e) => show(e.state?.name || 'Library'));
    document.addEventListener('editor:open', (e) => go(/** @type {CustomEvent} */ (e).detail || 'Edit'));
    // The boards' own navigation buttons, taken over by the app (the boards stay exactly as designed).
    stage.addEventListener('click', (e) => {
      const b = /** @type {HTMLElement} */ (e.target).closest('button,[role=button]');
      if (!b) return;
      const label = b.getAttribute('aria-label') || '', text = (b.textContent || '').trim();
      let to = '';
      if (label === 'Undo') { if (!b.closest('.ly-bar')) undo(); return; }   // (the Layers tabs' bar has its own Undo: one document, one step back)
      if (label === 'Back to Photos' || label === 'Back to Library') to = 'Library';
      else if (label === 'Show histogram') to = 'Versions';   // the View board holds the histogram and its clipping
      else if (label === 'Back to the editor') to = 'Edit';
      else if (text === 'Export' && b.closest('header')) to = 'Export';
      if (!to) return;
      e.stopPropagation(); e.preventDefault();
      go(to);
    }, true);
  }
  addEventListener('contextmenu', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('input, textarea')) e.preventDefault(); });   // a long press is the app's own (hold to compare), not the browser's menu
  // `?open=<a photo's id>` opens that photo in Edit at once (a reload keeps it: isolate.js). Otherwise the Library.
  const asked = new URLSearchParams(location.search), wanted = asked.get('open');
  if (!shell2) history.replaceState({ name: wanted ? 'Edit' : 'Library', first: Boolean(wanted) }, ''); // the address keeps its ask, so a reload (isolate.js) opens the same photo
  // the Library shows the photos on this phone, so read them first (none yet: the design's sample roll)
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
    if (nav) { void nav.then((n) => n.ready(all || [])); return; }   // the router shows what the address asks (a deep link included)
    if (wanted && all?.some((p) => p.id === wanted)) { openPhoto(wanted); show('Edit'); } else show('Library');
  });
  // Once for each release: the known photo developed on this phone's own graphics chip and held against the
  // reference (engine/checked.js), a while after the Library shows and only if it is still what shows.
  setTimeout(() => { if (atLibrary()) import('/lab/engine/checked.js').then((m) => m.onceForBuild()).catch((e) => console.warn('the picture check:', e)); }, 12_000);
}
