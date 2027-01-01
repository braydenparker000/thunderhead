// @ts-check
// Choosing the photos to compare (EDITOR-ARCHITECTURE.md §4.8 Survey): from a Library selection, two to eight, then
// `library:survey { ids }` for the editor's survey mode (WP10, through the shell). Until that mode is there, the
// Library shows its own simple survey: the chosen photos side by side, fitted, one of them chosen to rate, flag or
// open, ✕ taking one out.
import * as store from '../app/store.js';
import * as deps from './library/deps.js';
import { h, icon, sheet, snack, layer, sheetOpen, starRow } from './library/dom.js';
import { pencil } from './library/pencil.js';
import * as thumbs from './library/thumbs.js';
import { markKeys } from './library/marks.js';

export const MIN = 2, MAX = 8;
/** Asks which photos to compare when there are more than eight (or picks all when they fit); null when cancelled.
 * @param {string[]} ids @returns {Promise<string[] | null>} */
export function pickSurvey(ids) {
  if (ids.length >= MIN && ids.length <= MAX) return Promise.resolve(ids);
  if (ids.length < MIN) { snack('Select two or more'); return Promise.resolve(null); }
  return new Promise((res) => {
    const on = new Set(ids.slice(0, MAX)), go = h('button.lib-btn.primary');
    let said = false;
    const tally = () => { go.textContent = `Compare ${on.size}`; go.toggleAttribute('disabled', on.size < MIN); };
    const tiles = ids.map((id) => {
      const p = store.photos().find((x) => x.id === id), c = /** @type {HTMLCanvasElement} */ (h('canvas.lib-imp-pic', { width: '160', height: '160' }));
      if (p) thumbs.get(id, 160, thumbs.verOf(p)).then((bm) => { if (bm) thumbs.paint(c, bm); });
      const el = h(`button.lib-imp${on.has(id) ? '.on' : ''}`, { 'aria-pressed': String(on.has(id)), 'aria-label': p?.name || id, onclick: () => {
        if (on.has(id)) on.delete(id); else if (on.size >= MAX) { snack(`Eight at most`); return; } else on.add(id);
        el.classList.toggle('on', on.has(id)); el.setAttribute('aria-pressed', String(on.has(id))); tally();
      } }, c, h('span.lib-imp-name', null, p?.name || ''), h('span.lib-check', null, icon('check', 16)));
      return el;
    });
    go.addEventListener('click', () => { said = true; s.close(); res(ids.filter((id) => on.has(id))); });
    const s = sheet({ title: 'Compare which?', body: h('div.lib-imp-body', null, h('p.lib-list-note', null, `Two to eight of the ${ids.length}.`), h('div.lib-imp-grid', null, ...tiles)), foot: h('div.lib-row-end', null, go), onClose: () => { if (!said) res(null); } });
    tally();
  });
}
/** From a selection to a survey: chosen, then the editor's survey mode, or the Library's own. @param {string[]} ids */
export async function surveyFrom(ids) {
  const chosen = await pickSurvey(ids);
  if (!chosen) return;
  if (!(await deps.survey(chosen))) showSurvey(chosen);
}

/** The Library's own survey (until WP10's): fitted panes, one chosen. @param {string[]} ids */
export function showSurvey(ids) {
  let list = [...ids], cur = 0;
  const panes = h('div.lib-survey-panes'), line = h('p.lib-cull-shot', { role: 'status' }), marks = markKeys({ get: () => rec(), set: (patch) => set(patch) });
  const el = h('div.lib-cull.lib-survey', { role: 'dialog', 'aria-label': 'Compare', tabindex: '-1' },
    h('header.lib-cull-top', null, h('button.lib-icon-btn', { 'aria-label': 'Back to the grid', onclick: () => close() }, icon('back')), h('div.lib-heading', null, h('h2.lib-cull-name', null, 'Compare'), line),
      h('button.lib-pill', { onclick: () => { const id = list[cur]; close(); deps.openPhoto(id); } }, 'Edit')),
    panes, h('footer.lib-cull-plate', null, marks.el));
  (layer.el || document.body).append(el); el.focus({ preventScroll: true });
  const rec = () => store.photos().find((p) => p.id === list[cur]);
  const draw = () => {
    panes.dataset.n = String(list.length);
    panes.replaceChildren(...list.map((id, k) => {
      const p = store.photos().find((x) => x.id === id), img = /** @type {HTMLImageElement} */ (h('img', { alt: p?.name || '', decoding: 'async' }));
      store.jpegUrl(id).then((u) => { if (u) img.src = u; });
      return h(`div.lib-pane${k === cur ? '.on' : ''}${p?.flag === 'reject' ? '.reject' : ''}`, { onclick: () => { cur = k; draw(); } }, img,
        h('span.lib-pane-marks', null, p?.rating ? starRow(p.rating, 15) : null), p?.flag === 'pick' ? pencil('tick', id) : p?.flag === 'reject' ? pencil('cross', id) : null,
        h('button.lib-icon-btn.lib-pane-x', { 'aria-label': `Take ${p?.name || 'it'} out`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); list.splice(k, 1); if (list.length < MIN) { close(); return; } cur = Math.min(cur, list.length - 1); draw(); } }, icon('x', 18)));
    }));
    const p = rec();
    line.textContent = p ? `${p.name} · ${cur + 1} of ${list.length}` : '';
    marks.paint();
  };
  /** @param {Partial<store.Photo>} patch */
  const set = (patch) => { store.update(list[cur], patch).catch(() => {}).then(draw); };
  /** @param {KeyboardEvent} e */
  const keys = (e) => {
    if (sheetOpen() || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') close(); else if (k === 'arrowright') { cur = (cur + 1) % list.length; draw(); } else if (k === 'arrowleft') { cur = (cur - 1 + list.length) % list.length; draw(); }
    else if (/^[0-5]$/.test(k)) set({ rating: +k }); else if (k === 'p') set({ flag: 'pick' }); else if (k === 'x') set({ flag: 'reject' }); else if (k === 'u') set({ flag: 'none' }); else return;
    e.preventDefault(); e.stopPropagation();
  };
  addEventListener('keydown', keys, true);
  const close = () => { removeEventListener('keydown', keys, true); el.remove(); };
  draw();
  return { close };
}
