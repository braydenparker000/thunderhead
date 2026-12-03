// @ts-check
// The editor's settings as data (docs/design/EDITOR-ARCHITECTURE.md §5.2): every key with its type, default, range or
// options, page, whether it sits under Advanced, the words the Settings screen shows (docs/design/COPY.md: plain,
// sentence case, no "please") and who reads it. app/settings.js validates against this list and the Settings screen
// (ui/settings/screen.js) is drawn from it, so a key added here is stored, checked, searchable and shown at once.
// `reads` names the package that must honour the key; `wired` says how it is honoured today, if it is.

/** @typedef {'rendering' | 'defaults' | 'interface' | 'export' | 'storage' | 'diagnostics'} GroupId */
/** @typedef {'bool' | 'choice' | 'number' | 'auto' | 'table' | 'recipes' | 'action'} Kind */
/** @typedef {{ key: string, group: GroupId, kind: Kind, def: any, label: string, help: string, reads: string,
 *   options?: [string | number, string][], open?: boolean, min?: number, max?: number, step?: number, unit?: string,
 *   adv?: boolean, wired?: string, more?: 'styles' }} Def */

/** The pages, in order, with what each holds in a line (the Settings home lists them). */
export const GROUPS = /** @type {{ id: GroupId, title: string, line: string, icon: string }[]} */ ([
  { id: 'rendering', title: 'Rendering', line: 'Quality at 100 %, Starfish, drafts, memory', icon: 'aperture' },
  { id: 'defaults', title: 'Defaults', line: 'How a photo starts the first time it opens', icon: 'magic-wand' },
  { id: 'interface', title: 'Interface', line: 'Sliders or dial, haptics, histogram, gestures', icon: 'hand-pointing' },
  { id: 'export', title: 'Export recipes', line: 'Sizes, formats and sharpening you export with', icon: 'export' },
  { id: 'storage', title: 'Storage', line: 'Space used, caches, backup to a file', icon: 'device-mobile' },
  { id: 'diagnostics', title: 'Diagnostics', line: 'Self-test, timings, engine', icon: 'info' },
]);

const P3 = typeof matchMedia === 'function' && matchMedia('(color-gamut: p3)').matches;

/** One export recipe (§5.2). `file` is the file-name template (any text and {tokens}, e.g. '{name}_{recipe}'): the
 * doc's typedef names it `name` a second time, which an object cannot hold (amendment noted in the WP6 report).
 * @typedef {{ id: string, name: string, on: boolean, format: 'jpeg' | 'png' | 'tiff', quality: number, depth: 8 | 16,
 *   space: 'srgb' | 'display-p3', size: { mode: 'full' | 'long' | 'short' | 'mp' | 'pct' | 'fit', value: number, w?: number, h?: number },
 *   sharpen: { for: 'none' | 'screen' | 'matte' | 'glossy', amount: 'low' | 'standard' | 'high' },
 *   metadata: 'all' | 'copyright' | 'none', location: boolean, sidecar: boolean, file: string,
 *   method?: 'best' | 'classic', tta?: 1 | 4, upscale?: boolean, folder?: string, suffix?: string }} Recipe */

/** A recipe's fields and what each may be, for checking and for the recipe page. */
export const RECIPE = {
  format: [['jpeg', 'JPEG'], ['png', 'PNG'], ['tiff', 'TIFF']],
  depth: [[8, '8-bit'], [16, '16-bit']],
  space: [['srgb', 'sRGB'], ['display-p3', 'Display P3']],
  sizeMode: [['full', 'Full size'], ['long', 'Long edge'], ['short', 'Short edge'], ['mp', 'Megapixels']],
  sharpenFor: [['none', 'None'], ['screen', 'Screen'], ['matte', 'Matte paper'], ['glossy', 'Glossy paper']],
  sharpenAmount: [['low', 'Low'], ['standard', 'Standard'], ['high', 'High']],
  metadata: [['all', 'All'], ['copyright', 'Copyright only'], ['none', 'None']],
  file: [['{name}', 'Photo name'], ['{name}_{recipe}', 'Photo name and recipe'], ['{date}_{seq}', 'Date and number']],
  method: [['best', 'Best'], ['classic', 'Classic']],
};

