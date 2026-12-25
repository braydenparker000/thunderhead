// @ts-check
// The self-test's plan and its memory (docs/engineering/TRUTH.md, "The phone as the instrument"). A run is a list of
// stages, each in a page of its own (the page reloads between them, so each starts with a graphics chip nothing else
// holds, and with its own switches set before the engine loads). What is done so far is kept in localStorage, so a
// stage that kills the page (the very thing looked for) is known by the next load: it is marked `died`, and the run
// goes on with the stage after it. Nothing here touches the engine; tests/selftest-plan.test.mjs runs it in Node.

export const KEY = 'th.selftest.run', V = 2;

/** @typedef {{ key: string, kind: 'editor' | 'engine' | 'shaders' | 'speed', title: string, flip?: Record<string, unknown>, most: number } & Record<string, any>} Stage
 * @typedef {{ v: number, id: string, mode: 'full' | 'quick' | 'speed' | 'file', at: number, plan: Stage[], i: number, running: string, began: number, results: Record<string, any>, crops: { file: string, what: string }[], loads: number }} Run */

/** The stages of a run. `f16`: the chip has half floats (then the full-float network is set beside it).
 * The editor's stages come first, the surest first: the photo as the owner opens it (its copy kept), then as if for the
 * first time, then with each thing under suspicion for the resets of 2026-12 put back or taken away, one a stage.
 * `speed` asks for no photo: what networks cost on this chip (speed.js), the surest first; what `speed-ways` finds quickest
 * is handed to `speed-designs`. @param {'full' | 'quick' | 'speed'} mode @param {boolean} f16 @returns {Stage[]} */
export function planFor(mode, f16) {
  if (mode === 'speed') return [
    { key: 'speed-anvil', kind: 'speed', part: 'anvil', title: 'The shipped network, layer by layer, then over and over for a minute', soakMs: 60_000, budgetMs: 150_000, most: 270_000 },
    { key: 'speed-super', kind: 'speed', part: 'super', title: 'Supercell, untrained, as Photos would run it', budgetMs: 90_000, most: 200_000 },
    { key: 'speed-ways', kind: 'speed', part: 'ways', title: 'One layer made many ways', budgetMs: 180_000, most: 330_000 },
    { key: 'speed-designs', kind: 'speed', part: 'designs', title: 'Untrained networks, shape by shape', budgetMs: 180_000, most: 330_000 },
  ];
  const fresh = { noKept: true, noBlocks: true };
  if (mode === 'quick') return [
    { key: 'editor-kept', kind: 'editor', title: 'The editor: the photo opened, 100 %', flip: {}, script: 'short', most: 150_000 },
    { key: 'engine-auto', kind: 'engine', title: 'The engine: the network, squares, a few export pieces', flip: { noBlocks: true }, places: 1, exportMs: 45_000, exportCount: 4, ref: true, most: 420_000 },
  ];
  return /** @type {Stage[]} */ ([
    { key: 'editor-kept', kind: 'editor', title: 'The editor as you use it: opened, 100 %, a pan, a control dragged', flip: {}, script: 'full', warmWait: 6000, exportMs: 40_000, most: 300_000 },
    { key: 'editor-fresh', kind: 'editor', title: 'The editor, the photo as if for the first time', flip: { ...fresh }, script: 'full', warmWait: 6000, linger: 8000, most: 300_000 },
    { key: 'editor-fresh-nowarm', kind: 'editor', title: 'First time, without the warm-up', flip: { ...fresh, warm: false }, script: 'short', linger: 6000, most: 240_000 },
    { key: 'editor-fresh-oldbackdrop', kind: 'editor', title: 'First time, the backdrop copied the old way', flip: { ...fresh, backdrop: 'canvas' }, script: 'full', warmWait: 6000, linger: 8000, most: 300_000 },
    { key: 'engine-auto', kind: 'engine', title: 'The engine: the shipped network, squares, export pieces, Ultra', flip: { noBlocks: true }, places: 3, exportMs: 110_000, ultra: true, ref: true, most: 600_000 },
    ...(f16 ? [{ key: 'engine-f32', kind: 'engine', title: 'The same network with full floats', flip: { noBlocks: true, f32: true }, places: 0, exportMs: 40_000, exportCount: 3, most: 300_000 }] : []),
    { key: 'shaders', kind: 'shaders', title: 'Every network compiled and timed on a made-up block', flip: {}, budgetMs: 150_000, most: 300_000 },
  ]);
}

