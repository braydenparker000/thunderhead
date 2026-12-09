// The phone-only backup (frontend/photos/app/doc/backup.js, zip.js; docs/design/EDITOR-ARCHITECTURE.md §5.3): every
// document, history, photo record, style, collection, setting, LUT, AI mask and (asked) original in one zip; read back
// with every entry's CRC checked; restored onto a phone matching photos by hash, adding what it lacks, asking about a
// document both have where the backup's is newer (keep the phone's, use the backup's, keep both as variants), never
// changing a setting the phone has and never deleting; a dry run that writes nothing; a damaged or cut file refused
// with the reason. The phone here is an invented one in memory. No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC } from './helpers/doc.mjs';

const B = await import(`${DOC}backup.js`);
const Z = await import(`${DOC}zip.js`);
const S = await import(`${DOC}schema.js`);
const P = await import(`${DOC}paths.js`);
const H = await import(`${DOC}history.js`);

const NOW = Date.UTC(2026, 10, 30, 9);
const edit = (exposure) => P.setAt(S.emptyEdit(), 'light.exposure', exposure);
const docOf = (photo, exposure, modified) => ({ ...S.emptyDoc(photo, edit(exposure), modified), modified });
/** An invented phone: its records in memory, a Source and a Target over them. */
function phone(d) {
  const p = { docs: [], histories: {}, photos: [], styles: [], collections: [], settings: {}, luts: [], masks: [], imported: [], ...d };
  return {
    p,
    source: { everything: async ({ history }) => ({ ...p, histories: history ? p.histories : {} }), luts: async () => p.luts, masks: async () => p.masks, originals: async (photos) => photos.map((x) => ({ id: x.id, ext: 'raf', file: new Blob([`RAW-${x.id}`]) })) },
    target: {
      everything: async () => p,
      writeDoc: async (doc, hs) => { p.docs = [...p.docs.filter((x) => x.photo !== doc.photo), doc]; for (const [v, h] of Object.entries(hs)) p.histories[`${doc.photo}/${v}`] = h; },
      putStyle: async (s) => { p.styles.push(s); }, putCollection: async (c) => { p.collections.push(c); }, putSetting: async (k, v) => { p.settings[k] = v; },
      putLut: async (l, text) => { p.luts.push({ ...l, text }); }, putMask: async (path, blob) => { p.masks.push({ path, blob }); },
      importOriginal: async (blob, rec) => { const id = `p-new-${p.imported.length + 1}`; p.imported.push([id, await blob.text(), rec.name]); p.photos.push({ ...rec, id }); return id; },
    },
  };
}

