// @ts-check
// Recipes into files (docs/design/EDITOR-ARCHITECTURE.md §5.2 Recipe, §7.2 `recipesToJobs(recipes, photo)`): plain
// arithmetic, nothing of the page, so node tests it whole. A Recipe is the catalogue's (ui/settings/catalogue.js); what
// it holds the size by percentage or to fit a box, the old upscale switch (kept, not acted on), a subfolder and a name suffix itself; recipes
// saved before that have them in the export screen's `Extra`, by recipe id under `export.extra` (`extraFor` reads it
// where the recipe has none; nothing writes it any more). Each job is one file: its pixel size
// (the long edge the engine is asked for, and the width and height that gives, rounded as the engine rounds), its
// format and what today's engine writes of it, its colour space, sharpening, metadata and its file name from the
// recipe's template.

/** @typedef {import('../settings/catalogue.js').Recipe} Recipe */
/** @typedef {{ mode: 'pct', value: number } | { mode: 'fit', w: number, h: number }} ExtraSize */
/** @typedef {{ size?: ExtraSize, upscale: boolean, folder: string, suffix: string }} Extra */
/** The photo a job is for: its id, file name, the size its export starts from (after the crop), rating and the day
 * it was taken ('2026-11-09', '' when unknown). @typedef {{ id: string, name: string, w: number, h: number, rating?: number, taken?: string }} PhotoInfo */
/** One file. `bits` is what today's engine writes (JPEG 8, PNG 8/16, TIFF 16); `depth` what the recipe asks.
 * @typedef {{ key: string, photo: string, recipe: string, recipeName: string, format: Recipe['format'], ext: string, quality: number,
 *   depth: 8 | 16, bits: 8 | 16, space: Recipe['space'], w: number, h: number, long: number,
 *   sharpen: Recipe['sharpen'], metadata: Recipe['metadata'], location: boolean, file: string, folder: string,
 *   method?: 'best' | 'classic', tta?: 1 | 4, hdr?: boolean, watermark?: any }} Job */

/** The tokens a file-name template may hold, with what each says (shown under the field). */
export const TOKENS = /** @type {[string, string][]} */ ([['{name}', 'photo name'], ['{date}', 'day taken'], ['{seq}', 'number in this export'], ['{recipe}', 'recipe name'], ['{rating}', 'stars'], ['{w}', 'width'], ['{h}', 'height']]);
/** The engine's largest side (the X-Trans sensor's long edge): sizes asked past it are held to it. */
export const MOST = 7725;

/** The recipes a photographer starts from, each with its extra (§5.2: "built-in starters"). @returns {{ recipe: Recipe, extra: Extra }[]} */
export const STARTERS = () => [
  { recipe: rec('full-jpeg', 'Full-size JPEG', 'jpeg', 95, 8, 'srgb', { mode: 'full', value: 0 }, 'none', 'all', '{name}'), extra: extra() },
  { recipe: rec('web-2048', 'Web 2048', 'jpeg', 85, 8, 'srgb', { mode: 'long', value: 2048 }, 'screen', 'copyright', '{name}_{recipe}'), extra: extra({ suffix: '' }) },
  { recipe: rec('insta-45', 'Instagram 4:5', 'jpeg', 90, 8, 'srgb', { mode: 'full', value: 0 }, 'screen', 'copyright', '{name}_ig'), extra: extra({ size: { mode: 'fit', w: 1080, h: 1350 } }) },
  { recipe: rec('print-tiff', 'Print TIFF 16-bit', 'tiff', 100, 16, 'srgb', { mode: 'full', value: 0 }, 'matte', 'all', '{name}_print'), extra: extra({ folder: 'Print' }) },
  { recipe: rec('png', 'PNG', 'png', 100, 8, 'srgb', { mode: 'full', value: 0 }, 'none', 'all', '{name}'), extra: extra() },
];
/** @returns {Recipe} */
function rec(/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ format, /** @type {number} */ quality, /** @type {8 | 16} */ depth, /** @type {any} */ space, /** @type {Recipe['size']} */ size, /** @type {any} */ sharpenFor, /** @type {any} */ metadata, /** @type {string} */ file) {
  return { id, name, on: false, format, quality, depth, space, size, sharpen: { for: sharpenFor, amount: 'standard' }, metadata, location: metadata === 'all', sidecar: false, file };
}

