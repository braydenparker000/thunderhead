// @ts-check
// The Book of Hours on the chapel's desk (EVENING-CHAPEL.md): today's conversation in ink on the right page
// with full normal-chat parity (tipped-in photo plates, file docket slips, playable voice memos, hold-to-dictate,
// code boxes with copy, structured blocks + inspector, study citations, action chips, follow-ups/choices, sources,
// reply actions, find in today, working status + stop, inline retry/undo, off-the-record, live command hints,
// and the compact wax-seal stamp); the day's scrollable Briefing on the left; and under the leaf the scrollable
// Table of conversations.
// This file holds the state, the view, the data flow and the hand; its parts are in hours/ and share `h`
// (hours/types.js): items/, brief.js, media.js, foot.js, sheets.js, find.js and taps/.
import { inside, loadFaces, WRITING } from './book.js';
import { createBookView } from './bookview.js';
import { briefingFrom, tableFrom } from './hours/brief.js';
import { createFind } from './hours/find.js';
import { createFoot } from './hours/foot.js';
import { itemsFrom } from './hours/items/index.js';
import { createMedia } from './hours/media.js';
import { createSheets } from './hours/sheets.js';
import { dispatch } from './hours/taps/index.js';

export { briefingFrom, clockOf, tableFrom } from './hours/brief.js';
export { extractReplyParts, itemsFrom, normalizeAttachment, plain, studyCitePath } from './hours/items/index.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').TableGroup} TableGroup */
/** @typedef {import('../../shared/contract/briefing.ts').BriefingResponse} BriefingResponse */
/** @typedef {import('./hours/types.js').HoursContext} HoursContext */

const PU_PER_PX = 2.9;
const SWIPE = 60;
/** The owner's settings the book honours (shared/contract/settings-phone.ts), by key: 'b' a switch (true/false),
 * 's' a choice or text as stored. Absent from `prefs` while at the default. */
