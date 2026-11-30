// @ts-nocheck
// The dial: a knurled wheel under a window that shows the value. Wired to a photo (app/session.js): `value` (the
// dial's −5..5 position) follows the photo when it changes from elsewhere, `text` is the value as the plate shows
// it, and `onturn` hears every turn. A drag turns it one for one with the finger; let go while moving and it runs
// on, slowing, until it stops or is touched; two quick taps ask for the value's start (`onreset`). `auto`, when
// given, is the name of a small key in the window's corner (`onauto`). `left`: the value runs from the window's
// left end, not out from its middle (a strength, 0 upwards). `span`: the position at the window's end (5 unless given: a
// choice of a few options spans less, so a short turn steps it). `slim`: no wheel, the window itself is dragged and the number stays under the finger. `onhold` hears true when a
// finger takes the dial and false once it has let go and the dial is still, and so does the zoom (app/zoom.js `dial`: the full detail waits for it). `start`: the position where the value
// starts (0, the middle, unless given; a `left` dial has none unless given): turning past it, or into either end of the
// range, gives a small tick under the finger (app/haptic.js). How the page kept up while it was turned is noted with
// the timings (app/moved.js: frames drawn, the longest gap, and how far the photo was zoomed in).
import { DCLogic, register } from '../dc.js';
import { tick } from '../app/haptic.js';
import { moved } from '../app/moved.js';
import { dial, info } from '../app/zoom.js';
import { setDraft } from '../app/session.js';

