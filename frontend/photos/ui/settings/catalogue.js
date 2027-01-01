// @ts-check
// The editor's settings as data (docs/design/EDITOR-ARCHITECTURE.md §5.2): every key with its type, default, range or
// options, page, whether it sits under Advanced, the words the Settings screen shows (docs/design/COPY.md: plain,
// sentence case, no "please") and who reads it. app/settings.js validates against this list and the Settings screen
// (ui/settings/screen.js) is drawn from it, so a key added here is stored, checked, searchable and shown at once.
// `help` says what the name does not; where the name says it all it is `quiet`: searched and read out, not shown.
// `reads` names the package that must honour the key; `wired` says how it is honoured today, if it is.

/** @typedef {'rendering' | 'defaults' | 'interface' | 'export' | 'storage' | 'diagnostics'} GroupId */
/** @typedef {'bool' | 'choice' | 'number' | 'auto' | 'table' | 'recipes' | 'text' | 'action'} Kind */
/** @typedef {{ key: string, group: GroupId, kind: Kind, def: any, label: string, help: string, reads: string,
 *   options?: [string | number, string][], open?: boolean, min?: number, max?: number, step?: number, unit?: string,
 *   placeholder?: string, quiet?: boolean, adv?: boolean, wired?: string, more?: 'styles' }} Def */

/** The pages, in order, with what each holds in a line (read out, and searched; the home shows how each stands now). */
export const GROUPS = /** @type {{ id: GroupId, title: string, line: string, icon: string }[]} */ ([
  { id: 'rendering', title: 'Rendering', line: 'How the photo is shown on this screen', icon: 'tone' },
  { id: 'defaults', title: 'Defaults', line: 'How a photo starts the first time it opens', icon: 'sliders-horizontal' },
  { id: 'interface', title: 'Interface', line: 'Sliders or dial, haptics, histogram, gestures', icon: 'hand-pointing' },
  { id: 'export', title: 'Export recipes', line: 'Sizes, formats and sharpening you export with', icon: 'export' },
  { id: 'storage', title: 'Storage', line: 'Space used, caches, backup to a file', icon: 'disk' },
  { id: 'diagnostics', title: 'Diagnostics', line: 'Self-test, timings, engine', icon: 'waveform' },
]);

/** One export recipe (§5.2).
 * @typedef {{ id: string, name: string, on: boolean, format: 'jpeg' | 'png' | 'tiff', quality: number, depth: 8 | 16,
 *   space: 'srgb' | 'display-p3', size: { mode: 'full' | 'long' | 'short' | 'mp' | 'pct' | 'fit', value: number, w?: number, h?: number },
 *   sharpen: { for: 'none' | 'screen' | 'matte' | 'glossy', amount: 'low' | 'standard' | 'high' },
 *   metadata: 'all' | 'copyright' | 'none', location: boolean, sidecar: boolean, file: string,
 *   hdr?: boolean, watermark?: { text: string, pos?: 'br' | 'bl' | 'tr' | 'tl' | 'c', opacity?: number, scale?: number },
 *   method?: 'best' | 'classic', tta?: 1 | 4, upscale?: boolean, folder?: string, suffix?: string }} Recipe */

