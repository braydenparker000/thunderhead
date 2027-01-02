// @ts-check
// Color › Black & white (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2, §9.2; Lightroom's B&W treatment and mix, Capture
// One's Black & White tool; the finished look, 2027-01-02): the glass filters film was shot through, each a mix of the eight
// colours' brightness in the grey (graph/wgsl/extras.js `mono`), with Color to go back, Auto (bw-auto.js), and the eight as faders
// (moving one turns black & white on). Toning is Color grading's, which tints the grey as it would any colour. While
// B&W is on the colour editor's basic bands stand aside (the engine reads the mix in their place).
import { h } from '../controls/h.js';
import * as deps from '../editor/deps.js';
import { icon } from '../controls/icons.js';
import { faders } from '../controls/fader.js';
import { sheet } from '../controls/scope.js';
import { hueRing } from '../controls/wheel.js';
import { onRefresh, BAND_HUE } from './kit.js';
import { autoMix, BANDS } from './bw-auto.js';

const ON = 'color.bw.on';
export const MIX = BANDS.map((b) => `color.bw.mix.${b}`);
/** Whether the photo is in black & white now. */
export const bwOn = () => !!deps.doc().get(ON);

/** Sets the mix from the photo in colour, as one op (and turns B&W on). */
async function auto() {
  const S = deps.sessionModule(), e = deps.doc().edit();
  let im = /** @type {ImageData | null} */ (null);
  try { im = e && S?.render ? await S.render({ ...e, color: { ...e.color, bw: { ...(e.color?.bw || {}), on: false } } }, { fit: true }) : await deps.engine.pixels(); } catch { im = null; }
  if (!im) { deps.say('The photo is not ready yet'); return; }
  const mix = autoMix(im.data);
  deps.doc().batch([[ON, true], ...BANDS.map((b) => /** @type {[string, any]} */ ([`color.bw.mix.${b}`, mix[b]]))], 'Black & white Auto');
  deps.tick('done');
}

/** The glass filters photographers put before the lens for black & white film: what each does to the eight colours' brightness
 * (red, orange, yellow, green, aqua, blue, purple, magenta). @type {[string, string, number[]][]} */
const GLASS = [['None', '#d8d8d4', [0, 0, 0, 0, 0, 0, 0, 0]], ['Yellow', '#f0c420', [6, 14, 24, 8, -14, -34, -20, 0]], ['Orange', '#ee7d1c', [22, 38, 30, -6, -34, -56, -34, 0]],
  ['Red', '#d4262a', [52, 44, 18, -34, -58, -80, -40, 20]], ['Green', '#2c9650', [-28, -8, 16, 44, 18, -16, -20, -28]], ['Blue', '#2b5cc8', [-46, -40, -24, -10, 26, 58, 34, -6]]];
/** A glass in its thread ring, as it lies on a table. @param {HTMLCanvasElement} c @param {string} ink '' for colour: a ring of it @param {boolean} on */
function glass(c, ink, on) {
  const W = 40, m = W / 2, x = sheet(c, W, W);
  if (!ink) { x.strokeStyle = hueRing(x, m, m); x.lineWidth = 3; x.beginPath(); x.arc(m, m, 13, 0, 7); x.stroke(); }
  else {
    const g = x.createRadialGradient(m - 4, m - 5, 1, m, m, 15); g.addColorStop(0, `color-mix(in srgb,${ink} 78%,#fff)`); g.addColorStop(0.55, ink); g.addColorStop(1, `color-mix(in srgb,${ink} 62%,#000)`);
    x.fillStyle = g; x.beginPath(); x.arc(m, m, 14.5, 0, 7); x.fill();
    const s = x.createLinearGradient(m - 8, m - 12, m + 4, m + 2); s.addColorStop(0, 'rgba(255,255,255,.55)'); s.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = s; x.beginPath(); x.ellipse(m - 4, m - 6, 7, 4.2, -0.6, 0, 7); x.fill();
  }
  const r = x.createLinearGradient(6, 4, 34, 36); r.addColorStop(0, '#d9d8d4'); r.addColorStop(0.45, '#5b5a57'); r.addColorStop(1, '#a9a8a4'); x.strokeStyle = r; x.lineWidth = 1.25; x.beginPath(); x.arc(m, m, 16.4, 0, 7); x.stroke();
  if (on) { x.strokeStyle = '#f4f3f0'; x.lineWidth = 1.25; x.beginPath(); x.arc(m, m, 19.2, 0, 7); x.stroke(); }
}

