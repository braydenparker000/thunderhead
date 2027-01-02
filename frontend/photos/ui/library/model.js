// @ts-check
// The Library's index in memory (EDITOR-ARCHITECTURE.md §4.6): every photo's record turned once into a row of what the
// filters, the sorts and Find read (lower-cased words, the day, the camera), so filtering and sorting thousands of
// photos is a loop over plain fields, not over records and dates. A change to one photo re-derives that row alone
// (`touch`); a view (filter + sort + sections) is made again only when something it reads changed. Pure: no page,
// no storage (tests/lab-library-model.test.mjs runs it in node).

/** @typedef {import('../../app/store.js').Photo} Photo */
/** @typedef {'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple'} Label */
/** A filter (a smart collection's rule; the route's `filter`, §3.2). Every part optional; parts combine with "and",
 * the values inside one part with "or".
 * @typedef {{ flag?: ('pick' | 'reject' | 'none')[], rating?: number, labels?: Label[], edited?: boolean, exported?: boolean,
 *   kind?: ('raf' | 'jpeg' | 'stack')[], camera?: string[], lens?: string[], film?: string[], iso?: [number, number], focal?: [number, number],
 *   from?: number, to?: number, collection?: string, keyword?: string[], text?: string, burst?: boolean, missing?: boolean }} Filter */
/** @typedef {{ by: 'taken' | 'added' | 'name' | 'rating', dir: 'asc' | 'desc' }} Sort */
/** @typedef {{ id: string, p: Photo, taken: number, added: number, name: string, rating: number, flag: string, label: Label,
 *   edited: boolean, exported: boolean, kind: 'raf' | 'jpeg' | 'stack', camera: string, lens: string, film: string, iso: number,
 *   mm: number, words: string, day: string, batch: string, keywords: string[], stack: string, burst: string, count: number, missing: boolean, ar: number }} Row `ar`: the tile's width over its height (3:2 until it is read) */
/** @typedef {{ key: string, title: string, start: number, count: number, day?: [string, string, string] }} Section `day`: a day's number, its weekday (or Today) and its month, for its big header */
/** @typedef {{ rows: Row[], sections: Section[], total: number }} View */

export const LABELS = /** @type {Label[]} */ (['red', 'yellow', 'green', 'blue', 'purple']);
export const LABEL_INK = /** @type {Record<Label, string>} */ ({ none: 'transparent', red: '#e8202a', yellow: '#e8c22a', green: '#3fae5a', blue: '#3d7be0', purple: '#9a5ad8' });
export const SORTS = /** @type {{ by: Sort['by'], name: string }[]} */ ([{ by: 'taken', name: 'Capture time' }, { by: 'added', name: 'Import time' }, { by: 'name', name: 'File name' }, { by: 'rating', name: 'Rating' }]);

const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
/** A day as 2026-03-14 in this phone's time. @param {number} t */
export const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** A shutter time as people say it: 1/250, 0.5s, 2s. @param {number} t seconds */
export const shutter = (t) => (!t ? '' : t >= 0.4 ? `${+t.toFixed(1)}s` : `1/${Math.round(1 / t)}`);

