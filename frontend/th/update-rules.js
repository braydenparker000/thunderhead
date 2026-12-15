// @ts-check
// When the shell may apply a waiting service worker (ARCHITECTURE.md §8.3), without the DOM, so
// node tests can check it. The DOM side is th/update.js.

/** The shell asks the worker for an update at most this often (on becoming visible). */
export const CHECK_EVERY_MS = 60 * 60 * 1000;
/** While an update waits, the shell looks for a safe moment this often. */
export const RETRY_MS = 5000;
/** The fade before the reload. */
export const FADE_MS = 150;
/** How long a song an app's frame could play on must have been quiet before a reload in view: it takes the lock
 * screen's card and the headset's buttons with it (the owner, 2026-12-15). */
export const RESUMABLE_IDLE_MS = 10 * 60 * 1000;
/** The apps whose frames a reload dropped with a song to play on, for the next page to make again (th/island/island.js
 * `warm`); this tab only. */
export const REWARM_KEY = 'th.update.rewarm';

/**
 * @typedef {object} ShellState
 * @property {boolean} visible  the page is in the foreground
 * @property {boolean} playing  some audio or video is playing: home's own, or an app's in home's layer (Music
 *   between two songs too, its player still playing)
 * @property {boolean} typing   the ask bar holds text, or a text field has focus
 * @property {boolean} overlay  a sheet, the menu, the ring or a settings page is open
 * @property {boolean} [written] the ask bar, or the field with focus, holds text
 * @property {boolean} [busy]    something the owner is making or reading that a reload would lose: a voice
 *   memo recording, files (or a stopped memo) picked and not sent, dictation, the Remind sheet, an old
 *   conversation, or a place other than home (the Briefing; in view, an app in front)
 * @property {boolean} [resumable] an app's frame holds a song or an episode that has played, playing or paused, which
 *   the lock screen's card and the headset's Play still reach
 * @property {number} [idle]     ms since the latest of those stopped (0 while one plays)
 */

/** A song to play on, paused lately. @param {ShellState} s */
const recent = (s) => Boolean(s.resumable) && (s.idle ?? 0) < RESUMABLE_IDLE_MS;

/** A safe moment: nothing playing, nothing typed, nothing open or under way, the owner looking at the page, and no
 * song or episode to play on that stopped less than RESUMABLE_IDLE_MS ago. @param {ShellState} s */
export function safeToApply(s) {
  return s.visible && !s.playing && !s.typing && !s.overlay && !s.busy && !recent(s);
}

/** The page has gone out of view, the safest moment: the same, except that the owner need not be looking and
 * a field with focus but no text holds nothing to lose; but never over a song to play on, however long paused: with
 * the screen off, the lock screen and the headset are all there is. @param {ShellState} s */
export function safeWhenHidden(s) {
  return !s.playing && !s.resumable && !s.written && !s.overlay && !s.busy;
}

/** Whichever of the two the page's view calls for. @param {ShellState} s */
export const safeNow = (s) => (s.visible ? safeToApply(s) : safeWhenHidden(s));

/** Why an update waits now, for the flight recorder: none when it may apply. @param {ShellState} s */
export function waitReasons(s) {
  const resumable = s.visible ? recent(s) : Boolean(s.resumable), typing = s.visible ? s.typing : s.written;
  return Object.entries({ playing: s.playing, resumable, typing, overlay: s.overlay, busy: s.busy })
    .filter(([, on]) => on)
    .map(([why]) => why);
}

/** Whether to ask the browser for a new worker now. @param {number} lastCheck @param {number} now */
export function checkDue(lastCheck, now) {
  return now - lastCheck >= CHECK_EVERY_MS;
}

/** The menu line for "Check for update" (COPY.md `set.about.update`).
 * @param {'checking' | 'current' | 'waiting' | 'unsupported'} state */
export function updateLine(state) {
  return { checking: 'Checking…', current: 'Up to date', waiting: "Updating when it's safe", unsupported: 'Updates come with each visit' }[state];
}
