// Unit tests for PR 5 Track C: Isolated Export Pipeline (runner.js, export/deps.js, save.js).
// Covers MAX_RETAIN single-large-file retention, paused-cancel OPFS band cleanup, multi-group OPFS
// isolation & finished-blob preservation on pause/fail, render-graph madeAlready(), Library batch
// crop/rotation sizing math, batch Starfish capability & Ultra HDR gating, th-editor-export IDB
// db.close(), and photo-switch isolation (Photo A export while Editor switches to Photo B).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const FRONTEND = pathToFileURL(resolve(ROOT, 'frontend')).href;

// ---- In-memory OPFS mock ----
function createMemoryOpfs() {
  /** @param {string} name */
  const makeDir = (name) => {
    const dirs = new Map();
    const files = new Map();
    const handle = {
      kind: 'directory',
      name,
      _dirs: dirs,
      _files: files,
      async getDirectoryHandle(child, opts = {}) {
        if (dirs.has(child)) return dirs.get(child);
        if (opts.create) { const d = makeDir(child); dirs.set(child, d); return d; }
        throw Object.assign(new Error(`NotFoundError: ${child}`), { name: 'NotFoundError' });
      },
      async getFileHandle(child, opts = {}) {
        if (files.has(child)) return files.get(child);
        if (opts.create) {
          let bytes = new Uint8Array(0);
          let mtime = Date.now();
          const fh = {
            kind: 'file',
            name: child,
            async getFile() {
              return {
                size: bytes.byteLength,
                lastModified: mtime,
                async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
                async text() { return new TextDecoder().decode(bytes); },
              };
            },
            async createWritable() {
              const chunks = [];
              return {
                async write(data) {
                  if (data instanceof Uint8Array) chunks.push(data.slice());
                  else if (ArrayBuffer.isView(data)) chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice());
                  else if (data instanceof ArrayBuffer) chunks.push(new Uint8Array(data).slice());
                  else if (data instanceof Blob) chunks.push(new Uint8Array(await data.arrayBuffer()));
                  else chunks.push(new TextEncoder().encode(String(data)));
                },
                async close() {
                  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
                  bytes = new Uint8Array(total);
                  let off = 0;
                  for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
                  mtime = Date.now();
                },
              };
            },
          };
          files.set(child, fh);
          return fh;
        }
        throw Object.assign(new Error(`NotFoundError: ${child}`), { name: 'NotFoundError' });
      },
      async removeEntry(child) {
        if (dirs.delete(child) || files.delete(child)) return;
        throw Object.assign(new Error(`NotFoundError: ${child}`), { name: 'NotFoundError' });
      },
      async *keys() { for (const k of dirs.keys()) yield k; for (const k of files.keys()) yield k; },
      async *entries() { for (const e of dirs.entries()) yield e; for (const e of files.entries()) yield e; },
      async *values() { for (const v of dirs.values()) yield v; for (const v of files.values()) yield v; },
    };
    return handle;
  };
  return makeDir('root');
}

// ---- Minimal JPEG + EXIF builder for headDims & carry tests ----
function makeJpegWithExif({ w, h, orientation = 1, model = 'X-E5' }) {
  const modelBytes = new TextEncoder().encode(`${model}\0`);
  const entries = 2;
  const ifdStart = 8;
  const dataOff = ifdStart + 2 + entries * 12 + 4;
  const tiff = new Uint8Array(dataOff + modelBytes.length);
  const tv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; tv.setUint16(2, 42, true); tv.setUint32(4, ifdStart, true);
  tv.setUint16(ifdStart, entries, true);
  // Tag 0x0110 Model (ASCII)
  let p = ifdStart + 2;
  tv.setUint16(p, 0x0110, true); tv.setUint16(p + 2, 2, true); tv.setUint32(p + 4, modelBytes.length, true);
  if (modelBytes.length <= 4) tiff.set(modelBytes, p + 8);
  else { tv.setUint32(p + 8, dataOff, true); tiff.set(modelBytes, dataOff); }
  p += 12;
  // Tag 0x0112 Orientation (SHORT)
  tv.setUint16(p, 0x0112, true); tv.setUint16(p + 2, 3, true); tv.setUint32(p + 4, 1, true); tv.setUint16(p + 8, orientation, true);
  p += 12;
  tv.setUint32(p, 0, true);
  const app1Len = 2 + 6 + tiff.length;
  const sofLen = 17;
  const out = new Uint8Array(2 + 2 + app1Len + 2 + sofLen + 2);
  let o = 0;
  out[o++] = 0xff; out[o++] = 0xd8;
  out[o++] = 0xff; out[o++] = 0xe1; out[o++] = app1Len >> 8; out[o++] = app1Len & 255;
  out.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], o); o += 6;
  out.set(tiff, o); o += tiff.length;
  out[o++] = 0xff; out[o++] = 0xc0; out[o++] = sofLen >> 8; out[o++] = sofLen & 255;
  out[o++] = 8; out[o++] = h >> 8; out[o++] = h & 255; out[o++] = w >> 8; out[o++] = w & 255;
  out[o++] = 3;
  o = out.length - 2;
  out[o++] = 0xff; out[o++] = 0xd9;
  return out;
}

// ---- Global browser & module mocks ----
const opfsRoot = createMemoryOpfs();
const lsMap = new Map();
globalThis.localStorage = /** @type {any} */ ({
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => { lsMap.set(k, String(v)); },
  removeItem: (k) => { lsMap.delete(k); },
  clear: () => lsMap.clear(),
  key: (i) => [...lsMap.keys()][i] ?? null,
  get length() { return lsMap.size; },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    storage: { getDirectory: async () => opfsRoot, estimate: async () => ({ quota: 8e9, usage: 1e9 }) },
    canShare: () => true,
  },
});
const downloads = [];
globalThis.document = /** @type {any} */ ({
  visibilityState: 'visible',
  addEventListener: () => {},
  createElement: () => ({ href: '', download: '', click() { downloads.push({ name: this.download, href: this.href }); }, remove() {} }),
  body: { append() {} },
});
globalThis.window = /** @type {any} */ ({ showDirectoryPicker: async () => ({ name: 'PickedFolder' }) });
globalThis.URL.createObjectURL = (b) => `blob:mock/${b.size}`;
globalThis.URL.revokeObjectURL = () => {};

