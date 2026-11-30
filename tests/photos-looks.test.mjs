// What is left of the old Photos app (retired 2026-11-30) for the editor's XMP preset import
// (frontend/lab/editor/app/xmp.js): the .xmp preset reader and a look applied with its Amount and its
// relative white balance, on small synthetic texts written here (never a real preset), and the phone's
// copies of the recipe and its panels match shared/contract/photos-recipe.ts and photos-paste.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECIPE_CURVES, RECIPE_NUMBERS, RECIPE_WB } from '../shared/contract/photos-recipe.ts';
import { PANEL_KEYS as CONTRACT_PANELS, PASTE_PANELS } from '../shared/contract/photos-paste.ts';
import { CURVES, NUMBERS } from '../frontend/apps/photos/edit/fields.js';
import { PANEL_KEYS, PANEL_NAMES } from '../frontend/apps/photos/copied.js';
import { lookOf, lookOnto, WB_REF } from '../frontend/apps/photos/edit/looks-apply.js';
import { presetOfXmp } from '../frontend/apps/photos/edit/xmp-import.js';

const CRS = 'xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"';
const packet = (attrs, inner = '') => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" ${CRS} xmlns:dc="http://purl.org/dc/elements/1.1/" ${attrs}>${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;
const alt = (k, v) => `<crs:${k}><rdf:Alt><rdf:li xml:lang="x-default">${v}</rdf:li></rdf:Alt></crs:${k}>`;

test('the phone has the contract’s ranges, curves and panels, and a look’s white balance reads against 5,500 K', () => {
  for (const [k, v] of Object.entries(RECIPE_NUMBERS)) assert.deepEqual(NUMBERS[k], [...v], k);
  assert.deepEqual(NUMBERS.Temperature.slice(0, 2), [...RECIPE_WB.Temperature]);
  assert.deepEqual(NUMBERS.Tint.slice(0, 2), [...RECIPE_WB.Tint]);
  assert.deepEqual(CURVES, [...RECIPE_CURVES]);
  assert.deepEqual(PANEL_NAMES.map(([p]) => p), [...PASTE_PANELS]);
  for (const p of PASTE_PANELS) assert.deepEqual(PANEL_KEYS[p], [...CONTRACT_PANELS[p]], p);
  assert.equal(WB_REF, 5500);
});

test('a preset: the values our recipe has, held in range, its name and group; nothing else kept', () => {
  const xml = packet(
    'crs:PresetType="Normal" crs:Version="15.0" crs:Exposure2012="+0.45" crs:Contrast2012="-12" crs:Highlights2012="-180" crs:Clarity2012="0" crs:Texture="8" crs:Dehaze="5" crs:Vibrance="10" crs:Saturation="-5" crs:HueAdjustmentOrange="-6" crs:SaturationAdjustmentBlue="-20" crs:LuminanceAdjustmentGreen="12" crs:SplitToningShadowHue="210" crs:SplitToningShadowSaturation="14" crs:ColorGradeMidtoneHue="40" crs:ColorGradeBlending="70" crs:Sharpness="30" crs:SharpenRadius="+1.2" crs:SharpenDetail="20" crs:SharpenEdgeMasking="35" crs:LuminanceSmoothing="15" crs:ColorNoiseReduction="25" crs:PostCropVignetteAmount="-14" crs:GrainAmount="22" crs:GrainSize="30" crs:GrainFrequency="60" crs:ConvertToGrayscale="False" crs:CropTop="0.1" crs:LocalAdjustmentsMade="True" crs:Copyright="Someone"',
    `${alt('Name', 'Invented &amp; quiet')}${alt('Group', 'Invented pack')}<dc:creator><rdf:Seq><rdf:li>An invented author</rdf:li></rdf:Seq></dc:creator>
<crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 12</rdf:li><rdf:li>64, 60</rdf:li><rdf:li>192, 200</rdf:li><rdf:li>255, 248</rdf:li></rdf:Seq></crs:ToneCurvePV2012>`,
  );
  const p = presetOfXmp(xml, 'quiet.xmp');
  assert.equal(p.name, 'Invented & quiet');
  assert.equal(p.tag, 'Invented pack');
  assert.deepEqual(p.panels, ['light', 'color', 'effects', 'detail']);
  assert.equal(p.recipe.Highlights2012, -100, 'held inside its range');
  assert.equal(p.recipe.SharpenRadius, 1.2);
  assert.deepEqual(p.recipe.ToneCurvePV2012, [[0, 12], [64, 60], [192, 200], [255, 248]]);
  assert.equal('ConvertToGrayscale' in p.recipe, false);
  assert.equal('CropTop' in p.recipe, false, 'a crop belongs to its photo');
  assert.equal(p.skipped, 2, 'CropTop and LocalAdjustmentsMade; the preset’s own fields are not settings');
  assert.doesNotMatch(JSON.stringify(p), /author|Someone|Version|PresetType/i);
});

