// @ts-check
// What the sealed letter on the desk goes by: the last answer written on today's page, and the last one read there. The
// phone keeps when that was (never a word of it), so an answer that came while home was closed is a letter too.

/** Cleared at sign-out with every `th.p.` key (th/session.js). */
const READ = 'th.p.read';

/** An answer may be dated so far ahead of this phone's clock (the Worker's goes by the right time). */
const AHEAD = 600_000;

/** When the answer that waits to be read was written, or 0: none is there, or one has written since.
 * @param {{ author: string, kind?: string, created_at: number }[]} shown today's page, oldest first */
export function answerIn(shown) {
  const m = shown.findLast((x) => x.author === 'owner' || ((x.author === 'mind' || x.author === 'muse') && x.kind !== 'progress'));
  return m && m.author !== 'owner' ? m.created_at : 0;
}

/** What has been read, kept over a closed home. The first time all that is there counts as read.
 * @param {Pick<Storage, 'getItem' | 'setItem'>} [store] @param {number} [now] */
export function lastRead(store = localStorage, now = Date.now()) {
  let at = now;
  const keep = () => {
    try {
      store.setItem(READ, String(at));
    } catch {}
  };
  try {
    const was = Number(store.getItem(READ)) || now;
    // (a phone whose clock was ahead once would hide every letter until then)
    at = was > now + AHEAD ? now : was;
  } catch {}
  if (at === now) keep();
  return {
    get at() {
      return at;
    },
    /** One has read as far as an answer written then. @param {number} ms */
    read(ms) {
      if (ms <= at) return;
      at = ms;
      keep();
    },
  };
}
