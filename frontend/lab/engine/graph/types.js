// @ts-check
// The render graph's types in one place (docs/design/EDITOR-ARCHITECTURE.md §1.3, §1.11), for consumers that want to
// name them without importing code. WP1's own: each is defined beside the code it describes (node.js, index.js,
// present.js, grid.js, cache.js) and only named again here. No engine → editor imports (§9): the edit is the graph's
// `any` snapshot; editor/app/doc/types.js is the editor's own shape of it.

/** §1.3 the request and its words.
 * @typedef {import('./grid.js').Rect} Rect   // picture pixels at L0 (a level's pixels where a field says so)
 * @typedef {import('./node.js').Level} Level
 * @typedef {import('./node.js').Tier} Tier
 * @typedef {import('./node.js').Purpose} Purpose
 * @typedef {import('./index.js').Request} Request
 * @typedef {import('./index.js').Result} Result
 * @typedef {NonNullable<Request['output']>} Output */

/** §1.11 the façade, presentation and how a stage is declared.
 * @typedef {import('./index.js').PhotoGraph} PhotoGraph
 * @typedef {Parameters<typeof import('./index.js').openPhoto>[0]} Source
 * @typedef {ReturnType<typeof import('./present.js').createViewport>} Viewport
 * @typedef {import('./present.js').StageInfo} StageInfo
 * @typedef {import('./present.js').View} View
 * @typedef {import('./node.js').NodeDef} NodeDef
 * @typedef {import('./node.js').Ctx} Ctx
 * @typedef {import('./node.js').Job} Job
 * @typedef {import('./node.js').Input} Input
 * @typedef {import('./cache.js').Surface} Surface
 * @typedef {Record<string, any>} PhotoMeta   // what the source node said: width, height, phase, … (WP2's raw node fills the rest)
 * @typedef {any} Edit   // the frozen edit snapshot (editor/app/doc/types.js describes it on the editor's side) */

export {};
