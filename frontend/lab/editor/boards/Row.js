// @ts-nocheck
// The row along the panel's foot, from its left end to the tool dial: a section's adjustments. Each marking is
// engraved, paint-filled when chosen with a red bar under it, and stands still as its section slides in on the panel
// (boards/Barrel.js: what slides is a copy of the panel, which must look the same). It only shows what it is given.
// Props: `chips` [{ name, value, on, entry, aria, pad, swatch, dropper, pick }] (`entry`: a key that does something,
// boxed; `swatch`: a colour's dot; `dropper`: the picker's glyph), `label`, `wide`.
// Each is at least 44 wide and (by its hit box, editor.css `.hit`) 44 tall. Where the row runs on past an edge the
// markings fade there, so it shows there is more; scrolled to its end, the last one stands clear of the fade.
import { DCLogic, register } from '../dc.js';

export default class Component extends DCLogic {
  renderVals() {
    const chips = (this.props.chips || []).map((o) => {
      const pad = o.pad ?? 8;
      return { name: o.name.toUpperCase(), value: String(o.value ?? '').toUpperCase(), on: String(!!o.on), aria: o.aria ?? o.name, pad,
        ink: o.on ? '#f2efe8' : o.hot ? '#ff8a90' : o.entry ? '#c9ccd1' : '#80848a', valueInk: o.on ? '#e8202a' : (o.value === '0' ? '#4f5357' : '#6a6e73'), bar: o.on ? '#e8202a' : 'transparent',
        box: o.entry ? 'inset 0 0 0 1px rgba(255,255,255,0.14), inset 0 1px 2px rgba(0,0,0,0.6)' : 'none',
        isDot: !!o.swatch, dot: o.swatch || 'transparent', dotRing: o.on ? '0 0 0 2px #232525, 0 0 0 3.5px #f2efe8' : 'inset 0 1px 2px rgba(0,0,0,0.6)', isDropper: !!o.dropper, pick: o.pick || (() => {}) };
    });
    // which edges it runs on past, read from the row once it is laid out (and as it scrolls)
    requestAnimationFrame(() => { const el = this._host?.el.firstElementChild; if (el) this.edge(el); });
    const more = this.state.more || '', fade = (side, px) => (more.includes(side) ? px : 0);
    return { chips, label: this.props.label || 'Adjustments', wide: this.props.wide || 316, more, scrolled: (e) => this.edge(e.currentTarget),
      mask: `linear-gradient(90deg, transparent 0, #000 ${fade('left', 22)}px, #000 calc(100% - ${fade('right', 40)}px), transparent 100%)` };
  }
  /** Notes which ends of the row have more past them ('left', 'right', both or neither). @param {HTMLElement} el */
  edge(el) {
    const more = [el.scrollLeft > 1 ? 'left' : '', el.scrollLeft + el.clientWidth < el.scrollWidth - 1 ? 'right' : ''].filter(Boolean).join(' ');
    if (more !== (this.state.more || '')) this.setState({ more });
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="Row">): dc.js `register`.
register('Row', `
<div class="hscroll" role="toolbar" aria-label="{{label}}" on-scroll="{{scrolled}}" data-more="{{more}}" style="width: {{wide}}px; height: 48px; display: flex; align-items: center; gap: 4px; padding: 0 14px 0 6px; box-sizing: border-box; -webkit-mask-image: {{mask}}; mask-image: {{mask}}">
  <sc-for list="{{chips}}" as="p" hint-placeholder-count="7">
        <button on-click="{{p.pick}}" aria-pressed="{{p.on}}" aria-label="{{p.aria}}" class="eng hit" style="--hit: -3px 0; flex: none; position: relative; height: 38px; min-width: 44px; box-sizing: border-box; padding: 0 {{p.pad}}px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; border-radius: 6px; box-shadow: {{p.box}}">
          <sc-if value="{{p.isDot}}" hint-placeholder-val="{{false}}"><span style="width: 13px; height: 13px; border-radius: 50%; background: {{p.dot}}; box-shadow: {{p.dotRing}}"></span></sc-if>
          <sc-if value="{{p.isDropper}}" hint-placeholder-val="{{false}}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#dedbd4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4.5l5 5M17 2.5l4.5 4.5-3 3-4.5-4.5z"/><path d="M15 9l-9 9-2.5.5.5-2.5 9-9"/></svg></sc-if>
          <span style="font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: {{p.ink}}; white-space: nowrap">{{p.name}}</span>
          <span style="font-size: 9px; letter-spacing: 0.04em; color: {{p.valueInk}}; font-variant-numeric: tabular-nums; white-space: nowrap">{{p.value}}</span>
          <span aria-hidden="true" style="position: absolute; left: 50%; bottom: 0; width: 12px; height: 2px; margin-left: -6px; border-radius: 1px; background: {{p.bar}}"></span>
        </button>
  </sc-for>
</div>
`);
