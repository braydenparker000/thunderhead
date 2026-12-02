// @ts-nocheck
// The Edit board. The photo fills the screen above a short panel: the value's window, the dial that turns it, and
// one row of the adjustments. Swiped up or down, the panel slides to the next section (Light, Curve,
// Color, Mixer, Grading, Effects, Detail, Optics, Profile: boards/Barrel.js) and the section's adjustments rise into
// the row. The curve and the grading wheels are in the panel too, never over the photo: the panel
// grows for them and the photo's room gives way. The dial turns the chosen one, runs on when flicked, and two taps on it put the value
// back where it starts. With a photo open (app/session.js) every value is the photo's; in the app with none open (or
// another opening) it shows none (app/shown.js); only a screen of the design on its own plays a sample.
import { DCLogic, register } from '../dc.js';
import * as photo from '../app/session.js';
import '../app/zoom.js';   // the photo's own layer, zoomed with two fingers
import { tile } from '../app/tiles.js';
import * as shown from '../app/shown.js';

// `?tools=2` (WP7, wave 1): the Edit board is the new editor screen (ui/editor/screen.js) instead: the photo on top, the
// nine tabs and the tool sheet under it. Without the switch nothing here changes. The board is then a slot the app leaves
// alone (dc.js: data-keep), the new screen mounts in it and goes when another board shows.
const TOOLS2 = new URLSearchParams(location.search).get('tools') === '2' && document.body.dataset.board === 'App';
if (TOOLS2) {
  document.documentElement.dataset.tools = '2';
  let handle = null;
  document.addEventListener('dc:keep', (e) => {
    const el = e.detail;
    if (el.dataset.keep !== 'tools') return;
    import('../ui/editor/screen.js').then(async (m) => { handle?.unmount(); handle = await m.mountEditor(el); m._setHandle(handle); });
  });
  document.addEventListener('editor:board', (e) => { if (e.detail !== 'Edit' && handle) { handle.unmount(); handle = null; } });
}

const FACES = ['Light', 'Curve', 'Color', 'Mixer', 'Grading', 'Effects', 'Detail', 'Optics', 'Profile'];
const LISTS = {
  Light: [['Exposure', '+0.35', 'EV'], ['Contrast', '+12'], ['Highlights', '−48'], ['Shadows', '+31'], ['Whites', '0'], ['Blacks', '−9']],
  Color: [['Temp', '5,450', 'K'], ['Tint', '+4'], ['Vibrance', '+15'], ['Saturation', '−6'], ['Chrome', '0'], ['Chrome Blue', '0', '', 'Chrome blue']],   // a fourth: the name shown, where it is not the value's
  Effects: [['Texture', '0'], ['Clarity', '+8'], ['Dehaze', '+5'], ['Vignette', '−12'], ['Grain', '0'], ['Grain size', '25']],
  Detail: [['Sharpening', '40'], ['Radius', '1.0'], ['Detail', '25'], ['Noise', '+10'], ['Color noise', '25']],
  Optics: [['Distortion', '0'], ['Vignetting', '0'], ['Defringe', '0']],
};
const COLORS = [['Red', '#e5484d'], ['Orange', '#f76b15'], ['Yellow', '#ffc53d'], ['Green', '#46a758'], ['Aqua', '#12a594'], ['Blue', '#3e63dd'], ['Purple', '#8e4ec6'], ['Magenta', '#d6409f']];
const ZONES = ['Shadows', 'Midtones', 'Highlights', 'Global'];

