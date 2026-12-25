// @ts-check
// The edit document's types (docs/design/EDITOR-ARCHITECTURE.md §2.2, §2.4), copied from the design as JSDoc: no code.
// WP5 owns it. Additions to the design's shapes (each additive, listed in the WP5 report as amendments) are marked
// "added". Types the design names without defining are stubs here, marked "stub", for their owner to fill.

/** Named in §2.2 without a definition of their own.
 * @typedef {[number, number][]} Pts   // [x, y] in 0..1, monotone cubic
 * @typedef {{ h: number, s: number, l: number }} HSL   // h 0..360, s 0..100, l −100..100
 * @typedef {{ quarter: number, flipH: boolean, flipV: boolean, angle: number, vertical: number, horizontal: number, scale: number,
 *   rect: { x: number, y: number, w: number, h: number } | null, aspect?: string, portrait?: boolean, keystoneAspect?: number }} Crop   // engine/crop.js Crop (+ keystoneAspect, WP3)
 * @typedef {{ x: number, y: number, r: number, sx: number, sy: number, tool: 'Heal' | 'Clone' | 'Remove', feather: number, opacity: number, path?: number[], patch?: { blob: string, model: string, rect: number[], w: number, h: number, lasso?: number[] } }} Spot   // engine/heal.js Spot (path: a brush stroke's points, x y …; patch: Remove's fill, engine/patch.js)
 * @typedef {{ id: number, r: number, feather: number, flow: number, erase: boolean, pts: number[], opacity?: number, auto?: boolean }} Stroke   // engine/brush.js Stroke (auto: the Auto mask, 2026-12-02)
 * @typedef {{ kind: 'Linear' | 'Radial' | 'Color' | 'Luminance' | 'Brush', n: number, vals: Record<string, number>, invert: boolean,
 *   a?: number[] | null, pick?: number[] | null, strokes?: Stroke[] }} LegacyMask   // engine/local.js Mask: today's record's masks
 * (Copied from the engine, not imported: an engine type import would pull the engine's GPU modules into the editor's
 * type check; tests/lab-doc-schema.test.mjs checks the copies against the engine's values.)
 * @typedef {Record<string, any>} Filter   // stub: a Library filter (§4.6); WP9 fills */

/** The stored document of one photo. IndexedDB 'th-editor-doc' store 'docs', key = photo id. */
/** @typedef {{
 *   schema: 1,
 *   photo: string,
 *   current: string,                 // variant id
 *   variants: Variant[],             // 1..32
 *   modified: number,                // ms epoch
 *   legacy?: { from: 'edits-v2' | 'edits-v1', hash: string, at?: number, dropped?: string[] },   // the legacy record it came from (kept, never deleted); at (added): when migrated; dropped (added): its keys with no place here
 * }} PhotoDoc */
/** @typedef {{
 *   id: string,                      // 'v1', 'v2'… unique within the photo
 *   name: string,                    // 'Main', 'Black and white'…
 *   created: number, modified: number,
 *   origin: 'import' | 'copy' | 'legacy-version' | 'paste',
 *   edit: Edit,
 *   snapshots: { id: string, name: string, created: number, edit: Edit }[],   // ≤ 50, named states (LR "Snapshots")
 *   rating?: number,                 // per variant (C1); the photo's own rating stays on the photo record
 * }} Variant */
/** @typedef {{
 *   process: { v: number,            // engine process version (§2.3): LATEST (an older one is moved up when read: process.js `toLatest`)
 *              compat?: { push?: 'raf' | 'dr', tintRelative?: boolean, noiseByIso?: boolean } },   // legacy quirks kept for this photo only; noiseByIso (added): Noise and its start were never saved, the session sets both from the ISO at the first open
 *   start?: { values: Record<string, number>, noise: number },   // what Reset returns to (camera/lens start, ISO noise start)
 *   wb: { mode: 'shot' | 'auto' | 'custom' | 'daylight' | 'cloudy' | 'shade' | 'tungsten' | 'fluorescent' | 'flash', temp: number, tint: number },
 *   light: { exposure: number, contrast: number, highlights: number, shadows: number, whites: number, blacks: number, brightness: number, tonemap?: 'standard' | 'agx', agxPreserve?: number },   // brightness: 2026-12-02; tonemap/agxPreserve: AgX Filmic highlight roll-off
 *   presence: { texture: number, clarity: number, dehaze: number, vibrance: number, saturation: number },
 *   curves: null | { rgb?: Pts, r?: Pts, g?: Pts, b?: Pts, luma?: Pts },        // Pts = [x, y][] in 0..1, monotone cubic
 *   levels: null | { black: number, white: number, gamma: number, outBlack: number, outWhite: number },   // per 'rgb' only
 *   color: {
 *     chrome: number, chromeBlue: number,
 *     bw: { on: boolean, mix: Record<'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta', number> },   // black & white (2026-12-02, absent before: off)
 *     mixer: Record<'red'|'orange'|'yellow'|'green'|'aqua'|'blue'|'purple'|'magenta', { h: number, s: number, l: number }>,
 *     ranges: ColorRange[],           // advanced colour editor, ≤ 8 (new)
 *     skin: null | { hue: number, sat: number, lum: number, uniformity: { hue: number, sat: number, lum: number }, pick: [number, number] | [number, number, number] },   // new
 *     grading: { shadows: HSL, midtones: HSL, highlights: HSL, global: HSL, blending: number, balance: number },   // HSL = { h: 0..360, s: 0..100, l: −100..100 }
 *     calibration?: { shadowTint: number, redHue: number, redSat: number, greenHue: number, greenSat: number, blueHue: number, blueSat: number },   // RGB primaries calibration
 *     balance3?: null,                // reserved: 3-way balance is `grading` (one tool, two views)
 *   },
 *   detail: {
 *     sharpen: { amount: number, radius: number, detail: number, masking: number },   // masking new, default 0
 *     noise: { luma: number, color: number, method: 'auto' | 'classic' | 'starfish', starfish: number, xd?: number, enhance?: number },   // starfish: strength; xd: Anvil's XD Detail (0..100); enhance: Supercell's Enhance (0..100)
 *   },
 *   optics: { profile: boolean, distortion: number, vignetting: number, ca: boolean, defringe: { amount: number, purpleHue: [number, number], greenAmount: number, greenHue: [number, number] } },
 *   geometry: Crop,                   // engine/crop.js Crop, unchanged (quarter, flips, angle, vertical, horizontal, scale, rect, aspect, portrait)
 *   effects: {
 *     vignette: { amount: number, midpoint: number, roundness: number, feather: number, highlights: number },
 *     grain: { amount: number, size: number, roughness: number },
 *     halation?: { amount: number, threshold: number, radius: number },
 *     bloom?: { amount: number, threshold: number, radius: number },
 *   },
 *   look: { profile: string, amount: number, lut: null | { id: string, amount: number } },   // profile id ('' = as shot), DCP RGB-table amount 0..150, a .cube look
 *   layers: Layer[],                  // ≤ 16, bottom first
 *   retouch: Spot[],                  // ≤ 32: engine/heal.js Spot, unchanged
 *   styles: { id: string, name: string, at: number }[],   // provenance only: what was applied, in order
 * }} Edit */
