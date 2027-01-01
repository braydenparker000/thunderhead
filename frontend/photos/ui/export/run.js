// @ts-check
// The Export screen while an export runs and when it is done (docs/design/EDITOR-ARCHITECTURE.md §3.1, §7.2): the
// whole export's figures (files done of how many, the time left as it updates), each file's row (its photo's tile,
// name, recipe and size, and its state: waiting, being made, saved, or why it failed), Pause and Cancel; then where
// the files went, the ones that failed and why, Share (where the phone takes files), Save again (Downloads or a
// folder), Export again and Done. Drawn from runner.js's state on each change.
import { pencil } from '../library/pencil.js';
import { h, icon } from '../shell/dom.js';
import * as deps from './deps.js';
import * as runner from './runner.js';
import { count, mb } from './recipes.js';

/** @param {HTMLElement} body @param {HTMLElement} foot @param {ReturnType<typeof import('../shell/topbar.js').topbar>} bar @param {{ again: () => void, done: () => void, folderOk: boolean }} o */
export function runView(body, foot, bar, o) {
  const R = runner.run, f = runner.figures(), live = R.status === 'running' || R.status === 'paused';
  const saved = R.rows.filter((r) => r.state === 'done'), bad = R.rows.filter((r) => r.state === 'error'), where = [...new Set(saved.map((r) => r.where).filter((w) => w && w !== 'before'))];
  bar.set({ title: live ? (R.status === 'paused' ? 'Paused' : 'Exporting') : R.status === 'cancelled' ? 'Export stopped' : 'Exported', sub: `${count(new Set(R.rows.map((r) => r.job.photo)).size, 'photo')} · ${count(R.rows.length, 'file')}` });
  const pct = Math.round(f.frac * 100);
  const head = live
    ? h('div', { class: 'xp-big' },
      h('div', { class: 'xp-big-n' }, h('b', {}, String(f.done)), h('span', {}, ` of ${f.of}`)),
      h('div', { class: 'xp-big-l' }, R.status === 'paused' ? 'Paused · what was made is kept' : f.eta == null ? 'Working out the time…' : `${pct} % · ${deps.left(f.eta)}`),
      h('div', { class: 'xp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Export progress' }, h('span', { class: 'xp-bar-in' })),
      deps.setting('export.keepScreenOn') ? h('p', { class: 'xp-sub' }, 'The screen stays on. You can leave this screen; the export carries on.') : h('p', { class: 'xp-sub' }, 'Keep the screen on: a phone that sleeps can stop the export.'))
    : h('div', { class: `xp-big done${bad.length && !saved.length ? ' bad' : ''}` },
      h('div', { class: 'xp-big-ic' }, saved.length ? pencil('tick', saved[0].job.file, true) : icon('warning-circle', 44)),
      h('div', { class: 'xp-big-n' }, h('b', {}, String(saved.length)), h('span', {}, ` ${saved.length === 1 ? 'file' : 'files'} saved`)),
      h('div', { class: 'xp-big-l' }, [where.length ? `to ${where.join(', ')}` : '', R.ms ? `in ${secs(R.ms)}` : '', R.status === 'cancelled' ? 'cancelled' : ''].filter(Boolean).join(' · ')));
  body.replaceChildren(head,
    bad.length ? h('div', { class: 'xp-errs', role: 'alert' }, h('b', {}, `${count(bad.length, 'file')} not made`), ...bad.map((r) => h('p', {}, h('span', {}, r.job.file), ` — ${r.why}`))) : '',
    h('ul', { class: 'xp-files', 'aria-label': 'Files' }, ...R.rows.map((r) => fileRow(r))));
  // the bar's width: a custom property set through the CSSOM (the page's CSP allows no style attribute)
  /** @type {HTMLElement | null} */ (body.querySelector('.xp-bar-in'))?.style.setProperty('--p', String(f.frac));
  if (live) {
    foot.replaceChildren(h('div', { class: 'cut' },
      R.status === 'paused' ? h('button', { type: 'button', class: 'xp-go', onclick: () => resume() }, icon('play', 18), 'Resume') : h('button', { type: 'button', class: 'xp-btn wide', onclick: runner.pause }, icon('pause', 18), 'Pause'),
      h('button', { type: 'button', class: 'xp-btn wide danger', onclick: runner.cancel }, icon('x', 18), 'Cancel')));
    return;
  }
  const made = saved.filter((r) => r.made).map((r) => /** @type {import('./deps.js').Made} */ (r.made)), files = deps.shareable(made);
  const say = (/** @type {string} */ t) => { const p = body.querySelector('.xp-said') || body.insertBefore(h('p', { class: 'xp-said', role: 'status' }), body.children[1] || null); p.textContent = t; };
  foot.replaceChildren(
    h('div', { class: 'xp-foot-row' },
      files ? h('button', { type: 'button', class: 'xp-btn wide', onclick: () => navigator.share({ files }).catch(() => {}) }, icon('export', 18), 'Share') : null,
      made.length ? h('button', { type: 'button', class: 'xp-btn wide', onclick: async () => say(await runner.saveAgain({ kind: 'downloads' })) }, icon('download-simple', 18), 'Download') : null,
      made.length && o.folderOk ? h('button', { type: 'button', class: 'xp-btn wide', onclick: () => toFolder(say) }, icon('arrow-up', 18), 'To folder') : null),
    h('div', { class: 'cut' },
      h('button', { type: 'button', class: 'xp-btn wide', onclick: o.again }, icon('arrow-clockwise', 18), 'Export again'),
      h('button', { type: 'button', class: 'xp-go', onclick: o.done }, 'Done')));
}
/** @param {import('./runner.js').Row} r */
function fileRow(r) {
  const R = runner.run, st = r.state === 'making' ? `${Math.round(R.part * 100)} %` : r.state === 'done' ? (r.where === 'before' ? 'Made before' : 'Saved') : r.state === 'error' ? 'Failed' : r.state === 'stopped' ? 'Not made' : 'Waiting';
  const size = r.made ? `${r.made.width} × ${r.made.height} · ${mb(r.made.blob.size)}` : `${r.job.w} × ${r.job.h}`;
  return h('li', { class: `xp-file ${r.state}` },
    h('img', { class: 'xp-thumb', src: deps.thumb(r.job.photo), alt: '', loading: 'lazy', decoding: 'async' }),
    h('div', { class: 'xp-file-t' }, h('b', {}, r.job.file), h('span', {}, `${r.job.recipeName} · ${size}`), r.why ? h('span', { class: 'xp-file-why' }, r.why) : null),
    h('span', { class: `xp-state ${r.state}` }, st));
}
const secs = (/** @type {number} */ ms) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

/** Resume after a Pause: the same plan, the files made skipped; the photo in hand carries on from its kept bands. */
async function resume() {
  const R = runner.run, l = /** @type {any[]} */ (deps.setting('export.recipes')).filter((r) => R.recipes.includes(r.id));
  const photos = await deps.photoInfos(R.photos);
  void runner.start({ photos, recipes: l, dest: R.dest, best: R.best, tta: R.tta, guess: null, skip: R.rows.filter((r) => r.state === 'done').map((r) => r.job.key) });
}
/** Saves every made file into a folder: the one kept, or one chosen now. @param {(t: string) => void} say */
async function toFolder(say) {
  try {
    let d = await deps.savedFolder();
    if (!d || !(await deps.mayWrite(d))) d = await deps.pickFolder();
    say(await runner.saveAgain({ kind: 'folder', handle: d, name: d.name }));
  } catch (err) { if (/** @type {any} */ (err)?.name !== 'AbortError') say(`Not saved: ${/** @type {any} */ (err)?.message || err}`); }
}
