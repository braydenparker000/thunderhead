// @ts-check
// The phone-only backup (docs/design/EDITOR-ARCHITECTURE.md §5.3): every edit in one file the owner saves, and that file
// read back. `saveAll` makes `photos-edits-<date>.zip`: manifest.json, docs/<photo>.json, history/<photo>/<variant>.json
// (unless left out), photos.json (the records, with `hash`), styles.json, collections.json, settings.json, luts.json +
// luts/<id>.cube, masks/<photo>/<blob>.png, and with "Include originals" raw/<id>.<ext> as the OPFS files themselves.
// `restore` reads one, matches its photos to the phone's by `hash` (else by id), and adds what the phone lacks; a document
// both have and the backup's is newer is the owner's call (`decide`: keep the phone's, use the backup's, keep both as
// variants). A dry run says all it would do and does nothing. Restore never deletes: the phone's own data stays.
import { zip, unzip } from './zip.js';
import { SCHEMA, validate } from './schema.js';
import { sound } from './history.js';
import { same } from './paths.js';

/** @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History */
/** What a backup holds, read from the phone or from a file. `histories` by `${photo}/${variant}`.
 * @typedef {{ docs: PhotoDoc[], histories: Record<string, History>, photos: any[], styles: any[], collections: any[], settings: Record<string, any> }} Data */
/** Where `saveAll` reads from (store.js and the phone's OPFS by default; tests give their own).
 * @typedef {{ everything(o: { history: boolean }): Promise<Data>, luts?(): Promise<{ id: string, name: string, added: number, pack?: string, group?: string, text: string }[]>,
 *   masks?(): Promise<{ path: string, blob: Blob }[]>, originals?(photos: any[]): Promise<{ id: string, ext: string, file: Blob }[]> }} Source */
/** Where `restore` writes (store.js by default). `importOriginal` brings in a photo the phone lacks (WP9's store.add) and gives its new id.
 * @typedef {{ everything(): Promise<Data>, writeDoc(doc: PhotoDoc, histories: Record<string, History>): Promise<unknown>, putStyle(s: any): Promise<unknown>,
 *   putCollection(c: any): Promise<unknown>, putSetting(k: string, v: any): Promise<unknown>, putLut?(l: any, text: string): Promise<unknown>,
 *   putMask?(path: string, blob: Blob): Promise<unknown>, importOriginal?(file: Blob, record: any): Promise<string | null> }} Target */

/** The file's name for a day. @param {number} [now] */
export const fileName = (now = Date.now()) => `photos-edits-${new Date(now).toISOString().slice(0, 10)}.zip`;
const json = (/** @type {unknown} */ v) => JSON.stringify(v);

/** Every edit on this phone as one zip Blob. `history` (default on) includes each variant's history; `originals` the
 * photos themselves. @param {{ history?: boolean, originals?: boolean, build?: string, now?: number, source?: Source }} [o] @returns {Promise<Blob>} */
export async function saveAll(o = {}) {
  const src = o.source || (await phoneSource()), history = o.history !== false, now = o.now ?? Date.now();
  const d = await src.everything({ history });
  const luts = (await src.luts?.()) || [], masks = (await src.masks?.()) || [], originals = o.originals ? (await src.originals?.(d.photos)) || [] : [];
  const entries = /** @type {import('./zip.js').In[]} */ ([]);
  const counts = { docs: d.docs.length, histories: history ? Object.keys(d.histories).length : 0, photos: d.photos.length, styles: d.styles.length, collections: d.collections.length, settings: Object.keys(d.settings).length, luts: luts.length, masks: masks.length, originals: originals.length };
  entries.push({ name: 'manifest.json', data: json({ kind: 'thunderhead-photos-edits', schema: SCHEMA, made: now, build: o.build || '', history, counts }) });
  for (const doc of d.docs) entries.push({ name: `docs/${doc.photo}.json`, data: json(doc) });
  if (history) for (const [k, h] of Object.entries(d.histories)) entries.push({ name: `history/${k}.json`, data: json(h) });
  entries.push({ name: 'photos.json', data: json(d.photos) }, { name: 'styles.json', data: json(d.styles) }, { name: 'collections.json', data: json(d.collections) }, { name: 'settings.json', data: json(d.settings) });
  entries.push({ name: 'luts.json', data: json(luts.map(({ text, ...l }) => l)) });
  for (const l of luts) entries.push({ name: `luts/${l.id}.cube`, data: l.text });
  for (const m of masks) entries.push({ name: `masks/${m.path}`, data: m.blob });
  for (const f of originals) entries.push({ name: `raw/${f.id}.${f.ext}`, data: f.file });
  return zip(entries, { date: new Date(now) });
}

