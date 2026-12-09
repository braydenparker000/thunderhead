// @ts-check
// Fujifilm RAF/JPEG MakerNote parser (ExifTool FujiFilm.pm tag definitions): reads the camera's in-camera film
// simulation and full recipe settings (FilmMode, Highlight/Shadow Tone, Color, Sharpness, High ISO NR, Clarity,
// Color Chrome Effect & FX Blue, Grain Roughness & Size, WB mode + Kelvin + Red/Blue Fine Tune, Dynamic Range,
// D-Range Priority, and Monochromatic Color warm/cool & magenta/green) into a Recipe object compatible with
// photos/app/recipe-map.js `edit()`. Pure DataView parsing with zero imports so the decoder worker uses it directly.

/** @typedef {{ filmSimulation: string, dynamicRange: number, dRangePriority: string | null,
 *   grain: { strength: string, size: string | null }, colorChrome: string, colorChromeBlue: string,
 *   whiteBalance: { mode: string, kelvin: number | null, red: number, blue: number },
 *   highlight: number, shadow: number, color: number, sharpness: number, noiseReduction: number, clarity: number,
 *   monochromatic: { wc: number, mg: number } | null }} FujiRecipe */

const FILM = /** @type {Record<number, string>} */ ({
  0: 'PROVIA', 0x120: 'ASTIA', 0x200: 'Velvia', 0x400: 'Velvia',
  0x500: 'Pro Neg Std', 0x501: 'Pro Neg Hi', 0x600: 'CLASSIC CHROME', 0x700: 'ETERNA',
  0x800: 'CLASSIC Neg', 0x900: 'BLEACH BYPASS', 0xa00: 'NOSTALGIC Neg', 0xb00: 'REALA ACE',
});
const MONO = /** @type {Record<number, string>} */ ({
  0x300: 'Monochrome', 0x301: 'Monochrome+R', 0x302: 'Monochrome+Ye', 0x303: 'Monochrome+G', 0x310: 'Sepia',
  0x500: 'ACROS', 0x501: 'ACROS+R', 0x502: 'ACROS+Ye', 0x503: 'ACROS+G',
});
const SAT_STR = /** @type {Record<number, string>} */ ({
  0: '0', 0x80: '+1', 0x100: '+2', 0xc0: '+3', 0xe0: '+4', 0x180: '-1', 0x400: '-2', 0x4c0: '-3', 0x4e0: '-4',
  0x300: 'B&W', 0x500: 'ACROS', 0x8000: 'film',
});
const SAT_NUM = /** @type {Record<number, number>} */ ({
  0: 0, 0x80: 1, 0x100: 2, 0xc0: 3, 0xe0: 4, 0x180: -1, 0x400: -2, 0x4c0: -3, 0x4e0: -4,
});
const SHARP_NUM = /** @type {Record<number, number>} */ ({
  0: -4, 1: -3, 2: -2, 0x82: -1, 3: 0, 0x84: 1, 4: 2, 5: 3, 6: 4,
});
const NR_NUM = /** @type {Record<number, number>} */ ({
  0: 0, 0x180: 1, 0x100: 2, 0x1c0: 3, 0x1e0: 4, 0x280: -1, 0x200: -2, 0x2c0: -3, 0x2e0: -4,
});
const WB_MODE = /** @type {Record<number, string>} */ ({
  0: 'Auto', 1: 'White Priority', 2: 'Ambience Priority', 0x100: 'Daylight', 0x200: 'Shade',
  0x300: 'Fluorescent 1', 0x301: 'Fluorescent 2', 0x302: 'Fluorescent 3', 0x400: 'Incandescent',
  0x500: 'Flash', 0x600: 'Underwater', 0xf00: 'Custom', 0xf01: 'Custom', 0xf02: 'Custom', 0xff0: 'Kelvin',
});
const CHROME = /** @type {Record<number, string>} */ ({ 0: 'Off', 32: 'Weak', 64: 'Strong' });
const GRAIN_R = /** @type {Record<number, string>} */ ({ 0: 'Off', 16: 'Weak', 32: 'Weak', 48: 'Strong', 64: 'Strong' });
const GRAIN_S = /** @type {Record<number, string | null>} */ ({ 0: null, 16: 'Small', 32: 'Large' });

/** Reads raw Fujifilm MakerNote tags from `j` starting at `mn` (the 'FUJIFILM' signature byte).
 * @param {DataView} j @param {number} mn @returns {Record<number, any>} */
