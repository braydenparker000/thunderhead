// The editor's board runtime (frontend/lab/editor/dc.js) with templates registered from JS modules (`register`) and
// logic given by `define` (docs/design/EDITOR-ARCHITECTURE.md §4.12), under the editor's own CSP: a board with no
// <template> on the page draws, its on-<event> attributes are bound by dc.js (never inline handlers: nothing is
// refused), a board it imports is loaded by its name, a page's own <template> still wins, and the editor itself draws
// its Library from boards that registered their own markup. No photo, no GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 60_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

const CSP = readFileSync(new URL('../frontend/lab/editor/index.html', import.meta.url), 'utf8').match(/<meta http-equiv="Content-Security-Policy" content="[^"]+">/)[0];
const page = (templates = '') => `<!doctype html><html><head>${CSP}<meta charset="utf-8"><script type="module" src="/dc-reg-main.js"></script></head><body><div id="stage"></div>${templates}</body></html>`;
// A board in boards/ that registers its own markup (as every editor board now does) and imports another by name.
const REG = `import { DCLogic, register } from '../dc.js';
export default class Component extends DCLogic {
  constructor(p) { super(p); this.state = { n: 0, on: false }; window.reg = this; }
  renderVals() { return { ...this.state, tap: () => this.setState({ n: this.state.n + 1 }), label: 'Tapped ' + this.state.n }; }
}
register('Reg', \`
<div class="reg" style="color: #eceff4; padding: 4px">
  <button class="key" on-click="{{tap}}" aria-label="{{label}}">{{label}}</button>
  <sc-if value="{{on}}"><i class="on">on</i></sc-if>
  <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10"/></svg>
  <dc-import name="Kid" n="{{n}}" hint-size="1px,1px"></dc-import>
</div>
\`);`;
// A component that is not boards/<Name>.js: its module registers both template and logic, imported by the page.
const KID = `import { DCLogic, define, register } from '/lab/editor/dc.js';
class Kid extends DCLogic { renderVals() { return { n: String(this.props.n) }; } }
define('Kid', Kid);
register('Kid', (() => { const t = document.createElement('template'); t.innerHTML = '<b class="kid">{{n}}</b>'; return t; })());`;
const MAIN = `import { mount } from '/lab/editor/dc.js';
import '/dc-kid.js';
window.violations = [];
document.addEventListener('securitypolicyviolation', (e) => window.violations.push(e.violatedDirective));
await mount(document.getElementById('stage'), 'Reg');
window.ready = true;`;

async function open(templates) {
  const p = await browser.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route(`${base}/dc-reg.html`, (r) => r.fulfill({ contentType: 'text/html', body: page(templates) }));
  await p.route(`${base}/dc-reg-main.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: MAIN }));
  await p.route(`${base}/dc-kid.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: KID }));
  await p.route(`${base}/lab/editor/boards/Reg.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: REG }));
  await p.goto(`${base}/dc-reg.html`);
  await p.waitForFunction(() => window.ready);
  return { p, errors };
}

test('a board whose template is registered from its module draws, binds its handlers and keeps its nodes, under the CSP', opts, async () => {
  const { p, errors } = await open();
  const seen = await p.evaluate(async () => {
    const tick = () => new Promise((r) => setTimeout(r, 0)), $ = (s) => document.querySelector(`#stage ${s}`);
    const key = $('.key'), kid = $('.kid');
    const first = { label: key.textContent, kid: kid.textContent, svg: $('svg path')?.namespaceURI, color: $('.reg').style.color };
    key.click(); await tick();
    window.reg.setState({ on: true }); await tick();
    return { first, label: key.textContent, same: $('.key') === key && $('.kid') === kid, kid: $('.kid').textContent, on: !!$('.on'), inline: $('.key').onclick, attrs: $('.key').getAttributeNames().sort().join() };
  });
  assert.deepEqual(seen.first, { label: 'Tapped 0', kid: '0', svg: 'http://www.w3.org/2000/svg', color: 'rgb(236, 239, 244)' }, 'drawn from the registered markup, an svg in its own namespace, its inline style allowed');
  assert.deepEqual([seen.label, seen.kid, seen.on, seen.same], ['Tapped 1', '1', true, true], 'its on-click bound by dc.js, its child board drawn by name, nodes kept');
  assert.equal(seen.inline, null, 'no inline handler on the element');
  assert.equal(seen.attrs, 'aria-label,class', 'the on-click attribute is not put on the element');
  assert.deepEqual(await p.evaluate(() => window.violations), [], 'nothing refused by the editor\'s CSP');
  assert.deepEqual(errors, []);
  await p.close();
});

test('a page\'s own <template> wins over a registered one (the sample pages keep theirs)', opts, async () => {
  const { p, errors } = await open('<template data-dc="Kid"><u class="page-kid">{{n}}</u></template>');
  assert.deepEqual(await p.evaluate(() => [!!document.querySelector('#stage .page-kid'), !!document.querySelector('#stage .kid')]), [true, false]);
  assert.deepEqual(errors, []);
  await p.close();
});

test('the editor draws its Library and the tool dial from boards that registered their own markup', opts, async () => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}${EDITOR_URL}?shell=1`, { waitUntil: 'load' });
  await p.waitForSelector('#stage header');
  const got = await p.evaluate(() => ({ templates: document.querySelectorAll('template').length, board: document.getElementById('frame').dataset.board, title: document.querySelector('#stage header')?.textContent.includes('Library'), dial: !!document.querySelector('#tooldial [role=group][aria-label=Tools]') }));
  assert.deepEqual(got, { templates: 0, board: 'Library', title: true, dial: true });
  assert.deepEqual(errors, []);
  await ctx.close();
});
