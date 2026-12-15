// @ts-check
// A pick's 30-second preview (MUSIC.md §19.7), for every place that offers one: Settings › Music's
// "Picks to add" (apps/settings/music-picks.js) and a pick in a reply (th/chat/pick.js). Play asks the
// Worker for that album's preview (GET /v1/music/picks/:id/preview: the Worker fetches it from Apple,
// so the phone only ever talks to the Worker) and plays it from a blob (the shell's CSP allows
// `media-src blob:` and nothing else). One plays at a time on the page, wherever it was asked for; a
// second tap stops it; leaving the page, or its button leaving the screen, stops it; and nothing ever
// plays without a tap. A preview that played takes the phone's media session from a paused Music (the lock
// screen's card, a headset's Play): once it stops, Music is asked to take it back (2026-12-15, `giveBack`).
import { api, signedIn } from '/th/client.js';

export const LINES = {
  loading: 'Loading the preview…',
  playing: 'Playing 30 seconds.',
  none: 'No preview for this one.',
  offline: 'You’re offline. Previews play once you’re back.',
  error: 'I couldn’t play this just now.',
};

/**
 * What the place that asked shows: `on` while the preview loads or plays (its button says Stop), and
 * the line under it ('' for none).
 * @typedef {(on: boolean, line: string) => void} Show
 */

/** @type {{ id: string, host: Node, show: Show, audio: HTMLAudioElement | null, url: string, played?: boolean } | null} */
let now = null;

/** Music's player, wherever it is open in this tab (home's frame, or this page itself), takes the phone's media
 * session back for its paused song (music/src/player/player.js `rearm`), so a headset's Play resumes it. */
function giveBack() {
  const seen = new Set();
  /** @param {Window} w */
  const visit = (w) => {
    if (!w || seen.has(w)) return;
    seen.add(w);
    try { /** @type {any} */ (w).__cp?.player?.rearm?.('preview'); } catch { /* another site's frame */ }
    try { for (let i = 0; i < w.frames.length; i++) visit(w.frames[i]); } catch { /* another site's frame */ }
  };
  try { visit(/** @type {Window} */ (top)); } catch { visit(window); }
}

/** Stops the preview playing: any, or only the one asked for from `host`. @param {Node} [host] */
export function stopPreview(host) {
  const c = now;
  if (!c || (host && c.host !== host)) return;
  now = null;
  removeEventListener('pagehide', onHide);
  if (c.audio) {
    c.audio.pause();
    c.audio.removeAttribute('src');
  }
  if (c.url) URL.revokeObjectURL(c.url);
  c.show(false, '');
  // (once the preview's element has left the session: its source taken away is let go of a moment later)
  if (c.played) setTimeout(giveBack, 250);
}
const onHide = () => stopPreview();
// Read fresh each time: the phone can go offline while a preview loads (a function, so the type
// check does not keep the earlier answer across the await).
const offline = () => navigator.onLine === false;

/** Whether the pick `id` is the one asked for from `host` (playing or loading). @param {string} id @param {Node} host */
export const previewing = (id, host) => now?.id === id && now.host === host;

/**
 * A tap on a pick's Play: plays its preview, or stops it when it is the one playing from `host`.
 * `host` is what stands on the screen for it: when it is no longer there, the preview stops.
 * @param {string} id the pick's MusicBrainz id @param {Node} host @param {Show} show
 */
export async function togglePreview(id, host, show) {
  const same = previewing(id, host);
  stopPreview();
  if (same) return;
  if (offline()) {
    show(false, LINES.offline);
    return;
  }
  const c = { id, host, show, audio: /** @type {HTMLAudioElement | null} */ (null), url: '', played: false };
  now = c;
  addEventListener('pagehide', onHide);
  show(true, LINES.loading);
  try {
    const blob = await signedIn((t) => api.download(`/v1/music/picks/${encodeURIComponent(id)}/preview`, t));
    if (now !== c) return;
    c.url = URL.createObjectURL(blob);
    c.audio = new Audio(c.url);
    c.audio.addEventListener('playing', () => { c.played = true; }, { once: true });
    c.audio.addEventListener('ended', () => now === c && stopPreview());
    // Its place left the screen without its cleanup (a page closed, a reply drawn again): stop with it.
    c.audio.addEventListener('timeupdate', () => now === c && !host.isConnected && stopPreview());
    await c.audio.play();
    if (now === c) show(true, LINES.playing);
  } catch (e) {
    if (now !== c) return;
    stopPreview();
    const status = /** @type {any} */ (e)?.status;
    show(false, status === 404 ? LINES.none : offline() ? LINES.offline : LINES.error);
  }
}
