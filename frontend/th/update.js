// @ts-check
// The shell's side of the service worker (ARCHITECTURE.md §8.3): register /sw.js, look for a new
// release when the page comes back into view (at most hourly), and apply a waiting worker only at
// a safe moment, then reload behind a short fade; the page going out of view is the safest moment, and a
// waiting worker is applied then. If no safe moment comes, the browser applies it at the next cold start.
// What it waits for and does goes to home's flight recorder (th/report/journal.js, `shell`).
import { FADE_MS, REWARM_KEY, RETRY_MS, checkDue, safeNow, waitReasons } from './update-rules.js';

/** What a reload would lose, by the class or flag each place sets: a voice memo recording (th/attach/memo.js
 * `#ask.recording`); files or a stopped memo picked and not sent (th/attach/tray.js `#ask.hasfiles`); dictation
 * listening or finishing (th/dictate/mic.js `#ask.listening`, `#ask.finishing`); the Remind sheet
 * (th/attach/remind.js `.remind`); an old conversation open (th/convos/past.js `#home.pastview`); and any place
 * but home, the Briefing or the menu (apps/home/home.js `inertAll` makes `#home` inert). */
const BUSY = '#ask.recording, #ask.hasfiles, #ask.listening, #ask.finishing, .remind, #home.pastview, #home[inert]';
/** An app in front in home's layer (th/island/frames.js `.th-app-shell`, parked once it is the island or closed): in
 * view, the owner is in it, and a reload would take it from under them. */
const FRONT = '.th-app-shell:not(.parked)';

/** @type {ServiceWorkerRegistration | null} */
let reg = null;
let lastCheck = Date.now();
/** @type {ReturnType<typeof setInterval> | null} */
let retry = null;
/** The waiting worker the recorder heard of, and the reasons it last waited for. @type {ServiceWorker | null} */
let found = null;
let waitedFor = '';

/** @param {string} act @param {Record<string, unknown>} [fields] */
const note = (act, fields = {}) => import('./report/journal.js').then((j) => j.shell(act, fields)).catch(() => false);

/** When a frame was first seen quiet, where neither its player (`idleSince`) nor the island (`data-idle-since`) says.
 * @type {WeakMap<HTMLIFrameElement, number>} */
const quietSince = new WeakMap();

/** What an app's frame in home's layer holds. Playing: Music's player (between two songs too) or a deck sounding.
 * Resumable: a song or an episode loaded that has played, which the lock screen's card and the headset still reach
 * (Music says, `resumable()`). Idle: ms since it stopped. @param {HTMLIFrameElement} f */
export function held(f) {
  const w = /** @type {any} */ (f.contentWindow), p = w?.__cp?.player;
  /** @type {HTMLMediaElement[]} */
  const els = [p?.audio, ...(p?.decks ?? []), ...w.document.querySelectorAll('audio, video')].filter(Boolean);
  const playing = p?.state === 1 || els.some((m) => !m.paused && !m.ended);
  const played = (/** @type {HTMLMediaElement} */ m) =>
    Boolean(m.getAttribute?.('src')) && !m.ended && m.played?.length > 0;
  const resumable = playing || (typeof p?.resumable === 'function' ? Boolean(p.resumable()) : els.some(played));
  if (playing) quietSince.delete(f);
  else if (!quietSince.has(f)) quietSince.set(f, Date.now());
  const since = Number(p?.idleSince) || Number(f.dataset.idleSince) || quietSince.get(f) || Date.now();
  return { app: f.dataset.app ?? '', playing, resumable, idle: playing ? 0 : Math.max(0, Date.now() - since) };
}

/** What the shell is doing right now, read from the page. */
function state() {
  const media = /** @type {HTMLMediaElement[]} */ ([...document.querySelectorAll('audio, video')]);
  const q = /** @type {HTMLTextAreaElement | null} */ (document.querySelector('#q'));
  const active = document.activeElement;
  const field = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
  // An app in home's layer (th/island) plays inside its frame: its decks count too, and what it could play on.
  const frames = /** @type {ReturnType<typeof held>[]} */ ([]);
  for (const f of /** @type {NodeListOf<HTMLIFrameElement>} */ (document.querySelectorAll('iframe.th-app'))) {
    try {
      frames.push(held(f));
    } catch {}
  }
  const kept = frames.filter((f) => f.resumable), visible = document.visibilityState === 'visible';
  return {
    visible,
    playing: media.some((m) => !m.paused && !m.ended) || frames.some((f) => f.playing),
    resumable: kept.length > 0,
    idle: kept.length ? Math.min(...kept.map((f) => f.idle)) : 0,
    typing: Boolean(q?.value.trim()) || field,
    written: Boolean(q?.value.trim()) || (field && Boolean(/** @type {HTMLInputElement} */ (active).value.trim())),
    overlay: document.querySelector('#opts.show, #side.open, .ring.show, .spage, [aria-modal="true"]') !== null,
    busy: document.querySelector(BUSY) !== null || (visible && document.querySelector(FRONT) !== null),
    frames,
  };
}