// Track IndexedDB connections for th-editor-export close check
const idbStats = { opened: 0, closed: 0, failNextTx: false, store: new Map() };
globalThis.indexedDB = /** @type {any} */ ({
  open(_name, _ver) {
    const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
    queueMicrotask(() => {
      idbStats.opened++;
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        close() { idbStats.closed++; },
        transaction(_storeName, _mode) {
          const tx = {
            oncomplete: null,
            onabort: null,
            onerror: null,
            objectStore() {
              return {
                get(k) {
                  const q = { result: idbStats.store.get(k), onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (idbStats.failNextTx) { idbStats.failNextTx = false; tx.onabort?.(); }
                    else { q.onsuccess?.(); tx.oncomplete?.(); }
                  });
                  return q;
                },
                put(v, k) {
                  const q = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (idbStats.failNextTx) { idbStats.failNextTx = false; tx.onabort?.(); }
                    else { idbStats.store.set(k, v); q.onsuccess?.(); tx.oncomplete?.(); }
                  });
                  return q;
                },
              };
            },
          };
          return tx;
        },
      };
      req.result = db;
      req.onsuccess?.();
    });
    return req;
  },
});

// Shared controllable state read by mocked ES modules
const M = (/** @type {any} */ (globalThis).__TH_EXPORT_MOCKS__ = {
  settings: new Map([
    ['render.pipeline', 'graph'],
    ['render.starfish', 'auto'],
    ['export.method', 'best'],
    ['export.tta', 1],
    ['export.hdr', false],
    ['export.keepScreenOn', false],
    ['export.recipes', []],
    ['export.extra', {}],
  ]),
  photos: /** @type {any[]} */ ([]),
  heads: new Map(),
  docs: new Map(),
  keptCopies: new Map(),
  activePhoto: /** @type {any} */ (null),
  activeGraph: /** @type {any} */ (null),
  activeDoc: /** @type {any} */ (null),
  activeWhole: /** @type {any} */ (null),
  sessionOpenCalls: /** @type {string[]} */ ([]),
  graphOpened: /** @type {string[]} */ ([]),
  graphClosed: /** @type {string[]} */ ([]),
  sensorSides: new Map(),
  sensorForgotten: /** @type {string[]} */ ([]),
  graphExportHook: /** @type {((args: any) => Promise<any>) | null} */ (null),
  hdrCalls: /** @type {any[]} */ ([]),
  markedExported: /** @type {string[]} */ ([]),
  prefNeural: true,
});

