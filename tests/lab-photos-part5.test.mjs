// Photos Part 5 persistence, backup, document flush, layer limits, XMP crop bounds, and export memory cap tests (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOC } from './helpers/doc.mjs';

const B = await import(`${DOC}backup.js`);
const Z = await import(`${DOC}zip.js`);
const S = await import(`${DOC}schema.js`);
const P = await import(`${DOC}paths.js`);
const O = await import(`${DOC}open.js`);
const L = await import(`${DOC}layers.js`);
const X = await import(`${DOC}xmp-map.js`);

const NOW = Date.UTC(2026, 11, 8, 12);
const docOf = (photo, ev) => S.emptyDoc(photo, P.setAt(S.emptyEdit(), 'light.exposure', ev), NOW);

test('backup.js remaps masks & manual collections across photoIdMap, imports unedited originals, rejects traversal paths, and sets .patch MIME', async () => {
  const mk = (d) => {
    const p = { docs: [], histories: {}, photos: [], styles: [], collections: [], settings: {}, luts: [], masks: [], imported: [], ...d };
    return {
      p,
      source: {
        everything: async () => p,
        luts: async () => p.luts,
        masks: async () => p.masks,
        originals: async (photos) => photos.map((x) => ({ id: x.id, ext: x.kind === 'stack' ? 'stk' : 'raf', file: new Blob([`RAW-${x.id}`]) })),
      },
      target: {
        everything: async () => p,
        writeDoc: async (doc) => { p.docs.push(doc); },
        putStyle: async (s) => { p.styles.push(s); },
        putCollection: async (c) => { p.collections.push(c); },
        putSetting: async (k, v) => { p.settings[k] = v; },
        putMask: async (path, blob) => { p.masks.push({ path, blob }); },
        importOriginal: async (blob, rec) => { const id = `new-${p.imported.length + 1}`; p.imported.push([id, await blob.text(), rec?.name || '']); p.photos.push({ ...(rec || {}), id }); return id; },
      },
    };
  };

  const from = mk({
    docs: [docOf('p-edit', 1.2)],
    photos: [
      { id: 'p-edit', name: 'A.RAF', hash: 'h-edit' },
      { id: 'p-rawonly', name: 'B.RAF', hash: 'h-rawonly' },
    ],
    collections: [{ id: 'c1', name: 'Selects', kind: 'manual', ids: ['p-edit', 'p-rawonly'] }],
    masks: [
      { path: 'p-edit/b-1.png', blob: new Blob([new Uint8Array([1, 2, 3])]) },
      { path: 'p-edit/r-1.patch', blob: new Blob([new Uint8Array([4, 5, 6])]) },
      { path: '../escape/evil.png', blob: new Blob([new Uint8Array([9, 9])]) },
    ],
  });
  const file = await B.saveAll({ source: from.source, now: NOW, originals: true });
  // Target already has p-edit under a different ID (matched by hash), lacks p-rawonly completely
  const to = mk({ photos: [{ id: 'p-local', name: 'A.RAF', hash: 'h-edit' }] });
  const rep = await B.restore(file, () => 'phone', { target: to.target });

  assert.equal(to.p.imported.length, 1, 'unedited original raw/p-rawonly.raf is imported');
  assert.deepEqual(to.p.imported[0], ['new-1', 'RAW-p-rawonly', 'B.RAF']);
  assert.deepEqual(to.p.collections[0].ids, ['p-local', 'new-1'], 'manual collection photo IDs remapped to local/imported IDs');
  assert.equal(to.p.masks.length, 2, 'traversal mask rejected, 2 safe masks written');
  assert.equal(to.p.masks[0].path, 'p-local/b-1.png');
  assert.equal(to.p.masks[0].blob.type, 'image/png');
  assert.equal(to.p.masks[1].path, 'p-local/r-1.patch');
  assert.equal(to.p.masks[1].blob.type, 'application/octet-stream');
  assert.ok(rep.errors.some((e) => e.includes('..')), 'traversal entry reported in errors');
});

