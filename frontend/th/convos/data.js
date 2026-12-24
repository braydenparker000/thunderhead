// @ts-check
// What the menu's conversations and search read (API.md §11.7): the thread list, newest
// `updated_at` first in pages, kept in one store so the menu, the full list and search share it;
// one thread's messages for the past view; and the Worker's search. The first pages are kept in
// IndexedDB `th-data` (wiped on sign-out, MENU-AND-SETTINGS.md rule 7), so the menu has something
// to show offline. Today's day and thread come from home's conversation (th/chat), which already
// has them, else from the Worker.
import { api, signedIn } from '../client.js';
import { current } from '../chat/index.js';
import { kv } from '../idb.js';
import { PAGE } from './model.js';

/** @typedef {import('../../../shared/contract/api.ts').Thread} Thread */
/** @typedef {import('../../../shared/contract/api.ts').ThreadMonth} ThreadMonth */
/** @typedef {import('../../../shared/contract/api.ts').Message} Message */
/** @typedef {import('../../../shared/contract/api.ts').SearchHit} SearchHit */
/** @typedef {import('../../../shared/contract/api.ts').TodayResponse} TodayResponse */

const db = kv('th-data');
const KEY = 'convos.list';
/** Pages read for the menu's own groups at most (this week is nearly always the first). */
const MENU_PAGES = 4;
/** Messages per read of a past thread. */
export const MESSAGES = 200;

/** @template T @param {string} path @returns {Promise<T>} */
const get = (path) => signedIn((t) => api.call(path, { token: t }));

export const list = {
  /** @type {Map<string, Thread>} */
  threads: new Map(),
  /** @type {string | null} */
  cursor: null,
  done: false,
  /** When the list was last read from the Worker (0: never, or only from the cache). */
  at: 0,
};

/** Read-only idle preparation never asks the Worker for today's thread. */
export function cachedToday() {
  const t = current.today;
  return t ? { day: t.day, id: t.thread?.id ?? null, at: t.thread?.updated_at ?? null, messages: t.messages } : null;
}

/** Today's day and thread id: home's conversation has them; before it has loaded, the Worker. */
export async function today() {
  /** @type {TodayResponse} */
  const t = current.today ?? (await get('/v1/threads/today'));
  current.today ??= t;
  return { day: t.day, id: t.thread?.id ?? null, at: t.thread?.updated_at ?? null, messages: t.messages };
}

/** @param {string | null} cursor @returns {Promise<{ items: Thread[], next: string | null }>} */
const page = (cursor) => get(`/v1/threads?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);

/** @param {Thread[]} items */
const keep = (items) => {
  for (const t of items) list.threads.set(t.id, t);
};
/** The list on this phone, for when it is offline: never one off the record, and one that is gone goes from it too. */
const save = () => {
  const threads = [...list.threads.values()].filter((t) => t.kind !== 'off_record');
  db.set(KEY, { threads, cursor: list.cursor, done: list.done }).catch(() => {});
};

/** The list from this phone, if any (offline, or before the Worker answers). */
export async function fromCache() {
  if (list.threads.size) return true;
  /** @type {{ threads: Thread[], cursor: string | null, done: boolean } | null} */
  const c = await db.get(KEY).catch(() => null);
  if (!c?.threads) return false;
  keep(c.threads);
  Object.assign(list, { cursor: c.cursor, done: c.done });
  return true;
}

/** Reads the list again from the start: pages until last week is all there (threads are listed by
 * their last message, so once a page ends before last week began, every thread of it is in). */
export async function refresh() {
  const { day } = await today();
  /** @type {Map<string, Thread>} */
  const fresh = new Map();
  let cursor = null;
  let done = false;
  for (let i = 0; i < MENU_PAGES; i++) {
    const p = await page(cursor);
    for (const t of p.items) fresh.set(t.id, t);
    cursor = p.next;
    done = !p.next;
    const last = p.items.at(-1);
    if (done || !last || Date.now() - last.updated_at > 15 * 86_400_000) break;
  }
  list.threads = fresh;
  Object.assign(list, { cursor, done, at: Date.now() });
  save();
  return day;
}

/** Each month's book (WORLDS.md): the months there are with how much is in each, newest first, and the conversations of
 * those that were looked at. The phone keeps the numbers alone; titles and words stay in this page's memory, so what is
 * deleted, or off the record, is nowhere in it (the Worker sends neither). */
export const books = {
  /** @type {ThreadMonth[]} */
  months: [],
  /** When the Worker was last asked (0: never, or something changed since). */
  at: 0,
  /** What was asked for, and what came: a month read again shows as it was until it is here. @type {Map<string, Promise<Thread[]>>} */
  by: new Map(),
  /** @type {Map<string, Thread[]>} */
  lists: new Map(),
};
const MONTHS = 'convos.months';

/** The months there are, from the Worker, or from this phone while it is offline. @param {number} [old] ms they may be */
export async function months(old = 600_000) {
  if (books.at && Date.now() - books.at < old) return books.months;
  if (!books.months.length) books.months = (await db.get(MONTHS).catch(() => null)) ?? [];
  if (!navigator.onLine) return books.months;
  /** @type {{ items: ThreadMonth[] }} */
  const r = await get('/v1/threads/months');
  Object.assign(books, { months: r.items, at: Date.now() });
  db.set(MONTHS, r.items).catch(() => {});
  return r.items;
}
/** A month's conversations, its first day first (`YYYY-MM`); asked for once. @param {string} month @returns {Promise<Thread[]>} */
export function month(month) {
  const was = books.by.get(month);
  if (was) return was;
  const read = async () => {
    /** @type {Thread[]} */
    const out = [];
    for (let cursor = ''; ; ) {
      /** @type {{ items: Thread[], next: string | null }} */
      const p = await get(`/v1/threads?month=${month}&limit=200${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
      out.push(...p.items);
      if (!p.next) break;
      cursor = p.next;
    }
    out.sort((a, b) => a.day.localeCompare(b.day) || a.started_at - b.started_at);
    return out;
  };
  const all = read();
  books.by.set(month, all);
  const mine = () => books.by.get(month) === all; // (else something changed meanwhile, and it is asked for again)
  all.then(
    (l) => mine() && books.lists.set(month, l),
    () => mine() && books.by.delete(month),
  );
  return all;
}
/** Something in the conversations changed: the months are asked for again when next looked at. @param {string} [gone] one
 * that was deleted, which is out of them at once */