// Register ESM resolver/loader hook so production save.js, deps.js, runner.js run directly in Node!
const LOADER = `
const FRONTEND = ${JSON.stringify(FRONTEND)};
const MOCK_EXPORTS = {
  'session.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const current = () => M.activePhoto;
    export const photo = () => M.activeGraph;
    export const whole = () => M.activeWhole;
    export const pipeline = () => M.settings.get('render.pipeline') === 'classic' ? 'classic' : 'graph';
    export const open = async (id) => { M.sessionOpenCalls.push(id); };
    export const ready = true;
    export const lost = () => false;
    export const LOST = 'lost';
    export const shape = () => M.activePhoto?.shape || [6000, 4000];
    export const state = () => ({ values: { Exposure: M.activeDoc?.edit?.light?.exposure || 0 }, wb: 'As shot', profile: '', masks: [], spots: [] });
    export const edited = (k) => k === 'Exposure' && !!(M.activeDoc?.edit?.light?.exposure);
    export const looks = () => [];
    export const look = () => '';
    export const geo = () => M.activeDoc?.edit?.geometry || null;
    export const alone = async (fn) => fn();
    export const settle = async () => 0;
    export const jpegBand = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  \`,
  'session/edit.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const edit = () => M.activeDoc?.edit || null;
  \`,
  'session/graph.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const pipelineFor = (_id, _kind) => M.settings.get('render.pipeline') === 'classic' ? 'classic' : 'graph';
  \`,
  'store.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const photos = () => M.photos;
    export const jpegHead = async (id) => M.heads.get(id) || new Uint8Array(0);
    export const raw = async (id) => new ArrayBuffer(16);
    export const rawFile = async (id) => new Blob([new Uint8Array(16)]);
    export const urlNow = (id) => 'blob:thumb/' + id;
    export const updateMany = async (patches) => { for (const [id] of patches) M.markedExported.push(id); };
  \`,
  'settings.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const ready = Promise.resolve();
    export const isReady = () => true;
    export const setting = (k) => M.settings.get(k);
    export const set = async (k, v) => { M.settings.set(k, v); };
    export const watch = () => () => {};
  \`,
  'router.js': \`export const go = () => {}; export const back = () => {}; export const overlay = () => () => {}; export const registerScreen = () => {}; export const current = () => null;\`,
  'bus.js': \`export const emit = () => {}; export const on = () => () => {};\`,
  'decoder.js': \`export const jpegBand = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]); export const frame = async () => ({ meta: { fullWidth: 6000, fullHeight: 4000, make: 'FUJIFILM', model: 'X-E5', iso: 160 }, width: 2000, height: 1333, proxy: new Uint16Array(4), mosaic: new Uint16Array(4), dr: 100, settings: '' }); export const stackFrame = frame; export const pictureFrame = async () => ({ meta: { fullWidth: 3000, fullHeight: 2000, picture: true, colorSpace: 'srgb', orientation: 'Normal', wb: [1, 1, 1, 0], iso: 0 }, width: 1000, height: 666, proxy: new Uint16Array(4), picture: null }); export const ask = () => {};\`,
  'eta.js': \`export const estimate = () => null; export const countdown = () => () => 0; export const about = () => ''; export const left = () => '';\`,
  'timings.js': \`export const kept = () => []; export const note = () => {}; export const begin = () => () => {};\`,
  'haptic.js': \`export const tick = () => {};\`,
  'shown.js': \`const M = globalThis.__TH_EXPORT_MOCKS__; export const outSize = () => M.activePhoto?.outSize || null;\`,
  'zoom.js': \`export const releaseViews = () => {};\`,
  'looks.js': \`export const ready = Promise.resolve(); export const get = () => null;\`,
  'starts.js': \`export const startFor = () => null;\`,
  'recipe-map.js': \`export const profileFor = () => -1;\`,
  'copy-kept.js': \`const M = globalThis.__TH_EXPORT_MOCKS__; export const loadKept = async (id) => M.keptCopies.get(id) || null;\`,
  'hdr.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const ultraFiles = async (photo, edit, files, presets, space, hdrDef) => {
      M.hdrCalls.push({ photoId: photo.id, space, hdrDef, count: files.length });
      return files;
    };
  \`,
  'doc/open.js': \`const M = globalThis.__TH_EXPORT_MOCKS__; export const current = () => M.activeDoc;\`,
  'doc/store.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const loadDocAndKind = async (id) => {
      const e = M.docs.get(id);
      return { doc: { schema: 1, photo: id, current: 'v1', variants: [{ id: 'v1', name: 'Main', edit: e }] }, kind: 'raf', fresh: false };
    };
  \`,
  'doc/match.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const editOf = async (id) => (M.activeDoc?.photo === id ? M.activeDoc.edit : M.docs.get(id));
  \`,
  'ui/shell/topbar.js': \`export const topbar = () => ({});\`,
  'ui/shell/sheet.js': \`export const confirmSheet = () => {}; export const openSheet = () => {};\`,
  'ui/motion/edge.js': \`export const edgeDrag = () => () => {};\`,
  'ui/settings/recipes.js': \`export const recipePage = () => ({});\`,
  'ui/settings/rows.js': \`export const toggle = () => ({}); export const segmented = () => ({});\`,
  'th/pref.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const pref = () => '';
    export const prefOn = (k, d) => k === 'photos.neural' ? M.prefNeural : d;
  \`,
  'config.js': \`export const CONFIG = { build: 1, commit: 'abcdef1234567' };\`,
  'lab/engine/profiles.js': \`export const storedSet = async () => undefined; export const unzip = async () => new Map(); export const catalogue = async () => [];\`,
  'lab/engine/graph/index.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const openPhoto = async (source) => {
      M.graphOpened.push(source.id);
      return {
        id: source.id,
        meta: { make: 'FUJIFILM', model: 'X-E5', iso: 160, fullWidth: 6000, fullHeight: 4000, ...(source.kept?.meta || {}) },
        size: (_edit, _lvl) => [6000, 4000],
        close() { M.graphClosed.push(source.id); },
      };
    };
  \`,
  'lab/engine/net-super-store.js': \`
    export const superNow = async () => globalThis.__TH_EXPORT_MOCKS__.superNow || '';
  \`,
  'lab/engine/graph/export.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const exportKey = async (photo, edit, how) => {
      const ev = edit?.light?.exposure ?? 0;
      return photo.id.replace(/\\W/g, '') + '_' + (how.space || 'srgb').replace(/\\W/g, '') + '_' + (how.tier || 'full') + '_' + (how.tta || 1) + '_' + String(ev).replace(/\\W/g, 'm');
    };
    export const exportPhoto = async (photo, edit, jobs, how) => {
      if (M.graphExportHook) return M.graphExportHook({ photo, edit, jobs, how });
      return jobs.map((j) => {
        const spec = j.file(6000, 4000);
        return { blob: new Blob([JSON.stringify({ photo: photo.id, note: spec.note, wide: spec.wide, keptCount: spec.kept?.length || 0 })]), width: 6000, height: 4000, spec };
      });
    };
  \`,
  'lab/engine/graph/nodes/sensor-photo.js': \`
    const M = globalThis.__TH_EXPORT_MOCKS__;
    export const sideOf = (id) => M.sensorSides.get(id) || { source: {} };
    export const remember = (id, src) => { M.sensorSides.set(id, { source: src }); return M.sensorSides.get(id); };
    export const forgetPhoto = (id) => { M.sensorSides.delete(id); M.sensorForgotten.push(id); };
    export const metaOf = (d) => d.meta || {};
  \`,
  'lab/engine/graph/nodes/scene.js': \`export const keepBlocks = () => {};\`,
  'lab/engine/graph/nodes/block-store.js': \`export const blockStore = () => ({});\`,
  'lab/engine/graph/nodes/_noop.js': \`export default {};\`,
};

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('/lab/engine/graph/nodes/')) {
    const file = specifier.slice('/lab/engine/graph/nodes/'.length);
    if (file === 'sensor-photo.js' || file === 'scene.js' || file === 'block-store.js') {
      return { url: 'th-mock:///lab/engine/graph/nodes/' + file, shortCircuit: true };
    }
    return { url: 'th-mock:///lab/engine/graph/nodes/_noop.js', shortCircuit: true };
  }
  if (specifier.startsWith('/lab/') || specifier.startsWith('/th/') || specifier === '/config.js') {
    const rel = specifier.slice(1);
    if (MOCK_EXPORTS[rel]) return { url: 'th-mock:///' + rel, shortCircuit: true };
    return { url: FRONTEND + specifier, shortCircuit: true };
  }
  const resolved = await nextResolve(specifier, context);
  const url = resolved.url;
  const photosMarker = '/frontend/photos/';
  const idx = url.indexOf(photosMarker);
  if (idx !== -1) {
    const sub = url.slice(idx + photosMarker.length);
    if (sub.startsWith('app/') && MOCK_EXPORTS[sub.slice(4)]) return { url: 'th-mock:///' + sub.slice(4), shortCircuit: true };
    if (MOCK_EXPORTS[sub]) return { url: 'th-mock:///' + sub, shortCircuit: true };
  }
  const feMarker = '/frontend/';
  const fidx = url.indexOf(feMarker);
  if (fidx !== -1) {
    const sub = url.slice(fidx + feMarker.length);
    if (MOCK_EXPORTS[sub]) return { url: 'th-mock:///' + sub, shortCircuit: true };
  }
  return resolved;
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('th-mock:///')) {
    const key = url.slice('th-mock:///'.length);
    return { format: 'module', source: MOCK_EXPORTS[key] || 'export default {};', shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(LOADER).toString('base64')}`);

