// @ts-check
// The Book of Hours on the chapel's desk (EVENING-CHAPEL.md; the owner, 2026-12-15): today's conversation in ink
// on the right page, the day's Briefing on the left (a glide over the gutter), and under the leaf the Table, the
// book's conversations by day (the page turned). The book is a view of home's own conversation (th/chat, which
// says what it shows with `th:chat`): that still sends, keeps and retries everything. The owner writes on the
// page itself (the owner, 2026-12-15: "the chat box be on the actual paper"): a tap on the writing line takes the
// keys (home's ask bar rests unseen under the book and still holds the words), they are written there in the
// asker's hand with the pen where the owner writes, the eye leans to the line while the keyboard is up, and the
// wax-seal stamp at the page's foot seals and sends them (stamp.js; until its pictures come, a seal drawn at the
// line's end sends at once). What a page cannot hold (a picture, a reply's actions, a plan's Undo, a message to send again) is
// on the plain page: the red note in the page's corner (home.js). The catchword at the foot of the Briefing and of
// the Table goes back to this day; the note at the top of every page, a hand pointing back, to the room. Text is
// drawn, never parsed as markup.
import { CATCH, clockRubric, inside, loadFaces, ROOM, tableEntryAt, tableGroups, WRITING } from './book.js';
import { createBookView } from './bookview.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').Briefing} Briefing */
/** @typedef {import('./book.js').TableGroup} TableGroup */
/** @typedef {import('../../shared/contract/briefing.ts').BriefingResponse} BriefingResponse */
/** @typedef {import('../../shared/contract/api.ts').Thread} Thread */

/** The mind's kinds that are a reply on the page (MessageKind; a progress line is the working card's, and an error
 * is written in red). */
const REPLIES = new Set(['text', 'question', 'card', 'voice']);
/** Letters a second the pen writes at least; a long reply is written in about ten seconds. */
const LPS = 22;
/** Page units the conversation moves for a CSS pixel of the finger, at the reading desk. */
const PU_PER_PX = 2.9;
/** A swipe turns the page from this far (CSS pixels). */
const SWIPE = 60;
/** The Briefing is asked for again when the book opens and its copy is older than this. */
const BRIEF_MS = 5 * 60_000;
/** A reply first seen within this long of its coming is written by the pen; an older one is there already. */
const FRESH_MS = 60_000;

/** A reply's words as the hand writes them: no marks of emphasis, headings, code or links; its paragraphs and a
 * list's items each on a line of their own (the book runs them on with a pilcrow). @param {string} s */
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

/** What an owner's message without words holds, said in words. @param {Shown} m */
const held = (m) => {
  const n = (m.local ? m.files : m.attachments)?.length ?? 0;
  return n === 1 ? 'One attachment, on the plain page.' : n ? `${n} attachments, on the plain page.` : '';
};

/**
 * The conversation as the book writes it: an hour's rubric before the first line of each hour; the owner's words
 * after the versicle; the mind's replies with their initial (one that came while the book was open written by the
 * pen from when it came, `starts`); the mind's lines, plans and anything not sent in red; and, while a reply is
 * awaited, the fleuron.
 * @param {Shown[]} shown
 * @param {{ starts?: Map<string, number>, waiting?: Shown | null, since?: number }} [o] since: when the wait began
 *   (on the clock of `starts`)
 * @returns {Item[]}
 */
