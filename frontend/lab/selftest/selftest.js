// @ts-check
// The Photos self-test (docs/engineering/TRUTH.md): the phone as the instrument. One run measures, on this phone's own
// graphics chip, everything the editor's tuning needs, so it is run once: the real editor framed and driven as a hand
// would (inside.js: opened from its kept copy, opened as if for the first time, and again with each thing suspected of
// resetting the chip switched, one a stage), then the engine's own numbers a network at a time (stages.js: the shipped
// network, the same with full floats, X-Trans V3, Starfish: squares, a search for block borders, export pieces, Ultra),
// then every network compiled and timed with no photo. Each stage runs in a page of its own and what is done is kept
// (plan.js), so a stage that kills the page is itself a finding: load the page again and the run goes on after it.
// The speed test (speed.js) is a run of its own with no photo at all: what networks cost on this chip, before one is trained.
// Nothing leaves the phone until the owner presses Send and says yes (send.js); what is sent can be deleted at once.
import * as P from './plan.js';
import { deviceStage, engineStage, shaderStage, watchGpu } from './stages.js';
import { pngOf, send, unsend } from './send.js';
import { BUILD } from '/lab/engine/build.js';

const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));
const say = (/** @type {string} */ s) => { $('#status').textContent = s; };
const show = (/** @type {string} */ sel, /** @type {boolean} */ on) => { $(sel).hidden = !on; };
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const gpu = watchGpu();
let run = P.load(), used = false, stopped = false, report = /** @type {any} */ (null), store = /** @type {any} */ (null);

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('selftest', { create: true });
/** The squares a stage made, kept as PNGs in this phone's private files until the run ends (the page reloads between stages). @param {{ name: string, im: ImageData }[]} crops */
async function keepCrops(crops) {
  if (!run) return;
  for (const c of crops) {
    try {
      const file = `c${String(run.crops.length + 1).padStart(2, '0')}.png`, w = await (await (await dir()).getFileHandle(file, { create: true })).createWritable();
      await w.write(await pngOf(c.im)); await w.close(); run.crops.push({ file, what: c.name });
    } catch { /* no room: the numbers stand without it */ }
  }
}
const clearKept = async () => { try { await (await navigator.storage.getDirectory()).removeEntry('selftest', { recursive: true }); } catch { /* none */ } };
/** The twelve squares that say most, in that order (the Worker takes twelve a report). @param {{ file: string, what: string }[]} all */
function pick(all) {
  const order = [/^auto-centre$/, /^v3-centre$/, /^starfish-centre$/, /^f32-centre$/, /^v3-minus/, /^starfish-minus/, /^f32-minus/, /^auto-p0-starfish-zoom$/, /^auto-p0-starfish-export$/, /^auto-p0-classic-zoom$/, /^auto-p1-starfish-zoom$/, /^auto-p2-starfish-zoom$/];
  const out = /** @type {typeof all} */ ([]);
  for (const re of order) { const c = all.find((x) => re.test(x.what) && !out.includes(x)); if (c) out.push(c); }
  for (const c of all) if (out.length < 12 && !out.includes(c)) out.push(c);
  return out.slice(0, 12);
}

/** The real editor in a frame, driven from inside (inside.js), until it answers or `most` ms go by. @param {P.Stage} st */
function editorStage(st) {
  return new Promise((resolve) => {
    sessionStorage.setItem('th.selftest.flip', JSON.stringify(st.flip || {}));
    sessionStorage.setItem('th.selftest.inside', JSON.stringify({ key: st.key, script: st.script, warmWait: st.warmWait || 0, linger: st.linger || 0, exportMs: st.exportMs || 0, flip: st.flip || {} }));
    const f = document.createElement('iframe'); f.name = 'th-selftest'; f.className = 'editor'; f.title = 'The editor, under test'; f.src = `/photos/?open=${encodeURIComponent(/** @type {P.Run} */ (run).id)}`;
    let last = 'loading';
    const done = (/** @type {any} */ result) => { clearTimeout(t); removeEventListener('message', heard); f.remove(); document.body.classList.remove('framing'); sessionStorage.removeItem('th.selftest.flip'); sessionStorage.removeItem('th.selftest.inside'); resolve({ out: { flip: st.flip || {}, ...result }, crops: [] }); };
    const heard = (/** @type {MessageEvent} */ e) => {
      if (e.origin !== location.origin || e.data?.th !== 'selftest' || e.data.key !== st.key) return;
      if (e.data.step === 'done') done(e.data.result); else { last = String(e.data.step); say(`${st.title}: ${last}`); }
    };
    const t = setTimeout(() => done({ err: `the editor did not answer in ${Math.round(st.most / 1000)} s`, lastStep: last }), st.most);
    addEventListener('message', heard); document.body.classList.add('framing'); document.body.append(f);
  });
}

