// @ts-check
// The book on the desk, which is all of chat: today's conversation on its right page, with a wax seal that sends,
// listens or stops; the Briefing on the left; under the leaf the past days and their search, each month a volume of its
// own (binder.js).
import { age, keeps } from '../th/briefing/age.js';
import { createBinder } from './binder.js';
import { clockRubric, loadFaces, MONTHS } from './book.js';
import { createBookView } from './bookview.js';
import { createCloud, deafen } from './cloud.js';
import { monthsOf } from './pages.js';

/**
 * @import { Shown } from '/th/chat/model.js'
 * @import { Item, BookAttachment, BookCode, BookLine } from './book.js'
 * @import { Briefing, Month, Found } from './pages.js'
 * @import { BriefingResponse } from '../../shared/contract/briefing.ts'
 * @import { Thread } from '../../shared/contract/api.ts'
 */

/** What should be a list, as one. @param {any} v @returns {any[]} */
const many = (v) => (Array.isArray(v) ? v : []);
const REPLIES = new Set(['text', 'question', 'card', 'voice']);
const SWIPE = 60;
const BRIEF_MS = 5 * 60_000;
const FRESH_MS = 60_000;
const HOLD_MS = 280;
/** The search asks the Worker this long after the last letter, and marks what it opened so long. */
const PAUSE_MS = 300;
const MARK_MS = 2600;
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const BOOK = `book:(${ID})#p(\\d{1,5})\\.b(\\d{1,4})`;
const PICK_RE = new RegExp(`\\(pick:(${ID})\\)`, 'gi');
const CITE_RE = new RegExp(`\\[\\[${BOOK}\\]\\]`, 'gi');
/** Pictures and links as their words. @param {string} s */
const unlinked = (s) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const SLANT = /(^|[\s(])[*_](?=\S)([^*_\n]*?\S)[*_](?=[\s).,;:!?]|$)/gm;
const BOOK_REF_RE = new RegExp(`^${BOOK}$`, 'i');

/** A reply's words without their marks, its paragraphs and a list's items each on a line of their own. @param {string} s */
export function plain(s) {
  return unlinked(
    s
      .replace(/\r/g, '')
      .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1'),
  )
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/gm, '\n')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(SLANT, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** A line's words with their stress: strong ones apart, code apart, every other mark gone.
 * @param {string} s @returns {BookLine['runs']} */
function runsOf(s) {
  const bare = unlinked(s).replace(/[ \t]+/g, ' ');
  /** @type {BookLine['runs']} */
  const runs = [];
  const put = (/** @type {string} */ t, /** @type {{ b?: boolean, c?: boolean }} */ o = {}) => {
    const text = o.c ? t : t.replace(SLANT, '$1$2');
    if (text) runs.push({ t: text, ...o });
  };
  let at = 0;
  for (const m of bare.matchAll(/`([^`]+)`|(\*\*|__)(?=\S)(.*?\S)\2/g)) {
    put(bare.slice(at, m.index));
    if (m[1]) put(m[1], { c: true });
    else put(m[3], { b: true });
    at = m.index + m[0].length;
  }
  put(bare.slice(at));
  return runs;
}

/** A reply's lines as the page sets them: paragraphs, headings, a list's items and quotations.
 * @param {string} s Markdown, its fenced code already taken out @returns {BookLine[]} */
export function linesOf(s) {
  /** @type {BookLine[]} */
  const out = [];
  for (const raw of s.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line || /^([-*_])(\s*\1){2,}$/.test(line) || /^\|?[\s:|-]+\|[\s:|-]*$/.test(line)) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    const li = /^(?:([-*+•])|(\d{1,3})[.)])\s+(.*)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    const words = h?.[1] ?? li?.[3] ?? quote?.[1] ?? line.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ');
    const runs = runsOf(words.trim());
    if (!runs.length) continue;
    out.push({ k: h ? 'h' : li ? 'li' : quote ? 'q' : 'p', ...(li?.[2] && { n: li[2] }), runs });
  }
  return out;
}

/** A reply's Markdown taken apart: its prose and lines, its fenced code, the music it picked.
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
  return { text: plain(withoutCites), lines: linesOf(withoutCites), codeBlocks, picks };
}

/** The path in Study of a `book:<id>#p<pg>.b<bk>` citation, or null. @param {string} ref */
export function studyCitePath(ref) {
  const m = BOOK_REF_RE.exec(String(ref || '').trim());
  return m ? `/study/?book=${m[1]}&page=${m[2]}&block=${m[3]}` : null;
}

/** An attachment (the server's, or this phone's own) as the book has it. @param {any} a
 * @returns {BookAttachment} */
export function normalizeAttachment(a) {
  const id = typeof a.ref === 'string' ? a.ref.replace(/^file:/, '') : String(a.id ?? '');
  return {
    id,
    name: String(a.name || 'Attachment'),
    type: String(a.type || 'application/octet-stream'),
    bytes: Number(a.bytes || 0),
    ...(a.seconds != null && { seconds: Number(a.seconds) }),
    ...(a.text && { text: String(a.text) }),
    ...(a.thumb && { thumb: String(a.thumb) }),
  };
}

/**
 * The conversation as the book writes it: an hour's rubric before the first line of each hour, the owner's words, the
 * mind's replies with all that belongs to them, cards and reminders, and what is being worked on.
 * @param {Shown[]} shown
 * @param {{ starts?: Map<string, number>, waiting?: Shown | null, since?: number,
 *   work?: { title?: string, note?: string, stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] } | null,
 *   why?: { id: string, text: string } | null, news?: string[] }} [o] `news`: what this update brought (th/news)
 * @returns {Item[]}
 */
export function itemsFrom(shown, o = {}) {
  /** @type {Item[]} */
  const items = [];
  let hour = '';
  const rubric = (/** @type {number} */ at) => {
    const d = new Date(at);
    const h = `${d.toDateString()} ${d.getHours()}`;
    if (h !== hour) items.push({ kind: 'rubric', text: clockRubric(d.getHours()) });
    hour = h;
  };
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
      const cardLines = many(Array.isArray(mt.lines) ? mt.lines : [{ text: m.body ?? '' }]);
      const body = cardLines
        .map((l) => String(l.text || '').trim())
        .filter(Boolean)
        .join('\n');
      if (!body) continue;
      rubric(m.created_at);
      const undoLine = cardLines.find((l) => l?.undo && l?.ledger);
      items.push({
        kind: 'note',
        text: plain(body),
        ...(mt.night && { night: true }),
        ...(undoLine && { undoId: String(undoLine.ledger) }),
        ...(mt.settings === 'mind' && { settings: 'mind' }),
      });
      continue;
    }

    const isReply = m.author === 'muse' ? m.kind !== 'error' : m.author === 'mind' && REPLIES.has(m.kind);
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

    rubric(m.created_at);
    if (m.author === 'owner') {
      const why = o.why?.id === m.id ? o.why.text : undefined;
      const queued = m.local && any.state === 'queued' ? 'queued' : undefined;
      items.push({
        kind: 'ask',
        ...(m.id && { id: m.id }),
        text: words,
        ...(attachments && { attachments }),
        ...(why && { why }),
        ...(queued && { state: queued }),
      });
      if (m.local && any.state === 'failed') {
        items.push({ kind: 'note', text: 'Not sent.', retryId: m.id });
      }
    } else if (isReply) {
      const start = o.starts?.get(m.id);
      const allBlocks = many(mt.blocks);
      const blocks = allBlocks.filter((b) => b?.type && b.type !== 'choice').slice(0, 4);
      const cites = many(mt.cite?.citations)
        .filter((c) => c?.ref && c?.label)
        .slice(0, 5)
        .map((c) => ({ ref: String(c.ref), label: String(c.label) }));
      const chip =
        mt.chip && typeof mt.chip.app === 'string' && typeof mt.chip.label === 'string'
          ? { app: mt.chip.app, path: String(mt.chip.path || ''), label: mt.chip.label }
          : undefined;

      /** @type {{ label: string, choice?: boolean }[]} */
      let followups = [];
      if (latestIsLast && latestReply?.id === m.id) {
        const some = (/** @type {any} */ v, /** @type {number} */ n) =>
          many(v)
            .filter((x) => typeof x === 'string' && x.trim())
            .slice(0, n)
            .map((x) => x.trim());
        const options = some(allBlocks.find((b) => b?.type === 'choice')?.options, 4);
        followups =
          options.length >= 2
            ? options.map((x) => ({ label: x.slice(0, 40), choice: true }))
            : some(mt.followups, 2).map((x) => ({ label: x.slice(0, 60) }));
      }
      const using = many(mt.using).slice(0, 6);
      const rawBody = m.body ?? '';
      items.push({
        kind: 'reply',
        text: words || (parts?.codeBlocks.length ? 'Code:' : ' '),
        ...(parts?.lines.length && { lines: parts.lines }),
        ...(m.id && { id: m.id }),
        ...(rawBody && rawBody !== words && { rawBody }),
        ...(start != null && { start }),
        ...(attachments && { attachments }),
        ...(parts?.codeBlocks.length && { codeBlocks: parts.codeBlocks }),
        ...(parts?.picks.length && { picks: parts.picks }),
        ...(blocks.length && { blocks }),
        ...(cites.length && { cites }),
        ...(chip && { chip }),
        ...(followups.length && { followups }),
        ...(using.length && { using }),
      });
    } else {
      items.push({
        kind: 'note',
        text: words,
        ...(m.author === 'system' && !m.local && mt.reminder && { reminder: true }),
      });
    }
  }
  if (o.news?.length) {
    items.push({ kind: 'rubric', text: 'New in this update' }, { kind: 'note', text: o.news.join('\n'), news: true });
  }
  if (o.waiting) {
    const w = o.work;
    items.push({
      kind: 'thinking',
      start: o.since ?? 0,
      ...(w?.title && { title: w.title }),
      ...(w?.note && { note: w.note }),
      ...(w?.stop && w.stop !== 'none' && { stop: w.stop }),
      ...(w?.using?.length && { using: w.using }),
    });
  }
  return items;
}

