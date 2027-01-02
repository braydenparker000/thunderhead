// @ts-check
// The sheet before the first AI mask of a quality: what will be downloaded, how big, under what licences, what it
// gives; Download or Not now; then the download's progress, and what went wrong if it did. Shown once a phone
// and quality (the networks are kept after). Also the quality's card for Settings › Storage (`tierCard`). Styled in place
// (the page's CSP allows style attributes), in the page's own type and plate (ui/tokens.css), with plain greys where it has none.
import { kept, download as fetchAll, bytesOf, chosen, choose, has, drop } from './files.js';
import { TIERS, ALL } from './nets.js';
import { RUNTIME } from './best.js';

const MB = (/** @type {number} */ b) => `${(b / 1e6).toFixed(1)} MB`;
/** An element. @param {string} tag @param {Record<string, string>} at @param {(Node | string | null)[]} kids */
const h = (tag, at = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); e.append(...kids.filter((k) => k !== null)); return e; };
const INK2 = 'var(--ed-ink-2,#c4c4c4)', KEY = 'var(--ed-surface-3,#262626)', LINE = '1px solid var(--ed-line,#232323)';
const BTN = 'min-height:44px;padding:0 18px;border-radius:var(--ed-key-radius,8px);border:0;font:inherit;font-size:15px;font-weight:500;';
const LINK = 'color:inherit;text-decoration:underline;text-decoration-color:#666;text-underline-offset:3px';
/** What each quality gives, for the owner (what it costs a phone: nets.js). */
export const ABOUT = {
  standard: 'Quick, and light on memory.',
  high: 'Cleaner hair, leaves and twigs, in 5 to 20 seconds a mask. Needs a phone with 6 GB of memory.',
};
/** What each network is for, in a few words (its own name stands under it, with its licence). */
const FOR = /** @type {Record<string, string>} */ ({
  u2netp: 'Subject and background', 'deeplab-edgetpu-ade32': 'Sky', 'isnet-general': 'Subject, high quality', 'selfie-multiclass': 'People, hair, skin and clothes', skyseg: 'Sky, high quality',
  birefnet: 'Subject, finest edges', 'birefnet-512': 'Subject, fine edges', 'sam2.1-small': 'Objects you tap', 'face-parsing': 'Eyes, brows, lips, teeth and face', 'rfdetr-base': 'Small and distant people', lama: 'Remove',
});
const purpose = (/** @type {any} */ n) => FOR[n.id] || n.enables || n.what;
/** A network's fine print: its name, size and licence (the notice linked). @param {any} n @param {number} size */
const fine = (n, size) => [`${n.short}, ${MB(size)}, `, h('a', { href: n.notice, target: '_blank', rel: 'noopener', style: LINK }, n.licence)];

/** Resolves true once a quality's networks are on this phone (asking first, with the size and licences), false when
 * the owner says not now; for the high quality, Not now still resolves true when the standard networks are here (the
 * mask is then made by them, and says so). @param {{ parent?: HTMLElement, tier?: 'standard' | 'high', nets?: import('./files.js').Net[] }} [o] */
