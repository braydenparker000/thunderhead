// @ts-check
// The histogram at the photo's corner (the finished look, 2027-01-02): each colour over the others as light is, the light
// itself as a fine line, and a mark in red at the end where something is lost. A tap opens it: larger, with how much of the
// photo is lost in black and in white, the clipping warning and everything else the View menu holds. It is there
// only while the photo is fitted, large enough to wear it, and no tool has the same picture or the whole photo.
import { h, env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { drawScope, scopeOf, sheet } from '../controls/scope.js';
import { spring } from '../controls/spring.js';
import * as deps from './deps.js';

const SMALL = [112, 60], BIG = [216, 132], RED = '#f0193c', LOST = 0.4, IN = 10;
const KEY = 'viewer.cornerHistogram';

/** @param {{ viewer: any, allowed: () => boolean, view: () => void }} o `view` opens the View sheet */
export function cornerHistogram(o) {
  const c = h('canvas', { 'aria-hidden': 'true' });
  const face = h('button', { type: 'button', class: 't2-hg-face', 'aria-label': 'Histogram', 'aria-expanded': 'false' }, c);
  const clip = h('button', { type: 'button', role: 'switch', class: 't2-hg-k', 'aria-checked': 'false' }, 'Clipping'), more = h('button', { type: 'button', class: 't2-hg-k', 'aria-label': 'View: scopes and aids' }, 'View', icon('caret-right', 14));
  const el = h('div', { class: 't2-hg away' }, face, h('div', { class: 't2-hg-more', hidden: true }, clip, more));
  let big = false, on = deps.setting(KEY, true) !== false;
  let was = /** @type {import('../controls/scope.js').Scope | null} */ (null), now = /** @type {import('../controls/scope.js').Scope | null} */ (null);
  const mix = (/** @type {number} */ p) => { if (!now) return null; if (!was || p >= 1) return now; const k = (/** @type {number[]} */ a, /** @type {number[]} */ b) => b.map((v, i) => a[i] + (v - a[i]) * p), w = was, n = now; return { r: k(w.r, n.r), g: k(w.g, n.g), b: k(w.b, n.b), l: k(w.l, n.l), lo: n.lo, hi: n.hi }; };
  const draw = () => {
    const [W, H] = big ? BIG : SMALL, x = sheet(c, W, H), p = big ? 12 : 7, w = W - 2 * p, foot = big ? 20 : 0, hh = H - 2 * p - foot, y = p + hh, g = mix(go.x);
    c.style.width = `${W}px`; c.style.height = `${H}px`;
    x.lineWidth = 1; x.strokeStyle = 'rgba(255,255,255,.13)'; x.beginPath();
    for (let i = 1; i < 4; i++) { const a = Math.round(p + (w * i) / 4) + 0.5; x.moveTo(a, p); x.lineTo(a, y); } x.stroke();
    x.strokeStyle = 'rgba(255,255,255,.3)'; x.beginPath(); x.moveTo(p, y + 0.5); x.lineTo(p + w, y + 0.5); x.stroke();
    if (!g) return;
    drawScope(x, g, p, y, w, hh - 2);
    const end = (/** @type {number} */ X, /** @type {boolean} */ lost, /** @type {number} */ d) => { x.fillStyle = lost ? RED : 'rgba(255,255,255,.28)'; x.beginPath(); x.moveTo(X, p - 2); x.lineTo(X + d * 6, p - 2); x.lineTo(X, p + 4); x.fill(); };
    end(p, g.lo > LOST, 1); end(p + w, g.hi > LOST, -1);
    if (!big) return;
    x.font = `500 12px ${getComputedStyle(el).fontFamily}`; x.textBaseline = 'alphabetic';
    x.textAlign = 'left'; x.fillStyle = g.lo > LOST ? '#f4f3f0' : '#a4a39f'; x.fillText(`Black ${g.lo.toFixed(1)}%`, p, H - p + 1);
    x.textAlign = 'right'; x.fillStyle = g.hi > LOST ? '#f4f3f0' : '#a4a39f'; x.fillText(`White ${g.hi.toFixed(1)}%`, p + w, H - p + 1);
  };
  /** From the shape before to the one now. */
  const go = spring(1, () => { if (shown) draw(); }, { k: 170, end: 0.004 });
  let shown = false, stamp = -1, late = 0, asked = 0, tries = 0;
  /** Reads the photo's histogram once it stands still: a finger that rests on a slider sees it too. */
  const read = () => {
    clearTimeout(late);
    if (!shown || stamp === deps.engine.stamp()) return;
    late = window.setTimeout(async () => {
      const s = deps.engine.stamp(), me = ++asked, hg = await deps.engine.histogram();
      if (me !== asked) return;
      if (!hg) { if (++tries < 20) late = window.setTimeout(read, 300); return; }   // (the photo is still being drawn)
      tries = 0;
      const before = mix(go.x); was = before; now = scopeOf(hg); stamp = s;
      face.setAttribute('aria-label', `Histogram: black ${now?.lo.toFixed(1)}% lost, white ${now?.hi.toFixed(1)}% lost`);
      if (before && !env.reduced()) { go.set(0); go.to(1); } else { go.set(1); }
    }, deps.drafting() ? 220 : 30);
  };
  /** Where the photo's corner is now, and whether the histogram has a place there. */
  const place = () => {
    const r = o.viewer.place?.();
    const fits = !!r && on && !!deps.photo() && r.z <= 1.02 && r.width >= 270 && r.height >= 130 && o.allowed();
    if (fits !== shown) { shown = fits; el.classList.toggle('away', !fits); face.tabIndex = fits ? 0 : -1; if (fits) { draw(); read(); } else if (big) open(false); }
    if (!fits || !r) return;
    const right = Math.max(0, r.W - r.left - r.width) + IN, top = Math.max(0, r.top) + IN;
    el.style.transform = `translate(${(-right).toFixed(1)}px, ${top.toFixed(1)}px)`;
  };
  const wear = () => clip.setAttribute('aria-checked', String(!!o.viewer.aidState?.()?.clip));
  const open = (/** @type {boolean} */ v) => {
    if (big === v) return;
    big = v; face.setAttribute('aria-expanded', String(v)); /** @type {HTMLElement} */ (el.lastElementChild).hidden = !v; el.classList.toggle('big', v); wear(); draw();
    if (!env.reduced() && shown) face.parentElement?.firstElementChild?.animate([{ transform: `scale(${v ? 0.55 : 1.5})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: getComputedStyle(el).getPropertyValue('--ed-spring') || 'ease-out' });
  };
  face.addEventListener('click', () => { env.tick('detent'); open(!big); });
  clip.addEventListener('click', () => { env.tick('detent'); o.viewer.toggleAid?.('clip'); wear(); });
  more.addEventListener('click', () => o.view());
  const offs = [o.viewer.on(place), o.viewer.onAid(wear), o.viewer.corner(el)];
  place();
  return {
    /** The tools, the photo or its room changed. */ place,
    /** The photo changed. */ refresh: () => { place(); read(); },
    /** Shown at all (the ⋯ menu, H). @param {boolean} [v] */
    toggle: (v) => { on = v ?? !on; deps.setSetting(KEY, on); place(); return on; },
    on: () => on,
    /** Small again; whether it was open. */ shrink: () => { const was = big; open(false); return was; },
    remove: () => { clearTimeout(late); asked++; go.stop(); for (const f of offs) f?.(); el.remove(); },
  };
}
