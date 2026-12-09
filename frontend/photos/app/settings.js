// @ts-check
// The editor's settings (docs/design/EDITOR-ARCHITECTURE.md §5): kept in IndexedDB `th-editor-doc` store `settings`
// (key → value, app/db.js), read once at start into memory so `setting(key)` is synchronous, written on each change,
// told as a `change` event. Only values that differ from the default are stored, so a default changed in a later
// release reaches everyone who never touched it. Every value is checked against the catalogue
// (ui/settings/catalogue.js): a wrong one is refused on `set` and ignored on load (a key from a newer release is
// kept as it is, unread, so going back a release loses nothing).
//
// Until the packages that read these land, the old boards and the engine read the shell's `th.s.photos.*` (th/pref.js)
// at the moment of use. So each key with a shell twin is mirrored there as it changes (`BRIDGE`), and a change made on
// the shell's Settings › Photos page since the editor last mirrored is taken in at start: one truth, either side.
import { openDoc as open, request } from './db.js';   // (th-editor-doc)
import { CATALOGUE, defOf, normRecipe } from '../ui/settings/catalogue.js';

/** The settings' own version: each step in `STEPS` takes the stored keys from one version to the next. */
export const VERSION = 1;
const META = '\u0000meta';   // { version, mirror } kept beside the keys (sorts first, never a key of the catalogue)

/** Each shell twin: the editor key, the shell's key (`th.s.<shell>`), the shell's default, and the words each way. */
export const BRIDGE = /** @type {{ key: string, shell: string, def: string, out: (v: any) => string, in: (s: string) => any }[]} */ ([
  { key: 'defaults.look', shell: 'photos.new_profile', def: 'adobe-color', out: (v) => (v === 'shot' ? 'shot' : 'adobe-color'), in: (s) => (s === 'shot' ? 'shot' : 'adobe-color') },
  { key: 'defaults.noiseByIso', shell: 'photos.new_noise', def: 'true', out: String, in: (s) => s !== 'false' },
  { key: 'defaults.autoTone', shell: 'photos.new_auto', def: 'false', out: String, in: (s) => s === 'true' },
  { key: 'ui.haptics', shell: 'photos.haptics', def: 'true', out: String, in: (s) => s !== 'false' },
  { key: 'ui.doubleTap', shell: 'photos.double_tap', def: '100', out: (v) => (v === '200' ? '200' : '100'), in: (s) => (s === '200' ? '200' : '100') },
  { key: 'storage.offline', shell: 'photos.offline', def: 'true', out: String, in: (s) => s !== 'false' },
  { key: 'render.starfish', shell: 'photos.neural', def: 'true', out: (v) => String(v !== 'off'), in: (s) => (s === 'false' ? 'off' : 'auto') },
  { key: 'render.zoomQuality', shell: 'photos.demosaic', def: 'best', out: (v) => (v === 'fast' ? 'faster' : 'best'), in: (s) => (s === 'faster' ? 'fast' : 'best') },
]);

/** The steps from each stored version to the next; step i takes version i to i + 1. Each gets the stored keys (a Map
 * it may change) and the shell's settings to read. Version 0 is a phone that never stored any. */
export const STEPS = /** @type {((kept: Map<string, any>, shell: (k: string) => string | null) => void)[]} */ ([
  // 0 → 1: the first start. What the owner chose on the shell's Settings › Photos page comes in once (§5.1).
  (kept, shell) => { for (const b of BRIDGE) { const s = shell(b.shell); if (s !== null && !kept.has(b.key)) kept.set(b.key, b.in(s)); } },
]);

/** A package's own remembered choice (the Library's columns, a tool's last brush): not in the catalogue, not on the
 * Settings screen, any small JSON value, undefined until set. Named `<package area>.<name>`. */
export const PRIVATE = /^(library|editor|viewer|tools|layers|export|survey)\.[\w.-]{1,48}$/;
const isPrivate = (/** @type {string} */ key) => !defOf(key) && PRIVATE.test(key);

/** The value a key holds when nothing is stored, a fresh copy. @param {string} key */
export function defaultOf(key) {
  const d = defOf(key);
  if (!d) { if (isPrivate(key)) return undefined; throw new RangeError(`No setting ${key}`); }
  return structuredClone(d.def);
}

/** The value checked against its definition and made right: a number put on its step and within its range, a
 * recipe list made whole. Throws a RangeError for a value of the wrong kind or an unknown choice.
 * @param {string} key @param {any} v */