/** A speed stage (speed.js). What it has measured is kept after every row, so a page that dies, or a stage out of time, still
 * tells what it had; the shapes are made the way the stage before found quickest, and pay for the head what the first one measured. @param {P.Run} r @param {P.Stage} st */
async function speedWork(r, st) {
  const { speedStage } = await import('./speed.js');
  return speedStage(/** @type {any} */ ({ ...st, best: r.results['speed-ways']?.best || null, layers: r.results['speed-anvil']?.layers }), gpu, say, (out) => {
    if (r.running !== st.key) return;   // (given up on: its late words change nothing)
    r.results[st.key] = out; P.save(r);
  });
}

/** The screen kept on, asked for again when the page comes back to the front (the phone lets go of it when it leaves). */
async function awake() { try { await /** @type {any} */ (navigator).wakeLock?.request('screen'); } catch { /* the screen may sleep: keep it awake by hand */ } }

/** Runs the stages left, reloading between pages. */
async function go() {
  const r = /** @type {P.Run} */ (run);
  show('#setup', false); show('#going', true);
  await awake();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void awake(); });
  while (P.going(r) && !stopped) {
    const st = r.plan[r.i];
    if (st.kind !== 'editor' && used && r.mode !== 'file') { location.reload(); return; }   // the engine's stages each in a page that has done nothing else: a clean chip, its own switches (the editor's are in a frame: a page of their own already)
    $('#progress').textContent = `Stage ${r.i + 1} of ${r.plan.length}: ${st.title}`;
    P.start(r); P.save(r);
    let res = /** @type {{ out: any, crops: { name: string, im: ImageData }[] }} */ ({ out: {}, crops: [] });
    try {
      if (st.kind === 'editor') res = /** @type {any} */ (await editorStage(st));
      else {
        Object.assign(/** @type {any} */ (globalThis).thFlip ||= { failOpen: 0, stall: false }, st.flip || {});   // (set before the engine loads; the engine reads the same object)
        const work = st.kind === 'speed' ? speedWork(r, st) : st.kind === 'engine' ? engineStage({ id: r.id, flip: st.flip || {}, places: st.places || 0, exportMs: st.exportMs || 0, exportCount: st.exportCount, ultra: !!st.ultra, ref: !!st.ref }, gpu, say) : shaderStage({ budgetMs: st.budgetMs || 120_000 }, gpu, say);
        res = /** @type {any} */ (await Promise.race([work, sleep(st.most).then(() => ({ out: { ...(r.results[st.key] || {}), err: `not done in ${Math.round(st.most / 1000)} s`, lost: gpu.lost, faults: gpu.faults }, crops: [] }))]));
      }
    } catch (e) { res = { out: { err: String(/** @type {any} */ (e)?.message || e).slice(0, 200) }, crops: [] }; }
    used = true;
    await keepCrops(res.crops);
    P.finish(r, res.out); P.save(r);
    await sleep(600);
  }
  if (used && r.mode !== 'file') { location.reload(); return; }   // (the results are drawn by a clean page: nothing of the engine left holding the chip)
  await finished();
}

