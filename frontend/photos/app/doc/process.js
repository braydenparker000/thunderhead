// @ts-check
// The document's side of process versions (docs/design/EDITOR-ARCHITECTURE.md §2.3): the number an Edit carries that
// names the engine behaviour it is rendered with. The engine's manifest (engine/graph/process.js, WP1) says which kernel
// variants a number means; this side only says which numbers exist, what the owner reads for each, which one a new
// edit and a legacy record get, and when process 1 may be offered. It imports nothing from the engine (§9: the
// engine never imports the editor, and the doc stays plain data); tests/lab-doc-schema.test.mjs checks the two agree
// once graph/process.js exists.

/** The newest process: what a new edit gets, and a photo opened with no edit (Settings › Defaults › Process may choose an older one). */
export const LATEST = 3;
/** Every legacy record (app/session.js `record`) migrates to process 2: they have been rendered the process-2 way
 * since 30 Nov 2026, and the masks' Temp/Tint change of that day cannot be told from a record (§2.3). */
export const LEGACY = 2;
/** What the Info panel says of each process. */
export const PROCESSES = /** @type {Record<number, { label: string }>} */ ({ 1: { label: 'Before 30 Nov 2026' }, 2: { label: '30 Nov 2026' }, 3: { label: '2 Dec 2026' } });
/** Whether a number names a process this build can render. @param {unknown} v */
export const known = (v) => typeof v === 'number' && Object.hasOwn(PROCESSES, v);
/** The owner's words for a process. @param {number} v */
export const label = (v) => PROCESSES[v]?.label || `Process ${v}`;
/** The processes the Info panel offers for this edit: the latest always (so an older photo can be moved up to it, an
 * op in its history like any other: §9.2 lists what process 3 changes); process 1 only where it changes something,
 * which is a layer whose Temp or Tint is not 0 (that is all process 1 renders otherwise, §2.3); and the edit's own.
 * @param {import('./types.js').Edit} edit @returns {number[]} */
export function offered(edit) {
  const out = new Set([LATEST, edit.process.v]);
  if (edit.layers.some((l) => (l.adjust.temp || 0) !== 0 || (l.adjust.tint || 0) !== 0)) out.add(1);
  return [...out].filter(known).sort((a, b) => a - b);
}
/** The edit moved to process `v` (an op in history: open.js records it as a `replace` labelled with `label(v)`); the
 * legacy quirks it carries stay, they belong to the photo, not to the process. @param {import('./types.js').Edit} edit
 * @param {number} v @returns {import('./types.js').Edit} */
export function toProcess(edit, v) {
  if (!known(v)) throw new RangeError(`no process ${v}`);
  return { ...edit, process: { ...edit.process, v } };
}