/** A backup file read back: its manifest and data, each document read back into its shape; what could not be read is
 * said in `errors` (by entry) and left out. Throws when it is not a backup at all (not a zip, damaged directory, no
 * manifest of ours). @param {Blob} file */
export async function read(file) {
  const z = await unzip(file), errors = /** @type {string[]} */ ([]);
  const parsed = async (/** @type {string} */ name, /** @type {any} */ fallback) => {
    const e = z.get(name); if (!e) return fallback;
    try { return JSON.parse(await e.text()); } catch (err) { errors.push(`${name}: ${/** @type {any} */ (err)?.message || err}`); return fallback; }
  };
  const manifest = await parsed('manifest.json', null);
  if (!manifest || manifest.kind !== 'thunderhead-photos-edits') throw new Error(errors[0] || 'not a backup of these edits (no manifest)');
  if (manifest.schema !== SCHEMA) throw new Error(`a backup of a newer kind (${manifest.schema}): update the app first`);
  /** @type {Data & { luts: any[], masks: string[], originals: string[] }} */
  const out = { docs: [], histories: {}, photos: await parsed('photos.json', []), styles: await parsed('styles.json', []), collections: await parsed('collections.json', []), settings: await parsed('settings.json', {}), luts: await parsed('luts.json', []), masks: [], originals: [] };
  for (const name of z.keys()) {
    if (name.startsWith('docs/')) { const d = await parsed(name, null); if (!d) continue; const v = validate(d); if (v.ok && v.doc) out.docs.push(v.doc); else errors.push(`${name}: ${v.errors.join('; ')}`); }
    else if (name.startsWith('history/')) { const h = await parsed(name, null); if (h) out.histories[name.slice(8, -5)] = h; }
    else if (name.startsWith('masks/')) out.masks.push(name);
    else if (name.startsWith('raw/')) out.originals.push(name);
  }
  return { manifest, data: out, errors, zip: z };
}

/** @typedef {{ photo: string, name: string, phone: PhotoDoc, backup: PhotoDoc }} Conflict */
/** @typedef {{ dryRun: boolean, docs: Record<'added' | 'same' | 'older' | 'newer' | 'replaced' | 'both' | 'kept' | 'missing', string[]>,
 *   styles: string[], collections: string[], settings: string[], luts: string[], masks: number, originals: string[], errors: string[] }} Report */
/** Restores a backup file onto this phone; resolves with what was (or, `dryRun`, would be) done. `decide` is asked, one
 * photo at a time, what to do with a document both have where the backup's is newer: 'phone' keeps the phone's,
 * 'backup' takes the backup's, 'both' keeps the phone's and adds the backup's variants beside them ("Main (backup)").
 * Settings the phone has are never changed; styles and collections it has are kept. Nothing is deleted.
 * @param {Blob} file @param {(c: Conflict) => Promise<'phone' | 'backup' | 'both'> | 'phone' | 'backup' | 'both'} decide
 * @param {{ dryRun?: boolean, target?: Target }} [o] @returns {Promise<Report>} */
