// @ts-nocheck
// The Export board. With a photo open it saves for real (app/save.js): size, format, quality, output sharpening,
// metadata, location and file name are the photo's own; the watermark and Display P3 wait for their stage and say
// so. The two files to save (Full, Small) are cards along the panel's top; the panel's sections (swiped up or down) are Size, Format,
// Output and Info; the dial sets the long edge, the quality, or steps through a choice; Save is in the header.
// The sizes are the ones the files will have (app/shown.js `outSize`, as the Crop board says too). A JPEG's or a
// PNG's bytes hang on what the picture holds, so no size is guessed for them; a TIFF's is exact. Before saving it
// says how long the export should take, from this phone's own past exports (app/eta.js), and, when an export of
// this photo stopped part-way, how much of it is made already (app/save.js `madeAlready`: Save carries on from
// there); while saving, how long is left.
import { DCLogic, register } from '../dc.js';
import * as photo from '../app/session.js';
import '../app/zoom.js';   // the photo's own layer: it stays as it was on the board before
import { cancelled, day, helped, jobs, keepPresets, madeAlready, netWhy, presets, save } from '../app/save.js';
import { about, countdown, estimate, left } from '../app/eta.js';
import { kept } from '../app/timings.js';
import * as shown from '../app/shown.js';
import { tick as buzz } from '../app/haptic.js';

// The new frame (?shell=2) has its own Export screen (ui/export): loaded with this board, it takes the router's
// `export` over the old board in the new chrome; ?real=0 keeps the old board, to compare. The old layout is untouched.
if (document.documentElement.dataset.shell === '2' && new URLSearchParams(location.search).get('real') !== '0') import('../ui/export/index.js').catch((e) => console.warn('the export screen:', e));

