// PR 5 Track B persistence, data-loss prevention, cross-photo races, store, router, host & library tests.
// Covers: atomic writeAll + pagehide/visibilitychange flush regardless of drafting, discard() for restore,
// corrupt h.base guards, Process 2->3 history replay vs checkpoint parity, clipboard sync + cross-photo AI mask
// hygiene, Match real shot WB resolution, OPFS per-path write serialization & corrupt RAF rejection, router
// replace key cleanup, host.js async mount race teardown, thumbs.js deferred bitmap close, and grid.js ResizeObserver cleanup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOC } from './helpers/doc.mjs';
import { makeRaf } from './fixtures/make-raf.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const FRONTEND = pathToFileURL(join(ROOT, 'frontend')).href;

// Map browser root-absolute imports (/lab/..., /th/...) to local files so Node can import app/store.js and ui/* directly.
register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('/lab/') || specifier.startsWith('/th/')) {
        return nextResolve(${JSON.stringify(FRONTEND)} + specifier, context);
      }
      return nextResolve(specifier, context);
    }
  `)}`,
);

// Minimal EventTarget/document/localStorage shims installed BEFORE importing open.js so module-level pagehide/visibilitychange listeners register.
const winTarget = new EventTarget();
const docTarget = new EventTarget();
let visState = 'visible';
Object.defineProperty(docTarget, 'visibilityState', { get: () => visState, configurable: true });
/** @type {any} */ (docTarget).documentElement = { dataset: {} };
globalThis.addEventListener = winTarget.addEventListener.bind(winTarget);
globalThis.removeEventListener = winTarget.removeEventListener.bind(winTarget);
globalThis.dispatchEvent = winTarget.dispatchEvent.bind(winTarget);
/** @type {any} */ (globalThis).document = docTarget;
/** @type {any} */ (globalThis).devicePixelRatio = 1;
/** @type {any} */ (globalThis).screen = { width: 390, height: 844 };
/** @type {any} */ (globalThis).innerWidth = 390;
/** @type {any} */ (globalThis).innerHeight = 844;
/** @type {any} */ (globalThis).requestAnimationFrame = (/** @type {any} */ fn) => setTimeout(fn, 0);
/** @type {any} */ (globalThis).cancelAnimationFrame = (/** @type {any} */ id) => clearTimeout(id);
/** @type {any} */ (globalThis).HTMLElement = class {};

const lsMap = new Map();
/** @type {any} */ (globalThis).localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => { lsMap.set(String(k), String(v)); },
  removeItem: (k) => { lsMap.delete(String(k)); },
  clear: () => { lsMap.clear(); },
};

const O = await import(`${DOC}open.js`);
const S = await import(`${DOC}schema.js`);
const H = await import(`${DOC}history.js`);
const PR = await import(`${DOC}process.js`);
const P = await import(`${DOC}paths.js`);
const CB = await import(`${DOC}clipboard.js`);
const L = await import(`${DOC}layers.js`);
const M = await import(`${DOC}match.js`);

