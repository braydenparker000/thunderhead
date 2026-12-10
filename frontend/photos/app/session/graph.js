// @ts-check
// The open photo on the render graph (docs/design/EDITOR-ARCHITECTURE.md §1.11, §9.1: the default pipeline), and the
// safety net under it. `render.pipeline` (Settings › Rendering › Advanced) says which pipeline draws; a RAF opens on the
// graph (`openGraph`: copy-kept.js `graphSource`, the kept copy at once where there is one, the camera profile and .cube
// the edit names, the shot's brightness), a JPEG or a stack the classic way (the graph has no source for them yet).
//
// The safety net: whatever fails on the graph for a photo (its open, a node's error, a device lost for good, no picture
// shown and nothing getting on for `watchMs` after the viewport is asked) puts THAT photo on the classic pipeline (`fellBack`), noted in the
// flight recorder (timings.js 'pipeline': from, to, why) and said in the stage badge ("Standard pipeline: …"); three in a
// row put the whole session on classic (not saved: Settings still say what the owner chose). The camera JPEG or the kept
// view stays up until a complete layer covers it (session.js `fill`), so a failure never leaves the photo area blank.
//
// With the classic pipeline chosen, a graph photo is still made when asked (`graphPhoto`: the truth harness's and the
// self-test's renders), never drawn on screen.
import { setting } from '../settings.js';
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
const fell = /** @type {Map<string, string>} */ (new Map());
flags.forget = () => fell.clear();
let inRow = 0, sessionClassic = false;

/** The pipeline asked for: Settings', unless three fallbacks in a row put this session on classic. @returns {'graph' | 'classic'} */
export const asked = () => (sessionClassic || String(setting('render.pipeline') ?? 'graph') === 'classic' ? 'classic' : 'graph');
/** The pipeline a photo is drawn by (RAFs, merged .stk stacks, and JPEGs all use the render graph by default). @param {string} id @param {string} kind @returns {'graph' | 'classic'} */
export const pipelineFor = (id, kind) => (asked() === 'classic' || (kind !== 'raf' && kind !== 'stack' && kind !== 'jpeg') || fell.has(id) ? 'classic' : 'graph');
/** Why a photo fell back to classic this session ('' when it did not). @param {string} id */
export const fallbackWhy = (id) => fell.get(id) || '';
/** Whether three fallbacks in a row put this session on classic. */
export const sessionOnClassic = () => sessionClassic;
/** A failure's word for the flight recorder. @param {any} err */
export const codeOf = (err) => err?.code || (err?.name === 'NoRoom' ? 'noroom' : err?.name === 'DeviceLost' ? 'lost' : err?.name === 'TimeoutError' ? 'stall' : 'node');
/** A failure in plain words for the badge. @param {string} code */
export const wordsOf = (code) => ({ noroom: 'not enough graphics memory', lost: 'the graphics chip stopped', stall: 'the picture took too long', open: 'the photo did not open', test: 'a test asked for it' })[code] || 'a drawing step failed';
/** A photo goes to the classic pipeline: noted with what failed, as far as it is known.
 * @param {string} id @param {string} code @param {any} [err] @param {Record<string, number | string>} [more] */
export function fellBack(id, code, err, more = {}) {
  fell.set(id, wordsOf(code)); inRow++;
  const said = err ? /** @type {any} */ (globalThis).thReportFields?.say(err) || {} : {};
  note('pipeline', err?.took || 0, { from: 'graph', to: 'classic', why: code, row: inRow, ...(err?.step ? { step: err.step } : {}), ...said, ...more });
  if (inRow >= 3) sessionClassic = true;
}
/** A photo drew on the graph: the run of failures is over. */
export const drewOk = () => { inRow = 0; };

/** Runs `p`, rejecting with a TimeoutError after `ms`. @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T>} */
const within = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });

let made = /** @type {{ id: string, p: Promise<any>, photo: any } | null} */ (null);
let keeping = false;
/** Starfish's blocks are kept on the phone (the engine's block-store.js), once a page; `thFlip.noBlocks`: a test's page keeps none. */
async function keepStarfish() {
  if (keeping || /** @type {any} */ (globalThis).thFlip?.noBlocks) return;
  keeping = true;
  try {
    const [S, B] = await Promise.all([import(['/lab/engine/graph/nodes', 'scene.js'].join('/')), import(['/lab/engine/graph/nodes', 'block-store.js'].join('/'))]);
    S.keepBlocks(B.blockStore());
  } catch (e) { console.error(e); }
}
let prewarmed = false;
/** Gently pre-imports graph modules and initializes the GPU device while the owner is browsing the Library, so opening
 * the first photo skips module-import and WebGPU adapter acquisition latency. Skipped under automation or low memory. */
export function prewarmGraph() {
  if (prewarmed || asked() === 'classic' || navigator.webdriver) return;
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
/** Opens a photo on the graph for the screen; rejects on any failure (session.js then opens it the classic way).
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

/** With the classic pipeline: the graph photo for `id` if made, else null (asking starts making it; `ready` runs once it
 * is there). Never for a photo that fell back. @param {string} id @param {string} kind @param {() => Promise<ArrayBuffer | Blob>} raw @param {() => void} ready
 * @param {{ pick?: (edit: any) => any, shotEv?: () => number }} [o] */
export function graphPhoto(id, kind, raw, ready, o = {}) {
  if (!id || (kind !== 'raf' && kind !== 'stack' && kind !== 'jpeg') || fell.has(id)) return null;
  if (made?.id === id) return made.photo;
  close();
  const me = /** @type {{ id: string, p: Promise<any>, photo: any }} */ ({ id, photo: null, p: Promise.resolve() });
  made = me;
  me.p = (async () => {
    await Promise.all(NODES.map((n) => import(`/lab/engine/graph/nodes/${n}.js`)));
    const [{ graphSource }, G] = await Promise.all([import('../copy-kept.js'), import(['/lab/engine/graph', 'index.js'].join('/'))]);
    void G.engineFor().catch(() => {});
    const src = /** @type {any} */ (await graphSource(id, raw, { kind, pick: o.pick }));
    src.shotEv = o.shotEv;
    const photo = await G.openPhoto(src);
    if (made !== me) { photo.close?.(); return; }
    me.photo = photo; ready();
  })().catch((e) => { console.warn('the graph did not open the photo', e); });
  return null;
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
