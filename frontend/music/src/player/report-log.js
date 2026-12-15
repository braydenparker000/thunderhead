// Music's own events in the flight recorder (th/report/journal.js; the owner, 2026-12-15: "extensive automatically
// saving logging so I don't have to copy report or upload it"). What the player does about background play is kept
// on the phone as it happens and sent to the owner's storage by the background worker, as the editor's events are
// (Settings › Privacy and data › Editor reports; scripts/reports.mjs reads them): each press of the lock screen or a
// headset and what it did, the system's own pauses (a headset taken out, a call), songs loading and starting, the
// session's anchor and silent keeper (player/keeper.js), the stream's tries and the stall guard's recoveries, the
// audio engine's states and its watchdog, sign-in held or asked, the page put to sleep and woken, and a snapshot of
// the player each minute it plays. Numbers and fixed words only (th/report/fields.js keeps no other field): a song is
// a short hash of its id (player.js songTag), never a title, a name or an address. The recorder is loaded on its own,
// after the app: where it cannot load (an old release kept offline), Music plays as before and keeps nothing.

import {songTag} from './player.js';

/** A snapshot of the player this often while it plays (and after a pause, every PAUSED_SNAPSHOT_MS for an hour). */
export const SNAPSHOT_MS = 60_000;
const PAUSED_SNAPSHOT_MS = 10 * 60_000, PAUSED_SNAPSHOTS_FOR_MS = 60 * 60_000;
/** What may wait for the recorder to load, and the most events a burst may write (FLOOD_MOST in FLOOD_MS). */
const WAITING_MOST = 200, FLOOD_MS = 5 * 60_000, FLOOD_MOST = 400;
/** Events that ask the worker to send at once (at most every SEND_GAP_MS), and how often while the page is put away. */
const URGENT = new Set(['give-up', 'auto-resume', 'signin', 'signin-held', 'signin-go', 'ctx-stuck', 'ctx-fallback', 'error', 'theme-reload', 'keeper-off', 'sys-pause']);
const SEND_GAP_MS = 10 * 60_000, HIDDEN_SEND_MS = 60 * 60_000;
/** Whether an event asks for a send (URGENT; the keeper's stop only when the phone refused it). */
const urgent = (act, f) => URGENT.has(act) && (act !== 'keeper-off' || f.reason === 'refused' || f.reason === 'failed');

/** A word the recorder keeps (fields.js `reason`): lowercase letters, digits, dots and dashes, 32 at most. */
export function word(v) {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 32);
  return s || 'unknown';
}

const MEDIA_ERRORS = {aborted: 'media-1', network: 'media-2', decode: 'media-3', 'not supported': 'media-4'};

/**
 * One of the playback log's events (player/playback-log.js: the decks' own, the stream's, stream-guard.js `note`) as
 * the recorder's, or null: those that tell of background play and the network. The rest (meters, long tasks, the
 * page's comings and goings, which th/report/watch.js keeps) stay on the diagnostics screen only.
 */
export function fromPlaybackLog(type, d = {}, playing = false) {
  const pos = Number.isFinite(d.atMs) ? d.atMs : undefined;
  switch (type) {
    case 'stream retry': return d.attempt <= 6 || d.attempt % 5 === 0 ? {act: 'stream-retry', by: 'stream', reason: word(d.code), attempt: d.attempt} : null;
    case 'stream fallback': return {act: 'stream-fallback', by: 'stream', reason: word(d.reason)};
    case 'stream head wait': return {act: 'stream-wait', by: 'stream', reason: 'head', ms: d.ms};
    case 'stream_error': return {act: 'error', by: 'guard', reason: `media-${+d.code || 0}`, pos};
    case 'stall': return {act: 'stall', by: 'guard', pos, rs: d.readyState};
    case 'reload': return {act: 'recover', by: 'guard', reason: word(d.reason), attempt: d.attempt, pos};
    case 'recovered': return {act: 'recover', by: 'guard', reason: 'ok', attempt: d.after};
    case 'gave_up': return {act: 'give-up', by: 'guard', attempt: d.after, pos};
    case 'auto_resume': return {act: 'auto-resume', by: 'guard', reason: 'ok', ms: (+d.after || 0) * 1000};
    case 'auto_resume_off': return {act: 'auto-resume', by: 'guard', reason: `off-${word(d.why)}`};
    case 'skip': return {act: 'skip', by: 'guard'};
    case 'offline_skip': return {act: 'offline-skip', by: 'guard'};
    case 'offline_wait': return {act: 'stream-wait', by: 'guard', reason: 'offline'};
    case 'copy_dropped': return {act: 'recover', by: 'guard', reason: 'copy-dropped'};
    case 'online': return {act: 'link', by: 'network', reason: 'online'};
    case 'preload': return {act: 'preload', route: d.from === 'offline copy' ? 'copy' : 'stream'};
    case 'underrun': return {act: 'stall', reason: 'underrun', count: d.count, ms: d.ms};
    case 'error': return {act: 'error', reason: MEDIA_ERRORS[d.kind] ?? 'media-0', deck: d.deck};
    case 'waiting': return playing ? {act: 'stall', reason: 'waiting', deck: d.deck, pos: Number.isFinite(d.at) ? d.at * 1000 : undefined} : null;
    case 'stalled': return playing ? {act: 'stall', reason: 'stalled', deck: d.deck} : null;
    case 'ended': return {act: 'ended', deck: d.deck};
    default: return null;
  }
}

