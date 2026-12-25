// @ts-check
// The month-books, opened (docs/design/WORLDS.md "The month-books"): which volume lies on the desk, which of its leaves is
// up, and what is read for it. A volume is never read whole: a leaf needs its month's list and its own conversation's
// messages, two hundred at a time (a gathering), and only the last few gatherings are held. The pages' numbers are counted
// once, a conversation at a time while one reads, and shown only once they are certain, so a number never changes under
// one; the phone keeps the counts and where one stopped, and not a word. What the leaves look like is volume.js.
import { roman } from './book.js';
import { calendarOf, dateOf, drawDays, drawEnd, drawLeaf, drawTitle, gather, leafAt, nameOf, SET } from './volume.js';

/** @typedef {import('../../shared/contract/api.ts').Thread} Thread */
/** @typedef {import('../../shared/contract/api.ts').ThreadMonth} ThreadMonth */
/** @typedef {import('./volume.js').Chapter} Chapter */
/** @typedef {import('./book.js').Item} Item */
/** A leaf of a volume: `q` its conversation's gathering, `i` its place there.
 * @typedef {{ k: 'title' } | { k: 'days', i: number } | { k: 'leaf', c: Chapter, q: number, i: number } | { k: 'end' }} Place */
/** What is known of a conversation's leaves: `after` the seq each gathering is read from, `q` how many leaves each has,
 * `whole` once that is all of them; it holds for as long as the conversation has `n` messages.
 * @typedef {{ n: number, after: number[], q: number[], whole: boolean }} Count */
/** What the phone keeps of a volume. @typedef {{ set: number, counts: Record<string, Count>,
 *   stopped?: { id: string, q: number, i: number } | null }} Kept */

/** @typedef {ReturnType<typeof gather> & { more: boolean }} Gathering */
/** A volume that lies open: `before`, `after` the months on either side that have one; `held` its gatherings by
 * `<conversation>/<q>`; `as` the change its list was read after: with another heard since, it may name one that is gone.
 * @typedef {{ month: string, chapters: Chapter[], days: ReturnType<typeof calendarOf>, kept: Kept, open: boolean,
 *   before: string, after: string, held: Map<string, Gathering>, as: number }} Open */

/** Gatherings held at once: the one that is read, and those one comes from and goes to. */
const HELD = 4;
/** Between two conversations that are counted (ms). */
const REST = 260;
/** How often an open volume that has changed is asked for before it is shut. */
const TRIES = 3;

/** What a page of the past leaves out of today's: what could only be answered then.
 * @param {Item[]} items @returns {Item[]} */
export const bound = (items) =>
  items
    .filter((it) => it.kind !== 'thinking')
    .map((it) => {
      const {
        followups: _f,
        retryId: _r,
        undoId: _u,
        settings: _s,
        news: _n,
        state: _t,
        ...rest
      } = /** @type {any} */ (it);
      return rest;
    });

/** What is kept of a volume, for the conversations that are still in it: what was counted another way, or has changed or
 * gone since, is counted again. @param {Kept | null | undefined} was @param {Chapter[]} chapters @returns {Kept} */
export function keptOf(was, chapters) {
  const same = was?.set === SET;
  /** @type {Record<string, Count>} */
  const counts = {};
  for (const c of chapters) {
    const k = same ? was?.counts?.[c.id] : undefined;
    counts[c.id] = k?.n === c.n && k.after?.length ? k : { n: c.n, after: [0], q: [], whole: false };
  }
  const s = was?.stopped;
  return { set: SET, counts, stopped: s && counts[s.id] ? (same ? s : { ...s, q: 0, i: 0 }) : null };
}
const sum = (/** @type {number[]} */ l) => l.reduce((a, b) => a + b, 0);
/** The number of a leaf, counted from the first leaf of the first conversation, or 0 while one before it is not counted.
 * @param {Kept} kept @param {Chapter[]} chapters @param {string} id @param {number} [q] @param {number} [i] */
export function numberOf(kept, chapters, id, q = 0, i = 0) {
  let n = 0;
  for (const c of chapters) {
    const k = kept.counts[c.id];
    if (c.id === id) return k && k.q.length >= q ? n + sum(k.q.slice(0, q)) + i + 1 : 0;
    if (!k?.whole) return 0;
    n += sum(k.q);
  }
  return 0;
}
/** How many leaves a volume has, or 0 while they are not all counted. @param {Kept} kept @param {Chapter[]} chapters */
export const leavesIn = (kept, chapters) =>
  chapters.every((c) => kept.counts[c.id]?.whole) ? sum(chapters.map((c) => sum(kept.counts[c.id].q))) : 0;