test('open.js: uses atomic writeAll and force-flushes on pagehide & visibilitychange even while drafting (hold=true)', async () => {
  let holding = true;
  const calls = { writeAll: 0, saveDoc: 0, saveHistory: 0, lastHistories: /** @type {string[]} */ ([]) };
  const sink = {
    writeAll: async (_doc, hs) => { calls.writeAll++; calls.lastHistories = Object.keys(hs); },
    saveDoc: async () => { calls.saveDoc++; },
    saveHistory: async () => { calls.saveHistory++; },
    hold: () => holding,
  };
  O.adopt(S.emptyDoc('p-atomic', S.emptyEdit(), 1000), {}, { sink });
  O.set('light.exposure', 0.75);
  assert.equal(O.owed(), true);

  // Regular flush respects hold() while a drag/draft is active
  await O.flush();
  assert.equal(calls.writeAll, 0);
  assert.equal(O.owed(), true);

  // pagehide MUST flush atomically via writeAll regardless of hold()
  winTarget.dispatchEvent(new Event('pagehide'));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.writeAll, 1);
  assert.equal(calls.saveDoc, 0, 'atomic writeAll replaces separate saveDoc');
  assert.equal(calls.saveHistory, 0, 'atomic writeAll replaces separate saveHistory');
  assert.deepEqual(calls.lastHistories, ['v1']);
  assert.equal(O.owed(), false);

  // visibilitychange (hidden) ALSO force-flushes regardless of hold()
  O.set('light.contrast', 15);
  assert.equal(O.owed(), true);
  visState = 'hidden';
  docTarget.dispatchEvent(new Event('visibilitychange'));
  await new Promise((r) => setTimeout(r, 10));
  visState = 'visible';
  assert.equal(calls.writeAll, 2);
  assert.equal(O.owed(), false);

  // discard() drops owed changes without writing (Backup Restore safety)
  O.set('light.shadows', 25);
  assert.equal(O.owed(), true);
  O.discard();
  assert.equal(O.current(), null);
  assert.equal(O.owed(), false);
  await O.flush({ force: true });
  assert.equal(calls.writeAll, 2, 'discarded edits were never flushed');
  holding = false;
});

test('open.js: guards corrupt or missing h.base in adopt(), goto(0), and editAtStep(0)', () => {
  const edit = P.setAt(S.emptyEdit(), 'light.exposure', 1.2);
  const doc = S.emptyDoc('p-corrupt', edit, 1000);
  for (const badBase of [null, undefined, 'corrupt', {}, []]) {
    O.adopt(doc, /** @type {any} */ ({ v1: { ops: [{ k: 'set', p: 'light.exposure', v: 1.2, was: 0, t: 1, label: 'Exposure' }], at: 1, base: badBase, checkpoints: {} } }));
    assert.equal(O.goto(0), true);
    assert.equal(O.current()?.edit.light.exposure, 1.2, `fell back cleanly for base=${JSON.stringify(badBase)}`);
    assert.equal(O.editAtStep(0)?.light.exposure, 1.2);
  }
  O.discard();
});

test('process.js: Process 2 -> 3 history migration keeps replay from base and checkpoint jumps bit-for-bit identical', () => {
  const setAll = (e, entries) => Object.entries(entries).reduce((acc, [p, v]) => P.setAt(acc, p, v, S.shell), e);
  const base2 = setAll(
    { ...S.emptyEdit(), process: { v: 2, compat: { push: 'raf' } }, start: { values: { 'light.contrast': 100 }, noise: 10 } },
    { 'detail.noise.luma': 10, 'detail.noise.starfish': 55, 'detail.sharpen.masking': 15 },
  );

  // Build an authentic Process 2 history with rescaled controls, noise.luma, noise.starfish, sharpen.masking, and checkpoints
  const steps = [
    ['light.contrast', 100],
    ['detail.sharpen.radius', 2],
    ['detail.sharpen.masking', 45],
    ['detail.noise.luma', 35],
    ['detail.noise.starfish', 80],
    ['color.mixer.red.h', 100],
    ['color.mixer.red.l', -50],
    ['color.grading.shadows.s', 100],
    ['detail.noise.color', 40],
    ['detail.noise.luma', 60],
  ];
  let cur = base2;
  const ops = [];
  /** @type {Record<number, any>} */
  const checkpoints = {};
  for (let i = 0; i < steps.length; i++) {
    const [p, v] = steps[i];
    const body = H.setOp(cur, p, v);
    cur = H.forward(cur, body);
    ops.push({ ...body, t: i + 1, label: p });
    if (i === 3 || i === 7 || i === steps.length - 1) checkpoints[i + 1] = cur;
  }

  const migrated = PR.historyToLatest({ base: base2, ops, at: ops.length, checkpoints });
  const noCheckpoints = { ...migrated, checkpoints: {} };

  // Every step 0..N replayed from base MUST equal editAt(migrated, i) (which jumps from checkpoints)
  for (let i = 0; i <= ops.length; i++) {
    const fromBase = H.editAt(noCheckpoints, i);
    const withCp = H.editAt(migrated, i);
    assert.deepEqual(fromBase, withCp, `step ${i}: replay from base matches checkpoint jump`);
    assert.equal(fromBase.process.v, 4);
    assert.equal(fromBase.detail.noise.starfish, fromBase.detail.noise.luma, `step ${i}: starfish tracks luma`);
    assert.equal(fromBase.detail.sharpen.masking, 0, `step ${i}: masking stays 0`);
  }
  assert.equal(migrated.base.start?.values['light.contrast'], 74);

  // Walking backward via undo() from tip -> 0 and forward via redo() from 0 -> tip reproduces exact steps
  let back = { history: migrated, edit: H.editAt(migrated, ops.length) };
  for (let i = ops.length - 1; i >= 0; i--) {
    back = /** @type {any} */ (H.undo(back.history, back.edit));
    assert.deepEqual(back.edit, H.editAt(migrated, i), `undo to step ${i}`);
  }
  assert.deepEqual(back.edit, migrated.base);
  let fwd = back;
  for (let i = 1; i <= ops.length; i++) {
    fwd = /** @type {any} */ (H.redo(fwd.history, fwd.edit));
    assert.deepEqual(fwd.edit, H.editAt(migrated, i), `redo to step ${i}`);
  }
});

