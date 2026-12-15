// The keeper of the phone's media session (MUSIC.md §5.7; the owner, 2026-12-15: background play that survives
// pauses, skips and long pauses, the AirPods included). Chrome keeps a page's media session (the lock screen's
// card, the notification, the headset's buttons) only through a media element that has played and is still
// there, playing or paused: it drops an element the moment its song ends, one that errors, and one that loads
// something new; with none left the card goes, and a press on the AirPods no longer reaches the page. Where the
// player has no such deck for a moment (a song's end before the next one sounds, a pause at a song's end, a
// reload after an error), this silent element plays instead, or waits paused, so the session stays Music's:
// - `cover`: it plays (silence) while a deck is missing, until a deck sounds (`release`), at most CAP_MS: then
//   it pauses and holds the session paused, as the lock screen reads a quiet player then (player.js HOLD_MS);
// - `hold`: the player paused while it played: it pauses too and is the session's paused element (`anchored`)
//   until a deck plays again;
// - `anchorNow`: a moment of silence played and paused, to take the session back after another sound on the
//   page took it (a pick's preview in home: Chrome drops paused elements as a new one starts).
// It plays digital silence (a WAV made here, 10 s at 8 kHz, looped: longer than 5 s, so Chrome counts it as
// music and not a short sound), unmuted (Chrome ignores an element that never played unmuted), never through
// the audio engine, and only while needed. The system's own pause or resume of it (a call) is the player's.
export const CAP_MS = 15000;

/** A WAV of silence: 16-bit mono PCM. @param {number} [seconds] @param {number} [rate] */
export function silentWav(seconds = 10, rate = 8000) {
  const n = seconds * rate, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 2, true);
  return new Blob([buf], {type: 'audio/wav'});
}

export class Keeper {
  /**
   * @param {{make?: () => HTMLAudioElement, url?: () => string, log?: (act: string, fields?: object) => void,
   *   onSystemPause?: () => void, onSystemPlay?: () => void, capMs?: number}} [o]
   */
  constructor({make = () => new Audio(), url = () => URL.createObjectURL(silentWav()), log = () => {}, onSystemPause = () => {}, onSystemPlay = () => {}, capMs = CAP_MS} = {}) {
    this.make = make;
    this.url = url;
    this.log = log;
    this.onSystemPause = onSystemPause;
    this.onSystemPlay = onSystemPlay;
    this.capMs = capMs;
    /** @type {HTMLAudioElement | null} */
    this.el = null;
    /** The deck it stands in for while that one plays out its end (a lead), or null. */
    this.coverFor = null;
    /** Paused, holding the session for the player (it played before). */
    this.anchored = false;
    /** It reached its cap: it does not cover again until a deck has played (no flip between playing and paused). */
    this.capped = false;
    this.timer = 0;
    /** What this module last asked of the element ('play', 'pause'): an event that differs is the system's. */
    this.want = 'pause';
  }

  /** The element, made at its first use (its silence loaded at once, so it starts in a few ms). */
  element() {
    if (this.el) return this.el;
    const el = this.el = this.make();
    el.loop = true;
    el.preload = 'auto';
    el.src = this.url();
    el.addEventListener('pause', () => {
      if (this.want === 'pause') return;
      // Paused by the system while it held the session playing (a call): the player pauses with it.
      this.want = 'pause';
      clearTimeout(this.timer);
      this.coverFor = null;
      this.anchored = true;
      this.log('sys-pause', {by: 'keeper'});
      this.onSystemPause();
    });
    el.addEventListener('play', () => {
      if (this.want === 'play') return;
      // Resumed by the system (the call ended): the player plays again.
      this.want = 'play';
      this.log('sys-resume', {by: 'keeper'});
      this.onSystemPlay();
    });
    return el;
  }

  /** Whether it plays now. */
  get on() {
    return !!this.el && !this.el.paused;
  }

  /** Plays silence while the player has no deck holding the session. `el`: the deck whose end it covers (a lead). */
  cover(reason, el = null) {
    if (this.capped && !el) return false;
    const k = this.element();
    this.coverFor = el;
    this.anchored = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = 0;
      if (!this.on) return;
      // No deck sounded in time: paused, it holds the session (the lock screen reads paused; Play tries again).
      this.capped = true;
      this.coverFor = null;
      this.pauseSelf();
      this.anchored = true;
      this.log('keeper-pause', {reason: 'cap'});
    }, this.capMs);
    if (this.on) return true;
    this.log('keeper-on', {reason});
    this.playSelf();
    return true;
  }

  /** A deck sounds (or the player let the session go): it stops, and holds nothing. */
  release(reason) {
    clearTimeout(this.timer);
    this.timer = 0;
    const was = this.on || this.anchored;
    this.coverFor = null;
    this.anchored = false;
    this.capped = false;
    if (!this.el) return;
    if (this.on) this.pauseSelf();
    if (was) this.log('keeper-off', {reason});
  }

  /** The player paused: playing, it pauses too and holds the session paused (the card stays, Play reaches the page). */
  hold(reason) {
    clearTimeout(this.timer);
    this.timer = 0;
    this.coverFor = null;
    if (!this.on) return false;
    this.pauseSelf();
    this.anchored = true;
    this.log('keeper-pause', {reason});
    return true;
  }

  /** A moment of silence played and paused: the session is the page's again, paused. */
  anchorNow(reason) {
    if (this.on) return this.hold(reason);
    const k = this.element();
    const done = () => {
      k.removeEventListener('playing', done);
      if (this.on && this.want === 'play' && !this.coverFor) { this.pauseSelf(); this.anchored = true; this.log('keeper-pause', {reason}); }
    };
    k.addEventListener('playing', done);
    this.log('keeper-on', {reason});
    this.playSelf(() => k.removeEventListener('playing', done));
    return true;
  }

  playSelf(failed = () => {}) {
    const k = this.element();
    this.want = 'play';
    k.play()?.catch?.(e => {
      // Refused (no tap on this page yet) or cut short by a pause: nothing holds the session from here.
      if (e?.name === 'AbortError') return;
      if (this.want === 'play') this.want = 'pause';
      failed();
      this.log('keeper-off', {reason: e?.name === 'NotAllowedError' ? 'refused' : 'failed'});
    });
  }

  pauseSelf() {
    this.want = 'pause';
    this.el?.pause();
  }

  /** For the report: whether it plays (1/0), and whether it holds the session paused. */
  summary() {
    return {keeper: this.on ? 1 : 0, anchor: this.anchored ? 1 : 0};
  }
}