export default class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { sel: 0, group: 'Size', ctl: 'long', presets: presets(), working: null, done: false, day: '', saved: null, note: '', stopped: false, made: 0 };   // the two files as last set on this phone (app/save.js)
    this.keep('Export', ['sel', 'group', 'ctl']);
    this.past = kept();   // this phone's timings, read again after each export
    const hear = () => { if (this._host?.stale) photo.events.removeEventListener('change', hear); else this.setState({}); };
    photo.events.addEventListener('change', hear);
    if (photo.current()) day().then((d) => this.setState({ day: d }), () => {});
    this.already = () => madeAlready().then((made) => { if (!this._host?.stale) this.setState({ made }); });   // of an export that stopped: asked when the board opens and after each export
    if (photo.current()) this.already();
  }
  renderVals() {
    const S = this.state, set = (o) => this.setState(o);
    // a photo's own size and name; what its export can't do yet is off, whatever the preset says
    const seen = shown.face(), real = seen.real ? photo.current() : null, app = shown.app;
    const [fw, fh] = (real && shown.outSize()) || (real ? photo.shape() : [7725, 5151]), full = Math.max(fw, fh), stem0 = real ? real.name.replace(/\.\w+$/, '') : app ? '' : 'DSCF0412';
    const P = real ? S.presets.map((x) => ({ ...x, long: x.size === 'Full' ? full : Math.min(full, x.long), space: x.space === 'Display P3' ? 'Display P3' : 'sRGB', mark: false, naming: x.naming === 'Shoot + number' ? 'Camera name' : x.naming })) : S.presets, p = P[S.sel];
    const keepP = (list) => { if (document.body.dataset.board === 'App') keepPresets(list); set({ presets: list, done: false }); };
    const setP = (patch) => keepP(S.presets.map((x, i) => (i === S.sel ? { ...x, ...patch } : x)));
    const sizeList = [['Full', full], ['4K', 3840], ['2048', 2048], ['1080', 1080]].filter(([k, px]) => k === 'Full' || px < full);
    const enums = { amt: ['Low', 'Standard', 'High'], meta: ['All', 'Copyright only', 'None'], naming: real ? ['Camera name', 'Date + number'] : ['Camera name', 'Date + number', 'Shoot + number'] };
    const nums = { long: [512, full, 64, 'px'], q: [50, 100, 1, ''] };
    const short = (x) => Math.round((x.long * Math.min(fw, fh)) / full);
    const mb = (n) => (n >= 10 ? `${Math.round(n)} MB` : `${n.toFixed(1)} MB`);
    const est = (x) => (x.fmt === 'TIFF 16' ? mb((x.long * short(x) * 6) / 1e6) : '');   // 16-bit RGB: six bytes a pixel, whatever the picture
    const dims = (x) => (fw >= fh ? `${x.long} × ${short(x)}` : `${short(x)} × ${x.long}`), facts = (x) => [dims(x), est(x)].filter(Boolean).join(' · ');
    const fileName = (x) => { const stem = x.naming === 'Camera name' ? stem0 : x.naming === 'Date + number' ? (real ? `${S.day || 'photo'}_${(stem0.match(/\d+$/) || [stem0])[0]}` : '2026-11-09_0412') : 'Oldtown_012'; return `${stem}${x.name === 'Small' ? '_small' : ''}.${x.fmt === 'JPEG' ? 'jpg' : x.fmt === 'PNG' ? 'png' : 'tif'}`; };
    const why = real && !real.plain ? netWhy() : 'off-setting';
    const rows = {
      Size: sizeList.map(([k, px]) => ({ name: k, value: String(px), on: p.size === k, pick: () => setP({ size: k, long: px }) }))
        .concat([{ name: 'Custom', value: p.size === 'Custom' ? String(p.long) : '', on: p.size === 'Custom', pick: () => { setP({ size: 'Custom' }); set({ ctl: 'long' }); } }]),
      Format: ['JPEG', 'PNG', 'TIFF 16'].map((f) => ({ name: f, on: p.fmt === f, pick: () => setP({ fmt: f }) }))
        .concat([{ name: 'Quality', value: p.fmt === 'JPEG' ? String(p.q) : '—', on: S.ctl === 'q', pick: () => set({ ctl: 'q' }) }, { name: 'Color space', value: p.space, pick: () => keepP(S.presets.map((x) => ({ ...x, space: p.space === 'sRGB' ? 'Display P3' : 'sRGB' }))) }]),   // one space for all of an export's files: they are cut from the same pieces (app/save.js)
      Output: ['Off', 'Screen', 'Print'].map((s) => ({ name: s, on: p.sharpen === s, pick: () => setP({ sharpen: s }) }))
        .concat([{ name: 'Amount', value: p.amt, on: S.ctl === 'amt', pick: () => set({ ctl: 'amt' }) },
          ...(!real || (!real.plain && why === 'on') ? [{ name: 'Ultra 4×', value: p.ultra ? 'ON' : 'OFF', on: !!p.ultra, pick: () => keepP(S.presets.map((x) => ({ ...x, ultra: !p.ultra }))) }] : []),
          real ? { name: 'Watermark', value: 'LATER', pick: () => {} } : { name: 'Watermark', value: p.mark ? 'ON' : 'OFF', on: p.mark, pick: () => setP({ mark: !p.mark }) }]),
      Info: [{ name: 'Metadata', value: p.meta, on: S.ctl === 'meta', pick: () => set({ ctl: 'meta' }) }, { name: 'Location', value: p.gps ? 'ON' : 'OFF', on: p.gps, pick: () => setP({ gps: !p.gps }) },
        { name: 'File name', value: p.naming, on: S.ctl === 'naming', pick: () => set({ ctl: 'naming' }) }],
    };
    const defaultCtl = { Size: 'long', Format: 'q', Output: 'amt', Info: 'naming' };
    const ctl = S.ctl, labels = { long: 'Long edge', q: 'Quality', amt: 'Sharpen amount', meta: 'Metadata', naming: 'File name' };
    // the dial's window runs -5..5 over a number's whole range, or over a choice's options (it stops on each)
    const groups = Object.keys(rows), gi = groups.indexOf(S.group), isNum = ctl in nums, opts = isNum ? null : enums[ctl];
    const span = isNum ? 5 : 1.2;   // a choice steps with a short turn
    const share = isNum ? (p[ctl] - nums[ctl][0]) / (nums[ctl][1] - nums[ctl][0]) : opts.indexOf(p[ctl]) / (opts.length - 1);
    const turned = (d) => {
      const t = Math.max(0, Math.min(1, (d / span + 1) / 2));
      if (isNum) { const [lo, hi, st] = nums[ctl], v = Math.max(lo, Math.min(hi, Math.round((lo + t * (hi - lo)) / st) * st)); return v === p[ctl] ? null : { [ctl]: v, ...(ctl === 'long' ? { size: (sizeList.find((z) => z[1] === v) || ['Custom'])[0] } : {}) }; }
      const v = opts[Math.round(t * (opts.length - 1))]; return v === p[ctl] ? null : { [ctl]: v };
    };
    const start = { long: { size: 'Full', long: full }, q: { q: p.name === 'Small' ? 85 : 95 }, amt: { amt: 'Standard' }, meta: { meta: 'All' }, naming: { naming: 'Camera name' } };
    const chips = rows[S.group].map((o) => ({ name: o.name, value: o.value ?? '', on: !!o.on, pick: o.pick }));
    const W = S.working, on = P.filter((x) => x.on);
    // how long it should take: this phone's own rate for the way it will be made, times the pixels of the files on (at least the full sensor when Starfish runs)
    const outPx = on.reduce((n, x) => n + x.long * short(x), 0);
    const baseEst = real ? estimate(this.past, why === 'on', why === 'on' && on.length ? Math.max(outPx, fw * fh) : outPx) : null;
    const whole = baseEst === null ? null : baseEst * (why === 'on' && p.ultra ? 4 : 1), guess = whole === null ? null : whole * (1 - S.made);
    const run = () => {
      if (!on.length || W) return;
      if (!real && app) return;   // nothing open: nothing to save
      if (real) {
        const total = on.length * 12, began = performance.now(), stop = (this.stop = new AbortController()), count = countdown(guess);
        set({ done: false, saved: null, note: '', stopped: false, working: { k: 0, total, left: guess } });
        save(jobs(P, real.name, [fw, fh], S.day), (d) => { if (!stop.signal.aborted) this.setState({ working: { k: Math.min(total - 0.01, d * total), total, left: count(d, performance.now() - began) } }); }, { signal: stop.signal })
          .then((saved) => { photo.took.save = (performance.now() - began) / 1000; buzz('done'); this.setState({ working: null, done: true, saved }); },
            (err) => this.setState(cancelled(err) ? { working: null, done: true, stopped: true } : { working: null, done: true, note: String(err?.message || err) }))
          .finally(() => { this.past = kept(); if (this.stop === stop) this.stop = null; this.already(); });
        return;
      }
      let k = 0; const total = on.length * 12;
      const tick = () => { k++; this.setState({ working: { k, total } }); if (k < total) setTimeout(tick, 120); else setTimeout(() => this.setState({ working: null, done: true }), 300); };
      set({ done: false, working: { k: 0, total } }); setTimeout(tick, 120);
    };
    // the files just saved, for the phone's share sheet (where it takes files)
    const shares = real && S.saved ? S.saved.map((x) => new File([x.blob], x.file, { type: x.blob.type })) : [];
    // the line over the photo: before saving, how much of a stopped export is made already and the estimate; while saving, the time left
    const tell = !real || S.done ? [] : W ? (W.left == null ? [] : [`Saving · ${left(W.left)}`])
      : [S.made >= 0.01 ? `${Math.round(S.made * 100)} % of this export is already made. Save carries on from there.` : '',
        guess !== null && on.length ? `${about(guess)[0].toUpperCase()}${about(guess).slice(1)}, from this phone's past exports.` : ''].filter(Boolean);
    return {
      real: !!real, demo: seen.demo, who: real ? `${stem0} · ${real.plain ? 'JPEG' : (photo.looks().find((l) => l.id === photo.look()) || {}).label || photo.kindLine().split(' · ')[0]}${[...photo.LIVE].some((n) => photo.edited(n)) ? ' · edited' : ''}`
        : app ? [seen.fileName, seen.status].filter(Boolean).join(' · ') : 'DSCF0412 · Classic Chrome · edited',
      working: !!W, stoppable: !!W && !!real, donePct: W ? (W.k / W.total) * 100 : 0,
      cards: P.map((x, i) => ({ name: x.name, sel: String(i === S.sel), on: String(x.on), ringW: i === S.sel ? 2 : 0,
        fmt: `${x.fmt}${x.fmt === 'JPEG' ? ` ${x.q}` : ''}${x.sharpen !== 'Off' ? ` · ${x.sharpen.toLowerCase()}` : ''}`, line: x.on ? (real || !app ? facts(x) : '') : 'Off · not saved',
        ink: x.on ? '#f2efe8' : '#80848a', track: x.on ? '#e8202a' : '#3a3c3f', knob: x.on ? 18 : 2,
        pick: () => set({ sel: i, ctl: defaultCtl[S.group] }), toggle: () => keepP(S.presets.map((y, j) => (j === i ? { ...y, on: !y.on } : y))) })),
      canShare: !real || (shares.length > 0 && !!navigator.canShare?.({ files: shares })), share: () => { if (shares.length) navigator.share({ files: shares }).catch(() => {}); },
      // while it saves, Cancel gives it up: nothing is saved, and the board is ready to save again
      cancel: () => this.stop?.abort(),
      showTell: tell.length > 0, tellLines: tell,
      showDone: S.done, doneTitle: S.stopped ? 'Export cancelled' : S.note ? 'Not saved' : `Saved to Downloads${real && photo.took.save > 0 ? ` · ${Math.round(photo.took.save)} s` : ''}${real && helped.cpu ? ` · CPU made ${helped.cpu} of ${helped.parts} parts` : ''}`,
      doneLines: S.stopped ? [] : S.note ? [S.note] : S.saved ? S.saved.map((x) => `${x.file} · ${x.width} × ${x.height} · ${mb(x.bytes / 1e6)}`) : on.map((x) => `${fileName(x)} · ${facts(x)}`),
      dialLabel: `${p.name} · ${labels[ctl]}`, unit: isNum ? nums[ctl][3] : '', dialValue: (share * 2 - 1) * span, dialSpan: span, dialText: String(p[ctl]),
      dialTurn: (d) => { const patch = turned(d); if (patch) setP(patch); }, dialReset: () => setP(start[ctl]),
      faces: groups.map((g) => ({ label: g, count: 0 })), faceAt: gi, pickFace: (i) => set({ group: groups[i], ctl: defaultCtl[groups[i]] }),
      chips, rowAria: `${S.group} options`, dialLeft: true,
      saveLabel: W ? `SAVING · ${Math.round((W.k / W.total) * 100)}%` : on.length === 2 ? 'SAVE BOTH' : on.length ? `SAVE ${on[0].name.toUpperCase()}` : 'NOTHING ON', save: run, saveBg: on.length && !W ? '#2468d8' : '#3a3c3f',
    };
  }
}

