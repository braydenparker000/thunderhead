// @ts-check
// The Export screen (docs/design/EDITOR-ARCHITECTURE.md §3.1, §5.2): for the open photo (from the editor) or the
// Library's selection. One page before it runs: the recipes, each with its switch (several on at once), a tap edits
// one in place (edit.js, over this screen; Back closes it), New recipe and the starters; the Detail it is made with;
// where the files go; and the summary (N photos × M recipes = K files, each recipe's pixel size, about how many bytes
// and how long, and whether the browser's storage has the room). Then the running and done views (run.js). Every
// call out of the package goes through deps.js.
import { h, icon } from '../shell/dom.js';
import * as deps from './deps.js';
import * as runner from './runner.js';
import { STARTERS, extraFor, withExtra, allJobs, summary, sizeOf, extOf, bytesOf, count, dims, mb } from './recipes.js';
import { openEditor } from './edit.js';
import { runView } from './run.js';

/** @typedef {import('./recipes.js').Recipe} Recipe */
/** @typedef {import('./recipes.js').PhotoInfo} PhotoInfo */
/** @typedef {import('./runner.js').Dest} Dest */

const recipes = () => /** @type {Recipe[]} */ (deps.setting('export.recipes'));
let netName = 'Anvil';   // (until the phone says which network it runs)
const syncModel = (/** @type {string} */ n) => { if (n && n !== netName) { netName = n; if (S.body && runner.run.status === 'idle') soon(); } };
void import(/* computed path: keeps export package isolated */ ['/lab/engine', 'neural.js'].join('/')).then((m) => {
  if (m.activeModelName) syncModel(m.activeModelName());
  return m.probeModelName?.();
}).then((n) => { if (n) syncModel(n); }, () => {});
globalThis.addEventListener?.('th-model', (e) => syncModel(/** @type {CustomEvent} */ (e).detail?.name));
// (Until 2026-12-12 a first row offered 'Classic (Fast)', an export without the network. The owner tried it: "It wasn't
// fast at all. Super noisy." It is gone; a photo is exported the way it is shown.)
const detailRows = () => /** @type {['full' | 'starfish' | 'ultra', string, string][]} */ ([
  ['starfish', netName, 'The neural network: the finest detail and the least noise.'],
  ['ultra', 'Ultra', 'The same, looking four times and keeping what agrees: cleaner still, about four times as long.'],
]);

/** The screen's state while it is shown. */
const S = {
  el: /** @type {HTMLElement | null} */ (null), bar: /** @type {ReturnType<typeof deps.topbar> | null} */ (null), body: /** @type {HTMLElement | null} */ (null), foot: /** @type {HTMLElement | null} */ (null),
  route: /** @type {any} */ (null), photos: /** @type {PhotoInfo[]} */ ([]), dest: /** @type {Dest} */ ({ kind: 'downloads' }), folder: /** @type {any} */ (null),
  star: { can: true, why: '' }, room: /** @type {number | null} */ (null), made: 0, scroll: 0, stops: /** @type {(() => void)[]} */ ([]), raf: 0,
};

/** Draws whichever view the export is in. */
function draw() {
  if (!S.body || !S.foot || !S.bar) return;
  cancelAnimationFrame(S.raf); S.raf = 0;
  if (runner.run.status !== 'idle') { runView(S.body, S.foot, S.bar, { again, done: leave, folderOk: deps.canPickFolder() }); return; }
  planView();
}
const soon = () => { if (!S.raf) S.raf = requestAnimationFrame(draw); };