test('open.js flush() serializes concurrent flushes and persists edits arriving mid-flush', async () => {
  const saves = [];
  let releaseFirst;
  const firstGate = new Promise((r) => { releaseFirst = r; });
  const sink = {
    async saveDoc(doc) {
      saves.push(doc.variants[0].edit.light.exposure);
      if (saves.length === 1) await firstGate;
    },
    async saveHistory() {},
  };
  O.adopt(docOf('p-flush', 0), {}, { kind: 'raf', sink });
  O.set('light.exposure', 1);
  const p1 = O.flush();
  // Mutate while first saveDoc is still in flight, then ask for a second flush
  O.set('light.exposure', 2);
  const p2 = O.flush();
  assert.equal(saves.length, 1, 'second flush waits for first saveDoc instead of overlapping');
  releaseFirst();
  await Promise.all([p1, p2]);
  assert.deepEqual(saves, [1, 2], 'both writes executed in strict order and second mutation was persisted');
  assert.equal(O.owed(), false);
  O.close();
});

test('layers.js duplicate() enforces allItems, brushes, and rasters limits', () => {
  O.adopt(S.emptyDoc('p-lim', S.emptyEdit(), NOW), {}, { kind: 'raf' });
  // Create 5 brush layers (5 brushes <= 8); duplicating a layer with 4 brush items would exceed LIMITS.brushes (8)
  const res = L.add('brush');
  assert.ok(res.id);
  for (let i = 0; i < 4; i++) assert.ok(L.addItem(res.id, 'brush').id);
  // Layer now has 5 brush items; duplicating it would make 10 > LIMITS.brushes (8) -> must refuse!
  assert.equal(L.duplicate(res.id), null, 'duplicate refuses when brush count would exceed LIMITS.brushes');
  assert.equal(O.current().edit.layers.length, 1);

  // Also check AI raster limit (8): 5 AI rasters in one layer -> duplicate would make 10 > 8 -> refused
  O.adopt(S.emptyDoc('p-lim2', S.emptyEdit(), NOW), {}, { kind: 'raf' });
  const ai = L.add('subject', { raster: { blob: 'b1', model: 'm@1', w: 4, h: 4 } });
  for (let i = 2; i <= 5; i++) assert.ok(L.addItem(ai.id, 'subject', { raster: { blob: `b${i}`, model: 'm@1', w: 4, h: 4 } }).id);
  assert.equal(L.duplicate(ai.id), null, 'duplicate refuses when AI raster count would exceed LIMITS.rasters');
  O.close();
});

test('xmp-map.js rejects inverted/zero-area crop rectangles and clamps valid crops to [0, 1]', () => {
  const base = S.emptyEdit();
  const xml = (l, t, r, b) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:HasCrop="True" crs:CropLeft="${l}" crs:CropTop="${t}" crs:CropRight="${r}" crs:CropBottom="${b}"/></rdf:RDF></x:xmpmeta>`;
  const inv = X.xmpToEdit(xml(0.8, 0.2, 0.3, 0.7), base, { crop: true });
  assert.equal(inv.edit.geometry.rect, null, 'inverted CropLeft > CropRight is rejected');
  const oob = X.xmpToEdit(xml(-0.5, -0.2, 1.5, 1.2), base, { crop: true });
  assert.deepEqual(oob.edit.geometry.rect, { x: 0, y: 0, w: 1, h: 1 }, 'OOB crop clamped cleanly to [0, 1]');
  const ok = X.xmpToEdit(xml(0.1, 0.2, 0.9, 0.8), base, { crop: true });
  assert.deepEqual(ok.edit.geometry.rect, { x: 0.1, y: 0.2, w: 0.8, h: 0.6 });
});

test('Part 5 invariants: hdr.js export purpose, runner.js blob retention cap, pace/zoom blur & capture guards', () => {
  const hdr = readFileSync(new URL('../frontend/photos/app/hdr.js', import.meta.url), 'utf8');
  assert.match(hdr, /purpose:\s*'export'/, 'hdr.js renders gain map with purpose: export');
  const runner = readFileSync(new URL('../frontend/photos/ui/export/runner.js', import.meta.url), 'utf8');
  assert.match(runner, /MAX_RETAIN/, 'runner.js caps retained export blobs');
  const pace = readFileSync(new URL('../frontend/photos/app/pace.js', import.meta.url), 'utf8');
  assert.match(pace, /'blur'/, 'pace.js clears stuck pointers on window blur');
  const zoom = readFileSync(new URL('../frontend/photos/app/zoom.js', import.meta.url), 'utf8');
  assert.match(zoom, /'blur'/, 'zoom.js clears stuck pointers on window blur');
  assert.match(zoom, /try\s*\{[^}]*setPointerCapture/, 'zoom.js guards setPointerCapture with try/catch');
});