/** The run is over: judged, shown, ready to send. */
async function finished() {
  const r = /** @type {P.Run} */ (run), j = P.judge(r);
  show('#going', false); show('#setup', true); show('#again', true);
  const all = /** @type {{ what: string, blob: Blob }[]} */ ([]);
  for (const c of r.crops) { try { all.push({ what: c.what, blob: await (await (await dir()).getFileHandle(c.file)).getFile() }); } catch { /* gone */ } }
  report = { v: 2, at: r.at, mode: r.mode, build: BUILD, device: await deviceStage().catch(() => null), took: { allS: Math.round(((r.results.__end || Date.now()) - r.at) / 1000), loads: r.loads },
    plan: r.plan.map((s) => ({ key: s.key, kind: s.kind, flip: s.flip || {} })), stages: Object.fromEntries(Object.entries(r.results).filter(([k]) => !k.startsWith('__'))), verdict: j.verdict, failed: j.failed, notes: j.notes };
  for (const cut of ['timings', 'places', 'faults']) { if (JSON.stringify(report).length < 240_000) break; for (const s of Object.values(report.stages)) if (Array.isArray(/** @type {any} */ (s)[cut])) /** @type {any} */ (s)[cut] = /** @type {any} */ (s)[cut].slice(0, 8); }
  $('#verdict').textContent = j.verdict === 'pass' ? `Pass: ${r.plan.length} stages, nothing failed.` : `Fail: ${j.failed.length} thing${j.failed.length === 1 ? '' : 's'} to fix.`;
  $('#verdict').className = j.verdict;
  const list = (/** @type {string} */ title, /** @type {string[]} */ lines) => { if (!lines.length) return; const h = document.createElement('h2'), ul = document.createElement('ul'); h.textContent = title; for (const l of lines) ul.append(Object.assign(document.createElement('li'), { textContent: l })); $('#out').append(h, ul); };
  $('#out').replaceChildren();
  list('Failed', j.failed); list('Measured', r.mode === 'speed' ? j.notes.map((n) => n.replace(/^speed-\w+: /, '')) : j.notes);
  const sent = pick(r.crops).map((c) => c.what);
  for (const c of all) { const f = document.createElement('figure'), im = document.createElement('img'), cap = document.createElement('figcaption'); im.src = URL.createObjectURL(c.blob); im.alt = ''; cap.textContent = `${c.what}${sent.includes(c.what) ? '' : ' (stays on the phone)'}`; f.append(im, cap); $('#out').append(f); }
  const pre = document.createElement('pre'), whole = document.createElement('details'); pre.textContent = JSON.stringify(report, null, 1).slice(0, 60_000);
  if (r.mode === 'speed') { whole.append(Object.assign(document.createElement('summary'), { textContent: 'All the numbers' }), pre); $('#out').append(whole); } else $('#out').append(pre);
  say(`Done in ${Math.floor(report.took.allS / 60)} min ${report.took.allS % 60} s. Press Send so the assistant can read it.`);
  /** @type {any} */ (finished).crops = pick(r.crops).map((c) => ({ name: c.what, blob: all.find((a) => a.what === c.what)?.blob })).filter((c) => c.blob);
  const squares = /** @type {any[]} */ (/** @type {any} */ (finished).crops).length;
  $('#sends').textContent = `Sending puts the numbers measured${squares ? ' and up to 12 small squares of this photo' : ''} in your private storage on Thunderhead. The assistant working on the editor reads them. They are deleted after 14 days.`;
  /** @type {HTMLButtonElement} */ ($('#send')).disabled = false;
}

async function fill() {
  const sel = /** @type {HTMLSelectElement} */ ($('#photo'));
  try {
    store = await import('/photos/app/store.js'); await store.init(); used = true;
    const all = store.photos().filter((/** @type {any} */ p) => !p.kind || p.kind === 'raf');
    sel.replaceChildren(...all.map((/** @type {any} */ p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.name || p.id })));
    say(all.length ? 'Pick a photo (a RAF you edit often is best) and press Run.' : 'The Library has no RAF: pick one from the phone below.');
  } catch (e) { say(`The Library could not be read: ${/** @type {Error} */ (e).message}`); }
}
/** @param {'full' | 'quick' | 'speed'} mode the speed test asks for no photo */
async function begin(mode) {
  const id = mode === 'speed' ? '' : /** @type {HTMLSelectElement} */ ($('#photo')).value;
  if (!id && mode !== 'speed') { say('Pick a photo first.'); return; }
  const a = await /** @type {any} */ (navigator).gpu?.requestAdapter().catch(() => null);
  await clearKept();
  run = P.begin(id, mode, !!a?.features.has('shader-f16')); report = null; stopped = false;
  used = true;   // (the Library may still be being read here: a stage that measures the chip gets a page of its own)
  P.save(run); $('#out').replaceChildren(); $('#verdict').textContent = ''; show('#again', false); /** @type {HTMLButtonElement} */ ($('#send')).disabled = true;
  await go();
}