/** @param {{ getItem: (k: string) => string | null }} [st] @returns {Run | null} */
export function load(st = localStorage) { try { const r = JSON.parse(st.getItem(KEY) || 'null'); return r && r.v === V && Array.isArray(r.plan) ? r : null; } catch { return null; } }
/** @param {Run | null} run @param {{ setItem: (k: string, v: string) => void, removeItem: (k: string) => void }} [st] */
export function save(run, st = localStorage) { try { if (run) st.setItem(KEY, JSON.stringify(run)); else st.removeItem(KEY); } catch { /* a private window: one page, no resuming */ } }
/** A new run. @param {string} id @param {'full' | 'quick' | 'speed'} mode @param {boolean} f16 @param {number} [now] @returns {Run} */
export const begin = (id, mode, f16, now = Date.now()) => ({ v: V, id, mode, at: now, plan: planFor(mode, f16), i: 0, running: '', began: 0, results: {}, crops: [], loads: 0 });
/** Whether stages are left. @param {Run | null} run */
export const going = (run) => !!run && run.i < run.plan.length;
/** At a page's load: a stage that was running when the page went is marked as having killed it, and the run moves on
 * (a stage is never tried twice). Gives whether one died. @param {Run} run @param {number} [now] */
export function recover(run, now = Date.now()) {
  run.loads++;
  if (!run.running) return false;
  run.results[run.running] = { ...(run.results[run.running] || {}), died: 1, afterS: Math.round((now - run.began) / 1000) };
  run.running = ''; run.i++;
  return true;
}
/** A stage begins (kept before anything is asked of the chip). @param {Run} run @param {number} [now] */
export function start(run, now = Date.now()) { run.running = run.plan[run.i].key; run.began = now; return run.plan[run.i]; }
/** A stage ended with `result`. @param {Run} run @param {any} result @param {number} [now] */
export function finish(run, result, now = Date.now()) { run.results[run.running || run.plan[run.i].key] = { ...result, stageS: Math.round((now - run.began) / 1000) }; run.running = ''; run.i++; }

/** The ways of a layer (ways.js) in plain words. @type {Record<string, string>} */
export const WAYS = { now: 'as shipped', f23: 'small tiles', f43: 'large tiles', flat: 'no tiles', pw: 'one pixel at a time', dw: 'each channel by itself', best: 'each layer its quickest way' };

/** A speed stage in plain words. What was measured before a page died, or the time was up, counts too (selftest.js keeps it row by row).
 * @param {Stage} s @param {Record<string, any>} r @param {string[]} failed @param {string[]} notes */