/** What is buffered ahead of an element's place, ms (0 none). */
function aheadMs(el) {
  try {
    const b = el.buffered, t = el.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && t < b.end(i)) return Math.round((b.end(i) - t) * 1000);
  } catch { /* no buffer */ }
  return 0;
}

/** The player as a snapshot event's fields. */
export function snapshotOf(ctx) {
  const p = ctx.player, el = p?.audio, ac = ctx.dsp?.ac;
  if (!p) return {};
  return {
    state: p.state, song: songTag(p.track), pos: p.track && p.isMedia?.(p.track) ? p.positionMs() : undefined, dur: p.track?.durationMs || undefined,
    deck: p.decks.indexOf(el), rs: el?.readyState, ns: el?.networkState, paused: el?.paused ? 1 : 0, buf: el ? aheadMs(el) : undefined,
    decks: p.decks.filter(d => !d.paused).length, route: p.routeOf?.(el),
    ac: ac?.state ?? 'none', acMs: ac ? ac.currentTime * 1000 : undefined,
    keeper: p.keeper?.on ? 1 : 0, anchor: p.anchor ? 1 : 0, resumable: p.resumable?.() ? 1 : 0,
    idle: p.state === 1 || !p.idleSince ? 0 : Date.now() - p.idleSince, hidden: document.hidden ? 1 : 0,
  };
}

/**
 * Installs ctx.report (player.js `report`, and the access, engine and guard modules through it), forwards the
 * playback log's events, and keeps the snapshots. `load`: how the recorder is loaded (tests give their own).
 */
export function installReportLog(ctx, {load = () => import('/th/report/journal.js'), after = Promise.resolve()} = {}) {
  let journal = null, lastSend = -Infinity, lastHiddenSend = -Infinity, burst = [], flooded = 0, owed = false;
  const waiting = [];
  const send = (force = false) => {
    const now = Date.now();
    if (!journal) { owed = true; return; }
    if (!force && now - lastSend < SEND_GAP_MS) return;
    lastSend = now;
    journal.sendSoon(true);
  };
  const write = fields => {
    if (journal) journal.log('music', fields).catch?.(() => {});
    else if (waiting.length < WAITING_MOST) waiting.push(fields);
  };
  const report = (act, fields = {}) => {
    const now = Date.now();
    burst = burst.filter(t => now - t < FLOOD_MS);
    if (burst.length >= FLOOD_MOST) { flooded++; return; }
    if (flooded) { write({act: 'snapshot', reason: 'flood', count: flooded}); flooded = 0; }
    burst.push(now);
    const out = {act};
    for (const [k, v] of Object.entries(fields)) {
      if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) continue;
      out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    }
    write(out);
    if (urgent(act, out)) send();
  };
  ctx.report = report;
  // Loaded once the app has started (`after`, app.js): the recorder's start (its database, the visits before) never
  // competes with the player's first frames. What came before waits for it, and a send it asked for meanwhile goes then.
  Promise.resolve(after).then(load).then(m => {
    journal = m;
    m.start('', {layout: false});
    for (const f of waiting.splice(0)) m.log('music', f).catch?.(() => {});
    if (owed) { owed = false; send(true); }
  }, () => { waiting.length = 0; });

  // The playback log's events that tell of background play (fromPlaybackLog), as they come.
  const pl = ctx.playbackLog;
  if (pl && !pl.reported) {
    pl.reported = true;
    const was = pl.log.bind(pl);
    pl.log = (type, data) => {
      was(type, data);
      const f = fromPlaybackLog(type, data ?? {}, ctx.player?.state === 1);
      if (f) { const {act, ...rest} = f; report(act, rest); }
    };
  }

  // A snapshot each minute the player plays, and for an hour after it stops (each ten minutes): where the song is,
  // what is buffered, the engine's clock, the session's anchor and keeper. A page the browser froze takes none: the
  // gap is the sign. While the page is put away, what is kept is sent each hour it plays.
  let timer = 0;
  const tick = () => {
    clearTimeout(timer);
    const p = ctx.player;
    if (!p) return;
    const playing = p.state === 1, idle = playing ? 0 : Date.now() - (p.idleSince || Date.now());
    if (playing || idle < PAUSED_SNAPSHOTS_FOR_MS) report('snapshot', {reason: playing ? 'playing' : 'paused', ...snapshotOf(ctx)});
    if (playing && document.hidden && Date.now() - lastHiddenSend >= HIDDEN_SEND_MS) { lastHiddenSend = Date.now(); send(true); }
    if (playing) timer = setTimeout(tick, SNAPSHOT_MS);
    else if (idle < PAUSED_SNAPSHOTS_FOR_MS) timer = setTimeout(tick, PAUSED_SNAPSHOT_MS);
  };
  ctx.bus?.subscribe?.('bus_player', msg => {
    if (msg !== 'msg_player_playing_state_changed') return;
    clearTimeout(timer);
    timer = setTimeout(tick, ctx.player?.state === 1 ? SNAPSHOT_MS : PAUSED_SNAPSHOT_MS);
  });
  // The page put away: the player as it was then (the next event may be hours later, or never).
  document.addEventListener('visibilitychange', () => { if (document.hidden) report('snapshot', {reason: 'hidden', ...snapshotOf(ctx)}); });
  return {report, snapshot: () => report('snapshot', {reason: 'asked', ...snapshotOf(ctx)})};
}
