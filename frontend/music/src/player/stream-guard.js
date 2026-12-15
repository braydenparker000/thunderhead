// Keeps the music going through a bad network. Chrome retries a read that
// fails in the middle of a file for about 30 s by itself, but not one at a
// file's start, and not a connection that hangs without failing (a phone
// moving between networks): the element errors or waits, the music stops,
// and the player would still say it plays. Here the playing deck is watched:
// - an error, or a wait with no data arriving for STALL_MS while online,
//   reloads the track where it was, with growing pauses between tries; the
//   sound fades back in. The track's own offline copy, when the deck is not
//   on it already, takes over at once, online or not;
// - offline, a track with no offline copy gives way to the next one while a
//   coming track has a copy; otherwise the player waits for the network;
// - a file that will not decode: a bad offline copy is dropped and the
//   stream tried, a stored file is skipped; a track that keeps failing while
//   its file answers is skipped ("Failed to play"), at most SKIP_RUN in a row;
// - online, after GIVE_UP failed tries the player pauses and says so; Play tries again; so does the network
//   coming back within AUTO_RESUME_MS when nobody touched the player meanwhile (the file is asked every
//   AUTO_PROBE_MS, and at the 'online' event: the owner, 2026-12-15, in a dead zone with the phone in a pocket);
// - a streamed song's own reader tries again on and on (th/music/stream/track.js): its stall waits meanwhile,
//   unless the phone is offline and a coming song has an offline copy;
// - Play pressed while it plays and nothing is heard (the lock screen reads paused): a try now (kick);
// - the file refused for want of a session (401): the player stops and asks for sign-in (library/access.js).
// The playback log shows the counts and events.
export const STALL_MS = 10000;
// A streamed song (th/music/stream): its stall waits while the feed has any request under way that showed
// life in the last 15 s (a fill's or a seek's: th/music/stream/track.js linkOf; in the lab a reload at 10 s
// re-sought the file and played 7 s after the link came back), and acts once the feed has had nothing alive
// for IDLE_MS. One reload per stall: after one, the next waits RELOAD_GAP_MS times the tries so far (a
// reload's own seek on a slow link is not met with another reload).
const IDLE_MS = 2000, RELOAD_GAP_MS = 15000;
const RETRY_MS = [1000, 2000, 4000, 8000, 15000, 30000];
// Playing this long without trouble forgets the earlier failures.
const HEALTHY_MS = 15000;
// Failed tries (the network up) before the file itself is asked whether it answers.
const PROBE_AFTER = 3;
// Tracks skipped in a row before the player pauses instead.
const SKIP_RUN = 8;
// Failed tries in a row, the network up, before the player pauses ("Lost the connection").
const GIVE_UP = 6;
// How far ahead an offline copy is looked for.
const AHEAD = 16;
// After the pause for a lost connection, the network back within this long plays on by itself (ms), the file asked
// every AUTO_PROBE_MS meanwhile; a sleep timer that ran out meanwhile, or any press, ends it.
const AUTO_RESUME_MS = 10 * 60_000, AUTO_PROBE_MS = 20_000;

/**
 * Whether a remote file answers ('gone' for 404 / 410), without downloading it. Asked at byte `from`:
 * past the song's head kept on the phone, which the service worker would answer even offline.
 */