/** The page before it runs. */
function planView() {
  const body = /** @type {HTMLElement} */ (S.body), foot = /** @type {HTMLElement} */ (S.foot), list = recipes(), on = list.filter((r) => r.on), xs = deps.extras();
  const first = S.photos[0], many = S.photos.length > 1, d = S.star.can ? deps.detail() : 'full', best = d !== 'full' && S.star.can, tta = d === 'ultra' && best ? 4 : 1;
  /** @type {ReturnType<typeof deps.topbar>} */ (S.bar).set({ title: 'Export', sub: !first ? 'No photo open' : many ? `${count(S.photos.length, 'photo')} from the Library` : `${first.name.replace(/\.\w+$/, '')} · ${first.w} × ${first.h}` });
  const jobs = allJobs(on, S.photos, xs), sum = summary(jobs), sensor = S.photos.reduce((n, p) => n + p.w * p.h, 0);
  const ms = deps.etaMs(sum.px, best, /** @type {1 | 4} */ (tta), sensor);
  const kept = runner.leftOff(), last = /** @type {string[]} */ (deps.mine('export.last', [])).filter((id) => list.some((r) => r.id === id));
  const top = body.scrollTop;
  body.replaceChildren(
    kept ? resumeCard(kept) : '',
    first && last.length ? h('button', { type: 'button', class: 'xp-quick', onclick: () => go(list.filter((r) => last.includes(r.id))) },
      icon('sparkle', 20), h('span', { class: 'xp-quick-t' }, h('b', {}, 'Export with last used'), h('span', {}, last.map((id) => list.find((r) => r.id === id)?.name).join(' + '))), icon('caret-right', 18)) : '',
    section('Recipes', `${on.length} on`,
      h('div', { class: 'xp-recipes' }, ...list.map((r) => recipeCard(r, extraFor(r, xs[r.id]), first))),
      h('button', { type: 'button', class: 'xp-new', disabled: list.length >= 24, onclick: newRecipe }, icon('plus', 18), h('span', {}, 'New recipe')),
      h('div', { class: 'xp-starters', role: 'group', 'aria-label': 'Starters' }, h('span', { class: 'xp-cap' }, 'Starters'),
        ...STARTERS().map((s) => { const have = list.find((r) => r.id === s.recipe.id); return h('button', { type: 'button', class: 'xp-chip', 'aria-pressed': String(!!have?.on), onclick: () => starter(s) }, have?.on ? icon('check', 14) : icon('plus', 14), s.recipe.name); }))),
    section('Detail', '', h('div', { class: 'xp-detail', role: 'radiogroup', 'aria-label': 'Detail' }, ...detailRows().map(([k, name, line]) => {
      const off = k !== 'full' && !S.star.can, t = deps.etaMs(sum.px, k !== 'full', k === 'ultra' ? 4 : 1, sensor);
      return h('button', { type: 'button', role: 'radio', class: 'xp-det', 'aria-checked': String(d === k), disabled: off, onclick: () => deps.setDetail(k).then(draw) },
        h('span', { class: 'xp-det-top' }, h('b', {}, name), h('span', { class: 'xp-det-t' }, off ? 'Not here' : t === null ? (k === 'full' ? 'Quickest' : k === 'ultra' ? `≈ 4× ${netName}` : '') : deps.about(t))), h('span', { class: 'xp-det-line' }, line));
    })), S.star.why ? h('p', { class: 'xp-note' }, icon('info', 16), h('span', {}, S.star.why)) : null),
    section('Save to', '', destRow()),
    section('Summary', '', summaryCard(sum, ms, best, sensor)),
    h('p', { class: 'xp-fine' }, 'JPEG 8-bit (optional Ultra HDR), PNG 8/16-bit, and lossless 16-bit Deflate TIFF; every file carries its ICC profile and IPTC/XMP metadata.'));
  body.scrollTop = top;
  const go1 = h('button', { type: 'button', class: 'xp-go', disabled: !on.length || !first, onclick: () => go(on) }, !first ? 'Nothing to export' : !on.length ? 'Turn a recipe on' : `Export ${count(sum.files, 'file')}`);
  foot.replaceChildren(h('div', { class: 'cut' }, h('div', { class: 'xp-foot-say' }, h('b', {}, sum.files ? `≈ ${mb(sum.bytes)}` : '—'), h('span', {}, S.dest.kind === 'folder' ? 'to your folder' : 'to Downloads')), go1));
}
/** @param {string} title @param {string} aside @param {...(Node | null)} kids */
const section = (title, aside, ...kids) => h('section', { class: 'xp-sec' }, h('h2', { class: 'xp-h' }, h('span', {}, title), aside ? h('span', { class: 'xp-h-aside' }, aside) : null), ...kids);