/** @typedef {{
 *   id: string, name: string, on: boolean, opacity: number,   // 0..100
 *   mask: { items: MaskItem[], invert: boolean, feather: number, density: number },   // feather/density apply to the combined mask
 *   adjust: Partial<LocalAdjust>,
 * }} Layer */
/** @typedef {{
 *   id: string, op: 'add' | 'subtract' | 'intersect', invert: boolean, amount: number,
 *   kind: 'all' | 'brush' | 'linear' | 'radial' | 'luma' | 'color' | 'subject' | 'sky',
 *   a?: number[],                    // linear: x0,y0,x1,y1 · radial: cx,cy,rx,ry,angle (mask units)
 *   feather?: number, range?: number, pick?: number[],   // range masks: as engine/local.js today
 *   strokes?: Stroke[],              // engine/brush.js Stroke, unchanged
 *   raster?: { blob: string, model: string, w: number, h: number },   // AI: frozen result in OPFS masks/<photo>/<blob>.png
 * }} MaskItem */
/** Per-layer adjustments (all default 0; display units as the global ones):
 * @typedef {{ exposure: number, contrast: number, highlights: number, shadows: number, whites: number, blacks: number,
 *   temp: number, tint: number, saturation: number, vibrance: number, hue: number,
 *   clarity: number, texture: number, dehaze: number, sharpness: number, noise: number,
 *   grade: { h: number, s: number } }} LocalAdjust */
/** @typedef {{ id: string, center: [number, number] | [number, number, number],   // Oklab a, b (+ optional L) picked
 *   width: number, smooth: number, lWidth?: number, cWidth?: number, h: number, s: number, l: number }} ColorRange */

/** §2.4 history: an operation log per variant (IndexedDB store 'history', key `${photo}/${variant}`).
 * `set`: a control, p = 'light.exposure', 'layers.L3.adjust.temp'. `stroke`: inverse drops the stroke by id.
 * `replace`: paste, style, reset all, variant switch-in, migrate, process update.
 * (The design's comments inside the union are moved here: TypeScript's JSDoc parser refuses them there.)
 * @typedef {{ k: 'set', p: string, v: any, was: any }
 * | { k: 'layer.add', layer: Layer, at: number } | { k: 'layer.remove', id: string, was: Layer, at: number }
 * | { k: 'layer.move', id: string, from: number, to: number }
 * | { k: 'item.add', layer: string, item: MaskItem, at?: number } | { k: 'item.remove', layer: string, id: string, was: MaskItem, at?: number }
 * | { k: 'stroke', layer: string, item: string, stroke: Stroke }
 * | { k: 'spot.add', spot: Spot } | { k: 'spot.remove', i: number, was: Spot }
 * | { k: 'replace', edit: Edit, was: Edit }
 * } OpBody */
/** t ms epoch; g gesture id; label 'Exposure +0.80'; legacy (added): a migrated step's own name and value, so the
 * legacy adapter gives the record's `steps` back exactly.
 * @typedef {OpBody & { t: number, g?: string, label: string, legacy?: { name: string, val: string } }} Op */
/** legacy (added): the name and value of a migrated record's first step ('Imported', 'RAF'), for the adapter.
 * @typedef {{ ops: Op[], at: number, base: Edit, checkpoints: Record<number, Edit>, legacy?: { name: string, val: string } }} History */

/** A style (preset, §2.7): the groups it holds and a partial Edit with only those groups' paths.
 * `amount`: whether applying it may be scaled (0..100 %). `from`: where it came from.
 * @typedef {{ id: string, name: string, group?: string, created: number, from: 'mine' | 'xmp' | 'recipe' | 'pack',
 *   groups: string[], edit: Partial<Edit>, amount?: boolean }} Style */
/** What Copy holds (§2.7): the photo it came from, the groups chosen, and those groups' part of its Edit.
 * @typedef {{ from: { photo: string, name: string }, groups: string[], edit: Partial<Edit>, at: number }} Clip */
/** A change event's detail (open.js `events` 'change').
 * @typedef {{ paths: string[], op: Op | null, source: 'ui' | 'undo' | 'paste' | 'open' }} Change */

export {};
