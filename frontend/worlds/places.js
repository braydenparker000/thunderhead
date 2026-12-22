// @ts-check
// The places one stands in, the views there, what each holds, and the things in the room that lead to them. Where a
// place's eye is comes with its pictures (the release's `look.json`); here is how it looks from there, what it is
// called, and what a tap on something means. Angles in degrees; yaw 0 is north, clockwise.

import { DEG } from './math.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** A view: the way the eye faces, and either how much it takes in (`fov`, top to bottom) or what it frames: a live
 * surface, `pad` times its size. The eye looks straight at the middle of what it sees, as an eye does, so looking up
 * and down is a turn of the head and nothing slides; only a page read (`wide`) is seen square on, however far down it
 * one reads. @typedef {{ yaw: number, pitch: number, fov?: number, fit?: string, pad?: number, wide?: boolean }} View */
/** @typedef {{ name: string, views: Record<string, View>, first: string }} Place */
/** @typedef {import('/th/contract.js').AppId} AppId */

/** @type {Record<string, Place>} */
export const PLACES = {
  desk: { name: 'Your desk', first: 'desk', views: { desk: { yaw: 0, pitch: 9, fov: 74 } } },
  book: {
    name: 'The book',
    first: 'R',
    views: {
      R: { yaw: 0, pitch: Number.NaN, fit: 'pageR', wide: true },
      L: { yaw: 0, pitch: Number.NaN, fit: 'pageL', wide: true },
      T: { yaw: 0, pitch: Number.NaN, fit: 'pageR', wide: true },
    },
  },
  hall: { name: 'The hall', first: 'banner', views: { banner: { yaw: 180, pitch: 4, fit: 'banner', pad: 1.05 } } },
  organ: { name: 'The organ', first: 'sheet', views: { sheet: { yaw: -45, pitch: -7, fit: 'sheet', pad: 1.06 } } },
  parlour: {
    name: 'The painting',
    first: 'painting',
    views: {
      painting: { yaw: -45, pitch: 0, fit: 'painting', pad: 1.42 },
      guitar: { yaw: 172, pitch: -14, fov: 64 },
    },
  },
  window: { name: 'The great window', first: 'out', views: { out: { yaw: 0, pitch: 13, fov: 74 } } },
  media: { name: 'The window seat', first: 'out', views: { out: { yaw: 135, pitch: 14, fov: 74 } } },
  books: { name: 'The library', first: 'shelves', views: { shelves: { yaw: 45, pitch: 6, fov: 76 } } },
  icons: { name: 'The icons', first: 'icons', views: { icons: { yaw: 0, pitch: 4, fov: 64 } } },
  dome: { name: 'Under the dome', first: 'up', views: { up: { yaw: 0, pitch: 64, fov: 82 } } },
  clock: { name: 'The great clock', first: 'clock', views: { clock: { yaw: 180, pitch: 19, fov: 74 } } },
  gallery: { name: 'The gallery', first: 'down', views: { down: { yaw: 45, pitch: -27, fov: 76 } } },
};

/** What the thing at a place (or at one view there) opens. @type {Record<string, AppId>} */
export const HOLDS = {
  window: 'astra',
  books: 'study',
  media: 'media',
  organ: 'music',
  'parlour/painting': 'photos',
  'parlour/guitar': 'guitar',
};
/** The list of places: what each holds, and where it is. @type {{ go: string, view?: string, name: string,
 *   where?: string, open?: AppId }[]} */
export const ROWS = [
  { go: 'book', name: 'Chat', where: 'the book on your desk' },
  { go: 'book', view: 'L', name: 'Briefing', where: 'its left-hand page' },
  { go: 'window', open: 'astra', name: 'Astra', where: 'the great window' },
  { go: 'books', open: 'study', name: 'Study', where: 'the library' },
  { go: 'media', open: 'media', name: 'My Media', where: 'the window seat' },
  { go: 'organ', open: 'music', name: 'Music', where: 'the organ' },
  { go: 'organ', open: 'podcasts', name: 'Podcasts', where: 'the organ' },
  { go: 'parlour', view: 'painting', open: 'photos', name: 'Photos', where: 'the painting' },
  { go: 'parlour', view: 'guitar', open: 'guitar', name: 'Guitar', where: 'the chair beside it' },
  { go: 'hall', name: 'Menu and Settings', where: 'the banner in the hall' },
  { go: 'desk', name: 'Your desk' },
  { go: 'icons', name: 'The icons' },
  { go: 'dome', name: 'Under the dome' },
  { go: 'clock', name: 'The great clock' },
  { go: 'gallery', name: 'The gallery' },
];
/** @param {{ id: string, view: string }} at */
export const holds = (at) => HOLDS[at.id] ?? HOLDS[`${at.id}/${at.view}`] ?? null;
/** What a place is called. @param {{ id: string, view: string }} at */
export const nameOf = (at) => (at.id === 'parlour' && at.view === 'guitar' ? 'The guitar' : PLACES[at.id].name);

/** What a tap can land on: a ball round each thing, the place it leads to and the view there. The room's own things
 * are out of reach from the hall and the hall's from the room, but for the doors between them.
 * @type {{ id: string, at: Vec3, r: number, place: string, view?: string }[]} */
