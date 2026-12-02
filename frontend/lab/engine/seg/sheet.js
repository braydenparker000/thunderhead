// @ts-check
// The sheet before the first AI mask of a quality: what will be downloaded, how big, under what licences, what it
// costs a phone; Download or Not now; then the download's progress, and what went wrong if it did. Shown once a phone
// and quality (the networks are kept after). Also the quality's card for Settings › Storage (`tierCard`). Styled in place
// (the page's CSP allows style attributes), in the editor's dark surface.
import { kept, download as fetchAll, bytesOf, chosen, choose, has } from './files.js';
import { TIERS } from './nets.js';

const MB = (/** @type {number} */ b) => `${(b / 1e6).toFixed(1)} MB`;
/** An element. @param {string} tag @param {Record<string, string>} at @param {(Node | string | null)[]} kids */
const h = (tag, at = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); e.append(...kids.filter((k) => k !== null)); return e; };
const BTN = 'min-height:44px;padding:0 18px;border-radius:22px;border:0;font:inherit;font-weight:600;';
/** What each quality is, for the owner (the costs on a phone are estimates from the work each does; nets.js). */
export const ABOUT = {
  standard: 'Small networks (U²-Netp for the subject at 320 px, DeepLab EdgeTPU for the sky): about a second or two a mask on a phone, little memory.',
  high: 'Adds IS-Net, which finds the subject at 1024 px and follows hair and fine edges far better, and keeps the small ones for the sky and as the fallback. About 5–20 s a Subject mask on a phone’s GPU, and about 380 MB of GPU memory while it runs (phones of 6 GB or more; others use the small network and say so).',
};

/** Resolves true once a quality's networks are on this phone (asking first, with the size and licences), false when
 * the owner says not now; for the high quality, Not now still resolves true when the standard networks are here (the
 * mask is then made by them, and says so). @param {{ parent?: HTMLElement, tier?: 'standard' | 'high' }} [o] */
export async function prepare(o = {}) {
  const t = o.tier || chosen(), nets = /** @type {import('./files.js').Net[]} */ (o.nets || TIERS[t]);
  if (await kept(nets)) return true;
  const missing = /** @type {typeof nets} */ ([]);
  for (const n of nets) if (!(await has(n))) missing.push(n);
  const total = bytesOf(missing) - (o.nets && await kept([])) * 0, fallback = !o.nets && t === 'high' && (await kept(TIERS.standard));
  return new Promise((done) => {
    const ctl = new AbortController();
    const bar = h('div', { style: 'height:4px;border-radius:2px;background:#ffffff22;overflow:hidden;margin:14px 0 4px;display:none' }, h('div', { style: 'height:100%;width:0;background:#fff;transition:width .2s' }));
    const said = h('p', { style: 'margin:6px 0 0;min-height:1.3em;font-size:13px;opacity:.75', 'aria-live': 'polite' });
    const go = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:#fff;color:#000` }, `Download ${MB(total)}`));
    const no = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:#ffffff1f;color:#fff` }, fallback ? 'Use standard' : 'Not now'));
    const list = h('ul', { style: 'margin:10px 0 0;padding-left:18px;font-size:13px;line-height:1.5;opacity:.85' },
      ...missing.map((n) => h('li', {}, `${n.what}: ${MB(n.bytes)}, `, h('a', { href: n.notice, target: '_blank', rel: 'noopener', style: 'color:inherit' }, n.licence))));
    const box = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Download AI masks', 'data-seg-sheet': '', style: 'position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-end;justify-content:center;background:#0008' },
      h('div', { style: 'width:min(100%,480px);box-sizing:border-box;padding:20px 16px calc(16px + env(safe-area-inset-bottom));background:#1c1c1e;color:#fff;border-radius:16px 16px 0 0;font:15px/1.4 system-ui,sans-serif' },
        h('h2', { style: 'margin:0;font-size:17px' }, o.nets ? `Download ${o.nets.map((n) => n.short).join(' and ')}?` : t === 'high' ? 'Download high-quality AI masks?' : 'Download AI masks?'),
        h('p', { style: 'margin:8px 0 0;opacity:.85' }, o.nets ? `${o.why || o.nets.map((n) => /** @type {any} */ (n).enables || n.what).join('; ')}. Found on this phone by an open network, ${MB(total)} to download once and kept for use with no signal. You can remove it in Settings › Storage.`
          : `AI masks are found on this phone by open networks, ${MB(total)} to download once and kept for use with no signal. ${ABOUT[t]} You can change the quality or remove them in Settings › Storage.`),
        list, bar, said,
        h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' }, no, go)));
    const close = (/** @type {boolean} */ v) => { box.remove(); done(v); };
    no.onclick = () => { ctl.abort(); close(!!fallback); };
    go.onclick = async () => {
      go.disabled = true; bar.style.display = 'block'; said.textContent = 'Downloading…';
      try {
        await fetchAll({ nets, signal: ctl.signal, onProgress: (d, tt) => { /** @type {HTMLElement} */ (bar.firstChild).style.width = `${Math.round((100 * d) / tt)}%`; said.textContent = `${MB(d)} of ${MB(tt)}`; } });
        close(true);
      } catch (e) {
        if (/** @type {any} */ (e)?.name === 'AbortError') return;
        said.textContent = navigator.onLine ? `The download failed: ${/** @type {any} */ (e)?.message || e}` : 'No signal: try again when you are online.';
        go.disabled = false; go.textContent = 'Try again';
      }
    };
    (o.parent || document.body).append(box);
    go.focus();
  });
}

/** Settings › Storage: the AI masks' quality, Standard or High, with what each costs; choosing High downloads it (after
 * the sheet), choosing Standard lets the larger networks go. `after` is called once a choice has settled. @param {() => void} [after] */
export function tierCard(after = () => {}) {
  const box = h('div', { 'data-seg-tier': '', role: 'radiogroup', 'aria-label': 'AI mask quality', style: 'display:grid;gap:8px;padding:8px 0' });
  const draw = () => {
    const now = chosen();
    box.replaceChildren(...(/** @type {const} */ (['standard', 'high'])).map((t) => {
      const extra = t === 'high' ? bytesOf(TIERS.high) - bytesOf(TIERS.standard) : bytesOf(TIERS.standard);
      const input = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'seg-tier', value: t, style: 'margin:3px 0 0;width:20px;height:20px;flex:none' }));
      input.checked = now === t;
      input.onchange = async () => {
        if (t === 'high') { await choose('high'); if (!(await prepare({ tier: 'high' })) || !(await kept(TIERS.high))) await choose('standard'); }
        else await choose('standard');
        draw(); after();
      };
      return h('label', { style: 'display:flex;gap:10px;align-items:flex-start;min-height:44px;cursor:pointer' }, input,
        h('span', {}, h('strong', {}, t === 'high' ? `High (+${MB(extra)})` : `Standard (${MB(extra)})`), h('br'), h('small', { style: 'opacity:.75' }, ABOUT[t])));
    }));
  };
  draw();
  return box;
}