export function itemsFrom(shown, o = {}) {
  /** @type {Item[]} */
  const items = [];
  let hour = '';
  for (const m of shown) {
    const any = /** @type {any} */ (m);
    if (m.author === 'mind' && m.kind === 'progress') continue;
    const words = m.author === 'owner' ? m.body?.trim() || held(m) : plain(m.body ?? '');
    if (!words) continue;
    const d = new Date(m.created_at);
    const h = `${d.toDateString()} ${d.getHours()}`;
    const said = m.author === 'owner' || ((m.author === 'mind' || m.author === 'muse') && m.kind !== 'error');
    if (h !== hour) {
      hour = h;
      items.push({ kind: 'rubric', text: clockRubric(d.getHours()) });
    }
    if (m.author === 'owner') {
      items.push({ kind: 'ask', text: words });
      if (m.local && any.state === 'failed')
        items.push({ kind: 'note', text: 'Not sent: the plain page sends it again.' });
    } else if (said && (REPLIES.has(m.kind) || m.author === 'muse')) {
      const start = o.starts?.get(m.id);
      items.push(
        start == null
          ? { kind: 'reply', text: words }
          : { kind: 'reply', text: words, start, lps: Math.max(LPS, words.length / 10) },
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
 * The left page from the Briefing (GET /v1/briefing, BriefingResponse): the weather, then its tiles in their
 * order, each a section; the lines about what is not working last. Counts and titles only, as the page has them.
 * @param {BriefingResponse} b @param {Date} date @param {boolean} [twelve] the owner's 12-hour clock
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
 * The Table from the book's conversations, newest first: by the day of their last words, each with its title; one
 * kept off the record is not entered.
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

/**
 * Binds the book to home: its pages, what they show, and the hand on them while it is open.
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, canvas: HTMLCanvasElement, ask: HTMLFormElement,
 *   q: HTMLTextAreaElement, open: () => boolean, turn: (to: 'L' | 'R' | 'T') => void,
 *   thread: (id: string) => void, plain: () => void, room: () => void,
 *   blob?: (path: string) => Promise<Blob> }} o open: whether the book is open and still (its pages take the
 *   hand); turn: to another page; thread: a conversation of the Table, opened; plain: the plain page, shown; room:
 *   back to the room (the note at the top of every page); blob: the release's files (the stamp's pictures)
 */
export async function createHours({ chapel, scene, canvas, ask, q, open, turn, thread, plain, room, blob }) {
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
  await loadFaces();
  // a phone with little memory draws the pages at three quarters (about one canvas pixel to a screen pixel still)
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

  // --- the wax-seal stamp at the page's foot (stamp.js): it comes in the background, from the release ---------
  /** @type {import('./stamp.js').Stamp | null} */
  let stamp = null;
  /** the words the stamp last sealed: its seal stays on the page until other words are begun */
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
  /** The seal: the stamp presses the end of the line and the words go (nothing written yet: the line takes the
   * keys). Without the stamp, the seal drawn there sends at once. */
  function seal() {
    if (!stamp) return void ask.requestSubmit();
    if (!q.value.trim()) return void q.focus();
    if (stamp.pressing) return;
    void stamp.press(() => {
      sent = q.value;
      view.sealed(true);
      haptic('commit');
      ask.requestSubmit();
    });
  }

  // --- the conversation: as th/chat shows it, a new reply written by the pen from when it came ----------------
  /** @type {Map<string, number>} */
  const starts = new Map();
  /** every message read so far: a reply is given to the pen once, when first seen, if it has only just come */
  const known = new Set();
  let since = 0;
  let waitingId = '';
  let written = '';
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
    // the chat paints each second while a reply is awaited: the page is written again only when it changed
    const sig = JSON.stringify(items);
    if (sig !== written) {
      written = sig;
      view.setChat(items);
    }
    draft();
  }
  /** Whether the owner writes on the page: the book lies open at this day and its line has the keys. */
  const writing = () => open() && page === 'R' && document.activeElement === q;
  function draft() {
    if (q.value.trim() && q.value !== sent) view.sealed(false);
    const w = writing();
    view.setDraft(open() && page === 'R' ? q.value : '', w ? (q.selectionEnd ?? q.value.length) : -1);
    // the keyboard takes the screen's foot, where the line is: the eye leans to it (nothing while there is room)
    chapel.lean(w ? 1 : 0);
  }
  on(document, 'th:chat', chat);
  for (const t of ['input', 'focus', 'blur', 'select', 'selectionchange', 'keyup']) on(q, t, draft);
  on(document, 'selectionchange', draft);
  chat();

  // --- the Briefing, from this phone's copy (th/briefing keeps it), asked for again when it is old -------------
  let asked = 0;
  async function briefing() {
    const today = new Date();
    /** @type {BriefingResponse | null} */
    const kept = await kv('th-data')
      .get('briefing')
      .catch(() => null);
    if (kept?.day) view.setBriefing(briefingFrom(kept, today, twelve()));
    if (Date.now() - asked < BRIEF_MS) return;
    asked = Date.now();
    try {
      /** @type {BriefingResponse} */
      const b = await signedIn((t) => api.call('/v1/briefing', { token: t }));
      view.setBriefing(briefingFrom(b, new Date(), twelve()));
    } catch {
      asked = 0; // offline: the copy stands, and the next opening asks again
    }
  }

  // --- the Table: the menu's own list of conversations (th/convos), from this phone first --------------------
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

  // --- the hand on an open page: scroll the conversation, swipe to the next page, the writing line and the seal,
  // the notes, the Table ------------------------------------------------------------------------------------------
  const hand = { id: -1, x: 0, y: 0, ly: 0, axis: '' };
  on(canvas, 'pointerdown', (/** @type {PointerEvent} */ e) => {
    if (!open()) return;
    // where the keys go is the page's to say (below), not the mouse's that a touch brings after it
    e.preventDefault();
    Object.assign(hand, { id: e.pointerId, x: e.clientX, y: e.clientY, ly: e.clientY, axis: '' });
    canvas.setPointerCapture(e.pointerId);
  });
  on(canvas, 'pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id || !open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (!hand.axis && Math.hypot(dx, dy) > 10) hand.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (hand.axis === 'y' && page === 'R') view.scrollBy((e.clientY - hand.ly) * PU_PER_PX);
    hand.ly = e.clientY;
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
    if (hand.axis === 'x' && Math.abs(dx) > SWIPE) {
      // to the right, the Briefing comes over the gutter; to the left, the leaf turns to the Table
      if (page === 'R') turn(dx > 0 ? 'L' : 'T');
      else if ((page === 'L' && dx < 0) || (page === 'T' && dx > 0)) turn('R');
      return;
    }
    if (hand.axis || Math.hypot(dx, dy) > 10) return;
    const r = canvas.getBoundingClientRect();
    const hit = view.hit(e.clientX - r.left, e.clientY - r.top);
    // the stamp, or the line's end it presses, seals and sends; the writing line takes the keys; a tap anywhere
    // else lets them go
    if (page === 'R' && stamp?.hit(e.clientX - r.left, e.clientY - r.top)) return void seal();
    if (hit?.page === 'recto' && page === 'R') {
      const s = WRITING.seal;
      if (Math.hypot(hit.x - s.x, hit.y - s.y) < s.r) return void seal();
      if (hit.y > WRITING.line.y0 && hit.x < WRITING.line.x1) return void q.focus();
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
      const entry = tableEntryAt(groups, hit.y);
      if (entry?.id) thread(entry.id);
    } else if (hit.page === 'verso' && page === 'L' && inside(hit, CATCH.verso)) turn('R');
  });

  return {
    view,
    get page() {
      return page;
    },
    /** The book is open on a page (after a move, or as it opens). @param {'R' | 'L' | 'T'} p */
    at(p) {
      page = p;
      if (p !== 'T') view.leaf(-1);
      draft();
    },
    /** It is opened: the newest line, and the other pages read again. */
    opened() {
      page = 'R';
      view.toEnd();
      draft();
      briefing().catch(() => {});
      tableOf().catch(() => {});
    },
    /** A page is about to be turned to: its words read again first. @param {'R' | 'L' | 'T'} p */
    toward(p) {
      q.blur();
      view.setDraft('');
      if (p === 'L') briefing().catch(() => {});
      if (p === 'T') tableOf().catch(() => {});
    },
    destroy() {
      gone = true;
      for (const off of offs.splice(0).reverse()) off();
      stamp?.destroy();
      view.destroy();
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createHours>>} Hours */