export function validate(key, v) {
  const d = defOf(key);
  if (!d && isPrivate(key)) {
    let text = '';
    try { text = JSON.stringify(v); } catch { /* a cycle, a function */ }
    if (v === undefined || !text || text.length > 4096) throw new RangeError(`${key}: not a small JSON value`);
    return JSON.parse(text);
  }
  if (!d) throw new RangeError(`No setting ${key}`);
  const no = () => new RangeError(`${key}: ${JSON.stringify(v)} is not allowed`);
  const clamp = (/** @type {number} */ n) => {
    const lo = d.min ?? -Infinity, hi = d.max ?? Infinity, step = d.step || 0;
    const c = Math.min(hi, Math.max(lo, n));
    return step ? Math.min(hi, Math.max(lo, Number((Math.round((c - (Number.isFinite(lo) ? lo : 0)) / step) * step + (Number.isFinite(lo) ? lo : 0)).toFixed(6)))) : c;
  };
  switch (d.kind) {
    case 'bool': if (typeof v !== 'boolean') throw no(); return v;
    case 'choice': {
      if (d.options?.some(([o]) => o === v)) return v;
      if (d.open && (typeof v === 'string' && /^[\w.:-]{1,64}$/.test(v) || (typeof v === 'number' && Number.isInteger(v) && v > 0))) return v;   // a profile, style or process id named elsewhere
      throw no();
    }
    case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) throw no(); return clamp(v);
    case 'auto': if (v === 'auto') return v; if (typeof v !== 'number' || !Number.isFinite(v)) throw no(); return clamp(v);
    case 'table': {
      if (!Array.isArray(v) || !v.length || v.length > 12) throw no();
      const rows = v.map((r) => { if (!Array.isArray(r) || r.length !== 2 || !r.every((x) => typeof x === 'number' && Number.isFinite(x))) throw no(); return /** @type {[number, number]} */ ([Math.round(Math.min(102400, Math.max(50, r[0]))), clamp(Math.round(r[1]))]); });
      rows.sort((a, b) => a[0] - b[0]);
      return rows.filter((r, i) => !i || r[0] !== rows[i - 1][0]);
    }
    case 'recipes': {
      if (!Array.isArray(v) || v.length > 24) throw no();
      const seen = new Set();
      return v.map((r, i) => { const n = normRecipe(r, i); while (seen.has(n.id)) n.id = `${n.id}-${i}`; seen.add(n.id); return n; });
    }
    case 'text': if (typeof v !== 'string') throw no(); return v.trim().slice(0, d.max ?? 160);
    default: throw no();   // an action holds no value
  }
}

const values = /** @type {Map<string, any>} */ (new Map());   // what is stored and valid: keys away from their default
let unknown = /** @type {Map<string, any>} */ (new Map());     // kept, unread: a newer release's keys, or invalid now
let meta = { version: VERSION, mirror: /** @type {Record<string, string>} */ ({}) };
/** Changes: `change` with `{ key, value, old }` (a reset tells each key it moved), `ready` once loaded. */
export const events = new EventTarget();
let loaded = false;

/** The value of `key`, at once: its default until `ready` has settled. A copy for a list or table. @param {string} key */
export function setting(key) {
  if (values.has(key)) { const v = values.get(key); return v && typeof v === 'object' ? structuredClone(v) : v; }
  return defaultOf(key);
}
/** Whether `key` is away from its default. @param {string} key */
export const changed = (key) => values.has(key);
/** Every key's value now. @returns {Record<string, any>} */
export const all = () => Object.fromEntries(CATALOGUE.filter((d) => d.kind !== 'action').map((d) => [d.key, setting(d.key)]));
/** Listens to one key's changes (or every key's with '*'); returns the function that stops listening.
 * @param {string} key @param {(value: any, old: any) => void} fn */
export function watch(key, fn) {
  const h = (/** @type {Event} */ e) => { const d = /** @type {CustomEvent} */ (e).detail; if (key === '*' || d.key === key) fn(d.value, d.old); };
  events.addEventListener('change', h);
  return () => events.removeEventListener('change', h);
}

const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
const shellGet = (/** @type {string} */ k) => { try { return localStorage.getItem(`th.s.${k}`); } catch { return null; } };
const shellPut = (/** @type {string} */ k, /** @type {string | null} */ v) => { try { if (v === null) localStorage.removeItem(`th.s.${k}`); else localStorage.setItem(`th.s.${k}`, v); } catch { /* private mode: the shell twin keeps its own */ } };

