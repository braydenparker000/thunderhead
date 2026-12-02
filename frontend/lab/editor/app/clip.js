// @ts-check
// An edit copied from one photo and pasted on others (engine/raw/ROADMAP.md stage 4): the way a series shot in
// one light is edited once. Copy takes the open photo's edit; Paste lays it on the open photo as a step of its
// history; the Library pastes it on every photo it is showing. What goes across is what belongs to the look of the
// picture: every adjustment (exposure and white balance too: a series shares them), the profile, the point curve
// and a `.cube` look. What belongs to where the picture is stays the photo's own: its crop, its retouched spots
// and its masks. The copied edit is kept on this phone until another is copied.
import * as photo from './session.js';
import * as store from './store.js';
import * as board from './doc/clipboard.js';
import { ALL_GROUPS } from './doc/groups.js';

// (Since the switch-over the copied edit is doc/clipboard.js's, and Paste on many is its `sync`: pure data, each photo's
// document changed and written without opening it or decoding anything; their tiles follow when each is next opened.)
/** What goes across: the look of the picture, not where it is (crop, spots, masks). */
const LOOK = ALL_GROUPS.filter((g) => !['geometry', 'retouch', 'layers', 'process'].includes(g));
/** @typedef {{ name: string, st: { values: Record<string, number>, wb: string, profile: string, curve: any, cube: string } }} Clip the photo it came from, and the edit (as today's names) */

/** The copied edit, if there is one. @returns {Clip | null} */
export function held() {
  const c = board.held();
  return c ? { name: c.from.name, st: { values: {}, wb: '', profile: '', curve: null, cube: '' } } : null;
}
/** Copies the open photo's edit. */
export function copy() {
  const c = photo.current();
  if (!c) return null;
  const clip = board.copy({ name: c.name, groups: LOOK });
  photo.changed();
  return clip ? held() : null;
}
/** Pastes the copied edit on the open photo, one op. False when there is nothing to paste, or it would change nothing. */
export function paste() { return !!photo.current() && photo.ready && board.paste(); }
/** Pastes the copied edit on many photos as data (doc/clipboard.js `sync`): no photo opened, nothing decoded; each
 * marked edited, its tile made again when it is next opened. `step(k, n)` after each. @param {string[]} ids @param {(k: number, n: number) => void} step */
export async function pasteOn(ids, step) {
  const clip = board.held();
  if (!clip) return { done: 0, bad: ids.length };
  const r = await board.sync(ids, clip, { step });
  await store.updateMany(ids.filter((id) => !r.bad.includes(id) && id !== photo.current()?.id).map((id) => /** @type {[string, any]} */ ([id, { edited: true }]))).catch(() => {});
  return { done: r.done + r.same, bad: r.bad.length };
}

/** The light a shot gathered, as the camera set it (shutter time × ISO ÷ f-number squared); 0 when its Exif does not say. @param {store.Photo['shot']} s */
const gathered = (s) => (s?.time && s?.iso && s?.f ? (s.time * s.iso) / (s.f * s.f) : 0);
/** Evens a series out against the open photo (engine/raw/ROADMAP.md stage 4, "match a series"): each photo given
 * gets the open photo's white balance, and its Exposure set so that the two were, in all, exposed alike: the open
 * photo's Exposure, moved by the stops between how the camera shot the two. So a scene shot at changing shutter
 * speeds comes out as bright in every frame, and one white holds across it. A photo whose Exif does not say how
 * it was shot gets the white balance alone; one of another kind than the open photo (a JPEG beside a RAF, whose
 * numbers mean other things) is left as it is. A step of each photo's history. `step(k, n)` after each. Returns
 * how many were matched in full, how many in white balance only, and how many were left.
 * @param {string[]} ids @param {(k: number, n: number) => void} step */
export async function matchOn(ids, step) {
  const ref = photo.current(), of = (/** @type {string} */ id) => store.photos().find((p) => p.id === id);
  let done = 0, plain = 0, bad = 0;
  if (!ref || !photo.ready) return { done, plain, bad: ids.length };
  const was = ref.id, kind = of(was)?.kind, light = gathered(of(was)?.shot), ev = ref.values.Exposure, white = { Temp: ref.values.Temp, Tint: ref.values.Tint }, name = `Matched · ${photo.stem(ref.name)}`;
  for (const [k, id] of ids.entries()) {
    const p = of(id), mine = gathered(p?.shot);
    if (id !== was && p && p.kind === kind) {
      await photo.open(id, true);
      if (photo.current()?.id === id && photo.ready) {
        const now = photo.state(), next = { ...now, wb: 'Custom', values: { ...now.values, ...white, ...(light && mine ? { Exposure: Math.max(-5, Math.min(5, Math.round((ev + Math.log2(light / mine)) * 100) / 100)) } : {}) } };
        if (JSON.stringify(now) !== JSON.stringify(next)) photo.lay(next, name);
        await photo.saveNow();
        if (light && mine) done++; else plain++;
      } else bad++;
    } else if (id !== was) bad++;
    step(k + 1, ids.length);
  }
  if (was !== photo.current()?.id) await photo.open(was);
  return { done, plain, bad };
}
