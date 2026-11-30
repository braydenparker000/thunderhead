// @ts-nocheck
// The LibraryPlate board, as designed (docs/design/editor/boards/LibraryPlate.dc.html.dc.html). Once photos are
// imported (app/store.js: Choose photos copies RAFs onto the phone) it shows them, grouped by day, with the
// camera's JPEG as each tile, and a tile opens that photo in the editor. In the app with none yet it says so and
// offers the import; only a screen of the design on its own (/lab/editor/screens/) plays the design's roll.
import { DCLogic, register } from '../dc.js';
import * as store from '../app/store.js';
import * as photo from '../app/session.js';
import * as clip from '../app/clip.js';
import { stackOn } from '../app/stack.js';
import { cancelled, cutOff, presets, saveMany } from '../app/save.js';

const DAY = (/** @type {number} */ t) => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(); return today ? 'TODAY' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase(); };
/** An open that threw (session.js says on the photo what it can): never left unheard. */
const notOpened = (/** @type {unknown} */ e) => console.warn('photo not opened', e);
/** The stored photos as the board's roll. */
/** What Find reads of a photo, in small letters: its name, what kind of file it is, the camera, the lens, how it
 * was shot (iso 3200, f/5.6, 23mm, 1/250), the day it was taken (2026-03-14, march) and its flag.
 * @param {import('../app/store.js').Photo} p */