function judgeSpeed(s, r, failed, notes) {
  const tell = (/** @type {string} */ line) => notes.push(`${s.key}: ${line}`), many = (/** @type {number} */ n, /** @type {string} */ what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const share = (/** @type {number} */ v) => `${Math.round(v * 100)} %`, rows = /** @type {any[]} */ (r.ways || r.designs || r.supers || []), bad = rows.filter((x) => x.err);
  const lost = (r.lost || []).length, ms = (/** @type {number} */ v) => `${v >= 10 ? Math.round(v) : +v.toFixed(2)} ms`;
  if (lost) failed.push(`${s.key}: the graphics chip reset ${many(lost, 'time')}`);
  for (const x of bad.slice(0, 4)) failed.push(`${s.key}: ${x.name || `${x.c} channels at ${x.s} px`}, ${WAYS[x.way] || 'whole windows'}: ${x.err}`);
  if (bad.length > 4) failed.push(`${s.key}: ${bad.length - 4} more did not run`);
  if (r.faults?.length) failed.push(`${s.key}: the graphics chip said ${many(r.faults.length, 'error')} (${r.faults[0].err})`);
  if (r.windowMs) {
    const first = r.firstMs || r.windowMs, slower = r.lastMs / first - 1;
    tell(`the shipped network takes ${first} ms a window at first${r.lastMs ? `, ${r.lastMs} ms after ${r.soakS} s without a rest (${slower >= 0.02 ? `${share(slower)} slower` : 'no slower'})` : ''}`);
  }
  if (r.layers?.length) {
    const by = /** @type {Record<string, number>} */ ({});
    for (const [name, t] of r.layers) by[name] = (by[name] || 0) + t;
    tell(`most of its time: ${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, t]) => `${name} ${ms(t)}`).join(', ')}`);
  }
  if (r.peak?.gmacs) tell(`the chip does at most ${Math.round(r.peak.gmacs)} thousand million multiply-adds a second and reads ${r.peak.buf?.[2]} GB a second (${r.peak.tex?.[2]} from a texture)`);
  if (r.ways) {
    const cells = new Map(), ways = ['now', 'f23', 'f43', 'flat'], good = rows.filter((x) => ways.includes(x.way) && !x.err && !x.wrong && x.ms > 0);
    for (const x of good) { const cell = `${x.c} channels at ${x.s} px`; cells.set(cell, [...(cells.get(cell) || []), x]); }
    for (const [cell, tried] of cells) {
      const last = tried.filter((/** @type {any} */ x) => x.last), all = last.length ? last : tried;   // (each way as it is best cut, one after the other, when it came to that)
      const q = all.reduce((/** @type {any} */ a, /** @type {any} */ b) => (b.ms < a.ms ? b : a)), now = all.find((/** @type {any} */ x) => x.way === 'now');
      if (all.length > 1) tell(q.way === 'now' ? `${cell}: nothing beat the shipped way (${ms(q.ms)})` : `${cell}: quickest with ${WAYS[q.way]}, ${ms(q.ms)}${now ? ` against ${ms(now.ms)} as shipped (${(now.ms / q.ms).toFixed(1)} times as quick)` : ''}`);
    }
    const b = r.best;
    if (b && cells.size) {
      const cut = good.filter((x) => x.last && x.way === b.way && b.rows?.[b.way]?.some((/** @type {number[]} */ a) => a[0] === x.s && a[1] === x.c));
      tell(`best made ${b.N * 4} outputs at once, the weights in a ${b.tex ? 'texture' : 'buffer'}${b.bake ? ', the counts written in' : ''}${cut.length ? `, ${WAYS[b.way]} ${cut.map((x) => `${x.rows} rows at a time at ${x.s} px`).join(', ')}` : ''}`);
    }
    const big = rows.filter((x) => x.way === 'f43' && Number.isFinite(x.off)).map((x) => x.off);
    if (big.length) tell(`large tiles are off by at most ${(Math.max(...big) * 100).toFixed(2)} % of what a layer gives`);
    const wrong = rows.filter((x) => x.wrong);
    if (wrong.length) tell(`${many(wrong.length, 'way')} not exact enough to use (${[...new Set(wrong.map((x) => `${WAYS[x.way]} at ${x.s} px`))].slice(0, 4).join('; ')})`);
  }
  if (r.designs) {
    // (each part of the shipped network's time is by what that took at the same moment: speed.js, shapes.js `shares`)
    const time = (/** @type {any} */ x) => x.full ?? x.ms, by = (/** @type {any} */ x) => `${x.way === 'best' ? '' : 'with '}${WAYS[x.way]}`, head = r.head ? 'with its head' : 'its head left out';
    const good = rows.filter((x) => x.ms > 0), yard = good.filter((x) => x.way === 'now').map(time);
    if (yard.length) tell(`the shipped network, ${head}: ${ms(yard[0])}${yard.length > 1 ? ` at first, ${ms(yard[yard.length - 1])} at the end` : ''}`);
    for (const name of new Set(good.filter((x) => x.way !== 'now').map((x) => x.name))) {
      const mine = good.filter((x) => x.name === name && x.way !== 'now').sort((a, b) => (a.share ?? a.ms) - (b.share ?? b.ms));
      tell(`${name === 'anvil' ? 'the shipped shape' : `shape ${name}`}, ${head}: ${mine.map((x, i) => (x.share ? `${share(x.share)} ${i ? '' : "of the shipped network's time "}${by(x)} (${ms(time(x))})` : `${ms(time(x))} ${by(x)}`)).join(', ')}`);
    }
  }
  if (r.supers) {
    const mean = (/** @type {number[]} */ a) => a.reduce((t, v) => t + v, 0) / a.length, good = rows.filter((x) => x.ms > 0), yard = good.filter((x) => x.name === 'anvil');
    if (yard.length) tell(`the shipped network's window: ${ms(yard[0].ms)}${yard.length > 1 ? ` at first, ${ms(yard[yard.length - 1].ms)} at the end` : ''}`);
    for (const name of new Set(good.filter((x) => x.name !== 'anvil').map((x) => x.name))) {
      const mine = good.filter((x) => x.name === name), had = mine.filter((x) => x.share), took = ms(mean(mine.map((x) => x.ms)));
      tell(`Supercell, the ${name} shape: ${had.length ? `${share(mean(had.map((x) => x.share)))} of the shipped network's time (${took} a window)` : `${took} a window`}`);
    }
  }
  if (r.drift > 1.05 || r.drift < 0.95) tell(`the chip was ${share(Math.abs(r.drift - 1))} ${r.drift > 1 ? 'slower' : 'quicker'} at the end than at the start`);
  if (r.cut) tell('out of time before everything was tried');
  if (r.hidden) tell('the page was not in front all the while, so its times say little');
  if (r.timed === 'clock') tell('timed by the page\'s clock: this browser does not tell the chip\'s own');
}

/** The run judged: what failed, in plain words (empty: a pass), and what stands out for whoever tunes the editor.
 * @param {Run} run @returns {{ verdict: 'pass' | 'fail', failed: string[], notes: string[] }} */
export function judge(run) {
  const failed = /** @type {string[]} */ ([]), notes = /** @type {string[]} */ ([]), R = run.results;
  for (const s of run.plan) {
    const r = R[s.key];
    if (!r) { failed.push(`${s.key}: not run`); continue; }
    if (r.died) failed.push(`${s.key}: the page died ${r.afterS} s in`);
    if (r.err) failed.push(`${s.key}: ${r.err}`);
    if (s.kind === 'speed') { judgeSpeed(s, r, failed, notes); continue; }
    if (r.died) continue;
    const lost = (r.losses || r.lost || []).length;
    if (s.kind === 'editor') {
      const shipped = s.key === 'editor-kept' || s.key === 'editor-fresh';
      if (lost) (shipped ? failed : notes).push(`${s.key}: the graphics chip reset ${lost} time${lost === 1 ? '' : 's'}`);
      if (r.pipeline && r.pipeline !== 'graph') failed.push(`${s.key}: drawn the ${r.pipeline} way (${r.fallback || 'no reason said'})`);
      for (const [name, st] of Object.entries(r.steps || {})) if (!(/** @type {any} */ (st).ok)) (shipped ? failed : notes).push(`${s.key}: ${name} did not settle in ${Math.round(/** @type {any} */ (st).ms / 1000)} s`);
      if (r.model?.fell) failed.push(`${s.key}: ${r.model.shipped} did not run; ${r.model.ran} did (${r.model.why || 'no reason said'})`);
      const said = [['open', 'opened in'], ['fit', 'the fitted picture settled in'], ['zoom', '100 % in'], ['pan1', 'a pan in'], ['drag100', 'a drag at 100 % settled in'], ['dragfit', 'a drag fitted settled in']].map(([k, w]) => (r.steps?.[k]?.ok ? `${w} ${((r.steps[k].settled ?? r.steps[k].ms) / 1000).toFixed(1)} s` : '')).filter(Boolean);
      if (said.length) notes.push(`${s.key}: ${said.join(', ')}`);
      const dr = r.steps?.drag100 || r.steps?.dragfit;
      if (dr?.frames) notes.push(`${s.key}: while dragging, a frame every ${dr.gap50} ms (worst ${dr.gapWorst} ms)`);
      // a control dragged at 100 %: the pictures drawn a second, and the same drag with every picture made the long way
      const rate = (/** @type {any} */ d) => (d?.nodes?.output?.[0] && d.sched?.ms ? d.nodes.output[0] / (d.sched.ms / 1000) : 0), d1 = r.steps?.drag100, d0 = r.steps?.drag100long;
      if (rate(d1)) notes.push(`${s.key}: a control dragged at 100 % drew ${rate(d1).toFixed(1)} pictures a second${rate(d0) ? `; made the long way ${rate(d0).toFixed(1)}` : ''} (${d1.sched.granted} submissions, ${d1.sched.waitMs} ms behind the chip, ${d1.sched.yieldMs} ms given to the page)`);
      if (r.steps?.export?.made) notes.push(`${s.key}: an export piece with the editor showing ${r.steps.export.meanMs} ms (first ${r.steps.export.firstMs} ms)`);
      // the editor's own times (app/timings.js): the first fitted picture, and Starfish at 100 % (its first part, then all of the view)
      const T = /** @type {any[]} */ (r.timings || []), sec = (/** @type {number} */ ms) => (ms / 1000).toFixed(1);
      const pre = T.find((t) => t.kind === 'settle' && t.stage === 'preview'), f1 = T.find((t) => t.kind === 'fine' && t.first), fAll = T.find((t) => t.kind === 'fine' && !t.first);
      if (pre || f1) notes.push(`${s.key}: ${[pre ? `the first fitted picture ${sec(pre.ms)} s after it was asked` : '', f1 ? `Starfish's first part ${sec(f1.ms)} s after the zoom${fAll ? `, all of the view ${sec(fAll.ms)} s` : ''}` : ''].filter(Boolean).join('; ')}`);
      const slow = r.shaders?.slow?.[0];
      if (slow && slow.ms >= 1000) notes.push(`${s.key}: the slowest program to compile, ${slow.entry || 'unnamed'} (${slow.kb} kB), took ${sec(slow.ms)} s, asked ${sec(slow.at)} s in`);
      // a device ended that no fault told of (the browser's own doing): every program is then compiled again on the next one
      const gone = r.shaders?.ended || [];
      if (gone.length) notes.push(`${s.key}: ${r.shaders.devices} graphics devices were made; one ended ${sec(gone[0].at)} s in (${gone[0].why || 'no reason said'})${gone.length > 1 ? `, ${gone.length} in all` : ''}`);
    } else if (s.kind === 'engine') {
      if (lost) failed.push(`${s.key}: the graphics chip reset ${lost} time${lost === 1 ? '' : 's'}`);
      if (r.openErr) failed.push(`${s.key}: the photo did not open (${r.openErr})`);
      if (s.key === 'engine-auto' && r.model?.fell) failed.push(`the shipped network ${r.model.shipped} did not run here; ${r.model.ran} did (${r.model.why || 'no reason said'})`);
      if (r.first && r.first.tier !== 'best') failed.push(`${s.key}: the network did not make the first square (${r.first.why || r.first.tier})`);
      if (r.shaders?.errors?.length) failed.push(`${s.key}: ${r.shaders.errors.length} shader${r.shaders.errors.length === 1 ? '' : 's'} did not compile (${r.shaders.errors[0]})`);
      for (const p of r.places || []) for (const k of ['classic', 'starfish']) if (p[k] && !p[k].pass) failed.push(`${s.key}: place ${p.place + 1} ${k}: ${p[k].why}`);
      for (const [way, m] of /** @type {[string, any][]} */ ([['column', r.seam?.cols], ['row', r.seam?.rows]])) {
        if (!m || !(m.over > 2.5)) continue;
        const near = m.grid == null ? null : Math.min(m.grid, 960 - m.grid) <= 24;   // (on the network's 960 px grid, give or take the lens pass)
        notes.push(`${s.key}: a line ${m.over.toFixed(1)} times the picture's own detail at ${way} ${m.at}${near == null ? '' : near ? ', on the network\'s block grid: a block border that shows' : ', off the block grid: the picture\'s own edge, most likely'}`);
      }
      if (r.export?.made) notes.push(`${s.key}: an export piece ${r.export.meanMs} ms (first ${r.export.firstMs} ms): the whole photo about ${r.export.wholeS} s`);
      if (r.exportAgainNet) notes.push(`${s.key}: an export piece asked again ran the network ${r.exportAgainNet} more time${r.exportAgainNet === 1 ? '' : 's'} (its blocks were not kept)`);
    } else if (s.kind === 'shaders') {
      for (const n of r.nets || []) {
        if (n.err) notes.push(`shaders: ${n.asked} ${n.kind}: ${n.err}`);
        else if (n.asked !== 'shipped' ? false : n.fell?.length) notes.push(`shaders: the shipped network fell back with ${n.kind} (${n.fell[0]})`);
        if (n.errors?.length) failed.push(`shaders: ${n.asked} ${n.kind}: ${n.errors[0]}`);
        if (!n.err && n.blockBest != null) notes.push(`shaders: ${n.asked} ${n.kind}: ${n.ran} compiled in ${n.compileMs} ms, a 960 px block in ${n.blockBest} ms`);
      }
    }
  }
  return { verdict: failed.length ? 'fail' : 'pass', failed, notes };
}
