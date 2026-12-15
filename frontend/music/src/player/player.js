// Playback model: the queue, the current track, play state and position, with
// the reference's player command/state messages on the message bus.
// bus_player_cmd carries commands in; bus_player carries state changes out.
import {trackTitle, artistLabel, albumLabel} from '../library/labels.js';
import {DeckFader, DECLICK_MS, fadePrefs, leftMs, gaplessPair, replayGainOf, AUTO_NONE, AUTO_NON_GAPLESS, AUTO_SHUFFLED, MANUAL_SHORT, MANUAL_CROSSFADE} from './fades.js';
import {listKeyOf, categoryKey, KEEP_TRACK} from '../library/list-memory.js';
import {offlinePlan, offlineAhead} from '../library/audio-cache.js';
import {headOf, HEAD_S} from '../library/heads.js';
import {StreamGuard} from './stream-guard.js';
import {waitLinkFree} from './link-free.js';
import {djOrder, DJ_AHEAD, SHUFFLE_DJ, stepOver} from '/th/music/dj.js';
import {PlayHistory} from './play-history.js';
import {QueueMoves} from './queue-moves.js';
import {Keeper} from './keeper.js';

// The streaming path (th/music/stream/deck.js, MUSIC.md §5): loaded on its own, so the player starts
// and plays as before if it can't load (offline before it was ever fetched).
let stream = null;
import('/th/music/stream/deck.js').then(m => { stream = m; }, () => {});

// Reference mode enums (integers SHUFFLE_* / REPEAT_*).
export const SHUFFLE_NONE = 0, SHUFFLE_ALL = 1, SHUFFLE_SONGS = 2, SHUFFLE_CATS = 3, SHUFFLE_SONGS_AND_CATS = 4;
export const REPEAT_NONE = 0, REPEAT_ON = 1, REPEAT_ADVANCE = 2, REPEAT_SONG = 3, SINGLE_SONG = 4, REPEAT_ADVANCE_AND_STOP = 5;
export const STATE_STOPPED = 0, STATE_PLAYING = 1, STATE_PAUSED = 2;

/** Reference time label: m:ss, or h:mm:ss from an hour; "-:--" for unknown. */
export function formatTime(seconds, unknownIfZero = false) {
  if (seconds < 0 || (seconds === 0 && unknownIfZero)) return '-:--';
  const s = seconds % 60;
  let out;
  if (seconds < 3600) out = Math.trunc(seconds / 60) + ':';
  else {
    const m = Math.trunc(seconds / 60) % 60;
    out = Math.trunc(seconds / 3600) + ':' + (m < 10 ? '0' : '') + m + ':';
  }
  return out + (s < 10 ? '0' : '') + s;
}

export const msToLabelSeconds = ms => Math.trunc((ms + 500) / 1000);