export default class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { face: 'Light', adj: { Light: 'Exposure' }, chan: 'RGB', mixColor: 'Blue', mixAttr: 'Hue', zone: 'Shadows', wb: 'As shot', wbMenu: false, kind: 'All' };
    this.keep('Edit', ['face', 'adj', 'chan', 'mixColor', 'mixAttr', 'zone', 'kind']);
    const hear = () => { if (this._host?.stale) photo.events.removeEventListener('change', hear); else this.setState({}); };
    photo.events.addEventListener('change', hear);
    const shut = () => { if (this._host?.stale) document.removeEventListener('editor:dial', shut); else if (this.state.wbMenu) this.setState({ wbMenu: false }); };   // the tool dial opened over it: the white balance menu shuts
    document.addEventListener('editor:dial', shut);
  }
  renderVals() {
    if (TOOLS2) return {};
    const S = this.state, set = (o) => this.setState(o), seen = shown.face(), real = seen.real ? photo.current() : null, face = S.face, app = shown.app;
    const val = (n, sample) => (real ? photo.text(n) : app ? '' : sample);
    const moved = (names) => (real ? names.filter((n) => photo.edited(n)).length : 0);
    const mixNames = COLORS.flatMap(([c]) => ['Hue', 'Sat', 'Lum'].map((a) => `Mix ${c} ${a}`)), gradeNames = ZONES.flatMap((z) => ['Hue', 'Sat', 'Lum'].map((a) => `Grade ${z} ${a}`)).concat(['Blending', 'Balance']);
    const counts = real ? { Light: moved(LISTS.Light.map((a) => a[0])), Curve: photo.curve() ? 1 : 0, Color: moved(LISTS.Color.map((a) => a[0])), Mixer: moved(mixNames), Grading: moved(gradeNames),
      Effects: moved(LISTS.Effects.map((a) => a[0])), Detail: moved(LISTS.Detail.map((a) => a[0])), Optics: moved(LISTS.Optics.map((a) => a[0])), Profile: real.profile ? 1 : 0 } : app ? {} : { Light: 5, Color: 4, Detail: 1, Optics: 1 };
    // the row: this section's adjustments, and which of them the dial turns
    let chips = [], tiles = [], ctl = '', dialLabel = '', unit = '', point = null, auto = '';
    const pickAdj = (name) => { photo.pickWhite(false); set({ adj: { ...S.adj, [face]: name }, wbMenu: false }); };
    if (LISTS[face]) {
      const list = LISTS[face], cur = list.find((a) => a[0] === S.adj[face]) || list[0];
      ctl = cur[0]; dialLabel = cur[3] || cur[0]; unit = cur[2] || '';
      chips = list.map(([name, sample, , shown]) => ({ name: shown || name, value: val(name, sample), on: name === ctl, pick: () => pickAdj(name) }));
      if (face === 'Light') auto = 'AUTO';
      if (face === 'Color') chips.unshift({ name: 'WB', value: (real ? real.wb : app ? '' : S.wb), entry: true, aria: 'White balance', pick: () => set({ wbMenu: !S.wbMenu }) },
        { name: '', aria: 'Pick white balance from the photo', dropper: true, pad: 9, pick: () => { photo.pickWhite(); set({ wbMenu: false }); } });
    } else if (face === 'Curve') {
      chips = ['RGB', 'Luma', 'R', 'G', 'B'].map((c) => ({ name: c, on: c === S.chan, pad: 10, pick: () => set({ chan: c }) })).concat([{ name: 'Reset', entry: true, pick: () => photo.setCurve() }]);
      dialLabel = 'Curve point';
      if (real) {   // the dial lifts or lowers the point last touched: finer than a finger on the curve
        const pts = photo.curve()?.[S.chan] || [[0, 0], [1, 1]], i = Math.min(photo.picked.i, pts.length - 1), [x, y] = pts[i];
        point = { value: (y - x) * 5, text: String(Math.round(y * 255)), turn: (d) => photo.setCurve(S.chan, pts.map((q, j) => (j === i ? [x, Math.max(0, Math.min(1, x + d / 5))] : q))), reset: () => photo.setCurve(S.chan, pts.map((q, j) => (j === i ? [x, x] : q))) };
      }
    } else if (face === 'Mixer') {
      chips = ['Hue', 'Sat', 'Lum'].map((a) => ({ name: a, on: a === S.mixAttr, pad: 6, pick: () => set({ mixAttr: a }) }))
        .concat(COLORS.map(([c, hex]) => ({ name: '', aria: c, swatch: hex, on: c === S.mixColor, pad: 5, pick: () => set({ mixColor: c }) })))
        .concat([{ name: 'Reset', entry: true, pick: () => photo.resetAll(mixNames, 'Mixer reset') }]);
      dialLabel = `${S.mixColor} ${S.mixAttr}`; ctl = `Mix ${S.mixColor} ${S.mixAttr}`;
    } else if (face === 'Grading') {
      chips = [...ZONES, 'Blending', 'Balance'].map((z) => ({ name: z, on: z === S.zone, pick: () => set({ zone: z }) })).concat([{ name: 'Reset', entry: true, pick: () => photo.resetAll(gradeNames, 'Grading reset') }]);
      const wheel = ZONES.includes(S.zone);
      dialLabel = wheel ? `${S.zone} Lum` : S.zone; ctl = wheel ? `Grade ${S.zone} Lum` : S.zone;
    } else {   // Profile: the camera's own renderings, each a small picture of this photo, the one it was shot with marked; the window sets a look table's strength
      const looks = real ? photo.looks() : app ? [] : [{ id: 'p', label: 'Provia', asShot: true }, { id: 'v', label: 'Velvia' }, { id: 'c', label: 'Classic Chrome' }, { id: 'a', label: 'Acros', mono: true }], on = real ? photo.look() : 'p';
      const kinds = { All: () => true, Film: (l) => !/^Adobe/.test(l.label), Adobe: (l) => /^Adobe/.test(l.label), 'B&W': (l) => l.mono };
      chips = Object.keys(kinds).map((k) => ({ name: k, value: String(looks.filter(kinds[k]).length), on: k === S.kind, pick: () => set({ kind: k }) }));
      const rolling = !!document.getElementById('stage')?.classList.contains('rolling');
      tiles = looks.filter(kinds[S.kind] || kinds.All).map((l) => ({ name: l.label, on: l.id === on, tag: l.asShot ? 'AS SHOT' : '', src: real ? (!rolling && tile('look:' + l.id, { ...photo.state(), profile: l.id }, 168, { amount: 1 })) || photo.jpeg() : '', pick: () => real && photo.pickLook(l.id) }));
      dialLabel = 'Amount'; ctl = 'Amount'; unit = '%';
    }
    const at = FACES.indexOf(face);
    const wbOpen = S.wbMenu && face === 'Color';
    const wbs = !wbOpen ? [] : real ? Object.keys(photo.WB).map((n) => [n, `${photo.wbKelvin(n).toLocaleString('en-US')} K`]) : app ? []
      : [['As shot', '5,450 K'], ['Auto', '5,210 K'], ['Daylight', '5,500 K'], ['Cloudy', '6,500 K'], ['Shade', '7,500 K'], ['Tungsten', '2,850 K'], ['Fluorescent', '3,800 K'], ['Flash', '5,500 K']];
    const wbNow = real ? real.wb : S.wb, live = real && ctl;
    // the panel is as tall as its face needs: the curve and a grading wheel take the dial's place and more, and the photo's room gives way
    const mode = face === 'Curve' ? 'curve' : face === 'Grading' && ZONES.includes(S.zone) ? 'wheel' : face === 'Profile' ? 'tiles' : 'dial', plateH = mode === 'curve' ? 340 : mode === 'wheel' ? 262 : 210;
    const cp = photo.curve()?.[S.chan] || [[0, 0], [1, 1]], ci = Math.min(photo.picked.i, cp.length - 1), inner = ci > 0 && ci < cp.length - 1;
    const lift = (by) => real && photo.setCurve(S.chan, (photo.curve()?.[S.chan] || [[0, 0], [1, 1]]).map((q, j, all) => (j === Math.min(photo.picked.i, all.length - 1) ? [q[0], Math.max(0, Math.min(1, q[1] + by / 255))] : q)));
    const hold = (by) => () => { clearTimeout(this.rep); clearInterval(this.rep); this.held = false; this.rep = setTimeout(() => { if (this._host?.stale) return; this.held = true; lift(by); this.rep = setInterval(() => { if (this._host?.stale) { clearInterval(this.rep); return; } lift(by); }, 60); }, 380); };   // held, it keeps stepping;
    const tap = (by) => () => { if (!this.held) lift(by); this.held = false; };   // a tap steps once, on its click: a swipe begun on the key is the panel's, and steps nothing
    return {
      faces: FACES.map((f) => ({ label: f, count: counts[f] || 0 })), faceAt: at, pickFace: (i) => { photo.pickWhite(false); set({ face: FACES[i], wbMenu: false }); this._host?.el.querySelector('[role=toolbar]')?.scrollTo({ left: 0 }); },   // a new face's row starts from its beginning
      chips, rowAria: `${face} adjustments`, dialLabel, unit,
      dialValue: point ? point.value : live ? photo.toDial(ctl) : app ? 0 : undefined, dialText: point ? point.text : live ? photo.text(ctl) : app ? '' : undefined,   // the app with no photo: no made-up value
      dialStart: !point && live ? photo.startDial(ctl) : undefined,
      dialTurn: point ? point.turn : live ? (d) => photo.turn(ctl, d) : undefined, dialReset: point ? point.reset : live ? () => photo.reset(ctl) : undefined,
      auto, pressAuto: real ? photo.auto : undefined,
      plateTop: 915 - plateH, photoH: 915 - plateH - 56, rowTop: plateH - 58,
      isDial: mode === 'dial', isCurve: mode === 'curve', isWheel: mode === 'wheel', isTiles: mode === 'tiles', tiles,
      noTiles: real?.plain ? 'A JPEG has no camera profiles: its colours are already the camera’s own' : real ? 'No profiles on this phone yet: load them on the engine page' : '', dialLeft: !!real && !!ctl && photo.upward(ctl), chan: S.chan, zone: S.zone, pickZone: (z) => set({ zone: z }),
      curveIn: Math.round(cp[ci][0] * 255), curveOut: Math.round(cp[ci][1] * 255), nudgeUp: hold(1), nudgeDown: hold(-1), nudgeUpTap: tap(1), nudgeDownTap: tap(-1), nudgeStop: () => { clearTimeout(this.rep); clearInterval(this.rep); },
      removePoint: () => { if (real && inner) { photo.setCurve(S.chan, cp.filter((_, j) => j !== ci)); photo.picked.i = Math.max(0, ci - 1); } }, removeInk: inner ? '#dedbd4' : '#5d6166',
      wbMenu: S.wbMenu && face === 'Color',
      wbList: wbs.map(([name, k]) => ({ name, k, on: String(name === wbNow), bg: name === wbNow ? 'rgba(255,255,255,0.16)' : 'transparent', pick: () => { if (real) photo.setWb(name); set({ wb: name, wbMenu: false }); } })),
      real: !!real, demo: seen.demo, status: seen.status, hasStatus: !!seen.status, fileName: seen.fileName, shotLine: seen.shotLine,
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="EditPlate">): dc.js `register`.
register('EditPlate', `
<div style="width: 412px; height: 915px; box-sizing: border-box; position: relative; color: #eceff4; font-family: var(--ed-font); overflow: hidden">

  <header style="position: absolute; top: 0; left: 0; right: 0; height: 52px; display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; align-items: center; gap: 4px; padding: 0 8px; z-index: 2">
    <button aria-label="Back to Photos" style="width: 44px; height: 44px; display: flex; align-items: center; justify-content: center"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#eceff4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div style="display: flex; flex-direction: column; gap: 2px; min-width: 0">
      <span style="font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{fileName}}</span>
      <span style="font-size: 11px; color: #a6b0bc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums">{{shotLine}}</span>
    </div>
    <div style="display: flex; align-items: center">
      <button aria-label="Show histogram" aria-pressed="false" style="width: 40px; height: 44px; display: flex; align-items: center; justify-content: center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#a6b0bc" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M3 20h18"/><path d="M4 20V14l3-5 3 6 3-9 3 7 2-3 2 4v6"/></svg></button>
      <button aria-label="Undo" style="width: 40px; height: 44px; display: flex; align-items: center; justify-content: center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#eceff4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg></button>
      <button class="hit" style="--hit: -6px 0; height: 32px; padding: 0 13px; margin-left: 4px; border-radius: 16px; background: #2468d8; color: #fff; font-size: 13px; font-weight: 600">Export</button>
    </div>
  </header>

  <div data-room style="position: absolute; top: 52px; left: 0; right: 0; height: calc({{photoH}}px - var(--cut)); transition: height 320ms cubic-bezier(0.2, 0.85, 0.2, 1)">
    <sc-if value="{{real}}"><div data-keep="photo" data-zoom="low" style="position: absolute; inset: 0; overflow: hidden; touch-action: none"></div></sc-if>
    <sc-if value="{{demo}}"><img src="/lab/editor/assets/sample.jpg" alt="The photo being edited" style="position: absolute; left: 20px; top: 50%; width: 372px; transform: translateY(-50%)"></sc-if>
    <sc-if value="{{hasStatus}}"><span role="status" style="position: absolute; top: 10px; left: 10px; font-size: 11px; font-weight: 500; padding: 4px 9px; border-radius: 11px; background: rgba(0,0,0,0.6)">{{status}}</span></sc-if>
  </div>

  <div class="plate" style="position: absolute; left: 0; top: calc({{plateTop}}px - var(--cut)); width: 412px; height: 340px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 340px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7); transition: top 320ms cubic-bezier(0.2, 0.85, 0.2, 1)">
    <dc-import name="Barrel" faces="{{faces}}" at="{{faceAt}}" onpick="{{pickFace}}" hint-size="1px,1px"></dc-import>
    <sc-if value="{{isDial}}"><div style="position: absolute; left: 0; top: 4px">
      <dc-import name="DialPlate" label="{{dialLabel}}" unit="{{unit}}" value="{{dialValue}}" text="{{dialText}}" onturn="{{dialTurn}}" on-reset="{{dialReset}}" auto="{{auto}}" onauto="{{pressAuto}}" left="{{dialLeft}}" start="{{dialStart}}" hint-size="412px,144px"></dc-import>
    </div></sc-if>
    <sc-if value="{{isTiles}}" hint-placeholder-val="{{false}}">
      <div style="position: absolute; left: 0; top: 4px"><dc-import name="DialPlate" slim="{{isTiles}}" left="{{isTiles}}" label="{{dialLabel}}" unit="{{unit}}" value="{{dialValue}}" text="{{dialText}}" onturn="{{dialTurn}}" on-reset="{{dialReset}}" hint-size="412px,44px"></dc-import></div>
      <div style="position: absolute; left: 0; top: 52px"><dc-import name="Strip" tiles="{{tiles}}" label="Profiles" empty="{{noTiles}}" hint-size="412px,92px"></dc-import></div>
    </sc-if>
    <sc-if value="{{isWheel}}" hint-placeholder-val="{{false}}"><div style="position: absolute; left: 0; top: 6px">
      <dc-import name="GradeWheel" zone="{{zone}}" onzone="{{pickZone}}" hint-size="412px,196px"></dc-import>
    </div></sc-if>
    <sc-if value="{{isCurve}}" hint-placeholder-val="{{false}}">
      <div style="position: absolute; left: 14px; top: 10px; width: 264px; height: 264px"><div style="transform: scale(0.88); transform-origin: 0 0">
        <dc-import name="CurveOverlay" channel="{{chan}}" hint-size="300px,300px"></dc-import>
      </div></div>
      <div style="position: absolute; left: 290px; top: 10px; width: 108px; height: 264px; display: flex; flex-direction: column; gap: 8px">
        <div role="status" style="height: 64px; border-radius: 10px; padding: 9px 12px; box-sizing: border-box; background: linear-gradient(180deg, rgba(8,9,10,0.55), rgba(8,9,10,0.32)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 2px 6px rgba(0,0,0,0.55); display: flex; flex-direction: column; justify-content: space-between">
          <span style="display: flex; justify-content: space-between; align-items: baseline"><span style="font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #7d8187">IN</span><span style="font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; color: #c9ccd1">{{curveIn}}</span></span>
          <span style="display: flex; justify-content: space-between; align-items: baseline"><span style="font-size: 8.5px; font-weight: 600; letter-spacing: 0.16em; color: #7d8187">OUT</span><span style="font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; color: #f2efe8">{{curveOut}}</span></span>
        </div>
        <button class="key" aria-label="Lift the point" on-pointerdown="{{nudgeUp}}" on-click="{{nudgeUpTap}}" on-pointerup="{{nudgeStop}}" on-pointercancel="{{nudgeStop}}" on-pointerleave="{{nudgeStop}}" style="flex: 1; border-radius: 12px; font-size: 18px; color: #dedbd4; touch-action: none">▲</button>
        <button class="key" aria-label="Lower the point" on-pointerdown="{{nudgeDown}}" on-click="{{nudgeDownTap}}" on-pointerup="{{nudgeStop}}" on-pointercancel="{{nudgeStop}}" on-pointerleave="{{nudgeStop}}" style="flex: 1; border-radius: 12px; font-size: 18px; color: #dedbd4; touch-action: none">▼</button>
        <button class="key" aria-label="Remove the point" on-click="{{removePoint}}" style="height: 40px; border-radius: 12px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: {{removeInk}}">REMOVE</button>
      </div>
    </sc-if>
    <div style="position: absolute; left: 10px; top: {{rowTop}}px"><dc-import name="Row" chips="{{chips}}" label="{{rowAria}}" hint-size="316px,48px"></dc-import></div>
  </div>

  <sc-if value="{{wbMenu}}" hint-placeholder-val="{{false}}">
    <div class="glass" role="menu" aria-label="White balance" style="position: absolute; left: 14px; bottom: 76px; width: 200px; padding: 6px; box-sizing: border-box; border-radius: 18px; z-index: 4">
      <sc-for list="{{wbList}}" as="w" hint-placeholder-count="8">
        <button role="menuitemradio" aria-checked="{{w.on}}" on-click="{{w.pick}}" style="width: 100%; height: 36px; padding: 0 12px; border-radius: 12px; display: flex; align-items: center; justify-content: space-between; font-size: 13px; background: {{w.bg}}">
          <span>{{w.name}}</span><span style="font-size: 11px; color: #a6b0bc; font-variant-numeric: tabular-nums">{{w.k}}</span>
        </button>
      </sc-for>
    </div>
  </sc-if>
</div>
`);
// ?tools=2: the board is only the new screen's slot (registered after its own template, so the switch decides which wins)
if (TOOLS2) register('EditPlate', '<div data-keep="tools" class="t2-host"></div>');