test('zip: stored entries out and back with their CRC; names in UTF-8; a damaged or cut file is refused, naming why', async () => {
  const big = new Uint8Array(70_000).map((_, i) => (i * 7) & 255);
  const z = await Z.zip([{ name: 'a.json', data: '{"x":1}' }, { name: 'dir/é.bin', data: big }, { name: 'b.txt', data: new Blob(['hello']) }]);
  const m = await Z.unzip(z);
  assert.deepEqual([...m.keys()], ['a.json', 'dir/é.bin', 'b.txt']);
  assert.equal(await m.get('a.json').text(), '{"x":1}'); assert.deepEqual(await m.get('dir/é.bin').bytes(), big);
  assert.equal(await (await m.get('b.txt').blob()).text(), 'hello'); assert.ok(await m.get('b.txt').check());
  assert.equal(Z.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const bytes = new Uint8Array(await z.arrayBuffer()); bytes[38] ^= 0xff;   // inside a.json's data (its header is 30 + 6 bytes)
  const hurt = await Z.unzip(new Blob([bytes]));
  await assert.rejects(async () => { for (const e of hurt.values()) await e.bytes(); }, /damaged/);
  await assert.rejects(Z.unzip(new Blob([bytes.slice(0, 1000)])), /not a zip|cut short/);
  await assert.rejects(Z.zip([{ name: 'x', data: 'a' }, { name: 'x', data: 'b' }]), /twice/);
});

test('save all and restore onto an empty phone: everything comes back as it was', async () => {
  const doc = docOf('p-a', 0.5, NOW - 5000), h = H.record(H.newHistory(doc.variants[0].edit), { k: 'set', p: 'light.exposure', v: 0.5, was: 0, t: 1, label: 'Exposure +0.50' }, doc.variants[0].edit).history;
  const from = phone({ docs: [doc], histories: { 'p-a/v1': h }, photos: [{ id: 'p-a', name: 'DSCF0001.RAF', hash: 'h-a' }], styles: [{ id: 'st-1', name: 'Warm' }], collections: [{ id: 'c-1', name: 'Trip', kind: 'manual', ids: ['p-a'] }],
    settings: { 'ui.hand': 'left' }, luts: [{ id: 'c-x', name: 'Teal', added: 3, text: 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n' }], masks: [{ path: 'p-a/b-1.png', blob: new Blob([new Uint8Array([137, 80, 78, 71])]) }] });
  const file = await B.saveAll({ source: from.source, now: NOW, build: 'test' });
  assert.equal(B.fileName(NOW), 'photos-edits-2026-11-30.zip');
  const r = await B.read(file);
  assert.deepEqual(r.manifest.counts, { docs: 1, histories: 1, photos: 1, styles: 1, collections: 1, settings: 1, luts: 1, masks: 1, originals: 0 });
  assert.deepEqual(r.errors, []);
  const to = phone({ photos: [{ id: 'p-zz', name: 'DSCF0001.RAF', hash: 'h-a' }] });   // the same photo, imported again under a new id
  const dry = await B.restore(file, () => { throw new Error('not asked in a dry run'); }, { target: to.target, dryRun: true });
  assert.deepEqual(dry.docs.added, ['DSCF0001.RAF']); assert.deepEqual(to.p.docs, [], 'a dry run writes nothing');
  const rep = await B.restore(file, () => 'phone', { target: to.target });
  assert.equal(rep.dryRun, false); assert.deepEqual(rep.docs.added, ['DSCF0001.RAF']);
  assert.deepEqual(to.p.docs, [{ ...doc, photo: 'p-zz' }], 'matched by hash: the phone\'s id');
  assert.deepEqual(to.p.histories['p-zz/v1'], h);
  assert.deepEqual(to.p.styles, [{ id: 'st-1', name: 'Warm' }]); assert.deepEqual(to.p.settings, { 'ui.hand': 'left' }); assert.deepEqual(to.p.collections[0].ids, ['p-zz']);
  assert.equal(to.p.luts[0].text, from.p.luts[0].text); assert.equal(to.p.masks[0].path, 'p-zz/b-1.png'); assert.deepEqual(new Uint8Array(await to.p.masks[0].blob.arrayBuffer()), new Uint8Array([137, 80, 78, 71]));
  const again = await B.restore(file, () => 'phone', { target: to.target });
  assert.deepEqual(again.docs.same, ['DSCF0001.RAF']); assert.deepEqual(again.styles, []); assert.deepEqual(again.settings, []);
});

test('restore onto a phone with its own edits: older kept, newer asked (phone, backup, both), settings never changed, originals imported', async () => {
  const from = phone({ docs: [docOf('p-1', 1, NOW), docOf('p-2', 2, NOW), docOf('p-3', 3, NOW), docOf('p-4', 4, NOW - 99_999), docOf('p-gone', 5, NOW)],
    photos: ['p-1', 'p-2', 'p-3', 'p-4', 'p-gone'].map((id) => ({ id, name: `${id}.RAF`, hash: `h-${id}` })), settings: { 'ui.hand': 'left', 'ui.grid': 'thirds' } });
  const file = await B.saveAll({ source: from.source, now: NOW, originals: true, history: false });
  const to = phone({ docs: [docOf('p-1', 0.1, NOW - 10), docOf('p-2', 0.2, NOW - 10), docOf('p-3', 0.3, NOW - 10), docOf('p-4', 0.4, NOW - 10)],
    photos: ['p-1', 'p-2', 'p-3', 'p-4'].map((id) => ({ id, name: `${id}.RAF`, hash: `h-${id}` })), settings: { 'ui.hand': 'right' } });
  const asked = [];
  const rep = await B.restore(file, (c) => { asked.push(c.photo); return { 'p-1': 'phone', 'p-2': 'backup', 'p-3': 'both' }[c.photo]; }, { target: to.target });
  assert.deepEqual(asked, ['p-1', 'p-2', 'p-3']);
  assert.deepEqual(rep.docs.older, ['p-4.RAF']); assert.deepEqual(rep.docs.kept, ['p-1.RAF']); assert.deepEqual(rep.docs.replaced, ['p-2.RAF']); assert.deepEqual(rep.docs.both, ['p-3.RAF']);
  const get = (id) => to.p.docs.find((d) => d.photo === id);
  assert.equal(get('p-1').variants[0].edit.light.exposure, 0.1); assert.equal(get('p-2').variants[0].edit.light.exposure, 2); assert.equal(get('p-4').variants[0].edit.light.exposure, 0.4);
  assert.deepEqual(get('p-3').variants.map((v) => [v.id, v.name, v.edit.light.exposure]), [['v1', 'Main', 0.3], ['v2', 'Main (backup)', 3]]);
  assert.deepEqual(to.p.settings, { 'ui.hand': 'right', 'ui.grid': 'thirds' });
  assert.deepEqual(to.p.imported, [['p-new-1', 'RAW-p-gone', 'p-gone.RAF']]); assert.equal(get('p-new-1').variants[0].edit.light.exposure, 5);
  // without the originals in it, a photo the phone lacks is said, not made up
  const lean = await B.saveAll({ source: from.source, now: NOW });
  const none = phone({});
  assert.deepEqual((await B.restore(lean, () => 'phone', { target: none.target })).docs.missing, ['p-1.RAF', 'p-2.RAF', 'p-3.RAF', 'p-4.RAF', 'p-gone.RAF']);
});

test('a damaged backup: a bad document is left out and said; a damaged file or one of another kind is refused', async () => {
  const from = phone({ docs: [docOf('p-1', 1, NOW), docOf('p-2', 2, NOW)], photos: [{ id: 'p-1', name: 'one', hash: 'a' }, { id: 'p-2', name: 'two', hash: 'b' }] });
  const bytes = new Uint8Array(await (await B.saveAll({ source: from.source, now: NOW })).arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes), at = text.indexOf('"photo":"p-2"');
  const hurt = bytes.slice(); hurt[at + 3] ^= 0x20;   // inside docs/p-2.json: its CRC no longer holds
  const to = phone({ photos: [{ id: 'p-1', name: 'one', hash: 'a' }, { id: 'p-2', name: 'two', hash: 'b' }] });
  const rep = await B.restore(new Blob([hurt]), () => 'phone', { target: to.target });
  assert.deepEqual(rep.docs.added, ['one']); assert.match(rep.errors.join(), /docs\/p-2\.json.*damaged/);
  await assert.rejects(B.restore(new Blob([bytes.slice(0, bytes.length - 30)]), () => 'phone', { target: to.target }), /zip|cut short|damaged/);
  await assert.rejects(B.restore(await Z.zip([{ name: 'manifest.json', data: '{"kind":"something else"}' }]), () => 'phone', { target: to.target }), /not a backup/);
  await assert.rejects(B.restore(new Blob(['just text']), () => 'phone', { target: to.target }), /not a zip/);
});
