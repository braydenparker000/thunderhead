// @ts-check
// The document's side of process versions (docs/design/EDITOR-ARCHITECTURE.md §2.3): the number an Edit carries that
// names the engine behaviour it is rendered with. Since 2 Dec 2026 there is one (the owner chose one rendering over
// keeping older edits' looks): an edit stored under an older number is moved to it when it is read (schema.js
// `validateEdit`, history.js `sound`, migrate.js `fromLegacy`), every value kept and, where process 3 rescaled a
// control, set to the number that renders nearest to what it rendered before. It imports nothing from the engine (§9:
// the engine never imports the editor, and the doc stays plain data); tests/lab-doc-schema.test.mjs checks the two
// agree with engine/graph/process.js.

/** The process every edit renders with. */
export const LATEST = 3;
/** What the Info panel says of each process. */
export const PROCESSES = /** @type {Record<number, { label: string }>} */ ({ 3: { label: '2 Dec 2026' } });
/** Whether a number names a process this build can render. @param {unknown} v */
export const known = (v) => typeof v === 'number' && Object.hasOwn(PROCESSES, v);
/** Whether a number names a process an older build rendered (1 and 2: read, then moved up). @param {unknown} v */
export const older = (v) => Number.isInteger(v) && /** @type {number} */ (v) >= 1 && /** @type {number} */ (v) < LATEST;
/** The owner's words for a process. @param {number} v */
export const label = (v) => PROCESSES[v]?.label || `Process ${v}`;

/** x where x + k·x³ = y (each control process 3 widened keeps its slope at 0 and grows by a cube towards its ends). */
function uncube(/** @type {number} */ y, /** @type {number} */ k) {
  const t = Math.abs(y);
  let lo = 0, hi = t;
  for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (m + k * m * m * m < t) lo = m; else hi = m; }
  return Math.sign(y) * (lo + hi) / 2;
}
const whole = (/** @type {number} */ x) => Math.round(x) + 0;   // (+ 0: no −0)
/** What process 3 rescaled (engine graph/params.js, grade.js, deconv.js), each as the process-2 number → the process-3
 * number that renders nearest it, held to the control's range and step:
 * - Contrast: slope 2^(0.6·c) became 2^(0.6·c + 0.4·c³) (c = Contrast/100), so ±100 of process 2 is ±74;
 * - Sharpening Radius: σ above 1 spread over the whole slider (1 + (r − 1)·0.643), so 2 is 2.6 and 2.3 and up is 3;
 * - the mixer's Hue: the turn a·0.5 became a·(0.5 + 0.55·a²), so ±100 is ±67; its Luminance: 0.6 of a stop became 1, so ±100 is ±60;
 * - grading's Saturation: a chroma step 0.08·s became 0.08·s·(1 + 0.5·s²), so 100 is 77. */
const RESCALED = /** @type {[RegExp, (v: number) => number][]} */ ([
  [/^light\.contrast$/, (v) => whole(100 * uncube(v / 100, 2 / 3))],
  [/^detail\.sharpen\.radius$/, (v) => (v > 1 ? Math.min(3, Math.round(10 * (1 + (v - 1) * 2 / (1.6 / 0.7 - 1))) / 10) : v)],
  [/^color\.mixer\.[a-z]+\.h$/, (v) => whole(100 * uncube(v / 100, 1.1))],
  [/^color\.mixer\.[a-z]+\.l$/, (v) => whole(0.6 * v)],
  [/^color\.grading\.(shadows|midtones|highlights|global)\.s$/, (v) => whole(100 * uncube(v / 100, 0.5))],
]);
/** A process-2 value at `path` (a control, or an object holding controls) as process 3's nearest. @param {string} path @param {any} v @returns {any} */
export function rescaled(path, v) {
  if (typeof v === 'number') { const r = RESCALED.find(([re]) => re.test(path)); return r && Number.isFinite(v) ? r[1](v) : v; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = rescaled(path ? `${path}.${k}` : k, x);
  return out;
}
/** An edit moved to the latest process (itself when it is there, or names a process no build made). Every value is kept
 * but those `rescaled` names; besides, what process 3 reads that before it did not: Starfish's own strength is
 * Luminance's (as it was told before), Sharpening's Masking none. Pure. @template {{ process: { v: number } }} E @param {E} edit @returns {E} */
export function toLatest(edit) {
  if (!edit || typeof edit !== 'object' || !older(edit.process?.v)) return edit;
  const e = /** @type {any} */ (rescaled('', edit)), N = e.detail?.noise, S = e.detail?.sharpen, st = e.start?.values;
  if (st && typeof st === 'object') e.start = { ...e.start, values: Object.fromEntries(Object.entries(st).map(([p, x]) => [p, rescaled(p, x)])) };   // (a camera's start, by path)
  if (N && typeof N.luma === 'number') e.detail = { ...e.detail, noise: { ...N, starfish: N.luma } };
  if (S && typeof S.masking === 'number') e.detail = { ...e.detail, sharpen: { ...S, masking: 0 } };
  e.process = { ...e.process, v: LATEST };
  return e;
}
/** A history whose edits may be of an older process, moved to the latest: its base, checkpoints and whole-edit ops, and
 * each `set` made while the edit was older given its rescaled value (the history replays to the edits `toLatest` gives).
 * Pure. @template {{ base: any, ops: any[], checkpoints: Record<number, any> }} H @param {H} h @returns {H} */
export function historyToLatest(h) {
  let v = h.base?.process?.v, moved = older(v);
  const ops = h.ops.map((o) => {
    if (o.k === 'replace') { const r = { ...o, edit: toLatest(o.edit), was: toLatest(o.was) }; v = o.edit?.process?.v; moved ||= r.edit !== o.edit || r.was !== o.was; return r; }
    if (o.k === 'set' && older(v) && typeof o.p === 'string') { moved = true; return { ...o, v: rescaled(o.p, o.v), was: rescaled(o.p, o.was) }; }
    return o;
  });
  const cps = Object.fromEntries(Object.entries(h.checkpoints || {}).map(([k, e]) => [k, toLatest(e)]));
  if (!moved && Object.entries(cps).every(([k, e]) => e === h.checkpoints[/** @type {any} */ (k)])) return h;
  return { ...h, base: toLatest(h.base), ops, checkpoints: cps };
}