const PREFS = /** @type {const} */ ({
  'chat.reveal': 's',
  'chat.followups': 's',
  'chat.time_markers': 'b',
  'chat.placeholder': 's',
  'chat.mic': 'b',
  'chat.enter_sends': 'b',
  'chat.density': 's',
  'chat.fold': 'b',
  'chat.code_wrap': 'b',
  'appearance.status': 'b',
  'appearance.clock': 's',
});
const BRIEF_MS = 5 * 60_000;
const FRESH_MS = 60_000;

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
  const [
    { current },
    { waitingFor, meta, label, citeHref, revealMs },
    { pref },
    { kv },
    { api, signedIn },
    convos,
    { titleOf },
    { haptic, motionReduced },
    { parse },
    { usable, chip, tapFor },
  ] = await Promise.all([
    import('/th/chat/index.js'),
    import('/th/chat/model.js'),
    import('/th/pref.js'),
    import('/th/idb.js'),
    import('/th/client.js'),
    import('/th/convos/data.js'),
    import('/th/convos/model.js'),
    import('/th/motion.js'),
    import('/th/chat/rich.js'),
    import('/th/chat/using.js'),
  ]);
  /** The normal chat's own functions, so the book writes what it writes (items/index.js `ItemsOptions.lib`). */
  const lib = { parse, label, citeHref, usable, chip, tapFor, meta, revealMs };
  /** The settings the book honours, as they stand now (read at each use: a change in Settings needs no reload). */
  const prefs = () => {
    /** @type {Record<string, string | boolean>} */
    const o = {};
    for (const [k, t] of Object.entries(PREFS)) {
      const v = pref(k);
      if (v !== null) o[k] = t === 'b' ? v === 'true' : v;
    }
    return o;
  };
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
  /** @type {Item[]} */
  let lastItems = [];
  /** @type {TableGroup[]} */
  let groups = [];

  // --- `h`, the context the parts share (hours/types.js); made in the order their side effects ran --------------
  /** @type {HoursContext} */
  const h = {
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
    current,
    signedIn,
    haptic,
    attachState,
    loadShow,
    loadSheet,
    runAttachAct,
    notify,
    on,
    teardown: (fn) => void offs.push(fn),
    view,
    get page() {
      return page;
    },
    get gone() {
      return gone;
    },
    get items() {
      return lastItems;
    },
    get groups() {
      return groups;
    },
    syncChrome,
    lib,
    prefs,
    motion: motionReduced,
    media: /** @type {any} */ (null),
    foot: /** @type {any} */ (null),
    sheets: /** @type {any} */ (null),
    find: /** @type {any} */ (null),
  };
  h.media = createMedia(h);
  h.foot = createFoot(h);
  h.sheets = createSheets(h);
  h.find = createFind(h);

  // --- pending attachments strip & live chrome (OTR, status, #about quote, #cmdhint) --------------------------
  if (attachState) {
    attachState.onPicked(h.media.syncPending);
    h.media.syncPending();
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
      prefs: prefs(),
      motion: motionReduced(),
    });
  }
  on(document, 'th:otr', syncChrome);
  if (ask.parentElement) {
    const chromeObs = new MutationObserver(syncChrome);
    chromeObs.observe(ask.parentElement, { childList: true, subtree: true, characterData: true });
    offs.push(() => chromeObs.disconnect());
  }

  // --- the wax-seal stamp at the page's foot (stamp.js) -------------------------------------------------------
  h.foot.loadStamp();

  // --- the conversation: as th/chat shows it ------------------------------------------------------------------
  /** @type {Map<string, number>} */
  const starts = new Map();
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
    const items = itemsFrom(shown, {
      starts,
      waiting,
      since,
      work: current.work,
      why: current.why,
      slot: current.slot,
      cards: current.cards,
      now: Date.now(),
      lib,
      prefs: prefs(),
      motion: motionReduced(),
    });
    const sig = JSON.stringify(items);
    if (sig !== written) {
      written = sig;
      lastItems = items;
      h.media.applyHydrated(lastItems);
      view.setChat(lastItems);
      if (h.find.query.trim()) h.find.recomputeFind(false);
    }
    syncChrome();
    h.foot.draft();
  }
  on(document, 'th:chat', chat);
  for (const t of ['input', 'focus', 'blur', 'select', 'selectionchange', 'keyup']) on(q, t, h.foot.draft);
  on(document, 'selectionchange', h.foot.draft);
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
    if (page === 'R' && !h.foot.dictating) {
      const r = canvas.getBoundingClientRect();
      const hit = view.hit(e.clientX - r.left, e.clientY - r.top);
      if (hit?.page === 'recto' && inside(hit, WRITING.voice)) h.foot.holdVoice();
    }
  });
  on(canvas, 'pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id || !open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (!hand.axis && Math.hypot(dx, dy) > 10) {
      hand.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      h.foot.voiceMoved();
    }
    if (h.foot.voiceHeld) return;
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
    h.foot.stopVoiceHold();
  });
  on(canvas, 'pointerup', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== hand.id) return;
    hand.id = -1;
    if (h.foot.stopVoiceHold()) return;
    if (!open()) return;
    const dx = e.clientX - hand.x;
    const dy = e.clientY - hand.y;
    if (hand.axis === 'y') {
      if (performance.now() - hand.lt < 90) view.fling(hand.vy, page);
      return;
    }
    if (hand.axis === 'x' && Math.abs(dx) > SWIPE) {
      h.sheets.closeOverlay();
      h.find.closeFind();
      if (page === 'R') turn(dx > 0 ? 'L' : 'T');
      else if ((page === 'L' && dx < 0) || (page === 'T' && dx > 0)) turn('R');
      return;
    }
    if (hand.axis || Math.hypot(dx, dy) > 10) return;

    const r = canvas.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    dispatch({ cx, cy, hit: view.hit(cx, cy) }, h);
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
      h.foot.draft();
    },
    opened() {
      page = 'R';
      view.toEnd();
      void loadSheet();
      h.media.syncPending();
      syncChrome();
      h.foot.draft();
      briefing().catch(() => {});
      tableOf().catch(() => {});
    },
    /** @param {'R' | 'L' | 'T'} p */
    toward(p) {
      h.sheets.closeOverlay();
      h.find.closeFind();
      h.media.stopMemo();
      h.foot.stopVoiceHold();
      q.blur();
      view.setDraft('');
      if (p === 'L') briefing().catch(() => {});
      if (p === 'T') tableOf().catch(() => {});
    },
    destroy() {
      gone = true;
      h.sheets.closeOverlay();
      h.find.closeFind();
      h.media.stopMemo();
      h.foot.stopVoiceHold();
      for (const off of offs.splice(0).reverse()) off();
      h.foot.stamp?.destroy();
      view.destroy();
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createHours>>} Hours */
