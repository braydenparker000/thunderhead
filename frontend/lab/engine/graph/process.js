// @ts-check
// Process versions (docs/design/EDITOR-ARCHITECTURE.md §2.3): the engine behaviour an edit is rendered with. A process is
// a row of variant ids, one per versioned stage; a variant is a frozen implementation a node carries under that id and
// never edits once shipped. New behaviour adds a variant and a row. A node names its stage (`NodeDef.stage`); the graph
// asks `variantOf(stage, process)` and runs the node's implementation of that id, and the id is part of the node's key.
//
// Why the key holds the variant and not the process number: the variant is exactly what decides the pixels, so two
// processes that differ in one stage would share every other stage's tiles instead of making them twice.

/** @typedef {{ label: string } & Record<string, string>} ProcessRow */

/** The manifest. One process renders today (2 Dec 2026: the owner chose one rendering over keeping older edits' looks;
 * app/doc/process.js `toLatest` moves an older edit's numbers to their nearest equivalent when it opens). A later
 * process adds a row and the variants it names; a shipped row never changes. */
export const PROCESSES = Object.freeze(/** @type {Record<number, Readonly<ProcessRow>>} */ ({
  // §9.2: the hue-keeping highlight shoulder, grading's tint held by headroom, Highlights/Shadows' second scale, the
  // vignette's Highlights by the picture's own brightness, coarse colour noise by ISO (n2), Sharpening's Radius over
  // its whole travel (rl2), the local white balance by the camera's colours (camera-v2)
  3: Object.freeze({ label: '2 Dec 2026', localWb: 'camera-v2', develop: 'd3', demosaic: 'm2', denoise: 'n2', sharpen: 'rl2', proxy: 'hq1', grain: 'g1' }),
}));
/** What every edit renders with. */
export const LATEST = 3;

/** The process an edit renders with: the one it names where the manifest has it, else the latest (an edit naming an
 * older one is moved up when its document is read, app/doc/schema.js; until then it renders the latest way, as it will
 * after). One newer than the build knows is passed on, for `variantOf` to refuse. @param {any} edit
 * @param {Record<number, Record<string, string>>} [manifest] @returns {number} */
export function processOf(edit, manifest = PROCESSES) {
  const v = edit?.process?.v, top = Math.max(...Object.keys(manifest).map(Number));
  return Number.isInteger(v) && (manifest[v] || v > top) ? v : top;
}

/** The variant id `stage` runs under `process`. A stage the manifest does not version (presentation, scheduling,
 * tests' own nodes) is 'v0' under every process. An unknown process is refused: rendering it the latest way would
 * change a photo silently. @param {string | undefined} stage @param {number} process @param {Record<number, Record<string, string>>} [manifest] */
export function variantOf(stage, process, manifest = PROCESSES) {
  const row = manifest[process];
  if (!row) throw new RangeError(`process ${process} is not known to this build`);
  if (!stage || !(stage in row) || stage === 'label') return 'v0';
  return row[stage];
}

/** Every variant id the manifest names for a stage (what a node must carry). @param {string} stage @param {Record<number, Record<string, string>>} [manifest] */
export const variantsOf = (stage, manifest = PROCESSES) => [...new Set(Object.values(manifest).filter((r) => stage in r).map((r) => r[stage]))];

/** Checks a node carries an implementation for every variant the manifest names for its stage (registerNode calls it,
 * so a missing variant fails at load, not on the owner's old photo). @param {{ id: string, stage?: string, variants?: Record<string, unknown> }} def
 * @param {Record<number, Record<string, string>>} [manifest] */
export function checkVariants(def, manifest = PROCESSES) {
  if (!def.stage) return;
  const missing = variantsOf(def.stage, manifest).filter((v) => !def.variants?.[v] && !def.variants?.['*']);
  if (missing.length) throw new Error(`node ${def.id} (stage ${def.stage}) has no implementation of ${missing.join(', ')}`);
}