$('#run').addEventListener('click', () => void begin('full'));
$('#quick').addEventListener('click', () => void begin('quick'));
$('#speed').addEventListener('click', () => void begin('speed'));
$('#stop').addEventListener('click', () => { stopped = true; if (run) { run.results.__stopped = 1; run.plan = run.plan.slice(0, run.i + (run.running ? 1 : 0)); P.save(run); } say('Stopping after this stage…'); });
let sentId = '';
$('#send').addEventListener('click', () => {
  const crops = /** @type {any} */ (finished).crops || [];
  if (!report) return;
  $('#ask').textContent = `Send the numbers${crops.length ? ` and ${crops.length} small square${crops.length === 1 ? '' : 's'} of this photo` : ''} to your private storage on Thunderhead? The assistant working on the editor reads them; they are deleted after 14 days.`;
  show('#confirm', true); /** @type {HTMLButtonElement} */ ($('#send')).disabled = true;
});
$('#no').addEventListener('click', () => { show('#confirm', false); /** @type {HTMLButtonElement} */ ($('#send')).disabled = !report; say('Not sent.'); });
$('#yes').addEventListener('click', async () => {
  if (!report) return;
  show('#confirm', false);
  try { sentId = await send(report, /** @type {any} */ (finished).crops || [], say); say(`Sent to Thunderhead (report ${sentId.slice(-8)}).`); show('#sent', true); }
  catch (e) { say(`Not sent: ${/** @type {Error} */ (e).message}`); /** @type {HTMLButtonElement} */ ($('#send')).disabled = false; }
});
$('#unsend').addEventListener('click', async () => {
  if (!sentId) return;
  /** @type {HTMLButtonElement} */ ($('#unsend')).disabled = true;
  try { await unsend(sentId); say(`Deleted from Thunderhead (report ${sentId.slice(-8)}).`); sentId = ''; show('#sent', false); /** @type {HTMLButtonElement} */ ($('#send')).disabled = !report; }
  catch (e) { say(`Not deleted: ${/** @type {Error} */ (e).message}. Try again.`); }
  finally { /** @type {HTMLButtonElement} */ ($('#unsend')).disabled = false; }
});
$('#file').addEventListener('change', async (e) => {
  const f = /** @type {HTMLInputElement} */ (e.target).files?.[0]; if (!f) return;
  say('Reading it (for this test only: not added to the Library)…');
  try {
    // a picked file lives in this page alone, so its run is one page: the engine's own stage, no framed editor
    store ||= await import('/photos/app/store.js'); await store.init();
    const id = await store.visit(f);
    await clearKept();
    run = { ...P.begin(id, 'quick', false), mode: 'file' }; run.plan = run.plan.filter((s) => s.kind === 'engine').map((s) => ({ ...s, places: 3, exportMs: 90_000, exportCount: undefined, ultra: true }));
    report = null; stopped = false; $('#out').replaceChildren(); $('#verdict').textContent = '';
    await go();
  } catch (err) { say(`Not read: ${/** @type {Error} */ (err).message}`); }
});

if (!new URLSearchParams(location.search).has('readback')) { const u = new URL(location.href); u.searchParams.set('readback', ''); history.replaceState(null, '', u); location.reload(); }   // the photo's pixels are read back (as the editor's checks do)
else if (run && run.mode === 'file' && P.going(run)) { P.save(null); run = null; void fill(); say('The last run was of a picked file and the page went: pick it again.'); }
else if (run && P.going(run)) {
  // a run is under way: this page is its next stage (or the page a stage killed, which is then said and passed over)
  const died = P.recover(run); P.save(run);
  say(died ? 'The page went during the last stage: noted, going on with the next…' : 'Going on with the run…');
  setTimeout(() => { if (!stopped) void go(); }, died ? 2500 : 600);
  show('#setup', false); show('#going', true);
} else if (run) { run.results.__end ||= Date.now(); P.save(run); void fill().then(finished); }   // (the last run's results stay up until another begins)
else void fill();
