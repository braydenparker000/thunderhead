// The flip's shared setup (tests/lab-flip-browser.test.mjs, and its X-E5 cases in tests/harness/flip-xe5-browser.test.mjs):
// the made-up camera profile and .cube, the editor in its new shell with them on, the X-E5 imported with its kept copy, and
// a photo opened on a chosen pipeline. Not a test itself.
import { readFileSync } from 'node:fs';
import { sampleRaf } from '../fixtures/sample-raf.mjs';
import { until } from '../fixtures/waits.mjs';

/** A camera profile (a DCP: its own matrix, a HueSatMap, a tone curve) in a stored zip, and a warm .cube, as text in the page. */
export const MAKE = String(() => {
  const G = /** @type {any} */ (globalThis);
  G.thFlip = { failOpen: 0, stall: false, watch: 600_000 };   // (the watchdog's own bound, 8 s from a kept copy, is a phone's: a software GPU's first layer takes longer; `stall` tries it)
  G.dcp = () => {
    const tags = /** @type {[number, number, number, Uint8Array][]} */ ([]), le = (n, f) => { const b = new DataView(new ArrayBuffer(n)); f(b); return new Uint8Array(b.buffer); };
    const flt = (a) => [11, a.length, le(a.length * 4, (b) => a.forEach((v, i) => b.setFloat32(i * 4, v, true)))];
    const name = new TextEncoder().encode('Camera Flip Test\0');
    tags.push([50721, 10, 9, le(72, (b) => [0.94, -0.36, -0.05, -0.45, 1.26, 0.2, -0.08, 0.18, 0.6].forEach((v, i) => { b.setInt32(i * 8, Math.round(v * 10000), true); b.setInt32(i * 8 + 4, 10000, true); }))]);
    tags.push([50778, 3, 1, le(4, (b) => b.setUint16(0, 21, true))]);
    tags.push([50936, 2, name.length, name]);
    tags.push([50937, 4, 3, le(12, (b) => [4, 2, 1].forEach((v, i) => b.setUint32(i * 4, v, true)))]);
    const hsm = []; for (let h = 0; h < 4; h++) for (let s = 0; s < 2; s++) hsm.push(6 * Math.sin(h), 1 + 0.08 * s, 1);
    tags.push([50938, ...flt(hsm)]);
    tags.push([50940, ...flt([0, 0, 0.25, 0.2, 0.5, 0.55, 0.75, 0.82, 1, 1])]);
    let at = 8 + 2 + tags.length * 12 + 4; const parts = [];
    const ifd = le(2 + tags.length * 12 + 4, (b) => { b.setUint16(0, tags.length, true); tags.forEach(([tag, type, count, bytes], i) => { const e = 2 + i * 12; b.setUint16(e, tag, true); b.setUint16(e + 2, type, true); b.setUint32(e + 4, count, true); if (bytes.length <= 4) new Uint8Array(b.buffer).set(bytes, e + 8); else { b.setUint32(e + 8, at, true); parts.push(bytes); at += bytes.length + (bytes.length & 1); if (bytes.length & 1) parts.push(new Uint8Array(1)); } }); });
    return new Blob([le(8, (b) => { b.setUint16(0, 0x4949); b.setUint16(2, 42, true); b.setUint32(4, 8, true); }), ifd, ...parts]).arrayBuffer();
  };
  G.zip = async (files) => {   // stored, as engine/profiles.js `unzip` reads one
    const enc = new TextEncoder(), loc = [], cen = []; let off = 0;
    for (const [n, data] of files) {
      const nb = enc.encode(n), d = new Uint8Array(data), h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nb.length, true);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      loc.push(new Uint8Array(h.buffer), nb, d); cen.push(new Uint8Array(c.buffer), nb); off += 30 + nb.length + d.length;
    }
    const size = cen.reduce((s, b) => s + b.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob([...loc, ...cen, new Uint8Array(e.buffer)]).arrayBuffer();
  };
  G.PICKS = (f) => ({ none: null, profile: { profile: f.profile, table: null, cube: null }, cube: { cube: f.cube }, both: f });
  /** The viewer's graph drawer and its viewport (graph-draw.js). */
  G.view = async () => { const D = await import('/photos/ui/viewer/deps.js'); const d = /** @type {any} */ (D.drawer()); return { D, d, vp: d.viewport?.() }; };
  G.CUBE = 'LUT_3D_SIZE 2\n0.02 0 0\n1 0.02 0\n0 0.98 0.02\n1 1 0\n0 0 0.94\n1 0 0.96\n0.03 1 1\n1 0.97 0.9\n';
  /** Differences of two ImageData: bytes that differ, the most, the mean. */
  G.apart = (a, b) => { if (!a || !b || a.width !== b.width || a.height !== b.height) return { size: [a?.width, a?.height, b?.width, b?.height] }; let n = 0, most = 0, sum = 0; for (let i = 0; i < a.data.length; i++) { if (i % 4 === 3) continue; const d = Math.abs(a.data[i] - b.data[i]); if (d) n++; most = Math.max(most, d); sum += d; } return { n, most, mean: sum / (a.data.length * 0.75) }; };
  /** Mean and largest ΔE2000 of two sRGB ImageData (scripts/truth's measure). */
  G.dE = (a, b) => {
    const lab = (r, g, bl) => { const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; const R = f(r), Gg = f(g), B = f(bl); const X = (0.4124 * R + 0.3576 * Gg + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * Gg + 0.0722 * B, Z = (0.0193 * R + 0.1192 * Gg + 0.9505 * B) / 1.08883; const q = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116); return [116 * q(Y) - 16, 500 * (q(X) - q(Y)), 200 * (q(Y) - q(Z))]; };
    const de = (l1, l2) => { const [L1, a1, b1] = l1, [L2, a2, b2] = l2, rad = Math.PI / 180, C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2, G7 = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7))), a1p = a1 * (1 + G7), a2p = a2 * (1 + G7), C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2); let h1 = Math.atan2(b1, a1p) / rad, h2 = Math.atan2(b2, a2p) / rad; if (h1 < 0) h1 += 360; if (h2 < 0) h2 += 360; const dL = L2 - L1, dC = C2p - C1p; let dh = C1p * C2p === 0 ? 0 : h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad), Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2; let hm = h1 + h2; if (C1p * C2p !== 0) { if (Math.abs(h1 - h2) > 180) hm += hm < 360 ? 360 : -360; hm /= 2; } const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad), SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cmp, SH = 1 + 0.015 * Cmp * T, RT = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad); return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH)); };
    let s = 0, most = 0, n = 0; for (let i = 0; i < a.data.length; i += 4) { const d = de(lab(a.data[i], a.data[i + 1], a.data[i + 2]), lab(b.data[i], b.data[i + 1], b.data[i + 2])); s += d; most = Math.max(most, d); n++; } return { mean: s / n, most };
  };
});