/** @returns {import('../editor/sheet.js').Section} */
export function bwSection() {
  const all = [ON, ...MIX];
  return {
    id: 'bw', title: 'Black & white', open: false, paths: () => all,
    hidden: () => !deps.renders(ON),
    render(el) {
      const d = deps.doc();
      let woke = '';   // (a fader moved while the photo is in colour: black & white comes on with it, one step for both)
      const wake = (/** @type {string} */ id, /** @type {number} */ v, /** @type {string} */ g) => { woke = g; deps.doc().batch([[ON, true], [id, v]], 'Black & white', g); };
      const lens = (/** @type {string} */ name, /** @type {string} */ ink, /** @type {() => void} */ run) => { const c = h('canvas', { 'aria-hidden': 'true' }), b = h('button', { type: 'button', role: 'radio', class: 't2-gl-b', 'aria-checked': 'false' }, c, h('span', {}, name)); b.addEventListener('click', () => { deps.tick('detent'); run(); }); return { c, b, ink }; };
      const list = [lens('Color', '', () => { if (bwOn()) deps.doc().commit(ON, false, '', 'Color'); }), ...GLASS.map(([name, ink, mix]) => lens(name, ink, () => deps.doc().batch([[ON, true], ...MIX.map((p, i) => /** @type {[string, any]} */ ([p, mix[i]]))], name === 'None' ? 'Black & white' : `${name} filter`)))];
      const wand = h('button', { type: 'button', class: 't2-gl-b', 'aria-label': 'Auto: a black & white mix from the photo\'s colors' }, h('i', {}, icon('magic-wand', 23)), h('span', {}, 'Auto'));
      wand.addEventListener('click', () => void auto());
      const fd = faders({ label: 'How light each color turns in the grey', list: MIX.map((p, i) => ({ id: p, label: BANDS[i][0].toUpperCase() + BANDS[i].slice(1), color: `hsl(${BAND_HUE[BANDS[i]]} 82% 56%)`, control: /** @type {any} */ (deps.controlAt(p)), value: Number(d.get(p)), start: Number(d.startOf(p)) })),
        onInput: (id, v, g) => (bwOn() && woke !== g ? deps.doc().input(id, v, g) : wake(id, v, g)), onCommit: (id, v, g) => (bwOn() && woke !== g ? deps.doc().commit(id, v, g) : wake(id, v, g)), onCompare: (id, on) => deps.doc().compare([id], on) });
      el.append(h('div', { class: 't2-gl', role: 'radiogroup', 'aria-label': 'Filter' }, ...list.map((x) => x.b), wand), fd.el);
      let was = '';
      const sync = () => {
        const on = bwOn(), mix = MIX.map((p) => Number(deps.doc().get(p))), at = on ? 1 + GLASS.findIndex((g) => g[2].every((v, i) => v === mix[i])) : 0, k = `${on}${at}`;
        fd.el.classList.toggle('off', !on); fd.sync((id) => Number(deps.doc().get(id)));
        if (k === was) return;
        was = k;
        list.forEach((x, i) => { const q = on ? i === at && at > 0 : i === 0; x.b.setAttribute('aria-checked', String(q)); glass(x.c, x.ink, q); });
      };
      sync();
      onRefresh(() => { if (el.isConnected) sync(); });
    },
    edited: () => all.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(all, 'Black & white reset'),
    beforeAfter: (on) => deps.doc().compare(all, on),
  };
}