/** A photo's row. @param {Photo} p @param {boolean} [missing] its original is not on the phone @returns {Row} */
export function derive(p, missing = false) {
  const s = p.shot, d = new Date(p.taken), kind = p.kind === 'jpeg' ? 'jpeg' : p.kind === 'stack' ? 'stack' : 'raf', film = p.meta?.film || '', kw = p.keywords || [];
  // what Find reads (LibraryPlate.js `words`, kept): the name, kind, camera, lens, how it was shot, the day and month, flag, label, keywords, title, caption
  const words = [p.name, kind, s?.camera, s?.lens, s?.iso ? `iso ${s.iso} iso${s.iso}` : '', s?.f ? `f/${+s.f.toFixed(1)} f${+s.f.toFixed(1)}` : '', s?.mm ? `${Math.round(s.mm)}mm ${Math.round(s.mm)} mm` : '',
    shutter(s?.time || 0), dayOf(p.taken), d.toLocaleDateString('en-US', { month: 'long' }), p.flag === 'none' ? '' : p.flag, p.edited ? 'edited' : '', p.label && p.label !== 'none' ? p.label : '',
    film, ...kw, p.title || '', p.caption || ''].filter(Boolean).join(' ').toLowerCase();
  return { id: p.id, p, taken: p.taken, added: p.added, name: p.name, rating: p.rating || 0, flag: p.flag || 'none', label: p.label || 'none', edited: !!p.edited, exported: !!p.exported, kind,
    camera: s?.camera || '', lens: s?.lens || '', film, iso: s?.iso || 0, mm: s?.mm || 0, words, day: dayOf(p.taken), batch: p.batch || '', keywords: kw, stack: p.stack || '', burst: '', count: 0, missing, ar: p.ar || 1.5 };
}

/** Whether a filter lets everything through. @param {Filter} f */
export const isEmpty = (f) => !Object.entries(f || {}).some(([k, v]) => k !== 'text' ? v != null && !(Array.isArray(v) && !v.length) : !!String(v || '').trim());

/** The test a filter makes. `inCollection(id, collectionId)` answers for manual and smart collections (collections.js).
 * @param {Filter} f @param {{ inCollection?: (row: Row, id: string) => boolean }} [ctx] @returns {(r: Row) => boolean} */
export function compile(f, ctx = {}) {
  const tests = /** @type {((r: Row) => boolean)[]} */ ([]), any = (/** @type {any[] | undefined} */ a) => !!a?.length;
  if (any(f.flag)) { const s = new Set(f.flag); tests.push((r) => s.has(/** @type {any} */ (r.flag))); }
  if (f.rating) { const n = f.rating; tests.push(n < 0 ? (r) => r.rating === 0 : (r) => r.rating >= n); }   // -1: unrated
  if (any(f.labels)) { const s = new Set(f.labels); tests.push((r) => s.has(r.label)); }
  if (f.edited != null) { const e = f.edited; tests.push((r) => r.edited === e); }
  if (f.exported != null) { const e = f.exported; tests.push((r) => r.exported === e); }
  if (any(f.kind)) { const s = new Set(f.kind); tests.push((r) => s.has(r.kind)); }
  if (any(f.camera)) { const s = new Set(f.camera); tests.push((r) => s.has(r.camera)); }
  if (any(f.lens)) { const s = new Set(f.lens); tests.push((r) => s.has(r.lens)); }
  if (any(f.film)) { const s = new Set(f.film); tests.push((r) => s.has(r.film)); }
  if (f.iso) { const [lo, hi] = f.iso; tests.push((r) => r.iso >= lo && r.iso <= hi); }
  if (f.focal) { const [lo, hi] = f.focal; tests.push((r) => r.mm >= lo && r.mm <= hi); }
  if (f.from != null) { const t = f.from; tests.push((r) => r.taken >= t); }
  if (f.to != null) { const t = f.to; tests.push((r) => r.taken <= t); }
  if (f.keyword?.length) { const want = f.keyword.map((k) => k.toLowerCase()); tests.push((r) => want.some((k) => r.keywords.some((x) => x.toLowerCase() === k))); }
  if (f.burst) tests.push((r) => !!r.burst);
  if (f.missing) tests.push((r) => r.missing);
  if (f.collection && ctx.inCollection) { const c = f.collection, inC = ctx.inCollection; tests.push((r) => inC(r, c)); }
  const asked = String(f.text || '').toLowerCase().split(/\s+/).filter(Boolean);   // every word typed is somewhere in what is known
  if (asked.length) tests.push((r) => asked.every((w) => r.words.includes(w)));
  return tests.length === 0 ? () => true : tests.length === 1 ? tests[0] : (r) => tests.every((t) => t(r));
}

