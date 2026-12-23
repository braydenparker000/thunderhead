// @ts-check
// Music and Podcasts as layers inside home and the island they shrink into (HOME §12.1): loaded at idle (warm.js);
// the capsule (capsule.js, shape.js, hand.js) loads when it first appears.
import { appFor } from '../registry/apps.js';
import { REWARM_KEY } from '../update-rules.js';
import { frames, retain } from './frames.js';
import { drop } from './line.js';
import { holdHeight } from './hold-height.js';
export const LAYERED = Object.freeze(['music', 'podcasts']);
export const layered = (/** @type {string} */ id) => LAYERED.includes(id);
/** Loaded at idle; not Music (owner, 2026-11-25): its boot costs data, so it loads when opened. */
export const WARMED = Object.freeze(LAYERED.filter(id => id !== 'music'));
/** Into home's flight recorder (th/report/journal.js). @param {string} act @param {Record<string, unknown>} [f] */
const note = (act, f = {}) => import('../report/journal.js').then(j => j.shell(act, f)).catch(() => false);
const on = (/** @type {any} */ el) => !el.paused && !el.ended;
/** Whether an app's player plays: Music's by its state too (between two songs no deck sounds), Podcasts' by its audio.
 * @param {string} id @param {any} w */
export function sounding(id, w) {
  try {
    if (id !== 'music') return [...w.document.querySelectorAll('audio')].some(on);
    const p = w.__cp?.player;
    return Boolean(p && (p.state === 1 || [p.audio, ...(p.decks ?? [])].some(el => el && on(el))));
  } catch { return false; }
}
/** Shared state; c, s, h are the modules; at() a look's place for apps to grow from (the organ's sheet), and paper() what is seen there now, as a picture. @type {{layer:import('./frames.js').Layer|null,island:HTMLDivElement|null,expanded:boolean,touching:boolean,held:boolean,flight:number,dir:number,from:number,c:any,s:any,h:any,at:(()=>number[])|null,paper:(()=>HTMLCanvasElement|null)|null}} */
export const st = { layer: null, island: null, expanded: false, touching: false, held: false, flight: 0, dir: 0, from: 0, c: null, s: null, h: null, at: null, paper: null };
/** @type {{end:number,timer:number}|null} */
let podSleep = null;
/** @type {Promise<void>|null} */
let sheet = null, loading = null;
const styles = () => sheet ??= new Promise(resolve => {
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/th/island/island.css';
  link.onload = link.onerror = () => resolve(); document.head.append(link);
});
const load = () => loading ??= Promise.all([styles(), import('./capsule.js'), import('./shape.js'), import('./hand.js')]).then(([, c, s, h]) => { st.c = c; st.s = s; st.h = h; });
export const whenResting = () => st.s ? st.s.whenResting() : Promise.resolve();
/** @param {boolean} [on] @param {number} [velocity] */
export const wide = (on = true, velocity) => st.c ? st.c.wide(on, velocity) : Promise.resolve();
/** @returns {{kind:'music',p:any,w:any}|{kind:'podcasts',a:HTMLAudioElement,w:any}|null} */
export function media() {
  try {
    const l = st.layer, w = /** @type {any} */ (l?.frame.contentWindow);
    if (!w || !l) return null;
    if (l.id === 'music') return w.__cp?.player ? { kind:'music', p:w.__cp.player, w } : null;
    const a = w.document?.querySelector('audio');
    return a ? { kind:'podcasts', a, w } : null;
  } catch { return null; }
}
/** Starts an app out of sight, for it to be there when it is opened. @param {string} id */
export const prepare = id => layered(id) && appFor(id)?.built && document.documentElement.dataset.island !== 'off' ? load().then(() => void retain(id, watch)) : Promise.resolve();
/** What an app grows out of and goes back into, as a look shows it: a picture of the thing itself, under the app.
 * @param {import('./frames.js').Layer} l */