let chain = /** @type {Promise<any>} */ (Promise.resolve());
/** Writes run one after another, in the order asked, so the last change is the one kept. @param {() => Promise<any>} job */
const queue = (job) => (chain = chain.then(job, job));
/** @param {Record<string, any>} puts key → value (undefined: delete) */
async function write(puts) {
  const d = await open();
  await new Promise((res, rej) => {
    const t = d.transaction('settings', 'readwrite'), s = t.objectStore('settings');
    for (const [k, v] of Object.entries(puts)) if (v === undefined) s.delete(k); else s.put(v, k);
    t.oncomplete = () => res(undefined); t.onabort = t.onerror = () => rej(t.error || new DOMException('The settings were not kept.', 'AbortError'));
  });
}

/** Mirrors a key with a shell twin to `th.s.*` (removed at the shell's default, as the shell's own page does).
 * Returns the meta it changed. @param {string} key */
function mirror(key) {
  const b = BRIDGE.find((x) => x.key === key);
  if (!b) return false;
  const s = b.out(setting(key));
  shellPut(b.shell, s === b.def ? null : s);
  meta.mirror[b.shell] = s;
  return true;
}

/** Reads the stored settings once; runs the steps from the stored version; takes in what the shell's page changed
 * since the last mirror. Settles even when IndexedDB is not there (the defaults stand, nothing is kept). */
async function load() {
  /** @type {Map<string, any>} */
  const kept = new Map();
  let had = false;
  try {
    const d = await open();
    const [keys, vals] = await Promise.all([request(d, 'settings', (s) => s.getAllKeys()), request(d, 'settings', (s) => s.getAll())]);
    keys.forEach((k, i) => { if (k === META) { had = true; meta = { version: 0, mirror: {}, ...vals[i] }; } else kept.set(String(k), vals[i]); });
  } catch (e) { console.warn('settings: not read, the defaults stand', e); loaded = true; events.dispatchEvent(new Event('ready')); return; }
  if (!had) meta = { version: 0, mirror: {} };
  const from = meta.version;
  for (let v = from; v < VERSION && v < STEPS.length; v++) STEPS[v](kept, shellGet);
  for (const [k, v] of kept) {
    try { const ok = validate(k, v); if (!same(ok, defaultOf(k))) values.set(k, ok); } catch { unknown.set(k, v); }
  }
  // the shell's page since the last mirror: its value wins over ours (it is the newer word)
  if (from >= 1) for (const b of BRIDGE) {
    const s = shellGet(b.shell) ?? b.def, last = meta.mirror[b.shell];
    if (last !== undefined && s !== last) { const v = b.in(s); if (same(v, defaultOf(b.key))) values.delete(b.key); else values.set(b.key, v); }
  }
  for (const b of BRIDGE) mirror(b.key);
  try { localStorage.removeItem('th.editor.shell'); } catch { /* none kept */ }   // the old layout's switch (ui.layout, gone 2026-12-02)
  try { for (const k of Object.keys(localStorage)) if (k === 'th.layers.host' || k.startsWith('th.layers.host.')) localStorage.removeItem(k); } catch { /* none kept */ }   // the old layers host's sheet heights and open sections (gone with it)
  meta.version = VERSION;
  const puts = /** @type {Record<string, any>} */ ({ [META]: meta });
  if (from < VERSION) { for (const k of kept.keys()) if (!values.has(k) && !unknown.has(k)) puts[k] = undefined; for (const [k, v] of values) puts[k] = v; }
  else for (const b of BRIDGE) puts[b.key] = values.has(b.key) ? values.get(b.key) : undefined;
  await queue(() => write(puts)).catch((e) => console.warn('settings: the migration was not kept', e));
  loaded = true;
  events.dispatchEvent(new Event('ready'));
}
/** Settles once the stored settings are read (never rejects). */
export const ready = load();
/** Whether `ready` has settled. */
export const isReady = () => loaded;

/** Sets a key: checked, kept in memory at once, written, mirrored, told. Resolves with the value as kept (a number
 * put on its step), once it is written; rejects with a RangeError for a value not allowed (nothing changes).
 * @param {string} key @param {any} v */
