// @ts-nocheck
// A strip of small pictures in the panel, each the open photo drawn another way (a profile, a look): a tap picks
// one, a sideways drag scrolls. It lies in the panel, never over the photo. It only shows what it is given.
// Props: `tiles` [{ name, src, on, tag, filter, glyph, pick }], `label`, `onnear` (told the last tile in sight as
// the strip is scrolled, so a long strip's pictures are made as they come near).
import { DCLogic, register } from '../dc.js';

export default class Component extends DCLogic {
  renderVals() {
    const tiles = (this.props.tiles || []).map((t) => ({ name: t.name, src: t.src || '/lab/editor/assets/sample.jpg', filter: t.filter || 'none', on: String(!!t.on), tag: t.tag || '', tagShow: t.tag ? 'block' : 'none',
      glyph: t.glyph || '', glyphShow: t.glyph ? 'flex' : 'none', imgShow: t.glyph ? 'none' : 'block', ring: t.on ? '#e8202a' : 'rgba(255,255,255,0.16)', ringW: t.on ? 2 : 1, ink: t.on ? '#f2efe8' : '#a6b0bc', pick: t.pick || (() => {}) }));
    // the one that is on comes to the strip's middle when the strip opens and when another is put on
    const key = `${this.props.label}|${tiles.findIndex((t) => t.on === 'true')}|${!tiles.length}`;
    // (a strip under another name with none on starts from its left again)
    if (key !== this.key) { const named = this.key?.split('|')[0]; this.key = key; requestAnimationFrame(() => { const box = this._host?.el.firstElementChild, t = box?.querySelector('[aria-selected="true"]'); if (t) box.scrollTo({ left: t.offsetLeft - (box.clientWidth - t.offsetWidth) / 2, behavior: 'smooth' }); else if (box && named !== undefined && named !== (this.props.label || '')) box.scrollTo({ left: 0 }); }); }
    if (this.props.onnear) requestAnimationFrame(() => { const box = this._host?.el.firstElementChild; if (!box || box === this.box) return; this.box = box; box.addEventListener('scroll', () => this.props.onnear?.(Math.ceil((box.scrollLeft + box.clientWidth) / 92)), { passive: true }); });
    return { tiles, label: this.props.label || 'Looks', none: !tiles.length, empty: this.props.empty || '' };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="Strip">): dc.js `register`.
register('Strip', `
<div class="hscroll" role="listbox" aria-label="{{label}}" style="position: relative; width: 412px; height: 92px; display: flex; gap: 8px; padding: 2px 14px 0; box-sizing: border-box; align-items: flex-start; font-family: var(--ed-font)">
  <sc-if value="{{none}}" hint-placeholder-val="{{false}}"><span style="align-self: center; font-size: 11.5px; color: #80848a">{{empty}}</span></sc-if>
  <sc-for list="{{tiles}}" as="t" hint-placeholder-count="6">
    <button role="option" aria-selected="{{t.on}}" aria-label="{{t.name}}" on-click="{{t.pick}}" style="flex: none; width: 84px; display: flex; flex-direction: column; align-items: center; gap: 5px">
      <span style="position: relative; width: 84px; height: 58px; border-radius: 9px; overflow: hidden; background: #000; box-shadow: 0 0 0 {{t.ringW}}px {{t.ring}}, 0 2px 6px rgba(0,0,0,0.6)">
        <img src="{{t.src}}" alt="" style="width: 100%; height: 100%; object-fit: cover; display: {{t.imgShow}}; filter: {{t.filter}}">
        <span aria-hidden="true" style="position: absolute; inset: 0; display: {{t.glyphShow}}; align-items: center; justify-content: center; font-size: 24px; color: #f2efe8; background: rgba(232,32,42,0.25)">{{t.glyph}}</span>
        <span style="position: absolute; left: 4px; top: 4px; display: {{t.tagShow}}; padding: 1px 5px; border-radius: 5px; font-size: 7.5px; font-weight: 700; letter-spacing: 0.1em; color: #f2efe8; background: rgba(0,0,0,0.6)">{{t.tag}}</span>
      </span>
      <span class="eng" style="max-width: 84px; font-size: 9.5px; font-weight: 600; letter-spacing: 0.05em; color: {{t.ink}}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{t.name}}</span>
    </button>
  </sc-for>
</div>
`);