function dress(l) {
  const c = st.paper?.() ?? null;
  l.paper?.remove();
  l.paper = c;
  l.shell.classList.toggle('on-paper', Boolean(c));
  l.shell.style.background = c?.dataset.ground ?? '';
  if (c) { c.classList.add('th-app-paper'); l.shell.prepend(c); }
}
/** The app the capsule shows now, or null (none, or it is in front). */
export const inIsland = () => (st.layer && !st.layer.front && st.island && !st.island.hidden ? st.layer.id : null);
export function playing() {
  const l = st.layer;
  return Boolean(l && media() && sounding(l.id, l.frame.contentWindow));
}
export function sleepLeft() {
  const m = media();
  if (m?.kind === 'podcasts') return podSleep ? Math.max(0,(podSleep.end-Date.now())/1000) : 0;
  const s = m?.p.sleep;
  return !s ? 0 : s.end === null ? s.seconds : Math.max(0,(s.end-m?.w.performance.now())/1000);
}

/** `hash`: a place in the app by its hash only (Music's `#pl=`), given to its frame once it has started. `by`: who
 * asked, for the flight recorder. @param {string} id @param {{cover?:()=>Promise<void>,hash?:string,by?:string}} [o] */
export async function openApp(id, o = {}) {
  // Island off (Settings → Island): Music and Podcasts open as their own pages, never inside home.
  if (!layered(id) || !appFor(id)?.built || document.documentElement.dataset.island === 'off') return false;
  const started = performance.now();
  // A ring or chip's reveal is retired: the layer grows from the capsule.
  for (const cover of document.querySelectorAll('.launch:not(.th-app-shell)')) { for (const a of cover.getAnimations()) a.cancel(); cover.remove(); }
  await load();
  const next = retain(id, watch), cold = !next.ready;
  if (st.layer !== next) {
    ++st.flight;
    st.s.morph.stop();
    if (st.layer) park(st.layer);
    st.layer = next;
    st.c.reset();
    st.s.morph.set(1);
  }
  void expand('open');
  note('open-app', { app: id, reason: 'layer', by: o.by, ready: +!cold });
  const opening = st.flight;
  void next.loaded.then(() => requestAnimationFrame(() => {
    if (opening !== st.flight || !next.front || !next.ready) return;
    performance.measure(`th:island:${id}:ready`, {start:started, end:performance.now()});
    document.dispatchEvent(new CustomEvent('th:app-ready', {detail:{app:id,ms:performance.now() - started,cold}}));
  }));
  // The hash replaces the frame's own, a same-document step (a load would lose the frame's token, a new step would
  // make Back undo it before shrinking the layer), cleared first when there so the app hears it again; whole, as a bare
  // hash given to another window's location is read against this page's address.
  const hash = o.hash;
  if (hash) void next.loaded.then(() => {
    try {
      const w = /** @type {any} */ (next.frame.contentWindow);
      const { pathname, search } = w.location;
      if (w.location.hash === hash) w.history.replaceState(w.history.state, '', pathname + search);
      w.location.replace(new URL(hash, w.location.href).href);
    } catch {}
  });
  return true;
}
/** A place in Music or Podcasts (a chip, search, a Briefing tile) in its layer: the app's page, or it with a hash only
 * (`/music/#pl=<id>`). A deeper path or a query, another app or the island off is false: the caller loads the page.
 * @param {string} id @param {string} to @param {{cover?:()=>Promise<void>,by?:string}} [o] */
export async function openLink(id, to, o = {}) {
  const app = appFor(id);
  if (!app) return false;
  let u;
  try { u = new URL(to, location.href); } catch { return false; }
  const home = u.origin === location.origin && u.pathname === app.path && !u.search;
  const ok = layered(id) && home && await openApp(id, { ...o, hash: u.hash });
  const deep = u.href !== new URL(app.path, location.href).href;
  if (deep) note('deep-link', { reason: ok ? 'layer' : 'page', by: o.by, ...(layered(id) ? { app: id } : {}) });
  return ok;
}
/** Prewarm only after the chat's first successful load; called by warm.js at idle. First the apps whose frames an
 * update's reload dropped with a song to play on (th/update.js, REWARM_KEY), Music too. */
