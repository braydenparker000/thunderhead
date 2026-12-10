// @ts-check
// The decoder's thread (engine/decode-worker.js), shared by all that need it: the session opens a photo on it, an
// export has its JPEG bands encoded on it, a stack reads its frames with it (stack.js). One thread, one copy of the
// decoder in memory. Every request carries a tag of its own and hears only the answers that carry it.
// Requests are held here until the thread says it is up, and a photo's open until no other open is in hand on it:
// flipping through the Library asks for many, and only the newest is decoded (the ones it passed over hear
// `superseded`). A thread that stops answering for a minute (a trap on one of its pool's threads leaves it blocked
// for ever) is let go, its requests told; a thread that has worked is let go once it has rested two seconds, or
// the page has been hidden a while, so the WebAssembly's high-water mark (some 170 MB) is not held for the page's life.

/** How long a thread may go without a word while it has work (ms); how long one that has worked is kept resting;
 * how long a thread stays warm between export JPEG bands so slow neural blocks don't respawn the Rayon pool;
 * how long the page is hidden before a resting thread goes. (Tests make them short.) */
export const limits = { watch: 60_000, idle: 2_000, jpegIdle: 15_000, away: 30_000 };
/** @typedef {{ tag: string, msg: Record<string, any>, give: Transferable[], hear: (answer: any) => boolean, kind: string }} Ask */
/** @typedef {{ w: Worker, up: boolean, posted: Map<string, Ask>, opens: number, used: boolean, lastJpeg: boolean, spent: boolean, dog: number, rest: number }} Thread */
let now = /** @type {Thread | null} */ (null), asked = 0, one = false;
const held = /** @type {Ask[]} */ ([]);   // not yet given to a thread
const STOPPED = 'The decoder stopped. Try again.', SILENT = 'The decoder stopped answering. Try again.';

/** Asks the decoder. `hear` is given each answer to this request, and says true once it has heard the last. A request
 * of `kind` 'open' (a photo to open) passes over one of its kind still waiting here: that one hears `{ error, superseded: true }`.
 * @param {Record<string, any>} msg @param {Transferable[]} give @param {(answer: any) => boolean} hear @param {string} [kind] */
export function ask(msg, give, hear, kind = '') {
  const tag = `q${++asked}`;
  if (kind === 'open') for (const a of held.filter((x) => x.kind === 'open')) { held.splice(held.indexOf(a), 1); a.hear({ error: 'Another photo was opened.', superseded: true, tag: a.tag }); }
  held.push({ tag, msg, give, hear, kind });
  pump();
}
/** Gives the held requests to the thread, starting one where there is none: each once it is up, an open once no other open is in hand. */
function pump() {
  if (!held.length) return;
  warm();
  const t = /** @type {Thread} */ (now);
  clearTimeout(t.rest);
  if (t.up) for (const a of [...held]) {
    if (a.kind === 'open' && t.opens) continue;
    held.splice(held.indexOf(a), 1);
    t.posted.set(a.tag, a); t.used = true; t.lastJpeg = 'jpeg' in a.msg; if (a.kind === 'open') t.opens++;
    t.w.postMessage({ ...a.msg, tag: a.tag }, a.give);
  }
  watch(t);
}
/** The watchdog: armed while the thread has work (or work waits for it to come up), and set again by each word from it. @param {Thread} t */
function watch(t) {
  clearTimeout(t.dog);
  if (t.posted.size || (!t.up && held.length && now === t)) t.dog = setTimeout(() => { console.warn('decoder: no answer, let go'); kill(t, SILENT); }, limits.watch);
}
/** Lets a thread go; what it had in hand is told `why` (and, when it never came up, what waits here too, so a
 * thread that cannot start is not started again and again; not when it asked to be started again). @param {Thread} t @param {string} why @param {boolean} [again] */
