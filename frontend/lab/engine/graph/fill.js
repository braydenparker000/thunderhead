// @ts-check
// The network over the whole photo, once, behind everything else (docs/design/EDITOR-ARCHITECTURE.md §1.4; the owner,
// 2026-12-11: "Anvil once per photo in the background, visible area first, tiles saved to disk; zoom and export read
// those tiles"). Once a photo's picture is up, its blocks are made from the middle of the view outward, each kept on
// the phone as it is done (nodes/block-store.js), so a zoom to 100 %, a pan and the export read them back instead of
// waiting for the network. Nothing is shown and nothing of the view's is touched: a block is made into scratch and let
// go; what stays is the kept file (and the few blocks the scene holds in memory). Until now the network ran only for
// what a 100 % view showed, and for the rest only when the export asked.
//
// One block at a time, at the lowest priority: the scheduler runs its slices behind the editor's own frames and holds
// them while a finger is down, and the network's pacing gives way to anything that waits (net-pace.js). The network is
// one job at a time (its working set is reserved once, budget.js), so whoever needs it now (a 100 % view's own blocks,
// an export) holds the pass off first (`holdFill`, which resolves once the block being made has let go) and lets it
// carry on after. It stops with the photo, rests while the page is hidden, and after a reset it waits as the network
// does (scene.js `blocksToMake`: none while it goes gentler). What a block depends on is the photo and what the
// network is told (its strength, XD, retouch spots), never Light or Color: those edits do not make it again.
import { Pins } from './cache.js';
import { allNodes } from './node.js';

/** After a view settles, or the last hold is let go, the pass begins (again) this long after; and after it found no
 * room, or the network would not start, it asks again this long after. */
const AFTER_MS = 1200, AGAIN_MS = 20_000;
/** At most this long is waited for a block being made to let go, when the pass is held off. */
const LET_GO_MS = 3000;

/** @typedef {import('./grid.js').Rect} Rect
 * @typedef {{ id: string, current: (tier?: string) => Promise<{ eng: any, ev: any }>, ctxOf: (req: any) => import('./node.js').Ctx, ticketOf: (req: any) => import('./schedule.js').Ticket, cancel: (owner: string, below: number) => void, landed?: () => void }} Host   what a photo gives its pass (index.js); `landed`: told as each block of the small picture lands */

const all = /** @type {Set<ReturnType<typeof filler>>} */ (new Set());
const hiddenNow = () => !!(/** @type {any} */ (globalThis).document?.hidden);
/** The service that says which blocks are still to be made (nodes/scene.js `blocksToMake`); none registered: no pass. */
const blocksOf = () => /** @type {any} */ (allNodes().find((d) => /** @type {any} */ (d.services)?.blocks))?.services.blocks;
/** The service that says which blocks of the small picture are still to be made (nodes/small.js `smallToMake`): the
 * copy every zoom below 100 % is drawn from, made by the network too, six blocks before the sensor's fifty-four. */
const smallOf = () => /** @type {any} */ (allNodes().find((d) => /** @type {any} */ (d.services)?.small))?.services.small;

/** Holds every photo's pass off, for whoever needs the network now; resolves, once what was being made has let go,
 * to the way to let them carry on. */
export async function holdFill() {
  const frees = await Promise.all([...all].map((f) => f.hold()));
  return () => { for (const f of frees) f(); };
}
/** Stops every pass and resolves once each has let go (the page is hidden: index.js then gives the memory back); they
 * begin again when the page is seen. */
export async function restFill() { await Promise.all([...all].map((f) => f.rest())); }
/** @type {any} */ (globalThis).document?.addEventListener?.('visibilitychange', () => { if (!hiddenNow()) for (const f of all) f.wake(); });

