// @ts-check
// The open photo on the render graph (docs/design/EDITOR-ARCHITECTURE.md §1.11, §9.1): the one way a photo is drawn.
// A RAF, a stack or a JPEG opens on the graph (`openGraph`: copy-kept.js `graphSource`, the kept copy at once where there
// is one, the camera profile and .cube the edit names, the shot's brightness).
//
// There is no other pipeline to fall back to (the owner, 2026-12-11: the classic one "is so much worse"; a fallback hid
// every fault behind a worse picture). Whatever fails on the graph for a photo (its open, a node's error, nothing shown
// in time) is noted in the flight recorder (timings.js 'pipeline': why, how many in a row) and the photo is opened on
// the graph again (session.js `onGraph`, `graphFailed`). The camera JPEG or the kept view stays up meanwhile.
import { note } from '../timings.js';

/** How long a viewport may show nothing while nothing gets on (no pipeline made, no GPU work going or done, no stage
 * change: ui/viewer/graph-draw.js `watch`), after it is asked: a kept copy's reopen, and a first open (the decoder's copy).
 * A slow first compile or a slow pass keeps it alive; a photo that fell back opens the next photo on the graph again. */
export const WATCH = { kept: 8000, first: 25000 };
/** Opening (the decode included) may take this long before it counts as a failure. */
const OPEN_MS = 45_000;   // (120 s until 2026-12-04: nobody waits two minutes for a photo; the classic way opens it in a few seconds)
/** Tests' handle (tests/lab-flip-browser.test.mjs): `failOpen` opens to fail, `stall` viewports that never show, `watch` another watchdog bound (ms), `forget()`
 * the photos that fell back (the run of failures and the session's switch are kept). */
export const flags = /** @type {{ failOpen: number, stall: boolean, watch?: number, forget: () => void }} */ (/** @type {any} */ (globalThis).thFlip ||= { failOpen: 0, stall: false });
// The phone's self-test (/lab/selftest) frames the editor itself and sets its switches for that frame alone: a frame
// named `th-selftest` reads them from the tab's session storage (backdrop, warm, lend, noKept, net). No other page does.
try { if (/** @type {any} */ (globalThis).name === 'th-selftest') Object.assign(flags, JSON.parse(sessionStorage.getItem('th.selftest.flip') || '{}')); } catch { /* none set */ }
const NODES = ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output'];
flags.forget = () => {};
let inRow = 0;

/** The pipeline asked for: the graph (there is no other). @returns {'graph'} */
export const asked = () => 'graph';
/** The pipeline a photo is drawn by: the graph. @param {string} [_id] @param {string} [_kind] @returns {'graph'} */
export const pipelineFor = (_id, _kind) => 'graph';
/** A failure's word for the flight recorder. @param {any} err */
export const codeOf = (err) => err?.code || (err?.name === 'NoRoom' ? 'noroom' : err?.name === 'DeviceLost' ? 'lost' : err?.name === 'TimeoutError' ? 'stall' : 'node');
/** A failure in plain words for the badge. @param {string} code */
export const wordsOf = (code) => ({ noroom: 'not enough graphics memory', lost: 'the graphics chip stopped', stall: 'the picture took too long', open: 'the photo did not open', test: 'a test asked for it' })[code] || 'a drawing step failed';
/** The graph failed for a photo (it is tried again on the graph: session.js): noted with what failed, as far as it is
 * known, and how many failures in a row this makes. @param {string} _id @param {string} code @param {any} [err] @param {Record<string, number | string>} [more] */
export function failed(_id, code, err, more = {}) {
  inRow++;
  const said = err ? /** @type {any} */ (globalThis).thReportFields?.say(err) || {} : {};
  note('pipeline', err?.took || 0, { from: 'graph', to: 'graph', why: code, row: inRow, ...(err?.step ? { step: err.step } : {}), ...said, ...more });
  return inRow;
}
/** A photo drew on the graph: the run of failures is over. */
export const drewOk = () => { inRow = 0; };

/** Runs `p`, rejecting with a TimeoutError after `ms`. @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T>} */
const within = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });

let made = /** @type {{ id: string, p: Promise<any>, photo: any } | null} */ (null);
let keeping = false;
/** Starfish's blocks are kept on the phone (the engine's block-store.js), once a page; `thFlip.noBlocks`: a test's page keeps none.
 * And the copy every zoom below 100 % is drawn from is cleaned by Anvil (the engine's nodes/small.js); `thFlip.noSmall`: not on this page. */