/** A recipe's fields and what each may be, for checking and for the recipe page. */
export const RECIPE = {
  format: [['jpeg', 'JPEG'], ['png', 'PNG'], ['tiff', 'TIFF']],
  depth: [[8, '8-bit'], [16, '16-bit']],
  space: [['srgb', 'sRGB'], ['display-p3', 'Display P3']],
  sizeMode: [['full', 'Full size'], ['long', 'Long edge'], ['short', 'Short edge'], ['mp', 'Megapixels']],
  sharpenFor: [['none', 'None'], ['screen', 'Screen'], ['matte', 'Print']],
  sharpenAmount: [['low', 'Low'], ['standard', 'Standard'], ['high', 'High']],
  metadata: [['all', 'All'], ['copyright', 'Copyright only'], ['none', 'None']],
  file: [['{name}', 'Photo name'], ['{name}_{recipe}', 'Photo name and recipe'], ['{date}_{seq}', 'Date and number']],
  method: [['best', 'Best'], ['classic', 'Classic']],
  watermarkPos: [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'Center']],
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
    depth: format === 'jpeg' ? 8 : format === 'tiff' ? 16 : pick(RECIPE.depth, o.depth, 8),
    space: pick(RECIPE.space, o.space, d.space),
    size: mode === 'fit' ? { mode, value: 0, w: num(o.size?.w, 16, 20000, 2048), h: num(o.size?.h, 16, 20000, 2048) }
      : { mode, value: mode === 'full' ? 0 : mode === 'mp' ? num(o.size?.value, 1, 40, 12) : mode === 'pct' ? num(o.size?.value, 1, 400, 50) : num(o.size?.value, 64, 7725, 2048) },
    sharpen: { for: pick([...RECIPE.sharpenFor, ['glossy']], o.sharpen?.for, 'none'), amount: pick(RECIPE.sharpenAmount, o.sharpen?.amount, 'standard') },
    metadata: pick(RECIPE.metadata, o.metadata, 'all'), location: o.location !== false, sidecar: o.sidecar === true,
    file: typeof o.file === 'string' && o.file.trim() && o.file.length <= 60 ? o.file : '{name}',
  };
  const word = (/** @type {string} */ v, /** @type {number} */ n) => v.replace(/[^\w\- ]+/g, '').trim().slice(0, n);
  if (typeof o.upscale === 'boolean') out.upscale = o.upscale;
  if (typeof o.folder === 'string') out.folder = word(o.folder, 32);
  if (typeof o.suffix === 'string') out.suffix = word(o.suffix, 24);
  if (o.method === 'best' || o.method === 'classic') out.method = o.method;
  if (o.tta === 1 || o.tta === 4) out.tta = o.tta;
  if (typeof o.hdr === 'boolean') out.hdr = o.hdr;
  if (o.watermark && typeof o.watermark === 'object') {
    const text = typeof o.watermark.text === 'string' ? o.watermark.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) : '';
    if (text) out.watermark = { text, pos: pick(RECIPE.watermarkPos, o.watermark.pos, 'br'), opacity: num(o.watermark.opacity, 5, 100, 60), scale: num(o.watermark.scale, 1, 10, 3) };
  }
  return out;
}
/** A recipe in a line: "JPEG 95, full size". @param {Recipe} r */
export function recipeLine(r) {
  const size = r.size.mode === 'full' ? 'full size' : r.size.mode === 'mp' ? `${r.size.value} MP` : r.size.mode === 'pct' ? `${r.size.value} %` : r.size.mode === 'fit' ? `${r.size.w} × ${r.size.h}` : `${r.size.value} px ${r.size.mode === 'long' ? 'long' : 'short'} edge`;
  const bits = r.format === 'tiff' ? 16 : r.format === 'png' && r.depth === 16 ? 16 : 8;
  return `${r.format.toUpperCase()}${r.format === 'jpeg' ? ` ${r.quality}` : ` ${bits}-bit`}${r.format === 'jpeg' && r.hdr ? ' HDR' : ''}, ${size}${r.space === 'srgb' ? '' : ', Display P3'}`;
}

/** Every key (§5.2), in the order each page shows them.
 * @type {Def[]} */