/** @returns {Recipe[]} the two the editor starts with */
export const startRecipes = () => [
  { id: 'full', name: 'Full', on: true, format: 'jpeg', quality: 95, depth: 8, space: 'srgb', size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'all', location: true, sidecar: false, file: '{name}' },
  { id: 'small', name: 'Small', on: false, format: 'jpeg', quality: 85, depth: 8, space: 'srgb', size: { mode: 'long', value: 2048 }, sharpen: { for: 'screen', amount: 'standard' }, metadata: 'copyright', location: false, sidecar: false, file: '{name}_{recipe}' },
];

const pick = (/** @type {any[][]} */ list, /** @type {any} */ v, /** @type {any} */ fallback) => (list.some(([x]) => x === v) ? v : fallback);
const num = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
/** A recipe made whole and within its ranges (a field missing or wrong takes the Full recipe's). @param {any} r @param {number} [i] */
export function normRecipe(r, i = 0) {
  const d = startRecipes()[0], o = r && typeof r === 'object' ? r : {};
  const format = pick(RECIPE.format, o.format, d.format), mode = pick([...RECIPE.sizeMode, ['pct'], ['fit']], o.size?.mode, 'full');
  /** @type {Recipe} */
  const out = {
    id: typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : `r${i}-${Math.random().toString(36).slice(2, 8)}`,
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 40) : `Recipe ${i + 1}`,
    on: o.on === true,
    format, quality: num(o.quality, 1, 100, d.quality),
    depth: format === 'jpeg' ? 8 : pick(RECIPE.depth, o.depth, 8),
    space: pick(RECIPE.space, o.space, d.space),
    size: mode === 'fit' ? { mode, value: 0, w: num(o.size?.w, 16, 20000, 2048), h: num(o.size?.h, 16, 20000, 2048) }
      : { mode, value: mode === 'full' ? 0 : mode === 'mp' ? num(o.size?.value, 1, 40, 12) : mode === 'pct' ? num(o.size?.value, 1, 400, 50) : num(o.size?.value, 64, 7725, 2048) },
    sharpen: { for: pick(RECIPE.sharpenFor, o.sharpen?.for, 'none'), amount: pick(RECIPE.sharpenAmount, o.sharpen?.amount, 'standard') },
    metadata: pick(RECIPE.metadata, o.metadata, 'all'), location: o.location !== false, sidecar: o.sidecar === true,
    file: typeof o.file === 'string' && o.file.trim() && o.file.length <= 60 ? o.file : '{name}',
  };
  const word = (/** @type {string} */ v, /** @type {number} */ n) => v.replace(/[^\w\- ]+/g, '').trim().slice(0, n);
  if (typeof o.upscale === 'boolean') out.upscale = o.upscale;
  if (typeof o.folder === 'string') out.folder = word(o.folder, 32);
  if (typeof o.suffix === 'string') out.suffix = word(o.suffix, 24);
  if (o.method === 'best' || o.method === 'classic') out.method = o.method;
  if (o.tta === 1 || o.tta === 4) out.tta = o.tta;
  return out;
}
/** A recipe in a line: "JPEG 95 · full size · sRGB". @param {Recipe} r */
export function recipeLine(r) {
  const size = r.size.mode === 'full' ? 'full size' : r.size.mode === 'mp' ? `${r.size.value} MP` : `${r.size.value} px ${r.size.mode === 'long' ? 'long' : 'short'} edge`;
  const sharp = r.sharpen.for === 'none' ? '' : ` · sharpened for ${r.sharpen.for === 'screen' ? 'screen' : r.sharpen.for}`;
  return `${r.format.toUpperCase()}${r.format === 'jpeg' ? ` ${r.quality}` : ` ${r.depth}-bit`} · ${size} · ${r.space === 'srgb' ? 'sRGB' : 'Display P3'}${sharp}`;
}