export async function restore(file, decide, o = {}) {
  const { data, errors, zip: z } = await read(file), t = o.target || (await phoneTarget()), dry = !!o.dryRun, phone = await t.everything();
  /** @type {Report} */
  const rep = { dryRun: dry, docs: { added: [], same: [], older: [], newer: [], replaced: [], both: [], kept: [], missing: [] }, styles: [], collections: [], settings: [], luts: [], masks: 0, originals: [], errors };
  const byHash = new Map(phone.photos.filter((p) => p.hash).map((p) => [p.hash, p.id])), phoneIds = new Set(phone.photos.map((p) => p.id)), phoneDocs = new Map(phone.docs.map((d) => [d.photo, d]));
  const theirs = new Map(data.photos.map((p) => [p.id, p]));
  const histOf = (/** @type {string} */ photo, /** @type {string} */ id) => { const h = data.histories[`${photo}/${id}`]; return h ? sound(h, h.base) : null; };
  for (const b of data.docs) {
    const rec = theirs.get(b.photo), name = rec?.name || b.photo;
    const mineRec = phoneIds.has(b.photo) ? phone.photos.find((p) => p.id === b.photo) : null;
    let id = (rec?.hash && byHash.get(rec.hash)) || null;
    if (!id && mineRec && !(rec?.hash && mineRec.hash && mineRec.hash !== rec.hash)) id = b.photo;   // the same id, and no hash says it is another photo
    if (!id) {
      const raw = data.originals.find((n) => n.startsWith(`raw/${b.photo}.`));
      if (raw && t.importOriginal && !dry) {
        try { const blob = await /** @type {import('./zip.js').Entry} */ (z.get(raw)).blob(); id = (await /** @type {import('./zip.js').Entry} */ (z.get(raw)).check()) ? await t.importOriginal(blob, rec) : null; if (!id) errors.push(`${raw}: damaged, not imported`); else rep.originals.push(id); }
        catch (err) { errors.push(`${raw}: ${/** @type {any} */ (err)?.message || err}`); }
      } else if (raw && dry) { rep.originals.push(b.photo); rep.docs.added.push(name); continue; }
      if (!id) { rep.docs.missing.push(name); continue; }
    }
    const doc = { ...b, photo: id }, mine = phoneDocs.get(id);
    /** @type {Record<string, History>} */
    const hs = {};
    for (const v of b.variants) { const h = histOf(b.photo, v.id); if (h) hs[v.id] = h; }
    if (!mine) { rep.docs.added.push(name); if (!dry) await t.writeDoc(doc, hs); continue; }
    if (same(mine.variants.map((v) => v.edit), b.variants.map((v) => v.edit))) { rep.docs.same.push(name); continue; }
    if (b.modified <= mine.modified) { rep.docs.older.push(name); continue; }
    rep.docs.newer.push(name);
    if (dry) continue;
    const choice = await decide({ photo: id, name, phone: mine, backup: doc });
    if (choice === 'backup') { await t.writeDoc(doc, hs); rep.docs.replaced.push(name); }
    else if (choice === 'both') {
      let n = mine.variants.reduce((m, v) => Math.max(m, Number(v.id.slice(1)) || 0), 0);
      /** @type {Record<string, History>} */
      const added = {};
      const extra = b.variants.slice(0, Math.max(0, 32 - mine.variants.length)).map((v) => { const nid = `v${++n}`; if (hs[v.id]) added[nid] = hs[v.id]; return { ...v, id: nid, name: `${v.name} (backup)` }; });
      await t.writeDoc({ ...mine, modified: Math.max(mine.modified, b.modified), variants: [...mine.variants, ...extra] }, added);
      rep.docs.both.push(name);
    } else rep.docs.kept.push(name);
  }
  const styleIds = new Set(phone.styles.map((s) => s.id)), collIds = new Set(phone.collections.map((c) => c.id));
  for (const s of data.styles) if (s && typeof s.id === 'string' && !styleIds.has(s.id)) { rep.styles.push(s.name || s.id); if (!dry) await t.putStyle(s); }
  for (const c of data.collections) if (c && typeof c.id === 'string' && !collIds.has(c.id)) { rep.collections.push(c.name || c.id); if (!dry) await t.putCollection(c); }
  for (const [k, v] of Object.entries(data.settings || {})) if (!(k in phone.settings)) { rep.settings.push(k); if (!dry) await t.putSetting(k, v); }
  for (const l of data.luts) {
    const e = z.get(`luts/${l.id}.cube`);
    if (!e || !t.putLut) continue;
    try { const text = await e.text(); rep.luts.push(l.name || l.id); if (!dry) await t.putLut(l, text); } catch (err) { errors.push(`luts/${l.id}.cube: ${/** @type {any} */ (err)?.message || err}`); }
  }
  for (const m of data.masks) {
    const e = z.get(m); if (!e || !t.putMask) continue;
    try { const b = await e.bytes(); rep.masks++; if (!dry) await t.putMask(m.slice(6), new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (b)], { type: 'image/png' })); } catch (err) { errors.push(`${m}: ${/** @type {any} */ (err)?.message || err}`); }
  }
  return rep;
}

