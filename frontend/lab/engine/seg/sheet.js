// @ts-check
// The sheet before the first AI mask: what will be downloaded, how big, under what licences; Download or Not now; then
// the download's progress, and what went wrong if it did. Shown once a phone (the networks are kept after). Styled in
// place (the page's CSP allows style attributes), in the editor's dark surface.
import { kept, download as fetchAll, TOTAL } from './files.js';
import { NETS } from './nets.js';

const download = { bytes: TOTAL, nets: NETS };

const MB = (/** @type {number} */ b) => `${(b / 1e6).toFixed(1)} MB`;
/** An element. @param {string} tag @param {Record<string, string>} at @param {(Node | string)[]} kids */
const h = (tag, at = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); e.append(...kids); return e; };
const BTN = 'min-height:44px;padding:0 18px;border-radius:22px;border:0;font:inherit;font-weight:600;';

/** Resolves true once the networks are on this phone (asking first, with the size and licences), false when the owner
 * says not now. @param {{ parent?: HTMLElement }} [o] */
export async function prepare(o = {}) {
  if (await kept()) return true;
  return new Promise((done) => {
    const ctl = new AbortController();
    const bar = h('div', { style: 'height:4px;border-radius:2px;background:#ffffff22;overflow:hidden;margin:14px 0 4px;display:none' }, h('div', { style: 'height:100%;width:0;background:#fff;transition:width .2s' }));
    const said = h('p', { style: 'margin:6px 0 0;min-height:1.3em;font-size:13px;opacity:.75', 'aria-live': 'polite' });
    const go = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:#fff;color:#000` }, 'Download'));
    const no = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:#ffffff1f;color:#fff` }, 'Not now'));
    const list = h('ul', { style: 'margin:10px 0 0;padding-left:18px;font-size:13px;line-height:1.5;opacity:.85' },
      ...download.nets.map((n) => h('li', {}, `${n.what}: ${MB(n.bytes)}, `, h('a', { href: n.notice, target: '_blank', rel: 'noopener', style: 'color:inherit' }, n.licence))));
    const box = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Download AI masks', 'data-seg-sheet': '', style: 'position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-end;justify-content:center;background:#0008' },
      h('div', { style: 'width:min(100%,480px);box-sizing:border-box;padding:20px 16px calc(16px + env(safe-area-inset-bottom));background:#1c1c1e;color:#fff;border-radius:16px 16px 0 0;font:15px/1.4 system-ui,sans-serif' },
        h('h2', { style: 'margin:0;font-size:17px' }, 'Download AI masks?'),
        h('p', { style: 'margin:8px 0 0;opacity:.85' }, `Subject and Sky masks are found on this phone by two open networks, ${MB(download.bytes)} in all, downloaded once and kept for use with no signal. You can remove them in Settings › Storage.`),
        list, bar, said,
        h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' }, no, go)));
    const close = (/** @type {boolean} */ v) => { box.remove(); done(v); };
    no.onclick = () => { ctl.abort(); close(false); };
    go.onclick = async () => {
      go.disabled = true; bar.style.display = 'block'; said.textContent = 'Downloading…';
      try {
        await fetchAll({ signal: ctl.signal, onProgress: (d, t) => { /** @type {HTMLElement} */ (bar.firstChild).style.width = `${Math.round((100 * d) / t)}%`; said.textContent = `${MB(d)} of ${MB(t)}`; } });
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