function words(p) {
  const s = p.shot, d = new Date(p.taken), two = (/** @type {number} */ n) => String(n).padStart(2, '0'), t = s?.time || 0;
  return [p.name, p.kind || 'raf', s?.camera, s?.lens, s?.iso ? `iso ${s.iso} iso${s.iso}` : '', s?.f ? `f/${+s.f.toFixed(1)} f${+s.f.toFixed(1)}` : '', s?.mm ? `${Math.round(s.mm)}mm ${Math.round(s.mm)} mm` : '',
    t ? (t >= 0.4 ? `${+t.toFixed(1)}s` : `1/${Math.round(1 / t)}`) : '', `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, d.toLocaleDateString('en-US', { month: 'long' }), p.flag === 'none' ? '' : p.flag, p.edited ? 'edited' : '']
    .filter(Boolean).join(' ').toLowerCase();
}
// Each photo's entry is made again only when something it shows changed (its tile, rating, flag, mark, day or place),
// so a change to one photo (its tile made, its edit saved) neither reads every photo's words again nor draws every tile.
const entries = /** @type {WeakMap<object, { sig: string, e: any }>} */ (new WeakMap());
function roll() {
  const real = store.photos(), days = [...new Set(real.map((p) => DAY(p.taken)))];
  return { shoots: days, photos: real.map((p, i) => {
    const src = store.urlNow(p.id), shoot = days.indexOf(DAY(p.taken)), sig = `${i}|${src}|${p.name}|${p.rating}|${p.flag}|${!!p.edited}|${shoot}|${p.taken}|${p.shot ? 1 : 0}`, had = entries.get(p);
    if (had?.sig === sig) return had.e;
    const e = { id: i, key: p.id, name: p.name, src, pos: '50% 50%', zoom: '1', sim: '', filter: 'none', rating: p.rating, flag: p.flag, edited: !!p.edited, shoot, words: words(p) };
    entries.set(p, { sig, e }); return e;
  }) };
}
/** Whether two rolls show the same (the same entries, by the same days). @param {any[]} a @param {any[]} b */
const alike = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export default class Component extends DCLogic {
  constructor(props) {
    super(props);
    // `?library=2`: the new Library (ui/library/, EDITOR-ARCHITECTURE.md §4.6) takes the page in this board's place, until the new shell shows it as a screen
    if (document.body.dataset.board === 'App' && new URLSearchParams(location.search).get('library') === '2') { this.v2 = true; import('../ui/library/index.js').then((m) => m.standalone(), (e) => console.warn('library:', e)); return; }
    // one sample image stands in for a roll: each "photo" is a different crop and look of it
    const sims = [['CC', 'contrast(1.12) saturate(0.72) sepia(0.08) hue-rotate(-6deg)'], ['AC', 'grayscale(1) contrast(1.25)'], ['CN', 'contrast(1.2) saturate(0.85) sepia(0.12) hue-rotate(-12deg)'], ['PV', 'none'], ['VV', 'contrast(1.18) saturate(1.5)']];
    const photos = [];
    for (let i = 0; i < 30; i++) {
      const s = sims[(i * 7 + (i >> 2)) % 5];
      photos.push({ id: i, n: 412 + i, pos: `${(i * 37) % 100}% ${(i * 53) % 100}%`, zoom: (1.3 + ((i * 29) % 13) / 10).toFixed(2), sim: s[0], filter: s[1],
        rating: [0, 3, 0, 4, 2, 0, 5, 0, 1, 3][i % 10], flag: i % 9 === 4 ? 'reject' : i % 4 === 1 ? 'pick' : 'none', edited: i % 5 === 2, shoot: i < 12 ? 0 : i < 24 ? 1 : 2 });
    }
    for (const p of photos) p.src = '/lab/editor/assets/sample.jpg';
    this.app = document.body.dataset.board === 'App';
    this.demo = this.app ? [] : photos;   // shown again if every photo is deleted (the app: none, and it says so)
    const real = store.photos().length || this.app ? roll() : null;
    this.state = { view: 'grid', cullMode: false, filter: 'All', find: '', sort: 0, cols: 3, idx: real ? 0 : 6, photos: real ? real.photos : photos, shoots: real?.shoots || null, importing: false, progress: null, skip: false, spin: 0 };
    this.drag = null;
    // a photo's tile follows its edit, so the roll is read again when the open photo changes; and what the photos take on this phone
    this.keep('Library', ['filter', 'find', 'sort', 'cols']);
    const hear = () => { if (this._host?.stale) { photo.events.removeEventListener('change', hear); removeEventListener('th-editor-photos', hear); return; } if (this.state.shoots) { const r = roll(), some = r.photos.length > 0 || this.app; if (some && alike(r.photos, this.state.photos) && alike(r.shoots, this.state.shoots)) return; this.setState({ photos: some ? r.photos : this.demo, shoots: some ? r.shoots : null, idx: some ? Math.max(0, Math.min(this.state.idx, r.photos.length - 1)) : 6 }); } };   // (nothing it shows changed: not drawn again)
    photo.events.addEventListener('change', hear);
    addEventListener('th-editor-photos', hear);   // photos from before their shooting data was kept got it, and their place by the camera's clock; or their small tiles were made (app/store.js)
    if (this.app) store.usage().then((used) => this.setState({ used }), () => {});
    // an export the page did not live to finish is offered again, once (app/save.js)
    const cut = this.app ? cutOff() : null;
    if (cut) this.state.cut = cut;
    // the Import sheet goes away at a tap anywhere outside it (the tap does nothing else); its own key toggles it
    const outside = (e) => {
      if (this._host?.stale) { document.removeEventListener('click', outside, true); return; }
      if (!e.isTrusted || !this.state.importing || e.target.closest?.('[role=dialog], [aria-expanded]')) return;   // (a click made by the page, as an export's download, is no tap)
      e.stopPropagation(); e.preventDefault(); this.setState({ importing: false, progress: null });
    };
    document.addEventListener('click', outside, true);
  }
  renderVals() {
    if (this.v2) return { title: '', subtitle: '', isGrid: false, isCull: false, importing: false, progress: false, groups: [], filters: [], sources: [], strip: [], marks: [], rates: [], flags: [] };
    const S = this.state, set = (o) => this.setState(o), P = S.photos;
    const real = !!S.shoots, shoots = S.shoots || ['TODAY · OLD TOWN', 'NOV 7 · COAST', 'NOV 2 · HOME'];
    const fname = (p) => p.name || `DSCF0${p.n}.RAF`;
    const tests = { All: () => true, Picks: (p) => p.flag === 'pick', Rated: (p) => p.rating > 0, Edited: (p) => p.edited, Rejects: (p) => p.flag === 'reject' };
    // Find: every word typed must be somewhere in what is known of the photo (words, above)
    const asked = String(S.find || '').toLowerCase().split(/\s+/).filter(Boolean), found = (p) => !asked.length || asked.every((w) => (p.words ?? fname(p).toLowerCase()).includes(w));
    const shown = P.filter(tests[S.filter]).filter(found);
    const sorts = ['NEWEST', 'OLDEST', 'RATING'];
    const order = (list) => S.sort === 1 ? [...list].reverse() : S.sort === 2 ? [...list].sort((a, b) => b.rating - a.rating) : list;
    const tile = (p) => ({ src: p.src, aria: `${photo.stem(fname(p))}${p.rating ? `, ${p.rating} stars` : ''}${p.flag !== 'none' ? `, ${p.flag}` : ''}`,
      pos: p.pos, zoom: p.zoom, filter: p.filter, sim: p.sim, simShow: p.sim ? 'block' : 'none', stars: '★'.repeat(p.rating), edited: p.edited ? '#e8202a' : 'transparent',
      flag: p.flag === 'pick' ? '⚑' : p.flag === 'reject' ? '✕' : '', flagInk: p.flag === 'reject' ? '#e8202a' : '#f2efe8', dim: p.flag === 'reject' ? 0.45 : 1,
      // CULL on: a photo opens culling at it; off: it opens in the editor (the app takes editor:open)
      open: () => { if (S.cullMode) { set({ view: 'cull', idx: p.id }); return; } if (p.key) photo.open(p.key).catch(notOpened); document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' })); } });
    const groups = S.sort === 2 ? [{ title: 'BY RATING', count: String(shown.length), items: order(shown).map(tile) }]
      : (S.sort === 1 ? shoots.map((_, i) => i).reverse() : shoots.map((_, i) => i)).map((g) => ({ title: shoots[g], count: String(shown.filter((p) => p.shoot === g).length), items: order(shown.filter((p) => p.shoot === g)).map(tile) })).filter((g) => g.items.length);
    const n = P.length, cur = P[Math.max(0, Math.min(S.idx, n - 1))] || { id: -1, name: ' ', src: '', pos: '50% 50%', zoom: '1', sim: '', filter: 'none', rating: 0, flag: 'none', shoot: 0 };   // none at all: an empty stand-in
    const curT = tile(cur);
    if (S.view === 'cull' && cur.key && store.bigNow(cur.key) === cur.src && this.big !== cur.key) { this.big = cur.key; store.jpegUrl(cur.key).then(() => this.setState({})); }   // shown big: the camera's JPEG, read now
    const step = (from, dir) => { let i = from; do { i += dir; } while (S.skip && i >= 0 && i < n && P[i].flag === 'reject'); return i < 0 || i >= n ? from : i; };
    // (a rating or flag the phone would not keep: the screen goes back to what the phone holds)
    const setPhoto = (patch) => { if (cur.key) store.update(cur.key, patch).catch((e) => { console.warn('photo not updated', e); const r = roll(); this.setState({ photos: r.photos, shoots: r.shoots }); }); set({ photos: P.map((p) => (p.id === cur.id ? { ...p, ...patch } : p)) }); };
    const RD = 240, PERIOD = 360 / 72, frac = ((((-S.spin) / PERIOD) % 1) + 1) % 1;
    const span = 328, fx = (i) => 22 + (n > 1 ? (i / (n - 1)) * span : 0);
    const runImport = (label) => {
      let k = 0; const total = 64;
      set({ progress: { label, k, total } });
      const tick = () => { k = Math.min(total, k + 8); this.setState({ progress: { label, k, total } }); if (k < total) setTimeout(tick, 220); };
      setTimeout(tick, 220);
    };
    // Choose photos: the phone's file picker, then each RAF or JPEG copied onto the phone with the real count
    const choose = () => {
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.raf,.RAF,image/x-fuji-raf,.jpg,.jpeg,.JPG,.JPEG,image/jpeg' });
      input.onchange = async () => {
        const files = [...(input.files || [])];
        this.setState({ progress: { label: 'Copying to this phone', k: 0, total: files.length } });
        const { added, had, bad, full = 0 } = await store.add(files, (k, total) => this.setState({ progress: { label: 'Copying to this phone', k, total } }));
        const r = roll(), n = added + had + bad + full;
        this.setState({ photos: r.photos, shoots: r.shoots, idx: 0, used: await store.usage(), progress: { label: 'Copying to this phone', k: n, total: n, done: `Done · ${added} photo${added === 1 ? '' : 's'} copied${had ? ` · ${had} already here` : ''}${bad ? ` · ${bad} could not be read` : ''}${full ? ` · ${full} not copied: this phone is out of space` : ''}` } });
      };
      input.click();
    };
    const count = (/** @type {number} */ k, /** @type {string} */ w) => `${k} ${w}${k === 1 ? '' : 's'}`;
    // One thing done to every photo shown (app/clip.js, app/save.js): paste the copied edit, match them to the open
    // photo, export them. Each is two taps, the second within 5 s, and each photo is opened in turn.
    const all = real && this.app && S.view === 'grid' ? shown.filter((p) => p.key).map((p) => p.key) : [], open = photo.current(), held = all.length ? clip.held() : null, kinds = presets().filter((x) => x.on);
    const armedFor = Date.now() - (S.manyAt || 0) < 5000 ? S.manyKey : '', of = `${count(all.length, 'photo')} shown${S.filter === 'All' ? '' : ` (${S.filter})`}${asked.length ? ` for “${asked.join(' ')}”` : ''}`;
    const many = (/** @type {string} */ key, /** @type {string} */ label, /** @type {(step: (k: number, n: number, part?: number) => void) => Promise<string>} */ run) => async () => {
      if (S.working) return;
      if (armedFor !== key) { set({ manyKey: key, manyAt: Date.now() }); setTimeout(() => this.setState({}), 5100); return; }
      const n = all.length;
      this.setState({ manyAt: 0, working: true, progress: { label, k: 0, total: n } });
      // Cancel (export only) gives the photo in hand up and says what was saved before it: the Library is then as it was
      const done = await run((k, total, part) => { if (!this.stop?.signal.aborted) this.setState({ progress: { label, k, total, part } }); }).catch((e) => (cancelled(e) ? e : `It stopped: ${e?.message || e}`));
      const off = typeof done === 'string' ? null : done, k = off ? off.done || 0 : n;
      this.stop = null;
      this.setState({ working: false, progress: { label, k, total: n, done: off ? `Export cancelled · ${off.done ? `${count(off.files || 0, 'file')} from ${count(off.done, 'photo')} in Downloads` : 'nothing was saved'}` : done } });
    };
    const row = (/** @type {string} */ key, /** @type {string} */ glyph, /** @type {string} */ name, /** @type {string} */ ask, /** @type {string} */ note, /** @type {() => void} */ pick) => ({ glyph, name: armedFor === key ? `${ask} Tap again` : name, note, pick });
    const rows = !all.length ? [] : [
      ...(held ? [row('paste', '⎘', 'Paste the copied edit', `Paste on ${count(all.length, 'photo')}?`, `${photo.stem(held.name)}’s edit, onto the ${of} · each can undo it`,
        many('paste', 'Pasting the edit', async (step) => { const r = await clip.pasteOn(all, step); return `Done · pasted on ${count(r.done, 'photo')}${r.bad ? ` · ${r.bad} could not be opened` : ''}`; }))] : []),
      ...(open && all.some((id) => id !== open.id) ? [row('match', '≈', 'Match the photos shown to the open one', `Match ${count(all.length, 'photo')}?`, `${photo.stem(open.name)}’s white balance, and its brightness by how each was shot, for the ${of} · each can undo it`,
        many('match', 'Matching', async (step) => { const r = await clip.matchOn(all, step); return `Done · matched ${count(r.done, 'photo')}${r.plain ? ` · ${r.plain} white balance only (no shooting data)` : ''}${r.bad ? ` · ${r.bad} left as they were` : ''}`; }))] : []),
      ...(all.length >= 2 && all.length <= 64 && all.every((id) => !store.photos().find((p) => p.id === id)?.kind) ? [row('stack', '≡', 'Stack the photos shown', `Stack ${count(all.length, 'frame')}?`, `Frames of one scene from a tripod, made one new photo: shot alike, less noise; a bracket, the range of all (HDR). The ${of} · the frames stay`,
        many('stack', 'Stacking', async (step) => { const r = await stackOn(all, step), left = [r.moved ? `${count(r.moved, 'frame')} had moved` : '', r.differ ? `${r.differ} shot otherwise` : '', r.bad ? `${r.bad} could not be read` : ''].filter(Boolean).join(' · ');
          return r.id ? `Done · ${r.name} is in the Library${left ? ` · left out: ${left}` : ''}` : `Not stacked: fewer than two frames lie on each other${left ? ` (${left})` : ''}`; }))] : []),
      row('export', '⇪', 'Export the photos shown', `Export ${count(all.length, 'photo')}?`, kinds.length ? `${kinds.map((x) => `${x.name} ${x.fmt}`).join(' and ')} of each of the ${of}, to Downloads · the files are set on the Export board` : 'Both files are off on the Export board',
        kinds.length ? many('export', 'Exporting', async (step) => { const r = await saveMany(all, step, (this.stop = new AbortController()).signal); return `Done · ${count(r.files, 'file')} from ${count(r.done, 'photo')} in Downloads${r.bad ? ` · ${r.bad} could not be opened` : ''}`; }) : () => {})];
    const pr = S.progress;
    // the phone's storage, and deleting rejects for good: the subtitle says and does both (two taps, the second within 5 s)
    const gb = S.used ? ` · ${S.used >= 1e9 ? (S.used / 1e9).toFixed(1) + ' GB' : Math.round(S.used / 1e6) + ' MB'} on this phone${real && !store.kept() ? ', which Chrome may clear if space runs low' : ''}` : '';
    const doomed = real && S.view === 'grid' && S.filter === 'Rejects' ? shown.filter((p) => p.key) : [], armed = doomed.length > 0 && Date.now() - (S.armed || 0) < 5000;
    const subTap = async () => {
      if (S.cut && S.view === 'grid') { set({ cut: null }); photo.open(S.cut.id).catch(notOpened); document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Export' })); return; }
      if (!doomed.length) return;
      if (!armed) { set({ armed: Date.now() }); setTimeout(() => this.setState({}), 5100); return; }
      const ids = doomed.map((p) => p.key);
      if (ids.includes(photo.current()?.id)) photo.shut();
      await store.remove(ids);
      const r = roll(), used = await store.usage();
      const some = r.photos.length > 0 || this.app;
      this.setState({ photos: some ? r.photos : this.demo, shoots: some ? r.shoots : null, idx: some ? 0 : 6, filter: 'All', armed: 0, used });
    };
    return {
      title: S.view === 'grid' ? 'Library' : real ? shoots[cur.shoot] : ['Old town', 'Coast', 'Home'][cur.shoot], subtitle: S.view === 'grid' ? (S.cut ? `The export of ${photo.stem(S.cut.name)} did not finish · tap here to carry on` : S.cullMode ? 'Culling on · tap a photo to start there' : armed ? `Delete ${doomed.length} photo${doomed.length === 1 ? '' : 's'}? Tap again · they can be brought back for ${store.KEEP_DAYS} days` : doomed.length ? `${doomed.length} reject${doomed.length === 1 ? '' : 's'} · tap here to delete ${doomed.length === 1 ? 'it' : 'them'} from this phone` : real && !n ? 'Your RAFs and JPEGs, kept on this phone' : `${shown.length} of ${n} photos · ${shoots.length} ${real ? (shoots.length === 1 ? 'day' : 'days') : 'shoots'}${gb}`) : real ? fname(cur) : `DSCF0${cur.n}.RAF · ${cur.sim === 'AC' ? 'Acros' : cur.sim === 'CN' ? 'Classic Neg' : cur.sim === 'PV' ? 'Provia' : cur.sim === 'VV' ? 'Velvia' : 'Classic Chrome'}`,
      subTap, subInk: armed ? '#e8202a' : doomed.length || S.cut ? '#c9d0d8' : '#8b95a1', subRole: doomed.length || S.cut ? 'button' : null,
      isGrid: S.view === 'grid', isCull: S.view === 'cull', groups,
      // nothing to show: none on the phone yet (the app), or none that the filter and Find let through
      empty: S.view === 'grid' && !shown.length && !S.importing, emptyTitle: n ? 'No photos match' : 'No photos yet',
      emptyNote: n ? (asked.length ? `Nothing for “${asked.join(' ')}”${S.filter === 'All' ? '' : ` in ${S.filter}`} · clear Find${S.filter === 'All' ? '' : ' or show ALL'}` : `None in ${S.filter} yet · show ALL`) : 'Import brings RAFs and JPEGs from the phone’s files. They stay on this phone.',
      canChoose: !n && this.app, choose, cols: S.cols, find: S.find || '', onFind: (e) => set({ find: e.target.value }),
      importing: S.importing, toggleImport: () => set({ importing: !S.importing, progress: null }),
      sources: [{ glyph: '▦', name: 'Choose photos', note: 'Pick RAFs or JPEGs from the phone’s files', pick: choose },
        ...rows,
        // deleted lately: still on the phone, and back with their edits at a tap; or gone now, to free their room (two taps)
        ...(this.app && store.deleted().length ? [{ glyph: '↺', name: `Bring back ${count(store.deleted().length, 'deleted photo')}`, note: `Deleted in the last ${store.KEEP_DAYS} days · they come back with their edits`, pick: async () => { await store.restore(); const r = roll(); this.setState({ photos: r.photos, shoots: r.shoots, filter: 'All', used: await store.usage() }); } },
          { glyph: '✕', name: 'Empty the deleted photos', note: Date.now() - (S.emptying || 0) < 5000 ? `Tap again: ${count(store.deleted().length, 'photo')} will be gone for good` : 'Frees their room on this phone now · this cannot be undone',
            pick: async () => { if (Date.now() - (S.emptying || 0) >= 5000) { set({ emptying: Date.now() }); setTimeout(() => this.setState({}), 5100); return; } await store.empty(); this.setState({ emptying: 0, used: await store.usage() }); } }] : []),
        { glyph: '▣', name: 'From a card or the camera', note: 'Plug in the SD reader or the X-E5 by USB-C, then pick its DCIM folder', pick: this.app ? choose : () => runImport('Copying from the card') },
        // watching a folder is the design's: Chrome on Android cannot watch one yet, so the app does not offer it
        ...(this.app ? [] : [{ glyph: '↻', name: 'Watch a folder', note: 'New RAFs in a chosen folder come in by themselves when the app opens', pick: () => runImport('Checking the folder') }])],
      progress: !!pr, // (the app says Done in its own words, once it is: the sample's line showed for a moment after the last file)
      stoppable: !!S.working && !!this.stop && !this.stop.signal.aborted, stopMany: () => { this.stop?.abort(); this.setState({}); },
      progText: pr ? (pr.done && this.app ? pr.done : pr.k < pr.total || this.app ? `${pr.label}…` : pr.done || 'Done · 64 photos in Today') : '', progCount: pr ? `${pr.k} / ${pr.total}` : '', progPct: pr ? Math.round(((pr.k + (pr.part || 0)) / pr.total) * 100) : 0,
      filters: Object.keys(tests).map((f) => ({ label: f.toUpperCase(), count: String(P.filter(found).filter(tests[f]).length), current: String(f === S.filter),
        ink: f === S.filter ? '#f2efe8' : '#7d8187', dot: f === S.filter ? '#e8202a' : 'transparent', countInk: f === S.filter ? '#e8202a' : '#5d6166', pick: () => set({ filter: f }) })),
      toCull: () => set({ cullMode: !S.cullMode }), cullOn: String(S.cullMode),
      cullDot: S.cullMode ? '#e8202a' : '#4f5357', cullGlow: S.cullMode ? '0 0 6px rgba(232,32,42,0.7)' : 'none', cycleSort: () => set({ sort: (S.sort + 1) % 3 }), sortName: `${sorts[S.sort]} ▾`,
      cycleSize: () => set({ cols: S.cols === 3 ? 4 : S.cols === 4 ? 2 : 3 }), sizeGlyph: S.cols === 4 ? '▦' : S.cols === 2 ? '◫' : '▤',
      cur: { ...curT, src: cur.key ? store.bigNow(cur.key) : curT.src, meta: [`${S.idx + 1} / ${n}`, cur.sim].filter(Boolean).join(' · ') },
      strip: !n ? [] : [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((d) => { const p = P[Math.max(0, Math.min(n - 1, S.idx + d))]; const out = S.idx + d < 0 || S.idx + d >= n;
        return { src: p.src, pos: p.pos, filter: p.filter, ringW: d === 0 ? 2 : 0, lift: d === 0 ? 0 : 3, o: out ? 0 : d === 0 ? 1 : p.flag === 'reject' ? 0.3 : 0.65 }; }),
      rollName: (shoots[cur.shoot] || '').split(' · ')[1] ?? shoots[cur.shoot] ?? '', pos: String(S.idx + 1), total: String(n),
      marks: P.map((p, i) => ({ x: fx(i).toFixed(1), c: p.flag === 'pick' ? 'rgba(242,239,232,0.75)' : p.flag === 'reject' ? 'rgba(232,32,42,0.6)' : 'transparent' })),
      fillW: (fx(S.idx) - 22).toFixed(1), numX: Math.max(30, Math.min(342, fx(S.idx))).toFixed(1), spinY: -Math.floor(frac * 12) * 150,
      dDown: (e) => { this.drag = { x: e.clientX, s: S.spin, i: S.idx }; if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); },
      dMove: (e) => {
        const d = this.drag; if (!d) return; const deg = ((e.clientX - d.x) / RD) * (180 / Math.PI);
        let i = d.i; const k = Math.round(deg / 9);                 // one photo per 9 degree detent, like the camera's playback
        for (let j = 0; j < Math.abs(k); j++) i = step(i, Math.sign(k));
        this.setState({ spin: d.s + deg, idx: i });
      },
      dUp: () => { this.drag = null; },
      dKey: (e) => { if (e.key === 'ArrowRight') set({ idx: step(S.idx, 1) }); if (e.key === 'ArrowLeft') set({ idx: step(S.idx, -1) }); },
      rates: [0, 1, 2, 3, 4, 5].map((r) => ({ name: r === 0 ? '✕' : '★'.repeat(r), size: r === 0 ? 11 : r > 3 ? 9 : 11, aria: r === 0 ? 'No stars' : `${r} stars`, on: String(cur.rating === r),
        ink: cur.rating === r ? '#f2efe8' : '#7d8187', bar: cur.rating === r ? '#e8202a' : 'transparent', pick: () => setPhoto({ rating: r }) })),
      flags: [['pick', 'PICK ⚑'], ['none', 'UNFLAG'], ['reject', 'REJECT ✕']].map(([f, label]) => ({ label, on: String(cur.flag === f),
        ink: cur.flag === f ? (f === 'reject' ? '#e8202a' : '#f2efe8') : '#7d8187', dot: cur.flag === f ? '#e8202a' : 'transparent', pick: () => setPhoto({ flag: f }) })),
      // EDIT ›: the photo on screen, in the editor (the app takes editor:open)
      toEdit: () => { if (cur.key) photo.open(cur.key).catch(notOpened); document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' })); },
      toGrid: () => set({ view: 'grid' }), skip: String(S.skip), skipDot: S.skip ? '#e8202a' : '#4f5357', toggleSkip: () => set({ skip: !S.skip }), noop: () => {},
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="LibraryPlate">): dc.js `register`.
register('LibraryPlate', `
<div style="width: 412px; height: 915px; box-sizing: border-box; position: relative; background: #000000; color: #eceff4; font-family: var(--ed-font); overflow: hidden">

  <header style="position: absolute; top: 0; left: 0; right: 0; height: 56px; display: flex; align-items: center; gap: 8px; padding: 0 12px 0 16px; z-index: 2; background: linear-gradient(180deg, #000 70%, rgba(0,0,0,0))">
    <div style="flex: 1; min-width: 0">
      <div style="font-size: 20px; font-weight: 700; letter-spacing: -0.01em">{{title}}</div>
      <div on-click="{{subTap}}" role="{{subRole}}" style="font-size: 11px; color: {{subInk}}; font-variant-numeric: tabular-nums">{{subtitle}}</div>
    </div>
    <button on-click="{{toggleImport}}" aria-expanded="{{importing}}" class="hit" style="--hit: -5px 0; height: 34px; padding: 0 14px; border-radius: 17px; background: #2468d8; color: #fff; font-size: 13px; font-weight: 600">Import</button>
  </header>

  <sc-if value="{{isGrid}}" hint-placeholder-val="{{true}}">
    <div class="vscroll" style="position: absolute; top: 56px; left: 0; right: 0; height: calc(734px - var(--cut))">
      <div style="padding: 2px 12px 2px"><input type="search" value="{{find}}" on-input="{{onFind}}" placeholder="Find · a lens, a camera, ISO 3200, 2026-03, a name" aria-label="Find photos" enterkeyhint="search" autocomplete="off" spellcheck="false" style="width: 100%; box-sizing: border-box; height: 34px; padding: 0 12px; border-radius: 10px; border: 1px solid #26282c; background: #0d0e10; color: #eceff4; font: 13px var(--ed-font); outline: none"></div>
      <sc-for list="{{groups}}" as="g" hint-placeholder-count="3">
        <div style="position: sticky; top: 0; z-index: 1; padding: 10px 16px 6px; background: rgba(0,0,0,0.88); font-size: 10px; font-weight: 600; letter-spacing: 0.16em; color: #a6b0bc">{{g.title}}<span style="color: #5d6166; margin-left: 8px">{{g.count}}</span></div>
        <div style="display: grid; grid-template-columns: repeat({{cols}}, minmax(0, 1fr)); gap: 2px">
          <sc-for list="{{g.items}}" as="p" hint-placeholder-count="6">
            <button on-click="{{p.open}}" aria-label="{{p.aria}}" style="position: relative; aspect-ratio: 1; overflow: hidden; background: #111; opacity: {{p.dim}}">
              <img src="{{p.src}}" alt="" loading="lazy" decoding="async" style="width: 100%; height: 100%; object-fit: cover; object-position: {{p.pos}}; transform: scale({{p.zoom}}); filter: {{p.filter}}; display: block">
              <span style="position: absolute; left: 5px; top: 4px; font-size: 11px; color: {{p.flagInk}}; text-shadow: 0 1px 2px rgba(0,0,0,0.9)">{{p.flag}}</span>
              <span style="position: absolute; right: 5px; top: 5px; display: {{p.simShow}}; font-size: 7.5px; font-weight: 700; letter-spacing: 0.08em; padding: 1px 4px; border-radius: 4px; background: rgba(0,0,0,0.6); color: #dedbd4">{{p.sim}}</span>
              <span style="position: absolute; left: 5px; bottom: 3px; font-size: 9px; letter-spacing: 1px; color: #f2efe8; text-shadow: 0 1px 2px rgba(0,0,0,0.9)">{{p.stars}}</span>
              <span style="position: absolute; right: 6px; bottom: 6px; width: 6px; height: 6px; border-radius: 50%; background: {{p.edited}}"></span>
            </button>
          </sc-for>
        </div>
      </sc-for>
      <sc-if value="{{empty}}" hint-placeholder-val="{{false}}">
        <div style="padding: 72px 32px 0; display: flex; flex-direction: column; align-items: center; text-align: center">
          <div role="status" style="font-size: 15px; font-weight: 600; color: #eceff4">{{emptyTitle}}</div>
          <div style="margin-top: 6px; max-width: 300px; font-size: 11.5px; line-height: 1.45; color: #8b95a1">{{emptyNote}}</div>
          <sc-if value="{{canChoose}}"><button on-click="{{choose}}" style="margin-top: 18px; height: 44px; padding: 0 20px; border-radius: 22px; background: #2468d8; color: #fff; font-size: 13px; font-weight: 600">Choose photos</button></sc-if>
        </div>
      </sc-if>
      <div style="height: 20px"></div>
    </div>
  </sc-if>

  <sc-if value="{{isCull}}" hint-placeholder-val="{{false}}">
    <div style="position: absolute; top: 56px; left: 0; width: 412px; height: calc(536px - var(--cut)); display: flex; align-items: center; justify-content: center; overflow: hidden">
      <img src="{{cur.src}}" alt="{{cur.aria}}" style="width: 392px; height: 392px; object-fit: cover; object-position: {{cur.pos}}; transform: scale({{cur.zoom}}); filter: {{cur.filter}}; opacity: {{cur.dim}}; display: block; border-radius: 4px">
      <span class="glass" style="position: absolute; left: 12px; top: 12px; padding: 5px 10px; border-radius: 12px; font-size: 11px; font-variant-numeric: tabular-nums">{{cur.meta}}</span>
      <span style="position: absolute; left: 22px; bottom: 58px; font-size: 22px; color: {{cur.flagInk}}; text-shadow: 0 1px 4px rgba(0,0,0,0.9)">{{cur.flag}}</span>
      <div class="hscroll" aria-hidden="true" style="position: absolute; left: 0; right: 0; bottom: 6px; height: 40px; display: flex; gap: 3px; justify-content: center">
        <sc-for list="{{strip}}" as="s" hint-placeholder-count="9">
          <span style="flex: none; width: 34px; height: 34px; margin-top: {{s.lift}}px; border-radius: 4px; overflow: hidden; box-shadow: 0 0 0 {{s.ringW}}px #e8202a; opacity: {{s.o}}"><img src="{{s.src}}" alt="" style="width: 100%; height: 100%; object-fit: cover; object-position: {{s.pos}}; filter: {{s.filter}}; display: block"></span>
        </sc-for>
      </div>
    </div>
  </sc-if>

  <sc-if value="{{importing}}" hint-placeholder-val="{{false}}">
    <div class="glass" role="dialog" aria-label="Import and more" style="position: absolute; left: 12px; right: 12px; top: 64px; padding: 14px; box-sizing: border-box; border-radius: 20px; z-index: 4">
      <div style="font-size: 15px; font-weight: 600; margin-bottom: 4px">Import and more</div>
      <div style="font-size: 11px; color: #a6b0bc; margin-bottom: 10px">RAFs and JPEGs stay on this phone. Thumbnails come from the preview inside each RAF, so they appear at once.</div>
      <sc-for list="{{sources}}" as="o" hint-placeholder-count="3">
        <button on-click="{{o.pick}}" style="width: 100%; min-height: 50px; margin-bottom: 6px; padding: 8px 12px; box-sizing: border-box; border-radius: 14px; display: flex; align-items: center; gap: 12px; text-align: left; background: rgba(255,255,255,0.07)">
          <span aria-hidden="true" style="flex: none; width: 30px; height: 30px; border-radius: 9px; display: flex; align-items: center; justify-content: center; background: #e8202a; font-size: 15px">{{o.glyph}}</span>
          <span style="display: flex; flex-direction: column; gap: 2px"><span style="font-size: 13px; font-weight: 600">{{o.name}}</span><span style="font-size: 10.5px; color: #a6b0bc">{{o.note}}</span></span>
        </button>
      </sc-for>
      <sc-if value="{{progress}}" hint-placeholder-val="{{false}}">
        <div role="status" style="margin-top: 4px; padding: 10px 12px; border-radius: 14px; background: rgba(0,0,0,0.35); font-size: 11.5px">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 7px"><span>{{progText}}</span><span style="display: flex; align-items: center; gap: 10px"><span style="color: #a6b0bc; font-variant-numeric: tabular-nums">{{progCount}}</span><sc-if value="{{stoppable}}" hint-placeholder-val="{{false}}"><button class="hit" on-click="{{stopMany}}" aria-label="Cancel the export" style="height: 32px; padding: 0 13px; border-radius: 16px; background: rgba(255,255,255,0.14); color: #fff; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; white-space: nowrap">CANCEL</button></sc-if></span></div>
          <div style="height: 3px; border-radius: 2px; background: rgba(255,255,255,0.13); box-shadow: inset 0 1px 1px rgba(0,0,0,0.5)"><div style="width: {{progPct}}%; height: 3px; border-radius: 2px; background: #e8202a; transition: width 300ms linear"></div></div>
        </div>
      </sc-if>
    </div>
  </sc-if>
  <sc-if value="{{isGrid}}" hint-placeholder-val="{{true}}">
    <div style="position: absolute; left: 0; top: calc(790px - var(--cut)); width: 412px; height: 125px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 315px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7)">
      <nav aria-label="Show" style="position: absolute; left: 8px; right: 8px; top: 12px; height: 34px; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr))">
        <sc-for list="{{filters}}" as="f" hint-placeholder-count="5">
          <button on-click="{{f.pick}}" aria-current="{{f.current}}" class="eng hit" style="--hit: -5px 0; position: relative; height: 34px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px">
            <span aria-hidden="true" style="position: absolute; left: 50%; top: 0; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: {{f.dot}}"></span>
            <span style="font-size: 10px; font-weight: 600; letter-spacing: 0.16em; color: {{f.ink}}">{{f.label}}</span>
            <span style="font-size: 9px; color: {{f.countInk}}; font-variant-numeric: tabular-nums">{{f.count}}</span>
          </button>
        </sc-for>
      </nav>
      <div style="position: absolute; left: 14px; right: 14px; bottom: 22px; display: flex; gap: 8px">
        <button class="key" on-click="{{toCull}}" aria-pressed="{{cullOn}}" style="height: 40px; padding: 0 16px; border-radius: 12px; display: flex; align-items: center; gap: 7px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: {{cullDot}}; box-shadow: {{cullGlow}}"></span>CULL</button>
        <button class="key" on-click="{{cycleSort}}" style="height: 40px; padding: 0 16px; border-radius: 12px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4">{{sortName}}</button>
        <button class="key" on-click="{{cycleSize}}" aria-label="Thumbnail size" style="margin-left: auto; width: 40px; height: 40px; border-radius: 12px; font-size: 14px; color: #dedbd4">{{sizeGlyph}}</button>
      </div>
    </div>
  </sc-if>

  <sc-if value="{{isCull}}" hint-placeholder-val="{{false}}">
    <div class="plate" style="position: absolute; left: 0; top: calc(600px - var(--cut)); width: 412px; height: 315px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 315px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7)">
      <div role="status" aria-label="Photo {{pos}} of {{total}}" style="position: absolute; left: 20px; top: 10px; width: 372px; height: 44px; border-radius: 10px; overflow: hidden; contain: layout paint; background: linear-gradient(180deg, rgba(8,9,10,0.55), rgba(8,9,10,0.32)); -webkit-backdrop-filter: blur(5px) saturate(1.3); backdrop-filter: blur(5px) saturate(1.3); box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(255,255,255,0.06), inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 2px 6px rgba(0,0,0,0.55), 0 2px 8px rgba(0,0,0,0.5)">
        <span style="position: absolute; left: 12px; top: 6px; font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #7d8187">ROLL · {{rollName}}</span>
        <span style="position: absolute; right: 12px; top: 6px; font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #5d6166">{{total}}</span>
        <span style="position: absolute; left: 22px; right: 22px; top: 30px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: rgba(255,255,255,0.13); box-shadow: inset 0 1px 1px rgba(0,0,0,0.5)"></span>
        <sc-for list="{{marks}}" as="m" hint-placeholder-count="10"><span style="position: absolute; left: {{m.x}}px; top: 26px; width: 1.5px; height: 8px; background: {{m.c}}"></span></sc-for>
        <span style="position: absolute; left: 22px; width: {{fillW}}px; top: 30px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: #e8202a; box-shadow: 0 0 8px rgba(232,32,42,0.55)"></span>
        <span style="position: absolute; left: {{numX}}px; top: 30px; transform: translate(-50%, -50%); height: 20px; padding: 0 8px; border-radius: 10px; display: flex; align-items: center; background: #0b0c0d; box-shadow: 0 0 0 1.5px #e8202a, 0 2px 6px rgba(0,0,0,0.8); color: #f2efe8; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap">{{pos}}</span>
      </div>
      <div aria-hidden="true" style="position: absolute; left: 0; top: 58px; width: 412px; height: 150px; background: url(/lab/editor/assets/dial-strip.webp) 0 {{spinY}}px / 412px 1800px no-repeat"></div>
      <div role="slider" aria-label="Move through the roll" aria-valuemin="1" aria-valuemax="{{total}}" aria-valuenow="{{pos}}" tabindex="0"
           on-pointerdown="{{dDown}}" on-pointermove="{{dMove}}" on-pointerup="{{dUp}}" on-pointercancel="{{dUp}}" on-keydown="{{dKey}}"
           style="position: absolute; left: 0; top: 58px; width: 412px; height: 108px; touch-action: none; cursor: ew-resize; outline: none"></div>
      <span aria-hidden="true" style="position: absolute; left: 50%; top: 64px; margin-left: -4px; width: 0; height: 0; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 6px solid #e8202a"></span>
      <div role="radiogroup" aria-label="Rating" style="position: absolute; left: 14px; right: 14px; top: 166px; height: 36px; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr))">
        <sc-for list="{{rates}}" as="r" hint-placeholder-count="6">
          <button role="radio" aria-checked="{{r.on}}" aria-label="{{r.aria}}" on-click="{{r.pick}}" class="eng" style="position: relative; height: 36px; font-size: {{r.size}}px; letter-spacing: 0.02em; color: {{r.ink}}">{{r.name}}<span aria-hidden="true" style="position: absolute; left: 50%; bottom: 0; width: 12px; height: 2px; margin-left: -6px; background: {{r.bar}}"></span></button>
        </sc-for>
      </div>
      <nav aria-label="Flag" style="position: absolute; left: 14px; right: 14px; top: 206px; height: 30px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr))">
        <sc-for list="{{flags}}" as="f" hint-placeholder-count="3">
          <button on-click="{{f.pick}}" aria-pressed="{{f.on}}" class="eng" style="position: relative; height: 30px; font-size: 10px; font-weight: 600; letter-spacing: 0.16em; color: {{f.ink}}"><span aria-hidden="true" style="position: absolute; left: 50%; top: 0; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: {{f.dot}}"></span>{{f.label}}</button>
        </sc-for>
      </nav>
      <div style="position: absolute; left: 14px; right: 14px; bottom: 22px; display: flex; gap: 8px">
        <button class="key" on-click="{{toGrid}}" style="height: 40px; padding: 0 16px; border-radius: 12px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4">‹ GRID</button>
        <button class="key" on-click="{{toggleSkip}}" aria-pressed="{{skip}}" style="height: 40px; padding: 0 14px; border-radius: 12px; display: flex; align-items: center; gap: 7px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: {{skipDot}}"></span>SKIP REJECTS</button>
        <button on-click="{{toEdit}}" style="margin-left: auto; height: 40px; padding: 0 18px; border-radius: 12px; background: #e8202a; color: #fff; font-size: 10px; font-weight: 700; letter-spacing: 0.14em; box-shadow: inset 0 1px 0 rgba(255,255,255,0.25), 0 2px 6px rgba(0,0,0,0.6)">EDIT ›</button>
      </div>
    </div>
  </sc-if>
</div>
`);
