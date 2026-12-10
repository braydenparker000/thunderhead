// @ts-check
// The ⋯ menu's ways in and out of the edit (docs/design/EDITOR-ARCHITECTURE.md §2.7): Match to another photo (its white
// balance, and its exposure evened by how each was shot: doc/match.js, the old Library's "Match"), Import XMP settings
// (a Lightroom or Camera Raw sidecar, or one this editor wrote, laid on the open photo as one step: doc/xmp-map.js
// `xmpToEdit`) and Save XMP sidecar (the edit as `<name>.xmp` for other editors, and for a round trip back here).
import { h } from '../controls/h.js';
import * as deps from './deps.js';
import { pop, row } from './pop.js';

const at = (/** @type {string} */ p) => new URL(p, import.meta.url).href;
/** @type {() => Promise<any>} */ const xmpMap = () => import(at('../../app/doc/xmp-map.js'));
/** @type {() => Promise<any>} */ const matchMod = () => import(at('../../app/doc/match.js'));
const stem = (/** @type {string} */ n) => n.replace(/\.(raf|jpe?g|xmp)$/i, '');
const XMP_MAX = 2 << 20;

/** Asks for one file of `accept`; null when none was chosen. @param {string} accept @returns {Promise<File | null>} */
export function chooseFile(accept) {
  return new Promise((res) => {
    const i = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept, hidden: true }));
    i.addEventListener('change', () => { res(i.files?.[0] || null); i.remove(); });
    i.addEventListener('cancel', () => { res(null); i.remove(); });
    document.body.append(i); i.click();
  });
}

/** Lays an XMP file's develop settings on the open photo, one step; says what came of it. @param {File} [file] */
export async function importXmp(file) {
  const e = deps.doc().edit(), pid = deps.photo()?.id || '';
  if (!e || !pid) { deps.say('Open a photo first'); return; }
  const f = file || (await chooseFile('.xmp,application/rdf+xml'));
  if (!f || (deps.photo()?.id || '') !== pid) return;
  if (f.size > XMP_MAX) { deps.say(`${f.name} is too big for an XMP file`); return; }
  const text = await f.text(), mod = await xmpMap();
  if ((deps.photo()?.id || '') !== pid) return;
  const latest = deps.doc().edit() || e;
  const r = mod.xmpToEdit(text, latest, { crop: true });   // (a sidecar is this photo's: its crop comes too)
  if (!r) { deps.say(`${f.name} holds no develop settings`); return; }
  if (!r.exact && !r.used) { deps.say(`Nothing in ${f.name} has a control here`); return; }
  deps.doc().replace(r.edit, `XMP · ${r.name || stem(f.name)}`);
  deps.say(r.exact ? `${f.name}: the whole edit, as it was written` : `${f.name}: ${r.used} setting${r.used === 1 ? '' : 's'} laid on${r.left ? ` · ${r.left} with no control here` : ''}`);
}

/** The open photo's edit as an XMP sidecar, downloaded as `<name>.xmp`. */
export async function saveXmp() {
  const e = deps.doc().edit(), p = deps.photo();
  if (!e || !p) { deps.say('Open a photo first'); return; }
  const blob = new Blob([(await xmpMap()).editToXmp(e)], { type: 'application/rdf+xml' }), url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `${stem(p.name)}.xmp`, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  deps.say(`Saved ${stem(p.name)}.xmp`);
}

/** Match to another photo: a list of the photos of the same kind, nearest in time first; a tap matches this one to it. */
export function openMatch() {
  const me = deps.photo();
  if (!me) { deps.say('Open a photo first'); return; }
  const kind = (/** @type {any} */ p) => p.kind || 'raf', mine = me.record, t0 = mine?.taken || 0;
  const others = deps.photos().filter((/** @type {any} */ p) => p.id !== me.id && !p.deleted && kind(p) === (mine ? kind(mine) : me.kind))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => Math.abs((a.taken || 0) - t0) - Math.abs((b.taken || 0) - t0)).slice(0, 60);
  pop({
    title: 'Match to',
    body: (el, close) => {
      el.append(h('p', { class: 't2-note' }, 'This photo takes the one you tap’s white balance, and its exposure evened by how each was shot.'));
      const list = h('div', { class: 't2-plist' });
      for (const p of others) list.append(row({ label: p.name, line: [p.taken ? new Date(p.taken).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '', p.shot?.iso ? `ISO ${p.shot.iso}` : ''].filter(Boolean).join(' · '), icon: 'arrows-left-right', run: () => { close(); void matchTo(p); } }));
      if (!others.length) list.append(h('p', { class: 't2-empty' }, me.kind === 'jpeg' ? 'No other JPEGs on this phone' : 'No other RAFs on this phone'));
      el.append(list);
    },
  });
}
/** @param {any} ref a photo's record */
async function matchTo(ref) {
  const e = deps.doc().edit(), me = deps.photo();
  if (!e || !me) return;
  const pid = me.id;
  const M = await matchMod(), base = await M.editOf(ref.id);
  if ((deps.photo()?.id || '') !== pid) return;
  const latest = deps.doc().edit() || e;
  const m = M.matched(latest, base, ref.shot, me.shot || undefined);
  deps.doc().replace(m.edit, `Matched · ${stem(ref.name)}`);
  deps.say(m.full ? `Matched to ${stem(ref.name)}` : `Matched ${stem(ref.name)}’s white balance (no shooting data for the exposure)`);
}