export default class Component extends DCLogic {
  constructor(props) { super(props); this.state = { angle: 12.6, active: false }; this.drag = null; this.spin = 0; this.tapped = -1e9; }
  renderVals() {
    const PERIOD = 360 / 72, FRAMES = 12, FRAME_H = 150, R = 240;   // R = the dial's radius in the design's pixels, so the knurl tracks the finger
    const label = this.props.label ?? 'Exposure', unit = this.props.unit ?? 'EV';
    // a new adjustment, or a change made elsewhere (a preset, Undo, a reset): the dial goes to it; never under a finger or while it runs on.
    // After a turn of its own the wheel stays where the finger left it: the value it gave is rounded to the control's step, and going to
    // that moved the wheel by up to half a step a moment after the finger had lifted (`rest` below settles what is further off than that)
    const pv = this.props.value, turned = (a) => Math.max(-180, Math.min(180, a * 36));
    if (typeof pv === 'number') {
      if (label !== this.seen || (pv !== this.had && !this.own && !this.drag && !this.spin)) { this.seen = label; this.state.angle = turned(pv); }
      this.had = pv;
    }
    const { angle } = this.state;
    const ev = unit === 'EV';
    const frac = ((((-angle) / PERIOD) % 1) + 1) % 1;
    const v = Math.max(-5, Math.min(5, angle / 36));
    const show = (t) => ev ? t : Math.round(t * 20);
    const sign = (x) => (x > 0.004 ? '+' : x < -0.004 ? '−' : '');
    const valueText = this.props.text ?? (ev ? sign(v) + Math.abs(v).toFixed(2) : sign(show(v)) + Math.abs(show(v)));
    // the window: a red fill runs from the middle to the value, the number riding at its end in a ringed box; the Auto key takes the right end
    const auto = this.props.auto || '', slim = !!this.props.slim, left = !!this.props.left, L = 22, Rt = auto ? 372 - 74 : 372 - 22, mid = (L + Rt) / 2, half = (Rt - L) / 2, f = Math.max(-1, Math.min(1, v / (this.props.span || 5))), end = mid + f * half;
    const at0 = typeof this.props.start === 'number' ? this.props.start * 36 : left ? null : 0, edge = Math.min(5, this.props.span || 5) * 36 - 0.01;
    const felt = (was, now) => {   // past the start, or into an end: a tick
      if (at0 !== null && was !== at0 && (now === at0 || (was - at0) * (now - at0) < 0)) tick('detent');
      else if (Math.abs(now) >= edge && Math.abs(was) < edge) tick('end');
    };
    // (`own` holds until the board has drawn what this turn gave: its draw is queued by `onturn`, before the line that lets go)
    const setAngle = (a, live = false) => { const c = Math.max(-180, Math.min(180, a)); felt(this.state.angle, c); this.own = true; if (live) this.setStateFrame({ angle: c }); else this.setState({ angle: c }); this.props.onturn?.(c / 36); queueMicrotask(() => { this.own = false; }); return c; };   // live: under the finger or running on, drawn once a display frame
    // The dial has come to rest. A value more than 2 degrees from where the wheel stands is a click of a coarse control (Radius: 14 degrees
    // a step) or the end of a range the wheel was turned past: the wheel goes there now, as the finger lifts. Nearer than that it is only
    // the value's own rounding (a whole number of a 0 to 100 control is 3.6 degrees), and the wheel stays under where the finger was.
    const rest = () => queueMicrotask(() => { const v = this.props.value; if (typeof v === 'number' && !this.drag && !this.spin && Math.abs(turned(v) - this.state.angle) > 2) this.setState({ angle: turned(v) }); });
    const stop = () => { cancelAnimationFrame(this.spin); this.spin = 0; };
    const run = (v0) => {   // degrees a millisecond, dying away
      let vel = v0, last = performance.now();
      const step = (now) => {
        if (this._host?.stale) { stop(); dial(false); setDraft(false); return; }
        const dt = Math.min(40, now - last); last = now;
        const a = setAngle(this.state.angle + vel * dt, true); vel *= Math.exp(-dt / 320);
        this.spin = Math.abs(vel) < 0.012 || Math.abs(a) >= 180 ? 0 : requestAnimationFrame(step);
        if (!this.spin) { this.setState({}); this.props.onhold?.(false); dial(false); setDraft(false); rest(); }
      };
      this.spin = requestAnimationFrame(step);
    };
    return {
      label, unit, labelUp: label.toUpperCase() + (unit ? ` · ${unit}` : ''),
      offset: -Math.floor(frac * FRAMES) * FRAME_H, valueText, valueNow: v.toFixed(2),
      trackL: L, trackW: Rt - L, midX: left ? L : mid, fillL: left ? L : (mid + Math.min(0, f) * half).toFixed(1), fillW: (left ? end - L : Math.abs(f) * half).toFixed(1),
      wheel: !slim, tall: slim ? 44 : 144, hitT: slim ? 2 : 46, hitW: slim ? (auto ? 320 : 412) : 412, hitH: slim ? 40 : 96,
      numX: Math.max(L + 12, Math.min(Rt - 6, end)).toFixed(1),
      hasAuto: !!auto, auto, pressAuto: () => this.props.onauto?.(),
      down: (e) => { stop(); this.props.onhold?.(true); dial(true); setDraft(true); moved(() => !!this.drag || !!this.spin, info().making, 'turn', { pct: info().pct }); const k = e.currentTarget.getBoundingClientRect().width / 412 || 1; this.drag = { x: e.clientX, a: this.state.angle, t: e.timeStamp, lx: e.clientX, lt: e.timeStamp, v: 0, far: 0, k }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be held still turns it */ } },
      move: (e) => {
        const d = this.drag; if (!d) return;
        const deg = (px) => (slim ? (px / d.k / (Rt - L)) * 360 : (px / d.k / R) * (180 / Math.PI)), dt = e.timeStamp - d.lt;   // slim: the number rides under the finger
        d.far = Math.max(d.far, Math.abs(e.clientX - d.x));
        if (dt > 0) { d.v = d.v * 0.55 + (deg(e.clientX - d.lx) / dt) * 0.45; d.lx = e.clientX; d.lt = e.timeStamp; }
        setAngle(d.a + deg(e.clientX - d.x), true);
      },
      up: (e) => {
        const d = this.drag; this.drag = null; if (!d) return;
        if (e.type === 'pointerup' && d.far < 5 && e.timeStamp - d.t < 320) {   // a tap (a cancel is none: a swipe the panel took (boards/Barrel.js)): the second of two quick ones puts the value back where it starts
          if (e.timeStamp - this.tapped < 360) { this.tapped = -1e9; this.props.onreset?.(); } else this.tapped = e.timeStamp;
        } else if (!slim && e.type === 'pointerup' && e.timeStamp - d.lt < 80 && Math.abs(d.v) > 0.05) return run(d.v);
        this.props.onhold?.(false); dial(false); setDraft(false); rest();
      },
      key: (e) => { if (e.key === 'ArrowRight') setAngle(this.state.angle + 3.6); if (e.key === 'ArrowLeft') setAngle(this.state.angle - 3.6); if (e.key === 'Home') this.props.onreset?.(); },
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="DialPlate">): dc.js `register`.
register('DialPlate', `
<div style="width: 412px; height: {{tall}}px; position: relative; color: #eceff4; font-family: var(--ed-font); user-select: none">

  <div role="status" aria-label="{{label}} {{valueText}} {{unit}}" style="position: absolute; left: 20px; top: 2px; width: 372px; height: 40px; contain: layout; border-radius: 10px; background: linear-gradient(180deg, rgba(8,9,10,0.55), rgba(8,9,10,0.32)); -webkit-backdrop-filter: blur(5px) saturate(1.3); backdrop-filter: blur(5px) saturate(1.3); box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(255,255,255,0.06), inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 2px 6px rgba(0,0,0,0.55), 0 2px 8px rgba(0,0,0,0.5)">
    <span style="position: absolute; left: 12px; top: 5px; font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #7d8187">{{labelUp}}</span>
    <div aria-hidden="true" style="position: absolute; inset: 0">
      <span style="position: absolute; left: {{trackL}}px; width: {{trackW}}px; top: 27px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: rgba(255,255,255,0.13); box-shadow: inset 0 1px 1px rgba(0,0,0,0.5)"></span>
      <span style="position: absolute; left: {{midX}}px; top: 27px; width: 1.5px; height: 10px; margin: -5px 0 0 -0.75px; background: #6a6e73"></span>
      <span style="position: absolute; left: {{fillL}}px; width: {{fillW}}px; top: 27px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: #e8202a; box-shadow: 0 0 8px rgba(232,32,42,0.55)"></span>
    </div>
    <span style="position: absolute; left: {{numX}}px; top: 27px; transform: translate(-50%, -50%); height: 20px; padding: 0 8px; border-radius: 10px; display: flex; align-items: center; background: #0b0c0d; box-shadow: 0 0 0 1.5px #e8202a, 0 2px 6px rgba(0,0,0,0.8); color: #f2efe8; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap">{{valueText}}</span>
    <span aria-hidden="true" style="position: absolute; inset: 0; border-radius: 10px; pointer-events: none; background: linear-gradient(170deg, rgba(255,255,255,0.16) 0, rgba(255,255,255,0.05) 34%, rgba(255,255,255,0) 52%), radial-gradient(120% 60% at 50% 0, rgba(255,255,255,0.08), rgba(255,255,255,0) 70%)"></span>
    <sc-if value="{{hasAuto}}" hint-placeholder-val="{{false}}">
      <button class="key hit" on-click="{{pressAuto}}" aria-label="{{auto}}" style="--hit: -9px 0; position: absolute; right: 6px; top: 7px; height: 26px; padding: 0 9px; border-radius: 8px; display: flex; align-items: center; gap: 5px; font-size: 9px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4"><span aria-hidden="true" style="width: 5px; height: 5px; border-radius: 50%; background: #e8202a; box-shadow: 0 0 6px rgba(232,32,42,0.7)"></span>{{auto}}</button>
    </sc-if>
  </div>

  <sc-if value="{{wheel}}"><div aria-hidden="true" style="position: absolute; left: 0; top: 44px; width: 412px; height: 98px; overflow: hidden; contain: strict"><div class="wheelp" style="width: 412px; height: 1800px; transform: translateY({{offset}}px)"></div></div></sc-if>
  <div role="slider" aria-label="{{label}}" aria-valuemin="-5" aria-valuemax="5" aria-valuenow="{{valueNow}}" aria-valuetext="{{valueText}} {{unit}}" tabindex="0"
       on-pointerdown="{{down}}" on-pointermove="{{move}}" on-pointerup="{{up}}" on-pointercancel="{{up}}" on-keydown="{{key}}"
       style="position: absolute; left: 0; top: {{hitT}}px; width: {{hitW}}px; height: {{hitH}}px; touch-action: none; cursor: ew-resize; outline: none"></div>
  <sc-if value="{{wheel}}"><span aria-hidden="true" style="position: absolute; left: 50%; top: 50px; margin-left: -4px; width: 0; height: 0; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 6px solid #e8202a"></span></sc-if>
</div>
`);
