// @ts-check
// Adding an AI layer (the Layers tab's add menu, through ui/layers/deps.js `addAi`): Subject, Background (the subject's
// mask inverted: the same raster, the item's `invert`), Sky, or People and their parts (hair, skin, face skin, body skin,
// clothes: the high quality's people network). The networks fetched if this is the first time at the
// chosen quality (sheet.js asks), the picture as shown before crop and straightening, its mask made in the worker by the
// best network here (index.js `pick`), kept beside the photo (rasters.js) and held for the engine, then the layer added
// with its raster frozen into the document: { blob, model: 'id@version', w, h, source }, `source` being what was asked
// ({ kind, point? }): what `remake` needs to make the same mask again where its pixels are missing (a document restored
// without its masks folder), by the network the item names, under the blob name it names. A second add while one is
// being made replaces it. A mask made by a smaller network than the quality wanted says so (`fallback`).
import { prepare, subject, sky, people, save, hold, tier, setTier, ready, hasNet } from './index.js';
import { netOf, PARTS, FACE_KINDS } from './nets.js';
import { FACE, DETECT, SAM } from './best.js';
import { objectMask } from './object.js';

let running = /** @type {AbortController | null} */ (null);
/** @typedef {{ width: number, height: number, data: Uint8ClampedArray }} Pic
 * @typedef {{ photo: string, picture: () => Promise<Pic | null>, add: (o: any) => string, say: (words: string) => void, point?: number[], taps?: Tap[], box?: number[] | null, rename?: (id: string, name: string) => void }} Ctx
 * @typedef {'subject' | 'background' | 'sky' | 'people' | 'hair' | 'skin' | 'face' | 'body' | 'clothes' | 'brows' | 'eyes' | 'iris' | 'sclera' | 'lips' | 'teeth' | 'object'} Kind
 * @typedef {{ u: number, v: number, add: boolean }} Tap */
/** What the document's item is for each kind (the schema knows subject and sky: Background is an inverted Subject, and
 * people and their parts are Subject items whose `source` says which). */
export const ITEM = (/** @type {Kind} */ k) => (k === 'sky' ? 'sky' : 'subject');
/** The kinds the add menu offers, with their names: the parts only at the high quality's network. */
export const NAMES = /** @type {Record<Kind, string>} */ ({ subject: 'Subject', background: 'Background', sky: 'Sky', people: 'People', hair: 'Hair', skin: 'Skin', face: 'Face skin', body: 'Body skin', clothes: 'Clothes',
  brows: 'Eyebrows', eyes: 'Eyes', iris: 'Irises', sclera: 'Eye whites', lips: 'Lips', teeth: 'Teeth', object: 'Object' });
const PART = (/** @type {Kind} */ k) => k in PARTS || FACE_KINDS.includes(k);
const WORDS = (/** @type {Kind} */ k) => [`Finding ${k === 'subject' ? 'the subject' : k === 'sky' ? 'the sky' : k === 'background' ? 'the background' : NAMES[k].toLowerCase()}…`,
  k === 'sky' ? 'No sky found in this photo' : PART(k) ? `No ${NAMES[k].toLowerCase()} found in this photo` : 'No clear subject found in this photo'];

/** Makes the mask of a kind. @param {Kind} kind @param {Pic} pic
 * @param {{ signal?: AbortSignal, point?: number[], model?: string, photo?: string, taps?: Tap[], box?: number[] | null }} o */
async function make(kind, pic, o) {
  if (kind === 'sky') return sky(pic, { signal: o.signal });
  if (kind === 'object') { const r = await objectMask(o.photo || '', pic, o.taps || [], o.box || null, { signal: o.signal }); if (!r) throw Object.assign(new Error('Object needs SAM 2.1 (Settings › Storage)'), { name: 'NotReady' }); return r; }
  if (PART(kind)) { const r = await people(pic, { part: kind, signal: o.signal }); if (!r) throw Object.assign(new Error('People masks need the High quality (Settings › Storage)'), { name: 'NotReady' }); return r; }
  return subject(pic, { signal: o.signal, point: o.point, model: o.model });
}

