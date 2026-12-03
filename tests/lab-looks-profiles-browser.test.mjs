// Looks › Import takes the owner's zip of camera profiles (.dcp): it is kept on the phone as the profile set
// (engine/profiles.js), in place of the one before, its files are not read as styles or LUTs, and the session reads it
// for the next photo opened. Before 3 Dec 2026 the set could only be loaded on the engine's test page (/lab/engine/).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../scripts/serve.mjs';
import * as flip from './helpers/flip.mjs';
import { launch } from './helpers/real-crop.mjs';

const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : false, timeout: 300_000 };
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

test('a zip of camera profiles brought in through Looks › Import becomes the profile set', opts, async () => {
  const { context, page, errors } = await flip.editor({ browser, base });
  const r = await page.evaluate(async () => {
    const G = /** @type {any} */ (globalThis), I = await import('/photos/ui/looks/import.js'), P = await import('/lab/engine/profiles.js'), looks = await import('/photos/app/looks.js');
    await looks.ready; const before = { cube: looks.list('cube').length, mine: looks.list('mine').length };
    const zip = await G.zip([['Camera One.dcp', await G.dcp()], ['Camera Two.dcp', await G.dcp()]]);
    const line = await I.bring([new File([zip], 'My profiles.zip')]);
    const kept = await P.storedSet(), names = [...(await P.unzip(/** @type {ArrayBuffer} */ (kept))).keys()].sort();
    return { line, same: kept?.byteLength === zip.byteLength, names, before, after: { cube: looks.list('cube').length, mine: looks.list('mine').length } };
  });
  assert.match(r.line, /^2 camera profiles kept on this phone/);
  assert.ok(r.same, 'the zip is kept whole');
  assert.deepEqual(r.names, ['Camera One.dcp', 'Camera Two.dcp']);
  assert.deepEqual(r.after, r.before, 'nothing of it became a style or a LUT');
  assert.deepEqual(errors, []);
  await context.close();
});