export async function warm() {
  const no = () => document.documentElement.dataset.signedIn === undefined || /** @type {any} */ (navigator).connection?.saveData;
  // A warm frame needs its worker's session handshake.
  if (no() || !navigator.serviceWorker) return;
  /** @type {unknown} */
  let named = [];
  try {
    named = JSON.parse(sessionStorage.getItem(REWARM_KEY) || '[]');
    sessionStorage.removeItem(REWARM_KEY);
  } catch {}
  const again = Array.isArray(named) ? named.filter(id => typeof id === 'string' && layered(id)) : [];
  await navigator.serviceWorker.ready;
  await styles();
  for (const f of ['capsule', 'shape', 'hand']) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: `/th/island/${f}.js` }));
  for (const id of new Set([...again, ...WARMED])) {
    if (no()) return;
    if (again.includes(id)) note('rewarm', { app: id, by: 'update' });
    // A failed boot must not keep the next from warming forever.
    await Promise.race([retain(id, watch).loaded, new Promise(r => setTimeout(r, 15_000))]);
  }
}
// The keyboard over an app in front (MUSIC.md §5.10): home asks for `resizes-content` (its chat's
// composer rides the keyboard), which would resize the app's frame at every keyboard step. While an
// app's frame is in front, home asks for `resizes-visual` instead, as the app's own page does; the
// app reads home's visual viewport for the space above the keyboard. Home's own ask comes back as the
// app leaves the front (into the island, closed or parked).
/** @type {HTMLMetaElement|null|undefined} */ let vpMeta;
let homeVp = '';
/** @param {boolean} over */
export function keyboardOverApp(over) {
  // (read at first use: this module is also loaded where there is no page, in the fast tests)
  if (vpMeta === undefined) { vpMeta = /** @type {HTMLMetaElement|null} */ (document.querySelector('meta[name=viewport]')); homeVp = vpMeta?.content ?? ''; }
  if (!vpMeta || !homeVp.includes('interactive-widget=')) return;
  const want = over ? homeVp.replace(/interactive-widget=[a-z-]+/, 'interactive-widget=resizes-visual') : homeVp;
  if (vpMeta.content !== want) vpMeta.content = want;
}
/** @param {import('./frames.js').Layer} l */
function park(l) { keyboardOverApp(false); holdHeight(null); l.front = false; l.frame.inert = true; l.frame.classList.add('away'); l.shell.classList.remove('launch'); l.shell.classList.add('parked'); }
/** Into the island, from the full screen or where a drag left it. @param {string} why @param {number[]} [from] @param {number[]} [speed] */
export async function collapse(why, from, speed) {
  if (!st.layer?.front) return;
  const l = st.layer, current = ++st.flight, { c, s } = st, is = c.ensureIsland();
  l.front = false; l.frame.inert = true;
  keyboardOverApp(false); holdHeight(null);
  is.hidden = false; is.inert = false;
  c.tick();
  if (s.morph.resting && !from) dress(l);
  document.body.dataset.island = l.id;
  // A touch on the app on its way in catches it and turns it round.
  l.shell.onpointerdown = () => { if (!l.front && !s.morph.resting) void expand('caught'); };
  s.aim(1, from, speed);
  await whenResting();
  if (current === st.flight && st.layer === l && !l.front) {
    park(l);
    // If the app just left is quiet, the island shows the one still playing.
    if (!playing()) for (const other of frames.values()) {
      if (sounding(other.id, other.frame.contentWindow)) { st.layer = other; c.tick(); break; }
    }
    c.touch(); c.marquee();
  }
}
/** @param {string} why */
export async function expand(why) {
  if (!st.layer || st.layer.front) return;
  const l = st.layer, current = ++st.flight, { c, s } = st, is = c.ensureIsland();
  c.hush();
  if (s.morph.resting) dress(l);
  l.front = true; l.frame.inert = false; l.frame.classList.remove('away'); l.shell.classList.remove('parked');
  keyboardOverApp(true); holdHeight(l.frame);
  drop(l.id);
  l.shell.classList.add('launch');
  is.inert = true;
  delete document.body.dataset.island;
  if (history.state?.th !== 'app') history.pushState({th:'app',app:l.id}, '');
  s.aim(0);
  await whenResting();
  if (current === st.flight && st.layer === l && l.front) { is.hidden = true; l.shell.classList.remove('launch'); }
}
export function close() { return collapse('close'); }
addEventListener('popstate', () => {
  if (!st.layer?.front) return;
  note('back', { app: st.layer.id, by: 'back' });
  void collapse('Back');
});