/** @param {Recipe} r @param {any} x @param {PhotoInfo | undefined} first */
function recipeCard(r, x, first) {
  const e = x, s = first ? sizeOf(r, e, first.w, first.h) : null, pngBits = r.depth === 16 ? 16 : 8;
  const what = `${r.format === 'jpeg' ? `JPEG ${r.quality}${r.hdr ? ' HDR' : ''}` : r.format === 'png' ? `PNG ${pngBits}-bit` : 'TIFF 16-bit'} · ${r.space === 'srgb' ? 'sRGB' : 'P3'}${r.sharpen.for === 'none' ? '' : ` · ${r.sharpen.for === 'screen' ? 'screen' : 'print'} sharpening`}`;
  const size = s ? `${dims(s)} · ≈ ${mb(bytesOf(/** @type {any} */ ({ ...s, format: r.format, quality: r.quality, bits: r.format === 'tiff' ? 16 : r.format === 'png' ? pngBits : 8 })))}` : '';
  const main = h('button', { type: 'button', class: 'xp-rc-main', 'aria-label': `Edit ${r.name}`, onclick: () => openEditor(r.id, S.el, first) },
    h('span', { class: 'xp-rc-name' }, r.name, h('span', { class: 'xp-rc-ext' }, extOf(r.format).toUpperCase())), h('span', { class: 'xp-rc-line' }, what), size ? h('span', { class: 'xp-rc-size' }, size) : null);
  const sw = deps.toggle(`xp-on-${r.id}`, r.on, (v) => deps.set('export.recipes', recipes().map((y) => (y.id === r.id ? { ...y, on: v } : y))), `Export with ${r.name}`);
  return h('div', { class: `xp-rc${r.on ? ' on' : ''}`, dataset: { id: r.id } }, main, sw);
}
async function newRecipe() {
  const l = recipes(), id = `r${Date.now().toString(36)}`;
  await deps.set('export.recipes', [...l, { ...l[0], id, name: `Recipe ${l.length + 1}`, on: true, file: '{name}_{recipe}' }]);
  openEditor(id, S.el, S.photos[0]);
}
/** A starter: added and turned on, or turned on/off where it is there already. @param {{ recipe: Recipe, extra: any }} s */
async function starter(s) {
  const l = recipes(), have = l.find((r) => r.id === s.recipe.id);
  if (have) { await deps.set('export.recipes', l.map((r) => (r.id === have.id ? { ...r, on: !r.on } : r))); return; }
  if (l.length >= 24) return;
  await deps.set('export.recipes', [...l, { ...withExtra(s.recipe, {}, s.extra), on: true }]);
}

function destRow() {
  const pick = async () => { try { S.folder = await deps.pickFolder(); S.dest = { kind: 'folder', handle: S.folder, name: S.folder.name }; deps.set('export.dest', 'folder').catch(() => {}); } catch { /* not chosen */ } draw(); };
  const opts = h('div', { class: 'ed-seg xp-dest', role: 'radiogroup', 'aria-label': 'Save to' },
    h('button', { type: 'button', role: 'radio', class: 'ed-seg-opt', 'aria-checked': String(S.dest.kind === 'downloads'), onclick: () => { S.dest = { kind: 'downloads' }; deps.set('export.dest', 'downloads').catch(() => {}); draw(); } }, 'Downloads'),
    deps.canPickFolder() ? h('button', { type: 'button', role: 'radio', class: 'ed-seg-opt', 'aria-checked': String(S.dest.kind === 'folder'), onclick: () => { if (S.folder) { S.dest = { kind: 'folder', handle: S.folder, name: S.folder.name }; deps.set('export.dest', 'folder').catch(() => {}); draw(); } else void pick(); } }, S.folder ? S.folder.name : 'A folder…') : null);
  return h('div', { class: 'xp-card' }, opts,
    h('p', { class: 'xp-sub' }, S.dest.kind === 'folder' ? 'Each recipe’s subfolder is made inside it.' : deps.canPickFolder() ? 'Straight to Downloads. A folder keeps each recipe’s subfolder.' : 'Straight to Downloads. This browser cannot write into a folder.'),
    S.dest.kind === 'folder' ? h('button', { type: 'button', class: 'xp-link', onclick: pick }, 'Choose another folder') : null);
}