const { emptyEdit } = await import('../frontend/photos/app/doc/schema.js');
const { allJobs, recipesToJobs } = await import('../frontend/photos/ui/export/recipes.js');
const save = await import('../frontend/photos/app/save.js');
const deps = await import('../frontend/photos/ui/export/deps.js');
const runner = await import('../frontend/photos/ui/export/runner.js');

const makeRecipe = (id, over = {}) => ({
  id, name: id, on: true, format: 'jpeg', quality: 90, depth: 8, space: 'srgb',
  size: { mode: 'full', value: 0 }, sharpen: { for: 'none', amount: 'standard' },
  metadata: 'all', location: false, sidecar: false, file: '{name}_{recipe}', ...over,
});

function fakeBlob(bytes) {
  return /** @type {Blob} */ (/** @type {unknown} */ ({ size: bytes, type: 'image/tiff' }));
}

async function listOpfsExportDirs() {
  try {
    const d = await opfsRoot.getDirectoryHandle('export');
    const out = [];
    for await (const k of d.keys()) out.push(k);
    return out.sort();
  } catch { return []; }
}

function resetEnv() {
  lsMap.clear();
  downloads.length = 0;
  M.photos.length = 0;
  M.heads.clear();
  M.docs.clear();
  M.keptCopies.clear();
  M.activePhoto = null;
  M.activeGraph = null;
  M.activeDoc = null;
  M.activeWhole = null;
  M.sessionOpenCalls.length = 0;
  M.graphOpened.length = 0;
  M.graphClosed.length = 0;
  M.sensorSides.clear();
  M.sensorForgotten.length = 0;
  M.graphExportHook = null;
  M.hdrCalls.length = 0;
  M.markedExported.length = 0;
  M.prefNeural = true;
  M.settings.set('render.pipeline', 'graph');
  M.settings.set('render.starfish', 'auto');
  M.settings.set('export.method', 'best');
  M.settings.set('export.tta', 1);
  M.settings.set('export.hdr', false);
  M.settings.set('export.recipes', []);
  M.settings.set('export.extra', {});
  runner.reset();
}

// ============================================================================
// 1. MAX_RETAIN single-large-file retention
// ============================================================================
test('MAX_RETAIN never deletes a single >128 MB 40 MP 16-bit TIFF/PNG blob and keeps newest file', () => {
  const MB = 1 << 20;
  const makeRow = (key, size) => /** @type {any} */ ({ job: { key }, state: 'done', made: { job: { key }, blob: fakeBlob(size), width: 7725, height: 5151 } });

  // Single 180 MB 16-bit TIFF (> 128 MB MAX_RETAIN): MUST stay retained!
  const single = [makeRow('p1:tiff', 180 * MB)];
  runner.trimRetained(single, single[0]);
  assert.ok(single[0].made, 'sole >128 MB blob must NOT be evicted');
  assert.equal(single[0].made.blob.size, 180 * MB);

  // Older 10 MB JPEG + new 180 MB TIFF: evict older 10 MB, retain newest 180 MB!
  const pair = [makeRow('p1:jpg', 10 * MB), makeRow('p1:tiff', 180 * MB)];
  runner.trimRetained(pair, pair[1]);
  assert.equal(pair[0].made, undefined, 'older blob evicted when total exceeds MAX_RETAIN');
  assert.ok(pair[1].made, 'newest >128 MB blob retained');

  // Three blobs: 80 MB + 80 MB + 30 MB -> evict oldest 80 MB so 80 + 30 = 110 MB <= 128 MB stays!
  const trio = [makeRow('a', 80 * MB), makeRow('b', 80 * MB), makeRow('c', 30 * MB)];
  runner.trimRetained(trio, trio[2]);
  assert.equal(trio[0].made, undefined);
  assert.ok(trio[1].made, 'middle blob stays once total drops <= MAX_RETAIN');
  assert.ok(trio[2].made, 'newest blob stays');

  // Out-of-order completion: protect explicit `keep` even when it is earlier in the rows array!
  const ooo = [makeRow('p1:p3', 150 * MB), makeRow('p1:srgb', 20 * MB)];
  runner.trimRetained(ooo, ooo[0]);
  assert.ok(ooo[0].made, 'explicitly protected row stays retained even if earlier in array');
  assert.equal(ooo[1].made, undefined, 'unprotected older row evicted');
});

