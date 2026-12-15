// Boot: load the reference model, resolve the device configuration, compose
// the skin theme, inflate the main scene layout and start the frame loop.
import {mark} from './ui/startup.js';
import {Resources} from './res/resources.js';
import {makeConfig} from './res/qualifiers.js';
import {Context} from './context.js';
import {Inflater, unknownClasses} from './view/inflater.js';
import {FastLayout} from './view/fast-layout.js';
import {parseSkins, composeTheme} from './skin.js';
import {loadFonts} from './fonts.js';
import {Player, songTag} from './player/player.js';
import {installInput} from './input.js';
import {Library} from './library/library.js';
import {signInChecked} from './library/r2.js';
import {Settings, loadStoredSettings, runtimeSettings, prefDefaults} from './settings/settings.js';
import {DSP} from './dsp/dsp.js';
import {PlaybackLog} from './player/playback-log.js';
import {installReportLog} from './player/report-log.js';
import {installFeelLog} from './ui/feel-log.js';
import {ScrollLog} from './ui/scroll-log.js';
import {LayoutHeight, CLOSE_MS, TALL_MS} from './ui/layout-height.js';
import {VISIBLE} from './res/values.js';
import {AudioCache, retireDefaultCopies} from './library/audio-cache.js';
import {AudioHeads} from './library/heads.js';
import {installEqPresets} from './widgets/eq-preset-ui.js';
import './widgets/basic.js';
import './view/seekbar.js';
import {installDj, installDjMode} from '/th/music/dj.js';
import './view/html-text.js';
import './widgets/topnav.js';
import './widgets/time.js';
import './widgets/waveseek.js';
import './widgets/subaa.js';
import './widgets/milk.js';
import './widgets/navbar.js';
import './widgets/eq.js';
import './widgets/eq-param.js';
import './widgets/popup.js';
import './widgets/search.js';
import './widgets/toast.js';
import './widgets/sleeptimer.js';
import './widgets/vispanel.js';
import './widgets/rating.js';
import './widgets/cast.js';
import {installHelp} from './widgets/help.js';
import {installUndoBar} from './widgets/undo-bar.js';
import {installUpNext} from './widgets/up-next.js';
import {installDownloads} from './widgets/downloads.js';
import {installMetaInfo} from './widgets/meta-info.js';
import {openLyricsDialog} from './widgets/lyrics-dialog.js';
import {installSubAAEditor} from './widgets/subaa-edit.js';
import {installScreenPrefs} from './widgets/screen.js';
import {installSession, readSession, restore} from './player/session.js';
import {Access} from './library/access.js';
import {installCategoryRestore} from './list/category-ref.js';
import {prebuildLikely} from './view/prebuild.js';
import {topViewport, visibleHeight} from './ui/viewport-top.js';
import {homeV2, CLASSIC_KEY} from './home/switch.js';
import './list/list-widget.js';
// The list's scroller and its rail (registered here: no module imports it for a name any more).
import './list/scroller.js';
import './list/selection.js';