export function parseMakerNote(j, mn) {
  const mk = /** @type {Record<number, any>} */ ({});
  if (mn + 12 > j.byteLength || j.getUint32(mn) !== 0x46554a49 || j.getUint32(mn + 4) !== 0x46494c4d) return mk;
  const io = mn + j.getUint32(mn + 8, true);
  if (io + 2 > j.byteLength) return mk;
  const n = j.getUint16(io, true);
  for (let k = 0; k < n; k++) {
    const e = io + 2 + k * 12;
    if (e + 12 > j.byteLength) break;
    const tag = j.getUint16(e, true), type = j.getUint16(e + 2, true), cnt = j.getUint32(e + 4, true);
    if (tag === 0x100a && type === 9 && cnt === 2) {
      const p = mn + j.getUint32(e + 8, true);
      if (p + 8 <= j.byteLength) mk[tag] = [j.getInt32(p, true), j.getInt32(p + 4, true)];
      continue;
    }
    if (cnt !== 1) continue;
    if (type === 3) mk[tag] = j.getUint16(e + 8, true);
    else if (type === 8) mk[tag] = j.getInt16(e + 8, true);
    else if (type === 9) mk[tag] = j.getInt32(e + 8, true);
    else if (type === 4) mk[tag] = j.getUint32(e + 8, true);
    else if (type === 6) mk[tag] = j.getInt8(e + 8);
  }
  return mk;
}

/** Converts parsed Fujifilm MakerNote tags into a structured Recipe, summary line, and DR value.
 * @param {Record<number, any>} mk @returns {{ recipe: FujiRecipe, settings: string, dr: number }} */
export function recipeFromTags(mk) {
  const dr = Number(mk[0x1403]) || 100;
  const film = 0x1401 in mk ? FILM[mk[0x1401]] ?? `0x${Number(mk[0x1401]).toString(16)}` : MONO[mk[0x1003]] || 'B&W';
  const toneStr = (/** @type {number} */ v) => (Number.isFinite(v) ? (v === 0 ? '0' : `${v < 0 ? '+' : ''}${-v / 16}`) : '?');
  const settings = `${film} · highlights ${toneStr(mk[0x1041])} · shadows ${toneStr(mk[0x1040])} · colour ${SAT_STR[mk[0x1003]] ?? `0x${(mk[0x1003] ?? 0).toString(16)}`}`;
  const ft = Array.isArray(mk[0x100a]) ? mk[0x100a] : [0, 0];
  const wbMode = WB_MODE[mk[0x1002]] || 'Auto';
  const kelvin = wbMode === 'Kelvin' && mk[0x1005] >= 1000 && mk[0x1005] <= 15000 ? mk[0x1005] : null;
  const grainRough = GRAIN_R[mk[0x1047]] || 'Off';
  const grainSize = grainRough === 'Off' ? null : (GRAIN_S[mk[0x104c]] ?? (mk[0x1047] === 16 || mk[0x1047] === 48 ? 'Small' : 'Small'));
  const drp = mk[0x1443] === 0 && (mk[0x1444] === 1 || mk[0x1444] === 2)
    ? (mk[0x1444] === 2 ? 'Strong' : 'Auto')
    : mk[0x1443] === 1 && (mk[0x1445] === 1 || mk[0x1445] === 2)
      ? (mk[0x1445] === 2 ? 'Strong' : 'Weak')
      : null;
  const wc = Number.isFinite(mk[0x1049]) ? Math.max(-18, Math.min(18, mk[0x1049])) : 0;
  // ExifTool 0x104b: + = green, - = magenta; recipe-map toning(wc, mg) expects + = magenta, - = green
  const mg = Number.isFinite(mk[0x104b]) ? Math.max(-18, Math.min(18, -mk[0x104b])) : 0;
  const recipe = {
    filmSimulation: film, dynamicRange: dr, dRangePriority: drp,
    grain: { strength: grainRough, size: grainSize },
    colorChrome: CHROME[mk[0x1048]] || 'Off',
    colorChromeBlue: CHROME[mk[0x104e]] || 'Off',
    whiteBalance: { mode: wbMode, kelvin, red: Math.round((ft[0] || 0) / 20), blue: Math.round((ft[1] || 0) / 20) },
    highlight: Number.isFinite(mk[0x1041]) ? -mk[0x1041] / 16 : 0,
    shadow: Number.isFinite(mk[0x1040]) ? -mk[0x1040] / 16 : 0,
    color: SAT_NUM[mk[0x1003]] ?? 0,
    sharpness: SHARP_NUM[mk[0x1001]] ?? 0,
    noiseReduction: NR_NUM[mk[0x100e]] ?? 0,
    clarity: Number.isFinite(mk[0x100f]) ? Math.round((mk[0x100f] / 1000) * 10) / 10 : 0,
    monochromatic: wc || mg ? { wc, mg } : null,
  };
  return { recipe, settings, dr };
}

/** Extracts orientation, ISO, f-number, DR, settings summary, and structured Fujifilm recipe from a JPEG DataView.
 * @param {DataView} j @returns {{ dr: number, orientation: string, settings: string, iso: number, fNumber: number, fuji: FujiRecipe | null }} */