test('clipboard.js: synchronizes in-memory cache with Library writes and strips cross-photo AI mask raster IDs', () => {
  lsMap.clear();
  let editA = P.setAt(S.emptyEdit(), 'light.exposure', 1.1);
  // Layer 1: AI-only sky mask (should be dropped on cross-photo paste)
  const skyLayer = L.newLayer(editA, 'sky', { raster: { blob: 'ai-photoA-sky001', model: 'skyseg@1', w: 512, h: 341 } });
  editA = { ...editA, layers: [skyLayer] };
  // Layer 2: Mixed radial + AI subject (radial kept, AI subject stripped)
  const mixedLayer = {
    ...L.newLayer(editA, 'radial', { a: [0.5, 0.5, 0.25, 0.25, 0] }),
    adjust: { exposure: 0.6 },
  };
  mixedLayer.mask.items.push(L.newItem('subject', { raster: { blob: 'ai-photoA-subj02', model: 'birefnet@1', w: 512, h: 341 } }, 'I2'));
  // Layer 3: Pure non-AI vector/brush/luma layer (kept intact)
  const vecLayer = L.newLayer({ ...editA, layers: [skyLayer, mixedLayer] }, 'linear', { a: [0.1, 0.2, 0.8, 0.9] });
  vecLayer.mask.items.push(L.newItem('brush', { strokes: [{ id: 1, r: 0.05, feather: 0.5, flow: 1, erase: false, pts: [0.2, 0.3] }] }, 'I2'));
  vecLayer.mask.items.push(L.newItem('luma', { pick: [0.7], range: 25 }, 'I3'));
  editA = { ...editA, layers: [skyLayer, mixedLayer, vecLayer] };

  // 1. Warm up in-memory clipboard with Photo A
  O.adopt(S.emptyDoc('photo-A', editA, 1000), {});
  const clipA = CB.copy({ name: 'DSCF0001.RAF', groups: ['light', 'layers'] });
  assert.equal(CB.held()?.from.photo, 'photo-A');

  // 2. Simulate Library writing a new clip directly to localStorage (and via CB.hold)
  const editB = P.setAt(S.emptyEdit(), 'light.exposure', -0.5);
  const clipB = CB.clipOf(editB, { photo: 'photo-B', name: 'DSCF0002.RAF' }, ['light']);
  localStorage.setItem('th.editor.clip2', JSON.stringify(clipB));
  assert.equal(CB.held()?.from.photo, 'photo-B', 'held() picks up localStorage update after mem warmed up');
  assert.equal(CB.held()?.edit.light?.exposure, -0.5);

  CB.hold(clipA);
  assert.equal(CB.held()?.from.photo, 'photo-A', 'hold() updates both mem and localStorage');

  // 3. Cross-photo paste onto Photo B strips Photo A AI raster IDs, preserves non-AI items
  const docB = S.emptyDoc('photo-B', S.emptyEdit(), 2000);
  const resCross = CB.pasteInto(docB, null, /** @type {any} */ (clipA), ['light', 'layers'], 3000);
  assert.ok(resCross);
  const pastedLayers = resCross.doc.variants[0].edit.layers;
  assert.equal(pastedLayers.length, 2, 'AI-only layer dropped; mixed & non-AI layers kept');
  assert.deepEqual(pastedLayers[0].mask.items.map((m) => m.kind), ['radial'], 'AI subject stripped from mixed layer, radial preserved');
  assert.equal(pastedLayers[0].adjust.exposure, 0.6, 'layer adjustments preserved');
  assert.deepEqual(pastedLayers[1].mask.items.map((m) => m.kind), ['linear', 'brush', 'luma'], 'non-AI items preserved intact');
  assert.equal(JSON.stringify(resCross.doc).includes('ai-photoA-'), false, 'no Photo A OPFS raster IDs leaked into Photo B');
  assert.deepEqual(S.validateEdit(resCross.doc.variants[0].edit).errors, [], 'result is schema-valid');

  // 4. Same-photo paste keeps AI mask items intact
  const sameRes = CB.pasted(S.emptyEdit(), /** @type {any} */ (clipA), ['layers'], { photo: 'photo-A' });
  assert.equal(sameRes.layers.length, 3);
  assert.equal(sameRes.layers[0].mask.items[0].raster?.blob, 'ai-photoA-sky001');
  O.discard();
});