/**
 * A volume as it stands on the shelf: `spine` what is written on its back, `leaves` how thick it is (`sure`: counted, else
 * guessed from its messages), `open` while its month is not over.
 * @typedef {{ month: string, year: number, n: number, name: string, spine: string, conversations: number, leaves: number,
 *   sure: boolean, open: boolean }} Volume
 */
/** @param {ThreadMonth} m @param {Kept | null | undefined} kept @param {string} today `YYYY-MM-DD` @returns {Volume} */
export function volumeOf(m, kept, today) {
  const { year, n, name } = nameOf(m.month);
  const known = kept?.set === SET ? Object.values(kept.counts) : [];
  const sure = known.length === m.conversations && known.every((k) => k.whole);
  return {
    month: m.month,
    year,
    n,
    name,
    spine: `${name} ${roman(year)}`,
    conversations: m.conversations,
    leaves: 3 + (sure ? sum(known.map((k) => sum(k.q))) : Math.max(m.conversations, Math.round(m.messages / 5))),
    sure,
    open: m.month === today.slice(0, 7),
  };
}

/**
 * Opens and turns the volumes.
 * @param {{ view: Pick<import('./bookview.js').BookView, 'lay' | 'touchLeaf'>,
 *   convos: Pick<typeof import('./months.js'), 'month' | 'months' | 'onward'> &
 *     Pick<typeof import('/th/convos/data.js'), 'thread'>,
 *   store: { get: (k: string) => Promise<any>, set: (k: string, v: any) => Promise<unknown> },
 *   items: (messages: any[]) => Item[], title: (t: Thread) => string, today: () => { id: string, day: string },
 *   say: (line: string) => void, came?: (items: Item[]) => void, on?: (label: string) => void, counted?: () => void,
 *   still?: () => boolean, ctx?: () => CanvasRenderingContext2D, rest?: (ms: number) => Promise<void> }} o `items`:
 *   messages as the page writes them; `today`: the conversation that is not over, and its day; `came`: items that are
 *   about to be painted (their photographs are fetched); `on`: another leaf is up, and what it is; `counted`: a volume's
 *   leaves are all counted; `still`: motion troubles one, and a leaf is there at once; `rest`: waits, for the test
 */