export function parseFujiJpeg(j) {
  const out = { dr: 100, orientation: 'Normal', settings: '', iso: 0, fNumber: 0, fuji: /** @type {FujiRecipe | null} */ (null) };
  try {
    let a = 2;
    while (a + 10 <= j.byteLength && j.getUint8(a) === 0xff && j.getUint8(a + 1) !== 0xda) {
      if (j.getUint16(a) === 0xffe1 && j.getUint32(a + 4) === 0x45786966) break;
      const len = j.getUint16(a + 2);
      if (len < 2) return out;
      a += 2 + len;
    }
    if (a + 18 > j.byteLength || j.getUint16(a) !== 0xffe1 || j.getUint32(a + 4) !== 0x45786966) return out;
    const t = a + 10, le = j.getUint16(t) === 0x4949, u16 = (/** @type {number} */ o) => j.getUint16(t + o, le), u32 = (/** @type {number} */ o) => j.getUint32(t + o, le);
    const find = (/** @type {number} */ ifd, /** @type {number} */ tag) => { for (let k = 0, n = u16(ifd); k < n; k++) if (u16(ifd + 2 + k * 12) === tag) return ifd + 2 + k * 12; return -1; };
    const ifd0 = u32(4), o = find(ifd0, 0x0112);
    if (o >= 0) out.orientation = /** @type {Record<number, string>} */ ({ 3: 'Rotate180', 6: 'Rotate90', 8: 'Rotate270' })[u16(o + 8)] || 'Normal';
    const exifEntry = find(ifd0, 0x8769);
    if (exifEntry < 0) return out;
    const exif = u32(exifEntry + 8), sens = find(exif, 0x8827), rei = find(exif, 0x8832), fn = find(exif, 0x829d);
    if (sens >= 0) out.iso = u16(sens + 2) === 4 ? u32(sens + 8) : u16(sens + 8);
    if ((!out.iso || out.iso === 65535) && rei >= 0) out.iso = u32(rei + 8);
    if (fn >= 0) { const p = u32(fn + 8), den = u32(p + 4); if (den) out.fNumber = u32(p) / den; }
    const mnEntry = find(exif, 0x927c);
    if (mnEntry < 0) return out;
    const mk = parseMakerNote(j, t + u32(mnEntry + 8));
    if (!Object.keys(mk).length) return out;
    const parsed = recipeFromTags(mk);
    out.dr = parsed.dr; out.settings = parsed.settings; out.fuji = parsed.recipe;
  } catch { /* unreadable Exif or MakerNote */ }
  return out;
}

/** Formats a FujiRecipe into human-readable [label, value] rows for the Info sheet. @param {FujiRecipe | null | undefined} f @returns {[string, string][]} */
export function recipeFacts(f) {
  if (!f) return [];
  const sign = (/** @type {number} */ n) => (n > 0 ? `+${n}` : String(n));
  const wb = f.whiteBalance || { mode: 'Auto', kelvin: null, red: 0, blue: 0 };
  const shift = wb.red || wb.blue ? ` (${wb.red ? `R${sign(wb.red)}` : ''}${wb.red && wb.blue ? ' ' : ''}${wb.blue ? `B${sign(wb.blue)}` : ''})` : '';
  const rows = /** @type {[string, string][]} */ ([
    ['Film simulation', f.filmSimulation],
    ['Dynamic range', f.dRangePriority ? `DR Priority ${f.dRangePriority}` : `DR${f.dynamicRange || 100}`],
    ['White balance', `${wb.kelvin ? `${wb.kelvin} K` : wb.mode}${shift}`],
    ['Highlight / Shadow', `${sign(f.highlight)} / ${sign(f.shadow)}`],
    ['Color / Sharpness', `${sign(f.color)} / ${sign(f.sharpness)}`],
    ['High ISO NR / Clarity', `${sign(f.noiseReduction)} / ${sign(f.clarity)}`],
  ]);
  if (f.colorChrome && f.colorChrome !== 'Off') rows.push(['Color Chrome', f.colorChrome]);
  if (f.colorChromeBlue && f.colorChromeBlue !== 'Off') rows.push(['Color Chrome FX Blue', f.colorChromeBlue]);
  if (f.grain?.strength && f.grain.strength !== 'Off') rows.push(['Grain', f.grain.size ? `${f.grain.strength}, ${f.grain.size}` : f.grain.strength]);
  if (f.monochromatic && (f.monochromatic.wc || f.monochromatic.mg)) rows.push(['Mono toning', `WC ${sign(f.monochromatic.wc)} · MG ${sign(f.monochromatic.mg)}`]);
  return rows;
}
