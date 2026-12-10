// @ts-check
// The self-test's plan and its memory (docs/engineering/TRUTH.md, "The phone as the instrument"). A run is a list of
// stages, each in a page of its own (the page reloads between them, so each starts with a graphics chip nothing else
// holds, and with its own switches set before the engine loads). What is done so far is kept in localStorage, so a
// stage that kills the page (the very thing looked for) is known by the next load: it is marked `died`, and the run
// goes on with the stage after it. Nothing here touches the engine; tests/selftest-plan.test.mjs runs it in Node.

export const KEY = 'th.selftest.run', V = 2;

/** @typedef {{ key: string, kind: 'editor' | 'engine' | 'shaders', title: string, flip?: Record<string, unknown>, most: number } & Record<string, any>} Stage
 * @typedef {{ v: number, id: string, mode: 'full' | 'quick', at: number, plan: Stage[], i: number, running: string, began: number, results: Record<string, any>, crops: { file: string, what: string }[], loads: number }} Run */

/** The stages of a run. `f16`: the chip has half floats (then the full-float network is set beside it).
 * The editor's stages come first, the surest first: the photo as the owner opens it (its copy kept), then as if for the
 * first time, then with each thing under suspicion for the resets of 2026-12 put back or taken away, one a stage.
 * @param {'full' | 'quick'} mode @param {boolean} f16 @returns {Stage[]} */
export function planFor(mode, f16) {
  const fresh = { noKept: true, noBlocks: true };
  if (mode === 'quick') return [
    { key: 'editor-kept', kind: 'editor', title: 'The editor: the photo opened, 100 %', flip: {}, script: 'short', most: 150_000 },
    { key: 'engine-auto', kind: 'engine', title: 'The engine: the network, squares, a few export pieces', flip: { noBlocks: true }, places: 1, exportMs: 45_000, exportCount: 4, ref: true, most: 420_000 },
  ];
  return /** @type {Stage[]} */ ([
    { key: 'editor-kept', kind: 'editor', title: 'The editor as you use it: opened, 100 %, a pan, a control dragged', flip: {}, script: 'full', warmWait: 6000, exportMs: 40_000, most: 300_000 },
    { key: 'editor-fresh', kind: 'editor', title: 'The editor, the photo as if for the first time', flip: { ...fresh }, script: 'full', warmWait: 6000, linger: 8000, most: 300_000 },
    { key: 'editor-fresh-nowarm', kind: 'editor', title: 'First time, without the warm-up', flip: { ...fresh, warm: false }, script: 'short', linger: 6000, most: 240_000 },
    { key: 'editor-fresh-hardcaps', kind: 'editor', title: 'First time, memory parts not lending', flip: { ...fresh, lend: false }, script: 'short', warmWait: 6000, linger: 6000, most: 240_000 },
    { key: 'editor-fresh-oldbackdrop', kind: 'editor', title: 'First time, the backdrop copied the old way', flip: { ...fresh, backdrop: 'canvas' }, script: 'full', warmWait: 6000, linger: 8000, most: 300_000 },
    { key: 'engine-auto', kind: 'engine', title: 'The engine: the shipped network, squares, export pieces, Ultra', flip: { noBlocks: true }, places: 3, exportMs: 110_000, ultra: true, ref: true, most: 600_000 },
    ...(f16 ? [{ key: 'engine-f32', kind: 'engine', title: 'The same network with full floats', flip: { noBlocks: true, f32: true }, places: 0, exportMs: 40_000, exportCount: 3, most: 300_000 }] : []),
    { key: 'engine-v3', kind: 'engine', title: 'X-Trans V3 in its place', flip: { noBlocks: true, net: 'v3' }, places: 1, exportMs: 40_000, exportCount: 3, most: 360_000 },
    { key: 'engine-starfish', kind: 'engine', title: 'Starfish in its place', flip: { noBlocks: true, net: 'starfish' }, places: 1, exportMs: 40_000, exportCount: 3, most: 360_000 },
    { key: 'shaders', kind: 'shaders', title: 'Every network compiled and timed on a made-up block', flip: {}, budgetMs: 150_000, most: 300_000 },
  ]);
}

/** @param {{ getItem: (k: string) => string | null }} [st] @returns {Run | null} */
export function load(st = localStorage) { try { const r = JSON.parse(st.getItem(KEY) || 'null'); return r && r.v === V && Array.isArray(r.plan) ? r : null; } catch { return null; } }
/** @param {Run | null} run @param {{ setItem: (k: string, v: string) => void, removeItem: (k: string) => void }} [st] */
export function save(run, st = localStorage) { try { if (run) st.setItem(KEY, JSON.stringify(run)); else st.removeItem(KEY); } catch { /* a private window: one page, no resuming */ } }
/** A new run. @param {string} id @param {'full' | 'quick'} mode @param {boolean} f16 @param {number} [now] @returns {Run} */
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

/** The run judged: what failed, in plain words (empty: a pass), and what stands out for whoever tunes the editor.
 * @param {Run} run @returns {{ verdict: 'pass' | 'fail', failed: string[], notes: string[] }} */
export function judge(run) {
  const failed = /** @type {string[]} */ ([]), notes = /** @type {string[]} */ ([]), R = run.results;
  for (const s of run.plan) {
    const r = R[s.key];
    if (!r) { failed.push(`${s.key}: not run`); continue; }
    if (r.died) { failed.push(`${s.key}: the page died ${r.afterS} s in`); continue; }
    if (r.err) failed.push(`${s.key}: ${r.err}`);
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