/** Adds an AI layer of `kind`; its id, or '' when it was not added (said why). @param {Kind} kind @param {Ctx} ctx */
export async function addAi(kind, ctx) {
  running?.abort();
  const ctl = (running = new AbortController());
  try {
    if ((kind in PARTS || FACE_KINDS.includes(kind)) && tier() !== 'high') { if (!(await prepare({ tier: 'high' }))) return ''; await setTier('high'); if (!(await ready())) { await setTier('standard'); ctx.say('People masks need the High quality download'); return ''; } }
    // a face's parts: the face parser and RF-DETR (each person found, then parsed alone); an object: SAM 2.1, offered here
    const own = FACE_KINDS.includes(kind) ? [FACE, DETECT] : kind === 'object' ? [SAM] : [];
    for (const n of own) if (!(await hasNet(n)) && (!(await prepare({ nets: [n], why: `${NAMES[kind]} needs ${n.short}` })) || !(await hasNet(n)))) { if (n !== DETECT) return ''; }
    if (kind !== 'object' && !(await prepare())) return '';   // (an object needs SAM alone)
    ctx.say(WORDS(kind)[0]);
    const pic = await ctx.picture();
    if (!pic) { ctx.say('Open a photo first'); return ''; }
    const r = await make(kind, pic, { signal: ctl.signal, point: ctx.point, photo: ctx.photo, taps: ctx.taps, box: ctx.box });
    let on = 0; for (const v of r.raster.data) if (v >= 128) on++;
    const r5 = (/** @type {number} */ v) => +v.toFixed(5);
    const source = { kind, ...(ctx.point ? { point: ctx.point.map(r5) } : {}), ...(ctx.taps?.length ? { taps: ctx.taps.map((t) => ({ u: r5(t.u), v: r5(t.v), add: t.add })) } : {}), ...(ctx.box ? { box: ctx.box.map(r5) } : {}) };
    const blob = await save(ctx.photo, r.raster), raster = { blob, model: r.label, w: r.raster.width, h: r.raster.height, source };
    hold(raster, r.raster.data);
    if (ctl.signal.aborted) return '';
    const id = ctx.add({ raster, ...(kind === 'background' ? { invert: true } : {}) });
    if (id && kind !== 'subject' && kind !== 'sky') ctx.rename?.(id, NAMES[kind]);
    if (id && on < r.raster.data.length * 0.002) ctx.say(WORDS(kind)[1]);
    else if (id && r.fallback) ctx.say(`${r.fallback} (lower quality)`);
    return id;
  } catch (e) {
    if (/** @type {any} */ (e)?.name !== 'AbortError') { console.warn('seg', e); ctx.say(`The ${kind} mask could not be made: ${/** @type {any} */ (e)?.message || e}`); }
    return '';
  } finally { if (running === ctl) running = null; }
}
/** Stops a mask being made (the photo closed). */
export const cancel = () => running?.abort();

const remaking = /** @type {Set<string>} */ (new Set());
/** Makes a missing mask again (rasters.js `onMissing`) from what its item recorded: the network it names (when it is on
 * this phone: else nothing is made and the item stays drawn as no mask, as before), the kind and the tap, under the blob
 * name it names. The same network on the same picture gives the same mask (tests/lab-seg-pre.test.mjs); a different
 * GPU can differ by float rounding (a level or two of 255 at an edge). Resolves true when it was made.
 * @param {{ blob: string, model: string, w: number, h: number, source?: { kind?: Kind, point?: number[], taps?: Tap[], box?: number[] } }} r @param {{ photo: string, picture: () => Promise<Pic | null> }} ctx */
export async function remake(r, ctx) {
  if (!r?.blob || remaking.has(r.blob) || !netOf(r.model)) return false;
  remaking.add(r.blob);
  try {
    const pic = await ctx.picture();
    if (!pic) return false;
    const kind = r.source?.kind || (/^(deeplab|skyseg)/.test(netOf(r.model)?.id || '') ? 'sky' : 'subject'), m = await make(kind, pic, { point: r.source?.point, model: r.model, photo: ctx.photo, taps: r.source?.taps, box: r.source?.box });   // (people and parts: one network, so the one it names)
    if (m.label !== r.model) return false;   // the network it names is not here: not made by another
    await save(ctx.photo, m.raster, r.blob);
    hold({ blob: r.blob, model: r.model, w: m.raster.width, h: m.raster.height }, m.raster.data);
    return true;
  } catch (e) { console.warn('seg: remake', e); return false; } finally { remaking.delete(r.blob); }
}