// ============================================================================
// 2. Multi-group OPFS isolation + finished blobs preserved on pause/fail
// ============================================================================
test('multi-group exports scope OPFS bands per group and preserve Part 1 blobs when Part 2 pauses or fails', async () => {
  resetEnv();
  await save.clearKept();

  // Direct OPFS isolation check: two groups keep independent directories!
  const k1 = await save.keepGraph('group1_srgb', { photoId: 'p1', space: 'srgb', tier: 'best', tta: 1, height: 1000, editHash: 'h1' });
  const k2 = await save.keepGraph('group2_p3', { photoId: 'p1', space: 'display-p3', tier: 'best', tta: 1, height: 1000, editHash: 'h1' });
  const band1 = new Uint16Array(10 * 20 * 4).fill(111);
  const band2 = new Uint16Array(10 * 20 * 4).fill(222);
  await k1.put(0, 10, 20, band1);
  await k2.put(0, 10, 20, band2);
  const dirs = await listOpfsExportDirs();
  assert.equal(dirs.length, 2, `both group dirs coexist in OPFS: ${dirs.join(', ')}`);
  // Clearing group 1 MUST NOT wipe group 2!
  await k1.clear();
  assert.equal((await listOpfsExportDirs()).length, 1, 'clearing group 1 leaves group 2 intact');
  const read2 = await k2.get(0, 10, 20);
  assert.ok(read2 && read2[0] === 222, 'group 2 bands remain readable after group 1 clears');
  await k2.clear();
  assert.deepEqual(await listOpfsExportDirs(), []);

  // Multi-group runner test: Part 1 (sRGB) completes, Part 2 (Display P3) pauses mid-band!
  const e1 = emptyEdit('raf');
  M.photos.push({ id: 'p1', name: 'DSCF0001.RAF', kind: undefined, rating: 3, taken: Date.UTC(2026, 10, 9) });
  M.heads.set('p1', makeJpegWithExif({ w: 6000, h: 4000, model: 'X-E5' }));
  M.docs.set('p1', e1);
  const srgbRec = makeRecipe('web', { space: 'srgb', format: 'jpeg' });
  const p3Rec = makeRecipe('print', { space: 'display-p3', format: 'tiff', depth: 16 });
  M.settings.set('export.recipes', [srgbRec, p3Rec]);

  let partCalls = 0;
  M.graphExportHook = async ({ photo, jobs, how }) => {
    partCalls++;
    if (partCalls === 1) {
      await how.keep?.put(0, 20, 10, new Uint16Array(20 * 10 * 4).fill(7));
      return jobs.map(() => ({ blob: new Blob([new Uint8Array(64)]), width: 6000, height: 4000 }));
    }
    // Part 2 writes partial OPFS band then pauses!
    await how.keep?.put(0, 100, 10, new Uint16Array(100 * 10 * 4).fill(9));
    runner.pause();
    how.signal?.throwIfAborted();
    return [];
  };

  await runner.start({
    photos: [{ id: 'p1', name: 'DSCF0001.RAF', w: 6000, h: 4000, rating: 3, taken: '2026-11-09' }],
    recipes: [srgbRec, p3Rec],
    dest: { kind: 'downloads' },
    best: true,
    tta: 1,
    guess: null,
  });

  assert.equal(runner.run.status, 'paused');
  const row1 = runner.run.rows.find((r) => r.job.recipe === 'web');
  const row2 = runner.run.rows.find((r) => r.job.recipe === 'print');
  assert.equal(row1?.state, 'done', 'Part 1 stays done when Part 2 pauses');
  assert.ok(row1?.made?.blob.size === 64, 'Part 1 finished blob is preserved on pause');
  assert.equal(row2?.state, 'waiting', 'Part 2 returns to waiting on pause');
  const plan = JSON.parse(localStorage.getItem('th.editor.export.run') || 'null');
  assert.deepEqual(plan?.done, ['p1:web'], 'localStorage resume plan records Part 1 as done');
  assert.equal((await listOpfsExportDirs()).length, 1, 'Part 2 OPFS bands are kept while paused');

  // Cancelling the paused export MUST immediately clean up all ~320 MB OPFS bands!
  await runner.cancel();
  assert.equal(runner.run.status, 'cancelled');
  assert.equal(row1?.state, 'done', 'already-saved Part 1 stays done after paused cancel');
  assert.equal(row2?.state, 'stopped', 'waiting Part 2 becomes stopped');
  assert.equal(localStorage.getItem('th.editor.export.run'), null, 'resume plan removed on cancel');
  assert.deepEqual(await listOpfsExportDirs(), [], 'cancelling a paused export cleans up all OPFS bands immediately');

  // Now test Part 1 succeeds, Part 2 FAILS: Part 1 blob stays preserved & Part 2 OPFS bands cleaned up!
  runner.reset();
  partCalls = 0;
  M.graphExportHook = async ({ jobs, how }) => {
    partCalls++;
    if (partCalls === 1) return jobs.map(() => ({ blob: new Blob([new Uint8Array(42)]), width: 6000, height: 4000 }));
    await how.keep?.put(0, 50, 10, new Uint16Array(50 * 10 * 4).fill(3));
    throw new Error('GPU out of memory');
  };
  await runner.start({
    photos: [{ id: 'p1', name: 'DSCF0001.RAF', w: 6000, h: 4000, rating: 3, taken: '2026-11-09' }],
    recipes: [srgbRec, p3Rec],
    dest: { kind: 'downloads' },
    best: true,
    tta: 1,
    guess: null,
  });
  assert.equal(runner.run.status, 'done');
  assert.equal(runner.run.rows[0].state, 'done', 'Part 1 stays done when Part 2 fails');
  assert.equal(runner.run.rows[0].made?.blob.size, 42, 'Part 1 blob preserved on Part 2 failure');
  assert.equal(runner.run.rows[1].state, 'error', 'Part 2 marked error');
  assert.match(runner.run.rows[1].why || '', /GPU out of memory/);
  assert.deepEqual(await listOpfsExportDirs(), [], 'failed export leaves zero OPFS scratch bands');
});

