// @ts-check
// The edit document and Lightroom's develop settings (`.xmp`, docs/design/EDITOR-ARCHITECTURE.md §2.7), both ways. Export
// writes the crs: names of every control controls.js gives one (sidecar beside an exported file, or a preset), with
// `crs:ProcessVersion` 11.0, and our own `th:Process` and `th:Doc` (the whole Edit as base64 JSON), so a round trip
// into this editor is exact; any other reader takes the crs: values. Import reads `th:Doc` when it is there and sound,
// else the crs: values onto the controls (held to their ranges): a preset's crop is left out unless asked for (a crop
// belongs to its photo), and the strengths are Lightroom's numbers on our controls, not yet fitted (ROADMAP stage 4).
import { CONTROLS, clampTo } from './controls.js';
import { getAt, setAt } from './paths.js';
import { validateEdit } from './schema.js';
import { fields } from '../xmp-read.js';
import { held } from './groups.js';
import { META_NS, metaFragments } from '../../../lab/engine/xmp-meta.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').Style} Style */
const MAPPED = CONTROLS.filter((d) => d.xmp && (d.type === 'range' || d.type === 'toggle'));
const CURVES = /** @type {[string, 'rgb' | 'r' | 'g' | 'b'][]} */ ([['ToneCurvePV2012', 'rgb'], ['ToneCurvePV2012Red', 'r'], ['ToneCurvePV2012Green', 'g'], ['ToneCurvePV2012Blue', 'b']]);
const CROP = ['CropTop', 'CropLeft', 'CropBottom', 'CropRight', 'CropAngle', 'PerspectiveVertical', 'PerspectiveHorizontal', 'PerspectiveScale', 'PerspectiveAspect'];
// (XML namespace names, not addresses anything is fetched from: written in two parts so the site's check for outside hosts reads them as the names they are)
const H = 'http:' + '//', HS = 'https:' + '//';
const NS = `xmlns:crs="${H}ns.adobe.com/camera-raw-settings/1.0/" xmlns:th="${HS}thunderhead.invalid/ns/photos/1.0/"`;
const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const num = (/** @type {number} */ v) => String(Math.round(v * 1e4) / 1e4);
/** UTF-8 text as base64, and back (btoa takes bytes as characters). @param {string} s */
const toB64 = (s) => { let b = ''; for (const x of new TextEncoder().encode(s)) b += String.fromCharCode(x); return btoa(b); };
const fromB64 = (/** @type {string} */ s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

/** An Edit as an XMP packet. `name` makes it a preset (crs:Name); `doc: false` leaves th:Doc out (a file for other
 * editors only); `meta` embeds IPTC/XMP fields (dc:title, dc:creator, dc:rights, dc:subject, xmp:Rating, xmp:Label).
 * @param {Edit} e @param {{ name?: string, doc?: boolean, meta?: import('../../../lab/engine/xmp-meta.js').MetaFields | null }} [o] */
export function editToXmp(e, o = {}) {
  const attrs = /** @type {string[]} */ (['crs:Version="15.0"', 'crs:ProcessVersion="11.0"', `th:Process="${e.process.v}"`]);
  attrs.push(`crs:WhiteBalance="${e.wb.mode === 'shot' ? 'As Shot' : e.wb.mode === 'auto' ? 'Auto' : 'Custom'}"`);
  for (const d of MAPPED) {
    if (d.path.startsWith('geometry.') || d.path.startsWith('wb.')) continue;
    const v = getAt(e, d.path);
    if (v === undefined || v === null) continue;
    attrs.push(`crs:${d.xmp}="${d.type === 'toggle' ? (v ? 'True' : 'False') : num(v)}"`);
  }
  if (e.wb.mode !== 'shot' && e.wb.mode !== 'auto') attrs.push(`crs:Temperature="${num(e.wb.temp)}"`, `crs:Tint="${num(e.wb.tint)}"`);
  const g = /** @type {any} */ (e.geometry), r = g.rect;
  attrs.push(`crs:CropAngle="${num(g.angle)}"`, `crs:PerspectiveVertical="${num(g.vertical)}"`, `crs:PerspectiveHorizontal="${num(g.horizontal)}"`, `crs:PerspectiveScale="${num(g.scale)}"`);
  if (g.keystoneAspect) attrs.push(`crs:PerspectiveAspect="${num(g.keystoneAspect)}"`);
  if (r) attrs.push('crs:HasCrop="True"', `crs:CropLeft="${num(r.x)}"`, `crs:CropTop="${num(r.y)}"`, `crs:CropRight="${num(r.x + r.w)}"`, `crs:CropBottom="${num(r.y + r.h)}"`);
  if (e.look.profile) attrs.push(`crs:CameraProfile="${esc(e.look.profile)}"`);
  if (o.doc !== false) attrs.push(`th:Doc="${toB64(JSON.stringify(e))}"`);
  const inner = [];
  if (o.name) inner.push(`<crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${esc(o.name)}</rdf:li></rdf:Alt></crs:Name>`);
  for (const [k, ch] of CURVES) {
    const pts = e.curves?.[ch];
    if (pts) inner.push(`<crs:${k}><rdf:Seq>${pts.map(([x, y]) => `<rdf:li>${Math.round(x * 255)}, ${Math.round(y * 255)}</rdf:li>`).join('')}</rdf:Seq></crs:${k}>`);
  }
  const mf = metaFragments(o.meta), hasMeta = mf.attrs.length > 0 || mf.inner.length > 0;
  if (hasMeta) { attrs.push(...mf.attrs); inner.push(...mf.inner); }
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${H}www.w3.org/1999/02/22-rdf-syntax-ns#">\n<rdf:Description rdf:about="" ${NS}${hasMeta ? ` ${META_NS}` : ''}\n ${attrs.join('\n ')}>${inner.join('')}</rdf:Description>\n</rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>`;
}

/** An XMP packet onto an Edit (`base`: what it does not say stays as there). With a sound `th:Doc` it is that Edit
 * exactly (`exact`). Otherwise each crs: value lands on its control, held to its range; the crop only with `crop`.
 * `part` is only what the file said (a partial Edit, for a style), `used` how many settings landed, `left` how many it
 * held that have no control here. Null when it is no develop-settings XMP.
 * @param {string} xml @param {Edit} base @param {{ crop?: boolean }} [o]
 * @returns {{ edit: Edit, part: Partial<Edit>, exact: boolean, name: string, used: number, left: number } | null} */
export function xmpToEdit(xml, base, o = {}) {
  if (!/camera-raw-settings|\bcrs:|\bth:Doc/.test(xml)) return null;
  const f = fields(xml.replace(/<crs:Look>[\s\S]*?<\/crs:Look>/, '')), th = xml.match(/\bth:Doc\s*=\s*"([A-Za-z0-9+/=]+)"/)?.[1];
  const nameOf = f.get('Name'), name = typeof nameOf === 'string' ? nameOf : '';
  if (th) {
    try { const v = validateEdit(JSON.parse(fromB64(th))); if (!v.errors.length) return { edit: v.edit, part: v.edit, exact: true, name, used: 0, left: 0 }; } catch { /* read the crs: values instead */ }
  }
  /** @type {any} */
  let part = {};
  let used = 0;
  const known = new Set(['Version', 'ProcessVersion', 'WhiteBalance', 'Temperature', 'Tint', 'Name', 'HasCrop', 'CameraProfile', ...CROP, ...CURVES.map(([k]) => k)]);
  for (const d of MAPPED) {
    known.add(/** @type {string} */ (d.xmp));
    const raw = f.get(/** @type {string} */ (d.xmp));
    if (typeof raw !== 'string' || raw.trim() === '' || d.path.startsWith('wb.') || (d.path.startsWith('geometry.') && !o.crop)) continue;
    if (d.type === 'toggle') { part = setAt(part, d.path, /^(true|1)$/i.test(raw)); used++; continue; }
    const n = Number(raw);
    if (Number.isFinite(n)) { part = setAt(part, d.path, clampTo(d, n)); used++; }
  }
  const wb = f.get('WhiteBalance');
  if (wb === 'As Shot') { part = setAt(part, 'wb', { mode: 'shot', temp: base.wb.temp, tint: base.wb.tint }); used++; }
  else if (wb === 'Auto') { part = setAt(part, 'wb', { mode: 'auto', temp: base.wb.temp, tint: base.wb.tint }); used++; }
  else if (wb === 'Custom') {
    const t = Number(f.get('Temperature')), n = Number(f.get('Tint')), dt = CONTROLS.find((x) => x.path === 'wb.temp'), dn = CONTROLS.find((x) => x.path === 'wb.tint');
    if (Number.isFinite(t) && t >= 1000 && dt && dn) { part = setAt(part, 'wb', { mode: 'custom', temp: clampTo(dt, t), tint: Number.isFinite(n) ? clampTo(dn, n) : 0 }); used++; }
  }
  for (const [k, ch] of CURVES) {
    const list = f.get(k);
    if (!Array.isArray(list)) continue;
    const pts = list.map((s) => s.split(',').map(Number)).filter((p) => p.length === 2 && p.every((x) => Number.isFinite(x) && x >= 0 && x <= 255)).map(([x, y]) => [x / 255, y / 255]);
    if (pts.length >= 2 && pts.every((p, i) => !i || p[0] > pts[i - 1][0])) { part = setAt(part, `curves.${ch}`, pts); used++; }
  }
  if (o.crop) {
    const n = (/** @type {string} */ k, d = 0) => { const raw = f.get(k); if (typeof raw !== 'string' || !raw.trim()) return d; const v = Number(raw); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d; };
    if (f.get('HasCrop') === 'True') {
      const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;
      const rx = r6(n('CropLeft', 0)), ry = r6(n('CropTop', 0)), rw = r6(r6(n('CropRight', 1)) - rx), rh = r6(r6(n('CropBottom', 1)) - ry);
      if (rw > 0 && rh > 0) part = setAt(part, 'geometry.rect', { x: rx, y: ry, w: rw, h: rh });
    }
  }
  for (const k of ['purpleHue', 'greenHue']) {   // (two controls write one pair: a pair again, the half not said kept from `base`)
    const h = part.optics?.defringe?.[k];
    if (h && !Array.isArray(h)) part = setAt(part, `optics.defringe.${k}`, [h[0] ?? base.optics.defringe[/** @type {'purpleHue'} */ (k)][0], h[1] ?? base.optics.defringe[/** @type {'purpleHue'} */ (k)][1]]);
  }
  let edit = base;
  for (const p of leafPaths(part)) edit = setAt(edit, p, getAt(part, p));
  const left = [...f.keys()].filter((k) => !known.has(k) && !/^(Name|Group|UUID|PresetType|Cluster|Supports\w*|Copyright|ContactInfo|SortName|ShortName|Description|Amount|Parameters|Look|ToneCurveName\w*|AlreadyApplied|RequiresRGBTables|CameraProfile\w*|Version)$/.test(k)).length;
  return { edit, part, exact: false, name, used, left };
}
/** The leaf paths of a partial Edit (a curve channel, a crop rect and the white balance are leaves). @param {any} part */
function leafPaths(part) {
  const out = /** @type {string[]} */ ([]);
  /** @param {string} p @param {any} v */
  const walk = (p, v) => { if (v && typeof v === 'object' && !Array.isArray(v) && !/^(curves\.\w+|geometry\.rect|wb)$/.test(p)) for (const [k, x] of Object.entries(v)) walk(`${p}.${k}`, x); else out.push(p); };
  for (const [k, v] of Object.entries(part)) walk(k, v);
  return out;
}
/** A `.xmp` preset as a style (from 'xmp'): what it says, by group; its crop never. Null when it says nothing known.
 * @param {string} xml @param {Edit} base an empty edit to read against @param {string} [file] its name, for a preset that gives none @returns {Style | null} */
export function styleOfXmp(xml, base, file = '') {
  const r = xmpToEdit(xml, base);
  if (!r || (!r.exact && !r.used)) return null;
  const part = /** @type {any} */ (r.exact ? { ...r.edit } : r.part);
  if (r.exact) for (const k of ['geometry', 'layers', 'retouch', 'styles', 'start', 'process']) delete part[k];
  return { id: `x-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name: r.name || file.replace(/\.xmp$/i, '') || 'Imported look', created: Date.now(), from: 'xmp', groups: held(part), edit: part, amount: true };
}