test('match.js: resolves real shot WB from metadata/doc/EXIF instead of hardcoding 5500 K', async () => {
  const unedited = S.emptyEdit();
  // Explicit shot metadata WB
  const wbMeta = await M.shotWbOf({ id: 'p-1', name: 'A.RAF', shot: { time: 0.01, iso: 200, f: 4, temp: 3400, tint: -8 } }, unedited);
  assert.deepEqual(wbMeta, { temp: 3400, tint: -8 });

  // Non-default calibrated WB saved on doc in 'shot' mode
  const calibrated = P.setAt(unedited, 'wb', { mode: 'shot', temp: 6250, tint: 7 });
  const wbDoc = await M.shotWbOf({ id: 'p-2', name: 'B.RAF' }, calibrated);
  assert.deepEqual(wbDoc, { temp: 6250, tint: 7 });

  // Custom WB edit takes precedence over shot WB
  const custom = P.setAt(unedited, 'wb', { mode: 'custom', temp: 4100, tint: 12 });
  const wbCustom = await M.shotWbOf({ id: 'p-3', name: 'C.RAF', shot: { temp: 6800, tint: 4 } }, custom);
  assert.deepEqual(wbCustom, { temp: 4100, tint: 12 });

  // Unknown shot WB falls back cleanly to 5500 K
  const wbFallback = await M.shotWbOf({ id: 'p-unknown', name: 'D.RAF' }, unedited);
  assert.deepEqual(wbFallback, { temp: 5500, tint: 0 });

  // matched() uses refShot.temp/tint when ref is unedited ('shot' mode)
  const out = M.matched(S.emptyEdit(), unedited, { time: 0.01, iso: 200, f: 4, temp: 3200, tint: 5 }, { time: 0.01, iso: 400, f: 4 });
  assert.deepEqual([out.edit.wb.mode, out.edit.wb.temp, out.edit.wb.tint, out.edit.light.exposure], ['custom', 3200, 5, -1]);
});

