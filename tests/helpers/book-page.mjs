// The book's pages without a browser (tests/worlds-*.test.mjs): a canvas that only remembers the words written on it, and a
// room that remembers what was last put on each strip and which strips a page shows. Not a test itself.
import { createBookView } from '../../frontend/worlds/bookview.js';

/** A page to draw on that only remembers the words. */
export const paper = () => {
  /** @type {string[]} */
  const words = [];
  const ctx = new Proxy(/** @type {any} */ ({}), {
    get: (o, k) => {
      if (k in o) return o[k];
      if (k === 'fillText') return (/** @type {string} */ t) => words.push(t);
      if (k === 'measureText') return (/** @type {string} */ t) => ({ width: t.length * 15 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => {};
    },
    set: (o, k, v) => Reflect.set(o, k, v),
  });
  return { ctx, words };
};

/** What a roll (pages.js) says and lets one touch between two places in it. @param {any} roll */
export const read = (roll, a = 0, b = 1790) => {
  const p = paper();
  const { hits, wants } = roll.draw(p.ctx, null, a, b);
  return { hits, wants, words: p.words.join(' ') };
};

/** The book's pages over a room that only remembers. Its clock goes when `run` lets frames go by.
 * @param {{ load: (font: string) => Promise<object[]> }} [fonts] the browser's faces: all here, if left out */
export function room(fonts = { load: async () => [{}] }) {
  /** @type {(() => void)[]} */
  let frames = [];
  let clock = 1000;
  globalThis.requestAnimationFrame = /** @type {any} */ ((/** @type {(t: number) => void} */ f) => frames.push(() => f(clock)));
  globalThis.cancelAnimationFrame = (/** @type {number} */ n) => {
    if (n) frames[n - 1] = () => {};
  };
  Object.assign(globalThis.document, {
    fonts,
    createElement: () => {
      const p = paper();
      p.ctx.clearRect = () => {
        p.words.length = 0;
      };
      p.ctx.drawImage = () => {};
      const canvas = { width: 0, height: 0, getContext: () => p.ctx, page: p };
      p.ctx.canvas = canvas;
      return canvas;
    },
  });
  globalThis.addEventListener ??= /** @type {any} */ (() => {});
  globalThis.removeEventListener ??= /** @type {any} */ (() => {});
  const now = performance.now;
  performance.now = () => clock;
  /** @type {{ sheet: any, t: number }} */
  const leaf = { sheet: null, t: -1 };
  /** @type {any[]} */
  const added = [];
  /** Every writing of a strip so far: what it said. @type {string[]} */
  const wrote = [];
  /** Strips' memory held. */
  const held = new Set();
  const surfaces = {
    strip: () => {
      const t = { words: '' };
      held.add(t);
      return t;
    },
    fill: (/** @type {any} */ t, /** @type {any} */ c) => {
      if (!held.has(t)) throw new Error('written on a strip that was let go');
      t.words = c.page.words.join(' ');
      wrote.push(t.words);
    },
    drop: (/** @type {any} */ t) => held.delete(t),
    add: () => {
      const s = { sheet: null, show: true };
      added.push(s);
      return s;
    },
    setLeaf: (/** @type {any} */ sheet, /** @type {number} */ t) => Object.assign(leaf, { sheet, t }),
  };
  const def = { pos: [], uv: [], idx: [] };
  const space = { surfaces, changed() {}, toScreen: () => [0, 0], look: { live: { pageL: def, pageR: def } } };
  const view = createBookView({ space: /** @type {any} */ (space), date: () => new Date(2026, 11, 20) });
  /** What a sheet of strips says, from its head down. @param {any} sheet */
  const said = (sheet) =>
    [...(sheet?.strips ?? [])]
      .sort((a, b) => a.box[1] - b.box[1])
      .map((s) => {
        if (!held.has(s.tex)) throw new Error('a strip that was let go is shown');
        return s.tex.words;
      })
      .filter(Boolean)
      .join(' ');
  /** Frames go by, `step` ms apart. */
  const run = async (/** @type {number} */ ms, step = 50) => {
    for (const end = clock + ms; clock < end; ) {
      clock += step;
      const f = frames;
      frames = [];
      for (const g of f) g();
      await Promise.resolve();
    }
    await new Promise((r) => setImmediate(r));
  };
  return {
    view,
    leaf,
    run,
    wrote,
    held,
    said,
    now: () => clock,
    /** What is shown on the right-hand page. */
    shown: () => added[1].sheet,
    lies: () => said(added[1].sheet),
    /** Whether a frame is asked for. */
    get busy() {
      return frames.length > 0;
    },
    end: () => {
      performance.now = now;
    },
  };
}