const fisherYates = a => {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/**
 * Shuffle order (ie.W): with shuffle_random_factor y < 1 and more than 4
 * tracks, the tracks played longest ago come first — those with played_at at
 * or below a threshold (the played_at at offset round(n·y) in played_at
 * order; from 10000 tracks min + (max − min)·y), each part shuffled.
 * y = 1 shuffles fully.
 */
/** A CUE track's start in its disc image (F77); 0 for other tracks. */
const rangeStart = t => t?.startMs || 0;
/** A song in the flight recorder's report (th/report/fields.js `song`): a short hash of its id, never its title. */
export function songTag(t) {
  const s = String(t?.id ?? '');
  if (!s) return undefined;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
// The next track loads on the idle deck this long before the playing one ends (s); a song skipped
// earlier costs nothing of the next one. Offline copies wait until a track has been listened to this
// long (or its last LISTENED_S): skipped songs cost no copies.
const PRELOAD_S = 30, LISTENED_S = 30;
// The songs ahead whose first seconds are kept ready (library/heads.js); they download once the
// playing song has this much of its stream ahead (or all of it), and wait while it rebuffers (s).
const HEADS_AHEAD = 3, HEADS_AFTER_BUFFERED_S = 10;
// A streamed song whose head is downloading when it starts waits this long at most for it.
const START_HEAD_WAIT_MS = 1200;
// A manual track change: the outgoing track waits at most this long for the incoming one to sound
// before it fades out (ms). A start on the phone (a head) or a usual network sounds within it, and
// the two cross-fade exactly; a slower one does not leave the old track heard meanwhile.
const MANUAL_WAIT_MS = 500;
// A deck that makes way (a skip, a reload) before the deck taking over has sounded plays on, silent,
// until that one sounds, at most this long (ms): Android keeps a page's media session, and with it the
// lock screen and the headset's buttons, only while one of its elements plays.
const HOLD_MS = 12000;
// The keeper (keeper.js) starts this long before a song's end when nothing else plays (s): the session then has an
// element playing through the change, or the pause, that follows (Chrome drops an element as its song ends).
const KEEP_LEAD_S = 2;
// A song larger than this is not kept whole as it streams (played-cache.js): a long mix would be held in memory
// three times over meanwhile, and a background page that size is one Android lets go of first.
const KEEP_WHOLE_BYTES = 40 * 1024 * 1024;
// Gapless: the preloaded next track starts this long before the playing one ends, held in the engine (s).
const SPLICE_LEAD = 0.5;
// Half the length of Chrome's resampler kernel (SincResampler, 64 taps for Web Audio's requests), in input frames.
const RESAMPLER_HALF = 32;
/** The rate a track decodes at (Opus always at 48 kHz); 0 when unknown. */
const decodeRate = t => t?.format === 'OPUS' ? 48000 : t?.sampleRate || 0;

export function shuffleOrder(tracks, factor) {
  const n = tracks.length, idx = [...Array(n).keys()];
  const y = Math.max(0, Math.min(1, Number.isFinite(+factor) ? +factor : 0.5));
  if (y >= 1 || n <= 4) return fisherYates(idx);
  const played = i => +(tracks[i].lastPlayed || 0);
  let thr;
  if (n >= 10000) {
    let lo = Infinity, hi = -Infinity;
    for (const i of idx) { const p = played(i); if (p < lo) lo = p; if (p > hi) hi = p; }
    thr = lo + Math.trunc((hi - lo) * y);
  } else {
    const sorted = idx.map(played).sort((a, b) => a - b);
    thr = sorted[Math.min(n - 1, Math.round(n * y))];
  }
  const older = idx.filter(i => played(i) <= thr), newer = idx.filter(i => played(i) > thr);
  return [...fisherYates(older), ...fisherYates(newer)];
}

export class Player {
  constructor(ctx) {
    this.ctx = ctx;
    this.queue = [];
    this.index = -1;
    // The Queue (ui1; notebook F65): entries {track, created, played}. An
    // entry is unplayed until its track starts playing after it was added.
    // In queue mode the entries are the playing list and savedNP is the list
    // to return to.
    this.entries = [];
    this.queueMode = false;
    this.savedNP = null;
    // mHasPendingQueue: set when entries change while another list plays,
    // cleared when the Queue starts or ends (see pendingQueue).
    this.hasPendingQueue = false;
    this.state = STATE_STOPPED;
    this.shuffle = 0;
    this.repeat = 1;
    // Two media elements (decks): a crossfade plays the next track on the
    // other one while this one fades out. this.audio is the current deck.
    this.decks = typeof Audio === 'function' ? [new Audio(), new Audio()] : [];
    this.audio = this.decks[0] ?? null;
    this.fader = new DeckFader(ctx);
    // The URL each deck plays (a blob URL of an offline copy is released with the deck).
    this.deckUrl = new Map();
    /** Songs whose stream gave up this session: they play from the plain element. */
    this.noStream = new Set();
    // The next track, loaded on the idle deck ahead of time: {track, el, ready}.
    this.preloaded = null;
    this.guard = new StreamGuard(this);
    // Songs Up next passes over this time round, per list (Set of list indices).
    this.skips = new WeakMap();
    // Tracks without a media source play on a virtual clock (demo content).
    this.virtualStart = 0;
    this.virtualPos = 0;
    // When playback last stopped (Date.now(); 0 while it plays): home's updates wait on a song paused lately.
    this.idleSince = Date.now();
    // A deck kept loaded and paused through a track change made while paused (keepAnchor): the phone's
    // session hangs on it until another deck plays.
    this.anchor = null;
    // The session's silent keeper (keeper.js): between songs, at a pause at a song's end, after an error.
    this.keeper = this.decks.length ? new Keeper({
      log: (act, fields) => this.report(act, fields),
      // The system paused it while it held the session playing (a call): as a system pause of the playing deck.
      onSystemPause: () => { if (this.state === STATE_PLAYING) this.systemPaused(); },
      // The system resumed it (the call ended): the player plays again.
      onSystemPlay: () => { if (this.state !== STATE_PLAYING && this.track) this.play('system'); },
    }) : null;
    for (const el of this.decks) {
      // Nothing loads until it plays (opening the app costs no audio); playing, the stream buffers ahead.
      el.preload = 'none';
      // CORS media so the DSP and visualization can process remote streams.
      el.crossOrigin = 'anonymous';
      el.addEventListener('ended', () => {
        el._endedAt = performance.now();
        // (Chrome lets the session go with an element whose song ended: the keeper holds it, before the change.)
        if (el === this.audio) { this.keepSession('end'); this.endHeard(el); }
      });
      // Whether the deck's current source has started playing (a change before that replaces it).
      el.addEventListener('playing', () => { el._heard = true; if (el === this.audio) this.releaseHeld(); this.sounded(el); });
      el.addEventListener('emptied', () => { el._heard = false; });
      el.addEventListener('loadstart', () => { el._heard = false; });
      // An error lets the session go with the deck: the keeper holds it while the track reloads.
      el.addEventListener('error', () => { if (el === this.audio && el.getAttribute('src')) this.keepSession('error'); });
      el.addEventListener('timeupdate', () => { if (el === this.audio) { this.checkRangeEnd(); this.checkPlayed(); this.checkCrossfade(); this.checkPreload(); this.checkGapless(); this.checkKeeper(); } });
      // Paused or resumed by the system (a call, headphones unplugged, the
      // notification): the player follows; a resume fades in.
      el.addEventListener('pause', () => {
        if (el._selfPause) { el._selfPause = false; return; }
        if (this.state !== STATE_PLAYING || !el.getAttribute('src')) return;
        // The playing deck, or the next one held in the engine (the only one still playing in the last tail);
        // not one that reached its end (which pauses it).
        if ((el === this.audio || this.splicing?.el === el || this.held?.el === el) && !el.ended) this.systemPaused();
      });
      // A stall near the end would look like the track's end to the engine: no join then.
      // The next songs' heads wait meanwhile: the playing song's stream comes first.
      el.addEventListener('waiting', () => {
        if (el !== this.audio) return;
        if (this.splicing) this.cancelSplice();
        if (this.state === STATE_PLAYING) this.ctx.audioHeads?.hold?.(true, this.streams(this.track) ? this.track.src : null);
      });
      // The playing song sounds (again): the next songs' heads follow once it has a stream ahead.
      el.addEventListener('playing', () => { if (el === this.audio) this.headsSoon(1500); });
      el.addEventListener('play', () => {
        if (el !== this.audio || this.state === STATE_PLAYING || !el.getAttribute('src')) return;
        this.ctx.dsp?.resume();
        // A failure that waited for play: the track reloads where it was.
        if (this.guard.pending || el.error) { this.setState(STATE_PLAYING); this.guard.resume(); return; }
        this.fader.set(el, 0);
        this.fader.ramp(el, 1, DECLICK_MS, null, {curve: 'smooth', gate: true});
        this.setState(STATE_PLAYING);
      });
      this.guard.watch(el);
      el.addEventListener('loadedmetadata', () => this.lengthFrom(el));
    }
    ctx.bus.subscribe('bus_player_cmd', (msg, src, data) => this.command(msg, data ?? {}));
    // A picked cover for the playing track shows at once.
    ctx.bus.subscribe('bus_data', (msg, src, d) => {
      const t = this.track;
      if (msg !== 'msg_data_art_changed' || !t || !d?.tracks?.some(x => x.id === t.id)) return;
      t.art = null;
      ctx.library?.artFor(t).then(art => { if (this.track === t) { t.art = art; this.post('msg_player_track_changed', {track: t, meta: true}); } });
    });
    // The offline copies follow what comes next (after a track change, once it has started).
    ctx.bus.subscribe('bus_player', (msg, src, d) => {
      if (msg === 'msg_player_track_changed' && !d?.meta) { this.offlineSoon(4000); this.headsSoon(1500); }
      else if (msg === 'msg_player_playing_state_changed' && this.state === STATE_PLAYING) this.headsSoon(1500);
      else if (/^msg_player_(queue_changed|category_changed|shuffle_mode_changed|repeat_mode_changed)$/.test(msg)) { this.offlineSoon(1000); this.headsSoon(1000); }
    });
    globalThis.navigator?.connection?.addEventListener?.('change', () => this.offlineSoon(1000));
    // ReplayGain settings apply to the playing track at once.
    ctx.bus.subscribe('bus_app', (msg, src, d) => {
      if (msg === 'msg_app_setting_changed' && /^rg_/.test(d?.key ?? '') && this.audio && this.isMedia(this.track)) this.ctx.dsp?.setReplayGain?.(this.audio, replayGainOf(this.ctx, this.track), this.track);
      // Data saver on: downloads ahead stop at once; off: they follow the queue again.
      if (msg === 'msg_app_setting_changed' && d?.key === 'cp_data_saver') { this.wantOffline(); this.wantHeads(); }
    });
    // What was heard (Previous, History): player/play-history.js.
    this.history = new PlayHistory(this);
    ctx.player = this;
  }

  get track() {
    return this.queue[this.index] ?? null;
  }

  /**
   * The library's records after a change (an index refresh makes new ones):
   * the playing list, the Queue's entries and the list to return to take
   * their tracks' current records by id, so the playing track shows the
   * index's new data (its waveform) and matches the library's lists again.
   * Playback goes on.
   */
  adoptRecords(byId) {
    const swap = t => (t && byId.get(t.id)) || t;
    const before = this.track;
    if (this.queue.some(t => t && byId.get(t.id) && byId.get(t.id) !== t)) this.queue = this.queue.map(swap);
    for (const e of this.entries) e.track = swap(e.track);
    if (this.savedNP?.queue) this.savedNP.queue = this.savedNP.queue.map(swap);
    const now = this.track;
    if (!now || now === before) return;
    // Runtime data the old record had loaded stays with the track.
    now.art ??= before?.art;
    this.ctx.library?.ensureWave?.(now);
    this.post('msg_player_track_changed', {track: now, meta: true});
  }

  /** The Queue's tracks in entry order (the Queue list). */
  get userQueue() {
    return this.entries.map(e => e.track);
  }

  /**
   * state_player_queue_counter (k51): "position / total" while the Queue
   * plays, else "played / total" (ui1.w1), "empty" without entries.
   */
  queueCounter(emptyText) {
    const n = this.entries.length;
    if (!n) return emptyText;
    if (this.queueMode) {
      const at = this.entries.findIndex(e => e.track === this.track);
      if (at >= 0) return `${at + 1} / ${n}`;
    }
    return `${n - this.unplayedCount} / ${n}`;
  }

  get unplayedCount() {
    return this.entries.reduce((n, e) => n + (e.played ? 0 : 1), 0);
  }

  /**
   * The Queue waits to start while another list plays (mHasPendingQueue):
   * only after entries were added there, or at startup. A Queue left by
   * playing another list does not come back on its own.
   */
  get pendingQueue() {
    return this.hasPendingQueue && !this.queueMode && this.unplayedCount > 0;
  }

  /** queue_start: 1 immediately, 2 after the current song (default), 3 after the current list. */
  get queueStart() {
    return +(this.ctx.pref?.('queue_start') ?? 2) || 2;
  }

  /**
   * Repeat modes that wrap the list: repeat on, and advance when there is no
   * category to advance to (the reference's next(): a plain files list).
   */
  get wraps() {
    return this.repeat === REPEAT_ON || (this.repeat === REPEAT_ADVANCE && !this.category);
  }

  /** Category navigation: a queue from a category's list, not in shuffle-all mode. */
  get categoryNavigable() {
    return this.queueMode || (!!this.category && this.shuffle !== SHUFFLE_ALL);
  }

  /** Title of the category rel steps away (wrapping), or null. */
  categoryTitle(rel) {
    const c = this.category;
    if (!this.categoryNavigable) return null;
    // In the Queue the neighbouring "category" is leaving it (qq0.n: exit_queue).
    if (this.queueMode) return rel === 0 ? this.ctx.res?.stringByName('queue') ?? 'Queue' : this.ctx.res?.stringByName('exit_queue') ?? 'Leave queue';
    const n = c.source.count;
    if (n < 2 && rel !== 0) return null;
    const order = this.categoryOrder(), pos = order.indexOf(c.index);
    const i = order[((pos + rel) % n + n) % n];
    return c.source.groups?.[i]?.title ?? c.source.sectionTitle?.(i) ?? null;
  }

  /**
   * Plays the next category's first track (nextCategory): wraps to the first
   * category when wrap and there are at least two; returns false at the end.
   */
  nextCategory(wrap = true) {
    const c = this.category;
    if (this.queueMode) return this.exitQueue();
    if (!this.categoryNavigable) return false;
    const n = c.source.count, order = this.categoryOrder();
    let pos = order.indexOf(c.index) + 1;
    if (pos >= n) { if (!wrap || n <= 1) return false; pos = 0; }
    return this.loadCategory(order[pos], false);
  }

  /** Plays the previous category (prevCategory, always wrapping), from its last track when last. */
  prevCategory(last = false) {
    const c = this.category;
    if (this.queueMode) return this.exitQueue();
    if (!this.categoryNavigable) return false;
    const n = c.source.count;
    if (n <= 0) return false;
    const order = this.categoryOrder(), pos = order.indexOf(c.index);
    return this.loadCategory(order[pos > 0 ? pos - 1 : n - 1], last);
  }

  /**
   * Plays the first or last category (playFirstCategory / playLastCategory)
   * and tells so with a toast.
   */
  edgeCategory(last) {
    const c = this.category;
    if (!c || !this.categoryNavigable || c.source.count <= 0) return false;
    if (!this.loadCategory(last ? c.source.count - 1 : 0, false)) return false;
    const name = last ? 'jumped_to_last_category' : 'jumped_to_first_category';
    this.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', this, {title: this.ctx.res?.stringByName(name) ?? name});
    return true;
  }

  loadCategory(i, last) {
    const c = this.category, tracks = c.source.tracksAt(i);
    if (!tracks?.length) return false;
    const playing = this.state === STATE_PLAYING;
    // A folder or playlist with List Position starts at its memorized entry
    // (pi1.loadFilesCursorFromCatCursor → moveFilesCursorToListMemorizedPosition; F46).
    const first = last ? tracks.length - 1 : this.ctx.listMemory?.start(listKeyOf(c.source.groups?.[i]), tracks, 0) ?? 0;
    this.setQueue(tracks, first, {source: c.source, index: i});
    if (playing) this.play();
    return true;
  }

  /** Songs play shuffled in Shuffle All / Songs / Songs and Categories (Shuffle Categories keeps them in order). */
  get songsShuffled() {
    return this.shuffle !== SHUFFLE_NONE && this.shuffle !== SHUFFLE_CATS;
  }

  /** Categories advance in a shuffled order in Shuffle Categories / Songs and Categories. */
  get catsShuffled() {
    return this.shuffle === SHUFFLE_CATS || this.shuffle === SHUFFLE_SONGS_AND_CATS;
  }

  /** Play order: the queue order, or a permutation when shuffling (current track first). */
  ensureOrder() {
    const n = this.queue.length;
    // DJ (th/music/dj.js): DJ_AHEAD songs are planned at a time; near their end, plan again.
    const djDue = this.shuffle === SHUFFLE_DJ && (this.order?.indexOf(this.index) ?? 0) >= DJ_AHEAD - 5;
    if (!djDue && this.order?.length === n && this.orderShuffle === this.shuffle && this.orderQueueMode === this.queueMode) return;
    let order = [...Array(n).keys()];
    // The Queue always plays in the order the owner chose (owner, 2026-11-25): shuffle and the DJ
    // order only the list; queue_no_shuffle is always so now.
    if (this.songsShuffled && !this.queueMode) {
      order = this.shuffle === SHUFFLE_DJ ? djOrder(this.queue, this.index) : shuffleOrder(this.queue, +(this.ctx.pref?.('shuffle_random_factor') ?? 0.5));
      const at = order.indexOf(this.index);
      if (at > 0) [order[0], order[at]] = [order[at], order[0]];
    }
    this.order = order;
    this.orderShuffle = this.shuffle;
    this.orderQueueMode = this.queueMode;
  }

  /** Category play order: shuffled (current first) in the category shuffle modes, else in order. */
  categoryOrder() {
    const c = this.category, n = c?.source.count ?? 0;
    const key = c ? `${n}|${this.shuffle}` : null;
    if (this.catOrder && this.catOrderKey === key && this.catOrderSource === c?.source) return this.catOrder;
    let order = [...Array(n).keys()];
    if (this.catsShuffled && n > 1) {
      const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      // A source may put some categories first (cg1.W: the playing level's folders), the current one leading.
      const first = c.source.shuffleFirst;
      order = first ? [...shuffle([...first].filter(i => i !== c.index)), ...shuffle(order.filter(i => !first.has(i) && i !== c.index))] : shuffle(order.filter(i => i !== c.index));
      order.unshift(c.index);
    }
    this.catOrder = order;
    this.catOrderKey = key;
    this.catOrderSource = c?.source ?? null;
    return order;
  }

  /** Queue index rel steps away in play order (null past the ends unless wrapping). */
  indexAt(rel, wrap = this.wraps) {
    const n = this.queue.length;
    if (!n) return null;
    this.ensureOrder();
    // Songs rated "never" (1) are passed over (th/music/dj.js stepOver), and those Up next skips this time.
    const skips = this.skips.get(this.queue);
    return stepOver(this.order, this.order.indexOf(this.index), rel, wrap, i => this.queue[i]?.rating === 1 || !!skips?.has(i));
  }

  /**
   * Track rel steps away in play order: queued tracks come right after the
   * current one. The pagers ask with list = true: the song step(rel) would
   * really play (a queued song, a wrap; owner, 2026-11-25), or null where
   * it would play another category or nothing (the decor page shows).
   */
  trackAt(rel, list = false) {
    if (rel === 0) return this.track;
    if (list) return this.previewAt(rel);
    const wrap = this.wraps;
    const at = i => (i === null ? null : this.queue[i] ?? null);
    // The Queue starts after the current song (queue_start 1 or 2): its
    // unplayed entries come next.
    if (rel > 0 && this.pendingQueue && this.queueStart !== 3) {
      const next = this.entries.filter(e => !e.played);
      if (rel <= next.length) return next[rel - 1].track;
      return at(this.indexAt(rel - next.length, wrap));
    }
    return at(this.indexAt(rel, wrap));
  }

  post(msg, data) {
    this.ctx.bus.post('bus_player', msg, this, data);
  }

  /**
   * Sets the play queue. category is the list of categories the tracks came
   * from ({source, index}: a library list with tracksAt(i) and titles) for
   * category navigation, or null.
   */
  setQueue(tracks, index = 0, category = null, autoplay = false) {
    this.queue = tracks;
    this.category = category;
    // Another list leaves queue mode (the files entity is no longer the Queue); the songs queued and
    // not played yet play after this song (owner, 2026-11-25).
    if (!this.enteringQueue) { this.queueMode = false; this.savedNP = null; this.keepQueued(); }
    this.index = Math.max(0, Math.min(index, tracks.length - 1));
    if (!this.enteringQueue) this.widenForShuffleAll(false);
    this.post('msg_player_category_changed');
    this.order = null;
    this.load(this.index, autoplay);
  }

  /**
   * Shuffle All plays every song of every category of the playing list (the reference's "Shuffle All
   * Available Songs"; the other modes stay inside a category or go through them in turn): the list
   * widens to all of them around the playing song. Leaving the mode narrows it to the category that
   * song is in. Playback goes on either way.
   */
  widenForShuffleAll(tell = true) {
    const c = this.category, t = this.track;
    if (this.queueMode || !c?.source?.tracksAt || !t) return;
    const told = () => { this.order = null; if (tell) { this.post('msg_player_category_changed'); this.post('msg_player_track_changed', {track: t, meta: true}); } };
    if (this.shuffle === SHUFFLE_ALL && !c.spans) {
      const parts = [];
      for (let i = 0; i < c.source.count; i++) parts.push(c.source.tracksAt(i) ?? []);
      const all = parts.flat();
      if (all.length <= this.queue.length) return;
      let at = this.index;
      for (let i = 0; i < c.index; i++) at += parts[i].length;
      if (all[at] !== t) at = all.indexOf(t);
      if (at < 0) return;
      this.queue = all;
      this.index = at;
      this.category = {...c, spans: parts.map(p => p.length)};
      told();
    } else if (this.shuffle !== SHUFFLE_ALL && c.spans) {
      let i = 0, start = 0;
      while (i < c.spans.length - 1 && this.index >= start + c.spans[i]) start += c.spans[i++];
      const tracks = c.source.tracksAt(i) ?? [], at = tracks.indexOf(t);
      if (at < 0) return;
      this.queue = tracks;
      this.index = at;
      this.category = {source: c.source, index: i};
      told();
    }
  }

  /**
   * A track picked from the playing list (onItemClick): the shuffle order is
   * kept with no_reshuffle, and for lists over 20000 tracks with
   * no_reshuffle_for_large_lists; otherwise the list starts over (a new
   * shuffle). Returns false when the list is not the playing one.
   */
  selectInList(tracks, index, category) {
    const same = tracks === this.queue || (tracks.length === this.queue.length && tracks.every((t, i) => t.id === this.queue[i]?.id));
    if (!same || this.queueMode || !this.songsShuffled || !this.order) return false;
    const keep = !!this.ctx.pref?.('no_reshuffle') || (this.ctx.pref?.('no_reshuffle_for_large_lists') !== false && tracks.length > 20000);
    if (!keep) return false;
    this.category = category ?? this.category;
    this.load(index, this.state === STATE_PLAYING);
    return true;
  }

  /**
   * A new list around the playing track without restarting it (a list tap on
   * the playing track without list_action_resets): the queue, category and
   * shuffle order change, playback goes on.
   */
  adoptQueue(tracks, index, category = null) {
    this.queue = tracks;
    this.category = category;
    this.index = Math.max(0, Math.min(index, tracks.length - 1));
    this.order = null;
    this.queueMode = false;
    this.savedNP = null;
    this.keepQueued();
    this.widenForShuffleAll(false);
    this.post('msg_player_category_changed');
    this.post('msg_player_track_changed', {track: this.track, meta: true});
  }

  /** `free`: both decks let go, whatever played (Stop): no deck is kept for the phone's session (keepAnchor). */
  load(index, autoplay, {free = false} = {}) {
    // A playing media track crossfades into the next one when the fade
    // settings ask for it (automatic advance armed by checkCrossfade, or a
    // manual change per fade_manual_advance).
    const prev = this.track, old = this.audio;
    if (free) { this.dropAnchor('stop'); this.keeper?.release('stop'); }
    // last_pos: the position the track is left at (0 within 2 s of its end).
    if (prev && this.isMedia(prev) && index !== this.index) {
      const pos = this.positionMs(), dur = prev.durationMs || 0;
      this.ctx.library?.rememberPosition?.(prev, pos >= 0 && dur && pos < dur - 2000 ? pos : 0);
    }
    // Also an ended deck whose tail (a spliced deck's delay) still plays.
    const sounding = this.state === STATE_PLAYING && autoplay && this.isMedia(prev) && !!old?.src && this.audible(old);
    // A manual change without a fade still cross-fades for DECLICK_MS, so the cut does not click.
    const fadeMs = sounding ? this.transitionMs() || (this.advancing ? 0 : DECLICK_MS) : 0;
    // An automatic cross-fade ends with the outgoing track, however late the incoming one starts;
    // so does one started too close to the outgoing track's end for its full length.
    const auto = sounding && !!this.xfadeAuto;
    // Unknown (a streamed song not loaded yet: its duration is NaN) counts as long (fades.js leftMs).
    const oldLeft = sounding ? leftMs(this.timeLeft()) : Infinity;
    this.xfadeAuto = 0;
    this.seekTarget = null;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.endTimer);
    this.index = index;
    // Entries queued while this song is on (markQueuePlayed leaves them waiting).
    this.queuedDuring = new WeakSet();
    this.passSkips();
    // The entry that plays, itself: the same song may be in the Queue twice.
    this.playingEntry = this.queueMode ? this.entries[index] ?? null : null;
    this.virtualPos = 0;
    this.virtualStart = performance.now();
    const t = this.track;
    const token = this.loadToken = (this.loadToken ?? 0) + 1;
    this.guard.reset();
    this.preloadFailed = null;
    // restore_pos (p21 / shouldRestorePerTrackPos): a long track (or one from
    // the Long list) starts where it was left, unless an automatic crossfade
    // would begin right away.
    if (t && !this.pendingSeek && (t.lastPos ?? 0) > 0 && this.shouldRestorePos(t)) {
      const f = fadePrefs(this.ctx);
      if (!(f.auto !== AUTO_NONE && t.lastPos >= (t.durationMs || 0) - f.crossfadeMs - 2000)) this.pendingSeek = t.lastPos;
    }
    // The next contiguous CUE track of the playing image goes on without reloading (gapless).
    const onward = t?.cueOf && prev?.cueOf === t.cueOf && !fadeMs && !this.pendingSeek && old === this.audio && !!old?.src && !old.paused
      && Math.abs(old.currentTime * 1000 - rangeStart(t)) < 1500;
    if (onward) t.src = prev.src;
    // Paused (or stopped): the deck the phone's session hangs on stays loaded until another deck plays.
    const anchor = this.audio && !onward && this.state !== STATE_PLAYING && !free && this.isMedia(prev) ? this.keepAnchor() : null;
    if (this.audio && !onward) {
      const media = t && (t.src || t.libraryId || this.ctx.library?.byId.has(t.id));
      // The track already loaded on the idle deck starts from there.
      const p = this.preloaded;
      const pre = media && p?.url && p.el !== old && !p.el.error && (p.track === t || p.track.id === t.id) ? p : null;
      // Gapless: the automatic advance into the track the engine joins (or is about to) keeps that deck playing.
      const spliced = !!pre && this.advancing && this.splicing?.el === pre.el;
      if (this.splicing && !spliced) this.cancelSplice();
      this.splicing = null;
      let fadeIn = 0, freed = null;
      if (fadeMs > 0 && media && this.decks.length > 1) {
        const next = pre ? pre.el : this.decks.find(d => d !== old);
        if (!pre && !next.paused && !old._heard) {
          // Changed again before the incoming track sounded (Next pressed
          // twice): the new track takes its deck, and the outgoing one goes
          // on fading out as it was.
          this.unload(old);
          this.fader.set(old, 0);
        } else {
          // A cross-fade under way with both sounding: the older track fades out quickly before its deck is reused.
          if (pre) this.fader.stop(next);
          else if (!next.paused) freed = new Promise(resolve => this.fader.ramp(next, 0, DECLICK_MS * 4, resolve, {curve: 'smooth'}));
          else this.unload(next);
          this.audio = next;
          if (!freed) this.fader.set(next, 0);
          // Equal power, and the outgoing track starts fading when the incoming one starts sounding;
          // after a manual change only briefly (MANUAL_WAIT_MS): a skip to a track that is slow to
          // start (its stream not on the phone yet) does not leave the old one heard meanwhile; it plays on,
          // silent, until the new one sounds (holdSilent).
          const outMs = auto ? fadeMs : Math.max(DECLICK_MS, Math.min(fadeMs, oldLeft)), onTime = auto || oldLeft < fadeMs;
          this.fader.ramp(old, 0, outMs, () => {
            if (old === this.audio || this.holdSilent(old)) return;
            this.unload(old);
            this.fader.set(old, 1);
          }, {curve: 'equal', after: next, ...(onTime ? {keepEnd: true, timeoutMs: Math.max(0, outMs - Math.min(300, outMs / 2))} : {timeoutMs: MANUAL_WAIT_MS})});
        }
        fadeIn = fadeMs;
      } else if (pre) {
        // Joined: the playing track's last sound (the overlap) is still to be heard, then silence; it is not faded.
        // (Paused, the deck the session hangs on stays: keepAnchor.)
        for (const d of this.decks) if (d !== pre.el && d !== anchor) { if (spliced) this.unload(d, true); else this.retire(d); }
        this.audio = pre.el;
        this.fader.set(pre.el, 1);
      } else {
        // Paused: the deck the session hangs on stays as it was (a pause's fade-out ends quickly, its song kept),
        // and the track loads on the other deck.
        if (anchor && this.decks.length > 1) {
          if (!anchor.paused) this.fader.ramp(anchor, 0, DECLICK_MS * 4, () => { if (anchor === this.anchor) this.halt(anchor); }, {curve: 'smooth'});
          const other = this.decks.find(d => d !== anchor);
          this.unload(other);
          this.audio = other;
        }
        // A deck held for the track before (holdSilent) plays on until this one sounds: the track loads on the other.
        else if (this.held && this.held.el !== this.audio) this.unload(this.audio);
        // A pause's fade-out still running: that deck fades out quickly and the track loads on the other one.
        else if (!this.audio.paused && this.decks.length > 1) {
          const other = this.decks.find(d => d !== this.audio);
          this.retire(this.audio);
          this.unload(other);
          this.audio = other;
        } else for (const d of this.decks) this.unload(d);
        this.fader.set(this.audio, 1);
      }
      if (pre) this.preloaded = null;
      if (media) {
        const el = this.audio;
        if (!freed) this.ctx.dsp?.setReplayGain?.(el, replayGainOf(this.ctx, t), t, prev);
        // Else its offline copy when there is one, or its stream (on a deck that had to fade out first, once it has).
        const ready = pre ? pre.ready : Promise.all([this.sourceFor(t), freed]).then(([url]) => {
          if (!url || token !== this.loadToken) { this.ctx.audioCache?.release(url); return url; }
          if (freed) this.ctx.dsp?.setReplayGain?.(el, replayGainOf(this.ctx, t), t, prev);
          this.assign(el, url, t);
          return url;
        });
        ready.then(url => {
          if (token !== this.loadToken || !url) return;
          if (spliced) {
            // The deck the engine joined (or is about to) plays already. A track shorter than its delay ended
            // while held: its end is heard after the delay (once the engine has reported it: onSpliced).
            this.pendingSeek = 0;
            if (el.ended && this.ctx.dsp?.deckDelay?.(el)) this.endHeard(el);
            return;
          }
          // A CUE track starts at its range.
          const at = (this.pendingSeek || 0) + rangeStart(t);
          if (at || el.currentTime) el.currentTime = at / 1000;
          this.pendingSeek = 0;
          if (this.state === STATE_PLAYING) {
            this.ctx.dsp?.attach(el);
            this.startDeck(el);
            if (fadeIn) this.fader.ramp(el, 1, fadeIn, null, {curve: 'equal', gate: true});
          }
        });
      }
    }
    if (t && !t.art && (t.artId || this.ctx.library?.customArt?.size) && this.ctx.library) {
      // The list's thumbnail meanwhile (often kept already), for the lock screen until the full cover is there.
      if (!t.thumb) this.ctx.library.thumbFor(t).then(small => {
        if (!small || t.art || token !== this.loadToken) return;
        t.thumb = small;
        this.post('msg_player_track_changed', {track: t, meta: true});
      });
      this.ctx.library.artFor(t).then(art => {
        if (!art || token !== this.loadToken) return;
        t.art = art;
        this.post('msg_player_track_changed', {track: t, meta: true});
      });
    }
    this.ctx.library?.ensureWave?.(t);
    this.armRange();
    // playlist_entries.played_at: the entry List Position returns to.
    this.ctx.listMemory?.played(this.listKey, t);
    this.post('msg_player_track_changed', {track: t});
    if (autoplay) this.setState(STATE_PLAYING);
    // Nothing that played still plays (the song before ended, or failed): the keeper holds the session until this one sounds.
    this.keepSession('load');
    this.report('load', {song: songTag(t), auto: autoplay ? 1 : 0, deck: this.decks.indexOf(this.audio), anchor: this.anchor ? 1 : 0});
    if (this.state === STATE_PLAYING) this.markQueuePlayed(t);
    if (t && !t.wave && this.ctx.library?.byId.has(t.id)) {
      this.ctx.library.waveFor(t).then(w => {
        if (w && token === this.loadToken) this.post('msg_player_track_wave', {track: t});
      });
    }
    // The next song's waveform comes ahead (500 bytes), so it is there when the song starts.
    this.ctx.library?.prefetchWave?.(this.predictNext());
  }

  /** A deck's length as its decoder (or the stream's end) has it: the track's when the label would differ. */
  lengthFrom(el) {
    if (el !== this.audio) return;
    const t = this.track;
    const ms = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : 0;
    // A CUE track's length is its range; the last one ends with the image.
    if (t?.cueOf) {
      if (!t.endMs && ms) { t.durationMs = Math.max(0, ms - rangeStart(t)); this.post('msg_player_track_changed', {track: t, meta: true}); }
      return;
    }
    // The decoder's length, as the reference's Duration shows it, whenever the label would differ.
    if (t && ms && (Math.abs((t.durationMs || 0) - ms) > 1000 || msToLabelSeconds(t.durationMs || 0) !== msToLabelSeconds(ms))) {
      t.durationMs = ms;
      this.ctx.library?.rememberDuration(t, ms);
      this.post('msg_player_track_changed', {track: t, meta: true});
    }
  }

  /** Pauses a deck for the player's own reasons (the pause listener ignores it). */
  halt(el) {
    if (!el.paused) el._selfPause = true;
    el.pause();
  }

  /** A song's stream gave up: it plays from the plain element from where it was (the playing deck), or
   * loads that way when its turn comes (a preloaded one). */
  streamFailed(el, t, ms, reason = '') {
    // Refused for want of a session (signed out, expired): the song stops where it was, and sign-in is
    // asked for (library/access.js); Play loads it again from there.
    if (reason === 'http-401' && this.ctx.access) {
      if (el === this.audio && this.track?.id === t.id) { this.guard.pos = ms / 1000; el._stream?.destroy(); el._stream = null; this.ctx.access.signedOut(); }
      else if (this.preloaded?.el === el) this.dropPreload();
      return;
    }
    this.noStream.add(t.id);
    // (The element's own error for it, if any, is not a second failure: this reload answers it.)
    this.guard.quietUntil = performance.now() + 3000;
    if (el === this.audio && this.track?.id === t.id) this.reloadAt(ms / 1000);
    else if (this.preloaded?.el === el) this.dropPreload();
  }

  /** Stops a deck and lets its source go (a blob URL is released, the stream closes); at its track's end, the rest is heard first. */
  unload(el, end = el.ended) {
    el._stream?.destroy();
    el._stream = null;
    if (this.splicing?.el === el) this.cancelSplice();
    if (this.held?.el === el) { clearTimeout(this.held.timer); this.held = null; }
    if (this.anchor === el) { this.anchor = null; this.report('anchor-off', {reason: 'unload', deck: this.decks.indexOf(el)}); }
    this.ctx.dsp?.flush?.(el, end);
    this.fader.stop(el);
    this.halt(el);
    if (el.getAttribute('src') !== null) {
      el.removeAttribute('src');
      el.load();
    }
    // The load drops the pause event halt() queued: the flag would swallow the next system pause.
    el._selfPause = false;
    const url = this.deckUrl.get(el);
    if (url) { this.deckUrl.delete(el); this.ctx.audioCache?.release(url); }
    if (this.preloaded?.el === el) this.preloaded = null;
  }

  /** Lets a deck go: one still sounding (a pause's fade-out) fades out over 32 ms first (playing, it may wait silent: holdSilent). */
  retire(el) {
    if (el.paused) { this.unload(el); return; }
    this.fader.ramp(el, 0, DECLICK_MS * 4, () => { if (el !== this.audio && !this.holdSilent(el)) this.unload(el); }, {curve: 'smooth'});
  }

  /**
   * A deck that made way while playing, before the deck now playing has sounded (a skip to a song
   * the network is slow to start, a reload): it plays on silent until that one sounds (releaseHeld),
   * HOLD_MS at most, then pauses with its source kept. Returns whether it is held.
   */
  holdSilent(el) {
    if (el === this.audio || this.state !== STATE_PLAYING || this.audio._heard || el.paused || el.ended || el.error) return false;
    if (this.held && this.held.el !== el) this.releaseHeld();
    clearTimeout(this.held?.timer);
    this.fader.set(el, 0);
    const held = this.held = {el, timer: setTimeout(() => {
      if (this.held !== held) return;
      this.held = null;
      if (el !== this.audio) this.halt(el);
    }, HOLD_MS)};
    return true;
  }

  /** The playing deck sounds: a deck held for it lets go. */
  releaseHeld() {
    const h = this.held;
    if (!h) return;
    this.held = null;
    clearTimeout(h.timer);
    if (h.el === this.audio) return;
    this.unload(h.el);
    this.fader.set(h.el, 1);
  }

  /**
   * Whether a deck can hold the phone's session paused (MUSIC.md §5.7): its song has played (Chrome counts only an
   * element that played), is still loaded, not ended (Chrome let go of it at its end) and without an error.
   */
  anchorable(el) {
    return !!el && !!el._heard && !el.ended && !el.error && el.getAttribute('src') !== null;
  }

  /**
   * A track change while paused (Next or Previous from the AirPods or the lock screen, the sleep timer's end, a
   * stream reloading): Chrome keeps the lock screen's card and the headset's buttons only while an element that
   * played is still there, so the deck that played stays loaded and paused (the anchor) and the new song loads on
   * the other deck; the anchor lets go once another deck plays (sounded) or Stop frees both. Returns it, or null.
   */
  keepAnchor() {
    if (this.decks.length < 2) return null;
    for (const el of [this.anchor, this.held?.el, this.audio]) {
      if (!this.anchorable(el)) continue;
      if (this.held?.el === el) { clearTimeout(this.held.timer); this.held = null; }
      if (this.anchor !== el) {
        this.anchor = el;
        this.report('anchor', {deck: this.decks.indexOf(el), state: this.state});
      }
      return el;
    }
    if (this.anchor) this.dropAnchor('lost');
    return null;
  }

  /** The anchor lets go: its song unloads (not the playing deck's, should it be that one). */
  dropAnchor(reason) {
    const a = this.anchor;
    if (!a) return;
    this.anchor = null;
    this.report('anchor-off', {reason, deck: this.decks.indexOf(a)});
    if (a !== this.audio) { this.unload(a); this.fader.set(a, 1); }
  }

  /** A deck sounds: what held the session meanwhile lets go (the paused deck kept as its anchor, the keeper). */
  sounded(el) {
    if (this.anchor && this.anchor !== el) this.dropAnchor('play');
    if (this.keeper && this.keeper.coverFor !== el) this.keeper.release('deck');
    if (el === this.audio) this.report('play', {song: songTag(this.track), deck: this.decks.indexOf(el), route: this.routeOf(el), pos: this.positionMs(), state: this.state});
  }

  /** Whether a deck holds the session playing: it plays (a held one too), has sounded, not ended, no error. */
  livePlaying() {
    const cover = this.keeper?.coverFor;
    return this.decks.some(d => d !== cover && !d.paused && !d.ended && !d.error && d._heard);
  }

  /** Playing with no deck that holds the session: the keeper plays silence until one sounds (keeper.js). */
  keepSession(reason) {
    const k = this.keeper;
    if (!k || this.state !== STATE_PLAYING || k.on || this.livePlaying()) return;
    k.cover(reason);
  }

  /**
   * Near a song's end with nothing else playing (no cross-fade, no join under way): the keeper plays from
   * KEEP_LEAD_S before it, so the session has an element playing through the change, or the pause, that follows;
   * a seek back from there lets it go.
   */
  checkKeeper() {
    const k = this.keeper, el = this.audio;
    if (!k || this.state !== STATE_PLAYING || !this.isMedia(this.track) || el.paused) return;
    const left = this.timeLeft();
    if (k.coverFor === el) { if (left > KEEP_LEAD_S + 1) k.release('back'); return; }
    if (!(left <= KEEP_LEAD_S) || k.on || this.decks.some(d => d !== el && !d.paused)) return;
    k.cover('lead', el);
  }

  /**
   * Another sound on the page took the phone's session while this player was paused (a pick's preview in home:
   * Chrome drops the paused elements as a new one starts, and the card goes with the preview): the keeper plays a
   * moment of silence and pauses, so the card and the headset's buttons are Music's again.
   */
  rearm(reason = 'other') {
    if (!this.keeper || this.state === STATE_PLAYING || !this.resumable()) return false;
    this.report('anchor', {reason, state: this.state});
    return this.keeper.anchorNow(reason);
  }

  /**
   * Whether the phone's session (the lock screen's card, the headset's buttons) hangs on this page: a song is
   * loaded and a deck that played still holds it, playing or paused, or the keeper does. Home's updates wait on it.
   */
  resumable() {
    if (!this.track) return false;
    if (this.keeper?.on || this.keeper?.anchored) return true;
    return this.decks.some(d => this.anchorable(d));
  }

  /** Where a deck's song plays from, for the report: streamed, the plain element, an offline copy, a kept played copy. */
  routeOf(el = this.audio) {
    if (!el?.getAttribute('src')) return 'none';
    if (el._stream) return 'stream';
    const c = this.ctx.audioCache, src = el.currentSrc || el.src, from = /^blob:/.test(src) ? c?.sourceOf?.(src) : null;
    if (from) return c.index?.has?.(from) ? 'copy' : 'played';
    return 'element';
  }

  /** One event for the flight recorder (player/report-log.js; fields as th/report/fields.js has them). */
  report(act, fields = {}) {
    this.ctx.report?.(act, fields);
  }

  /** Points a deck at url (setting the same URL again reloads it); what the deck had not played yet is dropped. */
  assign(el, url, t = null) {
    this.halt(el);
    this.ctx.dsp?.flush?.(el);
    el._stream?.destroy();
    el._stream = null;
    const old = this.deckUrl.get(el);
    if (old && old !== url) this.ctx.audioCache?.release(old);
    this.deckUrl.set(el, url);
    el.preload = this.state === STATE_PLAYING ? 'auto' : url === this.startHeadUrl ? 'metadata' : 'none';
    // A song from the network streams (at most 20 s ahead, from its head); anything else, or a song whose
    // stream gave up, plays from the element as before.
    if (t && stream?.streamable(t, url) && !this.noStream.has(t.id)) {
      const heads = this.ctx.audioHeads, log = (type, data) => this.ctx.playbackLog?.log?.(type, data);
      el._stream = stream.streamInto(el, url, t, {
        lazy: el.preload === 'none',
        // Its head downloading now (the song the app opened on) finishes first, and serves the start
        // (the log notes a wait of 100 ms or more: the time before the first request).
        before: heads?.available ? () => {
          const t0 = performance.now();
          return heads.settle(url, START_HEAD_WAIT_MS).finally(() => {
            const ms = Math.round(performance.now() - t0);
            if (ms >= 100) log('stream head wait', {track: String(t.id), ms});
          });
        } : null,
        log,
        onFallback: ({ms, reason}) => this.streamFailed(el, t, ms, reason),
        onLength: () => this.lengthFrom(el),
        // Every byte read: kept whole (played-cache.js), so playing it again costs no network; not a long mix
        // (KEEP_WHOLE_BYTES), whose bytes are then not held as they come.
        onWhole: +t.size > KEEP_WHOLE_BYTES ? undefined : bytes => { this.ctx.audioCache?.keepPlayed?.(url, bytes, +t.size || 0)?.catch?.(() => {}); },
      });
      this.ctx.playbackLog?.songNet?.add(String(t.id), el._stream.feed);
      // The feed's own tries again after a network failure, a timeout or a 5xx (0.5, 1, 2, 4 s): a wait
      // before its fallback that the log did not show.
      el._stream.feed?.addEventListener?.('error', e => log('stream retry', {track: String(t.id), code: String(e.detail?.code ?? ''), attempt: e.detail?.attempt ?? 0}));
    } else el.src = url;
    // (Not heard yet: its 'loadstart' comes later.)
    el._heard = false;
    // The new load drops the pause event halt() queued.
    el._selfPause = false;
  }

  /**
   * The URL a track plays from: its offline copy (a blob URL) when there is
   * one, else its own (the stream, or a stored file's object URL).
   */
  async sourceFor(t) {
    const url = t.src || await this.ctx.library?.mediaUrl(t);
    if (!url) return null;
    t.src = url;
    // A song kept from playing it is used only at the catalogue's size (a file replaced upstream streams again).
    return (/^https?:/.test(url) && await this.ctx.audioCache?.open(url, {expected: +t.size || 0})) || url;
  }

  /** Starts a deck (and the audio thread); a play the browser refuses (no user gesture yet) leaves the player paused. */
  startDeck(el) {
    this.ctx.dsp?.resume();
    el.preload = 'auto';
    el.play().catch(e => {
      if (e?.name === 'NotAllowedError' && el === this.audio && this.state === STATE_PLAYING) this.setState(STATE_PAUSED);
    });
  }

  get playing() {
    return this.state === STATE_PLAYING;
  }

  /**
   * Play pressed while the player plays and nothing is heard (a stall, a slow start, the network gone: the lock
   * screen reads paused after HOLD_MS): a stream waiting to try again tries now, a failed deck reloads now, the
   * audio engine is asked to run, and the lock screen reads playing again.
   */
  kick(by) {
    const el = this.audio;
    this.report('kick', {by, rs: el?.readyState, ns: el?.networkState, route: this.routeOf(el), paused: el?.paused ? 1 : 0});
    this.ctx.dsp?.resume();
    stream?.retryNow?.();
    this.guard.kick?.();
    this.sessionAwake?.();
    // A deck that stopped without the player knowing (the player reads playing): it plays again.
    if (el && el.paused && el.getAttribute('src') && !el.error && !el.ended && this.isMedia(this.track)) this.startDeck(el);
  }

  /**
   * The page back from the browser's sleep (app.js: a frozen page resumed, shown again, back from the back/forward
   * cache; 2026-12-15, resuming after long pauses): a song that plays gets its sound at once rather than at the next
   * check (dsp.js, stream-guard.js), a stream waiting to try again tries now, and the lock screen is told again.
   */
  wake(reason) {
    const el = this.audio;
    this.report('wake', {reason, state: this.state, ac: this.ctx.dsp?.ac?.state ?? 'none', rs: el?.readyState, paused: el?.paused ? 1 : 0, hidden: document.hidden ? 1 : 0});
    this.sessionAwake?.();
    if (this.state !== STATE_PLAYING) return;
    this.ctx.dsp?.resume();
    stream?.retryNow?.();
  }

  /**
   * The next track loads on the idle deck shortly before it is needed
   * (PRELOAD_S before the end), so it starts at once, from its offline copy
   * or with its start buffered. When what comes next changes (the queue,
   * shuffle, repeat), the new one loads.
   */
  checkPreload() {
    const el = this.audio, t = this.track;
    if (this.state !== STATE_PLAYING || this.decks.length < 2 || !this.isMedia(t) || !el?.src || el.error) return;
    this.checkListened();
    const next = this.predictNext(), p = this.preloaded;
    let same = p && next && (p.track === next || p.track.id === next.id);
    // Its offline copy has arrived since it preloaded from the stream: the idle deck takes the copy
    // (on a metered connection the streamed start stays: it is paid for).
    const cache = this.ctx.audioCache, metered = !this.offlinePlan().current;
    if (same && !metered && p.url && /^https?:/.test(p.url) && cache?.has(p.url)) same = false;
    if (p && !same) this.unload(p.el);
    if (same || !next || next === t || !this.isMedia(next) || (next.cueOf && next.cueOf === t.cueOf) || next.id === this.preloadFailed) return;
    const idle = this.decks.find(d => d !== el);
    if (!idle.paused || this.fader.pending.has(idle)) return;
    const end = t.endMs ? t.endMs / 1000 : el.duration;
    if (!(end - el.currentTime <= PRELOAD_S)) return;
    // Metered, with its copy on the way: it preloads from the copy (unless the end is near).
    if (metered && cache?.wants(next.src) && !cache.has(next.src) && end - el.currentTime > 20) return;
    const pre = this.preloaded = {track: next, el: idle, ready: null};
    pre.ready = this.sourceFor(next).then(url => {
      if (this.preloaded !== pre || !url) {
        this.ctx.audioCache?.release(url);
        if (this.preloaded === pre) this.preloaded = null;
        return null;
      }
      idle.preload = 'auto';
      this.ctx.dsp?.setReplayGain?.(idle, replayGainOf(this.ctx, next), next, t);
      this.assign(idle, url, next);
      pre.url = url;
      if (rangeStart(next)) idle.currentTime = rangeStart(next) / 1000;
      this.ctx.playbackLog?.log?.('preload', {track: next.id, from: url.startsWith('blob:') ? 'offline copy' : 'stream'});
      return url;
    }, () => null);
  }

  /** The preloaded deck failed: it lets go (not tried again for this track), and the track loads as usual when its turn comes. */
  dropPreload() {
    if (!this.preloaded) return;
    this.preloadFailed = this.preloaded.track.id;
    this.unload(this.preloaded.el);
  }

  /**
   * Reloads the playing track at media time sec (after a failed or stuck
   * stream; its offline copy if one has arrived since); the sound fades in
   * when it returns.
   */
  async reloadAt(sec) {
    let el = this.audio;
    const t = this.track, token = this.loadToken;
    if (!el || !t) return;
    const url = await this.sourceFor(t);
    if (token !== this.loadToken || el !== this.audio || !url) { this.ctx.audioCache?.release(url); return; }
    // What the engine still holds fades out; the track goes on from what was heard.
    this.cancelSplice();
    sec = Math.max(0, sec - this.lagOf(el));
    this.ctx.dsp?.flush?.(el);
    this.fader.set(el, 0);
    // A stuck deck that still plays waits silent (holdSilent) while the track reloads on the idle deck.
    const idle = this.state === STATE_PLAYING && !el.paused && !el.error && this.decks.find(d => d !== el && d.paused && !this.fader.pending.has(d));
    // Paused, a deck that played holds the phone's session: it stays (keepAnchor), and the track reloads on the other.
    const anchor = !idle && this.state !== STATE_PLAYING && this.decks.length > 1 && this.anchorable(el) ? this.keepAnchor() : null;
    if (idle) {
      this.unload(idle);
      this.audio = idle;
      this.fader.set(idle, 0);
      this.ctx.dsp?.setReplayGain?.(idle, replayGainOf(this.ctx, t), t);
      this.assign(idle, url, t);
      if (!this.holdSilent(el)) this.unload(el);
      el = idle;
    } else if (anchor === el) {
      const other = this.decks.find(d => d !== el);
      this.unload(other);
      this.audio = other;
      this.fader.set(other, 1);
      this.ctx.dsp?.setReplayGain?.(other, replayGainOf(this.ctx, t), t);
      this.assign(other, url, t);
      el = other;
    } else this.assign(el, url, t);
    this.report('reload', {song: songTag(t), pos: Math.round(sec * 1000), state: this.state, anchor: anchor ? 1 : 0, deck: this.decks.indexOf(el)});
    this.keepSession('reload');
    if (sec > 0) el.currentTime = sec;
    if (this.state !== STATE_PLAYING) return;
    this.ctx.dsp?.attach(el);
    this.ctx.dsp?.resume();
    this.startDeck(el);
    this.fader.ramp(el, 1, fadePrefs(this.ctx).shortMs || DECLICK_MS, null, {curve: 'smooth', gate: true, seeked: true});
  }

  /** On past a track that cannot play now, as an automatic advance (not counted as played). */
  skipTrack() {
    if (this.state !== STATE_PLAYING) return;
    this.advancing = true;
    // Repeat-one would only start the same failing track again.
    try { if (this.repeat === REPEAT_SONG || this.repeat === SINGLE_SONG) this.step(1); else this.advance(); } finally { this.advancing = false; }
  }

  /** How far ahead copies are kept: none with Data saver (Settings › Misc), else the playback log's choice. */
  offlinePlan() {
    return offlinePlan(undefined, this.ctx.pref?.('cp_data_saver') === true ? 'off' : offlineAhead());
  }

  /** The playing track has been listened to (LISTENED_S, or its last LISTENED_S): its offline copies may download. */
  checkListened() {
    if (this.listenedToken === this.loadToken || !(this.positionMs() >= LISTENED_S * 1000 || this.timeLeft() <= LISTENED_S)) return;
    this.listenedToken = this.loadToken;
    this.wantOffline();
  }

  /**
   * Offline copies of what comes next (offlinePlan: on Wi-Fi the playing
   * track and the next 3, on a cellular connection the next one). New ones
   * wait until the playing track has been listened to, so skipped songs cost
   * none; until then only copies already kept or on their way stay wanted.
   * They also wait while the playing track starts and needs the bandwidth.
   */
  wantOffline() {
    const cache = this.ctx.audioCache;
    if (!cache?.available) return;
    const plan = this.offlinePlan(), listened = this.listenedToken === this.loadToken, remote = x => x && /^https?:/.test(x.src || '');
    let list = [];
    if (plan.current && listened && remote(this.track)) list.push(this.track);
    for (let k = 1; k <= plan.ahead; k++) { const x = this.trackAt(k); if (remote(x) && x !== this.track) list.push(x); }
    if (!listened) list = list.filter(x => cache.has(x.src) || cache.wants(x.src));
    cache.want(list.map(x => ({url: x.src, bytes: x.size || 0})));
  }

  /**
   * The first HEAD_S of the songs that come next (HEADS_AHEAD; with Data
   * saver the next one), so a skip starts from the phone: a few hundred KB
   * each, not whole songs. Songs with a whole copy need none. The playing
   * song's head, if it had one, stays while it plays (a reload, a seek back).
   */
  wantHeads() {
    const heads = this.ctx.audioHeads;
    // Not before anything plays (opening the app, or skipping while paused, costs none).
    if (!heads?.available || this.state !== STATE_PLAYING) return;
    // The playing song first: sounding, with its stream ahead; else later.
    const el = this.audio;
    if (el.paused || el.readyState < 3 || !this.streamAhead(el)) {
      heads.hold(true, this.streams(this.track) ? this.track.src : null);
      this.headsSoon(2000);
      return;
    }
    heads.hold(false);
    const n = this.ctx.pref?.('cp_data_saver') === true ? 1 : HEADS_AHEAD, list = [];
    for (let k = 1; k <= n; k++) {
      const x = this.trackAt(k);
      // (A CUE track further into its file would not start from the file's head.)
      if (x && x !== this.track && !rangeStart(x) && !this.ctx.audioCache?.has(x.src)) list.push(headOf(x, {tail: !this.streams(x)}));
    }
    heads.want(list, this.track?.src ?? null);
  }

  /**
   * Whether the link is the playing song's to spare (MUSIC.md §6.3; link-free.js): true once nothing plays,
   * the deck is paused, or it sounds with HEADS_AFTER_BUFFERED_S of its stream ahead (or all of it); false
   * after 3 s without. Covers wait on it: on a slow link another file's bytes delayed a tapped song's first ones.
   */
  linkFree() {
    return waitLinkFree(this, () => {
      const el = this.audio;
      return this.state !== STATE_PLAYING || !el || el.paused || (el.readyState >= 3 && this.streamAhead(el));
    });
  }

  /** Whether a song will play through the stream feed (it needs no Ogg tail kept: deck.js). */
  streams(t) {
    return !!t?.src && !!stream?.streamable(t, t.src) && !this.noStream.has(t.id);
  }

  /** Whether a deck has HEADS_AFTER_BUFFERED_S of its stream ahead of the playing position, or all of it. */
  streamAhead(el) {
    const b = el.buffered, t = el.currentTime;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) > t + 0.5 || b.end(i) < t) continue;
      return b.end(i) - t >= HEADS_AFTER_BUFFERED_S || b.end(i) >= el.duration - 0.5;
    }
    return false;
  }

  /**
   * The app opens on a song, paused: its head is fetched (when not on the
   * phone already), so the first play starts at once. Not when it was left
   * past its head (that resumes from the network), nor with Data saver. The
   * next songs' heads kept from before stay (they follow once it plays).
   */
  wantStartHead() {
    const heads = this.ctx.audioHeads, t = this.track;
    if (!heads?.available || this.state === STATE_PLAYING || this.ctx.pref?.('cp_data_saver') === true) return;
    if (!t || rangeStart(t) || this.ctx.audioCache?.has(t.src) || (this.pendingSeek || this.positionMs()) > (HEAD_S - 3) * 1000) return;
    const next = [];
    for (let k = 1; k <= HEADS_AHEAD; k++) { const x = this.trackAt(k); if (x?.src) next.push(x.src); }
    heads.want([headOf(t, {tail: !this.streams(t)})], next).then(() => {
      // Its head on the phone: the deck reads the song's start (and an Ogg file's end) from it now, with
      // no network, so play starts at once; without, it would wait for one more request (0.4-2.3 s live).
      if (this.track !== t || this.state === STATE_PLAYING || !heads.kept.has(t.src)) return;
      this.startHeadUrl = t.src;
      // (Once the service worker has heard of the head.)
      setTimeout(() => { const el = this.audio; if (this.track === t && this.state !== STATE_PLAYING && this.deckUrl.get(el) === t.src) el.preload = 'metadata'; }, 300);
    });
  }

  /** The heads wait ms (a starting song needs the bandwidth), then follow what comes next. */
  headsSoon(ms) {
    // A later update already waiting (a song starting) stays: it reads the queue then.
    const due = performance.now() + ms;
    if (this.headsTimer && this.headsDue > due) return;
    clearTimeout(this.headsTimer);
    this.headsDue = due;
    this.headsTimer = setTimeout(() => { this.headsTimer = 0; this.wantHeads(); }, ms);
  }

  /** The copies wait ms (a starting track needs the bandwidth), then follow what comes next. */
  offlineSoon(ms) {
    const cache = this.ctx.audioCache;
    if (!cache?.available) return;
    // A later update already waiting (a track starting) stays: it reads the queue then.
    const due = performance.now() + ms;
    if (this.offlineTimer && this.offlineDue > due) return;
    if (ms > 1000) cache.hold(true);
    clearTimeout(this.offlineTimer);
    this.offlineDue = due;
    this.offlineTimer = setTimeout(() => { this.offlineTimer = 0; this.wantOffline(); cache.hold(false); }, ms);
  }

  /** The memory key of the playing folder or playlist (List Memory, F46), or null. */
  get listKey() {
    return this.queueMode ? null : categoryKey(this.category);
  }

  shouldRestorePos(t) {
    if (this.ctx.listWidget?.queueStack?.at(-1)?.kind === 'long') return true;
    // Per Track Progress (keep_track_pos) overrides restore_pos.
    if (this.ctx.listMemory?.flags(this.listKey) & KEEP_TRACK) return true;
    return !!this.ctx.pref?.('restore_pos') && (t.durationMs || 0) > (+(this.ctx.pref?.('restore_pos_min_dur') ?? 45) || 0) * 60000;
  }

  /**
   * The crossfade length of this track change: an armed automatic advance
   * (crossfade_auto_advance), none for other automatic advances, else
   * fade_manual_advance (short crossfade or crossfade).
   */
  transitionMs() {
    if (this.xfadeAuto) return this.xfadeAuto;
    if (this.advancing) return 0;
    const f = fadePrefs(this.ctx);
    return f.manual === MANUAL_SHORT ? f.shortXfadeMs : f.manual === MANUAL_CROSSFADE ? f.crossfadeMs : 0;
  }

  /** The track an automatic advance would play next (null when it would stop or is unknown). */
  predictNext() {
    if (this.sleepWaitsForEnd || this.repeat === REPEAT_SONG || this.repeat === SINGLE_SONG) return null;
    if (this.pendingQueue && (this.queueStart !== 3 || this.indexAt(1, false) === null)) return this.entries.find(e => !e.played)?.track ?? null;
    const i = this.queueMode ? this.indexAt(1, false) : this.indexAt(1);
    return i === null ? null : this.queue[i] ?? null;
  }

  /**
   * Automatic crossfade (crossfade_auto_advance): within crossfade_length_ms
   * of the end the next track starts on the other deck. Modes: all songs;
   * shuffled songs only with shuffle on; "non-gapless/cue" except gapless
   * pairs. A track no longer than the crossfade is not cut (inferred).
   */
  checkCrossfade() {
    const el = this.audio, t = this.track;
    if (this.state !== STATE_PLAYING || this.decks.length < 2 || !this.isMedia(t) || this.xfadeToken === this.loadToken) return;
    const f = fadePrefs(this.ctx);
    if (f.auto === AUTO_NONE || (f.auto === AUTO_SHUFFLED && !this.shuffle)) return;
    // A CUE track's own range (F77).
    const dur = (t.endMs ?? el.duration * 1000) - rangeStart(t), pos = this.positionMs();
    if (!Number.isFinite(dur) || dur <= f.crossfadeMs || dur - pos > f.crossfadeMs) return;
    const next = this.predictNext();
    if (!next || !this.crossfadesInto(t, next, f)) return;
    this.xfadeToken = this.loadToken;
    this.checkPlayed(true);
    this.xfadeAuto = Math.max(50, Math.round((dur - pos) / (el.playbackRate || 1)));
    this.onEnded();
    this.xfadeAuto = 0;
  }

  /** Whether an automatic advance from t to next cross-fades (crossfade_auto_advance). */
  crossfadesInto(t, next, f = fadePrefs(this.ctx)) {
    if (f.auto === AUTO_NONE || (f.auto === AUTO_SHUFFLED && !this.shuffle)) return false;
    if (f.auto === AUTO_NON_GAPLESS && gaplessPair(t, next)) return false;
    // A track no longer than the cross-fade is not cut (inferred).
    const dur = (t.endMs ?? this.audio.duration * 1000) - rangeStart(t);
    return Number.isFinite(dur) && dur > f.crossfadeMs;
  }

  /**
   * Gapless (no cross-fade and no silence between tracks): SPLICE_LEAD
   * before the playing track ends, the preloaded next track starts, held in
   * the engine, which joins it on the frame after the playing track's last
   * one; the track change follows (onSpliced). Seeking, pausing or another
   * track meanwhile cancels it.
   */
  checkGapless() {
    this.checkSplice();
    const el = this.audio, t = this.track, p = this.preloaded;
    if (this.splicing || !p?.url || p.el.error || p.el.readyState < 3 || this.state !== STATE_PLAYING || !this.audible(el) || el.seeking || !this.ctx.dsp?.canSplice) return;
    // A CUE range ends inside its image; repeat-song seeks back.
    if (t?.endMs || this.repeat === REPEAT_SONG) return;
    const next = this.predictNext(), f = fadePrefs(this.ctx);
    if (!next || (p.track !== next && p.track.id !== next.id) || f.endSilenceMs > 0 || this.crossfadesInto(t, next, f)) return;
    // A track that starts where it was left (restore_pos) does not start at its beginning;
    // a CUE range ends inside its image (its end is watched on the element, which would run ahead).
    if (((next.lastPos ?? 0) > 0 && this.shouldRestorePos(next)) || next.endMs) return;
    const left = this.timeLeft();
    if (!(left <= SPLICE_LEAD + 0.6)) return;
    clearTimeout(this.spliceTimer);
    const token = this.loadToken;
    this.spliceTimer = setTimeout(() => { if (token === this.loadToken) this.armSplice(); }, Math.max(0, (left - SPLICE_LEAD) * 1000));
  }

  /** What comes next changed while the next track is held (queue, shuffle, repeat, sleep timer): no join then. */
  checkSplice() {
    const s = this.splicing, next = s && this.predictNext();
    if (s && (!next || (next !== s.track && next.id !== s.track.id))) this.cancelSplice();
  }

  /** Seconds until a deck's track end is heard (a spliced deck plays behind its element: an ended one plays its tail). */
  timeLeft(el = this.audio) {
    const lag = this.ctx.dsp?.deckDelay?.(el) ?? 0;
    if (el.ended) return Math.max(0, lag - (performance.now() - (el._endedAt ?? 0)) / 1000);
    return (el.duration - el.currentTime) / (el.playbackRate || 1) + lag;
  }

  /** Whether a deck is heard: playing, or ended with its tail still playing out. */
  audible(el) {
    return !el.paused || (el.ended && this.timeLeft(el) > 0);
  }

  /** How far a deck's element runs ahead of what is heard, in media seconds (the engine's delay, at the deck's tempo). */
  lagOf(el) {
    return (this.ctx.dsp?.deckDelay?.(el) ?? 0) * (el.playbackRate || 1);
  }

  /** The media time heard now on a deck. */
  heardTime(el) {
    if (el.ended) return Math.max(0, el.duration - this.timeLeft(el) * (el.playbackRate || 1));
    return Math.max(0, el.currentTime - this.lagOf(el));
  }

  /** The playing deck's element ended: its track ends once its tail has been heard. */
  endHeard(el) {
    clearTimeout(this.endTimer);
    const left = this.timeLeft(el), token = this.loadToken;
    if (left > 0) this.endTimer = setTimeout(() => { if (el === this.audio && token === this.loadToken && el.ended) this.trackEnded(); }, left * 1000);
    else this.trackEnded();
  }

  /**
   * Paused by the system (a call, headphones unplugged, the notification):
   * the player follows at once. What the engine still holds of the playing
   * deck (a spliced deck's delay, a tail) fades out in 8 ms, and the deck
   * goes back to what was heard last.
   */
  systemPaused() {
    const el = this.audio, at = this.heardTime(el), behind = at < el.currentTime - 0.001;
    clearTimeout(this.endTimer);
    this.setState(STATE_PAUSED);
    this.halt(el);
    this.ctx.dsp?.flush?.(el);
    if (behind) el.currentTime = at;
  }

  armSplice() {
    const el = this.audio, p = this.preloaded, next = this.predictNext();
    if (this.splicing || !p || p.el.error || this.state !== STATE_PLAYING || !this.audible(el) || !next || (p.track !== next && p.track.id !== next.id)) return;
    const left = this.timeLeft();
    // Too close to the end: the end of the track starts the next one as usual.
    if (!(left > 0.05)) return;
    const b = p.el, start = rangeStart(next) / 1000;
    // At its start already (a seek, even to the same place, would restart it).
    if (Math.abs(b.currentTime - start) > 0.001) b.currentTime = start;
    this.ctx.dsp.attach(b);
    this.fader.set(b, 1);
    if (!this.ctx.dsp.splice(b, el, left, this.ringOf(this.track), this.ringOf(next))) return;
    this.splicing = {el: b, track: next, token: this.loadToken};
    this.startDeck(b);
  }

  /**
   * Output frames over which a track's start and end ring: a track at
   * another rate than the output's is resampled, which spreads its edges
   * over half the resampler's kernel. At a join the engine overlaps the
   * ringing edges, so that they add up to the continuous signal.
   */
  ringOf(t) {
    const sr = this.ctx.dsp?.ac?.sampleRate, r = decodeRate(t);
    return sr && r && r !== sr ? Math.round(RESAMPLER_HALF * sr / r) : 0;
  }

  /** The engine joined the next track to the playing one's end: the track changes (its deck already plays). */
  onSpliced(el) {
    // Taken over already (the playing track's element reported its end first): one that ended while held ends after its delay, known now.
    if (el === this.audio && !this.splicing) { if (el.ended) this.endHeard(el); return; }
    if (this.splicing?.el !== el || this.splicing.token !== this.loadToken) return;
    this.checkPlayed(true);
    this.onEnded();
  }

  /** The engine could not join it (the playing track ran on): the next track waits at its start for the usual end. */
  onSpliceFailed(el) {
    if (this.splicing?.el === el) this.cancelSplice();
  }

  /**
   * A splice no longer wanted: the held deck stops, drops what it held (had
   * the engine joined it just now, that fades out) and waits at its start
   * again, still preloaded; silenced until it has stopped.
   */
  cancelSplice() {
    const s = this.splicing;
    clearTimeout(this.spliceTimer);
    if (!s) return;
    this.splicing = null;
    this.ctx.dsp?.flush(s.el);
    this.fader.set(s.el, 0);
    this.halt(s.el);
    s.el.currentTime = rangeStart(s.track) / 1000;
  }

  positionMs() {
    const t = this.track;
    if (!t) return 0;
    if (this.seekTarget !== null && this.seekTarget !== undefined) return this.seekTarget;
    // A place the song is still to start at (a restore, its source on its way): the clock shows it at once.
    if (this.isMedia(t) && this.pendingSeek && !this.audio.getAttribute('src')) return this.pendingSeek;
    // A streamed song's seek past what is buffered, its data on its way (the element is still where it was): where it goes.
    const to = this.audio?._stream?.feed?.seekTo;
    if (this.isMedia(t) && to !== null && to !== undefined) return Math.max(0, Math.round(to * 1000) - rangeStart(t));
    if (this.isMedia(t)) return Math.max(0, Math.round(this.heardTime(this.audio) * 1000) - rangeStart(t));
    const pos = this.state === STATE_PLAYING ? this.virtualPos + (performance.now() - this.virtualStart) : this.virtualPos;
    if (t.durationMs && pos >= t.durationMs) {
      queueMicrotask(() => this.onEnded());
      return t.durationMs;
    }
    return Math.round(pos);
  }

  /**
   * Play statistics: a track counts as played once played_dur percent of it
   * (default 50) has played, once per load.
   */
  checkPlayed(ended = false) {
    const t = this.track;
    if (!t || this.playedToken === this.loadToken || this.state !== STATE_PLAYING && !ended) return;
    const pct = Math.max(0, Math.min(100, +(this.ctx.settings?.played_dur ?? 50)));
    const dur = t.durationMs || 0;
    if (!ended && (!dur || this.positionMs() < (dur * pct) / 100)) return;
    this.playedToken = this.loadToken;
    this.ctx.library?.markPlayed(t);
  }

  /** True when the track plays through the media element (not the demo clock). */
  isMedia(t) {
    return !!(t && this.audio && (t.src || this.ctx.library?.byId.has(t.id)));
  }

  setState(s) {
    if (this.state === s) return;
    if (!this.isMedia(this.track)) {
      if (s === STATE_PLAYING) this.virtualStart = performance.now();
      else this.virtualPos = this.positionMs();
    }
    this.state = s;
    this.idleSince = s === STATE_PLAYING ? 0 : Date.now();
    // Paused: the keeper, playing between songs, pauses and holds the session paused (the card stays).
    if (s !== STATE_PLAYING) this.keeper?.hold('pause');
    this.report('state', {state: s, song: songTag(this.track), pos: this.isMedia(this.track) ? this.positionMs() : undefined, resumable: this.resumable() ? 1 : 0});
    if (s !== STATE_PLAYING) this.cancelSplice();
    this.ctx.dsp?.idle?.(s !== STATE_PLAYING);
    if (s === STATE_PLAYING) this.markQueuePlayed(this.track);
    // A sleep timer set while not playing starts with playback (k21: an.B pending).
    if (s === STATE_PLAYING && this.sleep && this.sleep.end === null) this.startSleepTimer();
    this.post('msg_player_playing_state_changed', {arg1: s, playing: s === STATE_PLAYING});
    this.post('msg_player_status_changed', {playing: s === STATE_PLAYING});
  }

  /** `by`: who asked ('ui', 'media' for the lock screen and the headset, 'system', 'auto'): sign-in is never gone to
   * from a headset's press or a hidden page (library/access.js). */
  play(by = 'ui') {
    // Signed out, or no library: Play goes to sign-in or tries the library again (library/access.js).
    if (this.ctx.access?.onPlay(by)) return;
    if (!this.track) return;
    this.guard.cancelAuto?.();
    const resume = this.state !== STATE_PLAYING;
    // The DSP graph needs a user gesture; play is the first one that matters.
    if (this.audio && this.isMedia(this.track)) {
      for (const d of this.decks) this.ctx.dsp?.attach(d);
      this.ctx.dsp?.resume();
      // The stream failed while paused: it reloads where it was, and fades in.
      if (resume && this.audio.getAttribute('src') && (this.guard.pending || this.audio.error)) {
        this.setState(STATE_PLAYING);
        this.guard.resume();
        return;
      }
    }
    if (resume && this.track.src && this.audio?.ended && this.isMedia(this.track)) {
      this.setState(STATE_PLAYING);
      // Paused during its tail and played again while the pause's fade-out ran: the tail fades back in and ends as it would have.
      if (this.audible(this.audio)) { this.fader.ramp(this.audio, 1, DECLICK_MS, null, {curve: 'smooth'}); this.endHeard(this.audio); }
      // Paused as its tail ended: on to the next track (playing it would start it over).
      else this.trackEnded();
      return;
    }
    if (this.track.src && this.audio?.src) {
      // fade_play_pause: resuming fades in over fade_short_ms.
      const f = fadePrefs(this.ctx);
      // A seek left by a pause fade-out (Stop, then Play) lands before resuming.
      if (resume && this.seekTarget !== null && this.seekTarget !== undefined) { this.audio.currentTime = (this.seekTarget + rangeStart(this.track)) / 1000; this.seekTarget = null; }
      // The fade-in starts when the sound does (resuming can take a moment).
      if (resume && f.playPause) {
        if (this.audio.paused) this.fader.set(this.audio, 0);
        this.fader.ramp(this.audio, 1, f.shortMs, null, {curve: 'smooth', gate: true});
      } else if (resume && this.audio.paused) {
        this.fader.set(this.audio, 0);
        this.fader.ramp(this.audio, 1, DECLICK_MS, null, {curve: 'smooth', gate: true});
      } else if (resume) {
        // The pause's fade-out still runs: back up from where it is.
        this.fader.ramp(this.audio, 1, DECLICK_MS, null, {curve: 'smooth'});
      } else this.fader.set(this.audio, 1);
      this.startDeck(this.audio);
    }
    this.setState(STATE_PLAYING);
  }

  /** `quick`: at once (DECLICK_MS), whatever fade_play_pause says: the headset's pause (taken out of the ear, the
   * music goes to the phone's speaker if it fades), the lock screen's. */
  pause(quick = false) {
    this.guard.cancelAuto?.();
    if (this.isMedia(this.track)) {
      const el = this.audio, f = fadePrefs(this.ctx);
      // A crossfade's outgoing deck fades out at once, then stops.
      for (const d of this.decks) if (d !== el && !d.paused) this.fader.ramp(d, 0, DECLICK_MS * 4, () => { if (d !== this.audio) this.halt(d); }, {curve: 'smooth'});
      // fade_play_pause: pausing fades out over fade_short_ms, then pauses
      // (without it, over DECLICK_MS, which only keeps the stop from clicking).
      if (this.state === STATE_PLAYING && this.audible(el)) {
        clearTimeout(this.endTimer);
        this.fader.ramp(el, 0, f.playPause && !quick ? f.shortMs : DECLICK_MS, () => {
          if (this.state === STATE_PLAYING || el !== this.audio) return;
          this.halt(el);
          // A spliced deck ran ahead of what was heard (an ended one plays its tail): it goes back to what was heard last.
          const at = this.heardTime(el), behind = at < el.currentTime - 0.001;
          this.ctx.dsp?.flush?.(el);
          if (behind) el.currentTime = at;
          // A seek made while fading out (Stop) lands now.
          if (this.seekTarget !== null && this.seekTarget !== undefined) { el.currentTime = (this.seekTarget + rangeStart(this.track)) / 1000; this.seekTarget = null; }
        }, {curve: 'smooth'});
      } else this.halt(el);
    }
    this.setState(STATE_PAUSED);
  }

  seek(ms) {
    const t = this.track;
    if (!t) return;
    this.cancelSplice();
    clearTimeout(this.endTimer);
    ms = Math.max(0, Math.min(ms, t.durationMs || ms));
    if (this.isMedia(t)) {
      const el = this.audio, f = fadePrefs(this.ctx);
      if (!el.src) this.pendingSeek = ms;
      else if (this.state === STATE_PLAYING && el.ended) {
        // Its tail playing out (the element has ended): the tail fades out at once, and the track plays again from there.
        this.seekTarget = null;
        this.ctx.dsp?.flush?.(el);
        this.fader.set(el, 0);
        el.currentTime = (ms + rangeStart(t)) / 1000;
        this.startDeck(el);
        this.fader.ramp(el, 1, f.seek ? f.seekMs : DECLICK_MS, null, {curve: 'smooth', gate: true, seeked: true});
      } else if (this.state === STATE_PLAYING && !el.paused) {
        // fade_seek: out over fade_seek_ms, the jump, then back in once the
        // sound at the new position begins (without it, over DECLICK_MS).
        const fadeMs = f.seek ? f.seekMs : DECLICK_MS;
        this.seekTarget = ms;
        const token = this.loadToken;
        this.fader.ramp(el, 0, fadeMs, () => {
          if (token !== this.loadToken || el !== this.audio) return;
          this.ctx.dsp?.flush?.(el);
          el.currentTime = (this.seekTarget + rangeStart(t)) / 1000;
          this.seekTarget = null;
          this.fader.ramp(el, 1, fadeMs, null, {curve: 'smooth', gate: true, seeked: true});
        }, {curve: 'smooth'});
      } else if (!el.paused && this.state !== STATE_PLAYING) {
        // Still fading out after a pause: the jump waits for the silence.
        this.seekTarget = ms;
      } else {
        this.seekTarget = null;
        this.ctx.dsp?.flush?.(el);
        el.currentTime = (ms + rangeStart(t)) / 1000;
      }
    } else {
      this.virtualPos = ms;
      this.virtualStart = performance.now();
    }
    this.post('msg_player_track_seek', {arg1: ms});
  }

  step(dir) {
    const playing = this.state === STATE_PLAYING;
    if (!this.queue.length && !this.pendingQueue) return;
    if (dir > 0) {
      // queue_start 1 / 2: the Queue starts on the next song.
      if (this.pendingQueue && this.queueStart !== 3) { this.startQueue(playing); return; }
      if (this.queueMode) { this.queueNext(playing, true); return; }
      // At the list's end the Queue starts before any repeat or advance (startQueueIfNeededOnList).
      if (this.pendingQueue && this.indexAt(1, false) === null) { this.startQueue(playing); return; }
    }
    let i = this.indexAt(dir);
    // Past the ends of a category's list: the next category's first track, or
    // the previous category's last one (the reference's next() / prev()).
    if (i === null && !this.queueMode && (dir > 0 ? this.nextCategory(this.repeat !== REPEAT_ADVANCE_AND_STOP) : this.prevCategory(true))) return;
    if (i === null) i = this.indexAt(0);
    this.load(i, playing);
  }

  /**
   * Next in queue mode: the next entry; at the end, queue_end 1 returns to
   * the list the Queue interrupted and goes on from it; 0 stays in the Queue,
   * repeating it with repeat on. Returns false at an end that stops.
   */
  queueNext(playing, manual) {
    const i = this.indexAt(1, false);
    if (i !== null) { this.load(i, playing); return true; }
    this.hasPendingQueue = false;
    if (+(this.ctx.pref?.('queue_end') ?? 1) === 1) { this.exitQueue(playing); return true; }
    if (this.repeat === REPEAT_ON) { this.load(this.indexAt(0, false) === null ? 0 : this.order?.[0] ?? 0, playing); return true; }
    if (manual) this.load(this.index, playing);
    return false;
  }

  /** The Queue's entries in play order: always the order they are in (shuffle orders only the list). */
  queueOrderTracks() {
    return this.entries.map(e => e.track);
  }

  /**
   * Starts the Queue (startQueueImpl): the playing list is saved, the
   * entries become the list, playback goes to the first unplayed entry (or
   * the last), and a toast tells so.
   */
  startQueue(playing = this.state === STATE_PLAYING) {
    this.hasPendingQueue = false;
    if (!this.unplayedCount) return false;
    const first = this.entries.findIndex(e => !e.played);
    this.enterQueue(first >= 0 ? first : this.entries.length - 1, playing);
    this.queueToast(true);
    this.postQueueChanged();
    return true;
  }

  /** Into queue mode at entry i: the playing list is kept to return to, the entries become the list. */
  enterQueue(i, playing) {
    // The list's play order is made now, so what follows the Queue is known (Up next, the pagers).
    if (!this.queueMode && this.queue.length) this.ensureOrder();
    if (!this.queueMode) this.savedNP = {queue: this.queue, index: this.index, category: this.category, order: this.order, orderShuffle: this.orderShuffle};
    this.enteringQueue = true;
    try {
      this.queue = this.queueOrderTracks();
      this.category = null;
      this.queueMode = true;
      this.order = null;
      this.post('msg_player_category_changed');
      this.load(i, playing);
    } finally { this.enteringQueue = false; }
  }

  /**
   * Plays the Queue from entry i (a tap in the Queue list): in queue mode, so Next goes on through
   * the entries after it and the list that was playing is the one to return to.
   */
  playQueueAt(i, playing = this.state === STATE_PLAYING) {
    if (!this.entries[i]) return false;
    this.hasPendingQueue = false;
    if (this.queueMode) { this.load(i, playing); return true; }
    this.enterQueue(i, playing);
    this.postQueueChanged();
    return true;
  }

  /** Leaves the Queue (exitQueueImpl): back to the saved list, then on to its next track. */
  exitQueue(playing = this.state === STATE_PLAYING) {
    const np = this.savedNP;
    this.queueMode = false;
    this.savedNP = null;
    if (!np?.queue?.length) { this.pause(); this.postQueueChanged(); return false; }
    this.queue = np.queue;
    this.index = np.index;
    this.category = np.category;
    // The list's own play order comes back with it: a shuffle goes on where the Queue interrupted it.
    this.order = np.order;
    this.orderShuffle = np.orderShuffle;
    this.orderQueueMode = false;
    this.post('msg_player_category_changed');
    this.queueToast(false);
    this.postQueueChanged();
    // A song Previous went back to (interject) played: the list goes on with the song it left.
    let i = np.again ? np.index : this.indexAt(1);
    if (i === null && this.nextCategory(this.repeat !== REPEAT_ADVANCE_AND_STOP)) return true;
    if (i === null) { i = this.index; playing = false; }
    this.load(i, playing);
    return true;
  }

  queueToast(started) {
    const name = started ? 'started_queue' : 'exited_queue';
    this.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', this, {title: this.ctx.res?.stringByName(name) ?? name, icon: '?toast_queue', ms: 1000});
  }

  /** msg_player_queue_changed with the reference's stats (ui1.w1): played and total entries. */
  postQueueChanged() {
    this.checkSplice();
    this.post('msg_player_queue_changed', {arg1: this.entries.length - this.unplayedCount, arg2: this.entries.length});
  }

  /** A track starting to play marks its waiting Queue entries played. */
  markQueuePlayed(t) {
    if (!t || !this.entries.length) return;
    let changed = false;
    // In queue mode only the entry that plays: a song queued twice plays twice. Outside it, not one
    // queued while this song was on (Play next for the playing song plays it again next).
    const one = this.queueMode ? this.playingEntry : null;
    for (const e of this.entries) if (!e.played && (one ? e === one : e.track.id === t.id && !this.queuedDuring?.has(e))) { e.played = true; changed = true; }
    if (changed) this.postQueueChanged();
  }

  /** The playing track reached its end (the media's, or a CUE range's). */
  trackEnded() {
    this.checkPlayed(true);
    // track_end_silence_ms: silence after the track before the next one.
    const gap = fadePrefs(this.ctx).endSilenceMs;
    if (gap > 0) { clearTimeout(this.silenceTimer); this.silenceTimer = setTimeout(() => this.onEnded(), gap); } else this.onEnded();
  }

  /**
   * The end of a CUE track's range (F77): the next contiguous track of the
   * same image plays on from here (gapless); anything else stops the image
   * first.
   */
  checkRangeEnd() {
    const t = this.track, el = this.audio;
    if (!t?.endMs || !el || el.paused || this.rangeEnded === this.loadToken) return;
    if (el.currentTime * 1000 < t.endMs - 15) return;
    this.rangeEnded = this.loadToken;
    const next = this.predictNext();
    const onward = next?.cueOf === t.cueOf && next.startMs === t.endMs && !(fadePrefs(this.ctx).endSilenceMs > 0);
    if (!onward) { this.fader.stop(el); this.halt(el); }
    this.trackEnded();
  }

  /** Polls a CUE track's range end between timeupdate events. */
  armRange() {
    clearInterval(this.rangeTimer);
    this.rangeTimer = this.track?.endMs ? setInterval(() => this.checkRangeEnd(), 30) : 0;
  }

  onEnded() {
    if (this.state !== STATE_PLAYING) return;
    // Track changes from here are automatic advances (no manual fade).
    this.advancing = true;
    try { this.advance(); } finally { this.advancing = false; }
  }

  advance() {
    if (this.sleepWaitsForEnd) {
      this.sleepWaitsForEnd = false;
      this.sleep = null;
      this.pause();
      this.step(1);
      this.sleepPaused();
      return;
    }
    if (this.repeat === REPEAT_SONG) {
      this.seek(0);
      // An ended element stays paused at the start: it plays again, fading in with its sound.
      const el = this.audio;
      if (this.isMedia(this.track) && el?.paused) {
        this.fader.set(el, 0);
        this.startDeck(el);
        this.fader.ramp(el, 1, DECLICK_MS, null, {curve: 'smooth', gate: true, seeked: true});
      }
      return;
    }
    // The Queue: started after the song or the list; in queue mode, its end.
    if (this.pendingQueue && (this.queueStart !== 3 || this.indexAt(1, false) === null)) { this.startQueue(true); return; }
    if (this.queueMode) {
      if (this.repeat === SINGLE_SONG) { this.pause(); this.queueNext(false, false); return; }
      if (!this.queueNext(true, false)) { this.pause(); this.seek(0); }
      return;
    }
    // Advance modes go on to the next category at the end of the list.
    if (this.indexAt(1) === null && (this.repeat === REPEAT_ADVANCE || this.repeat === REPEAT_ADVANCE_AND_STOP)
      && this.nextCategory(this.repeat !== REPEAT_ADVANCE_AND_STOP)) return;
    // Single song: play one and pause; otherwise stop at the end unless the mode wraps.
    if (this.repeat === SINGLE_SONG || this.indexAt(1) === null) {
      this.pause();
      if (this.repeat !== SINGLE_SONG) this.seek(0);
      else this.step(1);
      return;
    }
    this.step(1);
  }

  command(msg, d) {
    switch (msg) {
      case 'cmd_player_toggle_playing':
        if (this.state === STATE_PLAYING) this.pause(); else this.play();
        break;
      case 'cmd_player_stop_playing':
        this.pause();
        this.seek(0);
        this.setState(STATE_STOPPED);
        break;
      case 'cmd_player_play_next_track': this.step(1); break;
      case 'cmd_player_play_prev_track': this.previous(); break;
      case 'cmd_player_play_next_category': this.nextCategory(true); break;
      case 'cmd_player_play_prev_category': this.prevCategory(false); break;
      case 'cmd_player_seek': this.seek(d.arg1 ?? 0); break;
      case 'cmd_player_play_first_category': this.edgeCategory(false); break;
      case 'cmd_player_play_last_category': this.edgeCategory(true); break;
      // A jump of 10 s, or d.ms while a jump button is held (10 s, then 20 s after 3 s).
      case 'cmd_player_seek_jump': this.seek(this.positionMs() + (d.arg1 ? 1 : -1) * (d.ms ?? 10000)); break;
      // Held ±10 s buttons: jumps every 250 ms, 10 s for 3 s, then 20 s, until the end command.
      case 'cmd_player_begin_seek_jumps': {
        clearTimeout(this.jumpTimer);
        const t0 = performance.now(), dir = d.arg1 ? 1 : -1;
        const step = () => {
          this.seek(this.positionMs() + dir * (performance.now() - t0 < 3000 ? 10000 : 20000));
          this.jumpTimer = setTimeout(step, 250);
        };
        step();
        break;
      }
      case 'cmd_player_end_seek_jumps': clearTimeout(this.jumpTimer); break;
      case 'cmd_player_set_shuffle_mode':
      case 'cmd_player_set_shuffle': this.shuffle = d.arg1 ?? 0; this.order = null; this.widenForShuffleAll(); this.checkSplice(); this.post('msg_player_shuffle_mode_changed', {arg1: this.shuffle}); break;
      // The reference's id (layouts post it) and this app's shorter one.
      case 'cmd_player_set_repeat_mode':
      case 'cmd_player_set_repeat': this.repeat = d.arg1 ?? 0; this.checkSplice(); this.post('msg_player_repeat_mode_changed', {arg1: this.repeat}); break;
      case 'cmd_player_set_sleep_timer': this.setSleepTimer(d.arg1 ?? 0, !!d.arg2); break;
    }
  }

  /**
   * Adds tracks to the Queue (hs.y / pi1.onQueueUpdated):
   * - Play Next with q_next_forces_after_song sets queue_start to "after
   *   the current song";
   * - queue_clear_on_add clears the Queue first (keeping the playing entry,
   *   unless the Queue starts immediately); a Queue whose entries have all
   *   played is cleared too, unless queue_never_clear_on_add;
   * - Play Next inserts after the playing entry (queue mode) or before the
   *   other unplayed entries; Add appends; insert mode 2 shuffles the tracks
   *   added (enqueue_modes_args1);
   * - queue_start 1 starts the Queue now.
   */
  enqueue(tracks, next = false, mode = 0, {cleanAndPlay = false} = {}) {
    if (!tracks.length) return;
    const add = [...tracks];
    if (mode === 2) {
      for (let i = add.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [add[i], add[j]] = [add[j], add[i]];
      }
    }
    const pref = k => this.ctx.pref?.(k);
    if (next && pref('q_next_forces_after_song') !== false && this.queueStart !== 2) this.ctx.settingsUi?.setPref('queue_start', '2');
    const playingEntry = this.queueMode ? this.playingEntry ?? this.entries[this.index] : null;
    const clearOnAdd = !!pref('queue_clear_on_add');
    if (cleanAndPlay || clearOnAdd) {
      const keep = cleanAndPlay || (clearOnAdd && this.queueStart === 1) ? null : playingEntry;
      this.entries = keep ? [keep] : [];
    } else if (!playingEntry && !this.unplayedCount && !pref('queue_never_clear_on_add')) {
      this.entries = [];
    }
    const now = Date.now();
    const added = add.map(track => ({track, created: now, played: false}));
    for (const e of added) this.queuedDuring?.add(e);
    if (next) {
      const at = playingEntry && this.entries.includes(playingEntry) ? this.entries.indexOf(playingEntry) + 1 : Math.max(0, this.entries.findIndex(e => !e.played));
      this.entries.splice(at === -1 ? this.entries.length : at, 0, ...added);
    } else this.entries.push(...added);
    if (!this.track && !this.queue.length) { this.startQueue(false); return added; }
    this.queueUpdated(true);
    return added;
  }

  /**
   * The entries changed (onQueueUpdated): the queue-mode list follows;
   * outside queue mode the Queue becomes pending while it has unplayed
   * entries, and queue_start 1 starts it now.
   */
  queueUpdated(added = false) {
    if (this.queueMode) {
      const t = this.track;
      const own = this.entries.indexOf(this.playingEntry);
      const cur = own >= 0 ? own : this.entries.findIndex(e => e.track === t);
      this.queue = this.queueOrderTracks();
      this.order = null;
      if (cur >= 0) {
        this.index = cur;
        this.playingEntry = this.entries[cur];
      } else if (this.entries.length) { this.load(Math.max(0, this.entries.findIndex(e => !e.played)), this.state === STATE_PLAYING); }
    }
    this.hasPendingQueue = !this.queueMode && this.unplayedCount > 0;
    this.postQueueChanged();
    if (added && this.pendingQueue && this.queueStart === 1) this.startQueue(this.state === STATE_PLAYING || !this.track);
  }

  /**
   * Removes entries from the Queue (the Queue list's Delete). Outside queue mode the rest waits as
   * before. In queue mode the list follows; when the playing entry goes, the next one left plays,
   * or the Queue ends as it does after its last song.
   */
  removeFromQueue(indexes) {
    const drop = new Set(indexes.filter(i => Number.isInteger(i) && i >= 0 && i < this.entries.length));
    if (!drop.size) return 0;
    const cur = this.queueMode ? this.entries.indexOf(this.playingEntry) : -1;
    const left = this.entries.filter((_, i) => !drop.has(i));
    if (cur < 0 || !drop.has(cur)) {
      this.entries = left;
      this.queueUpdated(false);
      return drop.size;
    }
    const playing = this.state === STATE_PLAYING;
    const next = this.entries.find((e, i) => i > cur && !drop.has(i)) ?? null;
    this.entries = left;
    this.queue = this.queueOrderTracks();
    this.order = null;
    this.playingEntry = null;
    if (next) this.load(left.indexOf(next), playing);
    else if (!left.length) { this.index = -1; this.exitQueue(playing); return drop.size; }
    else { this.index = left.length - 1; this.queueNext(playing, true); }
    this.postQueueChanged();
    return drop.size;
  }

  /**
   * Search results' Play / Shuffle: the results play as the list (shuffled from a random song with
   * Shuffle). The reference played them through a fresh Queue (clean_and_play), which cleared the
   * songs the owner had queued; those now wait and play after this song (owner, 2026-11-25).
   */
  playAsQueue(tracks, shuffle = 0) {
    if (!tracks.length) return;
    this.command('cmd_player_set_shuffle', {arg1: shuffle});
    this.setQueue([...tracks], shuffle ? Math.floor(Math.random() * tracks.length) : 0, null);
    this.play();
  }

  /** Clears the Queue (cmd_data_clear_q); in queue mode the playing entry stays. */
  clearQueue() {
    const keep = this.queueMode ? this.playingEntry ?? this.entries[this.index] : null;
    this.entries = keep ? [keep] : [];
    this.hasPendingQueue = false;
    if (this.queueMode) { this.queue = this.queueOrderTracks(); this.index = keep ? 0 : -1; this.order = null; }
    this.postQueueChanged();
  }

  /** The Queue in a new order (drag reordering: entry map[i] goes to place i). */
  reorderQueue(map) {
    const q = this.entries;
    if (map.length !== q.length) return;
    this.entries = map.map(i => q[i]);
    this.queueUpdated(false);
  }

  /** Back in queue mode after a restart, at the entry with trackId (the list is the saved one). */
  resumeQueueMode(trackId) {
    if (!this.entries.length) return;
    this.savedNP = {queue: this.queue, index: this.index, category: this.category, order: null};
    this.hasPendingQueue = false;
    this.enteringQueue = true;
    try {
      this.queue = this.queueOrderTracks();
      this.category = null;
      this.queueMode = true;
      this.order = null;
      this.load(Math.max(0, this.entries.findIndex(e => e.track.id === trackId)), false);
    } finally { this.enteringQueue = false; }
  }

  /**
   * Restores saved entries ({id, created, played}) with their tracks; with
   * unplayed entries the Queue is pending again when it starts after the
   * song or the list (postCreate).
   */
  restoreQueue(saved, byId) {
    this.entries = (saved ?? []).map(e => (typeof e === 'string' ? {id: e, created: 0, played: false} : e))
      .map(e => ({track: byId.get(e.id), created: e.created ?? 0, played: !!e.played})).filter(e => e.track);
    this.hasPendingQueue = (this.queueStart === 2 || this.queueStart === 3) && this.unplayedCount > 0;
  }

  /**
   * Sleep timer (an.B; cmd_player_set_sleep_timer: arg1 seconds, arg2 play
   * the last song to its end). Set while playing, it counts in real time
   * (pausing does not stop it); set otherwise, it waits and starts its full
   * time when playback starts (end null meanwhile). On expiry (k21 21):
   * not playing, it just clears; playing, it pauses (or, playing to the end,
   * stops at the track's end) with the "Sleep Timer / Paused" toast (an.m1066).
   */
  setSleepTimer(seconds, playToEnd) {
    clearTimeout(this.sleepTimeout);
    this.sleepWaitsForEnd = false;
    this.sleep = seconds > 0 ? {seconds, end: null, playToEnd} : null;
    if (this.sleep && this.state === STATE_PLAYING) this.startSleepTimer();
    this.post('msg_player_sleep_timer', {arg1: seconds});
  }

  startSleepTimer() {
    const s = this.sleep;
    s.end = performance.now() + s.seconds * 1000;
    this.sleepTimeout = setTimeout(() => this.onSleepTimer(), s.seconds * 1000);
  }

  onSleepTimer() {
    const s = this.sleep;
    if (!s) return;
    if (this.state !== STATE_PLAYING) {
      this.sleep = null;
      this.post('msg_player_sleep_timer', {arg1: 0});
      return;
    }
    // Waits for the current track to end (advance pauses).
    if (s.playToEnd) { this.sleepWaitsForEnd = true; this.checkSplice(); return; }
    this.sleep = null;
    this.pause();
    this.sleepPaused();
  }

  /** an.m1066: the timer ends with a toast. */
  sleepPaused() {
    const str = k => this.ctx.res?.stringByName(k) ?? k;
    this.post('msg_player_sleep_timer', {arg1: 0});
    this.ctx.bus.post('bus_gui', 'cmd_gui_show_toast', this, {title: str('sleep_timer'), line2: str('paused')});
  }

  /** Lock screen / headset controls through the Media Session API. */
  installMediaSession() {
    const ms = navigator.mediaSession;
    if (!ms) return;
    // Each press is in the report (what the phone's lock screen and headset asked, and the player's state then).
    const press = (action, fn) => d => {
      this.report('media', {reason: action, by: 'media', state: this.state, song: songTag(this.track), rs: this.audio?.readyState, hidden: document.hidden ? 1 : 0});
      fn(d);
    };
    const handlers = {
      // Play while it plays with nothing heard (a stall, a slow start: the lock screen reads paused after HOLD_MS):
      // the stream tries again now (kick). Never sign-in from here (library/access.js).
      play: () => { if (this.state === STATE_PLAYING) this.kick('media'); else this.play('media'); },
      // At once (the AirPods taken out: a fade would play on from the phone's speaker).
      pause: () => this.pause(true),
      nexttrack: () => this.step(1), previoustrack: () => this.command('cmd_player_play_prev_track', {}),
      seekto: d => this.seek((d.seekTime ?? 0) * 1000),
      // Stop (MUSIC.md §5.7): paused where it is and both decks let go (the track waits on one, loading nothing).
      stop: () => { if (!this.track) return; const at = this.positionMs(); this.pause(true); this.pendingSeek = at; this.load(this.index, false, {free: true}); },
      // Not set for Music (MUSIC.md §5.7): on some headsets and phones they take the place of next and previous.
      seekforward: null, seekbackward: null,
    };
    for (const [k, fn] of Object.entries(handlers)) {
      try { ms.setActionHandler(k, fn ? press(k, fn) : null); } catch { /* unsupported action */ }
    }
    // The position and length for the lock screen's and notification's seek bar (the browser runs it on while playing).
    const position = () => {
      const t = this.track, d = (t?.durationMs || 0) / 1000;
      try {
        if (d > 0) ms.setPositionState?.({duration: d, playbackRate: this.audio?.playbackRate || 1, position: Math.min(d, Math.max(0, this.positionMs() / 1000))});
        else ms.setPositionState?.();
      } catch { /* not supported */ }
    };
    // The state says what is heard: playing with nothing sounding for HOLD_MS (a stall, a song the network is
    // slow to start), it reads paused until the sound returns.
    let quiet = 0, since = 0;
    const sounding = () => !this.isMedia(this.track) || (!this.audio.paused && this.audio.readyState >= 3);
    const state = () => {
      clearTimeout(quiet);
      const playing = this.state === STATE_PLAYING;
      if (!playing || sounding()) since = 0;
      else since ||= performance.now();
      const left = since ? since + HOLD_MS - performance.now() : 0;
      const now = playing && (!since || left > 0) ? 'playing' : 'paused';
      if (now !== ms.playbackState && playing && now === 'paused') this.report('quiet', {song: songTag(this.track), rs: this.audio?.readyState, route: this.routeOf()});
      ms.playbackState = now;
      if (left > 0) quiet = setTimeout(state, left);
    };
    // A kick (Play pressed while quiet): the lock screen reads playing again, for another HOLD_MS.
    this.sessionAwake = () => { since = 0; state(); };
    this.ctx.bus.subscribe('bus_player', (msg, src, d) => {
      const t = this.track;
      if (msg === 'msg_player_track_changed' && !d?.meta) state();
      if (msg === 'msg_player_track_changed' && t && typeof MediaMetadata === 'function') {
        // The reference's media API labels (g30: m3733, m3740, y); the thumbnail until the full cover is there.
        const pic = t.art ?? t.thumb;
        ms.metadata = new MediaMetadata({title: trackTitle(this.ctx, t), artist: artistLabel(this.ctx, t), album: albumLabel(this.ctx, t), artwork: pic ? [{src: pic.url, sizes: `${pic.width}x${pic.height}`}] : []});
        position();
      } else if (msg === 'msg_player_playing_state_changed') {
        state();
        position();
      } else if (msg === 'msg_player_track_seek') position();
    });
    // A seek lands, or the tempo changes: the seek bar follows.
    for (const el of this.decks) {
      el.addEventListener('seeked', () => { if (el === this.audio) position(); });
      el.addEventListener('ratechange', () => { if (el === this.audio) position(); });
      el.addEventListener('playing', () => { if (el === this.audio) { state(); position(); } });
      el.addEventListener('waiting', () => { if (el === this.audio) state(); });
    }
  }
}

// Up next, History and Previous (player/queue-moves.js).
Object.assign(Player.prototype, QueueMoves);