/** The phone as a Source: store.js for the records, `th-looks` for the LUTs, OPFS for masks and originals. @returns {Promise<Source>} */
async function phoneSource() {
  const store = await import('./store.js');
  const opfs = async (/** @type {string} */ dir) => { try { return await (await navigator.storage.getDirectory()).getDirectoryHandle(dir); } catch { return null; } };
  return {
    everything: (o) => store.everything(o),
    async luts() {
      const { openLooks } = await import('../db.js'), d = await openLooks();
      const all = await new Promise((res, rej) => { const r = d.transaction('looks').objectStore('looks').getAll(); r.onsuccess = () => { d.close(); res(r.result); }; r.onerror = () => { d.close(); rej(r.error); }; });
      return /** @type {any[]} */ (all).filter((l) => l.kind === 'cube' && l.cube).map((l) => ({ id: l.id, name: l.name, added: l.added, pack: l.pack, group: l.group, text: cubeText(l.cube, l.name) }));
    },
    async masks() {
      const root = await opfs('masks'), out = /** @type {{ path: string, blob: Blob }[]} */ ([]);
      if (root) for await (const [photo, h] of /** @type {any} */ (root).entries()) if (h.kind === 'directory') for await (const [name, f] of h.entries()) if (f.kind === 'file') out.push({ path: `${photo}/${name}`, blob: await f.getFile() });
      return out;
    },
    async originals(photos) {
      const raw = await opfs('raw'), out = [];
      if (raw) for (const p of photos) { const ext = p.kind === 'jpeg' ? 'jpg' : p.kind === 'stack' ? 'stk' : 'raf'; try { out.push({ id: p.id, ext, file: await (await raw.getFileHandle(`${p.id}.${ext}`)).getFile() }); } catch { /* not on this phone */ } }
      return out;
    },
  };
}
/** A parsed `.cube` look (engine/cube.js) as its text again. @param {{ n: number, d: ArrayLike<number> }} c @param {string} title */
export function cubeText(c, title) {
  const out = [`TITLE "${String(title).replace(/["\r\n]/g, '')}"`, `LUT_3D_SIZE ${c.n}`];
  for (let i = 0; i < c.d.length; i += 3) out.push(`${c.d[i]} ${c.d[i + 1]} ${c.d[i + 2]}`);
  return `${out.join('\n')}\n`;
}
/** The phone as a Target. @returns {Promise<Target>} */
async function phoneTarget() {
  const store = await import('./store.js');
  const put = (/** @type {string} */ name, /** @type {any} */ v, /** @type {string | undefined} */ key = undefined) => store.tx([name], 'readwrite', (t) => { if (key === undefined) t.objectStore(name).put(v); else t.objectStore(name).put(v, key); return () => undefined; });
  return {
    everything: () => store.everything({ history: false }),
    writeDoc: (doc, hs) => store.writeAll(doc, hs),
    putStyle: (s) => put('styles', s), putCollection: (c) => put('collections', c), putSetting: (k, v) => put('settings', v, k),
    async putLut(l, text) {
      const [{ parseCube }, { openLooks }] = await Promise.all([import('/lab/engine/cube.js'), import('../db.js')]), d = await openLooks();
      await new Promise((res, rej) => { const tr = d.transaction('looks', 'readwrite'), st = tr.objectStore('looks'), had = st.getKey(l.id); had.onsuccess = () => { if (had.result === undefined) st.put({ id: l.id, kind: 'cube', name: l.name, added: l.added, pack: l.pack, group: l.group, cube: parseCube(text) }); }; tr.oncomplete = () => { d.close(); res(undefined); }; tr.onabort = tr.onerror = () => { d.close(); rej(tr.error); }; });
    },
    async putMask(path, blob) {
      const [photo, name] = path.split('/'), root = await navigator.storage.getDirectory(), dir = await (await root.getDirectoryHandle('masks', { create: true })).getDirectoryHandle(photo, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(blob); await w.close();
    },
  };
}
