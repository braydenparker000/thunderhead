// @ts-nocheck
// One grading wheel, in the panel: the tint of the range the row has chosen (shadows, midtones, highlights or the
// whole), with its brightness on a slider beside it and the other ranges small underneath, a tap away. The puck
// moves with the finger from where it is (it does not jump to the touch), so small moves are small; two taps put
// it back in the middle. With a photo open (app/session.js) it is the photo's grading; without one, a sample.
// Props: `zone`, `onzone(name)`.
import { DCLogic, register } from '../dc.js';
import * as photo from '../app/session.js';
import { app } from '../app/shown.js';
import { moved } from '../app/moved.js';

const ZONES = ['Shadows', 'Midtones', 'Highlights', 'Global'], D = 176, MINI = 38;
export default class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { pucks: app ? { Shadows: [0, 0, 0], Midtones: [0, 0, 0], Highlights: [0, 0, 0], Global: [0, 0, 0] } : { Shadows: [215, 14, 0], Midtones: [40, 6, 0], Highlights: [48, 18, 0], Global: [0, 0, 0] } };   // the app with no photo: none made up
    this.drag = null; this.lum = null; this.tapped = -1e9;
  }
  renderVals() {
    const zone = ZONES.includes(this.props.zone) ? this.props.zone : 'Shadows', real = photo.current();
    const of = (z) => (real ? [photo.value(`Grade ${z} Hue`), photo.value(`Grade ${z} Sat`), photo.value(`Grade ${z} Lum`)] : this.state.pucks[z]);
    const [hue, sat, lum] = of(zone), rad = (hue * Math.PI) / 180;
    const at = (h, s, d) => { const a = (h * Math.PI) / 180, r = (s / 100) * (d / 2); return [d / 2 + r * Math.cos(a), d / 2 - r * Math.sin(a)]; };
    const setTint = (x, y) => {   // a place on the wheel (from its middle, y up) as hue and saturation
      const h = Math.round((((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360), s = Math.round(Math.min(100, (Math.hypot(x, y) / (D / 2)) * 100));
      if (real) photo.setValues({ [`Grade ${zone} Hue`]: s ? h : 0, [`Grade ${zone} Sat`]: s }, `Grade ${zone}`, `Grading · ${zone}`, `${h}° ${s}`);
      else this.setState({ pucks: { ...this.state.pucks, [zone]: [h, s, lum] } });
    };
    const setLum = (v) => { const l = Math.round(Math.max(-100, Math.min(100, v))); if (real) photo.turn(`Grade ${zone} Lum`, l / 20); else this.setState({ pucks: { ...this.state.pucks, [zone]: [hue, sat, l] } }); };
    const twice = (e) => { const yes = e.timeStamp - this.tapped < 360; this.tapped = yes ? -1e9 : e.timeStamp; return yes; };
    const [px, py] = at(hue, sat, D), f = lum / 100;
    return {
      zone, zoneUp: zone.toUpperCase(), hue, sat, tint: sat ? `${hue}° · ${sat}` : 'NO TINT', px: px.toFixed(1), py: py.toFixed(1), puck: `hsl(${hue} ${Math.round(sat * 0.8)}% 50%)`,
      lumText: (lum > 0 ? '+' : lum < 0 ? '−' : '') + Math.abs(lum), lumNow: lum, fillL: (80 + Math.min(0, f) * 72).toFixed(1), fillW: (Math.abs(f) * 72).toFixed(1), knobX: (80 + f * 72).toFixed(1),
      down: (e) => { const k = e.currentTarget.getBoundingClientRect().width / D || 1; this.drag = { x: e.clientX, y: e.clientY, k, px: px - D / 2, py: D / 2 - py, far: 0, t: e.timeStamp }; moved(() => !!this.drag, false, 'edit', { what: 'wheel' }); if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); },
      move: (e) => { const d = this.drag; if (!d) return; const dx = (e.clientX - d.x) / d.k, dy = (e.clientY - d.y) / d.k; d.far = Math.max(d.far, Math.hypot(dx, dy)); if (d.far > 2) setTint(d.px + dx, d.py - dy); },
      up: (e) => { const d = this.drag; this.drag = null; if (d && d.far < 4 && e.timeStamp - d.t < 320 && twice(e)) setTint(0, 0); },
      lDown: (e) => { const k = e.currentTarget.getBoundingClientRect().width / 160 || 1; this.lum = { x: e.clientX, k, v: lum, far: 0, t: e.timeStamp }; if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); },
      lMove: (e) => { const d = this.lum; if (!d) return; const dx = (e.clientX - d.x) / d.k; d.far = Math.max(d.far, Math.abs(dx)); if (d.far > 2) setLum(d.v + (dx / 72) * 100); },
      lUp: (e) => { const d = this.lum; this.lum = null; if (d && d.far < 4 && e.timeStamp - d.t < 320 && twice(e)) setLum(0); },
      minis: ZONES.filter((z) => z !== zone).map((z) => { const [h, s] = of(z), [x, y] = at(h, s, MINI); return { name: z, label: z.toUpperCase().slice(0, 4), x: x.toFixed(1), y: y.toFixed(1), puck: `hsl(${h} ${Math.round(s * 0.8)}% 50%)`, pick: () => this.props.onzone?.(z) }; }),
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="GradeWheel">): dc.js `register`.
register('GradeWheel', `
<div style="width: 412px; height: 196px; position: relative; color: #eceff4; font-family: var(--ed-font); user-select: none">
  <div data-drag role="slider" aria-label="{{zone}} hue and saturation" aria-valuetext="Hue {{hue}} degrees, saturation {{sat}}" class="gw" on-pointerdown="{{down}}" on-pointermove="{{move}}" on-pointerup="{{up}}" on-pointercancel="{{up}}"
       style="position: absolute; left: 22px; top: 8px; width: 176px; height: 176px; border-radius: 50%; touch-action: none; cursor: grab; box-shadow: 0 0 0 1px rgba(0,0,0,0.8), 0 0 0 3px #2c2e2f, 0 0 0 4px rgba(255,255,255,0.10), 0 6px 14px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(255,255,255,0.12)">
    <span aria-hidden="true" style="position: absolute; left: 50%; top: 50%; width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px; border-radius: 50%; background: rgba(255,255,255,0.35)"></span>
    <span aria-hidden="true" style="position: absolute; left: {{px}}px; top: {{py}}px; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; background: {{puck}}; box-shadow: 0 0 0 2px #f2efe8, 0 2px 6px rgba(0,0,0,0.7)"></span>
  </div>
  <div style="position: absolute; left: 222px; top: 10px; width: 170px">
    <div style="display: flex; justify-content: space-between; align-items: baseline"><span style="font-size: 10px; font-weight: 600; letter-spacing: 0.16em; color: #f2efe8">{{zoneUp}}</span><span style="font-size: 10px; letter-spacing: 0.06em; color: #a6b0bc; font-variant-numeric: tabular-nums">{{tint}}</span></div>
    <div data-drag role="slider" aria-label="{{zone}} brightness" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="{{lumNow}}" on-pointerdown="{{lDown}}" on-pointermove="{{lMove}}" on-pointerup="{{lUp}}" on-pointercancel="{{lUp}}"
         style="position: relative; margin-top: 10px; width: 160px; height: 44px; left: 5px; border-radius: 10px; touch-action: none; cursor: ew-resize; background: linear-gradient(180deg, rgba(8,9,10,0.55), rgba(8,9,10,0.32)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 2px 6px rgba(0,0,0,0.55)">
      <span style="position: absolute; left: 10px; top: 6px; font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #7d8187">BRIGHTNESS</span>
      <span aria-hidden="true" style="position: absolute; left: 8px; right: 8px; top: 31px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: rgba(255,255,255,0.13)"></span>
      <span aria-hidden="true" style="position: absolute; left: 80px; top: 31px; width: 1.5px; height: 9px; margin: -4.5px 0 0 -0.75px; background: #6a6e73"></span>
      <span aria-hidden="true" style="position: absolute; left: {{fillL}}px; width: {{fillW}}px; top: 31px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: #e8202a"></span>
      <span style="position: absolute; left: {{knobX}}px; top: 31px; transform: translate(-50%, -50%); height: 18px; padding: 0 7px; border-radius: 9px; display: flex; align-items: center; background: #0b0c0d; box-shadow: 0 0 0 1.5px #e8202a; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums">{{lumText}}</span>
    </div>
    <div style="display: flex; gap: 12px; margin: 18px 0 0 6px">
      <sc-for list="{{minis}}" as="m" hint-placeholder-count="3">
        <button on-click="{{m.pick}}" aria-label="{{m.name}}" style="display: flex; flex-direction: column; align-items: center; gap: 5px">
          <span class="gw" aria-hidden="true" style="position: relative; width: 38px; height: 38px; border-radius: 50%; box-shadow: 0 0 0 1px rgba(0,0,0,0.8), 0 0 0 2px #2c2e2f, inset 0 0 0 1px rgba(255,255,255,0.12)"><span style="position: absolute; left: {{m.x}}px; top: {{m.y}}px; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; background: {{m.puck}}; box-shadow: 0 0 0 1.5px #f2efe8"></span></span>
          <span class="eng" style="font-size: 8.5px; font-weight: 600; letter-spacing: 0.14em; color: #80848a">{{m.label}}</span>
        </button>
      </sc-for>
    </div>
  </div>
</div>
`);