test('store.js: serializes concurrent OPFS writes per path and rejects corrupt RAF headers while accepting synthetic RAFs', async () => {
  const store = await import('../frontend/photos/app/store.js');

  // 1. Per-key serialization: overlapping ops on same key never run concurrently; errors don't block queued ops
  let activeSame = 0, maxSame = 0;
  const order = [];
  const p1 = store.withPathLock('thumb/p1.jpg', async () => {
    activeSame++; maxSame = Math.max(maxSame, activeSame); order.push('a-start');
    await new Promise((r) => setTimeout(r, 25));
    order.push('a-end'); activeSame--;
    return 'a';
  });
  const p2 = store.withPathLock('thumb/p1.jpg', async () => {
    activeSame++; maxSame = Math.max(maxSame, activeSame); order.push('b-start');
    await new Promise((r) => setTimeout(r, 10));
    order.push('b-fail'); activeSame--;
    throw new Error('transient');
  });
  const p3 = store.withPathLock('thumb/p1.jpg', async () => {
    activeSame++; maxSame = Math.max(maxSame, activeSame); order.push('c-start');
    await new Promise((r) => setTimeout(r, 5));
    order.push('c-end'); activeSame--;
    return 'c';
  });
  assert.equal(await p1, 'a');
  await assert.rejects(p2, /transient/);
  assert.equal(await p3, 'c');
  assert.equal(maxSame, 1, 'same-path operations never overlapped');
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-fail', 'c-start', 'c-end']);

  // Distinct keys still run in parallel
  let activeDiff = 0, maxDiff = 0;
  await Promise.all([
    store.withPathLock('thumb/x.jpg', async () => { activeDiff++; maxDiff = Math.max(maxDiff, activeDiff); await new Promise((r) => setTimeout(r, 20)); activeDiff--; }),
    store.withPathLock('thumb/y.jpg', async () => { activeDiff++; maxDiff = Math.max(maxDiff, activeDiff); await new Promise((r) => setTimeout(r, 20)); activeDiff--; }),
  ]);
  assert.equal(maxDiff, 2, 'different paths execute concurrently');

  // 2. RAF validation: accepts synthetic makeRaf() fixture, rejects corrupt RAFs
  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const validRaf = makeRaf(minimalJpeg, { filler: 128 });
  assert.ok(store.embedded(validRaf.buffer), 'valid synthetic RAF accepted');

  // Garbage bytes
  assert.equal(store.embedded(new Uint8Array(256).buffer), null, 'zeroed RAF rejected');
  // Partial magic (only FUJIFILM, missing CCD-RAW)
  const badMagic = validRaf.slice();
  badMagic.set(new TextEncoder().encode('FUJIFILMXXXXXXX'), 0);
  assert.equal(store.embedded(badMagic.buffer), null, 'non-FUJIFILMCCD-RAW magic rejected');
  // Out-of-bounds offset/length
  const badBounds = validRaf.slice();
  new DataView(badBounds.buffer).setUint32(84, badBounds.byteLength + 10);
  assert.equal(store.embedded(badBounds.buffer), null, 'out-of-bounds JPEG offset rejected');
  // Non-JPEG payload at embedded offset
  const badJpeg = validRaf.slice();
  const off = new DataView(badJpeg.buffer).getUint32(84);
  badJpeg[off] = 0x00; badJpeg[off + 1] = 0x00;
  assert.equal(store.embedded(badJpeg.buffer), null, 'non-JPEG preview payload rejected');
});