export async function probeFile(url, from = 0) {
  if (!/^https?:/.test(url || '')) return 'local';
  try {
    const r = await fetch(url, {headers: {Range: `bytes=${from}-${from + 1}`}, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'});
    r.body?.cancel?.().catch(() => {});
    return r.status === 404 || r.status === 410 ? 'gone' : r.status === 401 ? 'signed-out' : r.ok || (r.status === 416 && from > 0) ? 'answers' : 'error';
  } catch { return 'unreachable'; }
}

export class StreamGuard {
  constructor(player, {online = () => globalThis.navigator?.onLine !== false, probe = probeFile, now = () => performance.now()} = {}) {
    this.p = player;
    this.online = online;
    this.probe = probe;
    this.now = now;
    this.attempts = 0;
    this.timer = 0;
    this.stallTimer = 0;
    this.lastData = 0;
    this.goodSince = 0;
    // Media time (s) of the playing deck, kept through a failed load.
    this.pos = 0;
    this.waitingOnline = false;
    this.pending = false;
    this.stallMs = STALL_MS;
    this.skipRun = 0;
    this.counts = {errors: 0, stalls: 0, reloads: 0, recovered: 0, skipped: 0, offlineSkips: 0};
    globalThis.addEventListener?.('online', () => this.onOnline());
  }

  watch(el) {
    el.addEventListener('error', () => this.failed(el));
    el.addEventListener('waiting', () => this.waiting(el));
    el.addEventListener('stalled', () => this.waiting(el));
    el.addEventListener('progress', () => { if (el === this.p.audio) this.lastData = this.now(); });
    el.addEventListener('timeupdate', () => this.tick(el));
    // A seek's target is where a reload goes, should the seek's data never come.
    el.addEventListener('seeking', () => { if (el === this.p.audio) this.pos = this.seekTo(el) ?? el.currentTime; });
  }

  /**
   * Where a seek not landed yet is going (media s), else null: the player's own (fading out before the
   * jump), a streamed song's (its data on its way, the element still where it was), or a reload this guard
   * asked for (on iOS Safari a reloaded source's 'seeking' does not always report it).
   */
  seekTo(el) {
    const p = this.p, ms = p.seekTarget, to = el._stream?.feed?.seekTo;
    if (ms !== null && ms !== undefined) return (ms + (p.track?.startMs || 0)) / 1000;
    if (to !== null && to !== undefined) return to;
    return this.reloadTo ?? null;
  }

  /** Reloads the track where it was; until the deck plays there, that is where it is. */
  reload() {
    this.reloadTo = this.pos;
    this.p.reloadAt(this.pos);
  }

  /** A new track: earlier failures are forgotten. */
  reset(pos = 0) {
    this.cancelAuto();
    clearTimeout(this.timer);
    clearInterval(this.stallTimer);
    this.timer = this.stallTimer = 0;
    this.attempts = 0;
    this.pending = false;
    this.goodSince = 0;
    this.pos = pos;
    this.reloadTo = null;
    this.lastData = this.now();
    this.waitingOnline = false;
  }

  note(type, data) {
    this.p.ctx.playbackLog?.log?.(type, data);
  }

  tick(el) {
    if (el !== this.p.audio || el.seeking || el.readyState < 2) return;
    // (A reload has landed once its deck has data and is not seeking.)
    this.reloadTo = null;
    this.pos = this.seekTo(el) ?? el.currentTime;
    if (el.paused) return;
    const t = this.now();
    this.goodSince ||= t;
    if (t - this.goodSince > HEALTHY_MS) {
      if (this.attempts) { this.counts.recovered++; this.note('recovered', {after: this.attempts}); }
      this.attempts = 0;
      this.skipRun = 0;
    }
  }

  failed(el) {
    const p = this.p;
    // A deck let go of its source, or loads one no longer wanted; or a stream's failure the player has
    // already answered with a reload (player.js streamFailed).
    if (!el.getAttribute('src') || this.now() < (this.quietUntil ?? 0)) return;
    if (el !== p.audio) { if (p.preloaded?.el === el) p.dropPreload(); return; }
    this.counts.errors++;
    this.goodSince = 0;
    this.note('stream_error', {code: el.error?.code ?? 0, message: String(el.error?.message ?? '').slice(0, 120), atMs: Math.round(this.pos * 1000)});
    this.schedule(el, 'error');
  }

  waiting(el) {
    // A 'stalled' during a wait already watched does not restart its clock.
    if (el !== this.p.audio || !this.p.playing || this.stallTimer) return;
    this.goodSince = 0;
    const since = this.now();
    let idleSince = 0;
    this.stallTimer = setInterval(() => {
      if (el !== this.p.audio || !this.p.playing || el.paused || el.readyState >= 3 || el.error) { clearInterval(this.stallTimer); this.stallTimer = 0; return; }
      const link = el._stream?.feed?.link?.();
      if (link) {
        // (Offline, a reader waiting to try again is no reason to wait here: a coming song's offline copy may play.)
        if (link.busy && !(link.retrying && !this.online())) { idleSince = 0; return; }
        if (this.now() - (idleSince ||= this.now()) < IDLE_MS) return;
        if (this.reloadedAt && this.now() - this.reloadedAt < RELOAD_GAP_MS * Math.max(1, this.attempts)) return;
      } else if (this.now() - Math.max(this.lastData, since) < this.stallMs) return;
      clearInterval(this.stallTimer);
      this.stallTimer = 0;
      this.counts.stalls++;
      this.note('stall', {atMs: Math.round(this.pos * 1000), readyState: el.readyState});
      this.schedule(el, 'stall');
    }, 1000);
  }

  /** Whether the track's offline copy can take over: there is one, and the deck is not playing it. */
  copyFor(el) {
    const cache = this.p.ctx.audioCache;
    return !!cache?.has(this.p.track?.src) && !cache.sourceOf(el.currentSrc);
  }

  schedule(el, reason) {
    const p = this.p;
    if (this.timer) return;
    if (!p.playing) { this.pending = true; return; }
    // The track's own offline copy takes over at once, online or not.
    const copy = this.copyFor(el);
    // Offline without it: a coming track with an offline copy plays; else wait for the network.
    if (!copy && !this.online()) {
      if (this.offlineSkip()) return;
      this.waitingOnline = true;
      this.note('offline_wait');
      return;
    }
    // Online and failing again and again: the player stops trying and says so (Play tries again).
    if (this.attempts >= GIVE_UP && !copy) { this.giveUp(); return; }
    const n = this.attempts++;
    const delay = copy || (n === 0 && reason === 'stall') ? 0 : RETRY_MS[Math.min(n, RETRY_MS.length - 1)];
    this.timer = setTimeout(() => { this.timer = 0; this.recover(el, reason); }, delay);
  }

  /** Offline and the track has no copy: on to the next track while one ahead has a copy. */
  offlineSkip() {
    const p = this.p, cache = p.ctx.audioCache;
    if (!cache || cache.has(p.track?.src)) return false;
    let ahead = false;
    for (let k = 1; k <= AHEAD && !ahead; k++) ahead = cache.has(p.trackAt(k)?.src);
    if (!ahead || this.skipRun >= AHEAD) return false;
    this.skipRun++;
    this.counts.offlineSkips++;
    this.note('offline_skip', {track: p.track?.id});
    p.skipTrack();
    return true;
  }

  async recover(el, reason) {
    const p = this.p, t = p.track, cache = p.ctx.audioCache, code = el.error?.code ?? 0;
    if (el !== p.audio || !t) return;
    if (!p.playing) { this.pending = true; return; }
    // A file that will not decode (or is not a supported format): a bad offline copy goes and the stream
    // is tried; a stored file is skipped.
    const undecodable = code === 3 || code === 4;
    if (undecodable && cache?.sourceOf(el.currentSrc)) {
      await cache.forget(t.src);
      this.note('copy_dropped', {track: t.id});
    } else if (undecodable && !/^https?:/.test(t.src || '')) { this.skip(t); return; }
    const copy = this.copyFor(el);
    if (!copy && !this.online()) {
      this.attempts = Math.max(0, this.attempts - 1);
      this.schedule(el, reason);
      return;
    }
    // Failing again and again with the network up (sooner for a file that will not decode): does the file itself answer?
    if (!copy && (this.attempts > PROBE_AFTER || (undecodable && this.attempts > 1))) {
      const answer = await this.probe(t.src, p.ctx.audioHeads?.kept?.get(t.src)?.head ?? 0);
      if (el !== p.audio || t !== p.track) return;
      // Refused for want of a session: the player stops and sign-in is asked for (library/access.js).
      if (answer === 'signed-out' && p.ctx.access) { p.ctx.access.signedOut(); return; }
      if (answer === 'gone' || (answer === 'answers' && el.error && el.error.code !== 2)) { this.skip(t); return; }
    }
    this.counts.reloads++;
    this.note('reload', {reason, attempt: this.attempts, atMs: Math.round(this.pos * 1000)});
    this.lastData = this.reloadedAt = this.now();
    this.reload();
  }

  /** The track will not play: the next one does ("Failed to play"), unless too many have failed in a row. */
  skip(t) {
    this.counts.skipped++;
    this.note('skip', {track: t?.id});
    const p = this.p, str = k => p.ctx.res?.stringByName(k) ?? k;
    p.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', p, {title: str('failed_to_play'), line2: t?.title ?? ''});
    if (++this.skipRun > SKIP_RUN) { this.skipRun = 0; p.pause(); return; }
    p.skipTrack();
  }

  /**
   * The stream keeps failing with the network up: the player pauses with a toast, and Play reloads the track where
   * it was; so does the network coming back within AUTO_RESUME_MS, if nothing was pressed meanwhile (autoResume).
   */
  giveUp() {
    const p = this.p;
    this.counts.gaveUp = (this.counts.gaveUp ?? 0) + 1;
    this.note('gave_up', {after: this.attempts, atMs: Math.round(this.pos * 1000)});
    this.attempts = 0;
    p.pause();
    this.pending = true;
    p.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', p, {title: 'Lost the connection', line2: 'Tap play to try again'});
    this.armAuto();
  }

  /** The pause for a lost connection waits for the network: the file is asked now and then, and at 'online'. */
  armAuto() {
    const p = this.p, t = p.track;
    if (!t) return;
    this.cancelAuto();
    const until = this.now() + AUTO_RESUME_MS, sleep = !!p.sleep;
    const auto = this.auto = {track: t, until, sleep, timer: 0, asking: false};
    const look = async () => {
      if (this.auto !== auto) return;
      auto.timer = 0;
      // Nothing more to wait for: the window passed, the song changed, it plays, or a sleep timer ran out meanwhile.
      if (this.now() > until || p.track !== t || p.playing || (sleep && !p.sleep)) { this.cancelAuto('over'); return; }
      if (!auto.asking && this.online()) {
        auto.asking = true;
        const answer = await this.probe(t.src, p.ctx.audioHeads?.kept?.get(t.src)?.head ?? 0).catch(() => 'unreachable');
        auto.asking = false;
        if (this.auto !== auto) return;
        if (answer === 'answers' && p.track === t && !p.playing) {
          this.auto = null;
          this.counts.autoResumed = (this.counts.autoResumed ?? 0) + 1;
          this.note('auto_resume', {after: Math.round((this.now() - (until - AUTO_RESUME_MS)) / 1000)});
          p.ctx.bus.post('bus_gui', 'cmd_gui_close_toast', p, {});
          p.play('auto');
          return;
        }
      }
      auto.timer = setTimeout(look, AUTO_PROBE_MS);
    };
    auto.look = look;
    auto.timer = setTimeout(look, AUTO_PROBE_MS);
  }

  /** A press (play, pause, another song) or the end of its window: no play by itself after a lost connection. */
  cancelAuto(why = '') {
    const a = this.auto;
    if (!a) return;
    this.auto = null;
    clearTimeout(a.timer);
    if (why) this.note('auto_resume_off', {why});
  }

  /** Play pressed while it plays and nothing is heard: the next try is now. Whether anything was tried. */
  kick() {
    const p = this.p, el = p.audio;
    if (!p.playing || !el || el.ended || (!el.paused && el.readyState >= 3)) return false;
    this.waitingOnline = false;
    // A streamed song's reader on it (its wait to try again ended by the player: track.js retryNow): it goes on.
    if (el._stream?.feed?.link?.()?.busy && !el.error) return true;
    clearTimeout(this.timer);
    this.timer = 0;
    this.attempts = Math.max(0, this.attempts - 1);
    this.recover(el, 'kick');
    return true;
  }

  /** Back online: a deck that failed or waits tries again now (a streamed song's reader by itself, first). */
  onOnline() {
    const p = this.p, el = p.audio;
    // A pause for a lost connection: the file is asked now.
    if (this.auto && !this.auto.timer) this.auto.look?.();
    else if (this.auto) { clearTimeout(this.auto.timer); this.auto.timer = setTimeout(() => this.auto?.look?.(), 1500); }
    const stuck = el && (el.error || (p.playing && el.readyState < 3));
    if (!this.waitingOnline && !stuck) return;
    this.waitingOnline = false;
    clearTimeout(this.timer);
    this.timer = 0;
    this.attempts = 0;
    this.note('online');
    if (!p.playing || !stuck) return;
    if (!el._stream || el.error) { this.recover(el, 'online'); return; }
    // A streamed song: its reader tries again at 'online' (track.js); a reload only if nothing comes of it.
    this.timer = setTimeout(() => {
      this.timer = 0;
      if (el === p.audio && p.playing && el.readyState < 3 && !el._stream?.feed?.link?.()?.busy) this.recover(el, 'online');
    }, 3000);
  }

  /** Play after a failure that waited for it: the track reloads where it was. Returns true when it did. */
  resume() {
    const el = this.p.audio;
    this.cancelAuto();
    if (!this.pending && !el?.error) return false;
    this.pending = false;
    this.attempts = 0;
    this.reload();
    return true;
  }

  summary() {
    return {...this.counts, attempts: this.attempts, waitingOnline: this.waitingOnline, autoResume: !!this.auto};
  }
}