export function createBinder({
  view,
  convos,
  store,
  items,
  title,
  today,
  say,
  came = () => {},
  on = () => {},
  counted = () => {},
  still = () => false,
  ctx,
  rest,
}) {
  /** @type {Open | null} */
  let vol = null;
  /** @type {Place} */
  let at = { k: 'title' };
  /** The leaf on its way, and one more turn asked for meanwhile. */
  let busy = false;
  let again = 0;
  /** Who waits until nothing is on its way. @type {(() => void) | null} */
  let free = null;
  /** Goes up with every change that is heard of. */
  let news = 0;
  let renewing = false;
  /** Told apart by each time a volume was shut: what was on its way to the desk then is not laid there any more. */
  let shuts = 0;
  /** The last leaf of a conversation that was read here: there the silk goes. @type {Extract<Place, { k: 'leaf' }> | null} */
  let read = null;
  /** Deleted here, and still in the volume that lies open. @type {Set<string>} */
  const lost = new Set();
  const NONE = { word: '', index: -1 };
  let mark = NONE;
  let playing = '';
  /** @type {CanvasRenderingContext2D | null} */
  let measure = null;
  const pen = () => (measure ??= ctx?.() ?? /** @type {any} */ (document.createElement('canvas').getContext('2d')));
  const wait =
    rest ??
    ((ms) =>
      new Promise((r) =>
        setTimeout(
          () => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 900 }) : r()),
          ms,
        ),
      ));

  /** @param {Thread} t @returns {Chapter} */
  const chapterOf = (t) => ({
    id: t.id,
    day: t.day,
    title: title(t),
    named: Boolean(t.title),
    note: t.summary?.replace(/\s+/g, ' ').trim() ?? '',
    n: t.message_count,
  });
  /** Its calendar: this month's goes as far as yesterday. @param {string} month @param {Chapter[]} chapters */
  const daysOf = (month, chapters) => {
    const { day } = today();
    return calendarOf(month, chapters, month === day.slice(0, 7) ? dayBefore(day) : undefined);
  };
  const key = (/** @type {string} */ month) => `vol:${month}`;
  const save = () => {
    if (vol) store.set(key(vol.month), vol.kept).catch(() => {});
  };
  /** A volume's list as it is now, with what the phone keeps of it. Today's conversation is not in it yet, and none off
   * the record is. @param {string} month @param {Kept} [has] what is known of it already @returns {Promise<Open>} */
  async function volume(month, has) {
    const as = news;
    const [all, was, months] = await Promise.all([
      convos.month(month),
      has ?? store.get(key(month)).catch(() => null),
      convos.months().catch(() => []),
    ]);
    if (as !== news) return volume(month, has); // something changed while it was on its way
    const now = today();
    const chapters = all.filter((t) => t.id !== now.id && t.kind !== 'off_record').map(chapterOf);
    const list = months.map((m) => m.month).sort();
    return {
      month,
      chapters,
      days: daysOf(month, chapters),
      kept: keptOf(was, chapters),
      open: month === now.day.slice(0, 7),
      before: list.filter((m) => m < month).pop() ?? '',
      after: list.find((m) => m > month) ?? '',
      held: new Map(),
      as,
    };
  }
  /** The volume of a month: the one that lies open, unless something has changed since. @param {string} month */
  const taken = (month) =>
    vol?.month !== month ? volume(month) : vol.as === news ? Promise.resolve(vol) : volume(month, vol.kept);

  /** A gathering of a conversation, read and set, or null when it has no such one. @param {Chapter} c @param {number} q
   * @param {Pick<Open, 'kept' | 'held'>} v @param {boolean} [keep] false: only counted @returns {Promise<Gathering | null>} */
  async function gathering(c, q, { kept, held }, keep = true) {
    const name = `${c.id}/${q}`;
    const was = held.get(name);
    if (was) {
      if (keep) {
        held.delete(name);
        held.set(name, was); // the last one that is let go
      }
      return was;
    }
    const k = kept.counts[c.id];
    // each says where the next is read from
    if (k.after[q] === undefined && !(q > 0 && !k.whole && (await gathering(c, q - 1, { kept, held }, false))))
      return null;
    if (k.after[q] === undefined) return null;
    const p = await convos.onward(c.id, k.after[q]);
    if (q && !p.items.length) {
      Object.assign(k, { after: k.after.slice(0, q), q: k.q.slice(0, q), whole: true });
      return null;
    }
    const g = { ...gather(pen(), bound(items(p.items)), q === 0), more: p.after !== null };
    k.q[q] = g.leaves.length;
    if (p.after !== null) k.after[q + 1] = p.after;
    else k.whole = true;
    if (keep) {
      held.set(name, g);
      while (held.size > HELD) held.delete(/** @type {string} */ (held.keys().next().value));
    }
    return g;
  }
  /** A conversation's last leaf. @param {Chapter} c @param {Open} v @returns {Promise<Place>} */
  async function lastOf(c, v) {
    const k = v.kept.counts[c.id];
    let q = Math.max(0, k.q.length - 1);
    while (!k.whole && (await gathering(c, q + 1, v))) q++;
    const g = await gathering(c, q, v);
    return { k: 'leaf', c, q, i: (g?.leaves.length ?? 1) - 1 };
  }
  /** The leaf after one, or before it (null: there is none). @param {Place} p @param {number} way @returns {Promise<Place | null>} */
  async function beside(p, way) {
    const v = vol;
    if (!v) return null;
    const { chapters, days } = v;
    if (p.k === 'title') return way > 0 ? { k: 'days', i: 0 } : null;
    if (p.k === 'days') {
      if (way < 0) return p.i ? { k: 'days', i: p.i - 1 } : { k: 'title' };
      if (p.i + 1 < days.length) return { k: 'days', i: p.i + 1 };
      return chapters.length ? { k: 'leaf', c: chapters[0], q: 0, i: 0 } : { k: 'end' };
    }
    const lastDays = /** @type {Place} */ ({ k: 'days', i: days.length - 1 });
    if (p.k === 'end') return way > 0 ? null : chapters.length ? lastOf(chapters[chapters.length - 1], v) : lastDays;
    const g = await gathering(p.c, p.q, v);
    if (p.i + way >= 0 && p.i + way < (g?.leaves.length ?? 0)) return { ...p, i: p.i + way };
    if (way > 0 && g?.more && (await gathering(p.c, p.q + 1, v))) return { ...p, q: p.q + 1, i: 0 };
    if (way < 0 && p.q) return { ...p, q: p.q - 1, i: ((await gathering(p.c, p.q - 1, v))?.leaves.length ?? 1) - 1 };
    const n = chapters.findIndex((c) => c.id === p.c.id) + way;
    if (n < 0) return lastDays;
    if (n >= chapters.length) return { k: 'end' };
    return way > 0 ? { k: 'leaf', c: chapters[n], q: 0, i: 0 } : lastOf(chapters[n], v);
  }

  /** @param {Place} p what a screen reader is told of it */
  function label(p) {
    if (!vol) return '';
    const { name, year } = nameOf(vol.month);
    const book = `${name} ${year}`;
    if (p.k === 'title') return `The book of ${book}`;
    if (p.k === 'days') return `${book}, its days, ${p.i + 1} of ${vol.days.length}`;
    if (p.k === 'end') return `${book}, the last leaf`;
    const n = numberOf(vol.kept, vol.chapters, p.c.id, p.q, p.i);
    return `${p.c.title}, ${dateOf(p.c.day).getDate()} ${book}${n ? `, page ${n}` : ''}`;
  }
  /** @param {Place} p @returns {Promise<import('./bookview.js').Painter>} */
  async function painter(p) {
    const v = vol;
    if (!v) throw new Error('no volume');
    const s = v.kept.stopped;
    if (p.k === 'title')
      return {
        draw: (c) => {
          const chapter = s && v.chapters.find((x) => x.id === s.id);
          const stopped = chapter ? { day: chapter.day, folio: numberOf(v.kept, v.chapters, s.id, s.q, s.i) } : null;
          return { hits: drawTitle(c, { ...v, leaves: leavesIn(v.kept, v.chapters), stopped }) };
        },
      };
    if (p.k === 'days')
      return {
        draw: (c) => ({
          hits: drawDays(c, {
            month: v.month,
            rows: v.days[p.i],
            i: p.i,
            folioOf: (x) => numberOf(v.kept, v.chapters, x.id),
            stopped: s?.id,
          }),
        }),
      };
    if (p.k === 'end') return { draw: (c) => ({ hits: drawEnd(c, v) }) };
    const g = await gathering(p.c, p.q, v);
    if (!g) throw new Error('no such leaf');
    const i = Math.min(p.i, g.leaves.length - 1);
    came(g.items);
    return {
      photos: g.lay.at.some((e) => e.att?.boxes.some((b) => b.kind === 'photo')),
      draw: (c, photos, a, b) =>
        drawLeaf(
          c,
          {
            chapter: p.c,
            g,
            i,
            first: !p.q && !i,
            last: !g.more && i === g.leaves.length - 1,
            folio: numberOf(v.kept, v.chapters, p.c.id, p.q, i),
            stopped: s?.id === p.c.id && s.q === p.q && s.i === i,
            find: mark.word,
            findIndex: mark.index,
            playingPick: playing,
            part: [a, b],
          },
          photos,
        ),
    };
  }
  /** Lays a leaf, unless the volume was shut meanwhile. @param {Place} to @param {-1 | 0 | 1} way */
  async function lay(to, way) {
    const mine = shuts;
    const p = await painter(to);
    if (mine !== shuts) return false;
    at = to;
    if (to.k === 'leaf') read = to;
    on(label(to));
    await view.lay(p, still() ? 0 : way);
    return true;
  }
  /** Brings a volume to the desk, open at a leaf, in place of the one that lies there.
   * @param {Open} v @param {Place} to @param {-1 | 1} way @param {{ word: string, index: number }} [found] */
  async function bring(v, to, way, found = NONE) {
    const was = vol;
    const last = read;
    if (was && was.month !== v.month) ribbon();
    vol = v;
    mark = found;
    if (read && !v.kept.counts[read.c.id]) read = null;
    try {
      if (!(await lay(to, way))) return;
    } catch (e) {
      if (vol === v) {
        vol = was;
        read = last;
      }
      throw e;
    }
    if (was !== v) void count();
  }
  /** What was on its way is there. Resolves to true when a volume that has changed goes before the next leaf. */
  function rested() {
    busy = false;
    const f = free;
    free = null;
    f?.();
    return Boolean(f) || Boolean(vol && vol.as !== news);
  }
  /** One thing at a time; what cannot be read says so. @param {() => Promise<unknown>} f @returns {Promise<boolean>} */
  async function alone(f) {
    if (busy) return false;
    busy = true;
    try {
      await f();
      return true;
    } catch {
      say(
        navigator.onLine ? "Couldn't read that leaf. Try again." : "You're offline. This leaf shows once you're back.",
      );
      return false;
    } finally {
      const way = again;
      again = 0;
      if (rested()) void renew();
      else if (way) void turn(way);
    }
  }
  /** One leaf on (1), or back (-1): from the title leaf back to the past days. @param {number} way */
  function turn(way) {
    if (busy) {
      again = way; // a swipe while a leaf goes over is one more
      return;
    }
    if (!vol) return;
    if (way < 0 && at.k === 'title') return void close();
    void alone(async () => {
      const to = await beside(at, way);
      if (!to) return;
      mark = NONE;
      if (!(await lay(to, way > 0 ? 1 : -1))) return;
      // the next is read while this one is
      void beside(to, way).catch(() => {});
    });
  }
  /** The silk goes where one read last, and what was counted is kept. */
  function ribbon() {
    if (!vol) return;
    if (read) vol.kept.stopped = { id: read.c.id, q: read.q, i: read.i };
    save();
  }
  /** Shuts the volume: the past days lie there again. @param {boolean} [now] at once, one has left */
  function close(now = false) {
    shuts++;
    if (!vol) return;
    ribbon();
    vol = read = null;
    lost.clear();
    mark = NONE;
    again = 0;
    on('');
    if (now) return void view.lay(null, 0);
    busy = true;
    void view.lay(null, still() ? 0 : -1).then(rested);
  }
  /** Something has changed: the open volume is bound again as it is now, its list read until nothing changed meanwhile.
   * One that cannot be had is shut, rather than shown with what may be gone. */
  async function renew() {
    if (renewing) return;
    renewing = true;
    try {
      for (let tries = 0; vol && vol.as !== news; ) {
        const v = vol;
        if (lost.size) {
          // one deleted here goes at once, before the list can say so
          while (busy) await new Promise((f) => (free = () => f(null)));
          if (vol !== v) continue;
          const chapters = v.chapters.filter((c) => !lost.has(c.id));
          lost.clear();
          await bind(v, { ...v, chapters, days: daysOf(v.month, chapters), kept: keptOf(v.kept, chapters), held: new Map() });
          continue;
        }
        const now = await volume(v.month, v.kept).catch(() => null);
        while (busy) await new Promise((f) => (free = () => f(null)));
        if (vol !== v || (now && now.as !== news)) continue;
        if (now) {
          lost.clear(); // (the list knows)
          await bind(v, now);
        } else if (++tries < TRIES) await wait(REST * 8);
        else {
          say(
            navigator.onLine
              ? "Couldn't read this book again. Open it once more."
              : 'This book opens again once you’re online.',
          );
          close();
        }
      }
    } finally {
      renewing = false;
    }
  }
  /** The volume as it is now, in place of the one that lay there. @param {Open} v @param {Open} now */
  async function bind(v, now) {
    if (JSON.stringify(now.chapters) === JSON.stringify(v.chapters)) {
      v.as = now.as;
      return;
    }
    // what is held of those that are as they were; of one that is gone, or was added to, nothing
    for (const c of now.chapters)
      if (v.chapters.some((x) => x.id === c.id && x.n === c.n))
        for (const [name, g] of v.held) if (name.startsWith(`${c.id}/`)) now.held.set(name, g);
    if (read && !now.kept.counts[read.c.id]) read = null; // the silk of one that is gone goes too
    vol = now;
    save();
    const here = at;
    const c = here.k === 'leaf' ? now.chapters.find((x) => x.id === here.c.id) : null;
    /** @type {Place} */
    let to = here;
    if (here.k === 'leaf') to = c ? { ...here, c } : { k: 'days', i: 0 };
    if (here.k === 'days') to = { k: 'days', i: Math.min(here.i, now.days.length - 1) };
    await alone(() => lay(to, 0));
    void count();
  }

  /** Counts the leaves that are not counted yet, from the first conversation on: one at a time, nothing of them kept,
   * and only while the volume lies open. */
  async function count() {
    const v = vol;
    if (!v) return;
    let shown = Date.now();
    let more = false;
    const show = () => {
      if (at.k === 'title' && !leavesIn(v.kept, v.chapters)) return;
      shown = Date.now();
      more = false;
      if (busy) return;
      view.touchLeaf();
      on(label(at)); // it may have its number now
    };
    for (const c of v.chapters) {
      const k = v.kept.counts[c.id];
      while (!k.whole) {
        const later = busy || document.hidden || !navigator.onLine; // (it waits for what one does, and for the network)
        await wait(later ? REST * 8 : REST);
        if (vol !== v) return;
        if (later) continue;
        const had = k.q.length;
        try {
          if (!(await gathering(c, had, v, false)) && !k.whole) return;
        } catch {
          return; // counted the next time it is opened
        }
        more = true;
        if (vol !== v) return;
      }
      if (more && Date.now() - shown > 1500) show();
    }
    if (more) show();
    save();
    counted();
  }

  return {
    /** The month whose volume lies open, or ''. */
    get month() {
      return vol?.month ?? '';
    },
    /** The conversation one reads in it, or ''. */
    get id() {
      return vol && at.k === 'leaf' ? at.c.id : '';
    },
    get place() {
      return at;
    },
    /** What is written on the leaf that is up, as far as it is held. @returns {Item[]} */
    get items() {
      return (vol && at.k === 'leaf' && vol.held.get(`${at.c.id}/${at.q}`)?.items) || [];
    },
    /** Takes a month's volume down, at its title leaf. @param {string} month */
    open: (month) =>
      alone(async () => {
        const mine = shuts;
        const v = await taken(month);
        if (mine === shuts) await bring(v, { k: 'title' }, vol && vol.month > month ? -1 : 1);
      }),
    /** Opens the volume a conversation is bound in, at its first leaf or where a message stands (`word` marked there).
     * Resolves to false when it is in none (off the record, or gone), so that another page can show it.
     * @param {string} id @param {string} [focus] @param {string} [word] @returns {Promise<boolean>} */
    async openAt(id, focus = '', word = '') {
      let there = true;
      const mine = shuts;
      const did = await alone(async () => {
        const t = await convos.thread(id);
        there = t.kind !== 'off_record';
        if (!there) return;
        for (;;) {
          const v = await taken(t.day.slice(0, 7)).catch((e) => {
            if (e?.code !== 'no_months') throw e;
            return null; // (the Worker knows of no months: rolled back)
          });
          const c = v?.chapters.find((x) => x.id === id);
          there = Boolean(c);
          if (!v || !c) return;
          /** @type {Place} */
          let to = { k: 'leaf', c, q: 0, i: 0 };
          let index = -1;
          for (let q = 0; focus; q++) {
            const g = await gathering(c, q, v);
            if (!g) break;
            index = g.items.findIndex((it) => 'id' in it && it.id === focus);
            if (index >= 0) to = { k: 'leaf', c, q, i: leafAt(g, index, word) };
            if (index >= 0 || !g.more) break;
          }
          if (mine !== shuts) return;
          if (v.as === news) return bring(v, to, 1, index < 0 ? NONE : { word, index });
        }
      });
      return !did || there;
    },
    /** Goes to a leaf of the volume that is open. @param {{ k: string, i?: number, id?: string }} to */
    go(to) {
      const v = vol;
      if (!v) return;
      const s = v.kept.stopped;
      const id = to.k === 'stopped' ? s?.id : to.id;
      const c = v.chapters.find((x) => x.id === id);
      /** @type {Place | null} */
      const p =
        to.k === 'days'
          ? { k: 'days', i: Math.min(to.i ?? 0, v.days.length - 1) }
          : !c
            ? null
            : to.k === 'stopped' && s
              ? { k: 'leaf', c, q: s.q, i: s.i }
              : { k: 'leaf', c, q: 0, i: 0 };
      mark = NONE;
      if (p) void alone(() => lay(p, p.k === 'days' && at.k === 'leaf' ? -1 : 1));
    },
    turn,
    close,
    /** What was found is no longer marked. */
    unmark() {
      if (!mark.word) return;
      mark = NONE;
      view.touchLeaf();
    },
    /** A preview plays, or none ('' ). @param {string} id */
    plays(id) {
      playing = id;
      view.touchLeaf();
    },
    /** Something in the conversations changed (one deleted, named, given back): the volume is bound again as it is now, and
     * one that is on its way is read again. @param {string} [gone] the one deleted on this phone */
    changed(gone) {
      news++;
      if (gone && vol?.chapters.some((c) => c.id === gone)) lost.add(gone);
      return renew();
    },
    /** The volumes for the shelf, newest first. @returns {Promise<Volume[]>} */
    async volumes() {
      const months = await convos.months();
      const day = today().day;
      return Promise.all(months.map(async (m) => volumeOf(m, await store.get(key(m.month)).catch(() => null), day)));
    },
  };
}
/** @typedef {ReturnType<typeof createBinder>} Binder */

/** @param {string} day `YYYY-MM-DD` */
function dayBefore(day) {
  const d = dateOf(day);
  d.setDate(d.getDate() - 1);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