test('router.js: go(route, { replace: true }) drops old screen keys and closes overlays without breaking partial replace()', async () => {
  const hist = [{ state: null, url: '/photos/' }];
  let idx = 0;
  /** @type {any} */ (globalThis).location = { search: '', origin: 'http://test.local', href: 'http://test.local/photos/', replace: () => {} };
  /** @type {any} */ (globalThis).history = {
    get state() { return hist[idx]?.state ?? null; },
    pushState: (state, _t, url) => { hist.splice(idx + 1); hist.push({ state, url }); idx = hist.length - 1; },
    replaceState: (state, _t, url) => { hist[idx] = { state, url }; },
    back: () => { if (idx > 0) idx--; },
    go: (n) => { idx = Math.max(0, Math.min(hist.length - 1, idx + n)); },
  };
  Object.defineProperty(globalThis, 'navigator', { value: { userActivation: { isActive: true } }, configurable: true });
  const R = await import(`../frontend/photos/app/router.js?t=${Date.now()}`);
  R.start();

  // Navigate to editor in compare mode with variant + overlay
  R.go({
    screen: 'editor', photo: 'p1', variant: 'v2', tool: 'crop', mode: 'compare',
    compare: { a: { kind: 'original', id: 'original' }, b: { kind: 'variant', id: 'v2' }, layout: 'split-v' },
  });
  let overlayClosedWhy = '';
  R.overlay('sheet', 'more', { onClose: (why) => { overlayClosedWhy = why; } });

  // Partial replace (no `screen`) preserves existing editor keys
  R.replace({ tool: 'color' });
  assert.equal(R.current().screen, 'editor');
  assert.equal(/** @type {any} */ (R.current()).photo, 'p1');
  assert.equal(/** @type {any} */ (R.current()).tool, 'color');

  // Full go(..., { replace: true }) to another screen MUST drop all old editor keys and close overlays
  R.go({ screen: 'settings', page: 'storage' }, { replace: true });
  const now = R.current();
  assert.deepEqual(now, { screen: 'settings', page: 'storage' });
  assert.equal('photo' in now, false);
  assert.equal('tool' in now, false);
  assert.equal('compare' in now, false);
  assert.equal('variant' in now, false);
  assert.equal(overlayClosedWhy, 'navigate');
});

test('host.js: async mount race does not mark mounted early and tears down superseded mounts cleanly', async () => {
  // Minimal DOM mock sufficient for ui/shell/host.js and ui/motion/motion.js
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      id: '',
      hidden: false,
      inert: false,
      style: /** @type {Record<string, string>} */ ({}),
      dataset: /** @type {Record<string, string>} */ ({}),
      children: /** @type {any[]} */ ([]),
      attrs: new Map(),
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
      getAttribute(k) { return this.attrs.get(k) ?? null; },
      removeAttribute(k) { this.attrs.delete(k); },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 }),
      animate: () => ({ finished: Promise.resolve(), cancel() {} }),
    };
    return el;
  };
  /** @type {any} */ (docTarget).createElement = (tag) => makeEl(tag);
  /** @type {any} */ (docTarget).createElementNS = (_ns, tag) => makeEl(tag);
  /** @type {any} */ (docTarget).createTextNode = (t) => ({ textContent: t });
  /** @type {any} */ (globalThis).matchMedia = () => ({ matches: true });
  /** @type {any} */ (globalThis).sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };

  const R = await import('../frontend/photos/app/router.js');
  const host = await import('../frontend/photos/ui/shell/host.js');
  const container = makeEl('div');
  host.frame(/** @type {any} */ (container));

  /** @type {string[]} */
  const log = [];
  let resolveA1 = () => {};
  let mountCountA = 0;
  R.registerScreen('export', {
    keep: false,
    mount: async (el, r) => {
      const n = ++mountCountA;
      log.push(`A.mount.start#${n}`);
      el.append(makeEl('span'));
      if (n === 1) await new Promise((res) => { resolveA1 = res; });
      log.push(`A.mount.end#${n}:${/** @type {any} */ (r).photos}`);
    },
    unmount: () => { log.push('A.unmount'); },
    restore: () => { log.push('A.restore'); },
    route: (r) => { log.push(`A.route:${/** @type {any} */ (r).photos}`); },
    save: () => { log.push('A.save'); return {}; },
  });
  R.registerScreen('settings', {
    keep: false,
    mount: async () => { log.push('B.mount'); },
    unmount: () => { log.push('B.unmount'); },
    restore: () => { log.push('B.restore'); },
    route: () => { log.push('B.route'); },
  });

  // Start mounting A (export), which awaits resolveA1
  const pA = host.showFirst({ screen: 'export', photos: 'open' });
  await Promise.resolve();
  assert.deepEqual(log, ['A.mount.start#1'], 'restore/route have not run before mount completes');

  // While A is still awaiting mount, navigate away to B (settings)
  R.go({ screen: 'settings', page: 'storage' }, { replace: true });
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(log.includes('B.mount') && log.includes('B.route'), 'B mounted and routed');
  assert.equal(log.includes('A.save'), false, 'save() not called on unmounted A');
  assert.equal(log.includes('A.unmount'), false, 'unmount() not called before A.mount() finishes');

  // Now A's stale mount finishes: must tear down cleanly and never call A.restore / A.route
  resolveA1();
  await pA;
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(log.includes('A.unmount'), 'stale mount torn down cleanly once it resolved');
  assert.equal(log.includes('A.restore'), false, 'stale mount never called restore');
  assert.equal(log.includes('A.route:open'), false, 'stale mount never called route');
  const elA = host.screenEl('export');
  assert.equal(elA?.hidden, true);
  assert.equal(elA?.inert, true);
  assert.equal(elA?.children.length, 0, 'stale DOM cleared');
});

