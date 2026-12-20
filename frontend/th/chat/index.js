// @ts-check
// Home's conversation once signed in (HOME.md §2, §4, §6.3, §7): paints from cache at once, then
// today's thread from the Worker; one live socket brings every change (API.md §12) and the
// phone pulls what changed; messages go out through an outbox that survives being offline; the
// working card (th/chat/working.js), the status chip and the edge light follow the mind's
// presence; the mind's home lines are cards in the chat; the Worker's verbs
// for this phone run through the verb registry. Nothing repaints on a timer while the page is
// hidden. Loaded lazily by boot.js after the first paint.
import { CONFIG } from '../../config.js';
import { api, signedIn } from '../client.js';
import { keepShell, mindName } from '../copy.js';
import { failure } from '../flow.js';
import { homeLines, fallbackCards } from '../registry/surfaces.js';
import { appFor } from '../registry/apps.js';
import { run as runVerb } from '../registry/verbs.js';
import { toast } from '../ui.js';
import { BACKOFF_S, createLive } from './live.js';
import * as model from './model.js';
import { catchUpFor, caughtUp, endedQuiet, fromWorker, quietLine, quietOrder, quietUntil, sendQuiet, setQuiet } from './quiet.js';
import { decisions } from '../decide/state.js';
import { cache, OUTBOX_BYTES, OUTBOX_MAX, outbox } from './store.js';
import { picked, take } from '../attach/state.js';
import { createView } from './view.js';
import { mindLine, watchAt } from '../briefing/watch.js';
import { createSendLine, createWorking } from './working.js';
import { keepZone } from './zone.js';
import { wireMic } from '../dictate/mic.js';
import * as rec from '../record/record.js';

/** @typedef {import('../../../shared/contract/api.ts').TodayResponse} TodayResponse */
/** @typedef {import('../../../shared/contract/api.ts').MindPresence} MindPresence */
/** @typedef {import('../../../shared/contract/api.ts').Surface} Surface */
/** @typedef {import('../../../shared/contract/api.ts').Message} Message */
/** @typedef {import('./model.js').Local} Local */

const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));

/** What home holds of today, for the menu's conversations and search (th/convos), and what it shows, for the
 * chapel's book (`th:chat` after each paint, frontend/chapel/hours.js).
 * @type {{
 *   today: TodayResponse | null,
 *   shown: import('./model.js').Shown[],
 *   work: (NonNullable<ReturnType<typeof model.work>> & { stop: 'none' | 'button' | 'stopping' }) | null,
 *   why: { id: string, text: string } | null,
 *   status: ReturnType<typeof model.status>,
 *   slot: 'none' | 'unconnected',
 *   cards: { text: string, kind: string }[],
 *   ops: {
 *     send: (body: string, replyTo: string) => void,
 *     retry: (id: string) => void,
 *     stop: () => Promise<void>,
 *     chip: (chip: { app: string, path: string, label: string }) => Promise<void>,
 *     undo: (id: string) => Promise<void>,
 *     endQuiet: () => void,
 *   } | null,
 * }} */
export const current = { today: null, shown: [], work: null, why: null, status: null, slot: 'none', cards: [], ops: null };

