// @ts-check
// One song's bytes for the streaming feeder (feed.js): Range requests on its link, read as they
// arrive and demuxed (ogg.js) into Opus packets that wait here until the feeder takes them. Seeking
// bisects the file on granule positions, as Ogg seeking works (RFC 3533 §6, RFC 7845 §4.6): probe a
// byte offset guessed from the granules either side, find the next page, keep the half that holds
// the target, then read pages in order. A link refused as expired (401, 403, 410) is asked for again
// once; network failures, 408, 429 and 5xx are tried again after growing waits, on and on (a tunnel, a
// lift, a switch between Wi-Fi and mobile data: the song goes on by itself when the network is back; the
// network coming back, or Play pressed meanwhile, ends a wait at once: retryNow) until GIVE_UP_MS has gone
// by without a byte; anything else is a StreamError, which sends the player back to its plain element path. With `keep`, the bytes read are
// held as they came, so a song read from its first byte to its last can be kept whole (whole()) with no
// download of its own (music/src/library/played-cache.js).
// No DOM; tests/music-stream-track.test.mjs runs it against a fake fetch.

import { MAX_PAGE, OggError, OggOpusDemuxer, RATE, findPage, readPage } from './ogg.js';

/** @typedef {import('./ogg.js').OpusHead} OpusHead */
/** @typedef {import('./ogg.js').OpusPacket} OpusPacket */
/** A song in the feeder's queue. `url(fresh)` gives a link that answers Range requests (`fresh`:
 * the last one was refused, sign again); `bytes` and `durationMs` from the catalog help size the
 * requests and guess where a seek lands.
 * @typedef {{ url: (fresh?: boolean) => string | Promise<string>, bytes?: number, durationMs?: number, id?: string }} StreamTrack */

/** 80 ms decoded ahead of a seek point so Opus settles (RFC 7845 §4.6). */
export const PREROLL = 3840;
/** Waits before each new try after a failure that may pass (the last one repeats). */
export const RETRY_MS = [500, 1000, 2000, 4000, 8000, 15000];
/** Failing this long without a byte (ms), the reader gives up: the player's plain element and its stall guard take
 * over (the owner, 2026-12-15: a dead zone used to stop the music after 7.5 s; now it waits this long). */
export const GIVE_UP_MS = 10 * 60_000;
/** Bytes read at a guessed offset while seeking (Opus pages are a few KB). */
const PROBE = 16 * 1024;

export class StreamError extends Error {
  /** @param {string} code @param {string} [message] */
  constructor(code, message = code) {
    super(message);
    this.name = 'StreamError';
    this.code = code;
  }
}

/** A failure that may pass if tried again. */
class Transient extends Error {}

/** The waits for a try again under way, each ended at once by retryNow. @type {Set<() => void>} */
const waits = new Set();
/** Ends every wait for a try again now: the network is back, or Play was pressed while the song is quiet. */
export function retryNow() {
  for (const end of [...waits]) end();
}
globalThis.addEventListener?.('online', retryNow);

/** @param {number} ms @param {AbortSignal} [signal] @returns {Promise<void>} */
const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const end = () => (clearTimeout(t), waits.delete(end), resolve());
    const t = setTimeout(end, ms);
    waits.add(end);
    signal?.addEventListener('abort', () => (clearTimeout(t), waits.delete(end), reject(signal.reason)), { once: true });
  });