test('thumbs.js & grid.js: defers bm.close() while pinned/drawing and disconnects ResizeObserver on destroy()', async () => {
  const thumbs = await import('../frontend/photos/ui/library/thumbs.js');

  // Simulate a bitmap pinned during active draw while drop() fires
  let closedCount = 0;
  const fakeBm = /** @type {any} */ ({ width: 120, height: 120, close() { closedCount++; this.width = 0; this.height = 0; } });
  const fakeCanvas = /** @type {any} */ ({
    width: 120, height: 120,
    getContext: () => ({
      imageSmoothingQuality: 'high',
      drawImage(bm) {
        // Trigger invalidate/drop synchronously mid-draw!
        thumbs.invalidate(['p-1']);
        thumbs.drop();
        assert.equal(closedCount, 0, 'bitmap stays open while actively drawn');
        assert.equal(bm.width, 120);
      },
    }),
  });
  assert.equal(thumbs.paint(fakeCanvas, fakeBm), true);
  // Paint on already-closed bitmap returns false safely without throwing InvalidStateError
  fakeBm.close();
  assert.equal(thumbs.paint(fakeCanvas, fakeBm), false);

  // Grid ResizeObserver disconnect on destroy()
  let disconnected = 0, observed = 0;
  /** @type {any} */ (globalThis).ResizeObserver = class {
    observe() { observed++; }
    disconnect() { disconnected++; }
  };
  /** @type {any} */ (globalThis).devicePixelRatio = 1;
  const makeNode = (tag) => ({
    tagName: tag, className: '', style: {}, dataset: {}, hidden: false,
    scrollTop: 0, clientWidth: 360, clientHeight: 800, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    append(...n) { this.children.push(...n); },
    setAttribute() {}, getAttribute: () => null, hasAttribute: () => false,
    addEventListener() {}, removeEventListener() {},
    querySelectorAll: () => [],
  });
  /** @type {any} */ (docTarget).createElement = (tag) => makeNode(tag);
  /** @type {any} */ (docTarget).createElementNS = (_ns, tag) => makeNode(tag);
  /** @type {any} */ (docTarget).createTextNode = (t) => ({ textContent: t });

  const { Grid } = await import('../frontend/photos/ui/library/grid.js');
  const g = new Grid(/** @type {any} */ (makeNode('div')), /** @type {any} */ ({
    open() {}, hold() {}, toggle() {}, paint() {}, selected: () => false,
    selecting: () => false, base: () => [], section() {}, pinch() {}, scrolled() {},
  }));
  assert.equal(observed, 1);
  g.destroy();
  assert.equal(disconnected, 1, 'ResizeObserver disconnected on Grid.destroy()');
});
