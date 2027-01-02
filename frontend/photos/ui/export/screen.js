// @ts-check
// The Export screen (docs/design/EDITOR-ARCHITECTURE.md §3.1, §5.2): for the open photo (from the editor) or the
// Library's selection. One page before it runs: the photos themselves, the recipes as tiles, a tap turning each on or off (several on at
// once), its sign opening it in place (edit.js, over this screen; Back closes it), New recipe (a blank one or a starter);
// the Detail a RAW is made with; where the files go, when there is a choice; and at the foot what the button will make:
// about how many bytes, how long, and whether the browser's storage has the room. Then the running and done views
// (run.js). Every call out of the package goes through deps.js.
import { h, icon } from '../shell/dom.js';
import * as deps from './deps.js';
import * as runner from './runner.js';
import { STARTERS, extraFor, withExtra, allJobs, summary, sizeOf, bytesOf, count, dims, mb } from './recipes.js';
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
/** The ways a RAW file is made, each with what it costs in words. */
const detailWays = () => /** @type {['starfish' | 'ultra', string, string][]} */ ([
  ['starfish', netName, 'The finest detail and the least noise.'],
  ['ultra', 'Ultra', 'Four passes in place of one: cleaner, and about four times as long.'],
]);

/** The screen's state while it is shown. */
const S = {
  el: /** @type {HTMLElement | null} */ (null), bar: /** @type {ReturnType<typeof deps.topbar> | null} */ (null), body: /** @type {HTMLElement | null} */ (null), foot: /** @type {HTMLElement | null} */ (null),
  route: /** @type {any} */ (null), photos: /** @type {PhotoInfo[]} */ ([]), dest: /** @type {Dest} */ ({ kind: 'downloads' }), folder: /** @type {any} */ (null),
  star: /** @type {{ can: boolean, why: string, plain?: boolean }} */ ({ can: true, why: '' }), room: /** @type {number | null} */ (null), made: 0, scroll: 0, stops: /** @type {(() => void)[]} */ ([]), raf: 0,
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
  const same = last.length === on.length && on.every((r) => last.includes(r.id)), top = body.scrollTop;
  body.replaceChildren(
    kept ? resumeCard(kept) : '',
    first ? photosRow() : '',
    h('div', { class: 'xp-recipes', role: 'group', 'aria-label': 'Recipes' }, ...list.map((r) => recipeTile(r, extraFor(r, xs[r.id]), first)),
      h('button', { type: 'button', class: 'xp-new', disabled: list.length >= 24, onclick: newRecipe }, icon('plus', 20), h('span', {}, 'New recipe'))),
    // (a JPEG has no choice of detail: nothing is shown)
    S.star.can || (S.star.why && !S.star.plain) ? section(S.star.can ? detailChoice(d) : null, 'Detail',
      S.star.can ? h('p', { class: 'xp-sub' }, detailWays().find(([k]) => k === d)?.[2] || '') : null, S.star.why ? h('p', { class: 'xp-sub' }, S.star.why) : null) : '',
    deps.canPickFolder() ? section(destChoice(), 'Save to', S.dest.kind === 'folder' ? h('button', { type: 'button', class: 'xp-link', onclick: pickDest }, 'Choose another folder') : null) : '');
  body.scrollTop = top;
  foot.replaceChildren(...(first && last.length && !same ? [h('button', { type: 'button', class: 'xp-btn xp-last', onclick: () => go(list.filter((r) => last.includes(r.id))) }, `Same as last time: ${last.map((id) => list.find((r) => r.id === id)?.name).join(', ')}`)] : []),
    ...(sum.files ? tight(sum, best, sensor) : []),
    h('div', { class: 'xp-foot-row' }, sum.files ? sumLine(sum, ms) : null,
      h('button', { type: 'button', class: 'xp-go', disabled: !on.length || !first, onclick: () => go(on) }, !first ? 'Nothing to export' : !on.length ? 'Choose a recipe' : `Export ${count(sum.files, 'file')}`)));
}
/** A part of the page: its name, a choice beside it where it has one, and what is under it. @param {HTMLElement | null} choice @param {string} title @param {...(Node | null)} kids */
const section = (choice, title, ...kids) => h('section', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, h('h2', {}, title), choice), ...kids);
/** What is being exported: the one photo whole, or a row of them. */
function photosRow() {
  const one = S.photos.length === 1;
  return h('div', { class: `xp-photos${one ? ' one' : ''}`, 'aria-hidden': 'true' }, ...S.photos.slice(0, 12).map((p) => h('img', { class: 'xp-photo', src: deps.thumb(p.id) || null, alt: '', decoding: 'async', draggable: 'false' })));
}