/** The state for the recorder: 0/1 flags, the frames, and seconds quiet. @param {ReturnType<typeof state>} s */
const flags = (s) => ({
  playing: +s.playing, resumable: +s.resumable, typing: +s.typing, written: +s.written, overlay: +s.overlay,
  busy: +s.busy, visible: +s.visible, frames: s.frames.length,
  ...(s.resumable ? { idle: Math.round(s.idle / 1000) } : {}),
});

/** Told once each time the reasons to wait change. @param {ReturnType<typeof state>} s */
function waits(s) {
  const why = waitReasons(s);
  if (why.join('.') === waitedFor) return;
  waitedFor = why.join('.');
  note('update-wait', { reason: why[0] ?? 'none', ...flags(s) });
}

/** Whether a new release has installed and waits. */
export function waiting() {
  return Boolean(reg?.waiting && navigator.serviceWorker.controller);
}

function tryApply() {
  if (!reg?.waiting) return;
  const s = state();
  if (!safeNow(s)) return void waits(s);
  const next = reg.waiting;
  if (retry) clearInterval(retry);
  retry = null;
  waitedFor = '';
  note('update-apply', { by: s.visible ? 'visible' : 'hidden', ...flags(s) });
  next.postMessage({ type: 'skipWaiting' });
}

/** The worker in charge changed: asked for here, or by an editor page as it opened (lab/engine/fresh.js).
 * This page is the release before's now, so it reloads at a safe moment: behind a short fade, or at once out of view.
 * A frame with a song to play on that goes with it (in view, quiet long enough) is named for the next page to make
 * again (th/island/island.js `warm`). */
function changed() {
  const go = () => {
    const s = state();
    if (!safeNow(s)) {
      waits(s);
      return false;
    }
    const dropped = s.frames.filter((f) => f.resumable).map((f) => f.app);
    try {
      if (dropped.length) sessionStorage.setItem(REWARM_KEY, JSON.stringify(dropped));
    } catch {}
    const app = dropped.length ? { app: dropped[0] } : {};
    const told = note('update-reload', { by: s.visible ? 'visible' : 'hidden', ...app, ...flags(s) });
    if (document.visibilityState !== 'visible') {
      // (a moment for the recorder's write)
      void Promise.race([told, new Promise((r) => setTimeout(r, 300))]).then(() => location.reload());
      return true;
    }
    document.documentElement.style.transition = `opacity ${FADE_MS}ms`;
    document.documentElement.style.opacity = '0';
    setTimeout(() => location.reload(), FADE_MS);
    return true;
  };
  if (!go()) { const t = setInterval(() => { if (go()) clearInterval(t); }, RETRY_MS); }
}

function watchWaiting() {
  if (!waiting() || retry) return;
  if (reg?.waiting && reg.waiting !== found) { found = reg.waiting; note('update-found', { reason: 'waiting' }); }
  tryApply();
  if (reg?.waiting) retry = setInterval(tryApply, RETRY_MS);
}

/** Asks the browser for a newer worker. Resolves to whether one now waits. */
export async function checkForUpdate() {
  if (!reg) return false;
  lastCheck = Date.now();
  await reg.update().catch(() => {});
  const installing = reg.installing;
  if (installing) await new Promise((done) => {
    installing.addEventListener('statechange', () => { if (installing.state !== 'installing') done(undefined); });
    setTimeout(done, 20_000);
  });
  watchWaiting();
  return waiting();
}

/** Registers the worker; a framed copy and a browser without service workers skip it. */
export async function startUpdates() {
  if (!navigator.serviceWorker || window.top !== window.self) return;
  try {
    reg = (await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })) ?? null;
  } catch {
    return;
  }
  if (!reg) return;
  // (a first worker taking a page that had none is no change of release)
  let had = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) changed(); had = true; }, { once: !!had });
  reg.addEventListener('updatefound', () => {
    const w = reg?.installing;
    if (navigator.serviceWorker.controller) note('update-found', { reason: 'installing' });
    w?.addEventListener('statechange', () => { if (w.state === 'installed') watchWaiting(); });
  });
  watchWaiting();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return void tryApply();   // out of view: the safest moment
    if (checkDue(lastCheck, Date.now())) checkForUpdate();
    else tryApply();
  });
}