/** A photo's pass. @param {Host} host */
export function filler(host) {
  const owner = `fill:${host.id}`;
  let gen = 0, holds = 0, closed = false, fails = 0, timer = /** @type {any} */ (0), again = false;
  let want = /** @type {{ edit: any, at: Rect | null } | null} */ (null);
  let running = /** @type {{ p: Promise<void>, key: string, edit: any } | null} */ (null);
  let made = 0, left = 0;   // blocks made by this pass, and still to be made when it last looked (tests, the reports)
  let small = 0;            // blocks of the small picture made by this pass
  let later = false;        // the small picture could not be made in this pass: asked again in a while
  const arm = (/** @type {number} */ ms) => { clearTimeout(timer); timer = setTimeout(begin, ms); timer?.unref?.(); };
  const stop = () => { gen++; host.cancel(owner, gen); };
  const ctxFor = (/** @type {any} */ edit) => host.ctxOf({ edit, region: 'all', level: 0, tier: 'best', purpose: 'prefetch' });

  /** @param {number} g @param {{ edit: any, at: Rect | null }} w @param {{ key: string }} cur */
  async function pass(g, w, cur) {
    // the small picture first: what the owner looks at between zooms, and a ninth of the work
    const sm = smallOf();
    if (sm) {
      const { eng, ev } = await host.current('best'), ctx1 = host.ctxOf({ edit: w.edit, region: 'all', level: 1, tier: 'best', purpose: 'prefetch' });
      const s = await sm(ctx1);
      if (g !== gen) return;
      if (s.blocks.length) {
        const ticket = host.ticketOf({ purpose: 'prefetch', owner, generation: g }), plan = ev.planOf(s.node, 1, ctx1, new Map());
        try {
          for (const b of s.blocks) {
            if (g !== gen || hiddenNow()) return;
            const pins = new Pins();
            try {
              const out = { store: eng.arena.get(64 * 1024, pins), offset: 0, rect: b, stride: b.w, words: plan.words };   // (nothing is written to it: the block lands in the copy itself)
              await ev.compute(plan, b, out, { ticket, draft: false, fresh: false, done: 0, of: 1 });
            } finally { pins.release(); }
            small++;
            try { host.landed?.(); } catch (e) { console.error(e); }
          }
        } catch (e) {
          // no room now, or the network would not start on the copy: the sensor's blocks are not held up by it, and the
          // small picture is asked for again by the next pass (a held-off pass, a closed photo, a reset: as below)
          const name = /** @type {any} */ (e)?.name;
          if (name !== 'NoRoom' && name !== 'Degrade') throw e;
          later = true;
        }
        if (g !== gen) return;
      }
    }
    const svc = blocksOf();
    if (!svc) return;
    const { eng, ev } = await host.current('best'), ctx = ctxFor(w.edit);
    const { node, key, blocks } = await svc(ctx, w.at);
    cur.key = key; left = blocks.length;
    if (g !== gen || !blocks.length) return;
    const ticket = host.ticketOf({ purpose: 'prefetch', owner, generation: g }), plan = ev.planOf(node, 0, ctx, new Map());
    for (const b of blocks) {
      if (g !== gen || hiddenNow()) return;
      const pins = new Pins();
      try {
        const out = { store: eng.arena.get(b.w * b.h * plan.words * 4, pins), offset: 0, rect: b, stride: b.w, words: plan.words };
        await ev.compute(plan, b, out, { ticket, draft: false, fresh: false, done: 0, of: 1 });
      } finally { pins.release(); }
      made++; left--;
    }
  }

  function begin() {
    timer = 0;
    if (closed || holds || !want || running || fails >= 3 || hiddenNow()) return;
    const g = ++gen, w = want, cur = { p: Promise.resolve(), key: '', edit: w.edit };
    again = false;
    cur.p = pass(g, w, cur).then(() => { fails = 0; }, (e) => {
      const name = /** @type {any} */ (e)?.name;
      if (name === 'AbortError' || name === 'DeviceLost') return;   // held off, closed, or the chip reset: begun again by whoever let go, or by the next settled view
      if (name === 'NoRoom' || name === 'Degrade') { if (!closed && g === gen) arm(AGAIN_MS); return; }   // no room now, or the network would not start: asked again in a while
      fails++; console.error(e);   // a fault of its own: three, and this photo's blocks are made as they are shown, as before
    }).finally(() => {
      if (running === cur) running = null;
      if (again && !closed && !holds) arm(AFTER_MS);
      else if (later && !closed && !holds && !timer) arm(AGAIN_MS);
      later = false;
    });
    running = cur;
  }

  const f = {
    /** A view settled on `edit`, showing `at` (an L0 rectangle; none: the middle of the photo): the pass begins, or
     * carries on; it begins again only when what the blocks depend on changed. @param {any} edit @param {Rect | null} [at] */
    start(edit, at = null) {
      if (closed) return;
      want = { edit, at };
      const r = running;
      if (r) {
        if (r.edit === edit) return;
        let key = r.key;
        try { key = blocksOf()?.key?.(ctxFor(edit)) ?? r.key; } catch { /* as it was */ }
        if (key === r.key) { r.edit = edit; return; }
        again = true; stop();
        return;
      }
      if (!holds) arm(AFTER_MS);
    },
    /** Holds the pass off (the network is wanted now); resolves, once the block being made has let go, to the way to let it carry on. */
    async hold() {
      holds++; clearTimeout(timer); timer = 0;
      const r = running;
      if (r) { stop(); await Promise.race([r.p, new Promise((res) => { const t = setTimeout(res, LET_GO_MS); /** @type {any} */ (t)?.unref?.(); })]); }
      let done = false;
      return () => { if (done) return; done = true; holds = Math.max(0, holds - 1); if (!holds && want && !closed) arm(AFTER_MS); };
    },
    /** Stops (the page is hidden) and resolves once what was being made has let go; `wake` begins it again. */
    async rest() { clearTimeout(timer); timer = 0; const r = running; if (r) { stop(); await Promise.race([r.p, new Promise((res) => { const t = setTimeout(res, LET_GO_MS); /** @type {any} */ (t)?.unref?.(); })]); } },
    wake() { if (!closed && !holds && want && !running) arm(AFTER_MS); },
    /** The photo closed. */
    close() { closed = true; clearTimeout(timer); timer = 0; stop(); all.delete(f); },
    /** Blocks this pass made, blocks still to be made when it last looked, and whether it runs now. */
    get state() { return { made, left, small, running: !!running, holds, fails }; },
  };
  all.add(f);
  return f;
}