/** @param {ReturnType<typeof summary>} sum @param {number | null} ms @param {boolean} best @param {number} sensor */
function summaryCard(sum, ms, best, sensor) {
  if (!sum.files) return h('div', { class: 'xp-card xp-sum' }, h('p', { class: 'xp-sub' }, 'Turn a recipe on to see what it makes.'));
  const need = sum.bytes + (best ? sensor * 8 / Math.max(1, sum.photos) : 0), tight = S.room !== null && S.room < need * 1.5;
  return h('div', { class: 'xp-card xp-sum' },
    h('div', { class: 'xp-eq' }, num(sum.photos, sum.photos === 1 ? 'photo' : 'photos'), h('span', { class: 'xp-op' }, '×'), num(sum.recipes, sum.recipes === 1 ? 'recipe' : 'recipes'), h('span', { class: 'xp-op' }, '='), num(sum.files, sum.files === 1 ? 'file' : 'files', true)),
    h('div', { class: 'xp-per' }, ...sum.per.map((p) => h('div', { class: 'xp-per-row' }, h('span', { class: 'xp-per-n' }, p.name), h('span', { class: 'xp-per-v' }, `${p.varies ? 'up to ' : ''}${p.w} × ${p.h}`), h('span', { class: 'xp-per-f' }, `${p.format.toUpperCase()} ${p.bits}-bit · ${p.space === 'srgb' ? 'sRGB' : 'P3'}`)))),
    h('div', { class: 'xp-tot' }, stat('Size', `≈ ${mb(sum.bytes)}`), stat('Time', ms === null ? 'After the first' : deps.about(ms).replace('about ', '≈ '), ms === null), stat('Free', S.room === null ? '—' : mb(S.room))),
    S.made >= 0.01 ? h('p', { class: 'xp-note' }, icon('info', 16), h('span', {}, `${Math.round(S.made * 100)} % of this photo’s export is made already: it carries on from there.`)) : null,
    tight ? h('p', { class: 'xp-note warn' }, icon('warning-circle', 16), h('span', {}, `Space is tight: about ${mb(/** @type {number} */ (S.room))} free, and this export needs about ${mb(need)} while it works. Free some space or export fewer files.`)) : null);
}
const num = (/** @type {number} */ n, /** @type {string} */ w, big = false) => h('span', { class: `xp-num${big ? ' big' : ''}` }, h('b', {}, String(n)), h('span', {}, w));
const stat = (/** @type {string} */ k, /** @type {string} */ v, dim = false) => h('div', { class: 'xp-stat' }, h('span', { class: 'xp-cap' }, k), h('b', { class: dim ? 'dim' : null }, v));

/** Carries on from the plan an export left. */
async function resumeKept(/** @type {import('./runner.js').Kept} */ k) {
  const l = recipes().filter((r) => k.recipes.includes(r.id)), photos = await deps.photoInfos(k.photos);
  if (!l.length || !photos.length) { runner.forget(); draw(); return; }
  void runner.start({ photos, recipes: l, dest: S.dest, best: k.best, tta: k.tta, guess: null, skip: k.done });
}
function resumeCard(/** @type {import('./runner.js').Kept} */ k) {
  const resume = () => resumeKept(k);
  return h('div', { class: 'xp-resume', role: 'status' }, icon('arrow-clockwise', 22),
    h('div', { class: 'xp-resume-t' }, h('b', {}, 'An export stopped part-way'), h('span', {}, `${k.done.length} of ${count(k.total, 'file')} made · ${count(k.photos.length, 'photo')}. What the engine made is kept.`)),
    h('div', { class: 'xp-resume-k' }, h('button', { type: 'button', class: 'xp-btn primary', onclick: resume }, 'Resume'), h('button', { type: 'button', class: 'xp-btn', onclick: () => { runner.forget(); draw(); } }, 'Discard')));
}