/** What the sky does now, from the Briefing's one sentence ("Rain until 18:00.") and the hours to come.
 * @param {BriefingResponse['weather']} w @param {number} hour */
export function skyOf(w, hour) {
  const night = hour >= 19 || hour < 6;
  const now = /^(Storms|Snow|Showers|Rain)( likely)? (until|for)/.exec(w.detail)?.[1];
  const wet = Math.max(0, ...w.hours.slice(0, 4).map((h) => h.rain));
  /** @type {import('./pages.js').Sky} */
  const sky = now === 'Storms' ? 'storm' : now === 'Snow' ? 'snow' : now ? 'rain' : wet > 25 ? 'cloud' : night ? 'moon' : 'sun';
  return { sky, night };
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
 * @param {string} [from] said at its head when it is another day's ("From yesterday")
 * @returns {Briefing}
 */
export function briefingFrom(b, date, twelve = false, from = '') {
  /** @type {Briefing['sections']} */
  const sections = [];
  const put = (/** @type {string} */ head, /** @type {[string, string][]} */ rows, /** @type {string} */ text) =>
    sections.push({ head, ...(rows.length ? { rows } : { text }) });
  if (from) put(from, [], 'Today’s has not come yet.');
  const w = b.weather;
  /** @type {Briefing['weather']} */
  let weather;
  if (w?.temp) {
    const hour = (/** @type {number} */ at) =>
      clockOf(new Date(at).setMinutes(0), twelve).replace(twelve ? '.00' : '', '');
    weather = {
      temp: w.temp,
      detail: w.detail,
      ...skyOf({ ...w, hours: w.hours ?? [] }, date.getHours()),
      ...(w.tomorrow && { tomorrow: `${w.tomorrow.high}° / ${w.tomorrow.low}°` }),
      hours: (w.hours ?? []).map((h) => ({ at: hour(h.at), temp: Math.round(h.temp), rain: h.rain })),
    };
  } else if (w?.detail) put('The weather', [], w.detail);
  for (const t of b.tiles ?? []) {
    if (t.kind === 'calendar') {
      /** @type {[string, string][]} */
      const rows = t.today.map((e) => [e.all_day ? 'All day' : clockOf(e.start, twelve), e.title]);
      if (t.tomorrow)
        rows.push([
          'Tomorrow',
          `${t.tomorrow.all_day ? '' : `${clockOf(t.tomorrow.start, twelve)} `}${t.tomorrow.title}`,
        ]);
      put('This day', rows, t.notice ?? t.detail);
    } else if (t.kind === 'due') {
      put('Things due', t.items.slice(0, 5).map((r) => [clockOf(r.at, twelve), r.text]), `${t.value}. ${t.detail}`);
    } else if (t.kind === 'report' || t.kind === 'night') {
      put(t.kind === 'night' ? t.label : 'The night', [], [t.value, t.detail].filter(Boolean).join('. '));
    } else if (t.kind === 'waiting') {
      // it is answered on the slip of vellum at the foot, here and wherever one stands in the room
      put('Waiting on you', [], `${t.value} ${t.count > 1 ? `And ${t.count - 1} more` : 'It'} can be answered below.`);
    } else if (t.kind === 'holiday') {
      put('Holidays', [], `${t.value}, ${t.detail}.`);
    }
  }
  const wrong = [...(b.alarms ?? []), b.night, b.muse, b.quota].filter(Boolean).join(' ');
  if (wrong) put('Not working right', [], wrong);
  return { date, ...(weather && { weather }), sections };
}

/** @param {Date} d `YYYY-MM-DD` */
const dayKey = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
/** The day a conversation is of, at its noon: its own, since the nightly close touches it a day later.
 * @param {Pick<Thread, 'day'>} t */
export const dayOf = (t) => new Date(`${t.day}T12:00`);
/**
 * The calendar of past days from the book's conversations, newest first.
 * @param {Thread[]} threads @param {Date} today @param {(t: Thread) => string} title
 * @returns {Month[]}
 */
export function pastFrom(threads, today, title) {
  const list = threads
    .filter((t) => t.kind !== 'off_record')
    .sort((a, b) => b.day.localeCompare(a.day) || b.started_at - a.started_at)
    .map((t) => ({
      title: title(t),
      at: dayOf(t),
      id: t.id,
      ...(t.summary?.trim() && { note: t.summary.replace(/\s+/g, ' ').trim() }),
    }));
  return monthsOf(list, today);
}

/**
 * Every month there is, newest first, with room for days that are not here yet.
 * @param {import('../../shared/contract/api.ts').ThreadMonth[]} months @param {Map<string, Thread[]>} lists what was read of them
 * @param {Thread[]} recent the newest conversations, whatever month they are of @param {{ id: string, date: Date }} now
 *   today's conversation, which is in no volume yet @param {(t: Thread) => string} title
 * @param {string} [say] why a month's days are not here, while the phone is offline @returns {Month[]}
 */
export function pastOf(months, lists, recent, now, title, say = '') {
  /** @type {Map<string, Month>} */
  const out = new Map();
  for (const m of pastFrom(recent, now.date, title)) if (m.book) out.set(m.book, m);
  const mine = recent.find((t) => t.id === now.id);
  for (const s of months) {
    const all = lists.get(s.month);
    const [m] = all ? pastFrom(all, now.date, title) : [out.get(s.month)];
    const at = new Date(`${s.month}-01T12:00`);
    const name = MONTHS[at.getMonth()] + (at.getFullYear() === now.date.getFullYear() ? '' : ` ${at.getFullYear()}`);
    const today = mine?.message_count && mine.day.startsWith(s.month) ? 1 : 0;
    out.set(s.month, {
      ...(m ?? { name, n: at.getMonth() + 1, book: s.month, days: [] }),
      bound: Math.max(0, s.conversations - today),
      ...(!all && { far: s.conversations, ...(say && { say }) }),
    });
  }
  return [...out].sort(([a], [b]) => b.localeCompare(a)).map(([, m]) => m);
}

/** @template {keyof HTMLElementTagNameMap} K @param {K} tag @param {string} className @param {string} [textContent] */
const make = (tag, className, textContent = '') =>
  Object.assign(document.createElement(tag), { className, textContent }, tag === 'button' && { type: tag });

/** @param {string} src */
function decodeImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** How loud a memo is along its way, in 26 parts. @param {AudioBuffer} buf */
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
 * Binds the book to home.
 * @param {{ space: import('./space.js').Space, canvas: HTMLCanvasElement, ask: HTMLFormElement,
 *   q: HTMLTextAreaElement, seek: HTMLInputElement, open: () => boolean, turn: (to: 'L' | 'R' | 'T') => Promise<boolean>,
 *   thread: (id: string, focus?: string) => void, plain: () => void, room: () => void,
 *   blob: (path: string) => Promise<Blob>, onSeal?: () => void, still?: () => boolean,
 *   onLeaf?: (label: string) => void }} o `blob`: a file of the release; `seek`: the unseen field that takes the search's
 *   letters; `still`: motion troubles one; `onLeaf`: another leaf of a volume is up, by its name, or ('') it is shut
 */
export async function createHours({
  space,
  canvas,
  ask,
  q,
  seek,
  open,
  turn,
  thread,
  plain: plainPage,
  room,
  blob,
  onSeal,
  still,
  onLeaf,
}) {
  const [{ current }, { waitingFor }, { pref }, { kv }, { api, signedIn }, convos, shelf, model, { haptic }] =
    await Promise.all([
      import('/th/chat/index.js'),
      import('/th/chat/model.js'),
      import('/th/pref.js'),
      import('/th/idb.js'),
      import('/th/client.js'),
      import('/th/convos/data.js'),
      import('./months.js'),
      import('/th/convos/model.js'),
      import('/th/motion.js'),
    ]);
  const { titleOf } = model;
  /** @type {typeof import('/th/attach/state.js') | null} */
  const attachState = await import('/th/attach/state.js').catch(() => null);
  const loadShow = () => import('/th/attach/show.js').catch(() => null);
  /** Here ahead of the tap: Android opens the camera and the files only within it.
   * @type {typeof import('/th/attach/sheet.js') | null} */
  let attachSheet = null;
  const loadSheet = () => import('/th/attach/sheet.js').then((m) => (attachSheet = m)).catch(() => null);
  const runAttachAct = (/** @type {string} */ act) =>
    attachSheet ? attachSheet.act(act) : loadSheet().then((m) => m?.act(act));
  /** @param {string} msg @param {any} [opt] */
  const notify = (msg, opt) => {
    void import('/th/ui.js').then((u) => u.toast(msg, opt)).catch(() => {});
  };
  /** @param {string} text @param {string} what */
  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('Copied');
    } catch {
      notify(`Couldn't copy ${what}.`);
    }
  };

  await loadFaces();
  const view = createBookView({ space, blob, needs: (months) => readMonths(months) });
  /** @type {(() => void)[]} */
  const offs = [];
  /** @param {EventTarget} t @param {string} type @param {any} fn @param {any} [opt] */
  const on = (t, type, fn, opt) => {
    t.addEventListener(type, fn, opt);
    offs.push(() => t.removeEventListener(type, fn, opt));
  };
  /** @type {'R' | 'L' | 'T'} */
  let page = 'R';
  /** The volumes of the past months (set below). @type {import('./binder.js').Binder | null} */
  let binder = null;
  const twelve = () => pref('appearance.clock') === '12';

  // --- cached decoded attachment images, upload progress, and inline voice-memo audio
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
    att.img = imgCache.get(att.id) ?? att.img;
    if (att.img || imgLoading.has(att.id)) return;
    imgLoading.add(att.id);
    const done = (/** @type {HTMLImageElement} */ im) => {
      imgCache.set(att.id, im);
      imgLoading.delete(att.id);
      if (isPending) syncPending();
      else redo();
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
        hydratePhoto(att);
        if (att.type.startsWith('audio/')) {
          const pks = peakCache.get(att.id);
          if (pks) att.peaks = pks;
          const on = playingMemo?.id === att.id && playingMemo;
          att.playing = Boolean(on);
          att.playFrac = on && audioCtx ? Math.min(1, (audioCtx.currentTime - on.startedAt) / Math.max(0.1, on.dur)) : 0;
        }
        const up = uploadProg.get(att.id);
        if (up !== undefined && up < 1) att.progress = up;
        else delete att.progress;
      }
    }
  }

  /** What lies open has its pictures, and its memos how far they have played. */
  function hydrate() {
    applyHydrated(lastItems);
    if (binder) applyHydrated(binder.items);
  }
  function redo() {
    hydrate();
    view.touchChat();
  }

  function stopMemo() {
    if (!playingMemo) return;
    cancelAnimationFrame(playingMemo.raf);
    playingMemo.src.onended = null;
    try {
      playingMemo.src.stop();
    } catch {}
    playingMemo = null;
    redo();
  }

  /** Plays or pauses a voice memo on the page itself. @param {BookAttachment} att */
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
        redo();
        playingMemo.raf = requestAnimationFrame(tick);
      };
      src.onended = () => {
        if (playingMemo?.id === att.id) stopMemo();
      };
      playingMemo = { id: att.id, src, startedAt, dur, raf: 0 };
      src.start(0);
      playingMemo.raf = requestAnimationFrame(tick);
      redo();
    } catch {}
  }

  on(document, 'th:upload', (/** @type {CustomEvent<{ id: string, p: number }>} */ e) => {
    const { id, p } = e.detail;
    uploadProg.set(id, p);
    redo();
  });

  // --- inline music pick preview playback
  const pickAnchor = document.createElement('span');
  /** @param {string} id */
  async function togglePick(id) {
    try {
      const { togglePreview } = await import('/th/music/preview.js');
      await togglePreview(id, pickAnchor, (onPlay, line) => {
        view.setMeta({ playingPick: onPlay ? id : '' });
        binder?.plays(onPlay ? id : '');
        if (!onPlay && line) notify(line);
      });
    } catch {
      notify("Couldn't play this preview just now.");
    }
  }

  // --- hold-to-dictate directly onto the writing line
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

  // --- slips laid over the page (a reply's actions, a block, its sources), and the plus's menu
  /** @type {HTMLElement | null} */
  let sheetOverlay = null;
  function closeOverlay() {
    cloud.close();
    if (!sheetOverlay) return;
    sheetOverlay.remove();
    sheetOverlay = null;
  }

  /** Puts a sheet up over the book, from its foot. @param {string} label
   * @param {string} head its heading, where it has one @param {HTMLElement} body */
  function showOverlay(label, head, body) {
    closeOverlay();
    q.blur();
    const wrap = make('div', 'worlds-attach-wrap');
    const card = make('div', `worlds-attach worlds-${body.className === 'ca-grid' ? 'reply' : 'modal'}`);
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', label);
    if (head) card.append(make('div', 'ca-head', head));
    const shut = make('button', 'ca-close', 'Close');
    card.append(body, shut);
    wrap.append(card);
    deafen(wrap)();
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap || ev.target === shut) closeOverlay();
    });
    document.body.append(wrap);
    sheetOverlay = wrap;
    requestAnimationFrame(() => wrap.classList.add('in'));
  }
  /** What one may do, each with a word on it. @param {[string, string, () => void][]} acts */
  function choices(acts) {
    const grid = make('div', 'ca-grid');
    for (const [title, sub, fn] of acts) {
      const b = make('button', 'ca-btn');
      b.append(make('span', 'ca-t', title), make('span', 'ca-s', sub));
      b.addEventListener('click', () => {
        closeOverlay();
        fn();
      });
      grid.append(b);
    }
    return grid;
  }

  /** The plus's menu: made ready while one lies at the book, let go when one leaves it. */
  const cloud = createCloud({
    space,
    still,
    act(name) {
      if (name !== 'plain') return runAttachAct(name);
      // (nothing of the space is drawn under the plain page: the cloud goes back into the plus first)
      const by = performance.now() + 1500;
      const then = () => (cloud.drawn && performance.now() < by ? requestAnimationFrame(then) : near && plainPage());
      requestAnimationFrame(then);
    },
  });
  let gathering = 0;
  let near = true;
  const live = view.setLive;
  view.setLive = (v) => {
    live((near = v));
    clearTimeout(gathering);
    if (v) gathering = window.setTimeout(cloud.load, 1500); // once the page itself stands
    else cloud.free();
  };
  async function openAttach() {
    void loadSheet();
    let { x, y } = hand;
    q.blur();
    // a keyboard goes down first, and the line comes down with it
    for (const t = performance.now(); (space.keys || !view.plus) && performance.now() - t < 1000; )
      await new Promise(requestAnimationFrame);
    // where the plus is on the screen then: from the finger towards it, as the page lies
    for (let i = 0; i < 6; i++) {
      const at = view.hit(x, y);
      if (!at || !view.plus) break;
      x += (view.plus.x - at.x) / pu();
      y += (view.plus.y - at.y) / pu();
    }
    if (near && page === 'R') cloud.show(x, y);
  }

  /** What one may do with a reply. @param {{ id: string, rawBody: string, using?: any[] }} target */
  function openReplySheet(target) {
    const past = binder?.id;
    /** @type {[string, string, () => void][]} */
    const acts = [
      [
        'Copy',
        'To clipboard',
        () => copy(target.rawBody, 'text'),
      ],
    ];
    // (what a past day said is not answered there: the Worker takes an answer to this day's words alone)
    if (past) acts.push(['Go on with this', 'In today’s talk', () => void carry(past)]);
    else
      acts.push(
        [
          'Ask about this',
          'Quote on the line',
          () => {
            void import('/th/reply/actions.js')
              .then((a) => {
                a.about({ id: target.id, body: target.rawBody });
                syncChrome();
              })
              .catch(() => {});
          },
        ],
        ['Shorter', 'Ask for less', () => current.ops?.send('Shorter, please.', target.id)],
        ['Say more', 'Go deeper', () => current.ops?.send('Say more about that.', target.id)],
      );
    const from = target.using ?? [];
    if (from.length) acts.push(['How I got this', `${from.length} sources`, () => void openUsingSheet(from)]);
    const ex = target.rawBody.replace(/\s+/g, ' ').trim();
    showOverlay('Reply actions', ex.length > 52 ? `“${ex.slice(0, 51)}…”` : `“${ex}”`, choices(acts));
  }

  /** What one may do with a past conversation, from its heading. @param {string} id */
  function openChapterSheet(id) {
    const c = binder?.place;
    if (c?.k !== 'leaf') return;
    const acts = choices([
      ['Go on with this', 'In today’s talk', () => void carry(id)],
      ['The calendar', 'Every day of this book', () => binder?.go({ k: 'days', i: 0 })],
      ['Plain page', 'Without the book', () => thread(id)],
    ]);
    showOverlay('This conversation', c.c.title, acts);
  }

  /** A block to look into (a chart, perspectives). @param {any} b */
  async function openBlockModal(b) {
    const mod = await import('/th/chat/blocks.js').catch(() => null);
    if (!mod) return;
    const body = make('div', 'cm-body');
    body.append(mod.block(b, []));
    showOverlay(String(b?.title || b?.type || 'Details'), '', body);
  }

  /** What a reply was made from, as chips that open. @param {any[]} list */
  async function openUsingSheet(list) {
    const mod = await import('/th/chat/using.js').catch(() => null);
    const usable = mod?.usable(list);
    if (!mod || !usable?.length) return;
    const chips = make('div', 'cm-chips');
    for (const u of usable) {
      const c = mod.chip(u, (/** @type {{ app: string, path: string, label: string }} */ ch) => void current.ops?.chip(ch));
      c.addEventListener('click', closeOverlay);
      chips.append(c);
    }
    showOverlay('How I got this', 'How I got this', chips);
  }

  // --- the search through the whole book, on the page of the past days
  /** @type {Found | null} */
  let found = null;
  let finding = false;
  let pause = 0;
  let search = 0;
  const today = () => current.today?.thread?.id ?? '';
  const said = (/** @type {number | Date} */ at) => {
    const d = new Date(at);
    return d.toDateString() === new Date().toDateString()
      ? 'Today'
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  };
  const words = (/** @type {{ text: string }[]} */ parts) => parts.map((p) => p.text).join('');
  /** Each letter: what this phone knows at once, the Worker's after a pause. */
  function seekNow() {
    const query = seek.value.trim();
    const mine = ++search;
    clearTimeout(pause);
    if (query.length < 2) {
      found = finding || seek.value ? { q: seek.value, busy: false, note: '', rows: [] } : null;
      if (found && !query) found.note = ' ';
      return view.setFound(finding, found);
    }
    /** @type {Found} */
    const f = { q: seek.value, busy: navigator.onLine, note: '', rows: [] };
    found = f;
    const show = () => mine === search && view.setFound(finding, { ...f, rows: [...f.rows] });
    for (const t of convos.list.threads.values()) {
      if (t.id === today() || t.kind === 'off_record' || !model.find(titleOf(t), query)) continue;
      f.rows.push({ id: t.id, title: titleOf(t), when: said(dayOf(t)) });
    }
    f.rows.splice(6);
    /** @param {string} id @param {string} focus @param {{ text: string }[]} parts @param {number} at */
    const message = (id, focus, parts, at) => {
      if (f.rows.some((r) => r.focus === focus)) return;
      const t = convos.list.threads.get(id);
      const row = { id, focus, title: id === today() ? 'This day' : t ? titleOf(t) : '…', when: said(at), note: words(parts) };
      f.rows.push(row);
      if (id !== today() && !t)
        convos.thread(id).then((x) => {
          row.title = titleOf(x);
          show();
        }, () => {});
    };
    for (const m of current.today?.messages ?? []) {
      const hit = model.find(m.body, query);
      if (hit) message(m.thread_id, m.id, model.around(m.body.replace(/\s+/g, ' '), hit[0], hit[1]), m.created_at);
    }
    if (!navigator.onLine) f.note = 'Offline: only what is on this phone.';
    show();
    if (!navigator.onLine) return;
    pause = window.setTimeout(async () => {
      try {
        for (const h of await convos.search(query)) {
          if (h.source === 'messages' && h.thread_id) message(h.thread_id, model.refId(h.ref), model.snippetParts(h.snippet), h.at);
          else if (h.source === 'facts' || h.source === 'day_notes')
            f.rows.push({ id: 'memory', title: 'What I remember', when: said(h.at), note: words(model.snippetParts(h.snippet)) });
        }
      } catch {
        f.note = "Couldn't reach the full search. These are from this phone.";
      }
      f.busy = false;
      show();
    }, PAUSE_MS);
  }
  /** Begins a search (in the tap itself, so that the keyboard comes), or leaves it. @param {boolean} v */
  function find(v) {
    finding = v;
    if (v) {
      q.blur();
      seek.focus({ preventScroll: true });
    } else {
      seek.value = '';
      seek.blur();
    }
    seekNow();
  }
  on(seek, 'input', seekNow);
  on(seek, 'keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Enter') seek.blur();
    else if (e.key === 'Escape') find(false);
  });
  for (const type of ['focus', 'blur'])
    on(seek, type, () => {
      finding = type === 'focus';
      seekNow();
    });
  let unmark = 0;
  const appOpen = (/** @type {string} */ name) => void document.dispatchEvent(new CustomEvent('th:open', { detail: { name } }));
  /** Opens a conversation of the past, or today's at what was found. @param {string} id @param {string} [focus] */
  function openPast(id, focus) {
    if (id === 'memory') return appOpen(id);
    const mark = seek.value.trim();
    if (id !== today())
      // one that no volume holds (off the record) has the plain page
      return void binder?.openAt(id, focus, mark).then((bound) => {
        clearTimeout(unmark);
        if (!bound) thread(id, focus);
        else if (mark) unmark = window.setTimeout(() => binder?.unmark(), MARK_MS);
      });
    void turn('R').then(() => {
      const i = lastItems.findIndex((it) => 'id' in it && it.id === focus);
      if (i < 0) return;
      view.setMeta({ find: mark, findIndex: i });
      view.scrollToItem(i);
      clearTimeout(unmark);
      unmark = window.setTimeout(() => view.setMeta({ find: '', findIndex: -1 }), MARK_MS);
    });
  }

  // --- pending attachments strip & live chrome (OTR, status, #about quote, #cmdhint)
  function syncPending() {
    if (!attachState) return;
    const list = attachState.picked.map((f) => {
      const att = normalizeAttachment(f);
      hydratePhoto(att, true);
      return att;
    });
    view.setPending(list);
    view.setSend(Boolean(q.value.trim() || list.length));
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
  const says = (/** @type {string} */ at) => document.querySelector(at)?.textContent?.trim() ?? '';
  function syncChrome() {
    view.setMeta({
      otr: readOtr(),
      status: current.status ?? null,
      about: says('#about span'),
      hint: says('#cmdhint'),
      working: Boolean(current.work && current.work.stop !== 'none'),
    });
  }
  on(document, 'th:otr', syncChrome);
  if (ask.parentElement) {
    const chromeObs = new MutationObserver(syncChrome);
    chromeObs.observe(ask.parentElement, { childList: true, subtree: true, characterData: true });
    offs.push(() => chromeObs.disconnect());
  }

  // --- the wax seal at the page's foot
  const hasContent = () => Boolean(q.value.trim() || attachState?.picked.length);
  function seal() {
    if (!hasContent()) return void q.focus();
    view.press();
    haptic('commit');
    onSeal?.();
    ask.requestSubmit();
  }

  // --- the conversation: as th/chat shows it
  /** @type {Map<string, number>} */
  const starts = new Map();
  const known = new Set();
  let since = 0;
  let waitingId = '';
  let written = '';
  /** @type {Item[]} */
  let lastItems = [];

  /** What this update brought, on home's own card (th/news/news.js) until it is folded. */
  const newsCard = () => document.querySelector('#turns > .card.news:not(.gone)');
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
    const news = [...(newsCard()?.querySelectorAll('li') ?? [])].map((li) => li.firstChild?.textContent ?? '');
    const items = itemsFrom(shown, { starts, waiting, since, work: current.work, why: current.why, news });
    const empty = !!current.shown && !items.length;
    const sig = empty ? 'empty' : JSON.stringify(items);
    if (sig !== written) {
      written = sig;
      lastItems = items;
      applyHydrated(lastItems);
      view.setChat(lastItems, empty);
    }
    syncChrome();
    draft();
  }
  const writing = () => open() && page === 'R' && document.activeElement === q;
  function draft() {
    view.setSend(hasContent());
    const w = writing();
    view.setDraft(q.value, w ? (q.selectionEnd ?? q.value.length) : -1);
    view.setMeta({ hint: says('#cmdhint') });
  }
  on(document, 'th:chat', chat);
  on(document, 'th:news', chat);
  for (const t of ['input', 'focus', 'blur', 'select', 'selectionchange', 'keyup']) on(q, t, draft);
  on(document, 'selectionchange', draft);
  chat();

  // --- the Briefing (verso)
  let asked = 0;
  async function briefing() {
    const today = new Date();
    /** @type {BriefingResponse | null} */
    const kept = await kv('th-data')
      .get('briefing')
      .catch(() => null);
    if (kept?.day) {
      // one kept from another day says so, and nothing in it speaks of today (th/briefing/age.js)
      const { old, line } = age(kept.day, today, false);
      const b = old ? { ...kept, weather: undefined, tiles: (kept.tiles ?? []).filter(keeps) } : kept;
      view.setBriefing(briefingFrom(/** @type {BriefingResponse} */ (b), today, twelve(), old ? line : ''));
    }
    if (Date.now() - asked < BRIEF_MS) return;
    asked = Date.now();
    try {
      /** @type {BriefingResponse} */
      const b = await signedIn((t) => api.call('/v1/briefing', { token: t }));
      view.setBriefing(briefingFrom(b, new Date(), twelve()));
    } catch {
      asked = 0;
    }
  }

  // --- the past days (under the leaf), and their volumes
  const table = () => {
    const { months, lists } = shelf.books;
    const say = navigator.onLine ? '' : 'Its days show once you’re online.';
    view.setPast(pastOf(months, lists, [...convos.list.threads.values()], { id: today(), date: new Date() }, titleOf, say));
  };
  /** Months on their way, and those that could not be had just now. */
  const asking = new Set();
  /** What could not be read is asked for again, after longer each time. */
  let misses = 0;
  let retry = 0;
  const later = () => {
    retry ||= window.setTimeout(() => {
      retry = 0;
      asking.clear();
      if (page === 'T' && open()) void tableOf();
    }, Math.min(60_000, 5000 * 2 ** misses++));
  };
  /** @param {string[]} months */
  function readMonths(months) {
    for (const m of months) {
      if (asking.has(m) || !navigator.onLine) continue;
      asking.add(m);
      shelf.month(m).then(() => {
        asking.delete(m);
        misses = 0;
        table();
      }, later);
    }
  }
  /** The list on its way. @type {Promise<unknown> | null} */
  let listing = null;
  async function tableOf() {
    if (await convos.fromCache().catch(() => false)) table();
    await shelf.months().then(table, later);
    if (Date.now() - convos.list.at > 60_000) {
      listing ??= convos.refresh().finally(() => (listing = null));
      await listing.then(table, later);
    }
    // what was read of them before something changed is read again
    if (shelf.books.months.length) readMonths([...shelf.books.lists.keys()].filter((m) => !shelf.books.by.has(m)));
  }
  binder = createBinder({
    view,
    convos: { month: shelf.month, months: shelf.months, onward: shelf.onward, thread: convos.thread },
    store: shelf.volumes,
    items: (messages) => itemsFrom(messages),
    title: titleOf,
    today: () => ({ id: today(), day: current.today?.day ?? dayKey(new Date()) }),
    say: notify,
    still,
    came: applyHydrated,
    on: (label) => {
      onLeaf?.(label);
      if (!label) hydrate();
    },
    counted: () => document.dispatchEvent(new CustomEvent('worlds:volumes')),
  });
  on(document, 'th:changed', (/** @type {CustomEvent<string[]>} */ e) => {
    if (!e.detail?.some((k) => k === 'thread' || k === '*')) return;
    convos.list.at = 0;
    convos.stale();
  });
  /** One was deleted, named or given back, here or elsewhere. @param {string} [gone] the one deleted here */
  const changed = (gone) => {
    if (page === 'T') void tableOf().catch(() => {});
    void binder?.changed(gone);
  };
  convos.news.hear.add(changed);
  offs.push(() => convos.news.hear.delete(changed));
  /** Goes on with it in today's. @param {string} id */
  async function carry(id) {
    try {
      await convos.carryOn(id);
      notify("I'll keep that in mind today.");
      void turn('R');
    } catch {
      notify(navigator.onLine ? "Couldn't do that. Try again." : "You're offline. Try again once you're back.");
    }
  }

  // --- the hand on an open page: scroll with momentum, swipe, hold to speak, what is written to be touched
  const hand = { id: -1, x: 0, y: 0, ly: 0, lt: 0, vy: 0, axis: '', hold: 0, held: false, caught: false };
  /** @param {{ clientX: number, clientY: number }} e */
  const under = (e) => {
    const r = canvas.getBoundingClientRect();
    const hit = view.hit(e.clientX - r.left, e.clientY - r.top);
    const on_ = hit && { R: 'recto', L: 'verso', T: 'table' }[page] === hit.page;
    return hit && on_ ? { hit, target: view.hitTarget(hit.page, hit.x, hit.y) } : null;
  };
  /** a page unit to a pixel of the screen, as the page lies now */
  const pu = () => {
    const [a, b] = [view.hit(space.size.w / 2, space.size.h * 0.4), view.hit(space.size.w / 2, space.size.h * 0.6)];
    return a && b ? (b.y - a.y) / (space.size.h * 0.2) : 2.4;
  };
  let scale = 2.4;
  on(canvas, 'pointerdown', (/** @type {PointerEvent} */ e) => {
    if (!open() || !e.isPrimary) return; // a second finger is a pinch's (space.js), never a hand on the page
    e.preventDefault();
    Object.assign(hand, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ly: e.clientY,
      lt: performance.now(),
      vy: 0,
      axis: '',
      held: false,
      caught: view.grab(page, e.timeStamp), // a page that moves stops under it
    });
    scale = pu();
    canvas.setPointerCapture(e.pointerId);
    clearTimeout(hand.hold);
    const target = under(e)?.target;
    if (target?.kind === 'reply' && !hand.caught)
      hand.hold = window.setTimeout(() => {
        if (hand.id < 0 || hand.axis) return;
        hand.held = true;
        haptic('open');
        openReplySheet(target);
      }, 480);
    // the seal, held while there is nothing to send, writes down what one says
    if (page === 'R' && !dictation) {
      if (target?.kind === 'voice') {
        const loading = Promise.all([import('/th/dictate/dictate.js'), import('/th/dictate/mic.js')]);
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
              onState: (s) => view.setMeta({ voice: s === 'listening' || s === 'finishing' ? s : 'idle' }),
              onEnd: (why) => {
                dictation = null;
                view.setMeta({ voice: 'idle' });
                if (why === 'short') notify('Too short. Nothing was kept.');
                else if (why === 'denied') notify('Allow the microphone to dictate.');
                else if (why === 'deaf') notify("Couldn't hear that. Try again, or tap the seal for a memo.");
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
      clearTimeout(hand.hold);
    }
    if (voiceHeld || space.nearer) return; // drawn nearer, a finger moves over the page instead (space.js)
    const now = performance.now();
    const dt = Math.max(4, now - hand.lt) / 1000;
    const stepPx = e.clientY - hand.ly;
    if (hand.axis === 'y') {
      const dPu = -stepPx * scale;
      view.scrollBy(dPu, page, e.timeStamp);
      hand.vy = hand.vy * 0.45 + (dPu / dt) * 0.55;
    }
    hand.ly = e.clientY;
    hand.lt = now;
  });
  const letGo = () => {
    hand.id = -1;
    clearTimeout(hand.hold);
    view.fling(0, page, Infinity); // (taken away: it lies where it is)
    stopVoiceHold();
  };
  on(canvas, 'pointercancel', letGo);
  on(canvas, 'pointerup', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id) return;
    hand.id = -1;
    clearTimeout(hand.hold);
    view.fling(hand.vy, page, e.timeStamp);
    if (stopVoiceHold() || hand.held) return;
    if (!open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (hand.axis === 'y' || (space.nearer && hand.axis)) return;
    if (hand.axis === 'x' && Math.abs(dx) > SWIPE) {
      closeOverlay();
      if (page === 'R') void turn(dx > 0 ? 'L' : 'T');
      else if (page === 'T' && binder?.month) binder.turn(dx < 0 ? 1 : -1);
      else if ((page === 'L' && dx < 0) || (page === 'T' && dx > 0)) void turn('R');
      return;
    }
    if (hand.axis || Math.hypot(dx, dy) > 10) return;

    const at = under(e);
    const t = at?.target;
    if (hand.caught && at && (!t || t.moves)) return; // it stopped the page, no more
    if (!at) return void q.blur();
    /** what a tap on each thing written there does @type {Record<string, (t: any) => unknown>} */
    const does = {
      go: ({ to }) => {
        if (to === 'desk') return room();
        if (to === 'S') {
          find(true); // in the tap itself, so that the keyboard comes
          binder?.close();
          return void (page !== 'T' && turn('T'));
        }
        if (to === 'T' && page === 'T') return binder?.month ? binder.close() : find(false);
        return void turn(to);
      },
      search: () => find(true),
      volume: ({ month }) => {
        seek.blur();
        void binder?.open(month);
      },
      chapter: ({ id }) => binder?.go({ k: 'chapter', id }),
      leaf: ({ to }) => binder?.go(to),
      about: ({ id }) => openChapterSheet(id),
      carry: ({ id }) => void carry(id),
      thread: ({ id, focus }) => {
        seek.blur();
        openPast(id, focus);
      },
      seal,
      attach: openAttach,
      voice: () => runAttachAct('memo'),
      stop: () => current.ops?.stop(),
      draft: () => {
        q.focus({ preventScroll: true });
        if (!q.value) return;
        const i = view.charAt(at.hit.x, at.hit.y);
        try {
          q.setSelectionRange(i, i);
        } catch {}
      },
      newest: () => view.toEnd(),
      'pending-remove': ({ id }) => attachState?.remove(id),
      'about-clear': () => {
        document.querySelector('#about')?.remove();
        syncChrome();
      },
      'otr-end': () => import('/th/record/record.js').then((rec) => rec.end()).catch(() => {}),
      status: ({ kindName }) => {
        if (kindName === 'offline') notify("Messages send when you're back online.");
        if (kindName === 'wake') notify("I'll answer when I'm back.");
        if (kindName === 'quiet')
          notify("I'll hold everything until then.", { label: 'End now', run: () => current.ops?.endQuiet() });
      },
      retry: ({ id }) => current.ops?.retry(id),
      undo: ({ id }) => current.ops?.undo(id),
      got: () => {
        /** @type {HTMLElement | null | undefined} */ (newsCard()?.querySelector('.yes'))?.click();
        chat();
      },
      'mind-settings': () => appOpen('mind'),
      chip: ({ chip }) => current.ops?.chip(chip),
      followup: ({ text, replyId }) => current.ops?.send(text, replyId),
      cite: ({ ref, label }) => {
        const path = studyCitePath(ref);
        if (!path) return;
        if (current.ops?.chip) void current.ops.chip({ app: 'study', path, label });
        else location.assign(path);
      },
      'code-copy': ({ text }) => copy(text, 'code'),
      pick: ({ id }) => togglePick(id),
      'block-open': ({ block }) => openBlockModal(block),
      using: ({ using }) => openUsingSheet(using),
      photo: ({ att }) => {
        q.blur();
        void loadShow().then((m) => m?.openPhoto(att));
      },
      file: ({ id, name }) => {
        q.blur();
        void loadShow().then((m) => m?.save(id, name));
      },
      memo: ({ att }) => {
        q.blur();
        void toggleMemo(att);
      },
      // the first tap away from the line puts the keyboard down; a reply's own sheet comes with the next
      reply: (target) => (document.activeElement === q ? q.blur() : openReplySheet(target)),
    };
    if (t && does[t.kind]) return void does[t.kind](t);
    q.blur();
    seek.blur();
  });

  return {
    view,
    get page() {
      return page;
    },
    /** @param {'R' | 'L' | 'T'} p */
    at(p) {
      page = p;
      if (p !== 'T') binder?.close(true); // the silk lies where one stopped
      draft();
    },
    opened() {
      page = 'R';
      binder?.close(true);
      view.toEnd(true);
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
      stopMemo();
      stopVoiceHold();
      q.blur();
      if (p !== 'T' && page === 'T') find(false); // (on the way to the search from the Briefing it stays)
      if (p === 'L') briefing().catch(() => {});
      if (p === 'T') tableOf().catch(() => {});
    },
    /** Two fingers are at the page: what one had begun is let go. */
    letGo,
    /** How far down the screen can be seen while a keyboard is up (CSS px), or null. @param {number | null} y */
    seen(y) {
      view.seenTo(y, space.size.w * 0.4);
    },
    find,
    /** Whether something is open that Back closes first: a sheet, the plus's menu or a month's volume. */
    get sheet() {
      return sheetOverlay !== null || Boolean(cloud.open || (page === 'T' && binder?.month));
    },
    /** Puts that away. */
    shut() {
      if (sheetOverlay || cloud.open) closeOverlay();
      else binder?.close();
    },
    /** Every month as a volume for the shelf, newest first; `worlds:volumes` on the document says one was counted anew. */
    volumes: () => /** @type {import('./binder.js').Binder} */ (binder).volumes(),
    /** Opens a month's volume; the past days lie before one already. @param {string} month `YYYY-MM` */
    volume: (month) => binder?.open(month),
    /** The conversation one reads in a volume, or ''. */
    get reads() {
      return binder?.id ?? '';
    },
    /** Turns a volume's leaf: 1 on, -1 back; 0 to its calendar. @param {number} way */
    turn: (way) => (way ? binder?.turn(way) : binder?.go({ k: 'days', i: 0 })),
    destroy() {
      closeOverlay();
      stopMemo();
      stopVoiceHold();
      void dictation?.stop();
      void audioCtx?.close().catch(() => {});
      binder?.close(true);
      for (const off of offs.splice(0).reverse()) off();
      for (const t of [pause, unmark, retry, gathering]) clearTimeout(t);
      cloud.free();
      view.destroy();
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createHours>>} Hours */