export async function prepare(o = {}) {
  const t = o.tier || chosen(), nets = o.nets || TIERS[t];
  if (await kept(nets)) return true;
  const missing = /** @type {typeof nets} */ ([]);
  for (const n of nets) if (!(await has(n))) missing.push(n);
  const total = bytesOf(missing), fallback = !o.nets && t === 'high' && (await kept(TIERS.standard));
  return new Promise((done) => {
    const ctl = new AbortController();
    const bar = h('div', { style: `height:4px;border-radius:2px;background:${KEY};overflow:hidden;margin:20px 0 0;display:none` }, h('div', { style: 'height:100%;width:0;background:var(--ed-paper,#f2f2f2);transition:width .2s' }));
    const said = h('p', { style: `margin:8px 0 0;min-height:1.3em;font-size:14px;color:${INK2}`, 'aria-live': 'polite' });
    const go = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:var(--ed-paper,#f2f2f2);color:#111` }, `Download ${MB(total)}`));
    const no = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', style: `${BTN}background:none;color:${INK2}` }, fallback ? 'Use standard' : 'Not now'));
    const list = h('ul', { style: 'margin:16px 0 0;padding:0;list-style:none' },
      ...missing.map((n) => h('li', { style: `padding:10px 0;border-top:${LINE}` }, purpose(n), h('div', { style: `margin-top:2px;font-size:14px;color:${INK2}` }, ...fine(n, n.bytes)))));
    const box = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Download AI masks', 'data-seg-sheet': '', style: 'position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,0.5)' },
      h('div', { style: 'width:min(100%,480px);max-height:92%;overflow:auto;box-sizing:border-box;padding:22px 20px calc(16px + env(safe-area-inset-bottom));background:var(--ed-plate,#161616);color:var(--ed-ink,#f2f2f2);border-radius:var(--ed-r-sheet,14px) var(--ed-r-sheet,14px) 0 0;font:16px/1.4 var(--ed-font,system-ui)' },
        h('h2', { style: 'margin:0;font-size:21px;font-weight:300;line-height:1.2' }, o.nets ? `Download ${o.nets.map((n) => n.short).join(' and ')}?` : t === 'high' ? 'Download high-quality AI masks?' : 'Download AI masks?'),
        h('p', { style: `margin:6px 0 0;color:${INK2}` }, `${o.nets ? '' : `${ABOUT[t]} `}It all runs on this phone, signal or not.`),
        list, bar, said,
        h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px' }, no, go)));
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
  const box = h('div', { 'data-seg-tier': '', role: 'radiogroup', 'aria-label': 'AI mask quality', style: 'padding:4px 0 8px' });
  const draw = () => {
    const now = chosen();
    box.replaceChildren(...(/** @type {const} */ (['standard', 'high'])).map((t, k) => {
      const extra = t === 'high' ? bytesOf(TIERS.high) - bytesOf(TIERS.standard) : bytesOf(TIERS.standard), on = now === t;
      const input = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'seg-tier', value: t, style: `appearance:none;box-sizing:border-box;margin:1px 0 0;width:22px;height:22px;flex:none;border-radius:50%;border:${on ? '7px solid var(--ed-paper,#f2f2f2)' : '2px solid var(--ed-ink-4,#8a8a8a)'}` }));
      input.checked = on;
      input.onchange = async () => {
        if (t === 'high') { await choose('high'); if (!(await prepare({ tier: 'high' })) || !(await kept(TIERS.high))) await choose('standard'); }
        else await choose('standard');
        draw(); after();
      };
      return h('label', { style: `display:flex;gap:14px;align-items:flex-start;min-height:44px;padding:12px 0;cursor:pointer${k ? `;border-top:${LINE}` : ''}` }, input,
        h('span', { style: 'flex:1;min-width:0' }, h('span', { style: 'display:flex;justify-content:space-between;gap:12px' }, t === 'high' ? 'High' : 'Standard', h('span', { style: `color:${INK2}` }, `${t === 'high' ? '+' : ''}${MB(extra)}`)),
          h('span', { style: `display:block;margin-top:2px;font-size:14px;color:${INK2}` }, ABOUT[t])));
    }));
  };
  draw();
  return box;
}

/** Settings › Storage's models card: every network, each with its size, licence (its notice linked), what it makes
 * possible and the phone it needs, and Download (with its progress) or Delete; one too big for this phone's memory
 * says so and is not offered. `after` is told when what is kept changes. @param {() => void} [after] */
export function modelsCard(after = () => {}) {
  const box = h('div', { 'data-seg-models': '' });
  const mem = /** @type {any} */ (navigator).deviceMemory;
  const row = async (/** @type {any} */ n) => {
    const here = await has(n), size = n.assets ? n.assets.reduce((/** @type {number} */ t, /** @type {any} */ f) => t + f.bytes, 0) : n.bytes;
    const need = n.minMemory || (n.gpuBytes >= 200e6 ? 6 : 0), fits = typeof mem !== 'number' || mem >= need;
    const bar = /** @type {HTMLProgressElement} */ (h('progress', { max: '1', value: '0', style: 'width:100%;height:4px;margin-top:8px;display:none;accent-color:#f2f2f2' }));
    const key = h('button', { type: 'button', style: `${BTN}${here ? 'background:none;padding-right:0;color:var(--ed-red-ink,#ff6468)' : `background:${KEY};color:var(--ed-ink,#f2f2f2)`}${here || fits ? '' : ';opacity:.4'}`, 'data-model': n.id }, here ? 'Delete' : 'Download');
    if (!here && !fits) key.setAttribute('disabled', '');
    key.onclick = async () => {
      key.setAttribute('disabled', '');
      if (here) { await drop(n); after(); void draw(); return; }
      bar.style.display = 'block'; key.textContent = '0%';
      try { await fetchAll({ nets: [n], onProgress: (d, t) => { bar.value = t ? d / t : 0; key.textContent = `${Math.round((t ? d / t : 0) * 100)}%`; } }); } catch (e) { key.textContent = 'Failed'; console.warn('seg download', e); }
      after(); void draw();
    };
    return h('div', { 'data-model-row': n.id, style: `display:grid;grid-template-columns:1fr auto;gap:0 14px;align-items:center;padding:12px 0;border-bottom:${LINE}` },
      h('span', {}, purpose(n), h('span', { style: `display:block;margin-top:2px;font-size:14px;color:${INK2}` }, ...fine(n, size), fits ? '' : h('span', { style: 'display:block' }, `Needs a phone with ${need} GB of memory.`))),
      key, h('div', { style: 'grid-column:1/-1' }, bar));
  };
  const draw = async () => {
    const rows = await Promise.all(ALL.map(row));
    const ort = RUNTIME.reduce((t, f) => t + f.bytes, 0);
    box.replaceChildren(...rows, h('p', { style: `margin:12px 0 0;font-size:14px;color:${INK2}` }, `The finest ones also need ONNX Runtime Web 1.31.1, ${MB(ort)}, `, h('a', { href: '/lab/engine/licenses/onnxruntime-web.txt', target: '_blank', rel: 'noopener', style: LINK }, 'MIT'), '.'));
  };
  void draw();
  return box;
}