const int = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
const word = (/** @type {any} */ v, /** @type {number} */ n) => (typeof v === 'string' ? v.replace(/[^\w\- ]+/g, '').trim().slice(0, n) : '');
/** An extra made whole (a field missing or wrong takes its start). @param {any} [x] @returns {Extra} */
export function extra(x = {}) {
  const o = x && typeof x === 'object' ? x : {}, s = o.size;
  /** @type {Extra} */
  const out = { upscale: o.upscale === true, folder: word(o.folder, 32), suffix: word(o.suffix, 24) };
  if (s?.mode === 'pct') out.size = { mode: 'pct', value: int(s.value, 1, 400, 50) };
  else if (s?.mode === 'fit') out.size = { mode: 'fit', w: int(s.w, 16, 20000, 2048), h: int(s.h, 16, 20000, 2048) };
  return out;
}

/** The extra a recipe has: its own fields, field by field, else the old `export.extra` entry `legacy` (read only; a recipe
 * with all three of upscale, folder and suffix is whole, and its size is its own). @param {Recipe} r @param {any} [legacy] @returns {Extra} */
export function extraFor(r, legacy) {
  const l = extra(legacy), own = typeof r.upscale === 'boolean' && typeof r.folder === 'string' && typeof r.suffix === 'string', m = r.size.mode;
  /** @type {any} */
  const x = { upscale: typeof r.upscale === 'boolean' ? r.upscale : l.upscale, folder: typeof r.folder === 'string' ? r.folder : l.folder, suffix: typeof r.suffix === 'string' ? r.suffix : l.suffix };
  if (m === 'pct' || m === 'fit') x.size = r.size;
  else if (!own && l.size) x.size = l.size;
  return extra(x);
}
/** A recipe with `p` changed (`size` a recipe's own, `upscale`, `folder`, `suffix`), the old extra `legacy` moved onto it
 * whole first. @param {Recipe} r @param {{ size?: Recipe['size'], upscale?: boolean, folder?: string, suffix?: string }} p @param {any} [legacy] @returns {Recipe} */
export function withExtra(r, p, legacy) {
  const x = extraFor(r, legacy), out = { ...r, upscale: x.upscale, folder: x.folder, suffix: x.suffix };
  if (x.size) out.size = x.size.mode === 'pct' ? { mode: 'pct', value: x.size.value } : { mode: 'fit', value: 0, w: x.size.w, h: x.size.h };
  return { ...out, ...p };
}

/** The size mode a recipe has, with its extra over it: 'full' | 'long' | 'short' | 'mp' | 'pct' | 'fit'. @param {Recipe} r @param {Extra} [x] */
export const sizeMode = (r, x) => (x?.size ? x.size.mode : r.size.mode);

/** The pixel size a recipe makes of a photo W × H: the scale its size mode asks, held to 1 (the engine never upscales;
 * a recipe's stored `upscale` is kept but not acted on), then the long edge rounded and the other side from it, as engine/export.js rounds.
 * @param {Recipe} r @param {Extra | undefined} x @param {number} W @param {number} H @returns {{ w: number, h: number, long: number, scale: number }} */
export function sizeOf(r, x, W, H) {
  const big = Math.max(W, H), small = Math.min(W, H), s = x?.size, v = r.size.value;
  let f = 1;
  if (s?.mode === 'pct') f = s.value / 100;
  else if (s?.mode === 'fit') f = Math.min(s.w / W, s.h / H);
  else if (r.size.mode === 'long') f = v / big;
  else if (r.size.mode === 'short') f = v / small;
  else if (r.size.mode === 'mp') f = Math.sqrt((v * 1e6) / (W * H));
  f = Math.min(1, f);   // never past the photo's own size: the engine holds every export to it (engine/export.js), whatever an old recipe's `upscale` says
  let long = Math.max(1, Math.round(big * f));
  if (long > MOST && long > big) long = Math.max(big, MOST);
  // the engine's own rounding (engine/export.js): the scale from the long edge, each side rounded
  const g = long / big, w = Math.max(1, Math.round(W * g)), h = Math.max(1, Math.round(H * g));
  return { w, h, long, scale: g };
}