/** One sound at a time (PODCASTS.md rule 1): the media elements of a frame's player, Music's two decks
 * (not in its document) or Podcasts' `<audio>`. @param {string} id @param {any} w @returns {EventTarget[]} */
const decks = (id, w) => { try { return id === 'music' ? [...(w.__cp?.player?.decks ?? [])] : [...w.document.querySelectorAll('audio')]; } catch { return []; } };
/** Pauses every other frame's player that is playing (or, Podcasts, starting), through its own pause: Music by its
 * state too, so a podcast started between two songs does not play over the next.
 * @param {import('./frames.js').Layer} l */
export function hushOthers(l) {
  for (const other of frames.values()) {
    if (other === l) continue;
    try {
      const w = /** @type {any} */ (other.frame.contentWindow), was = sounding(other.id, w);
      if (other.id === 'music') { if (was) w.__cp.player.pause(); }
      else w.__podcasts?.pause();
      if (was) note('hush', { app: other.id, reason: l.id, by: 'island' });
    } catch {}
  }
}
/** When this frame's player starts, the other one pauses; when it stopped is kept on its frame (`data-idle-since`)
 * for the update's wait (th/update.js), where the player does not say.
 * @param {import('./frames.js').Layer} l @param {any} w */
export function oneSound(l, w) {
  const els = decks(l.id, w), d = l.frame.dataset;
  const quiet = () => { if (d && !d.idleSince && !els.some(on)) d.idleSince = String(Date.now()); };
  for (const el of els) {
    el.addEventListener('play', () => { if (d) delete d.idleSince; hushOthers(l); });
    el.addEventListener('pause', quiet);
    el.addEventListener('ended', quiet);
  }
}

