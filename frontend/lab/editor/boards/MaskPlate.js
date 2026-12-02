// @ts-nocheck
// The Masks board. With a photo open (app/session.js) the masks are the photo's own (app/masks.js,
// engine/local.js): linear and radial gradients laid on the picture with a finger, ranges of colour or brightness
// picked with a tap, and brush masks painted on it (Size, Feather and Flow are the brush's, Erase rubs out). The
// panel holds the masks in a row along its top, the dial that turns the chosen mask's own adjustments, and its sections (a swipe up or down)
// with its row (Mask, Light, Color, Effects); the engine lays the mask over the picture in red. Without a photo it
// shows none in the app (app/shown.js) and plays a sample on a screen of the design on its own. Not built yet, so
// not offered with a photo: detection (Subject, Sky …), and Noise for a mask.
import { DCLogic, register } from '../dc.js';
import { ON as LAYERS2, HostBoard, html as hostHtml } from '../ui/layers/board.js';   // ?layers=2: the new tab in this board's place
import * as photo from '../app/session.js';
import * as mk from '../app/masks.js';
import * as zoom from '../app/zoom.js';   // two fingers zoom and move the photo; one is the mask's
import * as shown from '../app/shown.js';
import { moved } from '../app/moved.js';

class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = {
      masks: [{ kind: 'Sky', n: 1, vals: { Exposure: -0.4, Highlights: -35, Dehaze: 12, Amount: 100 }, invert: false, erase: false, dots: [] },
        { kind: 'Subject', n: 1, vals: { Exposure: 0.25, Clarity: 10, Amount: 100 }, invert: false, erase: false, dots: [] }],
      sel: 0, group: 'Light', adj: 'Exposure', adding: false, detecting: null, overlay: true, turning: false,
    };
    this.drag = null; this.painting = false; this.grab = null;
    if (photo.current()) Object.assign(this.state, { sel: 0, adding: !mk.list().length });
    this.keep('Masks', ['group', 'adj', 'overlay', 'brush']);
    const hear = () => { if (this._host?.stale) photo.events.removeEventListener('change', hear); else this.setState({}); };
    photo.events.addEventListener('change', hear);
  }
  renderVals() {
    const S = this.state, set = (o) => this.setState(o);
    const R = 'rgba(232,32,42,0.5)', T = 'rgba(232,32,42,0)', G = '#3a3c3f', C = '#e8202a';
    const shapes = {
      Sky: [`linear-gradient(180deg, ${R} 0, ${R} 36%, ${T} 52%)`, `linear-gradient(180deg, ${T} 36%, ${R} 52%)`, `linear-gradient(${C} 0 50%, ${G} 50%)`],
      Subject: [`radial-gradient(ellipse 16% 30% at 52% 62%, ${R} 70%, ${T} 100%)`, `radial-gradient(ellipse 16% 30% at 52% 62%, ${T} 70%, ${R} 100%)`, `radial-gradient(circle at 50% 60%, ${C} 0 35%, ${G} 40%)`],
      Background: [`radial-gradient(ellipse 16% 30% at 52% 62%, ${T} 70%, ${R} 100%)`, `radial-gradient(ellipse 16% 30% at 52% 62%, ${R} 70%, ${T} 100%)`, `radial-gradient(circle at 50% 60%, ${G} 0 35%, ${C} 40%)`],
      People: [`radial-gradient(ellipse 8% 26% at 70% 64%, ${R} 70%, ${T} 100%)`, `radial-gradient(ellipse 8% 26% at 70% 64%, ${T} 70%, ${R} 100%)`, `radial-gradient(circle at 50% 32%, ${C} 0 17%, transparent 19%), radial-gradient(ellipse at 50% 100%, ${C} 0 45%, ${G} 47%)`],
      Object: [`radial-gradient(ellipse 14% 12% at 30% 72%, ${R} 70%, ${T} 100%)`, `radial-gradient(ellipse 14% 12% at 30% 72%, ${T} 70%, ${R} 100%)`, `radial-gradient(${C} 0 32%, ${G} 34%)`],
      Brush: ['none', 'none', `radial-gradient(circle at 35% 40%, ${C} 0 24%, transparent 26%), radial-gradient(circle at 65% 62%, ${C} 0 24%, ${G} 26%)`],
      Linear: [`linear-gradient(170deg, ${R} 0, ${R} 30%, ${T} 55%)`, `linear-gradient(170deg, ${T} 30%, ${R} 55%)`, `linear-gradient(160deg, ${C} 0 30%, ${G} 70%)`],
      Radial: [`radial-gradient(ellipse 15% 31% at 45% 49%, ${R} 55%, ${T} 100%)`, `radial-gradient(ellipse 15% 31% at 45% 49%, ${T} 55%, ${R} 100%)`, `radial-gradient(circle, ${C} 0 30%, ${G} 60%)`],
      Color: [R, R, `conic-gradient(${C}, #f2b632, #46a758, #3e63dd, ${C})`],
      Luminance: [R, R, 'linear-gradient(90deg, #111, #eee)'],
    };
    const seen = shown.face(), real = seen.real ? photo.current() : null, eng = real && photo.eng, none = shown.app && !real;
    const masks = real ? mk.list() : none ? [] : S.masks, sel = Math.max(0, Math.min(S.sel, masks.length - 1)), has = masks.length > 0;
    const m = masks[sel] || { kind: 'Linear', n: 1, vals: {}, invert: false };   // none yet: the plate shows an empty one
    if (real) mk.show(S.overlay && has && !S.turning ? sel : -1);   // the red comes off while the dial turns, so the change itself shows
    const ai = ['Subject', 'Sky', 'Background', 'People', 'Object'];
    const rows = {
      Light: ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks'],
      Color: ['Temp', 'Tint', 'Hue', 'Saturation'],
      Effects: real ? ['Texture', 'Clarity', 'Dehaze', 'Sharpness'] : ['Texture', 'Clarity', 'Dehaze', 'Sharpness', 'Noise'],
      Mask: (m.kind === 'Brush' ? ['Size', 'Feather', 'Flow', 'Erase'] : ['Linear', 'Radial'].includes(m.kind) ? ['Feather'] : real ? ['Range', 'Feather'] : []).concat(['Amount', 'Invert', 'Reset', 'Delete']),
    };
    const toggles = { Erase: real ? !!S.erase : m.erase, Invert: m.invert };
    const tool = real && m.kind === 'Brush' ? ['Size', 'Feather', 'Flow'] : [];   // the brush's own settings: the board's, not the edit's
    const uni = { Size: 40, Feather: 50, Flow: 60, Amount: 100, ...(real ? mk.UNI : {}) };      // 0..100 settings and their defaults
    const valOf = (a) => (tool.includes(a) ? S.brush?.[a] : m.vals[a]) ?? uni[a] ?? 0;
    const spec = (a) => a === 'Exposure' ? [-4, 4, 'EV'] : uni[a] !== undefined ? [0, 100, ''] : [-100, 100, ''];
    const fmt = (a, x) => a === 'Exposure' ? (x > 0.004 ? '+' : x < -0.004 ? '−' : '') + Math.abs(x).toFixed(2) : uni[a] !== undefined ? String(Math.round(x)) : (x > 0.5 ? '+' : x < -0.5 ? '−' : '') + Math.abs(Math.round(x));
    const keys = ['Reset', 'Delete'], turns = (a) => !(a in toggles) && !keys.includes(a);   // what the dial can turn
    const adj = rows[S.group].includes(S.adj) && turns(S.adj) ? S.adj : rows[S.group].find(turns) || 'Amount';
    const [lo, , unit] = spec(adj), val = valOf(adj);
    const setMask = (patch) => set({ masks: masks.map((x, i) => (i === S.sel ? { ...x, ...patch } : x)) });
    const setVal = (a, x) => { const v = Math.max(spec(a)[0], Math.min(spec(a)[1], x)), r = a === 'Exposure' ? Math.round(v * 100) / 100 : Math.round(v); if (tool.includes(a)) set({ brush: { ...S.brush, [a]: r } }); else if (real) { if (has) mk.setVal(sel, a, r, fmt(a, r)); } else setMask({ vals: { ...m.vals, [a]: v } }); };
    // the dial's window runs −5..5: exposure in stops, the others −100..100, the 0..100 settings from its left end
    const toDial = adj === 'Exposure' ? val : lo < 0 ? val / 20 : val / 10 - 5, fromDial = (d) => (adj === 'Exposure' ? d : lo < 0 ? d * 20 : (d + 5) * 10);
    const groups = ['Mask', 'Light', 'Color', 'Effects'], gi = groups.indexOf(S.group);
    const resetMask = () => (real ? has && mk.reset(sel) : setMask({ vals: {}, dots: [], invert: false }));
    const chips = rows[S.group].map((a) => {
      const isT = a in toggles, key = keys.includes(a), on = isT ? toggles[a] : !key && a === adj;
      return { name: a, value: isT ? (toggles[a] ? 'ON' : 'OFF') : key ? '' : fmt(a, valOf(a)), on, entry: key, hot: a === 'Delete', aria: a === 'Reset' ? 'Reset mask' : a,
        pick: () => {
          if (a === 'Reset') return resetMask();
          if (real && (a === 'Invert' || a === 'Delete')) { if (has) { if (a === 'Invert') mk.invert(sel); else { mk.remove(sel); set({ sel: 0, group: 'Light', adj: 'Exposure', adding: mk.list().length === 0 }); } } return; }
          if (a === 'Erase') return real ? set({ erase: !S.erase }) : setMask({ erase: !m.erase });
          if (a === 'Invert') return setMask({ invert: !m.invert });
          if (a === 'Delete') return set({ masks: masks.length > 1 ? masks.filter((_, k) => k !== S.sel) : masks, sel: 0, group: 'Light', adj: 'Exposure' });
          set({ adj: a });
        } };
    });
    const label = (x) => real ? mk.label(x) : (ai.includes(x.kind) || x.kind === 'Brush' || x.kind === 'Color' || x.kind === 'Luminance' ? x.kind : `${x.kind} gradient`) + (x.n > 1 ? ` ${x.n}` : '');
    const edits = (x) => Object.entries(x.vals).filter(([k, v]) => !(k in uni) && Math.abs(v) > 0.004).length;
    const add = (kind) => {
      if (real) { const i = mk.add(kind); if (i < 0) set({ adding: false }); else set({ sel: i, adding: false, erase: false, group: mk.RANGE.includes(kind) || kind === 'Brush' ? 'Mask' : 'Light', adj: kind === 'Brush' ? 'Size' : mk.RANGE.includes(kind) ? 'Range' : 'Exposure' }); return; }
      const n = masks.filter((x) => x.kind === kind).length + 1;
      const next = [...masks, { kind, n, vals: {}, invert: false, erase: false, dots: [] }];
      set({ masks: next, sel: next.length - 1, adding: false, group: kind === 'Brush' ? 'Mask' : 'Light', adj: kind === 'Brush' ? 'Size' : 'Exposure', detecting: ai.includes(kind) ? kind : null });
      if (ai.includes(kind)) setTimeout(() => this.setState({ detecting: null }), 1100);
    };
    const groupsAdd = real ? [['DRAW', mk.DRAW], ['RANGE', mk.RANGE]] : [['DETECT', ['Subject', 'Sky', 'Background', 'People', 'Object']], ['DRAW', ['Brush', 'Linear', 'Radial']], ['RANGE', ['Color', 'Luminance']]];
    const shape = shapes[m.kind];
    const isRange = m.kind === 'Color' || m.kind === 'Luminance';
    const brushS = (valOf('Size') / 100) * 60 + 8;
    // where the photo sits in its room, and the gradient's guides over it (a mask's place is in mask units: the engine turns them to and from the picture as shown)
    let box = [20, 182, 372, 248], lines = m.kind === 'Linear' ? [40, 74, 108].map((y, i) => ({ x: 186, y, w: 452, ml: -226, rot: -10, t: 1.5, style: i === 1 ? 'dashed' : 'solid' })) : [], rad = { l: '30%', t: '18%', w: '30%', h: '62%', rot: 0, b: 1.5 }, note = S.detecting ? `Detecting ${S.detecting.toLowerCase()}…` : '';
    if (real) {
      const [w, h] = photo.shape(), room = 613 - (parseFloat(getComputedStyle(document.getElementById('frame') || document.body).getPropertyValue('--cut')) || 0), k = Math.min(412 / w, room / h);
      box = [(412 - w * k) / 2, (room - h * k) / 2, w * k, h * k];
      const px = (x, y) => { const [u, v] = eng ? eng.shownPoint(x, y) : [0, 0]; return [u * box[2], v * box[3]]; }, a = has && eng ? m.a : null, t = 1.5 / zoom.mag();   // lines keep their weight on screen
      lines = []; rad.b = t;
      if (a && m.kind === 'Linear') { const A = px(a[0], a[1]), B = px(a[2], a[3]), rot = (Math.atan2(B[1] - A[1], B[0] - A[0]) * 180) / Math.PI + 90, wide = 2 * Math.hypot(box[2], box[3]);
        lines = [[A, 'solid'], [[(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], 'dashed'], [B, 'solid']].map(([q, style]) => ({ x: q[0], y: q[1], w: wide, ml: -wide / 2, rot, t, style })); }
      if (a && m.kind === 'Radial') { const C = px(a[0], a[1]), X = px(a[0] + a[2], a[1]), Y = px(a[0], a[1] + a[3]), rx = Math.hypot(X[0] - C[0], X[1] - C[1]), ry = Math.hypot(Y[0] - C[0], Y[1] - C[1]);
        rad = { l: `${C[0] - rx}px`, t: `${C[1] - ry}px`, w: `${2 * rx}px`, h: `${2 * ry}px`, rot: (Math.atan2(X[1] - C[1], X[0] - C[0]) * 180) / Math.PI, b: t }; }
      note = !has ? 'Add a mask to change part of the photo' : S.adding && masks.length >= 8 ? 'A photo can have eight masks' : m.kind === 'Brush' && !m.strokes?.length ? 'Paint on the photo' : mk.RANGE.includes(m.kind) && !m.pick ? `Tap the photo to pick a ${m.kind === 'Color' ? 'colour' : 'brightness'}` : '';
    }
    return {
      real: !!real, demo: seen.demo, pL: box[0], pT: box[1], pW: box[2], pH: box[3], zoomT: real ? zoom.transform() : 'none', rad, hasNote: !!note, note, noteT: Math.max(60, box[1] + box[3] - 46),
      fileName: seen.fileName, shotLine: seen.shotLine,
      overlay: real || none ? 'none' : shape[m.invert ? 1 : 0], lumMask: isRange && !real && !none ? 'url(/lab/editor/assets/sample.jpg)' : 'none',
      overlayO: real || none ? 0 : S.overlay && !S.detecting ? (valOf('Amount') / 100) * 0.9 + 0.1 : 0,
      dots: m.kind === 'Brush' && !real ? m.dots.map((d) => ({ x: d[0], y: d[1], s: d[2], m: -d[2] / 2 })) : [],
      guides: ['Linear', 'Radial'].includes(m.kind) && S.overlay && (!real || (has && !!m.a)), isRadial: m.kind === 'Radial',
      guideLines: lines,
      detecting: !!S.detecting, detectName: (S.detecting || '').toLowerCase(),
      photoAria: m.kind === 'Brush' ? `Paint the brush mask, ${(real ? S.erase : m.erase) ? 'erasing' : 'adding'}` : 'Photo',
      photoTouch: m.kind === 'Brush' || real ? 'none' : 'auto', photoCursor: m.kind === 'Brush' || (real && mk.RANGE.includes(m.kind)) ? 'crosshair' : 'default',
      pDown: (e) => { if (real) return this.down(e, m, sel, has, { size: brushS / box[2] / zoom.mag(), feather: valOf('Feather') / 100, flow: valOf('Flow') / 100, erase: !!S.erase }); if (m.kind !== 'Brush') return; this.painting = true; if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); this.paint(e, brushS); },
      pMove: (e) => { if (real) return this.move(e, sel); if (this.painting) this.paint(e, brushS); },
      pUp: (e) => { this.painting = false; if (real && this.grab && e?.pointerId === this.grab.id) { if (e.type === 'pointerup') this.up(sel); this.grab = null; } else if (!real) this.grab = null; },
      list: masks.map((x, i) => ({ name: label(x), on: String(i === sel), weight: i === sel ? 600 : 500, bg: i === sel ? 'rgba(255,255,255,0.13)' : 'transparent', ink: i === sel ? '#f2efe8' : '#a6aab0',
        ring: i === sel ? 'inset 0 0 0 1px rgba(255,255,255,0.22)' : 'inset 0 0 0 1px rgba(255,255,255,0.07)',
        thumb: shapes[x.kind][2], count: edits(x) ? String(edits(x)) : '', countInk: i === sel ? '#e8202a' : '#a6b0bc',
        pick: () => set({ sel: i, adding: false, group: S.group === 'Mask' && x.kind !== m.kind ? 'Light' : S.group }) })),
      adding: S.adding, openAdd: () => set({ adding: !S.adding }),
      addGroups: groupsAdd.map(([title, kinds]) => ({ title, items: kinds.map((k) => ({ name: k, thumb: shapes[k][2], pick: () => add(k) })) })),
      dialLabel: `${label(m)} · ${adj}`, unit, dialValue: toDial, dialText: fmt(adj, val), dialLeft: lo === 0,
      dialTurn: (d) => setVal(adj, fromDial(d)), dialReset: () => setVal(adj, uni[adj] ?? 0), dialHold: (on) => set({ turning: on }),
      faces: groups.map((g) => ({ label: g, count: g === 'Mask' ? 0 : rows[g].filter((a) => Math.abs(m.vals[a] || 0) > 0.004).length })), faceAt: gi,
      pickFace: (i) => set({ group: groups[i], adj: rows[groups[i]].find(turns) || 'Amount' }),
      chips, rowAria: `${S.group} options`,
      overlayOn: String(S.overlay), overlayDot: S.overlay ? '#e8202a' : '#4f5357', overlayGlow: S.overlay ? '0 0 6px rgba(232,32,42,0.7)' : 'none', toggleOverlay: () => set({ overlay: !S.overlay }),
    };
  }
  /** A finger on the photo, with a photo open: a range mask picks what is under it; a gradient is taken hold of — a
   * linear one by an end (near either line) or whole, a radial one by its middle (to move) or its rim (to size, along
   * one axis when held near that axis's end). */
  down(e, m, sel, has, brush) {
    const eng = photo.eng; if (!has || !eng || this.grab) return;
    const b = e.currentTarget.getBoundingClientRect(), u = (e.clientX - b.left) / b.width, v = (e.clientY - b.top) / b.height;
    this.grab = null;
    if (!m.a && m.kind !== 'Brush' && !mk.RANGE.includes(m.kind)) return;
    if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
    const q = eng.maskPoint(u, v), a = m.a; let hold;
    // a range's pick and a brush's first dab wait for the finger to move or lift: a second finger landing makes it a pinch (zoom.js), not a touch of the mask
    if (mk.RANGE.includes(m.kind)) { this.grab = { id: e.pointerId, kind: 'Range', u, v, x: e.clientX, y: e.clientY, b }; return; }
    if (m.kind === 'Brush') {   // the brush's size on the photo, in mask units where the finger is
      const e2 = eng.maskPoint(u + brush.size / 2, v), tip = { r: Math.hypot(e2[0] - q[0], e2[1] - q[1]), feather: brush.feather, flow: brush.flow, erase: brush.erase };
      this.grab = { id: e.pointerId, kind: 'Brush', tip, q, began: false, b }; moved(() => !!this.grab, false, 'edit', { what: 'brush' }); return;
    }
    if (m.kind === 'Linear') { const dx = a[2] - a[0], dy = a[3] - a[1], t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / Math.max(1e-9, dx * dx + dy * dy); hold = t < 0.25 ? 'a' : t > 0.75 ? 'b' : 'both'; }
    else { const x = (q[0] - a[0]) / a[2], y = (q[1] - a[1]) / a[3]; hold = Math.hypot(x, y) < 0.7 ? 'move' : Math.abs(x) > 2.4 * Math.abs(y) ? 'x' : Math.abs(y) > 2.4 * Math.abs(x) ? 'y' : 'xy'; }
    this.grab = { id: e.pointerId, hold, q, a: [...a], kind: m.kind, b }; moved(() => !!this.grab, false, 'edit', { what: 'gradient' });
  }
  move(e, sel) {
    const g = this.grab, eng = photo.eng; if (!g || !eng || e.pointerId !== g.id) return;
    if (zoom.pinching()) { this.grab = null; return; }
    if (g.kind === 'Range') { if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 10) this.grab = null; return; }
    const b = g.b || e.currentTarget.getBoundingClientRect(), q = eng.maskPoint((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height);   // (the box as the finger landed)
    if (g.kind === 'Brush') { if (!g.began) { g.began = true; mk.dab(sel, g.q, g.tip, true); } return mk.dab(sel, q, g.tip, false); }
    const dx = q[0] - g.q[0], dy = q[1] - g.q[1], a = [...g.a];
    if (g.kind === 'Linear') { if (g.hold !== 'b') { a[0] += dx; a[1] += dy; } if (g.hold !== 'a') { a[2] += dx; a[3] += dy; } }
    else if (g.hold === 'move') { a[0] += dx; a[1] += dy; }
    else { const r = (p) => Math.hypot((p[0] - a[0]) / a[2], (p[1] - a[1]) / a[3]), k = Math.max(0.05, r(q) / Math.max(0.05, r(g.q))); if (g.hold !== 'y') a[2] = Math.max(0.01, a[2] * k); if (g.hold !== 'x') a[3] = Math.max(0.01, a[3] * k); }
    mk.lay(sel, a);
  }
  /** The finger lifts without having moved: a range mask picks what was under it, the brush leaves one dab. */
  up(sel) {
    const g = this.grab; if (!g || zoom.pinching()) return;
    if (g.kind === 'Range') mk.pick(sel, g.u, g.v); else if (g.kind === 'Brush' && !g.began) mk.dab(sel, g.q, g.tip, true);
  }
  paint(e, size) {
    const b = e.currentTarget.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const S = this.state, m = S.masks[S.sel];
    const dots = m.erase ? m.dots.filter((d) => Math.hypot(d[0] - x, d[1] - y) > size / 2) : m.dots.concat([[x, y, size]]).slice(-400);
    this.setState({ masks: S.masks.map((q, i) => (i === S.sel ? { ...q, dots } : q)) });
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="MaskPlate">): dc.js `register`.
register('MaskPlate', `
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

  <div style="position: absolute; top: 52px; left: 0; width: 412px; height: calc(613px - var(--cut)); overflow: hidden">
    <sc-if value="{{real}}"><div data-keep="photo" data-zoom="tool" data-masks style="position: absolute; inset: 0; overflow: hidden; touch-action: none"></div></sc-if>
    <div data-zoom-with on-pointerdown="{{pDown}}" on-pointermove="{{pMove}}" on-pointerup="{{pUp}}" on-pointercancel="{{pUp}}" aria-label="{{photoAria}}"
         style="position: absolute; left: {{pL}}px; top: {{pT}}px; width: {{pW}}px; height: {{pH}}px; touch-action: {{photoTouch}}; cursor: {{photoCursor}}; transform: {{zoomT}}; transform-origin: 0 0">
      <sc-if value="{{demo}}"><img src="/lab/editor/assets/sample.jpg" alt="The photo being masked" style="position: absolute; inset: 0; width: 100%; height: 100%; display: block"></sc-if>
      <div aria-hidden="true" style="position: absolute; inset: 0; background: {{overlay}}; -webkit-mask-image: {{lumMask}}; mask-image: {{lumMask}}; mask-size: 100% 100%; mask-mode: luminance; opacity: {{overlayO}}; transition: opacity 260ms ease"></div>
      <sc-for list="{{dots}}" as="d" hint-placeholder-count="0">
        <span aria-hidden="true" style="position: absolute; left: {{d.x}}px; top: {{d.y}}px; width: {{d.s}}px; height: {{d.s}}px; margin: {{d.m}}px 0 0 {{d.m}}px; border-radius: 50%; background: radial-gradient(circle, rgba(232,32,42,0.55) 0, rgba(232,32,42,0.55) 45%, rgba(232,32,42,0) 70%); opacity: {{overlayO}}"></span>
      </sc-for>
      <sc-if value="{{guides}}" hint-placeholder-val="{{false}}">
        <div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none">
          <sc-for list="{{guideLines}}" as="g" hint-placeholder-count="3">
            <span style="position: absolute; left: {{g.x}}px; top: {{g.y}}px; width: {{g.w}}px; margin-left: {{g.ml}}px; height: 0; border-top: {{g.t}}px {{g.style}} rgba(255,255,255,0.9); box-shadow: 0 1px 0 rgba(0,0,0,0.35); transform: rotate({{g.rot}}deg)"></span>
          </sc-for>
          <sc-if value="{{isRadial}}" hint-placeholder-val="{{false}}"><span style="position: absolute; left: {{rad.l}}; top: {{rad.t}}; width: {{rad.w}}; height: {{rad.h}}; box-sizing: border-box; border-radius: 50%; border: {{rad.b}}px solid rgba(255,255,255,0.9); box-shadow: 0 0 0 1px rgba(0,0,0,0.3); transform: rotate({{rad.rot}}deg)"></span></sc-if>
        </div>
      </sc-if>
      <sc-if value="{{detecting}}" hint-placeholder-val="{{false}}">
        <div class="scan" aria-hidden="true" style="position: absolute; inset: 0; background: linear-gradient(100deg, rgba(232,32,42,0) 30%, rgba(232,32,42,0.45) 50%, rgba(232,32,42,0) 70%) 0 0 / 250% 100%"></div>
      </sc-if>
    </div>
    <sc-if value="{{hasNote}}" hint-placeholder-val="{{false}}">
      <span role="status" class="glass" style="position: absolute; left: 50%; top: {{noteT}}px; transform: translateX(-50%); padding: 7px 14px; border-radius: 16px; font-size: 12px; white-space: nowrap; pointer-events: none">{{note}}</span>
    </sc-if>

    <sc-if value="{{adding}}" hint-placeholder-val="{{false}}">
      <div class="glass" role="dialog" aria-label="Add a mask" style="position: absolute; left: 12px; right: 12px; bottom: 10px; padding: 12px; box-sizing: border-box; border-radius: 20px; z-index: 2">
        <sc-for list="{{addGroups}}" as="grp" hint-placeholder-count="3">
          <div style="font-size: 9px; font-weight: 600; letter-spacing: 0.16em; color: #a6b0bc; margin: 2px 4px 6px">{{grp.title}}</div>
          <div style="display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; margin-bottom: 8px">
            <sc-for list="{{grp.items}}" as="it" hint-placeholder-count="5">
              <button on-click="{{it.pick}}" style="height: 58px; border-radius: 12px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; font-size: 10.5px; background: rgba(255,255,255,0.06)">
                <span aria-hidden="true" style="width: 24px; height: 24px; border-radius: 7px; background: {{it.thumb}}; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.3)"></span>{{it.name}}
              </button>
            </sc-for>
          </div>
        </sc-for>
      </div>
    </sc-if>
  </div>

  <div class="plate" style="position: absolute; left: 0; top: calc(669px - var(--cut)); width: 412px; height: 340px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 340px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7)">
    <dc-import name="Barrel" faces="{{faces}}" at="{{faceAt}}" onpick="{{pickFace}}" hint-size="1px,1px"></dc-import>
    <button class="key hit" on-click="{{openAdd}}" aria-expanded="{{adding}}" aria-label="Add mask" style="--hit: -6px 0 -10px; position: absolute; z-index: 1; left: 12px; top: 6px; height: 28px; padding: 0 10px 0 6px; border-radius: 9px; display: flex; align-items: center; gap: 6px; font-size: 9.5px; font-weight: 600; letter-spacing: 0.14em; color: #dedbd4">
      <span aria-hidden="true" style="width: 16px; height: 16px; border-radius: 5px; display: flex; align-items: center; justify-content: center; background: #e8202a; color: #fff; font-size: 13px; line-height: 1; letter-spacing: 0">+</span>ADD
    </button>
    <div class="hscroll" role="listbox" aria-label="Masks" style="position: absolute; left: 80px; right: 62px; top: 3px; height: 34px; display: flex; align-items: center; gap: 6px; padding: 0 2px; box-sizing: border-box">
      <sc-for list="{{list}}" as="m" hint-placeholder-count="2">
        <button role="option" aria-selected="{{m.on}}" on-click="{{m.pick}}" style="flex: none; height: 28px; padding: 0 9px 0 5px; border-radius: 9px; display: flex; align-items: center; gap: 6px; background: {{m.bg}}; box-shadow: {{m.ring}}">
          <span aria-hidden="true" style="flex: none; width: 18px; height: 18px; border-radius: 5px; background: {{m.thumb}}; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.25)"></span>
          <span style="font-size: 11px; font-weight: {{m.weight}}; color: {{m.ink}}; white-space: nowrap">{{m.name}}</span>
          <span style="font-size: 9.5px; color: {{m.countInk}}; font-variant-numeric: tabular-nums">{{m.count}}</span>
        </button>
      </sc-for>
    </div>
    <button class="key hit" on-click="{{toggleOverlay}}" aria-pressed="{{overlayOn}}" aria-label="Overlay" style="--hit: -6px -1px -10px; position: absolute; z-index: 1; right: 12px; top: 6px; width: 42px; height: 28px; border-radius: 9px; display: flex; align-items: center; justify-content: center; gap: 5px">
      <span aria-hidden="true" style="width: 5px; height: 5px; border-radius: 50%; background: {{overlayDot}}; box-shadow: {{overlayGlow}}"></span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#dedbd4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>
    </button>
    <div style="position: absolute; left: 0; top: 40px">
      <dc-import name="DialPlate" label="{{dialLabel}}" unit="{{unit}}" value="{{dialValue}}" text="{{dialText}}" onturn="{{dialTurn}}" on-reset="{{dialReset}}" onhold="{{dialHold}}" left="{{dialLeft}}" hint-size="412px,144px"></dc-import>
    </div>
    <div style="position: absolute; left: 10px; top: 188px"><dc-import name="Row" chips="{{chips}}" label="{{rowAria}}" hint-size="316px,48px"></dc-import></div>
  </div>
</div>
`);

// With ?layers=2 the new Layers tab (ui/layers/host.js) shows in this board's place; off, the board above.
if (LAYERS2) register('MaskPlate', hostHtml('layers'));
export default LAYERS2 ? HostBoard : Component;