/** What the engine writes for a format & depth (engine/files.js): JPEG 8-bit, PNG 8/16-bit, TIFF 16-bit Deflate.
 * @param {Recipe['format']} f @param {8 | 16} [depth] @returns {8 | 16} */
export const bitsOf = (f, depth = 8) => (f === 'tiff' ? 16 : f === 'png' && depth === 16 ? 16 : 8);
/** @param {Recipe['format']} f */
export const extOf = (f) => (f === 'jpeg' ? 'jpg' : f === 'png' ? 'png' : 'tif');

/** A file name from a recipe's template: the tokens filled, anything a file name should not hold made '_', the
 * suffix and the extension added. Never empty. @param {string} template
 * @param {{ name: string, date?: string, seq?: number, recipe?: string, rating?: number, w?: number, h?: number }} c @param {string} [suffix] @param {string} [ext] */
export function fileName(template, c, suffix = '', ext = 'jpg') {
  const stem = c.name.replace(/\.[^.]+$/, '');
  const fill = /** @type {Record<string, string>} */ ({ name: stem, date: c.date || 'undated', seq: String(c.seq ?? 1).padStart(3, '0'), recipe: (c.recipe || '').replace(/\s+/g, '-'), rating: String(c.rating ?? 0), w: String(c.w ?? ''), h: String(c.h ?? '') });
  const out = (template || '{name}').replace(/\{(\w+)\}/g, (m, k) => (k in fill ? fill[k] : m)).concat(suffix ? `_${suffix}` : '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120);
  return `${out || stem || 'photo'}.${ext}`;
}

/** The jobs (one file each) of `recipes` for one photo (§7.2). `o.seq` the photo's number in the export (from 1),
 * `o.extras` each recipe's extra, `o.taken` file names already used (a second file of the same name gets '-2').
 * @param {Recipe[]} recipes @param {PhotoInfo} photo @param {{ seq?: number, extras?: Record<string, any>, taken?: Set<string> }} [o] @returns {Job[]} */
export function recipesToJobs(recipes, photo, o = {}) {
  const taken = o.taken || new Set();
  return recipes.map((r) => {
    const x = extraFor(r, o.extras?.[r.id]), { w, h, long } = sizeOf(r, x, photo.w, photo.h), ext = extOf(r.format);
    let file = fileName(r.file, { name: photo.name, date: photo.taken, seq: o.seq ?? 1, recipe: r.name, rating: photo.rating, w, h }, x.suffix, ext);
    const path = (/** @type {string} */ f) => `${x.folder}/${f}`.toLowerCase();
    for (let n = 2; taken.has(path(file)); n++) file = file.replace(/(-\d+)?\.(\w+)$/, `-${n}.$2`);
    taken.add(path(file));
    const depth = r.format === 'jpeg' ? 8 : r.format === 'tiff' ? 16 : r.depth;
    /** @type {Job} */
    const job = { key: `${photo.id}:${r.id}`, photo: photo.id, recipe: r.id, recipeName: r.name, format: r.format, ext, quality: r.quality,
      depth, bits: bitsOf(r.format, depth), space: r.space, w, h, long, sharpen: { ...r.sharpen },
      metadata: r.metadata, location: r.metadata === 'all' && r.location, file, folder: x.folder };
    if (r.method) job.method = r.method;
    if (r.tta) job.tta = r.tta;
    if (typeof r.hdr === 'boolean') job.hdr = r.hdr;
    if (r.watermark?.text) job.watermark = { ...r.watermark };
    return job;
  });
}
/** Every photo's jobs, numbered in order, names kept apart across the whole export. @param {Recipe[]} recipes @param {PhotoInfo[]} photos @param {Record<string, any>} [extras] */
export function allJobs(recipes, photos, extras = {}) {
  const taken = new Set();
  return photos.flatMap((p, i) => recipesToJobs(recipes, p, { seq: i + 1, extras, taken }));
}

/** About how many bytes a file will take: a TIFF's is near (16-bit, Deflate: about half of 6 bytes a pixel), a JPEG's
 * or PNG's hangs on the picture, so a photograph's typical rate. @param {Job} j */
export function bytesOf(j) {
  const px = j.w * j.h;
  if (j.format === 'tiff') return px * 6 * 0.55;
  if (j.format === 'png') return px * (j.bits === 16 || j.depth === 16 ? 3.8 : 1.9);
  const q = j.quality;
  return px * (q >= 98 ? 1.1 : q >= 93 ? 0.7 : q >= 85 ? 0.42 : q >= 70 ? 0.26 : 0.16);
}

/** The export in figures: N photos × M recipes = K files, the sizes each recipe makes (of the first photo, and whether
 * they differ among the photos), and about how many bytes and output pixels in all. @param {Job[]} jobs */
export function summary(jobs) {
  const photos = new Set(jobs.map((j) => j.photo)), recipes = [...new Set(jobs.map((j) => j.recipe))];
  const per = recipes.map((id) => {
    const of = jobs.filter((j) => j.recipe === id), first = of[0];
    return { recipe: id, name: first.recipeName, w: first.w, h: first.h, varies: of.some((j) => j.w !== first.w || j.h !== first.h), format: first.format, bits: first.bits, space: first.space, bytes: of.reduce((n, j) => n + bytesOf(j), 0) };
  });
  return { photos: photos.size, recipes: recipes.length, files: jobs.length, per, bytes: jobs.reduce((n, j) => n + bytesOf(j), 0), px: jobs.reduce((n, j) => n + j.w * j.h, 0) };
}

/** A job as app/save.js takes it (its `Preset`): 'JPEG' | 'PNG' | 'PNG 16' | 'TIFF 16', print sharpening as Print.
 * @param {Job} j @returns {import('../../app/save.js').Preset} */
export function toPreset(j) {
  const cap = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);
  return { fmt: j.format === 'jpeg' ? 'JPEG' : j.format === 'png' ? (j.bits === 16 ? 'PNG 16' : 'PNG') : 'TIFF 16', long: j.long, q: j.quality,
    meta: j.metadata === 'all' ? 'All' : j.metadata === 'copyright' ? 'Copyright only' : 'None', gps: j.location,
    sharpen: j.sharpen.for === 'none' ? 'Off' : j.sharpen.for === 'screen' ? 'Screen' : 'Print', amt: cap(j.sharpen.amount), space: j.space === 'display-p3' ? 'Display P3' : 'sRGB', ultra: j.tta === 4,
    ...(typeof j.hdr === 'boolean' ? { hdr: j.hdr } : {}), ...(j.watermark?.text ? { watermark: j.watermark } : {}), file: j.file };
}

/** Jobs that one development can make together (today's engine makes every file of a development in one colour
 * space and one way): grouped by space, method and passes, in order. @param {Job[]} jobs @param {{ best: boolean, tta: 1 | 4 }} d */
export function groups(jobs, d) {
  const out = /** @type {Map<string, { space: string, best: boolean, tta: 1 | 4, jobs: Job[] }>} */ (new Map());
  for (const j of jobs) {
    const best = d.best, tta = best ? (j.tta || d.tta) : 1, k = `${j.space}|${best}|${tta}`;   // (a recipe's own `method: 'classic'`, from before 2026-12-12, is not read)
    if (!out.has(k)) out.set(k, { space: j.space, best, tta: /** @type {1 | 4} */ (tta), jobs: [] });
    /** @type {any} */ (out.get(k)).jobs.push(j);
  }
  return [...out.values()];
}

/** "1 photo", "3 files". @param {number} n @param {string} one */
export const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "6000 × 4000". @param {{ w: number, h: number }} s */
export const dims = (s) => `${s.w} × ${s.h}`;
/** "24 MB", "1.4 GB". @param {number} n */
export const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e7 ? `${Math.round(n / 1e6)} MB` : `${Math.max(0.1, n / 1e6).toFixed(1)} MB`);
