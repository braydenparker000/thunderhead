// @ts-check
// What is tipped into this day's page of the Book of Hours (hours.js): decoded photographs (plates and the pending
// strip), voice memos played on the page, upload progress, music pick previews. `h` is the book's context.
import { normalizeAttachment } from './items/attachments.js';

/** @typedef {import('../book.js').Item} Item */
/** @typedef {import('../book.js').BookAttachment} BookAttachment */
/** @typedef {import('./types.js').HoursContext} HoursContext */

/** Decodes a data: URL into an HTMLImageElement for Canvas2D tipped-in plates. @param {string} src */
function decodeImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Extracts 26 normalized amplitude peaks from an AudioBuffer. @param {AudioBuffer} buf */
function peaksOf(buf) {
  const data = buf.getChannelData(0);
  const bars = 26;
  const step = Math.floor(data.length / bars) || 1;
  const raw = Array.from({ length: bars }, (_, k) => {
    let m = 0;
    for (let j = k * step; j < Math.min(data.length, (k + 1) * step); j += 64) m = Math.max(m, Math.abs(data[j]));
    return m;
  });
  const top = Math.max(...raw, 0.01);
  return raw.map((v) => Math.max(0.14, v / top));
}

/** The book's media; hears th:upload, stops a memo on destroy. @param {HoursContext} h */
export function createMedia(h) {
  const { view } = h;

  // --- cached decoded attachment images, upload progress, and inline voice-memo audio -------------------------
  /** @type {Map<string, HTMLImageElement>} */
  const imgCache = new Map();
  /** @type {Set<string>} */
  const imgLoading = new Set();
  /** @type {Map<string, number>} */
  const uploadProg = new Map();
  /** @type {Map<string, number[]>} */
  const peakCache = new Map();
  /** @type {Map<string, AudioBuffer>} */
  const audioBufs = new Map();
  /** @type {AudioContext | null} */
  let audioCtx = null;
  /** @type {{ id: string, src: AudioBufferSourceNode, startedAt: number, dur: number, raf: number } | null} */
  let playingMemo = null;

  /** @param {BookAttachment} att @param {boolean} [isPending] */
  function hydratePhoto(att, isPending = false) {
    if (!att.type.startsWith('image/')) return;
    const cached = imgCache.get(att.id);
    if (cached) {
      att.img = cached;
      return;
    }
    if (imgLoading.has(att.id)) return;
    imgLoading.add(att.id);
    const done = (/** @type {HTMLImageElement} */ im) => {
      imgCache.set(att.id, im);
      imgLoading.delete(att.id);
      if (isPending) syncPending();
      else {
        applyHydrated(h.items);
        view.touchChat();
      }
    };
    if (att.thumb) {
      decodeImg(att.thumb).then(done, () => imgLoading.delete(att.id));
    }
    if (!isPending && att.id) {
      h.loadShow()
        .then((s) => s?.pictureOf(att.id))
        .then((src) => (src ? decodeImg(src) : null))
        .then((im) => im && done(im))
        .catch(() => imgLoading.delete(att.id));
    }
  }

  /** Puts pictures, waveforms, playback and upload progress on the items' attachments. @param {Item[]} items */
  function applyHydrated(items) {
    for (const it of items) {
      if ((it.kind !== 'ask' && it.kind !== 'reply') || !it.attachments?.length) continue;
      for (const att of it.attachments) {
        if (att.type.startsWith('image/')) {
          const im = imgCache.get(att.id);
          if (im) att.img = im;
          else hydratePhoto(att);
        } else if (att.type.startsWith('audio/')) {
          const pks = peakCache.get(att.id);
          if (pks) att.peaks = pks;
          att.playing = playingMemo?.id === att.id;
          if (playingMemo?.id === att.id && audioCtx) {
            att.playFrac = Math.min(1, (audioCtx.currentTime - playingMemo.startedAt) / Math.max(0.1, playingMemo.dur));
          } else att.playFrac = 0;
        }
        const up = uploadProg.get(att.id);
        if (up !== undefined && up < 1) att.progress = up;
        else delete att.progress;
      }
    }
  }

  function stopMemo() {
    if (!playingMemo) return;
    cancelAnimationFrame(playingMemo.raf);
    playingMemo.src.onended = null;
    try {
      playingMemo.src.stop();
    } catch {}
    playingMemo = null;
    applyHydrated(h.items);
    view.touchChat();
  }
  h.teardown(() => {
    stopMemo();
    void audioCtx?.close().catch(() => {});
  });

  /** Plays or pauses a voice memo directly on the Book of Hours page. @param {BookAttachment} att */
  async function toggleMemo(att) {
    if (playingMemo?.id === att.id) return void stopMemo();
    stopMemo();
    const show = await h.loadShow();
    if (!show) return;
    try {
      audioCtx ??= new AudioContext();
      await audioCtx.resume().catch(() => {});
      let buf = audioBufs.get(att.id);
      if (!buf) {
        const b = await show.bytesOf(att.id);
        const ab = await b.arrayBuffer();
        buf = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(ab);
        audioBufs.set(att.id, buf);
        peakCache.set(att.id, peaksOf(buf));
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(audioCtx.destination);
      const startedAt = audioCtx.currentTime;
      const dur = buf.duration;
      const tick = () => {
        if (!playingMemo || playingMemo.id !== att.id) return;
        applyHydrated(h.items);
        view.touchChat();
        playingMemo.raf = requestAnimationFrame(tick);
      };
      src.onended = () => {
        if (playingMemo?.id === att.id) stopMemo();
      };
      playingMemo = { id: att.id, src, startedAt, dur, raf: 0 };
      src.start(0);
      playingMemo.raf = requestAnimationFrame(tick);
      applyHydrated(h.items);
      view.touchChat();
    } catch {}
  }

  h.on(document, 'th:upload', (/** @type {CustomEvent<{ id: string, p: number }>} */ e) => {
    const { id, p } = e.detail;
    uploadProg.set(id, p);
    applyHydrated(h.items);
    view.touchChat();
  });

  // --- inline music pick preview playback ---------------------------------------------------------------------
  const pickAnchor = document.createElement('span');
  /** @param {string} id */
  async function togglePick(id) {
    try {
      const { togglePreview } = await import('/th/music/preview.js');
      await togglePreview(id, pickAnchor, (onPlay, line) => {
        view.setMeta({ playingPick: onPlay ? id : '' });
        if (!onPlay && line) h.notify(line);
      });
    } catch {
      h.notify("Couldn't play this preview just now.");
    }
  }

  // --- the pending strip at the foot ----------------------------------------------------------------------------
  function syncPending() {
    if (!h.attachState) return;
    const list = h.attachState.picked.map((f) => {
      const att = normalizeAttachment(f);
      const im = imgCache.get(att.id);
      if (im) att.img = im;
      else if (att.type.startsWith('image/')) hydratePhoto(att, true);
      return att;
    });
    view.setPending(list);
  }

  return { applyHydrated, stopMemo, toggleMemo, togglePick, syncPending };
}
