// @ts-check
// The Photos self-test (docs/engineering/TRUTH.md): the phone as the instrument. Pick a photo from the editor's Library
// (or a RAF from the phone), and the page makes a few standard squares of it through the engine's real paths (run.js),
// measures them here, shows a plain pass or fail with the squares, and offers to send the report and the squares to
// Thunderhead (send.js) so the agent building the editor sees what this phone's graphics chip made: what is sent is said
// by the button, sent only once the owner says yes, and can be deleted again from the page at once.
import { add, device, graphCounts, library, open, PASS, run, SIDE } from './run.js';
import { send, unsend } from './send.js';
import { fault, note } from '/photos/app/timings.js';
import { sendSoon } from '/th/report/journal.js';

const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));
const say = (/** @type {string} */ s) => { $('#status').textContent = s; };
let result = /** @type {Awaited<ReturnType<typeof run>> | null} */ (null), report = /** @type {any} */ (null);

async function fill() {
  const sel = /** @type {HTMLSelectElement} */ ($('#photo'));
  try {
    const all = await library();
    sel.replaceChildren(...all.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.name })));
    say(all.length ? 'Pick a photo and press Run.' : 'The Library is empty: pick a RAF from the phone.');
  } catch (e) { say(`The Library could not be read: ${/** @type {Error} */ (e).message}`); }
}

/** A square on the page, at its own pixels (a CSS pixel each, so it shows 1:1 on a 1× screen and at most ×3 on a phone). @param {ImageData} im @param {string} label */
function tile(im, label) {
  const f = document.createElement('figure'), c = document.createElement('canvas'), cap = document.createElement('figcaption');
  c.width = im.width; c.height = im.height; /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(im, 0, 0);
  cap.textContent = label; f.append(c, cap); return f;
}

async function go() {
  const id = /** @type {HTMLSelectElement} */ ($('#photo')).value, neural = /** @type {HTMLInputElement} */ ($('#neural')).checked;
  if (!id) { say('Pick a photo first.'); return; }
  /** @type {HTMLButtonElement} */ ($('#run')).disabled = true; /** @type {HTMLButtonElement} */ ($('#send')).disabled = true;
  $('#out').replaceChildren(); $('#verdict').textContent = ''; $('#confirm').hidden = true;
  const t0 = performance.now();
  try {
    const opened = await open(id, say);
    result = await run(3, neural, say);
    const places = result.places, checks = places.flatMap((p) => ['classic', 'starfish'].filter((k) => p[k]).map((k) => ({ place: p.place, kind: k, ...p[k] })));
    const failed = checks.filter((c) => !c.pass);
    // the render graph's counts (run.js `graphCounts`): the first Starfish view's time, the sensor chain's runs a view, rebuilds, refusals
    const first = places.find((/** @type {any} */ p) => p.starfish?.net)?.starfish, graph = graphCounts();
    report = { v: 1, at: Date.now(), device: await device(), took: { open: +opened.toFixed(1), all: +((performance.now() - t0) / 1000).toFixed(1), ...(first ? { firstStarfishMs: first.zoomMs } : {}) }, side: SIDE, pass: PASS, fitted: result.fitted, places, ...(graph ? { graph } : {}), verdict: failed.length ? 'fail' : 'pass' };
    $('#verdict').textContent = failed.length ? `Fail: ${failed.map((c) => `place ${c.place + 1} ${c.kind}: ${c.why}`).join('; ')}` : `Pass: ${checks.length} checks, no seams, and 100 % matches the export.`;
    $('#verdict').className = failed.length ? 'fail' : 'pass';
    for (const c of result.crops) $('#out').append(tile(c.im, c.name));
    const pre = document.createElement('pre'); pre.textContent = JSON.stringify({ took: report.took, gpu: report.device.gpu, places }, null, 1); $('#out').append(pre);
    say(`Done in ${report.took.all} s.`);
    note('self', performance.now() - t0, { step: 'done', count: checks.length, fails: failed.length });
    /** @type {HTMLButtonElement} */ ($('#send')).disabled = false;
  } catch (e) { say(`Stopped: ${/** @type {Error} */ (e).message}`); note('self', performance.now() - t0, { step: 'stopped' }); fault('self', e); }
  finally { sendSoon(true); /** @type {HTMLButtonElement} */ ($('#run')).disabled = false; }
}

$('#run').addEventListener('click', go);
const show = (/** @type {string} */ sel, /** @type {boolean} */ on) => { $(sel).hidden = !on; };
let sentId = '';
$('#send').addEventListener('click', () => {
  if (!result || !report) return;
  const n = Math.min(12, result.crops.length);
  $('#ask').textContent = `Send ${n} small square${n === 1 ? '' : 's'} of this photo and the numbers to your private storage on Thunderhead? The assistant working on the editor reads them; they are deleted after 14 days.`;
  show('#confirm', true); /** @type {HTMLButtonElement} */ ($('#send')).disabled = true;
});
$('#no').addEventListener('click', () => { show('#confirm', false); /** @type {HTMLButtonElement} */ ($('#send')).disabled = !result; say('Not sent.'); });
$('#yes').addEventListener('click', async () => {
  if (!result || !report) return;
  show('#confirm', false);
  try { sentId = await send(report, result.crops, say); say(`Sent to Thunderhead (report ${sentId.slice(-8)}).`); show('#sent', true); }
  catch (e) { say(`Not sent: ${/** @type {Error} */ (e).message}`); /** @type {HTMLButtonElement} */ ($('#send')).disabled = false; }
});
$('#unsend').addEventListener('click', async () => {
  if (!sentId) return;
  /** @type {HTMLButtonElement} */ ($('#unsend')).disabled = true;
  try { await unsend(sentId); say(`Deleted from Thunderhead (report ${sentId.slice(-8)}).`); sentId = ''; show('#sent', false); /** @type {HTMLButtonElement} */ ($('#send')).disabled = !result; }
  catch (e) { say(`Not deleted: ${/** @type {Error} */ (e).message}. Try again.`); }
  finally { /** @type {HTMLButtonElement} */ ($('#unsend')).disabled = false; }
});
$('#file').addEventListener('change', async (e) => {
  const f = /** @type {HTMLInputElement} */ (e.target).files?.[0]; if (!f) return;
  say('Reading it (for this test only: not added to the Library)…');
  try { const id = await add(f); await fill(); /** @type {HTMLSelectElement} */ ($('#photo')).value = id; say('Ready. Press Run.'); } catch (err) { say(`Not read: ${/** @type {Error} */ (err).message}`); }
});
if (!new URLSearchParams(location.search).has('readback')) { const u = new URL(location.href); u.searchParams.set('readback', ''); history.replaceState(null, '', u); location.reload(); }   // the photo's pixels are read back (as the editor's checks do)
else fill();