/** Reattach on every frame navigation, including the app's own theme reload. @param {import('./frames.js').Layer} l */
function watch(l) {
  const w = /** @type {any} */ (l.frame.contentWindow), on = { capture:true, passive:true };
  // Its player exists once the app has started (frames.js `loaded`), not at the frame's load.
  void l.loaded.then(() => { if (l.frame.contentWindow === w) oneSound(l, w); });
  /** @param {string} kind @param {any} e @param {any} p */
  const send = (kind, e, p) => { if (st.layer === l && l.front) st.h?.pull(kind, w, e, p); };
  try {
    // Touch events keep coming while a page pans; pointers are cancelled.
    for (const [p, t, kind] of [['down','start','down'],['move','move','move'],['up','end','up'],['cancel','cancel','cancel']]) {
      w.addEventListener(`pointer${p}`, (/** @type {PointerEvent} */ e) => { if (e.pointerType !== 'touch') send(kind, e, e); }, on);
      w.addEventListener(`touch${t}`, (/** @type {TouchEvent} */ e) => send(kind, e, e.touches.length > 1 ? null : e.touches[0] ?? e.changedTouches[0]), on);
    }
    // An app's own way home (a link to "/") shrinks the layer.
    w.addEventListener('click', (/** @type {MouseEvent} */ e) => {
      const a = /** @type {any} */ (e.target)?.closest?.('a[href]');
      if (!a || st.layer !== l || !l.front || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const u = new URL(a.href, w.location.href);
      if (u.origin === location.origin && u.pathname === '/') { e.preventDefault(); void collapse('home link'); }
    }, true);
  } catch {}
}

/**
 * The phone's commands, on the app playing behind the chat (or in front). `minutes` for 'sleep'.
 * Podcasts' play can't know at once whether it sounds: its answer then carries `outcome`, the true one.
 * @param {'pause' | 'play' | 'next' | 'previous' | 'sleep' | 'never'} cmd @param {number} [minutes]
 * @returns {{ ok: boolean, text: string, undo?: () => void, outcome?: Promise<{ ok: boolean, text: string, undo?: () => void }> }}
 */
export function control(cmd, minutes = 30) {
  const m = media(), tick = () => st.c?.tick();
  if (!m) return { ok: false, text: 'Nothing is playing here. Open Music or Podcasts first.' };
  note('island-cmd', { app: m.kind, reason: cmd });
  st.dir = cmd === 'next' || cmd === 'never' ? 1 : cmd === 'previous' ? -1 : 0;
  if (m.kind === 'podcasts') {
    // The app's own calls (podcasts/app.js `__podcasts`): play loads the episode when a restore left
    // the player without its audio, and only a player that really sounds answers "Playing.".
    const a = m.a, app = m.w.__podcasts;
    if (cmd === 'pause') a.pause();
    else if (cmd === 'play') {
      if (!a.paused && !a.ended) return { ok: true, text: 'Playing.' };
      const outcome = Promise.resolve(app ? app.togglePlay() : a.play()).catch(() => {})
        .then(() => (tick(), !a.paused && !a.ended ? { ok: true, text: 'Playing.' } : { ok: false, text: "Podcasts didn't start. Open it and tap Play." }));
      return { ok: true, text: 'Starting.', outcome };
    }
    else if (cmd === 'next') app ? app.skip(30) : a.currentTime = Math.min(a.duration || Infinity, a.currentTime + 30);
    else if (cmd === 'previous') app ? app.skip(-15) : a.currentTime = Math.max(0, a.currentTime - 15);
    else if (cmd === 'sleep') {
      const before = podSleep ? Math.ceil((podSleep.end - Date.now()) / 60_000) : 0;
      if (podSleep) clearTimeout(podSleep.timer);
      podSleep = minutes > 0 ? { end: Date.now() + minutes * 60_000, timer: setTimeout(() => { podSleep = null; a.pause(); }, minutes * 60_000) } : null;
      tick();
      return { ok: true, text: minutes > 0 ? `Podcasts stops in ${minutes} minutes.` : 'Sleep timer off.', undo: () => control('sleep', before) };
    } else return { ok: false, text: 'That works in Music.' };
    tick();
    return { ok: true, text: { pause: 'Paused.', play: 'Playing.', next: '30 seconds on.', previous: '15 seconds back.' }[cmd] ?? '' };
  }
  const p = m.p;
  if (cmd === 'pause') p.pause();
  else if (cmd === 'play') p.play();
  else if (cmd === 'next') p.step(1);
  // The headset's Previous (Music's command): the song from its start after its first 5 seconds, else the one before.
  else if (cmd === 'previous') { if (p.command) p.command('cmd_player_play_prev_track', {}); else p.step(-1); }
  else if (cmd === 'sleep') {
    // Music's own sleep timer; 0 turns it off.
    const before = Math.ceil(sleepLeft());
    p.setSleepTimer(Math.max(0, minutes) * 60, false);
    tick();
    return { ok: true, text: minutes > 0 ? `Music stops in ${minutes} minutes.` : 'Sleep timer off.', undo: () => p.setSleepTimer(before, false) };
  } else if (cmd === 'never') {
    const t = p.track, lib = m.w.__cp?.library;
    if (!t || !lib?.setRating) return { ok: false, text: "Couldn't reach the song." };
    const before = t.rating ?? 0;
    // Music's page sends the rating, and its undo, as a sense (th/music/ratings.js).
    lib.setRating(t, 1);
    p.step(1);
    tick();
    return { ok: true, text: 'Skipped. Rated "not for me": it won\'t come up again.', undo: () => lib.setRating(t, before) };
  }
  tick();
  return { ok: true, text: { pause: 'Paused.', play: 'Playing.', next: 'Next song.', previous: 'Previous song.' }[cmd] ?? '' };
}