function kill(t, why, again = false) {
  clearTimeout(t.dog); clearTimeout(t.rest); t.w.terminate();
  const fresh = now === t; if (fresh) now = null;
  const told = [...t.posted.values(), ...(fresh && !t.up && !again ? held.splice(0) : [])]; t.posted.clear(); t.opens = 0;
  for (const a of told) a.hear({ error: why, tag: a.tag });
  pump();
}
/** A request answered in full. @param {Thread} t @param {Ask} a @param {boolean} bad */
function done(t, a, bad) {
  t.posted.delete(a.tag); if (a.kind === 'open') t.opens--;
  // a decode that failed inside the thread (a trap in its WebAssembly: out of memory, a file it chokes on) may have left it
  // holding what it had: the next photo goes to a new thread, and this one is let go once what else it is doing is done (AUDIT.md 2.1)
  if (bad && now === t) { now = null; t.spent = true; }
  if (!t.posted.size) { if (t.spent) { clearTimeout(t.dog); t.w.terminate(); } else if (t.used) rest(t, t.lastJpeg ? limits.jpegIdle : limits.idle); }
  watch(t); pump();
}
/** A thread that has worked goes once it has rested `ms` with nothing in hand; it is started again when next asked. @param {Thread} t @param {number} ms */
function rest(t, ms) {
  clearTimeout(t.rest);
  t.rest = setTimeout(() => { if (now === t && !t.posted.size && !held.length) { clearTimeout(t.dog); t.w.terminate(); now = null; } }, ms);
}
/** Starts the decoder before a photo asks for it: its code, its WebAssembly and its threads take a while the
 * first time, and the Library is on screen meanwhile. */
export const warm = () => {
  if (now) return;
  // a thread whose pool did not start (engine/decode-worker.js) asks to be started again as one thread: its
  // half-started pool goes with it, and every thread after it is a one-thread one
  const w = new Worker(new URL('/lab/engine/decode-worker.js', import.meta.url), { type: 'module', name: one ? 'one-thread' : 'decoder' });
  const t = now = /** @type {Thread} */ ({ w, up: false, posted: new Map(), opens: 0, used: false, lastJpeg: false, spent: false, dog: 0, rest: 0 });
  w.addEventListener('message', (m) => {
    const d = m.data || {};
    watch(t);
    if (d.restart) { one = true; kill(t, STOPPED, true); return; }   // (nothing is in hand on it yet: requests wait for `up`)
    if ('up' in d) { if (!d.up) { kill(t, d.error || STOPPED); return; } t.up = true; pump(); return; }
    const a = t.posted.get(d.tag);
    if (a && a.hear(d)) done(t, a, !!d.error && !('jpeg' in a.msg));
  });
  // The thread itself fell over (out of memory on a large RAF, most likely): what it had in hand is told, where it
  // would wait for ever, and the next request starts a new thread.
  w.addEventListener('error', (e) => { console.warn('decoder stopped', e.message); kill(t, STOPPED); });
  watch(t);
};
// A page hidden a while: a thread with nothing in hand goes (a phone takes memory back from a tab it does not show).
// (one that has worked goes sooner anyway: `done`)
globalThis.document?.addEventListener('visibilitychange', () => {
  if (!now || now.used) return;
  if (document.visibilityState === 'hidden') rest(now, limits.away); else clearTimeout(now.rest);
});
/** One band of an export's JPEG, encoded on the decoder's thread (the engine's files.js asks).
 * @param {Uint8Array} rgb @param {number} w @param {number} h @param {number} quality @param {boolean} fine @returns {Promise<Uint8Array>} */
export const jpegBand = (rgb, w, h, quality, fine) => new Promise((res, rej) => ask({ jpeg: [rgb, w, h, quality, fine] }, [rgb.buffer], (d) => { if (d.jpeg) res(d.jpeg); else rej(new Error(d.error)); return true; }));
/** A RAF decoded whole: what the camera's settings line says, its parsed Fujifilm recipe, the editing copy, and the
 * sensor's own pixels (null for a sensor full size is not offered for).
 * @param {ArrayBuffer} buf the RAF; it is given away
 * @returns {Promise<{ meta: any, width: number, height: number, proxy: Uint16Array, mosaic: Uint16Array | null, dr: number, dr0?: number, settings: string, fuji: any }>} */
