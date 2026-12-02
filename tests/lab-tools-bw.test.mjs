// Black & white in the document and the Color tab's Auto (ui/tools/bw-auto.js; docs/design/EDITOR-ARCHITECTURE.md §9.2):
// Auto spreads apart colours a plain conversion would make one grey, leaves a photo of one colour alone; the treatment and
// its mix go to and from Lightroom's XMP (crs:ConvertToGrayscale, crs:GrayMixer*); a document written before B&W and
// Brightness existed reads as whole, both at their starts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMix, between } from '../frontend/photos/ui/tools/bw-auto.js';
import { emptyEdit, validateEdit } from '../frontend/photos/app/doc/schema.js';
import { editToXmp, xmpToEdit } from '../frontend/photos/app/doc/xmp-map.js';
import { setAt } from '../frontend/photos/app/doc/paths.js';

/** A picture of colours side by side, as RGBA bytes. @param {number[][]} colours @param {number} each */
const picture = (colours, each = 2000) => { const d = new Uint8ClampedArray(colours.length * each * 4); colours.forEach((c, k) => { for (let i = 0; i < each; i++) d.set([...c, 255], (k * each + i) * 4); }); return d; };
const lin = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const oklabL = (/** @type {number[]} */ [R, G, B]) => { const r = lin(R / 255), g = lin(G / 255), b = lin(B / 255); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s; };

test('Auto pulls apart colours of one lightness and leaves a one-colour photo alone', () => {
  const red = [200, 60, 50], green = [70, 150, 60];   // a red flower on green leaves, near one lightness
  assert.ok(Math.abs(oklabL(red) - oklabL(green)) < 0.06, 'the two are near one grey to begin with');
  const m = autoMix(picture([red, green]));
  assert.ok(m.red !== 0 && m.green !== 0 && Math.sign(m.red) !== Math.sign(m.green), `red and green move apart (${JSON.stringify(m)})`);
  // the greys they now make (the engine's maths: L·2^(slider/100) at full colour) are at least 0.15 of lightness apart
  const after = (/** @type {number[]} */ c, /** @type {string} */ b) => oklabL(c) * 2 ** (m[b] / 100);
  assert.ok(Math.abs(after(red, 'red') - after(green, 'green')) > 0.15, `apart by ${Math.abs(after(red, 'red') - after(green, 'green')).toFixed(3)}`);
  assert.deepEqual(Object.values(autoMix(picture([green, [90, 170, 80]]))).filter((v) => v !== 0).length <= 1, true, 'one colour band: nothing to separate');
  assert.ok(Object.values(autoMix(picture([[128, 128, 128], [40, 40, 40]]))).every((v) => v === 0), 'greys only: every slider 0');
  assert.ok(Object.values(m).every((v) => Number.isInteger(v) && Math.abs(v) <= 80), 'whole numbers within ±80');
  const { i, j, f } = between(0.51); assert.deepEqual([i, j, f], [0, 1, 0], 'red\'s own hue is wholly red');
});

test('B&W and its mix go to and from XMP; older documents read whole', () => {
  let e = emptyEdit();
  e = setAt(e, 'color.bw.on', true); e = setAt(e, 'color.bw.mix.blue', -45); e = setAt(e, 'color.bw.mix.red', 30); e = setAt(e, 'light.brightness', 25);
  const xmp = editToXmp(e, { doc: false });
  assert.match(xmp, /crs:ConvertToGrayscale="True"/);
  assert.match(xmp, /crs:GrayMixerBlue="-45"/);
  assert.match(xmp, /crs:GrayMixerRed="30"/);
  const back = xmpToEdit(xmp, emptyEdit());
  assert.equal(back?.edit.color.bw.on, true);
  assert.equal(back?.edit.color.bw.mix.blue, -45);
  assert.equal(back?.edit.color.bw.mix.red, 30);
  const exact = xmpToEdit(editToXmp(e), emptyEdit());
  assert.equal(exact?.exact, true); assert.equal(exact?.edit.light.brightness, 25, 'th:Doc keeps Brightness exactly');
  // a document from before 2026-12-02: no Brightness, no B&W
  const old = JSON.parse(JSON.stringify(emptyEdit())); delete old.light.brightness; delete old.color.bw;
  const v = validateEdit(old);
  assert.deepEqual(v.errors, [], 'nothing to repair');
  assert.equal(v.edit.light.brightness, 0); assert.equal(v.edit.color.bw.on, false);
  assert.equal(xmpToEdit(editToXmp(/** @type {any} */ (old)), emptyEdit())?.exact, true, 'an older th:Doc still reads exactly');
});