// ============================================================================
// 3. madeAlready() tracks render-graph OPFS band progress
// ============================================================================
test('save.madeAlready() reports real completed band fraction on the render graph (when photo.whole() is null)', async () => {
  resetEnv();
  await save.clearKept();
  const edit = emptyEdit('raf');
  M.photos.push({ id: 'g1', name: 'DSCF1000.RAF' });
  M.docs.set('g1', edit);
  M.activePhoto = { id: 'g1', name: 'DSCF1000.RAF', plain: false };
  M.activeWhole = null; // render graph has no classic photo.whole()!
  M.activeDoc = { photo: 'g1', edit };
  M.activeGraph = { id: 'g1', size: () => [6000, 4000] };

  const held = await save.keepGraph('graphkey_g1', { photoId: 'g1', space: 'srgb', tier: 'best', tta: 1, height: 4000, editHash: (await import('../frontend/photos/app/doc/paths.js')).markOfEdit(edit) });
  await held.put(0, 1000, 10, new Uint16Array(1000 * 10 * 4));
  await held.put(1000, 1000, 10, new Uint16Array(1000 * 10 * 4));

  const frac = await save.madeAlready({ photoId: 'g1', wide: false, ultra: false, best: true, edit });
  assert.equal(frac, 0.5, 'madeAlready returns 2000/4000 = 0.5 on render graph');

  // Bands another network made are not carried on from, so they are not counted either
  M.superNow = 'other-1.01234567';
  assert.equal(await save.madeAlready({ photoId: 'g1', wide: false, ultra: false, best: true, edit }), 0, 'made before another network came');
  M.superNow = '';

  // Changing the edit invalidates the kept-band progress
  const edited = { ...edit, light: { ...edit.light, exposure: 1.25 } };
  const staleFrac = await save.madeAlready({ photoId: 'g1', wide: false, ultra: false, best: true, edit: edited });
  assert.equal(staleFrac, 0, 'madeAlready returns 0 when edit changed since bands were written');

  // Clearing kept bands resets madeAlready to 0
  await save.clearKept();
  assert.equal(await save.madeAlready({ photoId: 'g1', wide: false, ultra: false, best: true, edit }), 0);

  // Direct graphPhoto fallback (OPFS bands without localStorage metadata)
  const gExp = await import('/lab/engine/graph/export.js');
  const k = await gExp.exportKey(M.activeGraph, edit, { tier: 'best', tta: 1, space: 'display-p3' });
  const direct = await save.keepScoped(save.graphBandDir(k));
  await direct.put(0, 1000, 10, new Uint16Array(1000 * 10 * 4));
  const directFrac = await save.madeAlready({ photoId: 'g1', wide: true, ultra: false, best: true, edit, graphPhoto: M.activeGraph });
  assert.equal(directFrac, 0.25, 'direct graph exportKey lookup returns 1000/4000 = 0.25');
  await save.clearKept();
});

// ============================================================================
// 4. Library batch crop & rotation sizing math (pct/short/mp/fit + filenames)
// ============================================================================
test('photoInfos() and croppedSize() respect saved crop & rotation for pct/short/mp/fit dimensions and filenames', async () => {
  resetEnv();
  // Photo rotated 90° (quarter: 1) and cropped to 50% width of portrait box -> 2000 x 6000 -> rounded to CELL=3
  const baseEdit = emptyEdit('raf');
  const rotOnly = { ...baseEdit, geometry: { ...baseEdit.geometry, quarter: 1 } };
  const cropRot = { ...baseEdit, geometry: { ...baseEdit.geometry, quarter: 1, rect: { x: 0, y: 0.25, w: 1, h: 0.5 } } };

  assert.deepEqual(deps.croppedSize(6000, 4000, rotOnly.geometry), [3999, 6000], '90° rotation swaps W and H');
  assert.deepEqual(deps.croppedSize(6000, 4000, cropRot.geometry), [3999, 3000], '90° rotation + 50% height crop');

  // EXIF Orientation 6 (camera portrait) swaps base dimensions before crop
  const headRot = makeJpegWithExif({ w: 6000, h: 4000, orientation: 6 });
  assert.deepEqual(deps.headDims(headRot), { w: 6000, h: 4000, rotated: true });

  M.photos.push(
    { id: 'lib1', name: 'DSCF0100.RAF', meta: { v: 1, w: 6000, h: 4000 }, taken: Date.UTC(2026, 10, 9) },
    { id: 'lib2', name: 'IMG_0200.jpg', kind: 'jpeg', taken: Date.UTC(2026, 10, 9) },
  );
  M.heads.set('lib1', makeJpegWithExif({ w: 6000, h: 4000, orientation: 1 }));
  M.heads.set('lib2', headRot); // JPEG with EXIF Orientation 6 (upright 4000 x 6000), no p.meta yet
  M.docs.set('lib1', cropRot); // cropped & rotated to 3999 x 3000
  M.docs.set('lib2', baseEdit); // upright 4000 x 6000

  const infos = await deps.photoInfos(['lib1', 'lib2']);
  assert.deepEqual([infos[0].w, infos[0].h], [3999, 3000], 'Library RAF reflects saved crop & rotation');
  assert.deepEqual([infos[1].w, infos[1].h], [4000, 6000], 'Library JPEG reflects EXIF orientation from head');

  const rPct = makeRecipe('pct', { size: { mode: 'pct', value: 50 }, file: '{name}_{w}x{h}' });
  const rShort = makeRecipe('short', { size: { mode: 'short', value: 1500 }, file: '{name}_s_{w}x{h}' });
  const rMp = makeRecipe('mp', { size: { mode: 'mp', value: 3 }, file: '{name}_mp_{w}x{h}' });
  const rFit = makeRecipe('fit', { size: { mode: 'fit', value: 0, w: 1080, h: 1350 }, file: '{name}_ig_{w}x{h}' });

  const j1 = recipesToJobs([rPct, rShort, rMp, rFit], infos[0]);
  assert.deepEqual([j1[0].w, j1[0].h, j1[0].file], [2000, 1500, 'DSCF0100_2000x1500.jpg'], 'pct uses cropped dims & filename');
  assert.deepEqual([j1[1].w, j1[1].h, j1[1].file], [2000, 1500, 'DSCF0100_s_2000x1500.jpg'], 'short uses cropped dims & filename');
  assert.deepEqual([j1[2].w, j1[2].h, j1[2].file], [2000, 1500, 'DSCF0100_mp_2000x1500.jpg'], 'mp uses cropped dims & filename');
  assert.deepEqual([j1[3].w, j1[3].h, j1[3].file], [1080, 810, 'DSCF0100_ig_1080x810.jpg'], 'fit uses cropped landscape dims');

  const j2 = recipesToJobs([rFit], infos[1]);
  assert.deepEqual([j2[0].w, j2[0].h, j2[0].file], [900, 1350, 'IMG_0200_ig_900x1350.jpg'], 'fit on portrait JPEG fills 1350 height');
});