async function keepStarfish() {
  if (keeping) return;
  keeping = true;
  const flip = /** @type {any} */ (globalThis).thFlip || {};
  try {
    const [S, B, M] = await Promise.all([import(['/lab/engine/graph/nodes', 'scene.js'].join('/')), import(['/lab/engine/graph/nodes', 'block-store.js'].join('/')), import(['/lab/engine/graph/nodes', 'small.js'].join('/'))]);
    if (!flip.noBlocks) S.keepBlocks(B.blockStore());
    if (!flip.noSmall) M.smallOn(true);
  } catch (e) { console.error(e); }
}
let prewarmed = false;
/** Gently pre-imports graph modules and initializes the GPU device while the owner is browsing the Library, so opening
 * the first photo skips module-import and WebGPU adapter acquisition latency. Skipped under automation or low memory. */
export function prewarmGraph() {
  if (prewarmed || navigator.webdriver) return;
  const mem = /** @type {any} */ (navigator).deviceMemory;
  if (typeof mem === 'number' && mem <= 3) return;
  prewarmed = true;
  void Promise.all([...NODES.map((n) => import(`/lab/engine/graph/nodes/${n}.js`)), import(['/lab/engine/graph', 'index.js'].join('/'))])
    .then(async (mods) => {
      await keepStarfish();
      const G = /** @type {any} */ (mods[mods.length - 1]);
      await G?.engineFor?.();   // (its programs begin compiling as it is made: index.js `warmPipelines`)
    })
    .catch(() => {});
}
/** Opens a photo on the graph for the screen; rejects on any failure (session.js then tries again).
 * @param {string} id @param {() => Promise<ArrayBuffer | Blob>} raw
 * @param {{ kind?: string, pick: (edit: any) => any, heard: (said: import('../copy-kept.js').Said, fromCopy: boolean) => void, shotEv: () => number, copied?: () => void }} o */
export async function openGraph(id, raw, o) {
  close();
  if (flags.failOpen > 0) { flags.failOpen--; throw Object.assign(new Error('a test asked the graph to fail'), { code: 'test' }); }
  const me = /** @type {{ id: string, p: Promise<any>, photo: any }} */ ({ id, photo: null, p: Promise.resolve() });
  made = me;
  const t0 = performance.now(); let step = 'nodes';
  const photo = await within((async () => {
    await Promise.all(NODES.map((n) => import(`/lab/engine/graph/nodes/${n}.js`)));
    await keepStarfish();
    step = 'modules';
    const [{ graphSource }, G] = await Promise.all([import('../copy-kept.js'), import(['/lab/engine/graph', 'index.js'].join('/'))]);
    void G.engineFor().catch(() => {});   // (the device and its programs are made while the file is read and decoded: index.js `warmPipelines`)
    step = 'source';
    const src = /** @type {any} */ (await graphSource(id, raw, { kind: o.kind, pick: o.pick, heard: (said, fromCopy) => { step = fromCopy ? 'source-copy' : 'source-heard'; o.heard(said, fromCopy); }, copied: o.copied }));
    src.shotEv = o.shotEv;
    step = 'photo';
    return G.openPhoto(src);
  })(), OPEN_MS).catch((e) => { throw Object.assign(e instanceof Error ? e : new Error(String(e)), { code: e?.code || (e?.name === 'TimeoutError' ? 'stall' : 'open'), step, took: performance.now() - t0 }); });
  if (made !== me) { photo.close?.(); throw Object.assign(new Error('another photo opened'), { name: 'AbortError' }); }
  me.photo = photo;
  return photo;
}

/** Lets the graph photo go (another photo opens, or this one closes), freeing its ~35 MB side data and cached neural blocks. */
export function close() {
  const m = made;
  made = null;
  if (!m) return;
  try { m.photo?.close?.(); } catch { /* gone with its device */ }
  const id = m.id;
  void import(['/lab/engine/graph/nodes', 'sensor-photo.js'].join('/')).then((sp) => {
    if (made?.id !== id && !sp.sideOf?.(id)?.source?.decoded) sp.forgetPhoto?.(id);
  }, () => {});
  void import(['/lab/engine/graph/nodes', 'scene.js'].join('/')).then((sc) => { if (!made || made.id !== id) sc.forgetBlocks?.(); }, () => {});
}
