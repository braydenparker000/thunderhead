// @ts-check
// Settings › Diagnostics (docs/design/EDITOR-ARCHITECTURE.md §5.2): what this phone and this copy of the editor are
// (the release, the graphics chip, cores and memory, whether the page is cross-origin isolated for the decoder's
// threads), and the ways to the self-test and the engine's own page, each opened in a tab of its own so the editor
// is left as it was.
import { h } from '../shell/dom.js';
import { BUILD } from '/lab/engine/build.js';
import { action, readout } from './rows.js';

/** The engine's readouts and links. @returns {HTMLElement} */
export function diagPart() {
  const gpu = h('span', {}, '…');
  const nav = /** @type {any} */ (navigator);
  void (async () => {
    try {
      const a = await nav.gpu?.requestAdapter?.();
      const i = a ? a.info || (await a.requestAdapterInfo?.()) : null;
      gpu.textContent = a ? [i?.vendor, i?.architecture].filter(Boolean).join(' · ') || 'WebGPU' : 'No WebGPU';
    } catch { gpu.textContent = 'Not known'; }
  })();
  return h('div', {},
    h('div', { class: 'ed-set-card' },
      action({ label: 'Self-test', help: 'Checks this phone’s pictures against the reference, step by step.', key: 'Open', href: '/lab/selftest/', run: () => {} }),
      readout('Release', BUILD),
      readout('Graphics', gpu),
      readout('Cores', String(nav.hardwareConcurrency || '–')),
      readout('Memory', nav.deviceMemory ? `${nav.deviceMemory} GB or more` : '–'),
      readout('Threads for RAW files', globalThis.crossOriginIsolated ? 'Yes' : 'No')));
}
/** Checks the view against an export of the same place now (ui/viewer/verify.js), under Advanced. */
export const verifyRow = () => action({ label: 'Check the view now', help: 'Compares the photo on screen with an export of the same place, and says how far apart they are.', key: 'Check', run: async () => {
  const m = /** @type {any} */ (await import('../viewer/verify.js').catch(() => null));
  if (m?.verifyAndShow) await m.verifyAndShow(); } });
/** The engine's page, under Advanced. */
export const benchRow = () => action({ label: 'Engine test page', help: 'The engine’s own benchmarks and checks.', key: 'Open', href: '/lab/engine/', run: () => {} });
