// When Music can't reach the owner's songs (MUSIC.md §6.3), it says so in its own toast and Play is the
// way on:
// - signed out (the library or a song answered 401: the session expired, or there is none): "Sign in to
//   play your songs." A song playing stops where it was and Play shows. Play goes to the sign-in door;
//   the session coming back (a new one on this phone, read from its own storage every few seconds while
//   the page shows, no request) clears it, and an empty library loads by itself.
//   A song's 401 is asked again once before it is believed (the song's file, two bytes of it): the music
//   worker refused a moment once for want of a session it then found (the owner, 2026-12-15: an AirPods
//   press sent home to sign-in). So is the playing song's file before Play goes to sign-in, and when the page
//   shows again: a session that works clears the words, and the song plays on. Sign-in is never gone to from
//   the lock screen or a headset (a press in a pocket would leave home and its music), nor from a hidden page.
// - the library failed to load and there is none on the phone: "Couldn't load your songs." Play tries
//   again; so does the connection coming back, the page showing again, and a slow timer (30 s, doubling
//   to 10 min), so it loads by itself.
// A library already on the phone (and its offline copies) plays as before: nothing is said at the open.
export const WORDS = {
  signin: {title: 'Sign in to play your songs.', line2: 'Tap play to sign in'},
  failed: {title: "Couldn't load your songs.", line2: 'Tap play to try again'},
};
const TOKEN_EVERY_MS = 3000, RETRY_MS = 30_000, RETRY_MAX_MS = 600_000;
/** The toast stays until the state changes (a tap on it hides it; Play shows it again). */
const SHOW_MS = 24 * 3_600_000;

// The page shown again while signed out: the playing song's file asked again at most this often (ms).
const RECHECK_GAP_MS = 30_000;

const defaults = {
  token: () => import('/th/ported/session.js').then(m => m.sessionToken(), () => null),
  /** Whether a song's file answers ('signed-out' for 401; player/stream-guard.js probeFile). */
  probe: (url, from) => import('../player/stream-guard.js').then(m => m.probeFile(url, from), () => 'unreachable'),
  /** The sign-in door, back to this page after it (from home's frame, home goes, and comes back to home). */
  signIn: () => {
    let w = window;
    try { if (window.top !== window && window.top.location.origin === location.origin) w = window.top; } catch {}
    w.location.assign('/signin/?' + new URLSearchParams({next: w.location.pathname + w.location.search}));
  },
  hidden: () => !!globalThis.document?.hidden,
};

export class Access {
  constructor(ctx, player, library, deps = {}) {
    this.ctx = ctx;
    this.player = player;
    this.library = library;
    this.deps = {...defaults, ...deps};
    /** null (all is well), 'signin' or 'failed'. */
    this.state = null;
    this.refused = undefined;
    this.tries = 0;
    this.timer = 0;
    ctx.access = this;
    globalThis.addEventListener?.('online', () => { if (this.state === 'failed') this.retry(); });
    globalThis.document?.addEventListener?.('visibilitychange', () => {
      if (this.deps.hidden()) return;
      if (this.state === 'failed') this.retry();
      else if (this.state === 'signin') { this.watchToken(); this.recheckSoon(); }
    });
  }

  /** One event for the flight recorder (player/report-log.js). */
  report(act, fields = {}) {
    this.ctx.report?.(act, fields);
  }

  /** The playing song's file, when there is one on the network: its URL and the byte to ask (past its kept head). */
  songFile() {
    const t = this.player?.track, src = t?.src;
    if (!src || !/^https?:/.test(src)) return null;
    return {src, from: this.ctx.audioHeads?.kept?.get?.(src)?.head ?? 0};
  }

  /** Whether the session works after all: 'ok' (the song's file answers), 'signed-out' (401 again), 'unknown' (no song,
   * or no answer: offline). */
  async recheck() {
    const f = this.songFile();
    if (!f) return 'unknown';
    const answer = await Promise.resolve(this.deps.probe(f.src, f.from)).catch(() => 'unreachable');
    return answer === 'signed-out' ? 'signed-out' : answer === 'unreachable' ? 'unknown' : 'ok';
  }

  /** The page shows again, signed out: the song's file is asked once (at most every RECHECK_GAP_MS); working, the words go. */
  async recheckSoon() {
    const now = Date.now();
    if (this.state !== 'signin' || !this.songFile() || now - (this.recheckedAt ?? 0) < RECHECK_GAP_MS) return;
    this.recheckedAt = now;
    if ((await this.recheck()) !== 'ok' || this.state !== 'signin') return;
    this.report('signin-clear', {reason: 'shown'});
    this.back();
  }