const coll = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** The order a sort makes; ties fall back to the capture time, then the id, so an order never wobbles. @param {Sort} s @returns {(a: Row, b: Row) => number} */
export function comparer(s) {
  const k = s.dir === 'asc' ? 1 : -1, tie = (/** @type {Row} */ a, /** @type {Row} */ b) => (a.taken - b.taken) * k || (a.id < b.id ? -k : a.id > b.id ? k : 0);
  if (s.by === 'name') return (a, b) => coll.compare(a.name, b.name) * k || tie(a, b);
  if (s.by === 'rating') return (a, b) => (a.rating - b.rating) * k || tie(a, b);
  if (s.by === 'added') return (a, b) => (a.added - b.added) * k || tie(a, b);
  return tie;
}

/** Marks frames of one burst (EDITOR-ARCHITECTURE.md §6 stacking aside): from one camera, each within a second of the one
 * before, or the camera's frame number running on within three; `burst` is the first frame's id, set only where two or
 * more ran together. @param {Row[]} rows */
export function bursts(rows) {
  const by = [...rows].sort((a, b) => (a.camera < b.camera ? -1 : a.camera > b.camera ? 1 : a.taken - b.taken));   // each camera's frames in time (two shooting at once interleave)
  for (const r of rows) r.burst = '';
  let run = /** @type {Row[]} */ ([]);
  const close = () => { if (run.length > 1) for (const r of run) r.burst = run[0].id; run = []; };
  for (const r of by) {
    const prev = run[run.length - 1], dt = prev ? r.taken - prev.taken : Infinity, sp = prev?.p.meta?.seq || 0, sr = r.p.meta?.seq || 0;
    if (prev && prev.camera === r.camera && r.camera && (dt <= 1000 || (sp && sr === sp + 1 && dt <= 3000))) run.push(r); else { close(); run = [r]; }
  }
  close();
}