export class TrackReader {
  /**
   * @param {StreamTrack} track
   * @param {{ fetch?: typeof fetch, sleep?: typeof wait, onRetry?: (code: string, attempt: number) => void, now?: () => number, keep?: boolean }} [o]
   */
  constructor(track, o = {}) {
    this.track = track;
    this.now = o.now ?? (() => performance.now());
    this.fetch = o.fetch ?? ((/** @type {RequestInfo} */ u, /** @type {RequestInit} */ i) => fetch(u, i));
    this.sleep = o.sleep ?? wait;
    this.onRetry = o.onRetry ?? (() => {});
    this.demux = new OggOpusDemuxer();
    /** @type {OpusHead | null} */
    this.head = null;
    /** The file's length in bytes (0 until known). */
    this.size = track.bytes ?? 0;
    /** The next byte to read. */
    this.pos = 0;
    /** The granule where the audio starts, and the byte offset of its first page. */
    this.origin = -1;
    this.audioStart = -1;
    /** @type {OpusPacket[]} Read and waiting for the feeder. */
    this.packets = [];
    /** Every packet of the stream has been read. */
    this.done = false;
    /** Where the audio ends (a granule position), once its last packet is read. */
    this.endGranule = -1;
    this.lastEnd = -1;
    this.audioBytes = 0;
    this.audioSamples = 0;
    /** When a request last started or a byte last came (this.now()), and the requests under way (a fill's,
     * a seek's), for the stall guard (linkOf); `retrying` while a wait to try again runs (the link is being
     * worked on: no reload on top of it); `failingSince`: when the failures in a row began (0: none). */
    this.alive = 0;
    this.pending = 0;
    this.retrying = 0;
    this.failingSince = 0;
    /** The report's figures (music/src/player/song-net.js): first request, first and last byte, bytes, the worker's sign ms. */
    this.net = { firstAt: 0, firstByteAt: 0, lastByteAt: 0, bytes: 0, signMs: /** @type {number | null} */ (null), firstRange: 0 };
    /** @type {[number, Uint8Array][] | null} With `keep`: each piece read, at its byte offset (null: not kept, or let go). */
    this.pieces = o.keep ? [] : null;
  }

  /** The whole file, when the pieces read cover every byte of it (a seek can leave a gap: then null). */
  whole() {
    const size = this.size;
    if (!this.pieces || !size) return null;
    const sorted = this.pieces.slice().sort((a, b) => a[0] - b[0]);
    let reach = 0;
    for (const [at, b] of sorted) {
      if (at > reach) return null;
      reach = Math.max(reach, at + b.length);
    }
    if (reach < size) return null;
    const out = new Uint8Array(size);
    reach = 0;
    for (const [at, b] of sorted) {
      const end = Math.min(size, at + b.length);
      if (end > reach) out.set(b.subarray(reach - at, end - at), reach);
      reach = Math.max(reach, end);
    }
    return out;
  }

  /** Samples waiting for the feeder. */
  get queued() {
    return this.packets.reduce((n, p) => n + p.samples - p.discard, 0);
  }

  /** Bytes per second of audio: the catalog's figures, else what has been read, else a guess (192 kb/s). */
  bytesPerSecond() {
    const { bytes, durationMs } = this.track;
    if (bytes && durationMs) return (bytes * 1000) / durationMs;
    if (this.audioSamples > RATE) return (this.audioBytes * RATE) / this.audioSamples;
    return 24_000;
  }

  /** Waiting packets, oldest first, up to `max` samples (whole packets only). @param {number} max */
  take(max) {
    let n = 0;
    let i = 0;
    while (i < this.packets.length && n + this.packets[i].samples <= max) n += this.packets[i++].samples;
    return this.packets.splice(0, i);
  }

