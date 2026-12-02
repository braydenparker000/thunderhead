// @ts-nocheck
// The Heal board. With a photo open (app/session.js) the spots are the photo's own (app/heal.js, engine/heal.js):
// a tap retouches a spot from a source the engine picks nearby, the dashed circle is that source and can be
// dragged, and the photo itself shows the result. A swipe up or down on the panel chooses the tool (Heal, Clone, Remove); the dial sets
// the chosen spot's size, feather and opacity (and the next one's), and shows the chosen spot's own. In the app with no
// photo open it shows none (app/shown.js); a screen of the design on its own plays a sample.
import { DCLogic, register } from '../dc.js';
import { ON as LAYERS2, HostBoard, html as hostHtml } from '../ui/layers/board.js';   // ?layers=2: the new tab in this board's place
import * as photo from '../app/session.js';
import * as heal from '../app/heal.js';
import * as zoom from '../app/zoom.js';   // two fingers zoom and move the photo; one retouches
import * as shown from '../app/shown.js';

class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { tool: 'Heal', ctl: 'Size', vals: { Size: 30, Feather: 50, Opacity: 100 }, spots: [{ x: 300, y: 52, sx: 262, sy: 40, s: 26, tool: 'Heal' }], sel: 0, viz: false };
    this.drag = null; this.tap = null;
    if (photo.current()) Object.assign(this.state, { sel: Math.max(0, heal.list().length - 1) });
    this.keep('Heal', ['tool', 'ctl', 'vals']);
    const hear = () => { if (this._host?.stale) photo.events.removeEventListener('change', hear); else this.setState({}); };
    photo.events.addEventListener('change', hear);
  }
  renderVals() {
    const S = this.state, set = (o) => this.setState(o);
    const seen = shown.face(), real = seen.real ? photo.current() : null, eng = real && photo.eng;
    const tools = ['Heal', 'Clone', 'Remove'];
    // with a photo: where it sits in its room, and its spots as the board draws them (in the room's pixels)
    let box = [20, 200, 372, 248], spots = shown.app && !real ? [] : S.spots;
    if (real) {
      const [w, h] = photo.shape(), room = 649 - (parseFloat(getComputedStyle(document.getElementById('frame') || document.body).getPropertyValue('--cut')) || 0), k = Math.min(412 / w, room / h);
      box = [(412 - w * k) / 2, (room - h * k) / 2, w * k, h * k];
      const px = (x, y) => { const [u, v] = eng ? eng.shownPoint(x, y) : [0, 0]; return [u * box[2], v * box[3]]; };
      spots = heal.list().map((p) => { const c = px(p.x, p.y), e = px(p.x + p.r, p.y), q = px(p.sx, p.sy); return { x: c[0], y: c[1], sx: q[0], sy: q[1], s: 2 * Math.hypot(e[0] - c[0], e[1] - c[1]), tool: p.tool }; });
    }
    const sel = Math.max(0, Math.min(S.sel, spots.length - 1)), mine = real && heal.list()[sel];
    // the dial and the row show the chosen spot's own settings (its size as it is on screen); with none chosen, the next spot's
    const V = mine ? { Size: Math.max(1, Math.min(100, ((spots[sel].s * zoom.mag() - 8) / 72) * 100)), Feather: (mine.feather ?? S.vals.Feather / 100) * 100, Opacity: (mine.opacity ?? S.vals.Opacity / 100) * 100 } : S.vals;
    const size = 8 + (V.Size / 100) * 72;
    const patches = (real ? [] : spots).map((p) => ({ x: p.x, y: p.y, s: p.s, m: -p.s / 2, il: -p.sx + p.s / 2, it: -p.sy + p.s / 2,
      hard: p.tool === 'Clone' ? 60 : Math.round(60 - (V.Feather / 100) * 40), o: (V.Opacity / 100) * (p.tool === 'Heal' ? 0.92 : 1) }));
    const fine = real ? 1 / zoom.mag() : 1;   // lines keep their weight on screen however far the photo is zoomed
    const rings = spots.map((p, i) => ({ x: p.x, y: p.y, sx: p.sx, sy: p.sy, r: p.s / 2, ink: i === sel ? '#e8202a' : '#f2efe8', w: (i === sel ? 2 : 1.2) * fine, thin: 1.2 * fine, d1: `${3 * fine} ${3 * fine}`, d2: `${4 * fine} ${3 * fine}`, a: i === sel ? 0.9 : 0.45 }));
    const rows = { Heal: ['Size', 'Feather', 'Opacity'], Clone: ['Size', 'Feather', 'Opacity'], Remove: ['Size', 'Opacity'] };
    const ctl = rows[S.tool].includes(S.ctl) ? S.ctl : 'Size', val = V[ctl];
    const START = { Size: 30, Feather: 50, Opacity: 100 };
    const undoSpot = () => { if (real) heal.undoSpot(); set({ spots: real ? S.spots : spots.slice(0, -1), sel: Math.max(0, spots.length - 2) }); };
    const chips = rows[S.tool].map((a) => ({ name: a, value: String(Math.round(a === 'Size' ? size : V[a])), on: a === ctl, pick: () => set({ ctl: a }) }))   // Size in screen pixels, as the dial says it (AUDIT.md 4.2)
      .concat([{ name: 'Visualize', value: S.viz ? 'ON' : 'OFF', on: S.viz, pick: () => set({ viz: !S.viz }) }, { name: 'Undo spot', entry: true, pick: undoSpot },
        { name: 'Clear all', entry: true, hot: true, pick: () => { if (real) heal.clear(); set({ spots: real ? S.spots : [], sel: 0 }); } }]);
    // the dial set to `v` (1..100): the chosen spot takes it, and so does the next one made
    const setCtl = (v0) => {
      const v = Math.max(1, Math.min(100, v0)), sz = 8 + (v / 100) * 72, st = this.state;
      if (real && heal.list()[sel]) { if (ctl === 'Size') heal.resize(sel, sz / box[2] / zoom.mag(), String(Math.round(sz))); else heal.set(sel, { [ctl.toLowerCase()]: Math.round(v) / 100 }, ctl, `Spot ${ctl.toLowerCase()}`, String(Math.round(v))); }
      this.setState({ vals: { ...st.vals, [ctl]: v }, spots: ctl === 'Size' ? st.spots.map((p, i) => (i === st.sel ? { ...p, s: sz } : p)) : st.spots });
    };
    const pickSource = (x, y, s) => { const cands = [[-1.6, -0.6], [1.6, -0.6], [-1.6, 0.8], [1.6, 0.8]].map(([a, b]) => [x + a * s, y + b * s]).filter(([u, v]) => u > s / 2 && u < 372 - s / 2 && v > s / 2 && v < 248 - s / 2); return cands[0] || [x, y - s * 1.6]; };
    // a touch on the photo, in the board's own pixels whatever the page is scaled by
    const at = (e, b = e.currentTarget.getBoundingClientRect()) => [((e.clientX - b.left) / b.width) * box[2], ((e.clientY - b.top) / b.height) * box[3]];
    return {
      real: !!real, demo: seen.demo, pL: box[0], pT: box[1], pW: box[2], pH: box[3], zoomT: real ? zoom.transform() : 'none',
      fileName: seen.fileName, shotLine: seen.shotLine,
      toolVerb: S.tool.toLowerCase(), viz: S.viz ? 'grayscale(1) contrast(3.2) brightness(1.1)' : 'none', patches, rings,
      status: S.viz ? 'Visualize · dust and spots stand out' : `${spots.length} spot${spots.length === 1 ? '' : 's'} · tap to ${S.tool.toLowerCase()} · drag a dashed circle to move its source`,
      pDown: (e) => {
        if (this.drag || this.tap) return;
        const b = e.currentTarget.getBoundingClientRect(), [x, y] = at(e, b);
        const hit = spots.findIndex((p) => Math.hypot(p.sx - x, p.sy - y) < p.s / 2 + 8);
        if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
        if (hit >= 0) { this.drag = { id: e.pointerId, i: hit, b }; set({ sel: hit }); return; }
        const near = spots.findIndex((p) => Math.hypot(p.x - x, p.y - y) < p.s / 2);
        if (near >= 0) return set({ sel: near });
        if (real) { this.tap = { id: e.pointerId, x, y, cx: e.clientX, cy: e.clientY }; return; }   // the spot is made when the finger lifts where it landed: a second finger makes it a pinch (zoom.js)
        const [sx, sy] = pickSource(x, y, size);
        set({ spots: spots.concat([{ x, y, sx, sy, s: size, tool: S.tool }]), sel: spots.length });
      },
      pMove: (e) => {
        if (real && zoom.pinching()) { this.drag = this.tap = null; return; }
        if (this.tap && e.pointerId === this.tap.id && Math.hypot(e.clientX - this.tap.cx, e.clientY - this.tap.cy) > 10) this.tap = null;
        const d = this.drag; if (!d || e.pointerId !== d.id) return; const [x, y] = at(e, d.b); if (real) return heal.moveSource(d.i, x / box[2], y / box[3]); this.setState({ spots: this.state.spots.map((p, i) => (i === d.i ? { ...p, sx: x, sy: y } : p)) }); },
      pUp: (e) => {
        if (this.drag && e?.pointerId === this.drag.id) this.drag = null;
        if (!this.tap || e?.pointerId !== this.tap.id) return;
        const t = this.tap; this.tap = null;
        if (real && t && e?.type === 'pointerup' && !zoom.pinching()) { const i = heal.add(S.tool, t.x / box[2], t.y / box[3], (8 + (S.vals.Size / 100) * 72) / box[2] / zoom.mag(), S.vals.Feather / 100, S.vals.Opacity / 100); if (i >= 0) set({ sel: i }); }   // a new spot takes the dial as last set
      },
      dialLabel: `${S.tool} · ${ctl}`, unit: ctl === 'Size' ? 'px' : '%', dialValue: val / 10 - 5, dialText: String(Math.round(ctl === 'Size' ? size : val)),
      dialTurn: (d) => setCtl((d + 5) * 10), dialReset: () => setCtl(START[ctl]),
      faces: tools.map((t) => ({ label: t, count: (real ? heal.list() : spots).filter((p) => p.tool === t).length })), faceAt: tools.indexOf(S.tool), pickFace: (i) => set({ tool: tools[i] }),
      chips, rowAria: `${S.tool} options`, dialLeft: true,
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="HealPlate">): dc.js `register`.
register('HealPlate', `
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

  <div style="position: absolute; top: 52px; left: 0; width: 412px; height: calc(649px - var(--cut)); overflow: hidden">
    <sc-if value="{{real}}"><div data-keep="photo" data-zoom="tool" style="position: absolute; inset: 0; overflow: hidden; touch-action: none; filter: {{viz}}"></div></sc-if>
    <div data-zoom-with on-pointerdown="{{pDown}}" on-pointermove="{{pMove}}" on-pointerup="{{pUp}}" on-pointercancel="{{pUp}}" aria-label="Photo. Tap a spot to {{toolVerb}} it."
         style="position: absolute; left: {{pL}}px; top: {{pT}}px; width: {{pW}}px; height: {{pH}}px; touch-action: none; cursor: crosshair; transform: {{zoomT}}; transform-origin: 0 0">
      <sc-if value="{{demo}}"><img src="/lab/editor/assets/sample.jpg" alt="The photo being retouched" style="position: absolute; inset: 0; width: 100%; height: 100%; display: block; filter: {{viz}}"></sc-if>
      <sc-for list="{{patches}}" as="p" hint-placeholder-count="0">
        <span aria-hidden="true" style="position: absolute; left: {{p.x}}px; top: {{p.y}}px; width: {{p.s}}px; height: {{p.s}}px; margin: {{p.m}}px 0 0 {{p.m}}px; border-radius: 50%; overflow: hidden; -webkit-mask-image: radial-gradient(circle, #000 {{p.hard}}%, transparent 72%); mask-image: radial-gradient(circle, #000 {{p.hard}}%, transparent 72%); opacity: {{p.o}}">
          <img src="/lab/editor/assets/sample.jpg" alt="" style="position: absolute; left: {{p.il}}px; top: {{p.it}}px; width: 372px; height: 248px; max-width: none; filter: {{viz}}">
        </span>
      </sc-for>
      <sc-for list="{{rings}}" as="r" hint-placeholder-count="0">
        <svg aria-hidden="true" width="372" height="248" style="position: absolute; inset: 0; pointer-events: none; overflow: visible">
          <line x1="{{r.x}}" y1="{{r.y}}" x2="{{r.sx}}" y2="{{r.sy}}" stroke="rgba(255,255,255,{{r.a}})" stroke-width="{{r.thin}}" stroke-dasharray="{{r.d1}}"/>
          <circle cx="{{r.x}}" cy="{{r.y}}" r="{{r.r}}" fill="none" stroke="{{r.ink}}" stroke-width="{{r.w}}"/>
          <circle cx="{{r.sx}}" cy="{{r.sy}}" r="{{r.r}}" fill="none" stroke="rgba(255,255,255,{{r.a}})" stroke-width="{{r.thin}}" stroke-dasharray="{{r.d2}}"/>
        </svg>
      </sc-for>
    </div>
    <span class="glass" style="position: absolute; left: 12px; top: 12px; padding: 5px 10px; border-radius: 12px; font-size: 11px">{{status}}</span>
  </div>

  <div class="plate" style="position: absolute; left: 0; top: calc(705px - var(--cut)); width: 412px; height: 340px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 340px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7)">
    <dc-import name="Barrel" faces="{{faces}}" at="{{faceAt}}" onpick="{{pickFace}}" hint-size="1px,1px"></dc-import>
    <div style="position: absolute; left: 0; top: 4px">
      <dc-import name="DialPlate" label="{{dialLabel}}" unit="{{unit}}" value="{{dialValue}}" text="{{dialText}}" onturn="{{dialTurn}}" on-reset="{{dialReset}}" left="{{dialLeft}}" hint-size="412px,144px"></dc-import>
    </div>
    <div style="position: absolute; left: 10px; top: 152px"><dc-import name="Row" chips="{{chips}}" label="{{rowAria}}" hint-size="316px,48px"></dc-import></div>
  </div>
</div>
`);

// With ?layers=2 the new Retouch tab (ui/layers/host.js) shows in this board's place; off, the board above.
if (LAYERS2) register('HealPlate', hostHtml('retouch'));
export default LAYERS2 ? HostBoard : Component;