export const THINGS = [
  { id: 'book', at: [0, 1.33, 6.34], r: 0.42, place: 'book' },
  { id: 'window', at: [0, 8.6, -12.2], r: 4.4, place: 'window' },
  { id: 'icons', at: [0, 2.3, -13.2], r: 1.7, place: 'icons' },
  { id: 'library', at: [10.2, 2.6, -10.2], r: 3, place: 'books' },
  { id: 'windowseat', at: [9.6, 3.6, 9.6], r: 2.6, place: 'media' },
  { id: 'painting', at: [-11.755, 1.88, 6.616], r: 1, place: 'parlour', view: 'painting' },
  { id: 'guitar', at: [-9.3, 0.95, 10.18], r: 0.75, place: 'parlour', view: 'guitar' },
  { id: 'organ', at: [-10.1, 3.4, -10.1], r: 3.2, place: 'organ' },
  { id: 'clock', at: [0, 7.42, 13.25], r: 1.7, place: 'clock' },
  { id: 'doors', at: [0, 2.6, 13.6], r: 2.2, place: 'hall' },
  { id: 'banner', at: [0, 2.06, 22.72], r: 1.35, place: 'hall' },
  { id: 'dome', at: [0, 24, 0], r: 6, place: 'dome' },
];
/** South of this is the hall. */
const SILL = 13;

/**
 * What the ray from an eye points at: the thing it passes nearest the middle of, for its size (a little beyond its
 * edge still counts), the nearer of two as near. @param {number[]} eye @param {number[]} d the ray, any length
 */
export function thingAt(eye, d) {
  const L = Math.hypot(d[0], d[1], d[2]);
  let best = null;
  let least = 1.12;
  for (const t of THINGS) {
    if (t.id !== 'doors' && t.at[2] > SILL !== eye[2] > SILL && t.id !== 'clock') continue;
    if (t.id === 'clock' && eye[2] > SILL) continue;
    const v = [t.at[0] - eye[0], t.at[1] - eye[1], t.at[2] - eye[2]];
    const far = Math.hypot(v[0], v[1], v[2]);
    if (far < 0.2) continue;
    const cos = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (far * L);
    const off = Math.acos(Math.max(-1, Math.min(1, cos)));
    // small far-off things take a fingertip's width all the same
    const size = Math.max(Math.asin(Math.min(1, t.r / far)), 3.2 * DEG);
    const k = off / size + far * 0.004;
    if (k < least) {
      least = k;
      best = t;
    }
  }
  return best;
}

/** @typedef {{ yaw: number, pitch: number, tan: number, cx: number, cy: number }} Aim the way faced (degrees), the
 *   tangent of half the height taken in, and what the screen's middle looks at, off the axis, in the same measure */

/**
 * A view as the camera takes it.
 * @param {View} v @param {import('./around.js').PlaceSpec} spec
 * @param {Record<string, import('./surfaces.js').MeshDef>} live
 * @param {{ w: number, h: number, top: number, bottom: number }} screen CSS px, and what covers its head and foot
 * @returns {Aim}
 */
export function aim(v, spec, live, screen) {
  let yaw = v.yaw;
  let pitch = Number.isNaN(v.pitch) ? (spec.tilt ?? 0) : v.pitch;
  const aspect = screen.w / screen.h;
  if (!v.fit) {
    const tan = Math.tan((Math.min(v.fov ?? 76, aspect > 0.75 ? 62 : 180) * DEG) / 2);
    return { yaw, pitch, tan, cx: 0, cy: 0 };
  }
  const free = Math.max(0.3, (screen.h - screen.top - screen.bottom) / screen.h);
  const lift = (screen.bottom - screen.top) / screen.h;
  const def = live[v.fit];
  const pad = v.pad ?? 1;
  let box = bounds(def, spec.eye, yaw, pitch);
  const middle = () => [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2];
  const half = () => [((box[1] - box[0]) / 2) * pad, ((box[3] - box[2]) / 2) * pad];
  if (v.wide) {
    // a page is read at the width of the screen; on a wide one, whole
    const [w, h] = half();
    const tan = Math.min(w / aspect, h / free);
    const [cx, cy] = middle();
    // a page a little taller than the screen shows its foot, where one writes; a shorter one, all of it
    return { yaw, pitch, tan, cx, cy: tan * free < h ? box[2] + tan * (1 - (2 * screen.bottom) / screen.h) : cy - lift * tan };
  }
  // the head turned to face it, a few times over: what it frames is another shape from each angle
  let tan = 1;
  for (let k = 0; k < 4; k++) {
    const [w, h] = half();
    tan = Math.max(w / aspect, h / free);
    const [cx, cy] = middle();
    yaw += Math.atan(cx) / DEG;
    pitch += Math.atan(cy - lift * tan) / DEG;
    box = bounds(def, spec.eye, yaw, pitch);
  }
  return { yaw, pitch, tan, cx: 0, cy: 0 };
}
/** How far a surface reaches to each side of the way faced, as tangents: left, right, foot, head.
 * @param {import('./surfaces.js').MeshDef} def @param {number[]} eye @param {number} yaw @param {number} pitch */
export function bounds(def, eye, yaw, pitch) {
  const [cy, sy] = [Math.cos(yaw * DEG), Math.sin(yaw * DEG)];
  const [cp, sp] = [Math.cos(pitch * DEG), Math.sin(pitch * DEG)];
  const b = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const at of def.pos) {
    const p = at.map((n, k) => n - eye[k]);
    const x = p[0] * cy + p[2] * sy;
    const f = p[0] * sy - p[2] * cy;
    const z = f * cp + p[1] * sp;
    const y = p[1] * cp - f * sp;
    if (z <= 0.01) continue;
    b[0] = Math.min(b[0], x / z);
    b[1] = Math.max(b[1], x / z);
    b[2] = Math.min(b[2], y / z);
    b[3] = Math.max(b[3], y / z);
  }
  return b;
}