/** Every key (§5.2), in the order each page shows them.
 * @type {Def[]} */
export const CATALOGUE = [
  // Rendering
  { key: 'render.zoomQuality', group: 'rendering', kind: 'choice', def: 'best', options: [['fast', 'Fast'], ['full', 'Full'], ['best', 'Best']],
    label: 'Detail at 100 %', help: 'How far the photo goes when you zoom in. Best is the truest; Fast shows sooner and needs less memory.', reads: 'WP1/WP10 (graph tier at L0)', wired: 'Fast → th.s.photos.demosaic "faster" (zoom.js, save.js)' },
  { key: 'render.starfish', group: 'rendering', kind: 'choice', def: 'auto', options: [['off', 'Off'], ['auto', 'Auto'], ['on', 'On']],
    label: 'Neural detail (Starfish)', help: 'A neural network makes the finest detail and clears high-ISO noise. Auto uses it where this phone has proved it and has the memory.', reads: 'WP2 (best producer)', wired: 'Off → th.s.photos.neural false (zoom.js, save.js)' },
  { key: 'render.starfishAt', group: 'rendering', kind: 'choice', def: '100', options: [['100', '100 % and above'], ['always', 'Always']],
    label: 'Starfish at', help: 'Where the neural detail is used. Always also builds the fitted and zoomed-out photo from it: the cleanest look at every size, but slower to settle and heavier on the battery.', reads: 'graph/reach.js (the viewport ladder, proxy.js producer starfish)', wired: 'ui/viewer/viewer.js options → graph/reach.js setStarfishAt' },
  { key: 'render.starfishStrength', group: 'rendering', kind: 'number', def: 75, min: 0, max: 100, step: 5, unit: '%',
    label: 'Starfish strength on new photos', help: 'Where the noise control starts on a photo opened for the first time.', reads: 'WP5 (doc start detail.noise.starfish)' },
  { key: 'render.drafts', group: 'rendering', kind: 'bool', def: true,
    label: 'Quick drafts while you drag', help: 'The photo follows your finger at lower quality and sharpens when you stop. Off: every move waits for the proper preview.', reads: 'WP1/WP10 (P3 drafts)' },
  { key: 'render.hdrPreview', group: 'rendering', kind: 'bool', def: false,
    label: 'HDR preview', help: 'On an HDR screen, the bright parts of the photo glow past white as an HDR export shows them. Where the screen or browser cannot, the photo shows as usual.', reads: 'graph/present.js opts.hdr (present-hdr.js), app/hdr-view.js', wired: 'ui/viewer/graph-draw.js viewport hdr' },
  { key: 'render.pipeline', group: 'rendering', kind: 'choice', def: 'graph', options: [['graph', 'Render graph'], ['classic', 'Classic']], adv: true,
    label: 'Drawing pipeline', help: 'How pictures are made. Classic is the older path, kept for this release in case a phone’s graphics chip disagrees with the new one.', reads: 'app/session.js drawWith (the switch to the graph: a later step)' },
  { key: 'render.fitTier', group: 'rendering', kind: 'choice', def: 'full', options: [['preview', 'Preview'], ['full', 'Full']], adv: true,
    label: 'Fitted photo quality', help: 'Full draws the whole photo from the full-size copy once it is ready. Preview is lighter on memory.', reads: 'WP10 (fitted viewport top tier)' },
  { key: 'render.gpuBudgetMB', group: 'rendering', kind: 'auto', def: 'auto', min: 240, max: 1024, step: 16, unit: 'MB', adv: true,
    label: 'Graphics memory', help: 'How much of the graphics chip the editor plans to use. Auto reads this phone.', reads: 'WP1 (graph/budget.js)' },
  { key: 'render.tileCacheMB', group: 'rendering', kind: 'auto', def: 'auto', min: 64, max: 1024, step: 32, unit: 'MB', adv: true,
    label: 'Tile memory', help: 'Pieces of the picture kept ready, so panning and zooming back are instant.', reads: 'WP1 (graph/cache.js pools)' },
  { key: 'render.threads', group: 'rendering', kind: 'auto', def: 'auto', min: 1, max: 8, step: 1, adv: true,
    label: 'Decoder threads', help: 'Cores used to open RAW files. Auto leaves two free for everything else.', reads: 'WP2 (app/decoder.js)' },
  { key: 'render.wideScreen', group: 'rendering', kind: 'bool', def: P3, adv: true,
    label: 'Wide colour on screen', help: 'Shows Display P3 colour on a screen that has it.', reads: 'WP10/WP3 (view output space)' },
  // Defaults
  { key: 'defaults.look', group: 'defaults', kind: 'choice', def: 'adobe-color', open: true, options: [['adobe-color', 'Adobe Color'], ['shot', 'The camera’s film simulation']],
    label: 'New photos open in', help: 'The look a photo has the first time it opens. You can change it on any photo.', reads: 'WP5 (doc start look.profile)', wired: 'th.s.photos.new_profile (session.js)' },
  { key: 'defaults.noiseByIso', group: 'defaults', kind: 'bool', def: true,
    label: 'Noise reduction by ISO', help: 'A new photo starts with the noise reduction its ISO calls for. Off: it starts at none.', reads: 'WP5', wired: 'th.s.photos.new_noise (session.js)' },
  { key: 'defaults.sharpenByIso', group: 'defaults', kind: 'table', def: [[100, 40], [800, 40], [3200, 40], [12800, 40]], min: 0, max: 150, adv: true,
    label: 'Sharpening by ISO', help: 'Where sharpening starts on a new photo, by its ISO. Between rows it follows the row below.', reads: 'WP5 (doc start detail.sharpen)' },
  { key: 'defaults.autoTone', group: 'defaults', kind: 'bool', def: false,
    label: 'Auto tone on new photos', help: 'A new photo starts with Auto on its Light controls. Undo takes it back.', reads: 'WP5', wired: 'th.s.photos.new_auto (session.js)' },
  { key: 'defaults.lensProfile', group: 'defaults', kind: 'bool', def: true,
    label: 'Correct the lens', help: 'Distortion and vignetting from the lens profile in the RAW file.', reads: 'WP5/WP3 (optics.profile)' },
  { key: 'defaults.ca', group: 'defaults', kind: 'bool', def: true,
    label: 'Remove colour fringes', help: 'Takes out the red and blue edges lenses leave near the corners.', reads: 'WP5/WP3 (optics.ca)' },
  { key: 'defaults.styleOnImport', group: 'defaults', kind: 'choice', def: 'none', open: true, more: 'styles', options: [['none', 'None']],
    label: 'Style on import', help: 'A style put on each photo once, as it comes in. Your styles show here once you have some.', reads: 'WP9 (import) with WP5 applyStyle' },
  { key: 'defaults.cameraStarts', group: 'defaults', kind: 'bool', def: true,
    label: 'Camera and lens starting points', help: 'Starts each photo from what suits its camera and lens.', reads: 'WP5 (starts.js)' },
  // Interface
  { key: 'ui.input', group: 'interface', kind: 'choice', def: 'sliders', options: [['sliders', 'Sliders'], ['dial', 'The dial']],
    label: 'Adjust with', help: 'Sliders in the sheet, or the camera dial at its foot driving the slider you tapped last.', reads: 'WP7 (sheet input mode)' },
  { key: 'ui.hand', group: 'interface', kind: 'choice', def: 'right', options: [['right', 'Right'], ['left', 'Left']],
    label: 'Hand', help: 'Which side the Export key and the sheet’s grabber sit on.', reads: 'WP7 (top bar, sheet)' },
  { key: 'ui.haptics', group: 'interface', kind: 'bool', def: true,
    label: 'Haptics', help: 'A small tick when a control passes its start or reaches an end, and when an export is done. Off when the phone asks for less motion.', reads: 'all UI (app/haptic.js)', wired: 'th.s.photos.haptics (haptic.js)' },
  { key: 'ui.histogram', group: 'interface', kind: 'choice', def: 'rgb', options: [['rgb', 'RGB'], ['luma', 'Luma'], ['waveform', 'Waveform'], ['parade', 'Parade']],
    label: 'Histogram', help: 'What the histogram over the photo shows.', reads: 'WP10 (scopes)' },
  { key: 'ui.clipping', group: 'interface', kind: 'choice', def: 'off', options: [['off', 'Off'], ['on', 'On']],
    label: 'Show clipping', help: 'Marks lost highlights red and lost shadows blue when a photo opens.', reads: 'WP10 (aids.clip)' },
  { key: 'ui.clipThreshold', group: 'interface', kind: 'number', def: 0, min: 0, max: 5, step: 1, adv: true,
    label: 'Clipping threshold', help: 'How many levels from black or white count as clipped.', reads: 'WP10' },
  { key: 'ui.grid', group: 'interface', kind: 'choice', def: 'none', options: [['none', 'None'], ['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['grid', 'Grid']],
    label: 'Grid over the photo', help: 'A guide drawn over the photo while you edit. Crop shows thirds while you drag anyway.', reads: 'WP10 (overlays)' },
  { key: 'ui.sliderAbsolute', group: 'interface', kind: 'bool', def: false, adv: true,
    label: 'Jump to where you touch', help: 'A touch on a slider’s track sets the value there. Off: the value moves from where it is, by how far you drag.', reads: 'WP7 (ui/controls/slider.js env.absolute)' },
  { key: 'ui.sliderSensitivity', group: 'interface', kind: 'number', def: 1, min: 0.5, max: 2, step: 0.1, unit: '×',
    label: 'Slider speed', help: 'How far a value moves for a drag across the whole slider.', reads: 'WP7 (ui/controls/slider.js)' },
  { key: 'ui.doubleTap', group: 'interface', kind: 'choice', def: '100', options: [['100', '100 %'], ['200', '200 %'], ['fit-toggle', 'Fit and back']],
    label: 'Double-tap the photo', help: 'How far in a double-tap goes. 100 % is one sensor pixel to one screen pixel.', reads: 'WP10 (viewer)', wired: '100/200 → th.s.photos.double_tap (zoom.js)' },
  { key: 'ui.twoFingerUndo', group: 'interface', kind: 'bool', def: true,
    label: 'Two-finger tap to undo', help: 'Two fingers tapped on the photo undo; three redo.', reads: 'WP10 (app/taps.js)' },
  { key: 'ui.sheetStart', group: 'interface', kind: 'choice', def: 'peek', options: [['peek', 'Low'], ['half', 'Half']],
    label: 'Tool sheet opens at', help: 'How high the sheet of sliders stands when a photo opens.', reads: 'WP7 (ui/editor/sheet.js)' },
  // Export
  { key: 'export.recipes', group: 'export', kind: 'recipes', def: startRecipes(),
    label: 'Recipes', help: 'Each recipe makes one file. Turn on several to export them all at once.', reads: 'WP4 (Export screen, recipesToJobs)' },
  { key: 'export.method', group: 'export', kind: 'choice', def: 'best', options: [['best', 'Best'], ['classic', 'Classic']],
    label: 'How exports are made', help: 'Best uses Starfish where this phone can; Classic is quicker and never uses it.', reads: 'WP4' },
  { key: 'export.tta', group: 'export', kind: 'choice', def: 1, options: [[1, 'Off'], [4, 'Ultra 4×']], adv: true,
    label: 'Starfish Ultra', help: 'Looks four times and keeps what agrees: cleaner, about four times as long.', reads: 'WP4' },
  { key: 'export.hdr', group: 'export', kind: 'bool', def: false,
    label: 'HDR (Ultra HDR JPEG)', help: 'JPEGs carry a gain map: on an HDR screen the bright parts glow up to 2 stops past white, as the photo holds them; everywhere else the file looks as it does now.', reads: 'app/hdr.js (the gain map), graph/nodes/develop.js output.hdr', wired: 'ui/export/deps.js exportPhoto' },
  { key: 'export.keepScreenOn', group: 'export', kind: 'bool', def: true, adv: true,
    label: 'Keep the screen on while exporting', help: 'An export that runs with the screen off can be stopped by the phone.', reads: 'WP4 (wake lock)' },
  // Storage
  { key: 'storage.cacheMB', group: 'storage', kind: 'number', def: 512, min: 128, max: 4096, step: 128, unit: 'MB',
    label: 'Space for caches', help: 'Full-size copies, kept views and thumbnails. The oldest go first when it is full.', reads: 'WP2/WP9 (OPFS caches, LRU)' },
  { key: 'storage.persist', group: 'storage', kind: 'action', def: null,
    label: 'Keep photos when space is short', help: 'Asks Chrome not to clear this phone’s photos when storage runs low.', reads: '–', wired: 'navigator.storage.persist() (Settings)' },
  { key: 'storage.binDays', group: 'storage', kind: 'number', def: 7, min: 1, max: 30, step: 1, unit: 'days', adv: true,
    label: 'Keep deleted photos for', help: 'Deleted photos can be brought back until then.', reads: 'WP9 (store.js KEEP_DAYS)' },
  { key: 'storage.offline', group: 'storage', kind: 'bool', def: true,
    label: 'Keep Photos for offline use', help: 'Once opened with a signal it works without one. About 13 MB the first time, then only what changed.', reads: 'WP6 (boot.js keepEditor)', wired: 'th.s.photos.offline (boot.js)' },
  // Diagnostics
  { key: 'diag.selfTest', group: 'diagnostics', kind: 'action', def: null,
    label: 'Self-test', help: 'Checks this phone’s pictures against the reference, step by step.', reads: '–', wired: 'opens /lab/selftest/' },
  { key: 'diag.verifyView', group: 'diagnostics', kind: 'action', def: null, adv: true,
    label: 'Check the view now', help: 'Compares the photo on screen with an export of the same place, and says how far apart they are.', reads: '–', wired: 'ui/viewer/verify.js verifyAndShow()' },
  { key: 'diag.timings', group: 'diagnostics', kind: 'bool', def: true, adv: true,
    label: 'Record timings', help: 'How long each step took, kept with the editor’s reports. Never a photo or its name.', reads: 'WP6 (app/timings.js)', wired: 'app/timings.js note()' },
  { key: 'diag.zoomVerify', group: 'diagnostics', kind: 'bool', def: false, adv: true,
    label: 'Check 100 % against export', help: 'At rest, compares the view with an export of the same place and marks the badge.', reads: 'WP10/WP1 (verify.js viewEqualsExport)' },
  { key: 'diag.methods', group: 'diagnostics', kind: 'bool', def: false, adv: true,
    label: 'Methods in compare', help: 'Adds classic, Starfish, Difference and Blind to compare.', reads: 'WP10 (compare)' },
  { key: 'diag.engineBench', group: 'diagnostics', kind: 'action', def: null, adv: true,
    label: 'Engine test page', help: 'The engine’s own benchmarks and checks.', reads: '–', wired: 'opens /lab/engine/' },
];

/** The definition of a key, or undefined. @param {string} key */
export const defOf = (key) => CATALOGUE.find((d) => d.key === key);