export async function loadModel(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('model ' + resp.status);
  const stream = resp.body.pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

/**
 * Where the mini player is, for home's pull down into the island (th/island/hand.js): its box in the page's CSS
 * pixels while it shows the song loaded, on screen and free to drag (a screen with the navbar's second line, the menu
 * sheet closed, no window, menu or popup open, no screen or navbar change running); else null.
 */
export function miniBox(ctx, container) {
  const nb = ctx.navbar, top = ctx.topNav, t = ctx.player?.track;
  if (!nb || !t || nb.lines < 2 || nb.sheet || ctx.dialogs?.length || top?.modals?.length) return null;
  if (top?.scenes.running || nb.container()?.scenes.running) return null;
  const list = nb.parent?.findViewById('navbar_list');
  if (!list?.item || list.item.track !== t || !list.width || !list.height || ctx.root.findViewById('menu_placeholder')?.popup) return null;
  for (let v = list; v; v = v.parent) if (v.visibility !== VISIBLE || v.alpha <= 0) return null;
  const at = list.getLocationIn(null), r = container.getBoundingClientRect(), k = ctx.dpr;
  return {left: r.left + at.x / k, top: r.top + at.y / k, right: r.left + (at.x + list.width) / k, bottom: r.top + (at.y + list.height) / k};
}

/** Window basis: screen size in dp drives resource buckets (the app window on Android). */
export function deviceConfig() {
  const dpr = window.devicePixelRatio || 1;
  const sw = window.screen?.width || window.innerWidth;
  const sh = window.screen?.height || window.innerHeight;
  const portrait = window.innerHeight >= window.innerWidth;
  const widthDp = portrait ? Math.min(sw, sh) : Math.max(sw, sh);
  const heightDp = portrait ? Math.max(sw, sh) : Math.min(sw, sh);
  const night = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const widecg = window.matchMedia?.('(color-gamut: p3)').matches ?? false;
  const hdr = window.matchMedia?.('(dynamic-range: high)').matches ?? false;
  return {dpr, config: makeConfig({widthDp, heightDp, density: dpr, night, widecg, hdr})};
}

/** Safe-area insets and the large-viewport height, via a CSS probe element. */
function measureViewport() {
  let probe = document.getElementById('cp-probe');
  if (!probe) {
    probe = document.createElement('div');
    probe.id = 'cp-probe';
    probe.className = 'cp-probe';
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  const n = v => parseFloat(v) || 0;
  return {
    insets: {left: n(cs.paddingLeft), top: n(cs.paddingTop), right: n(cs.paddingRight), bottom: n(cs.paddingBottom)},
    largeHeight: n(cs.height) || window.innerHeight,
  };
}

/** Runtime-computed sizes the layouts refer to by id (navbar bounds). */
function installDynamicDimensions(ctx) {
  const {res, theme} = ctx;
  // Resolved once per attribute: lists read these on every scroll step.
  const known = new Map();
  const off = a => known.get(a) ?? known.set(a, res.dimensionPixelOffset('?' + a, theme) ?? 0).get(a);
  const two = () => off('navbar_marginB') + off('navbar_marginT') + off('Navbar_height') * 2 + off('NavbarList_marginBottom');
  const three = () => two() + off('NavbarSeekbar_marginTop') + off('NavbarSeekbar_marginBottom') + off('NavbarSeekbar_height');
  Object.assign(ctx.dynamicDimensions, {
    navbar_bounds_size: () => off('navbar_marginB') + off('Navbar_height'),
    navbar_bounds_2lines_size: () => (ctx.settings.navbar_seekbar ? three() : two()),
    navbar_bounds_3lines_size: three,
    Alt_TopAABounds_marginBottom_plus_8dp: () => (res.dimensionPixelOffset('@dimen/Alt_TopAABounds_marginBottom', theme) ?? 0) + Math.round(8 * ctx.dpr),
  });
}

/**
 * Follow Day/Night (follow_night_mode, SkinnableThemeManager): at night a
 * light skin (one with a darkMode pair) loads as its pair, by day a dark skin
 * (lightMode pair) as its pair. The stored skin stays the user's choice; the
 * pair only applies to this theme load. Returns the skin index to use.
 */
function followNightMode(stored, skins, night) {
  let index = +(stored.skin ?? 1);
  const skin = skins[index];
  if (stored.follow_night_mode === true || stored.follow_night_mode === 'true') {
    const pair = night ? skin?.darkMode : skin?.lightMode;
    const to = pair ? skins.findIndex(x => x.style === pair) : -1;
    if (to >= 0) index = to;
  }
  return index;
}

/** How long a pause lasts before a held day/night change may load the page again (followNightChanges). */
const THEME_HOLD_MS = 10 * 60_000;

/**
 * A system day/night change re-applies Follow Day/Night (the reference recreates the activity): the page loads
 * again in the other skin. Never under the music (2026-12-15, background play: the reload stopped the song, and
 * with it the lock-screen card the headset's buttons answer to). A change that alters no skin is let be; one that
 * does waits, while a song plays or a pause is younger than THEME_HOLD_MS, for the page to be seen with nothing to
 * resume.
 */
function followNightChanges(ctx, player, skins, using) {
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (!media?.addEventListener) return;
  let held = false, timer = 0;
  const due = () => {
    const now = loadStoredSettings();
    return (now.follow_night_mode === true || now.follow_night_mode === 'true') && followNightMode(now, skins, media.matches) !== using;
  };
  const free = () => player.state !== 1 && (!player.resumable?.() || Date.now() - player.idleSince >= THEME_HOLD_MS);
  const look = () => {
    if (!held) return;
    if (!due()) { held = false; clearInterval(timer); return; }
    if (document.hidden || !free()) return;
    held = false;
    clearInterval(timer);
    ctx.report?.('theme-reload', {by: 'theme', state: player.state});
    setTimeout(() => location.reload(), 150);   // (the report's write lands first)
  };
  media.addEventListener('change', () => {
    if (!due()) return;
    held = true;
    if (!document.hidden && free()) { look(); return; }
    ctx.report?.('theme-hold', {by: 'theme', state: player.state, hidden: document.hidden ? 1 : 0});
    clearInterval(timer);
    timer = setInterval(look, 60_000);
  });
  document.addEventListener('visibilitychange', look);
}

export async function boot() {
  const stored = loadStoredSettings();
  const settings = runtimeSettings(stored);
  mark('boot');
  // (Signed out, the page goes to sign in before anything is drawn: library/r2.js signedIn.)
  const [model] = await Promise.all([loadModel(new URL('../model/reference.json.gz', import.meta.url)), loadFonts(), signInChecked]);
  mark('model');
  installDjMode(model);
  const {dpr, config} = deviceConfig();
  const res = new Resources(model, config, {density: dpr, scaledDensity: dpr, xdpi: 160 * dpr});
  const skins = parseSkins(res);
  const skinIndex = followNightMode(stored, skins, config.night);
  const prefs = stored['skin_prefs_' + skinIndex] ?? {};
  const skin = skins[skinIndex] ?? skins[0];
  const {theme, applied} = composeTheme(res, skin, prefs, {settings});
  const ctx = new Context({res, theme, dpr});
  mark('theme');
  Object.assign(ctx.settings, settings);
  ctx.prefDefaults = prefDefaults(res);
  // The first run's time (b40.G1, set once at the first launch).
  try {
    ctx.firstRunAt = +localStorage.getItem('cp-first-run') || 0;
    if (!ctx.firstRunAt) localStorage.setItem('cp-first-run', String(ctx.firstRunAt = Date.now()));
  } catch { ctx.firstRunAt = Date.now(); }
  // The layout's height (ui/layout-height.js): with a field focused, the space above the keyboard.
  const layoutHeight = new LayoutHeight(window.innerHeight, window.innerWidth);
  /** Applies the viewport at layout height h; returns whether anything the layout uses changed. */
  const applyViewport = (h = window.innerHeight) => {
    const vp = measureViewport();
    const insets = {left: Math.round(vp.insets.left * dpr), top: Math.round(vp.insets.top * dpr), right: Math.round(vp.insets.right * dpr), bottom: Math.round(vp.insets.bottom * dpr)};
    const bar = Math.max(0, Math.round((vp.largeHeight - h) * dpr));
    // (The bars' height alone is no relayout: it follows the large viewport, which a keyboard step can move.)
    const was = ctx.windowInsets, changed = ctx.viewportWidth !== window.innerWidth || ctx.viewportHeight !== h ||
      ['left', 'top', 'right', 'bottom'].some(k => was[k] !== insets[k]);
    ctx.viewportWidth = window.innerWidth;
    ctx.viewportHeight = h;
    ctx.windowInsets = insets;
    ctx.transientBarHeight = bar;
    return changed;
  };
  applyViewport();
  installDynamicDimensions(ctx);
  const inflater = new Inflater(ctx);
  ctx.inflater = inflater;
  // Offline copies of the queue's next tracks (Cache Storage; none on an insecure origin).
  ctx.audioCache = new AudioCache();
  ctx.audioHeads = new AudioHeads();
  retireDefaultCopies(ctx.audioCache);
  const player = new Player(ctx);
  installDj(ctx, player);
  new DSP(ctx);
  new PlaybackLog(ctx);
  // Background play's events, kept on the phone and sent to the owner's storage by themselves (player/report-log.js).
  // The recorder loads once the app has started and drawn (below, after 'firstFrame'); its events wait till then.
  let started = () => {};
  installReportLog(ctx, {after: new Promise(r => { started = r; })});
  installFeelLog(ctx);
  ctx.scrollLog = new ScrollLog();
  installEqPresets(ctx);
  new Settings(ctx);
  // Window decor: a plain FastLayout filling the viewport hosts the main layout.
  const decor = new FastLayout(ctx, null);
  decor.id = 'decor';
  decor.insets = ctx.windowInsets;
  const container = document.getElementById('cp-root');
  ctx.setRoot(decor, container);
  inflater.inflate('activity_main', decor);
  mark('inflate');
  installInput(ctx, container);
  player.installMediaSession();
  const library = await new Library(ctx).open();
  mark('library');
  // The library layout (home/switch.js): v2 unless Classic library layout is on (or ?home1); the option
  // applies at once, in place (home/install.js setLayout).
  if (homeV2(ctx)) (await import('./home/install.js')).setLayout(ctx, true, {initial: true});
  ctx.bus.subscribe('bus_app', (msg, src, d) => {
    if (msg !== 'msg_app_setting_changed' || d?.key !== CLASSIC_KEY) return;
    const on = ctx.pref(CLASSIC_KEY) !== true;
    if (on !== ctx.homeV2) import('./home/install.js').then(m => m.setLayout(ctx, on));
  });
  installHelp(ctx);
  // The Undo bar (ctx.undoBar), and Up next / History from the playing song's menu.
  installUndoBar(ctx);
  installUpNext(ctx);
  installDownloads(ctx);
  installMetaInfo(ctx);
  installSubAAEditor(ctx);
  ctx.screenPrefs = installScreenPrefs(ctx);
  ctx.bus.subscribe('bus_data_cmd', (msg, src, d) => { if (msg === 'cmd_data_lyrics') openLyricsDialog(ctx, d?.track, {pluginFirst: d?.arg1 === 1}); });
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) {
    const {demoTracks} = await import('./dev/demo.js');
    player.setQueue(await demoTracks(), +(params.get('demo') || 0));
    if (params.has('playing')) player.play();
  } else {
    // First start without a snapshot: wait for the R2 index before choosing.
    if (!library.tracks.length) await library.r2Ready;
  }
  if (params.has('demo')) { /* demo queue set above */ } else if (library.tracks.length) {
    // Where the player was: the list that was playing with its order, the Queue, the song and its place (player/session.js).
    installCategoryRestore(ctx);
    const {saved, savedList} = await readSession(library);
    restore(player, library, saved, savedList);
    // The song left off: its start on the phone, so the first play starts at once.
    player.wantStartHead();
  }
  // The Thunderhead's "Open in Music" for a playlist (#pl=<id>, MUSIC.md §10.2): that playlist's tracks, at the start
  // and in a Music already open (home sets the address of its frame, 2026-12-15: no load of the page under a song).
  const openLinked = by => {
    const pl = /^#pl=([a-z0-9]{6,24})$/.exec(location.hash)?.[1];
    if (!pl) return;
    history.replaceState(null, '', location.pathname + location.search);
    const playlist = ctx.playlists?.get(pl);
    ctx.report?.('deep-link', {by, reason: playlist ? 'playlist' : 'missing', state: player.state});
    if (playlist) ctx.bus.post('bus_gui', 'cmd_nav_to_playlist', null, {playlist});
  };
  openLinked('boot');
  window.addEventListener('hashchange', () => openLinked('island'));
  // A library that arrives later (R2 index refresh) fills an empty player.
  // A refreshed index replaces the records: the player takes the new ones.
  ctx.bus.subscribe('bus_library', () => {
    if (!player.queue.length && library.tracks.length) player.setQueue(library.tracks, 0);
    else player.adoptRecords(library.byId);
  });
  // Remember the list, the song and its place (reference: resume where left off).
  installSession(ctx, player, library);
  // Signed out, or no library: Music says so, and Play is the way on (library/access.js).
  const access = new Access(ctx, player, library);
  if (!params.has('demo')) library.r2Ready.then(() => access.checkLibrary());
  // The home screen: the player, or the library with start_at_lib (the
  // app starts there and Back from the player or the EQ returns to it).
  const home = () => (ctx.pref('start_at_lib') ? 'nav_lib' : 'nav_main');
  if (home() === 'nav_lib') ctx.topNav?.navigate('nav_lib', false);
  // System back (browser history): library levels first, then back home.
  ctx.bus.subscribe('bus_gui', (m, src, d) => {
    if (m !== 'msg_nav_changed' || d.nav === home()) return;
    if (!history.state?.cpNav || (ctx.homeV2 && d.nav === 'nav_eq' && history.state.cpNav !== 'nav_eq')) history.pushState({cpNav: d.nav}, '');
  });
  window.addEventListener('popstate', () => {
    if (ctx.subAAEditor?.onPopState()) return;
    if (ctx.settingsUi?.isOpen || ctx.settingsUi?.consumeClose()) return;
    const tn = ctx.topNav, h = home();
    if (h === 'nav_lib' && tn && tn.nav !== 'nav_lib') { tn.navigate('nav_lib'); return; }
    if (ctx.listWidget?.back()) return;
    if (tn && tn.nav !== h) tn.navigate(h);
  });
  mark('restore');
  ctx.report?.('boot', {state: player.state, song: songTag(player.track), pos: player.track ? player.positionMs() : undefined, tracks: library.tracks.length,
    frames: window.parent !== window ? 1 : 0, hidden: document.hidden ? 1 : 0});
  // A system day/night change: the other skin, never under the music (followNightChanges).
  followNightChanges(ctx, player, skins, skinIndex);
  // Back from the browser's sleep: a song that plays gets its sound at once (player.js wake).
  document.addEventListener('resume', () => player.wake('resume'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) player.wake('shown'); });
  window.addEventListener('pageshow', e => { if (e.persisted) player.wake('bfcache'); });
  ctx.scheduleLayout();
  // The likely next screens are built in idle time, before any transition shows them (view/prebuild.js).
  prebuildLikely(ctx);
  // Installable app: the service worker keeps the app's files offline.
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  // The service worker stays awake while the app is in use: Chrome stops an idle one after about 30 s,
  // and waking it delays the next play or skip by up to a second. A message every 20 s keeps it, while
  // the page shows or plays (none otherwise).
  setInterval(() => {
    if (!document.hidden || player.state === 1) navigator.serviceWorker?.controller?.postMessage({type: 'ping'});
  }, 20000);
  // A resize lays out in the same frame (resize runs before the frame's paint), once per change of
  // the layout height: a step the layout height does not take costs no relayout.
  const relayout = h => {
    if (!applyViewport(h)) return;
    decor.insets = ctx.windowInsets;
    decor.forceLayoutTree();
    ctx.layoutNow();
  };
  const isField = el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  const fieldFocused = () => isField(document.activeElement);
  // With a field focused, the space above the keyboard (ui/viewport-top.js): the window keeps its
  // height at /music and in home's frame, and the visual viewport (home's, in its frame) shrinks.
  const windowSize = () => {
    const field = fieldFocused();
    return layoutHeight.next(field ? visibleHeight() : window.innerHeight, window.innerWidth, field, performance.now());
  };
  window.addEventListener('resize', () => relayout(windowSize()));
  const vvTop = topViewport(), vvResized = () => { if (fieldFocused()) relayout(windowSize()); };
  vvTop?.addEventListener('resize', vvResized);
  if (vvTop && vvTop !== window.visualViewport) window.addEventListener('pagehide', () => vvTop.removeEventListener('resize', vvResized), {once: true});
  // A field let go (a tap elsewhere, Enter, leaving search): the full height at once; the window's own
  // height again once the keyboard has had time to close, and a taller one once it has lasted.
  let closing = [];
  document.addEventListener('focusout', e => {
    if (!isField(e.target) || isField(e.relatedTarget)) return;
    relayout(layoutHeight.leave(performance.now()));
    for (const t of closing) clearTimeout(t);
    closing = [CLOSE_MS + 50, CLOSE_MS + TALL_MS + 50].map(ms => setTimeout(() => { if (!fieldFocused()) relayout(windowSize()); }, ms));
  }, true);
  ctx.leaveField = () => { const f = document.activeElement; if (isField(f) && container.contains(f)) f.blur(); };
  document.getElementById('cp-boot')?.remove();
  mark('ready');
  // The page started: the files it came from may open the next one at once (th/music/release.js).
  try { navigator.serviceWorker?.controller?.postMessage({type: 'booted'}); } catch { /* no worker */ }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    mark('firstFrame');
    const idle = /** @type {any} */ (window).requestIdleCallback;
    if (typeof idle === 'function') idle(() => started(), {timeout: 2000}); else setTimeout(started, 500);
  }));
  // (A page started hidden draws no frame: the recorder starts after 5 s all the same.)
  setTimeout(() => started(), 5000);
  // ?diag opens the playback diagnostics (Settings › Audio Outputs Detection Log).
  if (params.has('diag')) ctx.settingsUi?.open('audio_platform_log');
  const diag = {skin: skin.name, applied, unknown: [...unknownClasses], missingIcons: [...ctx.drawables.missingIcons], config};
  window.__cp = {ctx, res, theme, decor, skins, diag, player, library, dsp: ctx.dsp, miniBox: () => miniBox(ctx, container)};
  return window.__cp;
}

boot().catch(e => {
  const b = document.getElementById('cp-boot');
  if (b) b.textContent = 'Failed to start: ' + e.message;
  console.error(e);
});