// The board's markup, registered from here (until wave 0 it was index.html's <template data-dc="ExportPlate">): dc.js `register`.
register('ExportPlate', `
<div style="width: 412px; height: 915px; box-sizing: border-box; position: relative; color: #eceff4; font-family: var(--ed-font); overflow: hidden">

  <header style="position: absolute; top: 0; left: 0; right: 0; height: 52px; display: flex; align-items: center; gap: 6px; padding: 0 12px 0 8px; z-index: 2">
    <button aria-label="Back to the editor" style="width: 44px; height: 44px; display: flex; align-items: center; justify-content: center"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#eceff4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div style="flex: 1; min-width: 0"><div style="font-size: 14px; font-weight: 600">Export</div><div style="font-size: 11px; color: #a6b0bc">{{who}}</div></div>
    <sc-if value="{{stoppable}}"><button class="hit" on-click="{{cancel}}" aria-label="Cancel the export" style="height: 32px; padding: 0 13px; border-radius: 16px; background: rgba(255,255,255,0.14); color: #fff; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; white-space: nowrap">CANCEL</button></sc-if>
    <button on-click="{{save}}" style="height: 32px; padding: 0 13px; border-radius: 16px; background: {{saveBg}}; color: #fff; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; white-space: nowrap; font-variant-numeric: tabular-nums">{{saveLabel}}</button>
  </header>

  <div style="position: absolute; top: 52px; left: 0; width: 412px; height: calc(603px - var(--cut))">
    <sc-if value="{{real}}"><div data-keep="photo" data-zoom="low" style="position: absolute; inset: 0; overflow: hidden; touch-action: none"></div></sc-if>
    <sc-if value="{{demo}}"><img src="/lab/editor/assets/sample.jpg" alt="The edited photo" style="position: absolute; left: 20px; top: 50%; width: 372px; transform: translateY(-50%); filter: contrast(1.12) saturate(0.85) sepia(0.08)"></sc-if>
  </div>

  <sc-if value="{{showDone}}" hint-placeholder-val="{{false}}">
    <div class="glass" role="status" style="position: absolute; left: 12px; right: 12px; top: 64px; padding: 12px 14px; box-sizing: border-box; border-radius: 16px; z-index: 3">
      <div style="font-size: 13px; font-weight: 600; margin-bottom: 4px">{{doneTitle}}</div>
      <sc-for list="{{doneLines}}" as="d" hint-placeholder-count="2"><div style="font-size: 11px; color: #c9d0d8; font-variant-numeric: tabular-nums">{{d}}</div></sc-for>
      <div style="display: flex; gap: 8px; margin-top: 10px">
        <sc-if value="{{canShare}}"><button on-click="{{share}}" style="height: 32px; padding: 0 14px; border-radius: 16px; background: rgba(255,255,255,0.14); font-size: 12px">Share…</button></sc-if>
        <sc-if value="{{demo}}"><button style="height: 32px; padding: 0 14px; border-radius: 16px; background: rgba(255,255,255,0.14); font-size: 12px">Open Downloads</button></sc-if>
      </div>
    </div>
  </sc-if>
  <sc-if value="{{showTell}}" hint-placeholder-val="{{false}}">
    <div class="glass" aria-live="polite" data-tell="export" style="position: absolute; left: 12px; right: 12px; top: 64px; padding: 10px 12px 10px 14px; box-sizing: border-box; border-radius: 16px; z-index: 3; display: flex; align-items: center; gap: 10px">
      <div style="flex: 1; min-width: 0"><sc-for list="{{tellLines}}" as="t" hint-placeholder-count="1"><div style="font-size: 11.5px; line-height: 1.4; color: #c9d0d8; font-variant-numeric: tabular-nums">{{t}}</div></sc-for></div>
    </div>
  </sc-if>

  <div class="plate" style="position: absolute; left: 0; top: calc(659px - var(--cut)); width: 412px; height: 340px; background: #232525 url(/lab/editor/assets/plate.webp) 0 0 / 412px 340px no-repeat; box-shadow: 0 -10px 24px rgba(0,0,0,0.7)">
    <dc-import name="Barrel" faces="{{faces}}" at="{{faceAt}}" onpick="{{pickFace}}" hint-size="1px,1px"></dc-import>
    <sc-if value="{{working}}" hint-placeholder-val="{{false}}"><span aria-hidden="true" style="position: absolute; left: 0; top: 0; height: 2px; width: {{donePct}}%; background: #e8202a; box-shadow: 0 0 8px rgba(232,32,42,0.6); transition: width 200ms linear"></span></sc-if>
    <div style="position: absolute; left: 12px; right: 12px; top: 6px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
      <sc-for list="{{cards}}" as="c" hint-placeholder-count="2">
        <div style="position: relative; height: 46px; border-radius: 10px; background: linear-gradient(180deg, rgba(8,9,10,0.55), rgba(8,9,10,0.32)); box-shadow: inset 0 0 0 {{c.ringW}}px #e8202a, inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 2px 6px rgba(0,0,0,0.55)">
          <button on-click="{{c.pick}}" aria-pressed="{{c.sel}}" aria-label="Edit the {{c.name}} export" style="position: absolute; inset: 0; padding: 0 52px 0 11px; box-sizing: border-box; text-align: left; display: flex; flex-direction: column; justify-content: center; gap: 3px">
            <span style="font-size: 11.5px; font-weight: 600; color: {{c.ink}}; white-space: nowrap">{{c.name}} <span style="font-weight: 400; color: #a6b0bc">· {{c.fmt}}</span></span>
            <span style="font-size: 10px; color: #a6b0bc; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{c.line}}</span>
          </button>
          <button on-click="{{c.toggle}}" role="switch" aria-checked="{{c.on}}" aria-label="Include the {{c.name}} export" class="hit" style="--hit: -11px -3px; position: absolute; right: 8px; top: 12px; width: 38px; height: 22px; border-radius: 11px; background: {{c.track}}; box-shadow: inset 0 1px 2px rgba(0,0,0,0.5)">
            <span style="position: absolute; top: 2px; left: {{c.knob}}px; width: 18px; height: 18px; border-radius: 50%; background: #f2efe8; box-shadow: 0 1px 3px rgba(0,0,0,0.5); transition: left 180ms ease"></span>
          </button>
        </div>
      </sc-for>
    </div>
    <div style="position: absolute; left: 0; top: 56px">
      <dc-import name="DialPlate" label="{{dialLabel}}" unit="{{unit}}" value="{{dialValue}}" text="{{dialText}}" onturn="{{dialTurn}}" on-reset="{{dialReset}}" left="{{dialLeft}}" span="{{dialSpan}}" hint-size="412px,144px"></dc-import>
    </div>
    <div style="position: absolute; left: 10px; top: 204px"><dc-import name="Row" chips="{{chips}}" label="{{rowAria}}" hint-size="316px,48px"></dc-import></div>
  </div>
</div>
`);