export function stale(gone) {
  books.at = 0;
  books.by.clear();
  if (gone) for (const [m, l] of books.lists) books.lists.set(m, l.filter((t) => t.id !== gone));
}

/** The next threads for the full list: pages until `want` more, or the end. @param {number} [want] */
export async function more(want = PAGE) {
  let got = 0;
  while (!list.done && got < want) {
    const p = await page(list.cursor);
    got += p.items.filter((t) => !list.threads.has(t.id)).length;
    keep(p.items);
    list.cursor = p.next;
    list.done = !p.next;
  }
}

/** One thread, from the list or the Worker. @param {string} id @returns {Promise<Thread>} */
export async function thread(id) {
  /** @type {Thread} */
  const t = list.threads.get(id) ?? (await get(`/v1/threads/${encodeURIComponent(id)}`));
  list.threads.set(id, t);
  return t;
}

/** A thread's messages before `before` (the newest when null), oldest first, and the seq to read
 * further back from. @param {string} id @param {number | null} before */
export async function messages(id, before) {
  /** @type {{ items: Message[], next: string | null }} */
  const p = await get(`/v1/threads/${encodeURIComponent(id)}/messages?limit=${MESSAGES}${before ? `&before_seq=${before}` : ''}`);
  return { items: [...p.items].sort((a, b) => a.seq - b.seq), before: p.next ? Number(p.next) : null };
}

/** A thread's messages from its first on, oldest first: `after` the last page's `after`, 0 for the first. @param {string} id
 * @param {number} after @returns {Promise<{ items: Message[], after: number | null }>} */
export async function onward(id, after) {
  /** @type {{ items: Message[], next: string | null }} */
  const p = await get(`/v1/threads/${encodeURIComponent(id)}/messages?limit=${MESSAGES}&after_seq=${after}`);
  return { items: p.items, after: p.next ? Number(p.next) : null };
}

/** The Worker's search over every built source. @param {string} q @returns {Promise<SearchHit[]>} */
export async function search(q) {
  /** @type {{ items: SearchHit[] }} */
  const r = await get(`/v1/search?q=${encodeURIComponent(q)}&limit=50`);
  return r.items;
}

/** One fact, for where it came from ("You said"). @param {string} id */
export async function fact(id) {
  /** @type {import('../../../shared/contract/api.ts').FactDetail} */
  const d = await get(`/v1/memory/facts/${encodeURIComponent(id)}`);
  return d.fact;
}

/** The owner's name for a thread (MENU-AND-SETTINGS.md §3.3, PUT /v1/threads/:id/title); an empty
 * one gives naming back to the mind. @param {string} id @param {string} title @returns {Promise<Thread>} */
export async function rename(id, title) {
  /** @type {Thread} */
  const t = await signedIn((tk) => api.call(`/v1/threads/${encodeURIComponent(id)}/title`, { method: 'PUT', token: tk, body: { title } }));
  list.threads.set(id, t);
  stale();
  return t;
}

/** Delete (MENU-AND-SETTINGS.md §3.3): the Worker hides it at once and keeps it 30 days in
 * Settings › Recently deleted, then purges it. @param {string} id */
export async function remove(id) {
  await signedIn((tk) => api.call(`/v1/threads/${encodeURIComponent(id)}`, { method: 'DELETE', token: tk }));
  list.threads.delete(id);
  save();
  stale(id);
}

/** Back from Recently deleted. @param {string} id */
export const restore = (id) =>
  signedIn((tk) => api.call(`/v1/threads/${encodeURIComponent(id)}/restore`, { method: 'POST', token: tk }));

/** "Continue this": links a filed thread to today's, so the mind reads it in its next briefing.
 * @param {string} id */
export const carryOn = (id) => signedIn((tk) => api.call(`/v1/threads/${encodeURIComponent(id)}/continue`, { method: 'POST', token: tk }));