  /** After a library load: says what is wrong when there is no library to play. */
  checkLibrary() {
    const e = this.library.r2Error;
    if (!e) { if (this.state === 'failed' || (this.state === 'signin' && this.library.tracks.length)) this.clear(); return; }
    if (this.library.tracks.length) return;
    if (e.status === 401) this.signedOut();
    else this.set('failed');
  }

  /**
   * A 401 for the library or the playing song: the song stops where it was, and nothing is asked again until Play
   * or a new session. A song's 401 is asked again first (recheck): the session working after all, the song plays on.
   */
  signedOut() {
    const p = this.player, was = !!p?.playing;
    if (p?.playing) p.pause();
    if (p?.guard) { clearTimeout(p.guard.timer); p.guard.timer = 0; p.guard.pending = true; }
    // Read before saying so: the session that was refused (a new one is the session back).
    this.refused = undefined;
    Promise.resolve(this.deps.token()).then(t => { this.refused = t; });
    if (this.state === 'signin' || !this.songFile()) { this.saySignedOut(); return; }
    this.rechecking = this.recheck().then(answer => {
      this.rechecking = null;
      if (answer === 'ok' && this.state !== 'signin') {
        this.report('signin-clear', {reason: 'recheck', playing: was ? 1 : 0});
        if (was) p.play('auto');
        return;
      }
      this.saySignedOut(answer);
    });
  }

  saySignedOut(reason = '') {
    this.report('signin', {reason: reason || 'refused', hidden: this.deps.hidden() ? 1 : 0});
    this.set('signin');
    this.watchToken();
  }

  set(state) {
    this.state = state;
    this.show();
    clearTimeout(this.timer);
    this.timer = 0;
    if (state === 'failed') this.timer = setTimeout(() => { this.timer = 0; this.retry(); }, Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** this.tries));
  }

  show() {
    const w = WORDS[this.state];
    if (w) this.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', this, {...w, ms: SHOW_MS});
  }

  clear() {
    if (!this.state) return;
    this.state = null;
    this.tries = 0;
    clearTimeout(this.timer);
    this.timer = 0;
    this.ctx.bus.post('bus_gui', 'cmd_gui_close_toast', this, {});
  }

  /** The library asked for again (once at a time); an empty one that comes says nothing more. */
  async retry() {
    if (this.retrying) return this.retrying;
    this.tries++;
    this.retrying = this.library.refreshR2({force: true}).finally(() => { this.retrying = null; });
    await this.retrying;
    this.checkLibrary();
  }

  /** While signed out and the page shows: the session on this phone, read every few seconds; a new one clears it. */
  watchToken() {
    if (this.tokenTimer || this.state !== 'signin') return;
    const look = async () => {
      this.tokenTimer = 0;
      if (this.state !== 'signin' || this.deps.hidden()) return;
      const t = await this.deps.token();
      if (this.state !== 'signin') return;
      if (t && this.refused !== undefined && t !== this.refused) { this.back(); return; }
      this.tokenTimer = setTimeout(look, TOKEN_EVERY_MS);
    };
    this.tokenTimer = setTimeout(look, TOKEN_EVERY_MS);
  }

  /** The session is back: the words go; an empty library loads (Play then plays where it was, and asks again for the covers not read meanwhile). */
  back() {
    this.clear();
    this.coversHeld = true;
    if (!this.library.tracks.length) this.retry();
  }

  /**
   * Play, before the player acts: true when it was this module's to answer (sign-in, or the library again). `by`:
   * who pressed ('ui'; 'media' for the lock screen and the headset; 'system', 'auto'): only a press on the page
   * itself, the page showing, goes to sign-in, and only once the song's file has refused again.
   */
  onPlay(by = 'ui') {
    if (this.coversHeld && this.state !== 'signin') { this.coversHeld = false; this.library.coversAgain?.(); }
    if (this.state === 'signin') {
      // (An offline copy plays without the session: the player goes on.)
      if (this.player?.track && this.ctx.audioCache?.has?.(this.player.track.src)) return false;
      this.show();
      const hidden = this.deps.hidden();
      if (by !== 'ui' || hidden) { this.report('signin-held', {by: by === 'ui' ? 'hidden' : by, hidden: hidden ? 1 : 0}); return true; }
      if (!this.songFile()) { this.report('signin-go', {by}); this.deps.signIn(); return true; }
      // The song's file asked again first: a session that works plays on; refused again, sign-in.
      this.recheck().then(answer => {
        if (this.state !== 'signin') return;
        if (answer === 'ok') { this.report('signin-clear', {reason: 'play'}); this.back(); this.player?.play?.(by); }
        else if (answer === 'signed-out' && !this.deps.hidden()) { this.report('signin-go', {by}); this.deps.signIn(); }
        else this.report('signin-held', {reason: answer, by});
      });
      return true;
    }
    if (this.state === 'failed' && !this.player?.track) { this.show(); this.retry(); return true; }
    return false;
  }
}