export async function startChat() {
  const convo = $('#convo');
  const edgeEl = $('#edge');
  const q = /** @type {HTMLTextAreaElement} */ ($('#q'));
  const ask = /** @type {HTMLFormElement} */ ($('#ask'));
  const talk = document.createElement('div');
  talk.id = 'talk';
  talk.className = 'turns talk';
  // Not a live region: only a new reply is said, through the view's own line (view.js).
  $('#turns').after(talk);

  const state = {
    /** @type {TodayResponse | null} */ today: null,
    /** @type {import('./model.js').Local[]} */ local: await outbox.list(),
    /** @type {MindPresence | null} */ presence: null,
    /** @type {{ seq: number, cleared_at: number | null } | null} */ stop: null,
    stopping: false,
    /** @type {Surface[]} */ surfaces: [],
    /** Today's plans: their ledger rows (kind `plan`), each a line on home with its Undo. @type {import('../../../shared/contract/api.ts').LedgerEntry[]} */ plans: [],
    /** The newest change on screen: the feed is pulled from here, and it moves only once the
     * loads a change needs have succeeded (API.md §12). */
    applied: 0,
    typingUntil: 0,
    /** When the owner's quiet hours end (the setting `quiet.end`): the night's home lines wait for it. */
    quietEnd: '06:30',
    offline: !navigator.onLine,
    /** Replies that arrived while open reveal; ones painted from cache or on load don't. */
    fresh: new Set(),
    loaded: false,
  };
  current.ops = {
    send: sendNow,
    retry,
    stop: stopMind,
    chip: openChip,
    undo: (id) => undoPlan(id),
    endQuiet: () => setQuiet(0),
  };
  const view = createView({
    talk,
    convo,
    onRetry: retry,
    onChip: openChip,
    onFollow: (text, id) => sendNow(text, id),
    onTap: (m, node) => void import('../reply/actions.js').then((a) => a.toggle(node, m, { send: sendNow })),
    onUndo: undoPlan,
  });
  const workCard = createWorking({ ask, onStop: stopMind, onOpen: openChip });
  const sendLine = createSendLine(ask);
  const statusEl = /** @type {HTMLButtonElement} */ ($('#status'));
  /** @type {ReturnType<typeof model.status>} */
  let shownStatus = null;
  /** The status chip: shown only while something is off, its kind and words; a tap says more. */
  function setStatus(/** @type {ReturnType<typeof model.status>} */ st) {
    if (st?.kind === shownStatus?.kind && st?.text === shownStatus?.text) return;
    shownStatus = st;
    statusEl.hidden = !st;
    if (!st) return;
    statusEl.dataset.kind = st.kind;
    const icon = st.kind === 'offline' ? 'wifi-slash' : st.kind === 'quiet' ? 'moon-stars' : 'warning-circle';
    statusEl.innerHTML = `<svg class="i" aria-hidden="true"><use href="/ui/icons.svg#${icon}"/></svg>`;
    statusEl.append(st.text);
  }
  statusEl.addEventListener('click', () => {
    const kind = shownStatus?.kind;
    if (kind === 'offline') toast('Messages send when you\u2019re back online.');
    else if (kind === 'wake') toast('I\u2019ll answer when I\u2019m back.');
    else if (kind === 'quiet') toast('I\u2019ll hold everything until then.', { label: 'End now', run: () => setQuiet(0) });
  });

  // Off the record (th/record): shown in place of today's.
  let otr = rec.current();
  rec.mark(!!otr);
  // --- paint ----------------------------------------------------------------------------------
  function paint() {
    const now = Date.now();
    const shown = model.merge(state.today?.messages ?? [], state.local.filter((m) => (m.thread_id || null) === otr));
    const waiting = model.waitingFor(shown);
    const slot = waiting ? model.slot({ sentAt: waiting.created_at, now, presence: state.presence, progress: model.hasProgress(shown, waiting) }) : 'none';
    const working = state.presence?.state === 'working';
    const standing = state.stop !== null && state.stop.cleared_at === null;
    /** @type {'none' | 'button' | 'stopping'} */
    const stop = waiting && (working || standing) && !waiting.local ? (standing || state.stopping ? 'stopping' : 'button') : 'none';
    // The mind's home lines join today's chat as cards, at the time they were placed (the night's at
    // the end of the quiet hours).
    const lines = state.today && !otr ? [...homeLines(state.surfaces, { day: state.today.day, now, quietEnd: state.quietEnd }), ...model.planLines(state.plans, state.today.day)] : [];
    // Once quiet ends, one line says what came while it held (the cards it held show a moment later).
    const ended = state.today && !catchingUp && !otr ? endedQuiet(now) : null;
    if (ended && state.today) {
      const day = state.today.day;
      catchingUp = setTimeout(() => {
        const body = model.catchUp(model.merge(state.today?.messages ?? [], state.local), ended.from, ended.to, decisions.waiting);
        caughtUp(body ? { day, at: ended.to, body } : null);
        catchingUp = undefined;
        paint();
      }, 1500);
    }
    const cu = catchUpFor(state.today?.day);
    const all = model.withLines(shown, lines);
    if (cu && !otr) {
      all.push(/** @type {any} */ ({ seq: 0, id: `catchup:${cu.at}`, thread_id: '', author: 'system', origin: 'system', kind: 'text', body: cu.body, meta: { line: 'catchup' }, attachments: [], reply_to: null, created_at: cu.at, delivered_at: null, acked_at: null, answered_at: null }));
      all.sort((a, b) => a.created_at - b.created_at);
    }
    // The mind unable to answer for 2 hours (OPERATIONS.md §8.5): one line at the end, gone once it answers.
    const down = otr ? null : mindLine(state.presence);
    if (down) all.push(/** @type {any} */ ({ seq: 0, id: 'mindstate', thread_id: '', author: 'system', origin: 'system', kind: 'text', body: down, meta: { line: 'mindstate' }, attachments: [], reply_to: null, created_at: watchAt(), delivered_at: null, acked_at: null, answered_at: null }));
    // While a reply is on its way the working card says so, docked by the bar (HOME.md §4.13); the
    // slot under the newest turn is left only for a mind that isn't connected yet.
    const card = model.work({ shown, waiting, now, presence: state.presence });
    const workState = card ? { ...card, stop } : null;
    // Why no reply has come yet, in one line under the waiting message (HOME.md §4.4).
    const why = waiting ? model.whyLine({ waiting, presence: state.presence, now }) : null;
    const whyState = why && waiting ? { id: waiting.id, text: why } : null;
    const quiet = quietUntil(now);
    const st = model.status({ presence: state.presence, noWake: model.noWakeShown(shown), quiet: quiet ? quietLine(quiet, now) : null, offline: state.offline });
    current.shown = all;
    current.work = workState;
    current.why = whyState;
    current.status = st;
    current.slot = slot === 'unconnected' ? slot : 'none';
    current.cards = fallbackCards(state.surfaces).map((c) => ({ text: c.text, kind: 'kind' in c ? c.kind : '' }));
    document.dispatchEvent(new Event('th:chat'));
    workCard.render(workState);
    view.render({ shown: all, slot: current.slot, cards: current.cards, fresh: state.fresh, now, why: whyState });
    setStatus(st);
    const failedAt = Math.max(0, ...state.local.map((m) => (m.state === 'failed' ? m.failed_at ?? 0 : 0)));
    const e = model.edge({ presence: state.presence, waiting: waiting !== null, typingUntil: state.typingUntil, offline: state.offline, now, failedAt });
    edgeEl.dataset.state = e;
    edgeEl.classList.toggle('think', e === 'think');
    edgeEl.classList.toggle('breathe', e === 'calm');
    edgeEl.classList.toggle('err', e === 'error');
    edgeEl.classList.toggle('off', e === 'offline');
    // A ticking clock only while something on screen changes with time, and only while it's seen:
    // each second while a reply is on its way, else once when an error or a typing pulse ends.
    clearTimeout(ticker);
    if (document.hidden) return;
    const ends = [failedAt + model.FAILED_EDGE_MS, state.typingUntil].filter((t) => t > now);
    if (waiting || state.local.some((m) => m.state === 'sending')) {
      // Each second, and on the moment the working card is due (1.5 s, or 3 s while waking).
      const due = waiting ? [model.CARD_AFTER_MS, model.WAKING_CARD_MS].map((d) => waiting.created_at + d - now).filter((d) => d > 0) : [];
      ticker = setTimeout(paint, Math.min(1000, ...due.map((d) => d + 30)));
    }
    else if (ends.length) ticker = setTimeout(paint, Math.min(...ends) - now + 50);
    else {
      // The next moment the screen changes on its own: a "go quiet" ending, or the quiet hours'
      // end, when the night's home lines show.
      const held = state.today ? new Date(`${state.today.day}T${state.quietEnd}`).getTime() : 0;
      const next = [quiet, held].filter((t) => t > now && t - now < 86_400_000);
      if (next.length) ticker = setTimeout(paint, Math.min(...next) - now + 50);
    }
  }
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let ticker;
  document.addEventListener('th:watch', () => paint());
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let catchingUp;
  /** The phone's own commands (th/commands), loaded once the chat starts. @type {typeof import('../commands/commands.js') | null} */
  let commands = null;
  import('../commands/commands.js').then((m) => { commands = m; }, () => {});

  // --- data -----------------------------------------------------------------------------------
  const presenceOf = (/** @type {Record<string, unknown>} */ s) => /** @type {MindPresence | null} */ (s['mind.status'] ?? null);
  /** @returns {Promise<number>} the seq today's read reflects */
  async function loadToday() {
    const t = await signedIn((tok) => api.today(tok));
    // The menu's Now and search keep today's.
    const v = (otr && (await signedIn((tok) => rec.view(tok, /** @type {string} */ (otr), t)))) || t;
    const known = new Set((state.today?.messages ?? []).map((m) => m.id));
    if (state.loaded) for (const m of v.messages) if (!known.has(m.id) && m.author !== 'owner') state.fresh.add(m.id);
    state.today = v;
    current.today = t;
    return t.seq;
  }
  async function loadSettings() {
    const s = /** @type {Record<string, unknown>} */ (await signedIn((tok) => api.settings(tok)));
    state.presence = presenceOf(s);
    keepShell(s);
    state.stop = /** @type {any} */ (s['mind.stop']) ?? null;
    if (state.stop?.cleared_at) state.stopping = false;
    fromWorker(s['quiet.until']);
    if (typeof s['quiet.end'] === 'string') state.quietEnd = s['quiet.end'];
    // The Worker's days, quiet hours and night run in the owner's zone: this phone's (zone.js).
    void keepZone(s['owner.tz']);
  }
  async function loadSurfaces() {
    state.surfaces = (await signedIn((tok) => api.surfaces(tok))).items;
  }
  /** Today's plans (API.md §11.11): their ledger rows since the day began. Never holds the chat: if
   * the read fails, the lines it had stay until the next `plan` change. */
  async function loadPlans() {
    const day = state.today?.day;
    if (!day) return;
    const since = new Date(`${day}T04:00`).getTime();
    await signedIn((tok) => api.call(`/v1/ledger?kind=plan&since=${since}&limit=20`, { token: tok })).then(
      (r) => { state.plans = /** @type {any} */ (r).items ?? state.plans; },
      () => {},
    );
  }
  /** A plan's Undo: all its steps, last first (the Worker's); its line goes once undone.
   * @param {string} id @param {HTMLButtonElement} [b] */
  async function undoPlan(id, b) {
    if (b) b.disabled = true;
    try {
      await signedIn((tok) => api.call(`/v1/ledger/${encodeURIComponent(id)}/undo`, { method: 'POST', token: tok, body: {} }));
      state.plans = state.plans.map((p) => (p.id === id ? { ...p, status: 'undone' } : p));
      toast('Undone.');
      paint();
    } catch (e) {
      if (b) b.disabled = false;
      const code = failure(e).code;
      toast(code === 'already_undone' ? 'Already undone.' : code === 'conflict' ? 'Something changed since, so it stays.' : "Couldn't undo it. Try again.");
    }
  }
  let verbsBusy = false;
  async function runVerbs() {
    if (verbsBusy) return;
    verbsBusy = true;
    try {
      for (const v of (await signedIn((tok) => api.pendingVerbs(tok))).items) {
        if (v.status !== 'pending') continue;
        try {
          await signedIn((tok) => api.claimVerb(tok, v.id));
        } catch {
          continue; // another phone took it
        }
        const out = await runVerb(v);
        await signedIn((tok) => api.verbResult(tok, v.id, out.ok ? { ok: true, result: /** @type {any} */ (out.result), undo: /** @type {any} */ (out.undo) } : { ok: false, error: out.error }));
      }
    } catch {
      // the next change or visit retries
    } finally {
      verbsBusy = false;
    }
  }
  // Never a word off the record in this phone's cache.
  const save = () => otr || cache.write({ today: state.today, presence: state.presence, surfaces: state.surfaces, plans: state.plans, seq: state.applied, at: Date.now() });

  // --- sync -----------------------------------------------------------------------------------
  // Each pass pulls the feed from `applied` and reloads only what it touches; a frame that comes
  // during a pass runs another after it, and a pass that fails tries again on the live channel's
  // back-off. Never rejects.
  let syncing = false;
  let again = false;
  let fails = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let syncRetry;
  async function sync() {
    if (syncing) return void (again = true);
    syncing = true;
    clearTimeout(syncRetry);
    try {
      do {
        again = false;
        await pass();
      } while (again);
      fails = 0;
    } catch {
      const s = BACKOFF_S[Math.min(fails++, BACKOFF_S.length - 1)];
      syncRetry = setTimeout(sync, s * 1000 * (0.75 + Math.random() * 0.5));
    } finally {
      syncing = false;
    }
  }
  async function pass() {
    if (!state.applied) return full();
    /** @type {Set<string>} */
    const kinds = new Set();
    let to = state.applied;
    try {
      for (let more = true; more; ) {
        const page = await signedIn((tok) => api.changes(tok, to));
        for (const c of page.items) kinds.add(c.kind);
        to = page.next_after;
        more = page.more;
      }
    } catch (e) {
      if (failure(e).code === 'resync_required') return full();
      throw e;
    }
    // Other views (the Memory page) hear which kinds changed, without a socket of their own.
    document.dispatchEvent(new CustomEvent('th:changed', { detail: [...kinds] }));
    const jobs = [];
    if (kinds.has('message') || kinds.has('thread')) jobs.push(loadToday());
    if (kinds.has('setting') || kinds.has('mind_status')) jobs.push(loadSettings());
    if (kinds.has('surface')) jobs.push(loadSurfaces());
    if (kinds.has('plan')) jobs.push(loadPlans());
    await Promise.all(jobs);
    state.applied = to;
    if (kinds.has('verb')) runVerbs();
    paint();
    save();
  }
  /** Everything (the first load, or the feed asked for a resync). Today goes first and its seq is
   * where the feed picks up; the other loads start after it, so they hold all of that too. */
  async function full() {
    const seq = await loadToday();
    await Promise.all([loadSettings(), loadSurfaces(), loadPlans()]);
    state.applied = seq;
    document.dispatchEvent(new CustomEvent('th:changed', { detail: ['*'] }));
    runVerbs();
    paint();
    save();
  }

  // --- the live channel -----------------------------------------------------------------------
  const wsBase = CONFIG.api.replace(/\/+$/, '').replace(/^http/, 'ws');
  const live = createLive({
    connect: async () => {
      const { ticket } = await signedIn((tok) => api.liveTicket(tok));
      return /** @type {any} */ (new WebSocket(`${wsBase}/v1/live?ticket=${encodeURIComponent(ticket)}`));
    },
    onFrame: (f) => {
      if ((f.t === 'hello' && f.seq !== state.applied) || (f.t === 'changed' && f.seq > state.applied)) sync();
      else if (f.t === 'typing') {
        state.typingUntil = f.until;
        paint(); // and once more when the pulse ends
      }
    },
    onState: (s) => {
      if (s === 'signed_out') signedIn((tok) => api.me(tok)).catch(() => {}); // the 401 path wipes and leaves
    },
    hidden: () => document.hidden,
  });

  // --- sending (HOME.md §4.7) -----------------------------------------------------------------
  // The outbox goes out in order, one at a time: a message waiting on a retry holds the ones after
  // it. IndexedDB keeps a copy only; if it can't write, the message still sends from memory. Each
  // message's writes go one after another, so a removal never lands before the write before it.
  /** @type {Map<string, Promise<void>>} */
  const writes = new Map();
  /** @param {string} id @param {() => Promise<void>} fn */
  const write = (id, fn) => {
    const p = (writes.get(id) ?? Promise.resolve()).then(fn).catch(() => {});
    writes.set(id, p);
    return p;
  };
  const keep = (/** @type {Local} */ m) => write(m.id, () => outbox.put(m));
  const drop = (/** @type {string} */ id) => write(id, () => outbox.remove(id)).then(() => writes.delete(id));
  /** Until when the spent day's line was said (once a day). */
  let spentSaid = 0;

  /** @param {Local} m @returns {Promise<boolean>} whether it went */
  async function send(m) {
    try {
      // Its files go first, each under the id it was given when picked, so a retry repeats none.
      const out = await signedIn(async (tok) => {
        if (m.files?.some((f) => !f.sent)) {
          const { upload } = await import('../attach/upload.js');
          for (const f of m.files) {
            if (f.sent) continue;
            await upload(tok, f);
            f.sent = true;
            keep(m);
          }
        }
        return api.say(tok, m.id, m.body, m.reply_to, m.files?.map((f) => `file:${f.id}`), m.thread_id, m.mention);
      });
      // Sent: the Worker's copy replaces this phone's. With today not loaded yet (it failed), it is
      // kept as today's first message rather than dropped from the screen (audit fix 2).
      if (!state.today) state.today = current.today = /** @type {TodayResponse} */ ({ thread: null, messages: [], seq: 0, day: '' });
      if ((m.thread_id || null) === otr && !state.today.messages.some((x) => x.id === out.id)) state.today.messages.push(out);
      state.local = state.local.filter((x) => x.id !== m.id);
      drop(m.id);
      sendLine.end(m.id, true);
      try {
        localStorage.setItem('th.p.sent', '1');
      } catch {}
      return true;
    } catch (e) {
      const f = failure(e);
      // Its conversation off the record is gone: its words leave this phone.
      if (f.code === 'gone' && m.thread_id) {
        state.local = state.local.filter((x) => x.id !== m.id);
        drop(m.id);
        sendLine.end(m.id, false);
        return false;
      }
      // The day's free limit is used up: it waits in the outbox, said once, and goes after 00:00 UTC.
      if (f.code === 'budget_exhausted') {
        const at = Date.now() + Math.max(1, f.retryAfter ?? 3600) * 1000;
        flushRetry = setTimeout(flush, at - Date.now() + 1000);
        sendLine.end(m.id, false);
        // It and the ones waiting behind it say so under their bubbles until then, across a reload too (model.meta).
        for (const x of state.local) if (x === m || x.state === 'sending') (x.held_until = at), keep(x);
        if (spentSaid < Date.now()) toast(`Today’s free limit is used up. Nothing is lost: it sends at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`);
        spentSaid = at;
        return false;
      }
      const retryable = f.kind !== 'api' || f.status >= 500 || f.status === 429;
      delete m.held_until;
      m.tries++;
      m.state = !retryable ? 'failed' : !navigator.onLine ? 'queued' : m.tries > model.RETRY_MS.length ? 'failed' : 'sending';
      if (m.state === 'failed') m.failed_at = Date.now();
      if (m.state === 'sending') flushRetry = setTimeout(flush, model.RETRY_MS[m.tries - 1]);
      else sendLine.end(m.id, false);
      keep(m);
      return false;
    } finally {
      paint();
    }
  }
  let flushing = false;
  let flushAgain = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let flushRetry;
  async function flush() {
    if (flushing) return void (flushAgain = true);
    flushing = true;
    clearTimeout(flushRetry);
    try {
      let held = false;
      do {
        flushAgain = false;
        for (const m of [...state.local]) {
          if (m.state === 'queued' && navigator.onLine) m.state = 'sending';
          if (m.state !== 'sending' || (await send(m))) continue; // a failed one waits for Retry
          held = m.state === 'sending'; // a retry is due: the ones after it wait for it
          if (held) break;
        }
      } while (flushAgain && !held);
    } finally {
      flushing = false;
    }
  }
  /** @param {string} id */
  function retry(id) {
    const m = state.local.find((x) => x.id === id);
    if (!m) return;
    m.state = navigator.onLine ? 'sending' : 'queued';
    m.tries = 0;
    delete m.failed_at;
    keep(m);
    paint();
    flush();
  }
  /** Empties the bar as typing would, so its saved draft and hints follow at once, not a tick later
   * (the app could close in that tick and bring the sent words back). */
  const clearBar = () => {
    q.value = '';
    q.dispatchEvent(new Event('input'));
  };
  ask.addEventListener('submit', (e) => {
    e.preventDefault();
    const body = q.value.trim();
    if (!body && !picked.length) return;
    if (body.length > model.MAX_CHARS) return toast('Too long to send. Try sending it as a file.');
    const bytes = (/** @type {{ bytes: number }[] | undefined} */ fs) => (fs ?? []).reduce((n, f) => n + f.bytes, 0);
    const waitingBytes = state.local.reduce((n, x) => n + bytes(x.files), 0) + bytes(picked);
    // The byte cap holds back a second file, never a lone one (a single file may be up to 25 MB).
    const waitingFiles = state.local.reduce((n, x) => n + (x.files?.length ?? 0), 0) + picked.length;
    const tooMuch = waitingBytes > OUTBOX_BYTES && waitingFiles > 1;
    if (state.local.length >= OUTBOX_MAX || tooMuch) return toast('Too much waiting to send. Connect to send the rest.');
    const now = Date.now();
    // "Go quiet" is done here, mind or no mind (BEHAVIOR.md §8.1); "I'm back" only ends a quiet.
    const order = picked.length ? null : quietOrder(body, now);
    if (order && ('until' in order || quietUntil(now))) {
      clearBar();
      ask.classList.remove('typing');
      setQuiet('until' in order ? order.until : 0);
      return;
    }
    // "Open guitar", "remind me at 5 to …": done here at once (th/commands); else words for the mind.
    const command = picked.length || !commands ? null : commands.commandOf(body, now);
    if (command && commands) {
      clearBar();
      ask.classList.remove('typing');
      void commands.run(command, () => model.uuidv7(Date.now()));
      return;
    }
    // "@muse …": the owner's message, marked so the Worker makes it a task for Muse (never off the record).
    const muse = picked.length || otr || !commands ? null : commands.mentionOf(body);
    if (muse && muse.length > 4000) return toast(commands?.musePreview(muse) ?? '');
    // "Ask about this" left a quote over the bar: this message answers that reply.
    const about = $('#about');
    const m = enqueue(body, about?.dataset.id, take(), !!muse);
    about?.remove();
    if (m.state === 'sending') sendLine.start(m.id);
    paint();
    // Painted first: the words are never only in the bar, or only in IndexedDB.
    clearBar();
    ask.classList.remove('typing');
    $('#hint')?.classList.add('gone');
    keep(m);
    flush();
  });
  /** A message from the phone, answering `replyTo` if given, with the files picked for it.
   * @param {string} body @param {string} [replyTo] @param {import('../attach/state.js').LocalFile[]} [files] @param {boolean} [muse] */
  function enqueue(body, replyTo, files, muse) {
    const now = Date.now();
    /** @type {Local} */
    const m = {
      id: model.uuidv7(now),
      body,
      created_at: now,
      state: navigator.onLine ? 'sending' : 'queued',
      tries: 0,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(files?.length ? { files } : {}),
      ...(otr ? { thread_id: otr } : {}),
      ...(muse ? { mention: /** @type {'muse'} */ ('muse') } : {}),
    };
    state.local.push(m);
    return m;
  }
  /** A follow-up or a reply action, sent as it is. @param {string} body @param {string} replyTo */
  function sendNow(body, replyTo) {
    const m = enqueue(body, replyTo);
    if (m.state === 'sending') sendLine.start(m.id);
    paint();
    keep(m);
    flush();
  }

  // The + sheet's items (HOME.md §6.2), now that sign-in is done: their code loads while the sheet
  // opens, so a picker opens straight from the tap, and their "comes with sign-in" toasts go.
  const sheet = () => import('../attach/sheet.js');
  $('#plus').addEventListener('click', () => void sheet().catch(() => {}));
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#opts [data-act]'))) {
    delete b.dataset.toast;
    b.addEventListener('click', () => sheet().then((s) => s.act(b.dataset.act), () => toast("That didn't load. Try again.")));
  }
  // The mic: a tap records a voice memo; a hold dictates into the bar (th/dictate, HOME.md §6.4).
  wireMic({ mic: $('#mic'), ask, q, memo: () => sheet().then((s) => s.act('memo'), () => toast("That didn't load. Try again.")) });

  // What a command will do, shown before it goes: only where this phone knows exactly (the quiet
  // orders and th/commands, which it carries out itself, HOME.md §6).
  const cmd = document.createElement('div');
  cmd.id = 'cmdhint';
  cmd.setAttribute('aria-live', 'polite');
  ask.before(cmd);
  const hintCmd = () => {
    const o = quietOrder(q.value.trim());
    const c = o || !commands ? null : commands.commandOf(q.value.trim());
    const muse = c || o || otr || !commands ? null : commands.mentionOf(q.value);
    cmd.textContent = muse && commands ? commands.musePreview(muse) : c && commands ? commands.preview(c) : !o ? '' : 'until' in o ? `${quietLine(o.until)} No notifications until then.` : quietUntil() ? 'Ends quiet now.' : '';
  };
  q.addEventListener('input', hintCmd);
  ask.addEventListener('submit', () => setTimeout(hintCmd));

  // The pre-warm: the first keystroke after a quiet spell tells the Worker, so the mind wakes.
  let lastKey = 0;
  let lastSent = 0;
  q.addEventListener('input', () => {
    const now = Date.now();
    if (q.value.trim() && model.shouldPrewarm({ now, lastKey, lastSent })) {
      lastSent = now;
      signedIn((tok) => api.typing(tok)).catch(() => {});
    }
    lastKey = now;
  });

  // --- taps -----------------------------------------------------------------------------------
  /** @param {{ app: string, path: string, label: string }} chip */
  async function openChip(chip) {
    const app = appFor(chip.app);
    const out = await runVerb({ verb: 'app.open', schema: 1, args: { app: chip.app, path: chip.path } });
    toast(out.ok && app ? `Opening ${app.name}` : "That app isn't here yet.");
  }
  async function stopMind() {
    state.stopping = true;
    paint();
    try {
      await signedIn((tok) => api.stop(tok));
      toast('Stopping after this step.');
    } catch {
      state.stopping = false;
      toast(`Couldn't reach ${mindName()}. Try again.`);
      paint();
    }
  }

  // --- life ---------------------------------------------------------------------------------
  const cached = await cache.read();
  if (cached && !otr) {
    Object.assign(state, { today: cached.today, presence: cached.presence, surfaces: cached.surfaces ?? [], plans: cached.plans ?? [] });
    current.today ??= cached.today;
    paint();
  }
  // The first pass loads everything; offline or with the Worker away, the cache stands, the
  // outbox waits and the pass tries again.
  // Listening before the first sync: going offline during it is not missed.
  addEventListener('online', () => {
    state.offline = false;
    live.wake();
    flush();
    sendQuiet();
    paint();
  });
  addEventListener('offline', () => {
    state.offline = true;
    paint();
  });
  await sync();
  state.loaded = true;
  paint();
  live.start();
  flush();
  document.addEventListener('th:quiet', () => paint());
  document.addEventListener('th:otr', () => {
    otr = rec.current();
    rec.mark(!!otr);
    loadToday().then(paint, () => {});
  });
  const back = () => {
    live.wake();
    sync();
    flush();
    paint();
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) back();
  });
  // Leaving for an app's own page: the socket is let go, so the browser can keep home whole and
  // Back shows it at once, as it was left (its back/forward cache refuses a page with an open
  // socket). Shown again from there, the socket and the conversation pick up.
  addEventListener('pagehide', () => live.stop());
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    live.start();
    back();
  });
}