const DAY_TITLE = (/** @type {number} */ t, /** @type {number} */ now) => {
  const d = new Date(t), same = (/** @type {Date} */ x) => x.toDateString() === d.toDateString(), today = new Date(now), y = new Date(now - 864e5);
  if (same(today)) return 'Today';
  if (same(y)) return 'Yesterday';
  return d.toLocaleDateString('en-US', now - t < 3e10 ? { weekday: 'long', month: 'long', day: 'numeric' } : { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' });
};
/** A day's header in its three parts: the number, the weekday, the month (with its year once that is not plain). @param {number} t @param {number} now @returns {[string, string, string]} */
const DAY_PARTS = (t, now) => {
  const d = new Date(t), say = (/** @type {Intl.DateTimeFormatOptions} */ o) => d.toLocaleDateString('en-US', o), title = DAY_TITLE(t, now);
  return [String(d.getDate()), /^(Today|Yesterday)$/.test(title) ? title : say({ weekday: 'long' }), now - t < 3e10 ? say({ month: 'long' }) : say({ month: 'long', year: 'numeric' })];
};
/** The view's sections: days by capture time, imports by import time, star counts by rating, one for names.
 * @param {Row[]} rows sorted @param {Sort} sort @param {'day' | 'import'} by @param {number} [now] @returns {Section[]} */
export function sectionsOf(rows, sort, by = 'day', now = Date.now()) {
  const out = /** @type {Section[]} */ ([]), days = sort.by === 'taken' && by === 'day';
  const keyOf = sort.by === 'name' ? () => 'all' : sort.by === 'rating' ? (/** @type {Row} */ r) => `r${r.rating}` : sort.by === 'added' || by === 'import' ? (/** @type {Row} */ r) => r.batch || `a${dayOf(r.added)}` : (/** @type {Row} */ r) => r.day;
  const titleOf = (/** @type {Row} */ r) => sort.by === 'name' ? 'By name' : sort.by === 'rating' ? (r.rating ? `${'★'.repeat(r.rating)}` : 'No stars') : sort.by === 'added' || by === 'import' ? `Imported ${DAY_TITLE(r.added, now).replace(/^[TY](?=oday|esterday)/, (c) => c.toLowerCase())}` : DAY_TITLE(r.taken, now);
  rows.forEach((r, i) => { const k = keyOf(r), last = out[out.length - 1]; if (last && last.key === k) last.count++; else out.push({ key: k, title: titleOf(r), start: i, count: 1, ...(days ? { day: DAY_PARTS(r.taken, now) } : {}) }); });
  return out;
}

/** Every photo's row, kept in step with the store, and the views made of them. */
export class Index {
  constructor() {
    /** @type {Map<string, Row>} */ this.rows = new Map();
    /** @type {Set<string>} */ this.lost = new Set();   // photos whose original is not on the phone
    this.gen = 0;
    /** @type {{ key: string, gen: number, view: View } | null} */ this.memo = null;
  }
  /** Every photo, again (at start, and when the old boards' event says "read the roll again"). @param {Photo[]} photos */
  setAll(photos) { this.rows = new Map(photos.map((p) => [p.id, derive(p, this.lost.has(p.id))])); bursts([...this.rows.values()]); this.gen++; }
  /** These photos changed (or went, when `get` has none of them). Gives the ids whose row changed. @param {string[]} ids @param {(id: string) => Photo | undefined} get */
  touch(ids, get) {
    let burst = false;
    for (const id of ids) {
      const p = get(id), had = this.rows.get(id);
      if (!p) { if (had) { this.rows.delete(id); burst = true; } continue; }
      const r = derive(p, this.lost.has(id));
      if (!had || had.taken !== r.taken || had.camera !== r.camera) burst = true; else { r.burst = had.burst; }
      this.rows.set(id, r);
    }
    if (burst) bursts([...this.rows.values()]);
    this.gen++;
    return ids;
  }
  /** Which originals are missing. @param {Set<string>} have the ids with an original */
  setLost(have) { this.lost = new Set([...this.rows.keys()].filter((id) => !have.has(id))); for (const r of this.rows.values()) r.missing = this.lost.has(r.id); this.gen++; }
  /** The rows a filter lets through, sorted, with closed stacks shown by their top frame (its `count` the stack's size),
   * and the sections. @param {{ filter: Filter, sort: Sort, by?: 'day' | 'import', open?: Set<string>, ctx?: Parameters<typeof compile>[1], key?: string }} q @returns {View} */
  view(q) {
    const key = q.key ?? JSON.stringify([q.filter, q.sort, q.by, [...(q.open || [])]]);
    if (this.memo && this.memo.key === key && this.memo.gen === this.gen) return this.memo.view;
    const test = compile(q.filter, q.ctx), all = [...this.rows.values()], cmp = comparer(q.sort), open = q.open || new Set();
    let rows = all.filter(test).sort(cmp);
    const stacks = new Map(), tops = new Map();
    for (const r of rows) if (r.stack) { stacks.set(r.stack, (stacks.get(r.stack) || 0) + 1); if (r.p.top || !tops.has(r.stack)) { const t = tops.get(r.stack); if (!t || (r.p.top && !t.p.top)) tops.set(r.stack, r); } }
    if (stacks.size) rows = rows.filter((r) => { if (!r.stack) { r.count = 0; return true; } r.count = stacks.get(r.stack); return open.has(r.stack) || tops.get(r.stack) === r; });
    else for (const r of rows) r.count = 0;
    const view = { rows, sections: sectionsOf(rows, q.sort, q.by), total: all.length };
    this.memo = { key, gen: this.gen, view };
    return view;
  }
  /** What the photos hold, for the filter sheet's lists: cameras, lenses, films, keywords (each with its count), ISO and focal ranges. */
  facets() {
    const count = (/** @type {Map<string, number>} */ m, /** @type {string} */ k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
    const cams = new Map(), lenses = new Map(), films = new Map(), kws = new Map();
    let iso = [Infinity, 0], mm = [Infinity, 0];
    for (const r of this.rows.values()) {
      count(cams, r.camera); count(lenses, r.lens); count(films, r.film); for (const k of r.keywords) count(kws, k);
      if (r.iso) iso = [Math.min(iso[0], r.iso), Math.max(iso[1], r.iso)];
      if (r.mm) mm = [Math.min(mm[0], r.mm), Math.max(mm[1], r.mm)];
    }
    const list = (/** @type {Map<string, number>} */ m) => [...m].sort((a, b) => b[1] - a[1] || coll.compare(a[0], b[0])).map(([name, n]) => ({ name, n }));
    return { cameras: list(cams), lenses: list(lenses), films: list(films), keywords: list(kws), iso: iso[1] ? iso : null, focal: mm[1] ? mm : null };
  }
}

/** The filter's parts as chips: each a short text and the filter without it. @param {Filter} f @param {(id: string) => string} [collName] */
export function chips(f, collName = (id) => id) {
  const out = /** @type {{ key: string, text: string, without: Filter }[]} */ ([]), drop = (/** @type {keyof Filter} */ k) => { const g = { ...f }; delete g[k]; return g; };
  const list = (/** @type {string[] | undefined} */ a, /** @type {(s: string) => string} */ name = (s) => s) => (a || []).map(name).join(' or ');
  const FLAG = /** @type {Record<string, string>} */ ({ pick: 'Picks', reject: 'Rejects', none: 'Unflagged' }), KIND = /** @type {Record<string, string>} */ ({ raf: 'RAF', jpeg: 'JPEG', stack: 'Stacks' });
  if (f.flag?.length) out.push({ key: 'flag', text: list(f.flag, (x) => FLAG[x]), without: drop('flag') });
  if (f.rating) out.push({ key: 'rating', text: f.rating < 0 ? 'No stars' : `${'★'.repeat(f.rating)}${f.rating < 5 ? ' or more' : ''}`, without: drop('rating') });
  if (f.labels?.length) out.push({ key: 'labels', text: list(f.labels, (x) => x[0].toUpperCase() + x.slice(1)), without: drop('labels') });
  if (f.edited != null) out.push({ key: 'edited', text: f.edited ? 'Edited' : 'Not edited', without: drop('edited') });
  if (f.exported != null) out.push({ key: 'exported', text: f.exported ? 'Exported' : 'Not exported', without: drop('exported') });
  if (f.kind?.length) out.push({ key: 'kind', text: list(f.kind, (x) => KIND[x]), without: drop('kind') });
  for (const k of /** @type {const} */ (['camera', 'lens', 'film'])) if (f[k]?.length) out.push({ key: k, text: list(f[k]), without: drop(k) });
  if (f.iso) out.push({ key: 'iso', text: `ISO ${f.iso[0]}–${f.iso[1]}`, without: drop('iso') });
  if (f.focal) out.push({ key: 'focal', text: `${f.focal[0]}–${f.focal[1]} mm`, without: drop('focal') });
  if (f.from != null || f.to != null) out.push({ key: 'date', text: `${f.from != null ? dayOf(f.from) : '…'} to ${f.to != null ? dayOf(f.to) : '…'}`, without: (() => { const g = drop('from'); delete g.to; return g; })() });
  if (f.collection) out.push({ key: 'collection', text: collName(f.collection), without: drop('collection') });
  if (f.keyword?.length) out.push({ key: 'keyword', text: list(f.keyword), without: drop('keyword') });
  if (f.burst) out.push({ key: 'burst', text: 'Bursts', without: drop('burst') });
  if (f.missing) out.push({ key: 'missing', text: 'Original missing', without: drop('missing') });
  if (String(f.text || '').trim()) out.push({ key: 'text', text: `“${String(f.text).trim()}”`, without: drop('text') });
  return out;
}