export const frame = (buf) => new Promise((res, rej) => {
  let got = /** @type {any} */ (null), dr = 100, dr0 = /** @type {number | undefined} */ (undefined), settings = '', fuji = /** @type {any} */ (null);
  ask({ buf, full: true }, [buf], (d) => {
    if (d.error) { rej(new Error(d.error)); return true; }
    if (d.preview) { dr = d.dr || 100; dr0 = d.dr0; settings = d.settings || ''; fuji = d.fuji || null; return false; }
    if (d.mosaic) { res({ ...got, mosaic: d.mosaic, dr, dr0, settings, fuji }); return true; }
    got = d;
    if (d.meta.cfaWidth !== 6) { res({ ...got, mosaic: null, dr, dr0, settings, fuji }); return true; }
    return false;
  });
});
/** Progressive RAF decode: resolves as soon as the one-third linear editing copy and metadata arrive, carrying a
 * `mosaicPromise` that resolves when the full 40 MP sensor mosaic follows on the same decode job (no double decode).
 * @param {ArrayBuffer} buf the RAF; it is given away
 * @returns {Promise<{ meta: any, width: number, height: number, proxy: Uint16Array, mosaic: Uint16Array | null, mosaicPromise?: Promise<Uint16Array | null>, dr: number, dr0?: number, settings: string, fuji: any }>} */
export const frameProgressive = (buf) => new Promise((res, rej) => {
  let settled = false, dr = 100, dr0 = /** @type {number | undefined} */ (undefined), settings = '', fuji = /** @type {any} */ (null);
  let resMos = /** @type {(m: Uint16Array | null) => void} */ (() => {}), rejMos = /** @type {(e: Error) => void} */ (() => {});
  const mosaicPromise = new Promise((r, j) => { resMos = r; rejMos = j; });
  ask({ buf, full: true }, [buf], (d) => {
    if (d.error) {
      const err = new Error(d.error);
      if (!settled) { settled = true; rej(err); resMos(null); } else rejMos(err);
      return true;
    }
    if (d.preview) { dr = d.dr || 100; dr0 = d.dr0; settings = d.settings || ''; fuji = d.fuji || null; return false; }
    if (d.mosaic) { resMos(d.mosaic); return true; }
    const xtrans = d.meta?.cfaWidth === 6;
    if (!xtrans) resMos(null);
    if (!settled) {
      settled = true;
      res({ ...d, mosaic: null, mosaicPromise: xtrans ? mosaicPromise : undefined, dr, dr0, settings, fuji });
    }
    return !xtrans;
  }, 'open');
});
/** A stacked/burst-fused `.stk` sensor file decoded whole on the shared decoder thread for the render graph.
 * @param {ArrayBuffer | Blob} stack the `.stk` bytes (ArrayBuffer is transferred zero-copy)
 * @returns {Promise<{ meta: any, width: number, height: number, proxy: Uint16Array, mosaic: Uint16Array | null, dr: number, settings: string, fuji: any }>} */
export const stackFrame = (stack) => new Promise((res, rej) => {
  let got = /** @type {any} */ (null), dr = 100, settings = '', fuji = /** @type {any} */ (null);
  ask({ stack, full: true }, stack instanceof ArrayBuffer ? [stack] : [], (d) => {
    if (d.error) { rej(new Error(d.error)); return true; }
    if (d.preview) { dr = d.dr || 100; settings = d.settings || ''; fuji = d.fuji || null; return false; }
    if (d.mosaic) { res({ ...got, mosaic: d.mosaic, dr, settings, fuji }); return true; }
    got = d;
    if (d.meta.cfaWidth !== 6) { res({ ...got, mosaic: null, dr, settings, fuji }); return true; }
    return false;
  });
});
/** A finished RGB picture (JPEG/PNG) decoded on the shared decoder thread for the render graph (`picture.js still()`).
 * @param {Blob | ArrayBuffer} blob
 * @returns {Promise<{ meta: any, width: number, height: number, proxy: Uint16Array, mosaic: null, picture: ImageBitmap, dr: number, settings: string, fuji: null }>} */
export const pictureFrame = (blob) => new Promise((res, rej) => {
  const file = blob instanceof Blob ? blob : new Blob([blob]);
  ask({ picture: file }, [], (d) => {
    if (d.error) { rej(new Error(d.error)); return true; }
    res({ ...d, mosaic: null, dr: 100, settings: '', fuji: null });
    return true;
  }, 'open');
});
