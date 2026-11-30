// @ts-check
// The Photos self-test (docs/engineering/TRUTH.md): the phone as the instrument. Pick a photo from the editor's Library
// (or a RAF from the phone), and the page makes a few standard squares of it through the engine's real paths (run.js),
// measures them here, shows a plain pass or fail with the squares, and offers to send the report and the squares to
// Thunderhead (send.js) so the agent building the editor sees what this phone's graphics chip made.
import { add, device, library, open, PASS, run, SIDE } from './run.js';
import { send } from './send.js';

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
  $('#out').replaceChildren(); $('#verdict').textContent = '';
  const t0 = performance.now();
  try {
    const opened = await open(id, say);
    result = await run(3, neural, say);
    const places = result.places, checks = places.flatMap((p) => ['classic', 'starfish'].filter((k) => p[k]).map((k) => ({ place: p.place, kind: k, ...p[k] })));
    const failed = checks.filter((c) => !c.pass);
    report = { v: 1, at: Date.now(), device: await device(), took: { open: +opened.toFixed(1), all: +((performance.now() - t0) / 1000).toFixed(1) }, side: SIDE, pass: PASS, fitted: result.fitted, places, verdict: failed.length ? 'fail' : 'pass' };
    $('#verdict').textContent = failed.length ? `Fail: ${failed.map((c) => `place ${c.place + 1} ${c.kind}: ${c.why}`).join('; ')}` : `Pass: ${checks.length} checks, no seams, and 100 % matches the export.`;
    $('#verdict').className = failed.length ? 'fail' : 'pass';
    for (const c of result.crops) $('#out').append(tile(c.im, c.name));
    const pre = document.createElement('pre'); pre.textContent = JSON.stringify({ took: report.took, gpu: report.device.gpu, places }, null, 1); $('#out').append(pre);
    say(`Done in ${report.took.all} s.`);
    /** @type {HTMLButtonElement} */ ($('#send')).disabled = false;
  } catch (e) { say(`Stopped: ${/** @type {Error} */ (e).message}`); }
  finally { /** @type {HTMLButtonElement} */ ($('#run')).disabled = false; }
}

$('#run').addEventListener('click', go);
$('#send').addEventListener('click', async () => {
  if (!result || !report) return;
  /** @type {HTMLButtonElement} */ ($('#send')).disabled = true;
  try { const id = await send(report, result.crops, say); say(`Sent to Thunderhead (report ${id.slice(-8)}).`); }
  catch (e) { say(`Not sent: ${/** @type {Error} */ (e).message}`); /** @type {HTMLButtonElement} */ ($('#send')).disabled = false; }
});
$('#file').addEventListener('change', async (e) => {
  const f = /** @type {HTMLInputElement} */ (e.target).files?.[0]; if (!f) return;
  say('Adding it to the Library…');
  try { const id = await add(f); await fill(); /** @type {HTMLSelectElement} */ ($('#photo')).value = id; say('Added. Press Run.'); } catch (err) { say(`Not added: ${/** @type {Error} */ (err).message}`); }
});
if (!new URLSearchParams(location.search).has('readback')) { const u = new URL(location.href); u.searchParams.set('readback', ''); history.replaceState(null, '', u); location.reload(); }   // the photo's pixels are read back (as the editor's checks do)
else fill();
