// @ts-check
// The Book of Hours on the chapel's desk (EVENING-CHAPEL.md): today's conversation in ink on the right page
// with tipped-in photo plates, tucked file docket slips, inline playable voice-memo waveforms, a multi-line
// writing area, an attach folio-pin with pending thumbnails on the paper, and the wax-seal stamp; the day's
// scrollable Briefing on the left; and under the leaf the scrollable Table of conversations.
import { CATCH, clockRubric, inside, loadFaces, ROOM, tableEntryAt, tableGroups, WRITING } from './book.js';
import { createBookView } from './bookview.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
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
 * (and inline attachments); the mind's replies with their gilded initial; notes/errors in red; and the breathing
 * fleuron while awaiting a reply.
 * @param {Shown[]} shown
 * @param {{ starts?: Map<string, number>, waiting?: Shown | null, since?: number }} [o]
 * @returns {Item[]}
 */
export function itemsFrom(shown, o = {}) {
  /** @type {Item[]} */
  const items = [];
  let hour = '';
  for (const m of shown) {
    const any = /** @type {any} */ (m);
    if (m.author === 'mind' && m.kind === 'progress') continue;
    const rawFiles = m.local ? (m.files ?? []) : (m.attachments ?? []);
    const attachments = rawFiles.length ? rawFiles.map(normalizeAttachment) : undefined;
    const words = m.author === 'owner' ? (m.body?.trim() ?? '') : plain(m.body ?? '');
    if (!words && !attachments?.length) continue;
    const d = new Date(m.created_at);
    const h = `${d.toDateString()} ${d.getHours()}`;
    const said = m.author === 'owner' || ((m.author === 'mind' || m.author === 'muse') && m.kind !== 'error');
    if (h !== hour) {
      hour = h;
      items.push({ kind: 'rubric', text: clockRubric(d.getHours()) });
    }
    if (m.author === 'owner') {
      items.push({ kind: 'ask', text: words, ...(attachments ? { attachments } : {}) });
      if (m.local && any.state === 'failed')
        items.push({ kind: 'note', text: 'Not sent: the plain page sends it again.' });
    } else if (said && (REPLIES.has(m.kind) || m.author === 'muse')) {
      const start = o.starts?.get(m.id);
      items.push(
        start == null
          ? { kind: 'reply', text: words, ...(attachments ? { attachments } : {}) }
          : {
              kind: 'reply',
              text: words,
              start,
              lps: Math.max(LPS, words.length / 10),
              ...(attachments ? { attachments } : {}),
            },
      );
    } else {
      items.push({ kind: 'note', text: words });
    }
  }
  if (o.waiting) items.push({ kind: 'thinking', start: o.since ?? 0 });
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
 * Binds the book to home: its pages, inline attachments, attach drawer, and hand gestures.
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

  await loadFaces();
  const mem = /** @type {any} */ (navigator).deviceMemory ?? 4;
  const view = createBookView({ chapel, book: scene.live.book, scale: mem <= 4 ? 0.75 : 1 });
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
  offs.push(stopMemo);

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

  // --- chapel-styled dark-vellum attach drawer (opened from the folio-pin on the page) ------------------------
  /** @type {HTMLElement | null} */
  let drawer = null;
  function closeAttach() {
    if (!drawer) return;
    drawer.remove();
    drawer = null;
  }
  offs.push(closeAttach);

  function openAttach() {
    if (drawer) return void closeAttach();
    q.blur();
    const wrap = document.createElement('div');
    wrap.className = 'chapel-attach-wrap';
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
        closeAttach();
        void import('/th/attach/sheet.js').then((m) => m.act(act)).catch(() => {});
      });
      grid.append(b);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeAttach();
    });
    sheet.append(head, grid, cancel);
    wrap.append(sheet);
    wrap.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap) closeAttach();
    });
    document.body.append(wrap);
    drawer = wrap;
    requestAnimationFrame(() => wrap.classList.add('in'));
  }

  // --- pending attachments strip on the paper -----------------------------------------------------------------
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
    const items = itemsFrom(shown, { starts, waiting, since });
    const sig = JSON.stringify(items);
    if (sig !== written) {
      written = sig;
      lastItems = items;
      applyHydrated(lastItems);
      view.setChat(lastItems);
    }
    draft();
  }
  const writing = () => open() && page === 'R' && document.activeElement === q;
  function draft() {
    if ((q.value.trim() && q.value !== sent) || attachState?.picked.length) view.sealed(false);
    const w = writing();
    view.setDraft(open() && page === 'R' ? q.value : '', w ? (q.selectionEnd ?? q.value.length) : -1);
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

  // --- the hand on an open page: scroll with momentum, swipe, attachments, caret, seal ------------------------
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
  });
  on(canvas, 'pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id || !open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (!hand.axis && Math.hypot(dx, dy) > 10) hand.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    const now = performance.now();
    const dt = Math.max(4, now - hand.lt) / 1000;
    const stepPx = e.clientY - hand.ly;
    if (hand.axis === 'y') {
      // On recto chat, dragging down pulls older messages into view (+scroll); on Briefing & Table dragging up scrolls down (-stepPx)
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
  });
  on(canvas, 'pointerup', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id) return;
    hand.id = -1;
    if (!open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (hand.axis === 'y') {
      if (performance.now() - hand.lt < 90) view.fling(hand.vy, page);
      return;
    }
    if (hand.axis === 'x' && Math.abs(dx) > SWIPE) {
      closeAttach();
      if (page === 'R') turn(dx > 0 ? 'L' : 'T');
      else if ((page === 'L' && dx < 0) || (page === 'T' && dx > 0)) turn('R');
      return;
    }
    if (hand.axis || Math.hypot(dx, dy) > 10) return;
    const r = canvas.getBoundingClientRect();
    const hit = view.hit(e.clientX - r.left, e.clientY - r.top);
    if (page === 'R' && stamp?.hit(e.clientX - r.left, e.clientY - r.top)) return void seal();
    if (hit?.page === 'recto' && page === 'R') {
      const s = WRITING.seal;
      if (Math.hypot(hit.x - s.x, hit.y - s.y) < s.r) return void seal();
      const target = view.hitTarget(hit.x, hit.y);
      if (target?.kind === 'pending-remove') {
        attachState?.remove(target.id);
        return;
      }
      if (target?.kind === 'attach' || inside(hit, WRITING.attach)) {
        openAttach();
        return;
      }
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
    }
    q.blur();
    if (!hit) return;
    const facing =
      (hit.page === 'recto' && page === 'R') ||
      (hit.page === 'table' && page === 'T') ||
      (hit.page === 'verso' && page === 'L');
    if (facing && inside(hit, hit.page === 'verso' ? ROOM.verso : ROOM.recto)) return void room();
    if (hit.page === 'recto' && page === 'R') {
      if (inside(hit, WRITING.plain)) plain();
    } else if (hit.page === 'table' && page === 'T') {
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
      syncPending();
      draft();
      briefing().catch(() => {});
      tableOf().catch(() => {});
    },
    /** @param {'R' | 'L' | 'T'} p */
    toward(p) {
      closeAttach();
      stopMemo();
      q.blur();
      view.setDraft('');
      if (p === 'L') briefing().catch(() => {});
      if (p === 'T') tableOf().catch(() => {});
    },
    destroy() {
      gone = true;
      closeAttach();
      stopMemo();
      for (const off of offs.splice(0).reverse()) off();
      stamp?.destroy();
      view.destroy();
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createHours>>} Hours */