  /**
   * Reads up to `n` more bytes, handing each piece to the demuxer as it arrives; `onData` runs after
   * each piece that gave packets. Ends the stream at the file's end.
   * @param {number} n @param {() => void} onData @param {AbortSignal} signal
   */
  async fill(n, onData, signal) {
    for (let attempt = 0; !this.done; ) {
      if (this.size && this.pos >= this.size) return this.finish();
      const from = this.pos;
      const to = (this.size ? Math.min(this.size, from + n) : from + n) - 1;
      this.pending++;
      let failure = null;
      try {
        const res = await this.request(from, to, signal);
        if (!res) return this.finish();
        if (!res.body) throw new StreamError('no-body');
        const reader = res.body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const net = this.net;
          net.lastByteAt = this.alive = this.now();
          this.failingSince = 0;
          net.firstByteAt ||= net.lastByteAt;
          net.bytes += value.length;
          if (this.consume(value)) onData();
          if (this.done) {
            reader.cancel().catch(() => {});
            break;
          }
        }
        if (!this.done && (this.size ? this.pos >= this.size : this.pos - from < to - from + 1)) this.finish();
        return;
      } catch (e) {
        failure = e;
      } finally {
        this.pending--;
      }
      const e = failure;
      if (signal.aborted) throw e;
      if (e instanceof StreamError || e instanceof OggError) throw e;
      // A network failure, before or during the body: try again from the byte reached.
      if (this.pos > from) attempt = 0;
      await this.again(e, attempt++, signal);
    }
  }

  /**
   * A failure that may pass: the wait before try `n` + 1 (RETRY_MS, its last repeated), or a StreamError once
   * the failures have run GIVE_UP_MS without a byte. The stall guard reads the link as worked on meanwhile.
   * @param {unknown} e @param {number} n @param {AbortSignal} signal
   */
  async again(e, n, signal) {
    const code = e instanceof Transient ? e.message : 'network';
    this.failingSince ||= this.now();
    if (this.now() - this.failingSince >= GIVE_UP_MS) throw new StreamError(code);
    this.onRetry(code, n + 1);
    this.retrying++;
    this.alive = this.now();
    try {
      await this.sleep(RETRY_MS[Math.min(n, RETRY_MS.length - 1)], signal);
    } finally {
      this.retrying--;
      this.alive = this.now();
    }
  }

  /** @param {Uint8Array} bytes @returns {boolean} whether packets came out */
  consume(bytes) {
    const last = this.size > 0 && this.pos + bytes.length >= this.size;
    const piece = last ? bytes.subarray(0, this.size - this.pos) : bytes;
    if (this.pieces && piece.length) this.pieces.push([this.pos, piece]);
    const r = this.demux.push(piece, { last });
    this.pos += bytes.length;
    if (r.head) this.head = r.head;
    if (this.audioStart < 0 && this.demux.audioStart >= 0) this.audioStart = this.demux.audioStart;
    if (this.origin < 0 && this.demux.origin >= 0) this.origin = this.demux.origin;
    for (const p of r.packets) {
      this.packets.push(p);
      this.lastEnd = p.start + p.samples - p.discard;
      if (p.eos) this.endGranule = this.lastEnd;
      this.audioSamples += p.samples;
      this.audioBytes += p.data.length + 1;
    }
    if (this.demux.eos) this.finish();
    return r.packets.length > 0;
  }

  finish() {
    if (this.done) return;
    this.demux.end();
    this.done = true;
    if (this.endGranule < 0) this.endGranule = this.lastEnd;
  }

  /**
   * One Range request: the Response (206; or 200 for a request from byte 0 to a server without
   * ranges), or null past the end (416).
   * @param {number} from @param {number} to @param {AbortSignal} signal @returns {Promise<Response | null>}
   */
  async request(from, to, signal) {
    this.alive = this.now();
    if (!this.net.firstAt) Object.assign(this.net, { firstAt: this.alive, firstRange: to - from + 1 });
    for (let fresh = false; ; fresh = true) {
      let url;
      try {
        url = await this.track.url(fresh);
      } catch {
        throw new StreamError('sign');
      }
      let res;
      try {
        res = await this.fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal, credentials: 'omit', mode: 'cors' });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new Transient('network');
      }
      if (this.net.signMs === null && res.headers.has('th-sign-ms')) this.net.signMs = Number(res.headers.get('th-sign-ms'));
      if (res.status === 206) {
        const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(res.headers.get('content-range') ?? '');
        if (m && Number(m[1]) !== from) throw new StreamError('bad-range');
        if (m && m[3] !== '*') this.size = Number(m[3]);
        return res;
      }
      if (res.status === 200) {
        if (from > 0) throw new StreamError('no-range');
        const len = Number(res.headers.get('content-length'));
        if (len > 0) this.size = len;
        return res;
      }
      res.body?.cancel().catch(() => {});
      if (res.status === 416) return null;
      if ((res.status === 401 || res.status === 403 || res.status === 410) && !fresh) continue;
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Transient(`http-${res.status}`);
      throw new StreamError(`http-${res.status}`);
    }
  }

  /** The bytes `from`…`to` whole, tried again like `fill`. @param {number} from @param {number} to @param {AbortSignal} signal */
  async bytes(from, to, signal) {
    for (let attempt = 0; ; ) {
      let failure = null;
      this.pending++;
      try {
        const res = await this.request(from, to, signal);
        if (!res) return new Uint8Array(0);
        if (res.status === 200) throw new StreamError('no-range');
        // Read as it comes: each piece is a sign of life for the stall guard (a seek's probes too).
        const parts = [];
        let n = 0;
        const reader = res.body?.getReader();
        for (let r = await reader?.read(); reader && r && !r.done; r = await reader.read()) { this.alive = this.now(); this.failingSince = 0; parts.push(r.value); n += r.value.length; }
        const out = new Uint8Array(n);
        for (let at = 0, i = 0; i < parts.length; at += parts[i++].length) out.set(parts[i], at);
        return out;
      } catch (e) {
        failure = e;
      } finally {
        this.pending--;
      }
      if (signal.aborted || failure instanceof StreamError) throw failure;
      await this.again(failure, attempt++, signal);
    }
  }


  /**
   * Moves the reader to the last page that ends at or before `granule` less the pre-roll, so the next
   * `fill` reads from there; waiting packets are dropped. The file's start must have been read.
   * @param {number} granule @param {AbortSignal} signal
   */
  async seek(granule, signal) {
    if (!this.head || this.audioStart < 0) throw new StreamError('seek-early');
    const want = granule - PREROLL;
    const at = want > this.origin ? await this.bisect(want, signal) : this.audioStart;
    this.demux = new OggOpusDemuxer({ head: this.head, serial: this.demux.serial, resync: true });
    this.pos = at;
    this.packets = [];
    this.done = false;
    this.endGranule = -1;
    this.lastEnd = -1;
  }

  /** The byte offset of the last page whose granule is at most `want`. @param {number} want @param {AbortSignal} signal */
  async bisect(want, signal) {
    if (!this.size) await this.bytes(0, 0, signal);
    if (!this.size) throw new StreamError('no-size');
    let best = this.audioStart;
    let lo = this.audioStart;
    let loG = this.origin;
    let hi = this.size;
    const pre = this.head?.preSkip ?? 0;
    let hiG = this.track.durationMs ? this.origin + pre + this.track.durationMs * 48 : loG + ((hi - lo) * RATE) / this.bytesPerSecond();
    for (let i = 0; i < 40 && hi - lo > 2 * PROBE; i++) {
      // Interpolate on granules (Opus is close to a constant rate); every third probe halves instead.
      const frac = i % 3 === 2 || hiG <= loG ? 0.5 : Math.min(0.9, Math.max(0.1, (want - loG) / (hiG - loG)));
      const guess = Math.max(lo, Math.min(hi - PROBE, Math.floor(lo + frac * (hi - lo))));
      let found = granuleAfter(await this.bytes(guess, Math.min(this.size, guess + PROBE) - 1, signal));
      if (!found && guess + PROBE < hi) found = granuleAfter(await this.bytes(guess, Math.min(this.size, guess + MAX_PAGE + PROBE) - 1, signal));
      if (!found || guess + found.at >= hi) {
        hi = guess;
        continue;
      }
      if (found.page.granule <= want) {
        best = guess + found.at;
        lo = best + found.page.size;
        loG = found.page.granule;
      } else {
        hi = guess + found.at;
        hiG = found.page.granule;
      }
    }
    // Then page by page from `lo` (a page boundary) up to `hi`.
    let cursor = lo;
    let span = 2 * PROBE;
    while (cursor < hi) {
      const chunk = await this.bytes(cursor, Math.min(this.size, cursor + Math.max(span, hi - cursor + 4096)) - 1, signal);
      let at = 0;
      let page = null;
      while ((page = readPage(chunk, at))) {
        if (page.granule > want) return best;
        if (page.granule >= 0) best = cursor + at;
        at += page.size;
        if (cursor + at >= hi) return best;
      }
      if (!at) {
        // A page longer than the read: once more with room for the largest page.
        if (cursor + chunk.length >= this.size || span >= MAX_PAGE) return best;
        span = MAX_PAGE;
        continue;
      }
      cursor += at;
    }
    return best;
  }
}

/** The first whole page that ends a packet (granule ≥ 0). @param {Uint8Array} b */
function granuleAfter(b) {
  for (let found = findPage(b, 0); found; found = findPage(b, found.at + found.page.size)) {
    if (found.page.granule >= 0) return found;
  }
  return null;
}

/** STILL_MS: a request under way with no byte for this long counts as gone (a hung connection). Longer than the
 * music worker allows a slow answer (th/music/bridge.js ANSWER_MS, 24 s), so a slow one is not cut off first. */
export const STILL_MS = 25_000;

/**
 * The link as the stall guard reads it, over a song's readers: `busy` while any request (a fill's, a
 * seek's probes) is under way and showed life (its start or a byte) in the last STILL_MS, or a wait to try
 * again runs (`retrying`: the reader is on it); `quietMs` since the last sign of life.
 * @param {TrackReader[]} readers @param {number} now
 */
export function linkOf(readers, now) {
  let alive = 0, pending = false, retrying = false;
  for (const r of readers) { if (r.pending > 0) pending = true; if (r.retrying > 0) retrying = true; if (r.alive > alive) alive = r.alive; }
  const quietMs = alive ? now - alive : Infinity;
  return { busy: retrying || (pending && quietMs < STILL_MS), quietMs, retrying };
}