export async function set(key, v) {
  const ok = validate(key, v), old = setting(key);
  if (same(ok, old)) return ok;
  const isDef = same(ok, defaultOf(key));
  if (isDef) values.delete(key); else values.set(key, ok);
  const bridged = mirror(key);
  events.dispatchEvent(new CustomEvent('change', { detail: { key, value: setting(key), old } }));
  await queue(() => write({ [key]: isDef ? undefined : ok, ...(bridged ? { [META]: meta } : {}) }));
  return ok;
}

/** Puts keys back to their defaults (every key when none are named): one write, a `change` for each that moved.
 * @param {string[]} [keys] */
export async function reset(keys) {
  const list = keys || CATALOGUE.map((d) => d.key);
  const moved = list.filter((k) => values.has(k));
  const olds = moved.map((k) => setting(k));
  for (const k of moved) values.delete(k);
  let bridged = false;
  for (const k of moved) bridged = mirror(k) || bridged;
  moved.forEach((k, i) => events.dispatchEvent(new CustomEvent('change', { detail: { key: k, value: setting(k), old: olds[i] } })));
  if (moved.length) await queue(() => write({ ...Object.fromEntries(moved.map((k) => [k, undefined])), ...(bridged ? { [META]: meta } : {}) }));
  return moved;
}

/** Everything stored, for a backup file (doc/backup.js `settings.json`): the keys away from their default and the
 * unread ones, with the version they are at. */
export const exported = () => ({ version: VERSION, values: Object.fromEntries([...unknown, ...values]) });
/** Takes a backup's settings in: each key checked, an unknown or wrong one skipped. Returns the keys taken.
 * @param {{ version?: number, values?: Record<string, any> }} file */
export async function imported(file) {
  const kept = new Map(Object.entries(file?.values || {}));
  for (let v = file?.version ?? 0; v < VERSION && v < STEPS.length; v++) STEPS[v](kept, () => null);
  const took = [];
  for (const [k, v] of kept) { if (!defOf(k)) continue; try { await set(k, v); took.push(k); } catch { /* a value this release refuses: left as it is */ } }
  return took;
}

/** Reloads settings from IndexedDB (e.g. after a backup restore), mirrors shell twins, persists mirror meta, and fires `change` for moved keys. */
export async function reload() {
  await ready;
  return queue(async () => {
    const kept = new Map();
    let nextMeta = { version: VERSION, mirror: /** @type {Record<string, string>} */ ({}) };
    try {
      const d = await open();
      const [keys, vals] = await new Promise((res, rej) => {
        const t = d.transaction('settings', 'readonly'), s = t.objectStore('settings'), rk = s.getAllKeys(), rv = s.getAll();
        t.oncomplete = () => res([rk.result, rv.result]);
        t.onabort = t.onerror = () => rej(t.error || new DOMException('The settings were not read.', 'AbortError'));
      });
      keys.forEach((/** @type {IDBValidKey} */ k, /** @type {number} */ i) => {
        if (k === META) {
          const m = vals[i];
          nextMeta = { version: typeof m?.version === 'number' ? m.version : 0, mirror: m?.mirror && typeof m.mirror === 'object' ? { ...m.mirror } : {} };
        } else kept.set(String(k), vals[i]);
      });
    } catch (e) { console.warn('settings: reload failed, keeping current values', e); return; }
    const nextVals = new Map(), nextUnknown = new Map();
    for (const [k, v] of kept) {
      try { const ok = validate(k, v); if (!same(ok, defaultOf(k))) nextVals.set(k, ok); } catch { nextUnknown.set(k, v); }
    }
    const allKeys = new Set([...values.keys(), ...nextVals.keys()]);
    const olds = new Map([...allKeys].map((k) => [k, setting(k)]));
    values.clear();
    for (const [k, v] of nextVals) values.set(k, v);
    unknown = nextUnknown;
    meta = { ...nextMeta, version: VERSION };
    for (const b of BRIDGE) mirror(b.key);
    await write({ [META]: meta }).catch((e) => console.warn('settings: reload mirror was not kept', e));
    for (const k of allKeys) {
      const now = setting(k), old = olds.get(k);
      if (!same(now, old)) events.dispatchEvent(new CustomEvent('change', { detail: { key: k, value: now, old } }));
    }
  });
}

/** For tests: forgets what was read, as a new page would (the stored data stays). */
export function _forget() { values.clear(); unknown = new Map(); meta = { version: VERSION, mirror: {} }; loaded = false; }
/** For tests: reads the store again, as a new page would. */
export const _reload = () => { _forget(); return load(); };