test('white balance only as Custom, as offsets; elements, the Look block and the file name', () => {
  const kelvin = presetOfXmp(packet('crs:WhiteBalance="Custom" crs:Temperature="6200" crs:Tint="+8"'), 'a.xmp');
  assert.deepEqual(kelvin.recipe, { WhiteBalance: 'Custom', Temperature: 6200, Tint: 8 });
  assert.equal(kelvin.name, 'a');
  const jpeg = presetOfXmp(packet('crs:WhiteBalance="Custom" crs:Temperature="+20" crs:Tint="-5"'));
  assert.equal(jpeg.recipe.Temperature, Math.round(1e6 / (1e6 / 5500 - 10)), '+20 is 10 mired warmer than 5,500 K');
  const shot = presetOfXmp(packet('crs:WhiteBalance="As Shot" crs:Temperature="5000" crs:Tint="3" crs:Vibrance="4"'));
  assert.deepEqual(shot.recipe, { Vibrance: 4 });
  assert.equal(shot.skipped, 2);
  const els = presetOfXmp(packet('', '<crs:Exposure2012>-0.5</crs:Exposure2012><crs:ConvertToGrayscale>True</crs:ConvertToGrayscale>'), 'b.xmp');
  assert.deepEqual(els.recipe, { Exposure2012: -0.5, ConvertToGrayscale: true });
  const look = presetOfXmp(packet('crs:Contrast2012="10"', `${alt('Name', 'Invented look pack')}<crs:Look><rdf:Description crs:Name="An invented profile" crs:Amount="0.5"><crs:Parameters><rdf:Description crs:Contrast2012="60" crs:Saturation="40" crs:Unknown="1"/></crs:Parameters></rdf:Description></crs:Look>`));
  assert.equal(look.name, 'Invented look pack', "the preset's name, not its profile's");
  assert.deepEqual(look.recipe, { Contrast2012: 10, Saturation: 20 });
  assert.equal(look.skipped, 1);
  assert.equal(presetOfXmp('<x:xmpmeta><rdf:RDF><rdf:Description dc:title="x"/></rdf:RDF></x:xmpmeta>'), null);
  assert.equal(presetOfXmp(packet('crs:Version="15.0"')), null, 'no setting the recipe has');
  assert.equal(presetOfXmp(packet('crs:Exposure2012="1"', alt('Name', 'n'.repeat(90)))).name.length, 60);
});

test('a look applied: its panels replace the photo’s, Amount scales the change, white balance shifts', () => {
  const shot = { temperature: 4000, tint: 5 };
  const look = { panels: ['light', 'color'], recipe: { Exposure2012: -0.5, Contrast2012: 20, WhiteBalance: 'Custom', Temperature: 6000, Tint: 4, ToneCurvePV2012: [[0, 20], [255, 255]] } };
  const base = { Exposure2012: 0.8, Shadows2012: 10, Texture: 12, CropAngle: 3 };
  const full = lookOnto(base, look, shot);
  assert.deepEqual({ ...full, Temperature: undefined }, { Exposure2012: -0.5, Contrast2012: 20, Texture: 12, CropAngle: 3, WhiteBalance: 'Custom', Temperature: undefined, Tint: 9, ToneCurvePV2012: [[0, 20], [255, 255]] });
  assert.equal(full.Temperature, Math.round(1e6 / (1e6 / 4000 - (1e6 / 5500 - 1e6 / 6000))), 'as shot moved by the look’s mired');
  assert.deepEqual(lookOnto(base, look, shot, 0), base);
  const half = lookOnto(base, look, shot, 0.5);
  assert.deepEqual([half.Exposure2012, half.Contrast2012, half.Shadows2012, half.ToneCurvePV2012], [0.15, 10, 5, [[0, 10], [255, 255]]]);
  const twice = lookOnto(base, look, shot, 2);
  assert.deepEqual([twice.Exposure2012, twice.Contrast2012, twice.Tint], [-1.8, 40, 13]);
  assert.equal(lookOnto(base, { panels: ['effects'], recipe: { GrainAmount: 80 } }, shot, 2).GrainAmount, 100, 'held inside its range');
  const noWb = lookOnto({ WhiteBalance: 'Custom', Temperature: 5100, Tint: 2 }, { panels: ['color'], recipe: { Vibrance: 10 } }, shot);
  assert.deepEqual(noWb, { WhiteBalance: 'Custom', Temperature: 5100, Tint: 2, Vibrance: 10 }, 'a look with no white balance leaves the photo’s');
  // Saved from an edit, white balance relative: applied to the same photo as shot it gives the edit back.
  const mine = lookOf({ WhiteBalance: 'Custom', Temperature: 4500, Tint: 10, Exposure2012: 0.5, CropAngle: 2 }, ['light', 'color'], shot);
  assert.equal(mine.CropAngle, undefined);
  assert.deepEqual(lookOnto({}, { panels: ['light', 'color'], recipe: mine }, shot), { Exposure2012: 0.5, WhiteBalance: 'Custom', Temperature: 4500, Tint: 10 });
});
