// A Lightroom preset brought into the new editor at /lab/editor/ (frontend/lab/editor/app/xmp.js; engine/raw/ROADMAP.md
// stage 4): an `.xmp`'s settings laid on this editor's controls by name, what it has no control for counted, a file
// that is not a preset refused; and a pack of looks as one `.zip` (app/pack.js) read, its folders and hidden files left
// out, a bad archive refused in words. (The old Looks board's IMPORT went with the old layout, 2026-12-02.) The presets here are invented.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../scripts/serve.mjs';
import { PACK_MAX_FILES, unpack } from '../frontend/lab/editor/app/pack.js';
import { shellReady } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 120_000 };
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Name="Soft evening" crs:Exposure2012="+0.30" crs:Contrast2012="+12"
 crs:Highlights2012="-40" crs:Shadows2012="+25" crs:Clarity2012="+8" crs:Vibrance="+15" crs:HueAdjustmentOrange="-6" crs:SaturationAdjustmentBlue="-20"
 crs:SplitToningShadowHue="220" crs:SplitToningShadowSaturation="12" crs:Sharpness="55" crs:GrainAmount="18" crs:ParametricShadows="-10">
<crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 10</rdf:li><rdf:li>128, 132</rdf:li><rdf:li>255, 245</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
</rdf:Description></rdf:RDF></x:xmpmeta>`;
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

async function open() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  await context.route('**/*.wasm', (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/editor/`, { waitUntil: 'load' });
  await shellReady(page);
  return { context, page, errors };
}

test("a preset's settings land on this editor's controls by name; the rest is counted", opts, async () => {
  const { context, page, errors } = await open();
  const look = await page.evaluate(async (xml) => (await import('/lab/editor/app/xmp.js')).lookOfXmp(xml, 'soft.xmp'), XMP);
  assert.equal(look.name, 'Soft evening');
  assert.deepEqual(look.st.values, { Contrast: 12, Highlights: -40, Shadows: 25, Vibrance: 15, Clarity: 8, Grain: 18, Sharpening: 55,
    'Grade Shadows Hue': 220, 'Grade Shadows Sat': 12, 'Mix Orange Hue': -6, 'Mix Blue Sat': -20 });
  assert.deepEqual(look.st.curve.RGB.map((p) => p.map((v) => Math.round(v * 255))), [[0, 10], [128, 132], [255, 245]]);
  assert.deepEqual(look.st.curve.R, [[0, 0], [1, 1]]);
  assert.equal(look.st.profile, undefined, "no profile of its own: wearing it keeps the photo's");
  assert.deepEqual([look.used, look.left], [12, 2], 'Exposure is the photo\'s own and the parametric curve has no control here');
  // Not a preset, or one with nothing this editor knows: nothing.
  const none = await page.evaluate(async () => { const { lookOfXmp } = await import('/lab/editor/app/xmp.js'); return [lookOfXmp('<x:xmpmeta/>', 'a.xmp'), lookOfXmp('hello', 'b.xmp')]; });
  assert.deepEqual(none, [null, null]);
  assert.deepEqual(errors, []);
  await context.close();
});

function makeZip(files) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, data, how = 8] of files) {
    const nm = Buffer.from(name), raw = Buffer.from(data), body = how === 8 ? zlib.deflateRawSync(raw) : raw, crc = zlib.crc32(raw);
    const h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(how, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(how, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, nm, body); dir.push(c, nm); at += 30 + nm.length + body.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}

const LONG = 'a look, '.repeat(20_000);

test('the files of a zip, deflated or stored, in folders or not; folders and hidden files left out', async () => {
  const z = makeZip([['soft.xmp', 'hello'], ['Film/', '', 0], ['Film/warm.cube', LONG], ['__MACOSX/._soft.xmp', 'junk'], ['Film/.DS_Store', 'junk', 0], ['read me.txt', 'stored', 0]]);
  const l = await unpack(new Blob([z]));
  assert.deepEqual(l.map((f) => [f.name, f.path, f.size]), [['soft.xmp', 'soft.xmp', 5], ['warm.cube', 'Film/warm.cube', LONG.length], ['read me.txt', 'read me.txt', 6]]);
  assert.deepEqual([await l[0].text(), await l[1].text(), await l[2].text()], ['hello', LONG, 'stored']);
});

test('what is not a zip, is cut short, or lies about its size is refused in words', async () => {
  await assert.rejects(unpack(new Blob(['only words, no archive here'])), /not a zip file/);
  const z = makeZip([['a.xmp', LONG]]);
  await assert.rejects(unpack(new Blob([z.subarray(100)])), /cut short/);
  const lie = Buffer.from(z);
  lie.writeUInt32LE(10, lie.length - 22 - 46 - 5 + 24);   // the directory says ten bytes; the file opens to more
  await assert.rejects(async () => (await unpack(new Blob([lie])))[0].bytes(), /larger than the pack says/);
  const short = Buffer.from(z);
  short.writeUInt32LE(LONG.length + 10, short.length - 22 - 46 - 5 + 24);
  await assert.rejects(async () => (await unpack(new Blob([short])))[0].bytes(), /cut short/);
  const locked = Buffer.from(z);
  locked.writeUInt16LE(1, locked.length - 22 - 46 - 5 + 8);
  await assert.rejects(async () => (await unpack(new Blob([locked])))[0].bytes(), /password/);
  const many = Buffer.from(z);
  many.writeUInt16LE(PACK_MAX_FILES + 1, many.length - 22 + 10);
  await assert.rejects(unpack(new Blob([many])), /more than/);
});

test('an archive written by another tool reads the same', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'th-pack-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'p.zip');
  try {
    execFileSync('python3', ['-I', '-c', 'import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)\nz.writestr("Pack/one.xmp", "hello preset")\nz.writestr("Pack/Film/two.cube", "a look, " * 20000)\nz.writestr(zipfile.ZipInfo("Pack/three.txt"), "stored")\nz.close()', file]);
  } catch { t.skip('no python3 here'); return; }
  const l = await unpack(new Blob([readFileSync(file)]));
  assert.deepEqual(l.map((f) => f.path), ['Pack/one.xmp', 'Pack/Film/two.cube', 'Pack/three.txt']);
  assert.deepEqual([await l[0].text(), await l[1].text(), await l[2].text()], ['hello preset', LONG, 'stored']);
});
