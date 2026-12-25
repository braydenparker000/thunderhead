// @ts-check
// What the month-books read (WORLDS.md "The month-books"): the months there are, one month's conversations, a
// conversation from its first message on; and what the phone keeps of a volume. Only the room loads this, and a deletion
// on this phone, wherever it was made (th/convos/data.js `remove`). It may come long after the page did: what has changed
// is counted in data.js (`news`), and never here.
import { api, signedIn } from '/th/client.js';
import { MESSAGES, news } from '/th/convos/data.js';
import { kv } from '/th/idb.js';

/** @typedef {import('../../shared/contract/api.ts').Thread} Thread */
/** @typedef {import('../../shared/contract/api.ts').ThreadMonth} ThreadMonth */
/** @typedef {import('../../shared/contract/api.ts').Message} Message */

const db = kv('th-data');
const MONTHS = 'convos.months';
/** @template T @param {string} path @returns {Promise<T>} */
const get = (path) => signedIn((t) => api.call(path, { token: t }));

/** The months there are with how much is in each, newest first, and the conversations of those that were looked at. The
 * phone keeps the numbers alone; titles and words stay in this page's memory, so what is deleted, or off the record, is
 * nowhere in it (the Worker sends neither). */
export const books = {
  /** @type {ThreadMonth[]} */
  months: [],
  /** When the Worker was last asked (0: never, or something changed since). */
  at: 0,
  /** The months on their way, and since which change. @type {{ turn: number, all: Promise<ThreadMonth[]> } | null} */
  asked: null,
  /** What was asked for, and what came: a month read again shows as it was until it is here.
   * @type {Map<string, Promise<Thread[]>>} */
  by: new Map(),
  /** @type {Map<string, Thread[]>} */
  lists: new Map(),
};

/** The months there are, from the Worker, or from this phone while it is offline. @param {number} [old] ms they may be
 * @returns {Promise<ThreadMonth[]>} */
export async function months(old = 600_000) {
  if (books.at && Date.now() - books.at < old) return books.months;
  if (!books.months.length) books.months = (await db.get(MONTHS).catch(() => null)) ?? [];
  if (!navigator.onLine) return books.months;
  const { turn } = news;
  if (books.asked?.turn === turn) return books.asked.all;
  const read = async () => {
    /** @type {{ items: ThreadMonth[] }} */
    const r = await get('/v1/threads/months');
    if (turn !== news.turn) return months(old); // (these are from before the change)
    const there = new Set(r.items.map((m) => m.month));
    const left = books.months.filter((m) => !there.has(m.month));
    Object.assign(books, { months: r.items, at: Date.now() });
    // of a month that is no more nothing is kept, and the list that names it goes last
    void next(async () => {
      for (const { month } of left) await db.del(`vol:${month}`);
      await db.set(MONTHS, r.items);
    });
    return r.items;
  };
  const all = read().finally(() => {
    if (books.asked?.all === all) books.asked = null;
  });
  books.asked = { turn, all };
  return all;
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
      // a Worker rolled back to before there were months sends every conversation there is
      if (p.items.some((t) => !t.day.startsWith(month)))
        throw Object.assign(new Error('no months'), { code: 'no_months' });
      out.push(...p.items);
      if (!p.next) break;
      cursor = p.next;
    }
    out.sort((a, b) => a.day.localeCompare(b.day) || a.started_at - b.started_at);
    return out;
  };
  // (when something changed meanwhile, whoever waits for it gets what is read after that)
  const mine = () => books.by.get(month) === all;
  /** @type {Promise<Thread[]>} */
  const all = read().then(
    (l) => {
      if (!mine()) return again(month);
      books.lists.set(month, l);
      const ids = new Set(l.map((t) => t.id));
      for (const id of ids) gone.delete(id); // (given back)
      void tidy(month, (id) => ids.has(id));
      return l;
    },
    (e) => {
      if (!mine()) return again(month);
      books.by.delete(month);
      throw e;
    },
  );
  books.by.set(month, all);
  return all;
}
const again = month;

/** A conversation's messages from its first on, oldest first: `after` the last page's `after`, 0 for the first.
 * @param {string} id @param {number} after @returns {Promise<{ items: Message[], after: number | null }>} */
export async function onward(id, after) {
  /** @type {{ items: Message[], next: string | null }} */
  const p = await get(`/v1/threads/${encodeURIComponent(id)}/messages?limit=${MESSAGES}&after_seq=${after}`);
  return { items: p.items, after: p.next ? Number(p.next) : null };
}

/** What the phone keeps of a month's volume (binder.js `Kept`: ids and numbers), written one after another.
 * @typedef {{ counts: Record<string, unknown>, stopped?: { id: string } | null }} Volume */
let line = Promise.resolve();
/** Deleted on this phone since the page came: whoever still has one in hand does not write it back. @type {Set<string>} */
const gone = new Set();
/** @template {Volume} V @param {V} v @param {(id: string) => boolean} stays @returns {V} */
const only = (v, stays) => ({
  ...v,
  counts: Object.fromEntries(Object.entries(v.counts).filter(([id]) => stays(id))),
  stopped: v.stopped && stays(v.stopped.id) ? v.stopped : null,
});
/** @param {() => Promise<unknown>} f @returns {Promise<void>} */
const next = (f) => {
  line = line.then(f).then(
    () => {},
    () => {},
  );
  return line;
};
export const volumes = {
  /** @param {string} key `vol:<month>` */
  get: (key) => line.then(() => db.get(key)),
  /** Of a month that is no more nothing is written. @param {string} key @param {Volume} v */
  set: (key, v) =>
    next(async () => {
      if (books.at && !books.months.some((m) => key === `vol:${m.month}`)) return;
      await db.set(
        key,
        only(v, (id) => !gone.has(id)),
      );
    }),
};
/** Takes what is no longer in a month out of what is kept of it. @param {string} month @param {(id: string) => boolean} stays */
const tidy = (month, stays) =>
  next(async () => {
    /** @type {Volume | null | undefined} */
    const v = await db.get(`vol:${month}`);
    if (v?.counts && !Object.keys(v.counts).every(stays)) await db.set(`vol:${month}`, only(v, stays));
  });

/** @param {string} id one deleted on this phone: out of the lists at once, and not written back */
const drop = (id) => {
  gone.add(id);
  for (const [m, l] of books.lists)
    books.lists.set(
      m,
      l.filter((t) => t.id !== id),
    );
};
/** Takes one that was deleted on this phone out of what is kept of its month. @param {string} id @param {string} [day]
 * its day, where that is known: else every month there is a book of is looked through */
export async function forget(id, day) {
  drop(id);
  const all = day
    ? [day]
    : ((await db.get(MONTHS).catch(() => null)) ?? []).map((/** @type {ThreadMonth} */ m) => m.month);
  for (const m of all) await tidy(m.slice(0, 7), (x) => !gone.has(x));
}

// Something in the conversations changed: the months are asked for again when next looked at, and one that was deleted
// here is out of them at once. (Whoever draws them hears of it after this: they load this file first.)
news.hear.add((id) => {
  books.at = 0;
  books.by.clear();
  if (id) drop(id);
});