export const CATALOGUE = [
  // Rendering
  { key: 'render.hdrPreview', group: 'rendering', kind: 'bool', def: false,
    label: 'HDR preview', help: 'Bright parts glow past white, on a screen that can show it.', reads: 'graph/present.js opts.hdr (present-hdr.js), app/hdr-view.js', wired: 'ui/viewer/graph-draw.js viewport hdr' },
  // Defaults
  { key: 'defaults.look', group: 'defaults', kind: 'choice', def: 'adobe-color', open: true, options: [['adobe-color', 'Adobe Color'], ['shot', 'The camera’s film simulation']],
    label: 'New photos open in', help: 'The look a photo has the first time it opens.', quiet: true, reads: 'WP5 (doc start look.profile)', wired: 'th.s.photos.new_profile (session.js)' },
  { key: 'defaults.noiseByIso', group: 'defaults', kind: 'bool', def: true,
    label: 'Noise reduction by ISO', help: 'Each new photo starts with what its ISO needs.', quiet: true, reads: 'WP5', wired: 'th.s.photos.new_noise (session.js)' },
  { key: 'defaults.autoTone', group: 'defaults', kind: 'bool', def: false,
    label: 'Auto tone on new photos', help: 'Auto sets Light once, as a photo first opens.', quiet: true, reads: 'WP5', wired: 'th.s.photos.new_auto (session.js)' },
  { key: 'defaults.lensProfile', group: 'defaults', kind: 'bool', def: true,
    label: 'Lens correction', help: 'Straight lines and even corners, from the lens profile in the RAW file.', quiet: true, reads: 'WP5/WP3 (optics.profile)' },
  { key: 'defaults.ca', group: 'defaults', kind: 'bool', def: true,
    label: 'Remove color fringes', help: 'The red and blue edges some lenses leave near the corners.', quiet: true, reads: 'WP5/WP3 (optics.ca)' },
  { key: 'defaults.styleOnImport', group: 'defaults', kind: 'choice', def: 'none', open: true, more: 'styles', options: [['none', 'None']],
    label: 'Style on import', help: 'Put on each photo as it comes in.', quiet: true, reads: 'WP9 (import) with WP5 applyStyle' },
  { key: 'defaults.cameraStarts', group: 'defaults', kind: 'bool', def: true,
    label: 'Your camera defaults', help: 'New photos start from the default you saved for their camera and lens.', reads: 'WP5 (starts.js)' },
  // Interface
  { key: 'ui.input', group: 'interface', kind: 'choice', def: 'sliders', options: [['sliders', 'Sliders'], ['dial', 'Dial']],
    label: 'Adjust with', help: 'The dial moves the slider you tapped last.', quiet: true, reads: 'WP7 (sheet input mode)' },
  { key: 'ui.haptics', group: 'interface', kind: 'bool', def: true,
    label: 'Haptics', help: 'A small tick at the start, at each end and when an export is done.', quiet: true, reads: 'all UI (app/haptic.js)', wired: 'th.s.photos.haptics (haptic.js)' },
  { key: 'ui.histogram', group: 'interface', kind: 'choice', def: 'rgb', options: [['rgb', 'RGB'], ['luma', 'Luma'], ['waveform', 'Waveform'], ['parade', 'Parade']],
    label: 'Histogram', help: 'What the histogram over the photo shows.', quiet: true, reads: 'WP10 (scopes)' },
  { key: 'ui.clipping', group: 'interface', kind: 'choice', def: 'off', options: [['off', 'Off'], ['on', 'On']],
    label: 'Show clipping', help: 'Lost highlights in red, lost shadows in blue.', reads: 'WP10 (aids.clip)' },
  { key: 'ui.clipThreshold', group: 'interface', kind: 'number', def: 0, min: 0, max: 5, step: 1, adv: true,
    label: 'Clipping threshold', help: 'How many levels from black or white still count.', reads: 'WP10' },
  { key: 'ui.grid', group: 'interface', kind: 'choice', def: 'none', options: [['none', 'None'], ['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['grid', 'Grid']],
    label: 'Grid over the photo', help: 'Lines drawn over the photo while you edit.', quiet: true, reads: 'WP10 (overlays)' },
  { key: 'ui.sliderAbsolute', group: 'interface', kind: 'bool', def: false, adv: true,
    label: 'Jump to where you touch', help: 'Off, a drag moves the value from where it is.', reads: 'WP7 (ui/controls/slider.js env.absolute)' },
  { key: 'ui.sliderSensitivity', group: 'interface', kind: 'number', def: 1, min: 0.5, max: 2, step: 0.1, unit: '×',
    label: 'Slider speed', help: 'How far a value moves for the same drag.', quiet: true, reads: 'WP7 (ui/controls/slider.js)' },
  { key: 'ui.doubleTap', group: 'interface', kind: 'choice', def: '100', options: [['100', '100 %'], ['200', '200 %'], ['fit-toggle', 'Fit and back']],
    label: 'Double-tap the photo', help: 'At 100 % one pixel of the photo is one of the screen.', quiet: true, reads: 'WP10 (viewer)', wired: '100/200 → th.s.photos.double_tap (zoom.js)' },
  { key: 'ui.twoFingerUndo', group: 'interface', kind: 'bool', def: true,
    label: 'Two-finger tap to undo', help: 'Three fingers redo.', reads: 'WP10 (app/taps.js)', wired: 'app/taps.js hear()' },
  { key: 'ui.sheetStart', group: 'interface', kind: 'choice', def: 'peek', options: [['peek', 'Low'], ['half', 'Half']],
    label: 'Tool sheet opens at', help: 'How high the tools stand when a photo opens.', quiet: true, reads: 'WP7 (ui/editor/sheet.js)' },
  // Export
  { key: 'export.recipes', group: 'export', kind: 'recipes', def: startRecipes(),
    label: 'Recipes', help: 'Every recipe that is on makes a file.', reads: 'WP4 (Export screen, recipesToJobs)' },
  { key: 'export.tta', group: 'export', kind: 'choice', def: 1, options: [[1, 'Off'], [4, 'On']], adv: true,
    label: 'Ultra detail', help: 'Four passes in place of one: cleaner, and about four times as long.', reads: 'WP4' },
  { key: 'export.hdr', group: 'export', kind: 'bool', def: false,
    label: 'Ultra HDR', help: 'Bright parts glow on an HDR screen. Everywhere else the file looks the same.', reads: 'app/hdr.js (the gain map), graph/nodes/develop.js output.hdr', wired: 'ui/export/deps.js exportPhoto' },
  { key: 'export.author', group: 'export', kind: 'text', def: '', max: 120, placeholder: 'Photographer name',
    label: 'Author', help: 'Written into every exported file.', quiet: true, reads: 'app/save.js engineJobs, ui/export/runner.js sidecar' },
  { key: 'export.copyright', group: 'export', kind: 'text', def: '', max: 200, placeholder: '© Year Name',
    label: 'Copyright', help: 'Written into every exported file.', quiet: true, reads: 'app/save.js engineJobs, ui/export/runner.js sidecar' },
  { key: 'export.keepScreenOn', group: 'export', kind: 'bool', def: true, adv: true,
    label: 'Keep the screen on while exporting', help: 'With the screen off the phone may stop an export.', reads: 'WP4 (wake lock)' },
  // Storage
  { key: 'storage.persist', group: 'storage', kind: 'action', def: null,
    label: 'Keep photos when space is short', help: 'Chrome may clear photos when space runs low. This asks it not to.', reads: '–', wired: 'navigator.storage.persist() (Settings)' },
  { key: 'storage.binDays', group: 'storage', kind: 'number', def: 7, min: 1, max: 30, step: 1, unit: 'days', adv: true,
    label: 'Keep deleted photos for', help: 'Until then they can be brought back.', reads: 'WP9 (store.js keepDays)', wired: 'app/store.js keepDays() (the bin cleared at start)' },
  { key: 'storage.offline', group: 'storage', kind: 'bool', def: true,
    label: 'Keep Photos for offline use', help: 'Takes about 13 MB the first time.', reads: 'WP6 (boot.js keepEditor)', wired: 'th.s.photos.offline (boot.js)' },
  // Diagnostics
  { key: 'diag.selfTest', group: 'diagnostics', kind: 'action', def: null,
    label: 'Self-test', help: 'Compares this phone’s pictures with the reference.', reads: '–', wired: 'opens /lab/selftest/' },
  { key: 'diag.verifyView', group: 'diagnostics', kind: 'action', def: null, adv: true,
    label: 'Check the view now', help: 'Compares the screen with an export of the same place.', reads: '–', wired: 'ui/viewer/verify.js verifyAndShow()' },
  { key: 'diag.timings', group: 'diagnostics', kind: 'bool', def: true, adv: true,
    label: 'Record timings', help: 'How long each step took. Never a photo or its name.', reads: 'WP6 (app/timings.js)', wired: 'app/timings.js note()' },
  { key: 'diag.zoomVerify', group: 'diagnostics', kind: 'bool', def: false, adv: true,
    label: 'Check 100 % against export', help: 'Once the view is at rest, checks it and marks the badge.', reads: 'WP10/WP1 (verify.js viewEqualsExport)' },
  { key: 'diag.methods', group: 'diagnostics', kind: 'bool', def: false, adv: true,
    label: 'Methods in compare', help: 'Adds the classic method, the neural network, Difference and Blind.', reads: 'WP10 (compare)' },
  { key: 'diag.engineBench', group: 'diagnostics', kind: 'action', def: null, adv: true,
    label: 'Engine test page', help: 'The engine’s own benchmarks and checks.', reads: '–', wired: 'opens /lab/engine/' },
];

/** The definition of a key, or undefined. @param {string} key */
export const defOf = (key) => CATALOGUE.find((d) => d.key === key);
