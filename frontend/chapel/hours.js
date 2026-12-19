// @ts-check
// The Book of Hours on the chapel's desk (EVENING-CHAPEL.md): today's conversation in ink on the right page
// with full normal-chat parity (tipped-in photo plates, file docket slips, playable voice memos, hold-to-dictate,
// code boxes with copy, structured blocks + inspector, study citations, action chips, follow-ups/choices, sources,
// reply actions, find in today, working status + stop, inline retry/undo, off-the-record, live command hints,
// and the compact wax-seal stamp); the day's scrollable Briefing on the left; and under the leaf the scrollable
// Table of conversations.
import { CATCH, clockRubric, inside, loadFaces, ROOM, tableEntryAt, tableGroups, WRITING } from './book.js';
import { createBookView } from './bookview.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
/** @typedef {import('./book.js').BookCode} BookCode */
/** @typedef {import('./book.js').Briefing} Briefing */
/** @typedef {import('./book.js').TableGroup} TableGroup */
/** @typedef {import('../../shared/contract/briefing.ts').BriefingResponse} BriefingResponse */
/** @typedef {import('../../shared/contract/api.ts').Thread} Thread */

const REPLIES = new Set(['text', 'question', 'card', 'voice']);
const LPS = 22;
const PU_PER_PX = 2.9;
const SWIPE = 60;
const BRIEF_MS = 5 * 60_000;
const FRESH_MS = 60_000;
const HOLD_MS = 280;
const PICK_RE = /\(pick:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;
const CITE_RE = /\[\[book:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#p(\d{1,5})\.b(\d{1,4})\]\]/gi;
const BOOK_REF_RE = /^book:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#p(\d{1,5})\.b(\d{1,4})$/i;

/** A reply's words as the hand writes them: no marks of emphasis, headings, code or links; its paragraphs and a
 * list's items each on a line of their own. @param {string} s */
export function plain(s) {
  return s
    .replace(/\r/g, '')
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/gm, '\n')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[\s(])[*_](?=\S)([^*_\n]*?\S)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Splits a reply's raw Markdown into clean manuscript prose, fenced code blocks, and inline music pick IDs.
 * @param {string} raw */
export function extractReplyParts(raw) {
  /** @type {BookCode[]} */
  const codeBlocks = [];
  /** @type {string[]} */
  const picks = [];
  const withoutCode = raw.replace(/\r/g, '').replace(/```([\w+#.-]{0,20})[^\n]*\n([\s\S]*?)```/g, (_, lang, body) => {
    const text = String(body || '').replace(/\n$/, '');
    if (text.trim()) codeBlocks.push(lang ? { lang, text } : { text });
    return '\n';
  });
  const withoutPicks = withoutCode.replace(PICK_RE, (_, id) => {
    if (!picks.includes(id)) picks.push(id);
    return '';
  });
  let citeIdx = 0;
  const withoutCites = withoutPicks.replace(CITE_RE, () => `[${++citeIdx}]`);
  return { text: plain(withoutCites), codeBlocks, picks };
}

/** Turns a `book:<id>#p<pg>.b<bk>` citation ref into a safe Study path, or null. @param {string} ref */
export function studyCitePath(ref) {
  const m = BOOK_REF_RE.exec(String(ref || '').trim());
  return m ? `/study/?book=${m[1]}&page=${m[2]}&block=${m[3]}` : null;
}

/** Normalizes a server Attachment or local LocalFile into a BookAttachment descriptor. @param {any} a
 * @returns {BookAttachment} */
export function normalizeAttachment(a) {
  const id = typeof a.ref === 'string' ? a.ref.replace(/^file:/, '') : String(a.id ?? '');
  return {
    id,
    name: String(a.name || 'Attachment'),
    type: String(a.type || 'application/octet-stream'),
    bytes: Number(a.bytes || 0),
    ...(a.seconds != null ? { seconds: Number(a.seconds) } : {}),
    ...(a.text ? { text: String(a.text) } : {}),
    ...(a.thumb ? { thumb: String(a.thumb) } : {}),
  };
}

/**
 * The conversation as the book writes it: an hour's rubric before the first line of each hour; the owner's words
 * (and inline attachments / wait reasons); the mind's replies with their gilded initial, code boxes, structured
 * blocks, citations, chips, choices/follow-ups, and sources; system cards & reminders; and the working status + Stop.
 * @param {Shown[]} shown
 * @param {{ starts?: Map<string, number>, waiting?: Shown | null, since?: number,
 *   work?: { title?: string, note?: string, stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] } | null,
 *   why?: { id: string, text: string } | null }} [o]
 * @returns {Item[]}
 */
export function itemsFrom(shown, o = {}) {
  /** @type {Item[]} */
  const items = [];
  let hour = '';
  const latestReply = shown.findLast((m) => m.author === 'mind' && m.kind !== 'progress' && m.kind !== 'error');
  const lastMsg = shown[shown.length - 1];
  const latestIsLast =
    latestReply &&
    lastMsg &&
    (latestReply.id === lastMsg.id || (lastMsg.author === 'mind' && lastMsg.kind === 'progress'));

  for (const m of shown) {
    const any = /** @type {any} */ (m);
    if (m.author === 'mind' && m.kind === 'progress') continue;
    const rawFiles = m.local ? (m.files ?? []) : (m.attachments ?? []);
    const attachments = rawFiles.length ? rawFiles.map(normalizeAttachment) : undefined;
    const mt = !m.local && m.meta && typeof m.meta === 'object' ? /** @type {any} */ (m.meta) : {};

    // System card (home lines / overnight / plans with Undo / voice-change card)
    if (m.author === 'system' && m.kind === /** @type {any} */ ('card')) {
      const cardLines = Array.isArray(mt.lines) ? mt.lines : [{ text: m.body ?? '' }];
      const body = cardLines
        .map((/** @type {any} */ l) => String(l.text || '').trim())
        .filter(Boolean)
        .join('\n');
      if (!body) continue;
      const d = new Date(m.created_at);
      const h = `${d.toDateString()} ${d.getHours()}`;
      if (h !== hour) {
        hour = h;
        items.push({ kind: 'rubric', text: clockRubric(d.getHours()) });
      }
      const undoLine = cardLines.find((/** @type {any} */ l) => l?.undo && l?.ledger);
      items.push({
        kind: 'note',
        text: plain(body),
        ...(mt.night ? { night: true } : {}),
        ...(undoLine ? { undoId: String(undoLine.ledger) } : {}),
        ...(mt.settings === 'mind' ? { settings: 'mind' } : {}),
      });
      continue;
    }

    const isReply =
      (m.author === 'mind' || m.author === 'muse') &&
      m.kind !== 'error' &&
      (REPLIES.has(m.kind) || m.author === 'muse');
    const parts = isReply && m.author !== 'muse' ? extractReplyParts(m.body ?? '') : null;
    const words = m.author === 'owner' ? (m.body?.trim() ?? '') : parts ? parts.text : plain(m.body ?? '');
    if (
      !words &&
      !attachments?.length &&
      !parts?.codeBlocks.length &&
      !parts?.picks.length &&
      !Array.isArray(mt.blocks)
    ) {
      continue;
    }

    const d = new Date(m.created_at);
    const h = `${d.toDateString()} ${d.getHours()}`;
    if (h !== hour) {
      hour = h;
      items.push({ kind: 'rubric', text: clockRubric(d.getHours()) });
    }

    if (m.author === 'owner') {
      const why = o.why?.id === m.id ? o.why.text : undefined;
      const queued = m.local && any.state === 'queued' ? 'queued' : undefined;
      items.push({
        kind: 'ask',
        text: words,
        ...(attachments ? { attachments } : {}),
        ...(why ? { why } : {}),
        ...(queued ? { state: queued } : {}),
      });
      if (m.local && any.state === 'failed') {
        items.push({ kind: 'note', text: 'Not sent.', retryId: m.id });
      }
    } else if (isReply) {
      const start = o.starts?.get(m.id);
      const allBlocks = Array.isArray(mt.blocks) ? mt.blocks : [];
      const blocks = allBlocks.filter((/** @type {any} */ b) => b?.type && b.type !== 'choice').slice(0, 4);
      const rawCites = Array.isArray(mt.cite?.citations) ? mt.cite.citations : [];
      const cites = rawCites
        .filter((/** @type {any} */ c) => c?.ref && c?.label)
        .slice(0, 5)
        .map((/** @type {any} */ c) => ({ ref: String(c.ref), label: String(c.label) }));
      const chip =
        mt.chip && typeof mt.chip.app === 'string' && typeof mt.chip.label === 'string'
          ? { app: mt.chip.app, path: String(mt.chip.path || ''), label: mt.chip.label }
          : undefined;

      /** @type {{ label: string, choice?: boolean }[]} */
      let followups = [];
      if (latestIsLast && latestReply?.id === m.id) {
        const choiceOpts = allBlocks.find((/** @type {any} */ b) => b?.type === 'choice')?.options;
        const choices = Array.isArray(choiceOpts)
          ? choiceOpts
              .filter((/** @type {any} */ x) => typeof x === 'string' && x.trim())
              .slice(0, 4)
              .map((/** @type {string} */ x) => ({ label: x.trim().slice(0, 40), choice: true }))
          : [];
        const rawFollow = Array.isArray(mt.followups) ? mt.followups : [];
        followups =
          choices.length >= 2
            ? choices
            : rawFollow
                .filter((/** @type {any} */ f) => typeof f === 'string' && f.trim())
                .slice(0, 2)
                .map((/** @type {string} */ f) => ({ label: f.trim().slice(0, 60) }));
      }
      const using = Array.isArray(mt.using) && mt.using.length ? mt.using.slice(0, 6) : undefined;
      const rawBody = m.body ?? '';
      /** @type {Extract<Item, { kind: 'reply' }>} */
      const item = {
        kind: 'reply',
        text: words || (parts?.codeBlocks.length ? 'Code:' : ' '),
        ...(m.id ? { id: m.id } : {}),
        ...(rawBody && rawBody !== words ? { rawBody } : {}),
        ...(start != null ? { start, lps: Math.max(LPS, words.length / 10) } : {}),
        ...(attachments ? { attachments } : {}),
        ...(parts?.codeBlocks.length ? { codeBlocks: parts.codeBlocks } : {}),
        ...(parts?.picks.length ? { picks: parts.picks } : {}),
        ...(blocks.length ? { blocks } : {}),
        ...(cites.length ? { cites } : {}),
        ...(chip ? { chip } : {}),
        ...(followups.length ? { followups } : {}),
        ...(using ? { using } : {}),
      };
      items.push(item);
    } else {
      items.push({
        kind: 'note',
        text: words,
        ...(m.author === 'system' && !m.local && mt.reminder ? { reminder: true } : {}),
      });
    }
  }
  if (o.waiting) {
    const w = o.work;
    items.push({
      kind: 'thinking',
      start: o.since ?? 0,
      ...(w?.title ? { title: w.title } : {}),
      ...(w?.note ? { note: w.note } : {}),
      ...(w?.stop && w.stop !== 'none' ? { stop: w.stop } : {}),
      ...(w?.using?.length ? { using: w.using } : {}),
    });
  }
  return items;
}

/** The time of a moment as the book writes it, by the owner's clock setting ("18.30", or "6.30 pm").
 * @param {number} ms @param {boolean} twelve */
export function clockOf(ms, twelve) {
  const d = new Date(ms);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return twelve ? `${h % 12 || 12}.${mm} ${h < 12 ? 'am' : 'pm'}` : `${String(h).padStart(2, '0')}.${mm}`;
}

/**
 * The left page from the Briefing (GET /v1/briefing, BriefingResponse).
 * @param {BriefingResponse} b @param {Date} date @param {boolean} [twelve]
 * @returns {Briefing}
 */
export function briefingFrom(b, date, twelve = false) {
  /** @type {Briefing['sections']} */
  const sections = [];
  const w = b.weather;
  if (w && (w.temp || w.detail)) {
    const next = w.temp && w.tomorrow ? ` Tomorrow ${w.tomorrow.high}° and ${w.tomorrow.low}°.` : '';
    sections.push({ head: 'The weather', text: `${w.temp ? `${w.temp}. ` : ''}${w.detail}${next}`.trim() });
  }
  for (const t of b.tiles ?? []) {
    if (t.kind === 'calendar') {
      /** @type {[string, string][]} */
      const rows = t.today.map((e) => [e.all_day ? 'All day' : clockOf(e.start, twelve), e.title]);
      if (t.tomorrow)
        rows.push([
          'Tomorrow',
          `${t.tomorrow.all_day ? '' : `${clockOf(t.tomorrow.start, twelve)} `}${t.tomorrow.title}`,
        ]);
      sections.push(rows.length ? { head: 'This day', rows } : { head: 'This day', text: t.notice ?? t.detail });
    } else if (t.kind === 'due') {
      const rows = t.items.slice(0, 5).map((r) => /** @type {[string, string]} */ ([clockOf(r.at, twelve), r.text]));
      sections.push(
        rows.length ? { head: 'Things due', rows } : { head: 'Things due', text: `${t.value}. ${t.detail}` },
      );
    } else if (t.kind === 'report') {
      sections.push({ head: 'The night', text: [t.value, t.detail].filter(Boolean).join('. ') });
    } else if (t.kind === 'waiting') {
      sections.push({ head: 'Waiting on you', text: [t.value, t.detail].filter(Boolean).join('. ') });
    } else if (t.kind === 'holiday') {
      sections.push({ head: 'Holidays', text: `${t.value}, ${t.detail}.` });
    } else if (t.kind === 'night') {
      sections.push({ head: t.label, text: [t.value, t.detail].filter(Boolean).join('. ') });
    }
  }
  const wrong = [...(b.alarms ?? []), b.night, b.muse, b.quota].filter(Boolean).join(' ');
  if (wrong) sections.push({ head: 'Not working right', text: wrong });
  return { date, sections };
}

/**
 * The Table from the book's conversations, newest first.
 * @param {Thread[]} threads @param {Date} today @param {(t: Thread) => string} title
 * @returns {TableGroup[]}
 */
export function tableFrom(threads, today, title) {
  const list = threads
    .filter((t) => t.kind !== 'off_record')
    .sort((a, b) => b.updated_at - a.updated_at)
    .map((t) => ({ title: title(t), at: new Date(t.updated_at), id: t.id }));
  return tableGroups(list, today);
}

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

/**
 * Binds the book to home: its pages, inline attachments, full normal-chat actions, voice dictation, find, and gestures.
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, canvas: HTMLCanvasElement, ask: HTMLFormElement,
 *   q: HTMLTextAreaElement, open: () => boolean, turn: (to: 'L' | 'R' | 'T') => void,
 *   thread: (id: string) => void, plain: () => void, room: () => void,
 *   blob?: (path: string) => Promise<Blob>, onSeal?: () => void, onBriefing?: (b: BriefingResponse) => void }} o
 */
export async function createHours({
  chapel,
  scene,
  canvas,
  ask,
  q,
  open,
  turn,
  thread,
  plain,
  room,
  blob,
  onSeal,
  onBriefing,
}) {
  const [{ current }, { waitingFor }, { pref }, { kv }, { api, signedIn }, convos, { titleOf }, { haptic }] =
    await Promise.all([
      import('/th/chat/index.js'),
      import('/th/chat/model.js'),
      import('/th/pref.js'),
      import('/th/idb.js'),
      import('/th/client.js'),
      import('/th/convos/data.js'),
      import('/th/convos/model.js'),
      import('/th/motion.js'),
    ]);
  /** @type {typeof import('/th/attach/state.js') | null} */
  const attachState = await import('/th/attach/state.js').catch(() => null);
  /** @type {typeof import('/th/attach/show.js') | null} */
  let attachShow = null;
  const loadShow = () =>
    attachShow
      ? Promise.resolve(attachShow)
      : import('/th/attach/show.js').then((m) => (attachShow = m)).catch(() => null);
  /** Preloaded so Camera/Photos/Files open synchronously inside the user tap on Android Chrome.
   * @type {typeof import('/th/attach/sheet.js') | null} */
  let attachSheet = null;
  const loadSheet = () =>
    attachSheet
      ? Promise.resolve(attachSheet)
      : import('/th/attach/sheet.js').then((m) => (attachSheet = m)).catch(() => null);
  /** @param {string} act */
  const runAttachAct = (act) => {
    if (attachSheet) return void attachSheet.act(act);
    void loadSheet().then((m) => m?.act(act));
  };
  /** @param {string} msg @param {any} [opt] */
  const notify = (msg, opt) => {
    void import('/th/ui.js').then((u) => u.toast(msg, opt)).catch(() => {});
  };

  await loadFaces();
  const mem = /** @type {any} */ (navigator).deviceMemory ?? 4;
  const view = createBookView({ chapel, book: scene.live.book, scale: mem <= 4 ? 0.68 : 0.78 });
  /** @type {(() => void)[]} */
  const offs = [];
  /** @param {EventTarget} t @param {string} type @param {any} fn @param {any} [opt] */
  const on = (t, type, fn, opt) => {
    t.addEventListener(type, fn, opt);
    offs.push(() => t.removeEventListener(type, fn, opt));
  };
  /** @type {'R' | 'L' | 'T'} */
  let page = 'R';
  let gone = false;
  const twelve = () => pref('appearance.clock') === '12';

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
        applyHydrated(lastItems);
        view.touchChat();
      }
    };
    if (att.thumb) {
      decodeImg(att.thumb).then(done, () => imgLoading.delete(att.id));
    }
    if (!isPending && att.id) {
      loadShow()
        .then((s) => s?.pictureOf(att.id))
        .then((src) => (src ? decodeImg(src) : null))
        .then((im) => im && done(im))
        .catch(() => imgLoading.delete(att.id));
    }
  }

  /** @param {Item[]} items */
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
    applyHydrated(lastItems);
    view.touchChat();
  }
  offs.push(() => {
    stopMemo();
    void audioCtx?.close().catch(() => {});
  });

  /** Plays or pauses a voice memo directly on the Book of Hours page. @param {BookAttachment} att */
  async function toggleMemo(att) {
    if (playingMemo?.id === att.id) return void stopMemo();
    stopMemo();
    const show = await loadShow();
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
        applyHydrated(lastItems);
        view.touchChat();
        playingMemo.raf = requestAnimationFrame(tick);
      };
      src.onended = () => {
        if (playingMemo?.id === att.id) stopMemo();
      };
      playingMemo = { id: att.id, src, startedAt, dur, raf: 0 };
      src.start(0);
      playingMemo.raf = requestAnimationFrame(tick);
      applyHydrated(lastItems);
      view.touchChat();
    } catch {}
  }

  on(document, 'th:upload', (/** @type {CustomEvent<{ id: string, p: number }>} */ e) => {
    const { id, p } = e.detail;
    uploadProg.set(id, p);
    applyHydrated(lastItems);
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
        if (!onPlay && line) notify(line);
      });
    } catch {
      notify("Couldn't play this preview just now.");
    }
  }

  // --- hold-to-dictate directly onto the writing line ---------------------------------------------------------
  /** @type {Promise<[typeof import('/th/dictate/dictate.js'), typeof import('/th/dictate/mic.js')]> | null} */
  let dictateMods = null;
  /** @type {{ stop: () => Promise<void> } | null} */
  let dictation = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let voiceHold;
  let voiceHeld = false;
  const stopVoiceHold = () => {
    clearTimeout(voiceHold);
    voiceHold = undefined;
    if (!voiceHeld) return false;
    voiceHeld = false;
    void dictation?.stop();
    return true;
  };
  offs.push(() => {
    clearTimeout(voiceHold);
    void dictation?.stop();
  });

  // --- chapel-styled dark-vellum overlays (attach drawer, reply actions, block/sources modal, find bar) -------
  /** @type {HTMLElement | null} */
  let sheetOverlay = null;
  function closeOverlay() {
    if (!sheetOverlay) return;
    sheetOverlay.remove();
    sheetOverlay = null;
  }
  offs.push(closeOverlay);

  /** Helper: mounts a chapel-styled bottom sheet or modal backdrop. @param {HTMLElement} card */
  function showOverlay(card) {
    closeOverlay();
    q.blur();
    const wrap = document.createElement('div');
    wrap.className = 'chapel-attach-wrap';
    wrap.append(card);
    wrap.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap) closeOverlay();
    });
    document.body.append(wrap);
    sheetOverlay = wrap;
    requestAnimationFrame(() => wrap.classList.add('in'));
  }

  function openAttach() {
    if (sheetOverlay?.dataset.kind === 'attach') return void closeOverlay();
    void loadSheet();
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Attach to the Book of Hours');
    const head = document.createElement('div');
    head.className = 'ca-head';
    head.textContent = 'Tip into the page';
    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    for (const [act, title, sub] of [
      ['camera', 'Camera', 'Take a photograph'],
      ['photos', 'Photos', 'From this phone'],
      ['files', 'Files', 'Documents & PDFs'],
      ['memo', 'Voice memo', 'Record in ink'],
      ['remind', 'Remind me', 'Set a reminder'],
      ['otr', 'Off the record', 'Never remembered'],
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ca-btn';
      b.dataset.act = act;
      const t = document.createElement('span');
      t.className = 'ca-t';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'ca-s';
      s.textContent = sub;
      b.append(t, s);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeOverlay();
        runAttachAct(act);
      });
      grid.append(b);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, grid, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'attach';
  }

  /** Opens dark-vellum Reply Actions sheet (Copy, Shorter, Say more, Ask about this, Sources).
   * @param {{ id: string, rawBody: string, using?: any[] }} target */
  function openReplySheet(target) {
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-reply';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Reply actions');
    const head = document.createElement('div');
    head.className = 'ca-head';
    const ex = target.rawBody.replace(/\s+/g, ' ').trim();
    head.textContent = ex.length > 52 ? `“${ex.slice(0, 51)}…”` : `“${ex}”`;
    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    /** @param {string} title @param {string} sub @param {() => void} fn */
    const addBtn = (title, sub, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ca-btn';
      const t = document.createElement('span');
      t.className = 'ca-t';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'ca-s';
      s.textContent = sub;
      b.append(t, s);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeOverlay();
        fn();
      });
      grid.append(b);
    };
    addBtn('Copy', 'To clipboard', async () => {
      try {
        await navigator.clipboard.writeText(target.rawBody);
        notify('Copied');
      } catch {
        notify("Couldn't copy text.");
      }
    });
    addBtn('Ask about this', 'Quote on the line', () => {
      void import('/th/reply/actions.js')
        .then((a) => {
          a.about({ id: target.id, body: target.rawBody });
          syncChrome();
        })
        .catch(() => {});
    });
    addBtn('Shorter', 'Ask for less', () => current.ops?.send('Shorter, please.', target.id));
    addBtn('Say more', 'Go deeper', () => current.ops?.send('Say more about that.', target.id));
    if (target.using?.length) {
      addBtn('How I got this', `${target.using.length} sources`, () => void openUsingSheet(target.using ?? []));
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, grid, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'reply';
  }

  /** Opens a dark-vellum inspector modal for interactive blocks (charts, perspective tabs). @param {any} b */
  async function openBlockModal(b) {
    const mod = await import('/th/chat/blocks.js').catch(() => null);
    if (!mod) return;
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-modal';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', String(b?.title || b?.type || 'Details'));
    const body = document.createElement('div');
    body.className = 'cm-body';
    body.append(mod.block(b, []));
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(body, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'modal';
  }

  /** Opens a dark-vellum sources sheet ("How I got this") using the real clickable chips. @param {any[]} list */
  async function openUsingSheet(list) {
    const mod = await import('/th/chat/using.js').catch(() => null);
    if (!mod) return;
    const usable = mod.usable(list);
    if (!usable.length) return;
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-modal';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'How I got this');
    const head = document.createElement('div');
    head.className = 'ca-head';
    head.textContent = 'How I got this';
    const chips = document.createElement('div');
    chips.className = 'cm-chips';
    const openChip = (/** @type {{ app: string, path: string, label: string }} */ ch) => {
      closeOverlay();
      void current.ops?.chip(ch);
    };
    for (const u of usable) {
      const c = mod.chip(u, openChip);
      c.addEventListener('click', () => closeOverlay());
      chips.append(c);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, chips, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'using';
  }

  // --- Find in Today bar (dark vellum & brass) ----------------------------------------------------------------
  /** @type {HTMLElement | null} */
  let findBar = null;
  let findQuery = '';
  /** @type {number[]} */
  let findHits = [];
  let findPos = 0;

  function recomputeFind(scroll = false) {
    const needle = findQuery.trim().toLowerCase();
    findHits = [];
    if (needle) {
      lastItems.forEach((it, idx) => {
        if (it.kind === 'rubric' || it.kind === 'thinking') return;
        const hay = ((it.kind === 'reply' ? it.rawBody : '') || it.text || '').toLowerCase();
        if (hay.includes(needle)) findHits.push(idx);
      });
    }
    if (findPos >= findHits.length) findPos = Math.max(0, findHits.length - 1);
    const activeIdx = findHits.length ? findHits[findPos] : -1;
    view.setMeta({ find: findQuery, findIndex: activeIdx });
    if (scroll && activeIdx >= 0) view.scrollToItem(activeIdx);
    const cnt = findBar?.querySelector('.cf-cnt');
    if (cnt) cnt.textContent = findQuery.trim() ? (findHits.length ? `${findPos + 1} / ${findHits.length}` : '0') : '';
  }

  function closeFind() {
    if (!findBar) return;
    findBar.remove();
    findBar = null;
    findQuery = '';
    findHits = [];
    findPos = 0;
    view.setMeta({ find: '', findIndex: -1 });
  }
  offs.push(closeFind);

  function openFind() {
    if (findBar) {
      /** @type {HTMLInputElement | null} */ (findBar.querySelector('input'))?.focus();
      return;
    }
    closeOverlay();
    q.blur();
    const bar = document.createElement('div');
    bar.className = 'chapel-find';
    bar.setAttribute('role', 'search');
    bar.setAttribute('aria-label', 'Find in today');
    const inp = document.createElement('input');
    inp.type = 'search';
    inp.placeholder = 'Find in today…';
    inp.value = findQuery;
    const cnt = document.createElement('span');
    cnt.className = 'cf-cnt';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.textContent = '↑';
    prev.setAttribute('aria-label', 'Previous match');
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = '↓';
    next.setAttribute('aria-label', 'Next match');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close find');
    inp.addEventListener('input', () => {
      findQuery = inp.value;
      findPos = Math.max(0, findHits.length - 1);
      recomputeFind(true);
    });
    prev.addEventListener('click', () => {
      if (!findHits.length) return;
      findPos = (findPos - 1 + findHits.length) % findHits.length;
      recomputeFind(true);
    });
    next.addEventListener('click', () => {
      if (!findHits.length) return;
      findPos = (findPos + 1) % findHits.length;
      recomputeFind(true);
    });
    close.addEventListener('click', closeFind);
    bar.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    bar.append(inp, cnt, prev, next, close);
    document.body.append(bar);
    findBar = bar;
    recomputeFind(false);
    requestAnimationFrame(() => inp.focus());
  }

  // --- pending attachments strip & live chrome (OTR, status, #about quote, #cmdhint) --------------------------
  function syncPending() {
    if (!attachState) return;
    const list = attachState.picked.map((f) => {
      const att = normalizeAttachment(f);
      const im = imgCache.get(att.id);
      if (im) att.img = im;
      else if (att.type.startsWith('image/')) hydratePhoto(att, true);
      return att;
    });
    view.setPending(list);
  }
  if (attachState) {
    attachState.onPicked(syncPending);
    syncPending();
  }

  const readOtr = () => {
    try {
      return Boolean(localStorage.getItem('th.p.otr'));
    } catch {
      return false;
    }
  };
  function syncChrome() {
    const aboutText = document.querySelector('#about span')?.textContent?.trim() ?? '';
    const hintText = document.querySelector('#cmdhint')?.textContent?.trim() ?? '';
    view.setMeta({
      otr: readOtr(),
      status: current.status ?? null,
      about: aboutText,
      hint: hintText,
    });
  }
  on(document, 'th:otr', syncChrome);
  if (ask.parentElement) {
    const chromeObs = new MutationObserver(syncChrome);
    chromeObs.observe(ask.parentElement, { childList: true, subtree: true, characterData: true });
    offs.push(() => chromeObs.disconnect());
  }

  // --- the wax-seal stamp at the page's foot (stamp.js) -------------------------------------------------------
  /** @type {import('./stamp.js').Stamp | null} */
  let stamp = null;
  let sent = '';
  if (scene.press && blob)
    import('./stamp.js')
      .then(({ createStamp }) => createStamp({ chapel, scene, blob, here: () => open() && page === 'R' }))
      .then((s) => {
        if (gone) return s.destroy();
        stamp = s;
        view.setStamp(s.seal);
      })
      .catch(() => {});

  const hasContent = () => Boolean(q.value.trim() || attachState?.picked.length);
  function seal() {
    if (!stamp) return void ask.requestSubmit();
    if (!hasContent()) return void q.focus();
    if (stamp.pressing) return;
    void stamp.press(() => {
      sent = q.value;
      view.sealed(true);
      haptic('commit');
      onSeal?.();
      ask.requestSubmit();
    });
  }

  // --- the conversation: as th/chat shows it ------------------------------------------------------------------
  /** @type {Map<string, number>} */
  const starts = new Map();
  const known = new Set();
  let since = 0;
  let waitingId = '';
  let written = '';
  /** @type {Item[]} */
  let lastItems = [];

  function chat() {
    const shown = /** @type {Shown[]} */ (current.shown ?? []);
    const now = performance.now();
    for (const m of shown) {
      if (known.has(m.id)) continue;
      known.add(m.id);
      if ((m.author === 'mind' || m.author === 'muse') && Date.now() - m.created_at < FRESH_MS) starts.set(m.id, now);
    }
    const waiting = waitingFor(shown);
    if ((waiting?.id ?? '') !== waitingId) {
      waitingId = waiting?.id ?? '';
      since = now;
    }
    const items = itemsFrom(shown, { starts, waiting, since, work: current.work, why: current.why });
    const sig = JSON.stringify(items);
    if (sig !== written) {
      written = sig;
      lastItems = items;
      applyHydrated(lastItems);
      view.setChat(lastItems);
      if (findQuery.trim()) recomputeFind(false);
    }
    syncChrome();
    draft();
  }
  const writing = () => open() && page === 'R' && document.activeElement === q;
  function draft() {
    if ((q.value.trim() && q.value !== sent) || attachState?.picked.length) view.sealed(false);
    const w = writing();
    view.setDraft(open() && page === 'R' ? q.value : '', w ? (q.selectionEnd ?? q.value.length) : -1);
    const hintText = document.querySelector('#cmdhint')?.textContent?.trim() ?? '';
    view.setMeta({ hint: hintText });
    chapel.lean(w ? 1 : 0);
  }
  on(document, 'th:chat', chat);
  for (const t of ['input', 'focus', 'blur', 'select', 'selectionchange', 'keyup']) on(q, t, draft);
  on(document, 'selectionchange', draft);
  chat();

  // --- the Briefing (verso) -----------------------------------------------------------------------------------
  let asked = 0;
  async function briefing() {
    const today = new Date();
    /** @type {BriefingResponse | null} */
    const kept = await kv('th-data')
      .get('briefing')
      .catch(() => null);
    if (kept?.day) {
      view.setBriefing(briefingFrom(kept, today, twelve()));
      onBriefing?.(kept);
    }
    if (Date.now() - asked < BRIEF_MS) return;
    asked = Date.now();
    try {
      /** @type {BriefingResponse} */
      const b = await signedIn((t) => api.call('/v1/briefing', { token: t }));
      view.setBriefing(briefingFrom(b, new Date(), twelve()));
      onBriefing?.(b);
    } catch {
      asked = 0;
    }
  }

  // --- the Table (under the leaf) -----------------------------------------------------------------------------
  /** @type {TableGroup[]} */
  let groups = [];
  const table = () => {
    groups = tableFrom([...convos.list.threads.values()], new Date(), titleOf);
    view.setTable(groups);
  };
  async function tableOf() {
    if (await convos.fromCache().catch(() => false)) table();
    if (Date.now() - convos.list.at > 60_000) await convos.refresh().then(table, () => {});
  }

  // --- the hand on an open page: scroll with momentum, swipe, voice hold, interactive targets, seal -----------
  const hand = { id: -1, x: 0, y: 0, ly: 0, lt: 0, vy: 0, axis: '' };
  on(canvas, 'pointerdown', (/** @type {PointerEvent} */ e) => {
    if (!open()) return;
    e.preventDefault();
    Object.assign(hand, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ly: e.clientY,
      lt: performance.now(),
      vy: 0,
      axis: '',
    });
    canvas.setPointerCapture(e.pointerId);
    // Hold on the `voice` foot tool dictates straight onto the writing line
    if (page === 'R' && !dictation) {
      const r = canvas.getBoundingClientRect();
      const hit = view.hit(e.clientX - r.left, e.clientY - r.top);
      if (hit?.page === 'recto' && inside(hit, WRITING.voice)) {
        if (!dictateMods) {
          dictateMods = Promise.all([import('/th/dictate/dictate.js'), import('/th/dictate/mic.js')]);
        }
        const loading = dictateMods;
        voiceHeld = false;
        voiceHold = setTimeout(async () => {
          voiceHeld = true;
          try {
            const [d, mic] = await loading;
            const before = q.value;
            dictation = d.listen({
              hear: (audio) => signedIn((tok) => mic.hear(tok, audio)),
              onWords: (pieces) => {
                q.value = d.barText(before, pieces);
                q.dispatchEvent(new Event('input'));
              },
              onState: (s) => {
                view.setMeta({ voice: s === 'listening' ? 'listening' : s === 'finishing' ? 'finishing' : 'idle' });
              },
              onEnd: (why) => {
                dictation = null;
                view.setMeta({ voice: 'idle' });
                if (why === 'short') notify('Too short. Nothing was kept.');
                else if (why === 'denied') notify('Allow the microphone to dictate.');
                else if (why === 'deaf') notify("Couldn't hear that. Try again, or tap voice for a memo.");
                else q.focus();
              },
            });
            if (!voiceHeld) void dictation.stop();
          } catch {
            voiceHeld = false;
            view.setMeta({ voice: 'idle' });
          }
        }, HOLD_MS);
      }
    }
  });
  on(canvas, 'pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id || !open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (!hand.axis && Math.hypot(dx, dy) > 10) {
      hand.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (!voiceHeld) clearTimeout(voiceHold);
    }
    if (voiceHeld) return;
    const now = performance.now();
    const dt = Math.max(4, now - hand.lt) / 1000;
    const stepPx = e.clientY - hand.ly;
    if (hand.axis === 'y') {
      const dir = page === 'R' ? 1 : -1;
      const dPu = stepPx * PU_PER_PX * dir;
      view.scrollBy(dPu, page);
      hand.vy = hand.vy * 0.45 + (dPu / dt) * 0.55;
    }
    hand.ly = e.clientY;
    hand.lt = now;
  });
  on(canvas, 'pointercancel', () => {
    hand.id = -1;
    stopVoiceHold();
  });
  on(canvas, 'pointerup', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id) return;
    hand.id = -1;
    if (stopVoiceHold()) return;
    if (!open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (hand.axis === 'y') {
      if (performance.now() - hand.lt < 90) view.fling(hand.vy, page);
      return;
    }
    if (hand.axis === 'x' && Math.abs(dx) > SWIPE) {
      closeOverlay();
      closeFind();
      if (page === 'R') turn(dx > 0 ? 'L' : 'T');
      else if ((page === 'L' && dx < 0) || (page === 'T' && dx > 0)) turn('R');
      return;
    }
    if (hand.axis || Math.hypot(dx, dy) > 10) return;

    const r = canvas.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    const hit = view.hit(cx, cy);

    // 1. Explicit interactive targets on the open conversation page ALWAYS win before the 3D stamp bounding box
    if (hit?.page === 'recto' && page === 'R') {
      const target = view.hitTarget(hit.x, hit.y);
      if (target?.kind === 'attach' || inside(hit, WRITING.attach)) return void openAttach();
      if (target?.kind === 'voice' || inside(hit, WRITING.voice)) return void runAttachAct('memo');
      if (target?.kind === 'find' || inside(hit, WRITING.find)) return void openFind();
      if (target?.kind === 'pending-remove') return void attachState?.remove(target.id);
      if (target?.kind === 'about-clear') {
        document.querySelector('#about')?.remove();
        syncChrome();
        return;
      }
      if (target?.kind === 'otr-end') {
        void import('/th/record/record.js').then((rec) => rec.end()).catch(() => {});
        return;
      }
      if (target?.kind === 'status') {
        if (target.kindName === 'offline') notify("Messages send when you're back online.");
        else if (target.kindName === 'wake') notify("I'll answer when I'm back.");
        else if (target.kindName === 'quiet') {
          notify("I'll hold everything until then.", { label: 'End now', run: () => current.ops?.endQuiet() });
        }
        return;
      }
      if (target?.kind === 'newest') return void view.toEnd();
      if (target?.kind === 'stop') return void current.ops?.stop();
      if (target?.kind === 'retry') return void current.ops?.retry(target.id);
      if (target?.kind === 'undo') return void current.ops?.undo(target.id);
      if (target?.kind === 'mind-settings') {
        document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'mind' } }));
        return;
      }
      if (target?.kind === 'chip') return void current.ops?.chip(target.chip);
      if (target?.kind === 'followup') return void current.ops?.send(target.text, target.replyId);
      if (target?.kind === 'cite') {
        const path = studyCitePath(target.ref);
        if (path) {
          if (current.ops?.chip) void current.ops.chip({ app: 'study', path, label: target.label });
          else location.assign(path);
        }
        return;
      }
      if (target?.kind === 'code-copy') {
        void navigator.clipboard?.writeText(target.text).then(
          () => notify('Copied'),
          () => notify("Couldn't copy code."),
        );
        return;
      }
      if (target?.kind === 'pick') return void togglePick(target.id);
      if (target?.kind === 'block-open') return void openBlockModal(target.block);
      if (target?.kind === 'using') return void openUsingSheet(target.using);
      if (target?.kind === 'photo') {
        q.blur();
        void loadShow().then((m) => m?.openPhoto(target.att));
        return;
      }
      if (target?.kind === 'file') {
        q.blur();
        void loadShow().then((m) => m?.save(target.id, target.name));
        return;
      }
      if (target?.kind === 'memo') {
        q.blur();
        void toggleMemo(target.att);
        return;
      }
    }

    // 2. Wax-seal stamp (3D surface or drawn fallback seal)
    if (page === 'R' && stamp?.hit(cx, cy)) return void seal();
    if (hit?.page === 'recto' && page === 'R') {
      const s = WRITING.seal;
      if (Math.hypot(hit.x - s.x, hit.y - s.y) < s.r) return void seal();
      const target = view.hitTarget(hit.x, hit.y);
      if (target?.kind === 'draft' || (hit.y > WRITING.line.y0 && hit.x < WRITING.line.x1)) {
        q.focus();
        if (q.value) {
          const at = view.charAt(hit.x, hit.y);
          try {
            q.setSelectionRange(at, at);
          } catch {}
        }
        return;
      }
      if (inside(hit, ROOM.recto)) return void room();
      if (inside(hit, WRITING.plain)) return void plain();
      if (target?.kind === 'reply') return void openReplySheet(target);
      q.blur();
      return;
    }

    q.blur();
    if (!hit) return;
    const facing = (hit.page === 'table' && page === 'T') || (hit.page === 'verso' && page === 'L');
    if (facing && inside(hit, hit.page === 'verso' ? ROOM.verso : ROOM.recto)) return void room();
    if (hit.page === 'table' && page === 'T') {
      if (inside(hit, CATCH.table)) return turn('R');
      const entry = tableEntryAt(groups, hit.y, view.scrollOf('T'));
      if (entry?.id) thread(entry.id);
    } else if (hit.page === 'verso' && page === 'L' && inside(hit, CATCH.verso)) turn('R');
  });

  return {
    view,
    get page() {
      return page;
    },
    /** @param {'R' | 'L' | 'T'} p */
    at(p) {
      page = p;
      if (p !== 'T') view.leaf(-1);
      draft();
    },
    opened() {
      page = 'R';
      view.toEnd();
      void loadSheet();
      syncPending();
      syncChrome();
      draft();
      briefing().catch(() => {});
      tableOf().catch(() => {});
    },
    /** @param {'R' | 'L' | 'T'} p */
    toward(p) {
      closeOverlay();
      closeFind();
      stopMemo();
      stopVoiceHold();
      q.blur();
      view.setDraft('');
      if (p === 'L') briefing().catch(() => {});
      if (p === 'T') tableOf().catch(() => {});
    },
    destroy() {
      gone = true;
      closeOverlay();
      closeFind();
      stopMemo();
      stopVoiceHold();
      for (const off of offs.splice(0).reverse()) off();
      stamp?.destroy();
      view.destroy();
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createHours>>} Hours */