// ============================================================================
// 5. Batch Starfish capability & Ultra HDR gating
// ============================================================================
test('starfish() stays enabled for Library RAF batches even when a JPEG was last open, and ultraHdrGate gates classic/JPEG cleanly', async () => {
  resetEnv();
  M.photos.push(
    { id: 'jpg-open', name: 'OPEN.jpg', kind: 'jpeg' },
    { id: 'raf-1', name: 'A.RAF' },
    { id: 'raf-2', name: 'B.RAF' },
  );
  M.docs.set('raf-1', emptyEdit('raf'));
  M.docs.set('raf-2', emptyEdit('raf'));
  M.docs.set('jpg-open', emptyEdit('jpeg'));
  // Last open photo in Editor is a plain JPEG!
  M.activePhoto = { id: 'jpg-open', name: 'OPEN.jpg', plain: true };

  // Library selects two RAFs -> photoInfos + starfish() MUST allow Starfish/Anvil/Ultra!
  await deps.photoInfos(['raf-1', 'raf-2']);
  const rafBatch = await deps.starfish();
  assert.equal(rafBatch.can, true, 'RAFs in Library batch must NOT have Starfish disabled by open JPEG');

  // Mixed batch (RAF + JPEG) -> still enabled with informative note
  await deps.photoInfos(['raf-1', 'jpg-open']);
  const mixed = await deps.starfish();
  assert.equal(mixed.can, true);
  assert.match(mixed.why, /RAW files in this batch/);

  // Single open JPEG -> disabled
  await deps.photoInfos('open');
  const jpegOnly = await deps.starfish();
  assert.equal(jpegOnly.can, false);

  // Ultra HDR gating
  const presets = [
    { fmt: 'JPEG', long: 2048, q: 90, meta: /** @type {const} */ ('All'), gps: false, hdr: true, file: 'a.jpg' },
    { fmt: 'TIFF 16', long: 6000, q: 100, meta: /** @type {const} */ ('All'), gps: false, file: 'a.tif' },
  ];
  const onGraphRaw = deps.ultraHdrGate(presets, { isGraph: true, isPlain: false, hdrDef: false });
  assert.equal(onGraphRaw.applyHdr, true);
  assert.deepEqual(onGraphRaw.notes, [undefined, undefined]);

  const onClassic = deps.ultraHdrGate(presets, { isGraph: false, isPlain: false, hdrDef: false });
  assert.equal(onClassic.applyHdr, false, 'classic pipeline never runs Ultra HDR');
  assert.match(onClassic.notes[0] || '', /render graph/);
  assert.equal(onClassic.notes[1], undefined, 'TIFF preset gets no HDR note');

  const onJpeg = deps.ultraHdrGate(presets, { isGraph: false, isPlain: true, hdrDef: false });
  assert.equal(onJpeg.applyHdr, false, 'plain JPEG never runs Ultra HDR');
  assert.match(onJpeg.notes[0] || '', /requires RAW/);
});

// ============================================================================
// 6. IndexedDB th-editor-export connections always call db.close()
// ============================================================================
test('th-editor-export IndexedDB connections close cleanly on put, get, and abort', async () => {
  idbStats.opened = 0;
  idbStats.closed = 0;
  idbStats.store.clear();

  const picked = await deps.pickFolder();
  assert.equal(picked.name, 'PickedFolder');
  assert.equal(idbStats.opened, 1);
  assert.equal(idbStats.closed, 1, 'pickFolder closes IDB connection after put');

  const saved = await deps.savedFolder();
  assert.equal(saved.name, 'PickedFolder');
  assert.equal(idbStats.opened, 2);
  assert.equal(idbStats.closed, 2, 'savedFolder closes IDB connection after get');

  idbStats.failNextTx = true;
  const aborted = await deps.savedFolder();
  assert.equal(aborted, null);
  assert.equal(idbStats.opened, 3);
  assert.equal(idbStats.closed, 3, 'savedFolder closes IDB connection on tx abort');
});