/** Starts an export of `list` over the screen's photos. @param {Recipe[]} list */
async function go(list) {
  if (!list.length || !S.photos.length) return;
  if (S.dest.kind === 'folder' && !(await deps.mayWrite(S.dest.handle))) { S.dest = { kind: 'downloads' }; draw(); return; }
  const d = deps.detail(), best = d !== 'full' && S.star.can, tta = d === 'ultra' && best ? 4 : 1;
  const sum = summary(allJobs(list, S.photos, deps.extras()));
  deps.set('export.last', list.map((r) => r.id)).catch(() => {});
  void runner.start({ photos: S.photos, recipes: list, dest: S.dest, best, tta, guess: deps.etaMs(sum.px, best, tta, S.photos.reduce((n, p) => n + p.w * p.h, 0)) });
}
/** Export again: the same recipes over the same photos. */
function again() { const l = recipes().filter((r) => runner.run.recipes.includes(r.id)); runner.reset(); void go(l.length ? l : recipes().filter((r) => r.on)); }
function leave() { runner.reset(); deps.back(); }

/** Reads what the page shows from the route: the photos, Starfish, the room, the kept folder. @param {any} r */
async function load(r) {
  S.route = r;
  S.photos = await deps.photoInfos(r.photos === 'open' || !Array.isArray(r.photos) ? 'open' : r.photos);
  [S.star, S.room, S.folder] = await Promise.all([deps.starfish(), deps.room(), deps.savedFolder()]);
  if (S.folder && deps.mine('export.dest', '') === 'folder') S.dest = { kind: 'folder', handle: S.folder, name: S.folder.name };
  const d = deps.detail(), best = d !== 'full' && S.star.can, wide = recipes().some((x) => x.on && x.space === 'display-p3');
  S.made = S.photos.length === 1 ? await deps.madeAlready({ wide, ultra: best && d === 'ultra' }) : 0;
  draw();
  const k = r.resume ? runner.leftOff() : null;   // the Library's "Carry on" (library/screen.js `leftBanner`): it goes on at once
  if (k && runner.run.status === 'idle') await resumeKept(k);
}

/** Registers the screen under `export` (§3.1). */
export function registerExport() {
  let stopDrag = () => {};
  deps.registerScreen('export', {
    kind: 'page',
    keep: false,
    async mount(el, r) {
      S.el = el;
      el.classList.add('xp');
      S.bar = deps.topbar({ back: { label: 'Back', run: () => deps.back() }, title: 'Export' });
      S.body = h('main', { class: 'xp-body' }); S.foot = h('footer', { class: 'xp-foot' });
      el.append(S.bar.el, S.body, S.foot);
      stopDrag = deps.edgeDrag(el, { header: S.bar.el, leave: () => deps.back() }) || (() => {});
      const re = () => { if (runner.run.status === 'idle') soon(); };
      S.stops = [deps.watch('export.recipes', re), deps.watch('export.extra', re), deps.watch('export.tta', re)];
      runner.events.addEventListener('change', soon);
      await deps.ready;
      await load(r);
    },
    route(r) { if (r.screen === 'export' && JSON.stringify(r.photos) !== JSON.stringify(S.route?.photos)) void load(r); },
    save() { return { scroll: S.body?.scrollTop || 0 }; },
    restore(s) { if (s?.scroll && S.body) requestAnimationFrame(() => { if (S.body) S.body.scrollTop = s.scroll; }); },
    unmount() { stopDrag(); for (const s of S.stops) s?.(); runner.events.removeEventListener('change', soon); Object.assign(S, { el: null, bar: null, body: null, foot: null, route: null }); },
  });
}
