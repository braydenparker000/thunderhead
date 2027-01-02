// Enhance (Photos, Detail): the strength of the layer Supercell's second end draws, likely fine texture. It is offered only
// where that network runs; it starts at 0, the faithful picture; the photo follows the finger, one step in History a drag;
// everywhere else there is XD Detail, Anvil's own, under More; and the panel follows when another network than the one
// looked for turns out to run. (What the layer does to the picture: lab-super-enhance-browser.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { until } from './fixtures/waits.mjs';
import { EDITOR_URL, SESSION, addSampleRaf, launchOptions, openEditor, rafSkip } from './helpers/editor.mjs';

const opts = { skip: (process.env.SITE_URL && 'local only (a software GPU)') || rafSkip() || false, timeout: 300_000 }, XD = 'detail.noise.xd', ENHANCE = 'detail.noise.enhance';
let server, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server?.close(); });

/** The sample RAF open on Detail, on a phone that runs Supercell, its second end with it or not, or Anvil. @param {'enhance' | 'plain' | 'anvil'} runs */
async function detail(runs) {
  const browser = await chromium.launch(launchOptions());   // (one each: a page that closes with its network still running leaves the software GPU busy)
  const ed = await openEditor(browser, base, { query: '?readback&wip=1' });   // (wip: More starts open)
  await ed.context.route('**/lab/engine/net-super-store.js*', async (r) => {
    const res = await r.fetch(), js = await res.text(); assert.match(js, /export const enhances = /); assert.match(js, /export async function superNow\(/);
    return r.fulfill({ response: res, body: js.replace('export const enhances = ', 'export const enhances = async () => (globalThis.runs ?? RUNS) === \'enhance\';\nconst was = ').replace('export async function superNow(', 'export const superNow = async () => ((globalThis.runs ?? RUNS) === \'anvil\' ? \'\' : \'test\');\nasync function now(').replaceAll('RUNS', `'${runs}'`) });
  });
  await ed.page.reload({ waitUntil: 'load' });
  const id = await addSampleRaf(ed.page);
  // (Not the helper's openPhoto: it waits until the whole photo has been through the network, which a software GPU never manages; the panel only needs the photo open.)
  await ed.page.evaluate(async ([SESSION, HOME, id]) => {
    const photo = await import(SESSION), bus = await import(`${HOME}app/bus.js`), router = await import(`${HOME}app/router.js`);
    bus.emit('library:open', { id });
    for (let i = 0; i < 600 && !(photo.current()?.id === id && photo.ready); i++) await new Promise((r) => setTimeout(r, 50));
    if (photo.current()?.id !== id || !photo.ready) throw new Error('the photo did not open');
    router.replace({ tool: 'detail' });
  }, [SESSION, EDITOR_URL, id]);
  await ed.page.waitForSelector('.t2-sl[data-path="detail.sharpen.amount"]');
  return { ...ed, browser };
}
/** The sections that show a slider for each of the two. */
const seen = (page) => page.evaluate((paths) => paths.map((p) => [...document.querySelectorAll(`section.t2-sec .t2-sl[data-path="${p}"]`)].filter((e) => !(/** @type {HTMLElement} */ (e.closest('.t2-sec'))?.hidden)).map((e) => e.closest('section')?.querySelector('.t2-sec-title')?.textContent).join()), [ENHANCE, XD]);

test('where the network has it: a section of its own, 0 at first, one step in History a drag', opts, async () => {
  const { page, browser, errors } = await detail('enhance');
  assert.deepEqual(await seen(page), ['Enhance', ''], 'Enhance, and no XD Detail');
  assert.match(await page.textContent('section[data-section="enhance"]') || '', /drawn, not photographed/, 'it says what it does');
  const now = () => page.evaluate(async (P) => { const O = await import('/photos/app/doc/open.js'); return { v: O.get(P) || 0, steps: O.history().items.map((i) => i.label) }; }, ENHANCE);
  const was = await now();
  assert.equal(was.v, 0, 'the faithful picture until it is asked for');
  // a drag of many steps, driven as the slider itself reports it
  const mid = await page.evaluate(async (P) => {
    const K = await import('/photos/ui/tools/kit.js'), O = await import('/photos/app/doc/open.js'), S = K.bindSlider(P);
    document.body.append(S.el);
    const track = S.el.querySelector('.t2-sl-track, [role="slider"]') || S.el, r = track.getBoundingClientRect(), y = r.top + r.height / 2, seen = [];
    const ev = (type, x) => track.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    ev('pointerdown', r.left + 4);
    for (let i = 1; i <= 12; i++) { ev('pointermove', r.left + 4 + (r.width * 0.05 * i)); await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d))); seen.push(O.get(P) || 0); }
    ev('pointerup', r.left + 4 + r.width * 0.6); await new Promise((d) => setTimeout(d, 100));
    S.el.remove(); return seen;
  }, ENHANCE);
  assert.ok(mid.every((v, i) => v >= (mid[i - 1] || 0)) && new Set(mid).size > 8, `it follows the finger: ${mid}`);
  const done = await now();
  assert.ok(done.v > 0 && done.v >= mid[11] && done.v <= 100, `and stays where it was left: ${done.v} after ${mid}`);
  assert.deepEqual(done.steps.slice(was.steps.length), [`Enhance ${done.v}`], 'one step, named as the slider is');
  assert.deepEqual(errors, []);
  await browser.close();
});

test('where it has not: no Enhance, and nothing in its place; with Anvil XD Detail stays under More', opts, async () => {
  for (const [runs, want] of /** @type {const} */ ([['plain', ['', '']], ['anvil', ['', 'More']]])) {
    const { page, browser, errors } = await detail(runs);
    assert.deepEqual(await seen(page), want, runs);
    assert.deepEqual(errors, []);
    await browser.close();
  }
});

test('another network turns out to run: the panel follows, and the dial\'s list with it', opts, async () => {
  const { page, browser, errors } = await detail('enhance');
  const chips = () => page.evaluate(() => [...document.querySelectorAll('.t2-tl[data-path]')].map((c) => /** @type {HTMLElement} */ (c).dataset.path));
  assert.deepEqual(await seen(page), ['Enhance', '']); assert.ok((await chips()).includes(ENHANCE));
  const turn = async (runs) => { await page.evaluate((runs) => { /** @type {any} */ (globalThis).runs = runs; dispatchEvent(new CustomEvent('th-model', { detail: { name: '' } })); }, runs); };
  await turn('anvil');
  await until(async () => (await seen(page)).join() === ',More');
  assert.ok(!(await chips()).includes(ENHANCE));
  await turn('enhance');
  await until(async () => (await seen(page)).join() === 'Enhance,');
  assert.deepEqual(errors, []);
  await browser.close();
});