/** The editor in its new shell (?readback: the software GPU), with the profile set and the .cube kept on this phone. */
export async function editor(env, o = {}) {
  const { browser, base } = env;
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: o.dpr || 1, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('page:', m.text().slice(0, 300)); });
  await context.addInitScript(`(${MAKE})(); try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {}`);
  // who left the editor, when a test finds the page gone: the last few history moves with their callers, kept in the tab's
  // sessionStorage (it outlives the navigation) and said once the page lands anywhere but /photos/
  await context.addInitScript(`(() => { const note = (w) => { try { const k = '__nav', l = JSON.parse(sessionStorage.getItem(k) || '[]'); l.push(w + ' @' + Math.round(performance.now()) + ' ' + String(new Error().stack).split('\\n').slice(2, 7).join(' | ')); sessionStorage.setItem(k, JSON.stringify(l.slice(-6))); } catch {} }; for (const n of ['back', 'go']) { const f = history[n].bind(history); history[n] = (...a) => { note(n + '(' + a.join() + ')'); return f(...a); }; } })()`);
  let landed = 0;   // (the first two landings are the helper's own: the open and the reload below)
  page.on('framenavigated', async (f) => { if (f !== page.mainFrame() || ++landed <= 2) return; console.log(`nav: the page went to ${f.url()}: ${await page.evaluate(() => sessionStorage.getItem('__nav')).catch((e) => e.message)}`); });
  page.on('requestfailed', (r) => console.log(`nav: request failed: ${r.method()} ${r.url().slice(0, 200)} ${r.failure()?.errorText} ${r.resourceType()}`));
  page.on('crash', () => console.log('nav: the page crashed'));
  const file = process.env.TH_RAF || sampleRaf().file, bytes = file ? readFileSync(file) : null;   // (the made-up photo's case needs no sample; TH_RAF: tests/helpers/real-crop.mjs, any local RAF)
  if (bytes) await page.route('**/__flip/photo.raf', (r) => r.fulfill({ status: 200, body: bytes, headers: { 'content-type': 'application/octet-stream' } }));
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load' });
  await page.evaluate(async () => {   // the profile set (read by the session at its load: kept, then the page loaded again)
    const P = await import('/lab/engine/profiles.js'), G = /** @type {any} */ (globalThis);
    await P.saveSet(await G.zip([['Camera Flip Test.dcp', await G.dcp()]]));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#ed-shell', { timeout: 60_000 });
  return { context, page, errors };
}
/** Imports the RAF once into the Library, and keeps the decoder's copy as the session keeps one (copy-kept.js; on a phone
 * the better copy: here a software GPU would take many minutes over it). The photo's id. */
export const importRaf = (page) => page.evaluate(async () => {
  const store = await import('/photos/app/store.js'), looks = await import('/photos/app/looks.js'), K = await import('/photos/app/copy-kept.js'), D = await import('/photos/app/decoder.js');
  const b = await (await fetch('/__flip/photo.raf')).arrayBuffer();
  await store.add([new File([b], 'DSCF0042.RAF', { lastModified: 1_700_000_000_000 })], () => {});
  await looks.ready; if (!looks.list('cube').length) await looks.addCube(new File([/** @type {any} */ (globalThis).CUBE], 'Warm.cube'));
  const id = store.photos()[0].id, d = await D.frame(b.slice(0)), { copyKept: _k, ...meta } = d.meta;
  await K.saveCopy(id, d.proxy, JSON.stringify({ meta, width: d.width, height: d.height, preview: { dr: d.dr, dr0: d.dr0, settings: d.settings } }));
  return id;
});
/** Opens the photo as the Library does, with the pipeline asked (Settings › Rendering › Advanced), and waits until it is up:
 * on classic, with its full-size engine made (`whole`) unless `o.whole` is false (the harness's sensor window, real-crop.mjs:
 * its file is only the RAF's header and camera JPEG, so the classic decoder cannot read its sensor and says so; only the
 * fitted frame from the kept copy is there). */
export async function openAs(page, id, pipeline, o = { whole: true }) {
  await page.evaluate(async ([id, pipeline]) => {
    const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.pipeline', pipeline);
    const S = await import('/photos/app/session.js'), bus = await import('/photos/app/bus.js');
    if (S.current()?.id === id) await S.open(id, false, true); else bus.emit('library:open', { id });
  }, [id, pipeline]);
  await until(() => page.evaluate(async ([id, pipeline, whole]) => { const S = await import('/photos/app/session.js'); return S.current()?.id === id && S.ready && S.pipeline() === pipeline && (pipeline === 'classic' ? (!whole || !!S.whole()) && !S.busy() : !!S.photo()); }, [id, pipeline, o.whole !== false]), { timeout: 900_000, message: `the photo opens (${pipeline})` });
}
