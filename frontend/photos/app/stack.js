// @ts-check
// Stacking for noise, the editor's part (engine/stack.js has the arithmetic and says why): the RAFs given are
// decoded one after another and averaged as sensor data into a new photo, which the Library then holds beside
// them and the editor opens like any RAF. The frames themselves stay. Frames shot alike are averaged (less
// noise); frames at different shutter times are a bracket, added up by their exposures (clean shadows and the
// short frame's highlights: one photo with the range of all). A frame is left out, and counted, when it was shot
// otherwise than the first in what a stack cannot make up for (another ISO or aperture, another DR setting in a
// bracket) or has moved against it (the tripod was touched). One frame is in memory at a time, with the running sum.
import { frame } from './decoder.js';
import { changed, stem } from './session.js';
import * as store from './store.js';
import { STILL, finerOf, gainOf, pack, shiftOf, stackMeta, summer } from '/lab/engine/stack.js';
import { burstSummer } from '/lab/engine/burst.js';

/** A sensel this far up the sensor's range has clipped, or is near enough that it no longer answers in step. */
const CLIP = 0.9;
/** @param {string[]} ids the frames, RAFs @param {(k: number, n: number) => void} step
 * @returns {Promise<{ id: string, name: string, used: number, bracket: boolean, moved: number, differ: number, bad: number }>} `id`: the stack's, '' when fewer than two frames could be used */
export async function stackOn(ids, step) {
  // shortest exposure first: a bracket is added up from the frame that clipped least (engine/stack.js `summer`)
  const frames = /** @type {store.Photo[]} */ (ids.map((id) => store.photos().find((p) => p.id === id)).filter((p) => p && !p.kind)).sort((a, b) => (a.shot?.time || 0) - (b.shot?.time || 0) || a.taken - b.taken);
  const t0 = frames[0]?.shot?.time || 0, wantSoft = t0 > 0 && frames.some((p) => p.shot?.time && p.shot.time / t0 > 1.2);
  let first = /** @type {store.Photo | null} */ (null), base = /** @type {Awaited<ReturnType<typeof frame>> | null} */ (null), sum = /** @type {ReturnType<typeof summer> | null} */ (null), finer = 4, moved = 0, differ = 0, bad = ids.length - frames.length;
  const times = /** @type {number[]} */ ([]);
  for (const [k, p] of frames.entries()) {
    step(k, frames.length);
    try {
      const f = await frame(await store.raw(p.id)), t = first?.shot?.time && p.shot?.time ? p.shot.time / first.shot.time : 1;
      if (!f.mosaic) { bad++; continue; }
      if (!first || !base || !sum) { first = p; base = { ...f, mosaic: null }; finer = finerOf(f.meta.white); sum = summer(f.mosaic.length, f.meta.black, f.meta.black + CLIP * (f.meta.white - f.meta.black), wantSoft, finer); sum.add(f.mosaic); times.push(1); }
      else if (f.mosaic.length !== base.proxy.length / 4 * 9 || f.meta.cfa !== base.meta.cfa || f.meta.iso !== base.meta.iso || (p.shot?.f || 0) !== (first.shot?.f || 0) || (t !== 1 && f.dr !== base.dr)) differ++;
      else {
        const tr = t !== 1 ? gainOf(base.proxy, f.proxy, f.width, f.height, t) : 1;
        if (Math.hypot(...shiftOf(base.proxy, f.proxy, f.width, f.height, 1 / tr)) > STILL) moved++;
        else { sum.add(f.mosaic, tr); times.push(tr); }
      }
      /** @type {any} */ (f.mosaic.buffer).transfer?.(0);
    } catch { bad++; }
  }
  step(frames.length, frames.length);
  const used = sum?.count || 0, bracket = times.some((t) => t > 1.2);
  if (!first || !base || !sum || used < 2) return { id: '', name: '', used, bracket, moved, differ, bad };
  const meta = stackMeta(base.meta, used, { dr: base.dr, settings: base.settings, ...(base.fuji ? { fuji: base.fuji } : {}), light: sum.light, lift: bracket ? times[Math.floor((times.length - 1) / 2)] : 1, finer });
  const name = `${stem(first.name)} ${bracket ? 'HDR' : ''}×${used}`.replace('  ', ' ');
  const made = await store.addMade(name, pack(sum.done(), meta), first.id, { taken: first.taken + 1, stamp: first.stamp, shot: first.shot });
  changed();
  return { id: made.id, name, used, bracket, moved, differ, bad };
}

/** Handheld X-Trans burst fusion (engine/burst.js `burstSummer`): aligns 2..8 RAF frames onto the exact 6×6 CFA
 * lattice with local Tukey ghost rejection and streams one 80 MB mosaic at a time so mobile RAM stays bounded.
 * Saves a `.stk` raw file beside the frames that opens directly on the render graph (Starfish/Apex V4 + HDR).
 * @param {string[]} ids @param {(k: number, n: number) => void} step
 * @returns {Promise<{ id: string, name: string, used: number, rejected: number, effectiveFrames: number, ghostFraction: number, differ: number, bad: number }>} */
export async function burstOn(ids, step) {
  const frames = /** @type {store.Photo[]} */ (ids.map((id) => store.photos().find((p) => p.id === id)).filter((p) => p && !p.kind)).slice(0, 8);
  let first = /** @type {store.Photo | null} */ (null), base = /** @type {Awaited<ReturnType<typeof frame>> | null} */ (null), sum = /** @type {ReturnType<typeof burstSummer> | null} */ (null);
  let differ = 0, bad = Math.min(ids.length, 8) - frames.length;
  for (const [k, p] of frames.entries()) {
    step(k, frames.length);
    try {
      const f = await frame(await store.raw(p.id));
      if (!f.mosaic) { bad++; continue; }
      const bf = { mosaic: f.mosaic, proxy: f.proxy, width: f.meta.fullWidth, height: f.meta.fullHeight, proxyWidth: f.width, proxyHeight: f.height, exposure: p.shot?.time || 1 };
      if (!first || !base || !sum) {
        first = p; base = { ...f, mosaic: null };
        sum = burstSummer(bf, { ...f.meta, dr: f.dr });
      } else if (f.meta.fullWidth !== base.meta.fullWidth || f.meta.fullHeight !== base.meta.fullHeight || f.meta.cfa !== base.meta.cfa || f.meta.iso !== base.meta.iso) {
        differ++;
      } else {
        sum.add(bf);
      }
      /** @type {any} */ (f.mosaic.buffer).transfer?.(0);
    } catch { bad++; }
  }
  step(frames.length, frames.length);
  const used = sum?.count || 0, rejected = sum?.rejected || 0;
  if (!first || !base || !sum || used < 2) return { id: '', name: '', used, rejected, effectiveFrames: used, ghostFraction: 0, differ, bad };
  const fused = sum.done();
  const meta = { ...fused.meta, dr: base.dr, settings: base.settings, ...(base.fuji ? { fuji: base.fuji } : {}) };
  const name = `${stem(first.name)} Burst×${used}`;
  const made = await store.addMade(name, pack(fused.mosaic, meta), first.id, { taken: first.taken + 1, stamp: first.stamp, shot: first.shot });
  changed();
  return { id: made.id, name, used, rejected, effectiveFrames: fused.effectiveFrames, ghostFraction: fused.ghostFraction, differ, bad };
}