// ============================================================================
// 7. Photo-switch isolation: exporting Photo A while active photo becomes Photo B
// ============================================================================
test('switching Editor to Photo B mid-export of Photo A never mixes Photo B EXIF/edit/target or hijacks Editor', async () => {
  resetEnv();
  await save.clearKept();

  const editA = { ...emptyEdit('raf'), light: { ...emptyEdit('raf').light, exposure: 1.5 } };
  const editB = { ...emptyEdit('raf'), light: { ...emptyEdit('raf').light, exposure: -2.0 } };
  const headA = makeJpegWithExif({ w: 6000, h: 4000, model: 'MODEL-A' });
  const headB = makeJpegWithExif({ w: 6000, h: 4000, model: 'MODEL-B' });

  M.photos.push(
    { id: 'photo-A', name: 'A.RAF', rating: 5, taken: Date.UTC(2026, 10, 9) },
    { id: 'photo-B', name: 'B.RAF', rating: 1, taken: Date.UTC(2026, 10, 10) },
  );
  M.heads.set('photo-A', headA);
  M.heads.set('photo-B', headB);
  M.docs.set('photo-A', editA);
  M.docs.set('photo-B', editB);

  // Editor starts on Photo A
  M.activePhoto = { id: 'photo-A', name: 'A.RAF', plain: false };
  M.activeDoc = { photo: 'photo-A', edit: editA };
  M.activeGraph = { id: 'photo-A', size: () => [6000, 4000] };

  const srgbRec = makeRecipe('web', { space: 'srgb', format: 'jpeg', sidecar: true });
  const p3Rec = makeRecipe('print', { space: 'display-p3', format: 'tiff', depth: 16 });
  M.settings.set('export.recipes', [srgbRec, p3Rec]);

  const seen = [];
  let partNum = 0;
  M.graphExportHook = async ({ photo, edit, jobs }) => {
    partNum++;
    if (partNum === 1) {
      // Simulate user leaving Export and switching Editor to Photo B MID-EXPORT!
      M.activePhoto = { id: 'photo-B', name: 'B.RAF', plain: false };
      M.activeDoc = { photo: 'photo-B', edit: editB };
      M.activeGraph = { id: 'photo-B', size: () => [6000, 4000] };
    }
    return jobs.map((j) => {
      const spec = j.file(6000, 4000);
      const modelEntry = spec.kept?.find((e) => e.tag === 0x0110);
      const model = modelEntry ? new TextDecoder().decode(modelEntry.data).replace(/\0+$/, '') : '';
      seen.push({ part: partNum, graphId: photo.id, ev: edit.light.exposure, model, note: spec.note });
      return { blob: new Blob([JSON.stringify({ model, note: spec.note })]), width: 6000, height: 4000 };
    });
  };

  await runner.start({
    photos: [{ id: 'photo-A', name: 'A.RAF', w: 6000, h: 4000, rating: 5, taken: '2026-11-09' }],
    recipes: [srgbRec, p3Rec],
    dest: { kind: 'downloads' },
    best: true,
    tta: 1,
    guess: null,
  });

  assert.equal(runner.run.status, 'done');
  assert.equal(seen.length, 2, 'both sRGB and P3 groups exported');
  for (const s of seen) {
    assert.equal(s.graphId, 'export:photo-A', `part ${s.part} rendered on isolated Photo A graph`);
    assert.equal(s.ev, 1.5, `part ${s.part} used Photo A edit (+1.5 EV), never Photo B (-2.0 EV)`);
    assert.equal(s.model, 'MODEL-A', `part ${s.part} carried Photo A EXIF (MODEL-A), never Photo B (MODEL-B)`);
    assert.match(s.note || '', /"Exposure":1\.5/, `part ${s.part} EXIF note reflects Photo A's edit`);
    assert.doesNotMatch(s.note || '', /-2/, `part ${s.part} EXIF note never leaks Photo B's edit`);
  }
  assert.equal(M.activePhoto.id, 'photo-B', 'Editor remained on Photo B and was NEVER hijacked back to Photo A');
  assert.deepEqual(M.sessionOpenCalls, [], 'session.open() was NEVER called by background export');
  assert.deepEqual(M.graphClosed, ['export:photo-A'], 'isolated PhotoGraph was closed cleanly in finally');
  assert.ok(M.sensorForgotten.includes('export:photo-A'), 'isolated sensor-photo side data was cleaned up');

  // Verify XMP sidecar also captured Photo A's snapshotted edit (+1.5 EV), never Photo B's (-2.0 EV)
  const webRow = runner.run.rows.find((r) => r.job.recipe === 'web');
  assert.ok(webRow?.made);
  const side = await runner.sidecar(webRow.made);
  assert.ok(side, 'XMP sidecar produced for recipe with sidecar: true');
  const xml = await side.blob.text();
  assert.match(xml, /crs:Exposure2012="1\.5"/, 'XMP sidecar carries Photo A exposure (1.5), not Photo B (-2)');
  assert.match(xml, /xmp:Rating="5"/, 'XMP sidecar carries Photo A rating (5), not Photo B (1)');
  assert.doesNotMatch(xml, /crs:Exposure2012="-2/);
});

// ============================================================================
// 8. Classic / plain JPEG Ultra HDR gating end-to-end through exportPhoto()
// ============================================================================
test('exportPhoto() gates Ultra HDR cleanly on classic/JPEG targets without calling ultraFiles or corrupting output', async () => {
  resetEnv();
  const edit = emptyEdit('jpeg');
  const hdrRecipe = makeRecipe('hdrweb', { format: 'jpeg', hdr: true, space: 'srgb' });
  M.settings.set('export.recipes', [hdrRecipe]);
  const jobs = recipesToJobs([hdrRecipe], { id: 'j1', name: 'IMG_1.jpg', w: 1200, h: 800 });
  const receivedPresets = [];
  const classicTarget = {
    kind: 'classic',
    id: 'j1',
    plain: true,
    width: 1200,
    height: 800,
    edit,
    head: makeJpegWithExif({ w: 1200, h: 800, model: 'JPEG' }),
    metaCtx: { photo: { id: 'j1', name: 'IMG_1.jpg', kind: 'jpeg' }, defaults: { author: '', copyright: '' }, edit, plain: true },
    runPart: async (presets) => {
      receivedPresets.push(...presets);
      return presets.map(() => ({ file: 'IMG_1_hdrweb.jpg', width: 1200, height: 800, bytes: 32, blob: new Blob([new Uint8Array(32)], { type: 'image/jpeg' }) }));
    },
    close: () => {},
  };
  const made = await deps.exportPhoto(classicTarget, edit, jobs, { photoId: 'j1', head: classicTarget.head, metaCtx: classicTarget.metaCtx });
  assert.equal(made.length, 1);
  assert.equal(M.hdrCalls.length, 0, 'ultraFiles is never called on plain JPEG / classic target');
  assert.equal(receivedPresets[0].hdr, false, 'hdr flag is cleanly gated off before classic development');
  assert.equal(made[0].hdr, false, 'output is never mislabeled as Ultra HDR');
  assert.match(made[0].note || '', /Saved as standard JPEG \(Ultra HDR requires RAW\)/);
});