/** A recipe: its name, what it makes of this photo, on or off by a tap, and the sign that opens it. @param {Recipe} r @param {any} x @param {PhotoInfo | undefined} first */
function recipeTile(r, x, first) {
  const s = first ? sizeOf(r, x, first.w, first.h) : null, bits = r.format === 'tiff' || (r.format === 'png' && r.depth === 16) ? 16 : 8;
  const kind = `${r.format.toUpperCase()} ${r.format === 'jpeg' ? `${r.quality}${r.hdr ? ' HDR' : ''}` : `${bits}-bit`}`, size = s ? `${dims(s)}` : '';
  const main = h('button', { type: 'button', role: 'switch', id: `xp-on-${r.id}`, class: 'xp-rc-main', 'aria-checked': String(r.on), 'aria-label': `Export with ${r.name}`, 'aria-description': [kind, size].filter(Boolean).join(', '),
    onclick: () => void deps.set('export.recipes', recipes().map((y) => (y.id === r.id ? { ...y, on: !y.on } : y))) },
  h('span', { class: 'xp-rc-name' }, r.name), h('span', { class: 'xp-rc-line' }, `${kind}\n${size}`), h('span', { class: 'xp-rc-tick' }, icon('check', 13)));
  return h('div', { class: `xp-rc${r.on ? ' on' : ''}`, dataset: { id: r.id } }, main, h('button', { type: 'button', class: 'xp-rc-edit', 'aria-label': `Edit ${r.name}`, onclick: () => openEditor(r.id, S.el, first) }, icon('sliders-horizontal', 17)));
}
/** New recipe: a starter not there yet, or a copy of the first to change. */
function newRecipe() {
  const have = new Set(recipes().map((r) => r.id));
  deps.openSheet({ id: 'new-recipe', title: 'New recipe', height: 'auto', items: [
    ...STARTERS().filter((s) => !have.has(s.recipe.id)).map((s) => ({ label: s.recipe.name, run: () => void deps.set('export.recipes', [...recipes(), { ...withExtra(s.recipe, {}, s.extra), on: true }]) })),
    { label: 'Make your own', icon: 'plus', run: () => void blank() }] });
}
async function blank() {
  const l = recipes(), id = `r${Date.now().toString(36)}`;
  await deps.set('export.recipes', [...l, { ...(l[0] || STARTERS()[0].recipe), id, name: `Recipe ${l.length + 1}`, on: true, file: '{name}_{recipe}' }]);
  openEditor(id, S.el, S.photos[0]);
}

/** @param {'full' | 'starfish' | 'ultra'} d */
const detailChoice = (d) => deps.segmented('Detail', detailWays().map(([k, name]) => [k, name]), d, (k) => void deps.setDetail(k).then(draw));
const keepDest = (/** @type {string} */ k) => void deps.set('export.dest', k).catch(() => {});
const toFolder = () => { S.dest = { kind: 'folder', handle: S.folder, name: S.folder.name }; keepDest('folder'); draw(); };
async function pickDest() { try { S.folder = await deps.pickFolder(); toFolder(); } catch { draw(); /* not chosen */ } }
const destChoice = () => deps.segmented('Save to', [['downloads', 'Downloads'], ['folder', S.folder ? S.folder.name : 'Folder']], S.dest.kind, (k) => {
  if (k === 'folder') { if (S.folder) toFolder(); else void pickDest(); } else { S.dest = { kind: 'downloads' }; keepDest('downloads'); draw(); }
});

/** What the button will make, beside it: about how many bytes, and how long. @param {ReturnType<typeof summary>} sum @param {number | null} ms */
function sumLine(sum, ms) {
  const made = S.made >= 0.01 ? `${Math.round(S.made * 100)} % is made` : '';
  return h('div', { class: 'xp-sum' }, h('p', { 'aria-label': `About ${mb(sum.bytes)}` }, mb(sum.bytes)), made || ms !== null ? h('p', {}, made || deps.about(/** @type {number} */ (ms))) : null);
}
/** What is in the way: the room left on the phone. @param {ReturnType<typeof summary>} sum @param {boolean} best @param {number} sensor */
function tight(sum, best, sensor) {
  const need = sum.bytes + (best ? sensor * 8 / Math.max(1, sum.photos) : 0);
  return S.room !== null && S.room < need * 1.5 ? [h('p', { class: 'xp-warn' }, `Space is tight: ${mb(S.room)} free, and this needs about ${mb(need)} while it works.`)] : [];
}

/** Carries on from the plan an export left. */
async function resumeKept(/** @type {import('./runner.js').Kept} */ k) {
  const l = recipes().filter((r) => k.recipes.includes(r.id)), photos = await deps.photoInfos(k.photos);
  if (!l.length || !photos.length) { runner.forget(); draw(); return; }
  void runner.start({ photos, recipes: l, dest: S.dest, best: k.best, tta: k.tta, guess: null, skip: k.done });
}
function resumeCard(/** @type {import('./runner.js').Kept} */ k) {
  const resume = () => resumeKept(k);
  return h('div', { class: 'xp-resume', role: 'status' },
    h('div', { class: 'xp-resume-t' }, h('b', {}, 'An export stopped'), h('span', {}, `${k.done.length} of ${count(k.total, 'file')} made`)),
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
