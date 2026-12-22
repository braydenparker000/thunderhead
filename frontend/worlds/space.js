// @ts-check
// Worlds Without Number, drawn by the phone. Standing in a place one sees its finished pictures, path-traced from
// exactly there (around.js); going to another, one glides through the live room (room.js) along a walked path
// (path.js), the pictures of both ends painted onto it, and may turn back or change one's mind on the way. The
// pictures come first, so home shows at once; the live room follows in the background, and until it has (or where
// motion is not wanted) one place dissolves into the next. The app's own surfaces, the flames, the dust and the
// clock's hands live over both. This module holds the camera, the hand's look around, and the frame.

import { Around, axesOf, FACES } from './around.js';
import { breath, decode, gunzip, picture, programs, quad, texture, unpack } from './gl.js';
import { DEG, mat4, multiply, wrap } from './math.js';
import { lateness, lights, moon, NEAREST } from './night.js';
import { ahead, bend, route, walk } from './path.js';
import { aim, INTO, PLACES, thingAt } from './places.js';
import { createRoom } from './room.js';
import * as S from './shaders.js';
import { createSurfaces } from './surfaces.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {import('./places.js').Aim} Aim */
/** @typedef {import('./path.js').Route} Route */
/** @typedef {{ from: { id: string, view: string, aim: Aim }, to: { id: string, view: string }, way: Route, t: number,
 *   e: number, dir: number, rate: number, fast: number, secs: number, back: { id: string, view: string } | null,
 *   ahead: (e: number) => { yaw: number, pitch: number }, look: number, out: number, end: number, into: number,
 *   carry: { v: Vec3, yaw: number, pitch: number, s: number } | null }} Trip */

const NEAR = 0.04;
const FAR = 6000;
/** Dots per CSS px: standing still, as sharp as the phone's screen; gliding, what it can draw smoothly. */
const SHARP = 2.625;
const SMOOTH = { most: 2.3, first: 1.8, least: 1 };
/** How near one may look, and how long a finger rests on a thing before it opens (ms): the ring round it begins to
 * fill after the first moment. */
const ZOOM = { least: 0.8, most: 3.4, page: 2.4 };
const HOLD = { ring: 130, open: 640 };
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;
const ease = (/** @type {number} */ x) => x * x * (3 - 2 * x);
const clamp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) =>
  Math.max(a, Math.min(b, x));

/**
 * @param {{ canvas: HTMLCanvasElement, blob: (path: string) => Promise<Blob>, at?: { id: string, view?: string,
 *   yaw?: number, pitch?: number }, still?: boolean, jump?: boolean, live?: () => boolean,
 *   on: (type: string, e?: any) => void }} o
 *   `still`: the candles and the dust hold still; `jump`: places dissolve into one another, for one whom motion
 *   troubles; `live()`: whether the room itself may be fetched now.
 *   Events: 'progress' (0 to 1, the first picture), 'arrive' ({ id, view }), 'leave' ({ from, to }), 'turn' ({ to }),
 *   'tap' ({ thing, x, y }), 'press' (a finger is resting: { thing, x, y, ms } until it counts as a hold), 'unpress',
 *   'hold' ({ thing, x, y }), 'look', 'pinch', 'keys' (px a keyboard covers), 'live' (the room is ready), 'error'.
 */
export async function createSpace({
  canvas,
  blob,
  at: start = { id: 'desk' },
  still = false,
  jump = false,
  live = () => true,
  on,
}) {
  const gl = /** @type {WebGL2RenderingContext} */ (
    canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })
  );
  if (!gl) throw new Error('worlds: no WebGL2');
  // distances are kept as half floats; a phone that cannot draw them dissolves between places instead
  const floats = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  gl.getExtension('EXT_texture_filter_anisotropic');
  let gone = false;
  const alive = () => !gone && !gl.isContextLost();

  // --- the release's own table of contents, and the first place's pictures side by side ------------------------
  /** @type {Map<string, Around>} */
  const arounds = new Map();
  const packs = /** @type {Map<string, Promise<Blob>>} */ (new Map());
  const pack = (/** @type {string} */ id) => {
    let p = packs.get(id);
    if (!p) {
      p = blob(`still/${id}.bin`);
      p.catch(() => {}).then(() => packs.delete(id));
      packs.set(id, p);
    }
    return p;
  };
  const first = PLACES[start.id] ? start.id : 'desk';
  void pack(first).catch(() => {});
  const head = await unpack(await blob('room/look.bin'));
  /** @type {import('./room.js').Look} */
  const look = JSON.parse(new TextDecoder().decode(await gunzip(/** @type {Blob} */ (head.get('look.json.gz')))));
  const [film, disc] = await Promise.all(
    ['film.webp', 'moon.webp'].map((n) => decode(/** @type {Blob} */ (head.get(n))).then((b) => picture(gl, b, { mips: n === 'moon.webp' }))),
  );
  const none = texture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  on('progress', 0.12);
  const q = quad(gl);
  const [pic, out_, surf, leaf] = await programs(gl, [
    [S.PICTURE_VERT, S.pictureFrag(false)],
    [S.PICTURE_VERT, S.pictureFrag(true)],
    [S.SURFACE_VERT, S.SURFACE_FRAG],
    [S.SURFACE_VERT, S.LEAF_FRAG],
  ]);
  const pics = [pic, out_];
  const room = createRoom(gl, look, film, q);
  await room.begin();
  const surfaces = createSurfaces(gl, surf, leaf);
  if (!alive()) throw new Error('worlds: the drawing context was lost');

  // --- where one stands and looks -------------------------------------------------------------------------------
  /** @type {Record<string, Vec3>} */
  const eyes = Object.fromEntries(Object.entries(look.places).map(([k, p]) => [k, /** @type {Vec3} */ (p.eye)]));
  const known = (/** @type {string} */ id) => Boolean(PLACES[id] && look.places[id]);
  let here = {
    id: first,
    view: start.view && PLACES[first].views[start.view] ? start.view : PLACES[first].first,
  };
  /** @type {Trip | null} */
  let trip = null;
  /** @type {{ id: string, view: string } | null} asked for before the way there could be drawn */
  let later = null;
  /** a change of view in the same place: from this aim, how far along @type {{ from: Aim, t: number, secs: number } | null} */
  let shift = null;
  /** one place dissolving into another: what it was
   * @type {{ around: Around, aim: Aim, look: number[], t: number, from: { id: string, view: string } } | null} */
  let gonePlace = null;
  /** the hand's look around, off the view's own way (degrees), and how fast it is still turning */
  const eye = { yaw: start.yaw ?? 0, pitch: start.pitch ?? 0, vy: 0, vp: 0, held: false };
  /** how near one looks, by two fingers; over the open book also where on the page (x and y, as tangents) */
  const near = { zoom: 1, x: 0, y: 0, held: false };
  /** the head comes to rest after a walk: seconds since one stopped, or under nought */
  let nod = -1;
  /** the push toward what is about to open (0 to 1) */
  const push = { now: 0, to: 0 };
  let pos = /** @type {Vec3} */ ([...eyes[first]]);
  /** @type {Vec3} */
  let vel = [0, 0, 0];
  const screen = { w: 1, h: 1, top: 0, bottom: 0, dots: 1 };
  /** what covers the screen's foot (the ask bar, a keyboard), eased @type {{ now: number, to: number }} */
  const foot = { now: 0, to: 0 };
  const aimAt = (/** @type {{ id: string, view: string }} */ p) => {
    const v = PLACES[p.id].views[p.view];
    // only a framed thing moves up for what covers the foot: a wide view just goes on under it, and the book's page
    // lies still and writes higher up instead
    const framed = v.fit && !v.wide;
    return aim(v, look.places[p.id], look.live, {
      ...screen,
      bottom: framed ? foot.now : 0,
      top: framed ? screen.top : 0,
    });
  };
  const page = () => Boolean(PLACES[here.id].views[here.view].wide) && !trip;
  /** An aim as near as one has drawn it. @param {Aim} a @returns {Aim} */
  const nearer = (a) => {
    if (near.zoom === 1) return a;
    const tan = a.tan / near.zoom;
    if (!page()) return { ...a, tan };
    const [w, h] = [((a.tan - tan) * screen.w) / screen.h, a.tan - tan];
    near.x = clamp(near.x, -Math.max(0, w), Math.max(0, w));
    near.y = clamp(near.y, -Math.max(0, h), Math.max(0, h));
    return { ...a, tan, cx: a.cx + near.x, cy: a.cy + near.y };
  };
  /** @type {Aim} */
  let now = { yaw: 0, pitch: 0, tan: 1, cx: 0, cy: 0 };
  let was = now;
  /** @param {Aim} a @param {Aim} b @param {number} t @returns {Aim} */
  const between = (a, b, t) => ({
    yaw: a.yaw + (((b.yaw - a.yaw + 540) % 360) - 180) * t,
    pitch: mix(a.pitch, b.pitch, t),
    tan: mix(a.tan, b.tan, t),
    cx: mix(a.cx, b.cx, t),
    cy: mix(a.cy, b.cy, t),
  });

  // --- the camera as the frame needs it -------------------------------------------------------------------------
  const cam = {
    P: mat4(),
    V: mat4(),
    PV: mat4(),
    right: [1, 0, 0],
    up: [0, 1, 0],
    back: [0, 0, 1],
    tx: 1,
    ty: 1,
    cx: 0,
    cy: 0,
  };
  /** @param {Vec3} p @param {Aim} a @param {number[]} turn @param {typeof cam} c */
  function camera(p, a, turn, c) {
    const pitch = clamp(a.pitch + turn[1], -88, 88);
    const { right, up, back } = axesOf({ eye: p, yaw: a.yaw + turn[0], tilt: pitch, seen: [], clock: 0 });
    c.ty = a.tan;
    c.tx = (a.tan * screen.w) / screen.h;
    c.cx = a.cx;
    c.cy = a.cy;
    c.right = right;
    c.up = up;
    c.back = back;
    const { P, V } = c;
    P.fill(0);
    P[0] = 1 / c.tx;
    P[5] = 1 / c.ty;
    P[8] = c.cx / c.tx;
    P[9] = c.cy / c.ty;
    P[10] = (FAR + NEAR) / (NEAR - FAR);
    P[11] = -1;
    P[14] = (2 * FAR * NEAR) / (NEAR - FAR);
    for (let k = 0; k < 3; k++) {
      V[k * 4] = right[k];
      V[k * 4 + 1] = up[k];
      V[k * 4 + 2] = back[k];
    }
    V[3] = V[7] = V[11] = 0;
    const d = (/** @type {number[]} */ u) => -(u[0] * p[0] + u[1] * p[1] + u[2] * p[2]);
    V[12] = d(right);
    V[13] = d(up);
    V[14] = d(back);
    V[15] = 1;
    multiply(c.PV, P, V);
    return c;
  }
  /** The ray through a point of the canvas (CSS px). @param {number} x @param {number} y */
  const rayAt = (x, y) => {
    const a = ((2 * x) / screen.w - 1) * cam.tx + cam.cx;
    const b = (1 - (2 * y) / screen.h) * cam.ty + cam.cy;
    return [0, 1, 2].map((k) => cam.right[k] * a + cam.up[k] * b - cam.back[k]);
  };
  /** @param {number[]} p */
  const toScreen = (p) => {
    const m = cam.PV;
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return {
      x: (((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w + 1) / 2) * screen.w,
      y: ((1 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) / 2) * screen.h,
      front: w > 0.01,
    };
  };

  // --- the picture's size: as tall as the screen has been at this width, so a keyboard only covers it -----------
  const tall = new Map();
  let smooth = Math.min(devicePixelRatio || 1, SMOOTH.first);
  let dirty = true;
  const host = /** @type {HTMLElement} */ (canvas.parentElement ?? canvas);
  /** What the canvas's own box is; asked for only when something may have changed it. */
  function measure() {
    const w = Math.max(1, host.clientWidth || innerWidth);
    const h = Math.max(1, host.clientHeight || innerHeight);
    const top = Math.max(tall.get(w) ?? 0, h);
    tall.set(w, top);
    screen.w = w;
    screen.h = top;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${top}px`;
    const seen = Math.min(h, globalThis.visualViewport?.height ?? h);
    const keys = Math.max(0, top - seen);
    if (keys !== covered.keys) {
      covered.keys = keys;
      on('keys', keys);
    }
    cover_();
    dirty = true;
    wake(400);
  }
  const covered = { keys: 0, bar: 0 };
  function cover_() {
    foot.to = Math.max(covered.keys, covered.bar);
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
  ro?.observe(host);
  const vv = globalThis.visualViewport;
  vv?.addEventListener('resize', measure);
  /** @param {number} dots */
  function sizeTo(dots) {
    const w = Math.max(1, Math.round(screen.w * dots));
    const h = Math.max(1, Math.round(screen.h * dots));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    screen.dots = h / screen.h;
  }

  // --- the pictures of the places near at hand -------------------------------------------------------------------
  /** @param {string} id */
  const around = (id) => {
    let a = arounds.get(id);
    if (!a) {
      a = new Around(gl, id, look.places[id], pack(id));
      a.letter(sealed);
      const mine = a;
      a.opened.catch((e) => {
        if (arounds.get(id) === mine) {
          arounds.delete(id);
          mine.drop();
        }
        if (alive()) on('error', e);
      });
      arounds.set(id, a);
    }
    return a;
  };
  /** Lets go of every place's pictures but these. @param {string[]} ids */
  const keep = (ids) => {
    for (const [id, a] of arounds)
      if (!ids.includes(id) && gonePlace?.around !== a) {
        arounds.delete(id);
        a.drop();
      }
  };

  // --- drawing only while something moves, and gently while nothing does ----------------------------------------
  let raf = 0;
  let last = performance.now();
  let drawn = 0;
  let busy = 0;
  let paused = false;
  let quiet = false;
  let failed = false;
  const wake = (/** @type {number} */ ms = 0) => {
    busy = Math.max(busy, performance.now() + ms);
    if (!raf && !paused && !gone) raf = requestAnimationFrame(frame);
  };
  const seconds = () => (still ? 0 : performance.now() / 1000);
  /** how each place's still picture stands over the live room, 0 to 1 */
  let fade = 0;
  let shown = false;
  const speed = { sum: 0, n: 0, last: 0 };

  /** @param {number} t */
  function frame(t) {
    raf = 0;
    if (paused || gone) return;
    raf = requestAnimationFrame(frame);
    const moving = Boolean(trip || shift || gonePlace) || t < busy || push.now !== push.to || foot.now !== foot.to;
    // walking, 60 a second on a 120 Hz screen: the time goes to the picture
    if (trip && t - drawn < 10.5) return;
    const gap = moving ? 0 : still ? 1e9 : quiet ? 80 : 40;
    if (!dirty && t - drawn < gap - 4) return;
    if (gl.isContextLost()) return;
    drawn = t;
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
    last = t;
    dirty = false;
    try {
      step(dt);
      draw(dt);
    } catch (e) {
      if (!failed) on('error', e);
      failed = true;
    }
  }

  /** Moves everything on by `dt` seconds. @param {number} dt */
  function step(dt) {
    if (!eye.held) {
      eye.yaw += eye.vy * dt * 60;
      eye.pitch += eye.vp * dt * 60;
      const f = Math.exp(-dt * 4.2);
      eye.vy = Math.abs(eye.vy) < 0.002 ? 0 : eye.vy * f;
      eye.vp = Math.abs(eye.vp) < 0.002 ? 0 : eye.vp * f;
      if (eye.vy || eye.vp) wake(60);
    }
    const toward = (/** @type {{ now: number, to: number }} */ s, /** @type {number} */ rate, small = 0.002) => {
      const d = s.to - s.now;
      s.now = Math.abs(d) < small || jump ? s.to : s.now + d * (1 - Math.exp(-rate * dt));
    };
    toward(push, 7);
    toward(foot, 11, 0.4);
    let p = eyes[here.id];
    let a;
    if (!near.held && near.zoom < 1) {
      near.zoom = near.zoom > 0.997 ? 1 : 1 - (1 - near.zoom) * Math.exp(-dt * 9);
      wake(60);
    }
    if (trip) {
      const k = trip;
      k.rate += clamp(k.dir * k.fast - k.rate, -dt / 0.4, dt / 0.4);
      k.t = clamp(k.t + (k.rate * dt) / k.secs, 0, 1);
      const e = k.t ** 3 * (k.t * (k.t * 6 - 15) + 10);
      k.e = e;
      p = k.way.at(e);
      const s = ease(e);
      // first one turns to where one is going, then walks looking ahead, and turns to the place as one comes to it
      const to = aimAt(k.to);
      const way = k.ahead(e);
      const off = ease(clamp(k.t / k.out, 0, 1)) * k.look;
      const come = ease(clamp((k.t - 1 + k.into) / k.into, 0, 1));
      a = between(k.from.aim, to, s);
      a.yaw = mix(mix(k.from.aim.yaw, way.yaw, off), k.end, come);
      a.pitch = mix(mix(k.from.aim.pitch, way.pitch, off), to.pitch, come);
      // the step in one's walk, hardly there
      const pace = k.t * k.t * (1 - k.t) * (1 - k.t) * 16 * Math.min(1, k.way.length / 6);
      p = /** @type {Vec3} */ ([p[0], p[1] + Math.sin(k.t * k.secs * 11) * 0.007 * pace, p[2]]);
      if (k.carry) {
        // a change of mind keeps the way it was going for a moment
        const c = k.carry;
        c.s += dt;
        const g = c.s * Math.exp(-c.s / 0.8);
        p = /** @type {Vec3} */ (p.map((v, i) => v + c.v[i] * g * (1 - e)));
        if (p[1] < 4) p[1] = mix(p[1], Math.max(p[1], 1.42), (1 - e) * (1 - Math.exp(-c.s * c.s * 5)));
        a.yaw += c.yaw * g * (1 - s);
        a.pitch += c.pitch * g * (1 - s);
      }
      if (!eye.held) {
        const f = Math.exp(-dt * 1.6);
        eye.yaw = (wrap(eye.yaw * DEG) / DEG) * f;
        eye.pitch *= f;
      }
      if ((k.t >= 1 && k.dir > 0) || (k.t <= 0 && k.dir < 0)) {
        const at = k.dir > 0 ? k.to : { id: k.from.id, view: k.from.view };
        if (k.way.length > 2.5) nod = 0;
        trip = null;
        here = at;
        p = eyes[here.id];
        a = aimAt(here);
        settle();
      }
    } else if (shift) {
      shift.t = Math.min(1, shift.t + dt / shift.secs);
      a = between(shift.from, aimAt(here), ease(shift.t));
      if (shift.t >= 1) shift = null;
    } else a = aimAt(here);
    if (gonePlace) {
      gonePlace.t = Math.min(1, gonePlace.t + dt / 0.75);
      if (gonePlace.t >= 1) {
        gonePlace = null;
        settle();
      }
    }
    if (nod >= 0) {
      nod += dt;
      a = { ...a, pitch: a.pitch - 0.42 * Math.exp(-5 * nod) * Math.sin(8 * nod) };
      if (nod > 1.1 || trip) nod = -1;
      wake(60);
    }
    a = nearer(a);
    if (push.now) {
      const k = ease(push.now);
      a = { ...a, tan: a.tan * (1 - 0.42 * k) };
      const into = trip ? null : INTO[here.id];
      if (into) {
        // the head turns to it as one leans in
        const [x, y, z] = [into[0] - p[0], into[1] - p[1], into[2] - p[2]];
        a.yaw += (wrap(Math.atan2(x, -z) - (a.yaw + eye.yaw) * DEG) / DEG) * k;
        a.pitch += (Math.atan2(y, Math.hypot(x, z)) / DEG - a.pitch - eye.pitch) * k;
      }
    }
    eye.pitch = clamp(eye.pitch, -86 - a.pitch, 86 - a.pitch);
    const w = Math.max(dt, 0.004);
    vel = /** @type {Vec3} */ (p.map((v, i) => clamp((v - pos[i]) / w, -6, 6)));
    pos = p;
    was = now;
    now = a;
    rate.yaw = (((now.yaw - was.yaw + 540) % 360) - 180) / w;
    rate.pitch = (now.pitch - was.pitch) / w;
  }
  const rate = { yaw: 0, pitch: 0 };
  /** Come to a place: only its own pictures stay. */
  function settle() {
    keep([here.id]);
    around(here.id);
    wake(1500);
    on('arrive', { ...here });
  }
  /** The candles' own flicker: the whole room's, and the desk's, the altar's, the crown's and the rest's. */
  function flicker() {
    if (still) return { all: 1, live: [0, 0, 0, 0] };
    const t = seconds();
    const { sin } = Math;
    const n = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c) =>
      0.5 * sin(t * a + b) + 0.3 * sin(t * a * 2.17 + c) + 0.2 * sin(t * a * 5.3 + b * c);
    const draught = 0.5 + 0.5 * sin(t * 0.23) * sin(t * 0.117 + 2);
    return {
      all: 1 + 0.022 * sin(t * 2.3) + 0.016 * sin(t * 5.1 + 1) + 0.01 * sin(t * 11.7),
      live: [
        0.085 * n(3.1, 0, 1.3) * (0.5 + draught),
        0.06 * n(2.6, 2.1, 4),
        0.034 * n(1.7, 4.4, 0.6),
        0.026 * n(2.1, 1.2, 2.9),
      ],
    };
  }

  /** The night as it is now: worked out afresh a few times a minute, and its travelling lights every frame.
   * @type {import('./night.js').Night} */
  const night = { late: 0, moon: moon(new Date()), lights: new Float32Array(NEAREST * 4), time: 0, disc };
  let told = Number.NEGATIVE_INFINITY;
  function hour() {
    const t = performance.now();
    if (t - told > 5000) {
      told = t;
      const d = new Date();
      const late = lateness(d);
      // what the walls are painted with on a walk was laid in at another hour
      if (Math.abs(late - laid) > 0.08) {
        laid = late;
        for (const s of room.slots) s.laid.clear();
      }
      night.late = late;
      night.moon = moon(d);
    }
    night.time = seconds();
    lights(night.time, cam.back.map((v) => -v), night.lights);
  }
  let laid = lateness(new Date());
  let sealed = false;
  /** What the live room is painted with: the places at both ends, taken in and measured a piece a frame.
   * @param {number} dt */
  function slotsFor(dt) {
    const ids = trip ? [trip.from.id, trip.to.id].filter(Boolean) : [here.id];
    for (const id of ids) {
      if (room.slots.some((s) => s.id === id)) continue;
      const s = room.slots.filter((x) => !ids.includes(x.id)).sort((x, y) => x.w - y.w)[0];
      if (s && s.w < 0.02) s.take(id, look.places[id]);
    }
    let did = false;
    for (const s of room.slots) {
      if (!ids.includes(s.id) || did) continue;
      const a = arounds.get(s.id);
      const k = a && FACES.find((n) => a.faces[n] && !a.faces[n].bitmap && !s.laid.has(n));
      if (a && k) {
        s.lay(a, k, room.copy, q, night.late, none);
        did = true;
      } else if (s.left.length) {
        s.measure(room.measure);
        did = true;
      }
    }
    const e = trip ? ease(trip.t) : 0;
    const part = (/** @type {number} */ a, /** @type {number} */ b) => ease(clamp((e - a) / (b - a), 0, 1));
    for (const s of room.slots) {
      s.up = s.whole ? Math.min(1, s.up + dt / 0.5) : 0;
      const on_ = !ids.includes(s.id) ? 0 : !trip ? 1 : s.id === trip.from.id ? 1 - part(0.12, 0.85) : part(0.15, 0.88);
      s.w += clamp(s.up * on_ - s.w, -dt / 0.55, dt / 0.55);
    }
    if (did) wake(60);
  }

  /** @param {number} dt */
  function draw(dt) {
    // pictures on their way to the graphics card, a strip a frame
    for (const a of arounds.values())
      if (a.left.length) {
        a.feed();
        wake(60);
        break;
      }
    const a = arounds.get(here.id);
    const standing = !trip && Boolean(a?.ready);
    const wasFull = fade >= 1;
    if (!trip && !gonePlace)
      fade = standing ? (room.ready && shown ? Math.min(1, fade + dt / 0.7) : 1) : Math.max(0, fade - dt / 0.35);
    else if (trip) fade = Math.max(0, fade - dt / 0.35);
    const full = fade >= 1 && standing && !gonePlace;
    if (full !== wasFull || (fade > 0 && fade < 1)) wake(60);
    if (room.ready) slotsFor(dt);

    const moving = Boolean(trip) || (room.ready && !full && !gonePlace);
    sizeTo(moving ? smooth : Math.min(devicePixelRatio || 1, SHARP));
    if (trip) pace(dt);
    else speed.n = 0;
    camera(pos, now, [eye.yaw, eye.pitch], cam);
    const f = flicker();
    const time = seconds();
    hour();
    const shot = { flick: f.all, live: f.live, none, night };
    const m = {
      viewProj: cam.PV,
      eye: pos,
      right: cam.right,
      up: cam.up,
      back: cam.back,
      rays: [
        cam.right.map((v) => v * cam.tx),
        cam.up.map((v) => v * cam.ty),
        [0, 1, 2].map((k) => cam.right[k] * cam.cx + cam.up[k] * cam.cy - cam.back[k]),
      ],
      dots: ((canvas.height / 2) * 1) / cam.ty,
      flick: f.all,
      time,
      door: doorNow(),
      pixel: (2 * cam.ty) / canvas.height,
      night,
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.depthMask(true);
    gl.clearColor(0.006, 0.005, 0.004, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const spec = look.places[here.id];
    const slot = room.slots.find((s) => s.id === here.id && !s.left.length) ?? null;
    const far = slot ? { tex: slot.far, from: slot.spec.eye, turn: slot.turn } : null;
    const surface = { viewProj: cam.PV, flick: f.all, film, place: here.id, far, late: night.late };

    if (gonePlace && a) {
      // the place left, and the new one coming up over it
      const old = gonePlace;
      const c = camera(/** @type {Vec3} */ (old.around.spec.eye), old.aim, old.look, other);
      const share = ease(old.t);
      if (old.around.ready) old.around.draw(pics, q, { ...shot, viewProj: c.PV, fade: 1 });
      surfaces.draw({
        ...surface,
        viewProj: c.PV,
        place: old.around.id,
        far: null,
        still: true,
        fade: 1 - share,
      });
      if (a.ready) a.draw(pics, q, { ...shot, viewProj: cam.PV, fade: share });
      else old.t = Math.min(old.t, 0.001);
      room.show(spec.seen, night.late);
      surfaces.draw({ ...surface, still: true, fade: share });
      room.alive(m, { still: true, at: here.id, gain: share, clock: spec.clock > 0.4, dust: !still });
    } else if (full && a) {
      a.draw(pics, q, { ...shot, viewProj: cam.PV, fade: 1 });
      surfaces.draw({ ...surface, still: true, fade: 1 });
      room.show(spec.seen, night.late);
      room.alive(m, { still: true, at: here.id, clock: spec.clock > 0.4, dust: !still });
    } else if (room.ready) {
      room.draw(m);
      if (fade > 0 && a?.ready) a.draw(pics, q, { ...shot, viewProj: cam.PV, fade: ease(fade) });
      surfaces.draw({ ...surface, still: false, fade: 1 });
      room.show(null, night.late);
      room.alive(m, { still: false, at: here.id, dust: !still });
    }
    if (standing && !shown) {
      shown = true;
      on('shown');
    }
    if (later && !trip && !gonePlace) {
      const to = later;
      later = null;
      go(to.id, to.view);
    }
  }
  const other = { ...cam, P: mat4(), V: mat4(), PV: mat4() };
  /** How far the great doors stand open: wide while one is in the hall or on the way through, else shut. */
  let door = look.places[first].door ?? 0;
  function doorNow() {
    const need = (/** @type {string} */ id) => look.places[id]?.door ?? 0;
    if (!trip) {
      door = need(here.id);
      return door;
    }
    const [a, b] = [need(trip.from.id), need(trip.to.id)];
    // they swing while one is still well away from them, and shut once one is well past
    const e = trip.e;
    const inHall = pos[2] > 13;
    const to = a === b ? a : b > a ? ease(clamp((e - 0.05) / 0.4, 0, 1)) : 1 - ease(clamp((e - 0.55) / 0.4, 0, 1));
    door = inHall ? 1 : Math.abs(to - door) > 0.02 ? door + clamp(to - door, -0.03, 0.03) : to;
    return door;
  }
  /** Gliding drawn as sharp as this phone can keep smooth: measured as it goes. @param {number} dt */
  function pace(dt) {
    if (speed.n++ < 6) {
      speed.sum = 0;
      return;
    }
    speed.sum += dt;
    if (speed.n % 12) return;
    const each = speed.sum / 12;
    speed.sum = 0;
    if (each > 1 / 38 && smooth > SMOOTH.least) smooth = Math.max(SMOOTH.least, smooth * 0.86);
    else if (
      each < 1 / 56 &&
      smooth < Math.min(devicePixelRatio || 1, SMOOTH.most) &&
      performance.now() - speed.last > 4000
    ) {
      smooth = Math.min(devicePixelRatio || 1, SMOOTH.most, smooth * 1.08);
      speed.last = performance.now();
    }
  }

  // --- going somewhere ---------------------------------------------------------------------------------------------
  /** Across the hall and out of the doors in under five seconds; a step to the book in a little over one. */
  const seconds_ = (/** @type {number} */ effort) => 1.25 + 3.4 * (1 - Math.exp(-effort / 13));
  /** How one looks about on a walk: how much ahead (a step or two is taken without turning), how long the turn out
   * and the turn in take, and which way round one ends.
   * @param {Route} way @param {number} yaw @param {{ id: string, view: string }} to */
  function gaze(way, yaw, to) {
    const f = ahead(way, yaw);
    const look_ = ease(clamp((way.length - 2.4) / 2.6, 0, 1));
    const last = mix(yaw, f(1).yaw, look_);
    const turn = (((aimAt(to).yaw - last) % 360) + 540) % 360;
    const end = last + turn - 180;
    return {
      ahead: f,
      look: look_,
      out: clamp((Math.abs(f(0.1).yaw - yaw) / 180) * 0.6, 0.24, 0.52),
      end,
      into: mix(1, clamp((Math.abs(end - last) / 180) * 0.7, 0.42, 0.68), look_),
    };
  }
  /**
   * Goes to a place, or to another view of this one. On the way, changes course.
   * @param {string} id @param {string} [view]
   */
  function go(id, view) {
    if (!known(id) || gone) return false;
    const to = { id, view: view && PLACES[id].views[view] ? view : PLACES[id].first };
    push.to = 0;
    if (trip) {
      if (trip.to.id === id) {
        // asked for again on the way there: a quicker step
        if (trip.dir > 0 && trip.to.view === to.view) trip.fast = 2.4;
        else if (trip.to.view !== to.view) trip.end = gaze(trip.way, trip.from.aim.yaw, to).end;
        trip.to = to;
        trip.dir = 1;
        on('turn', { to });
      } else if (!trip.carry && trip.from.id === id) {
        trip.dir = -1;
        on('turn', { to: trip.from });
      } else change(to);
      wake(200);
      return true;
    }
    if (here.id === id) {
      if (here.view === to.view && !eye.yaw && !eye.pitch && near.zoom === 1) return false;
      if (here.view !== to.view || Math.hypot(eye.yaw, eye.pitch) > 0.5 || near.zoom !== 1) {
        shift = {
          from: { ...now, yaw: now.yaw + eye.yaw, pitch: now.pitch + eye.pitch },
          t: 0,
          secs: jump ? 0.01 : 0.62,
        };
        eye.yaw = eye.pitch = eye.vy = eye.vp = 0;
        near.zoom = 1;
        near.x = near.y = 0;
      }
      here = to;
      wake(700);
      on('view', { ...here });
      return true;
    }
    const from = { ...here };
    // the eye's own turn is folded into the way it sets off from
    const set = { ...now, yaw: now.yaw + eye.yaw, pitch: now.pitch + eye.pitch };
    eye.yaw = eye.pitch = eye.vy = eye.vp = 0;
    near.zoom = 1;
    near.x = near.y = 0;
    near.held = false;
    if (!room.ready || jump || !floats) {
      if (gonePlace) {
        later = to;
        return true;
      }
      const old = around(from.id);
      const next = around(to.id);
      gonePlace = { around: old, aim: set, look: [0, 0], t: 0, from };
      here = to;
      fade = 1;
      shift = null;
      if (!next.ready) wake(200);
      on('leave', { from, to });
      wake(1500);
      return true;
    }
    around(to.id);
    const way = route(walk(from.id, to.id, eyes));
    shift = null;
    trip = {
      from: { ...from, aim: set },
      to,
      way,
      t: 0,
      e: 0,
      dir: 1,
      rate: 0.6,
      fast: 1,
      secs: seconds_(way.effort),
      ...gaze(way, set.yaw, to),
      back: null,
      carry: null,
    };
    on('leave', { from, to });
    wake(200);
    return true;
  }
  /** Another place on the way: on along the way walked until it meets the new one. @param {{ id: string, view: string }} to */
  function change(to) {
    const k = /** @type {Trip} */ (trip);
    const back = k.back ?? { id: k.from.id, view: k.from.view };
    // from the waypoint nearest to where the eye is, by the walk from the place last left
    const near = walk(back.id, to.id, eyes);
    const way = bend(pos, k.way, k.e, near);
    around(to.id);
    trip = {
      from: { id: '', view: '', aim: { ...now } },
      to,
      way,
      t: 0,
      e: 0,
      dir: 1,
      rate: 1,
      fast: 1,
      secs: seconds_(way.effort),
      ...gaze(way, now.yaw, to),
      back,
      carry: { v: vel, yaw: clamp(rate.yaw, -90, 90), pitch: clamp(rate.pitch, -60, 60), s: 0 },
    };
    on('turn', { to });
  }
  /** A quicker step, the rest of the way. */
  function hurry() {
    if (!trip) return;
    trip.fast = 2.4;
    wake(200);
  }
  /** Turns round on the way: back to where one set off from. */
  function back() {
    if (gonePlace) {
      // while one place dissolves into the other, the other way round
      const g = gonePlace;
      gonePlace = { around: around(here.id), aim: aimAt(here), look: [0, 0], t: 1 - g.t, from: here };
      here = g.from;
      later = null;
      const v = aimAt(here);
      eye.yaw = wrap((g.aim.yaw - v.yaw) * DEG) / DEG;
      eye.pitch = g.aim.pitch - v.pitch;
      on('turn', { to: here });
      wake(200);
      return true;
    }
    if (!trip) return false;
    if (trip.carry) return go(/** @type {{ id: string }} */ (trip.back).id, trip.back?.view);
    trip.dir = -trip.dir;
    trip.fast = 1;
    on('turn', { to: trip.dir > 0 ? trip.to : trip.from });
    wake(200);
    return true;
  }

  // --- the hand: a look around, a tap, a hold, two fingers to look nearer -------------------------------------------
  /** Gestures another part of the look takes for itself (the open book, the banner's list): true when it did.
   * @type {(e: PointerEvent) => boolean} */
  let taken = () => false;
  const hand = { id: -1, x: 0, y: 0, lx: 0, ly: 0, t: 0, moved: false, ring: 0, hold: 0, held: false };
  /** every finger that is down @type {Map<number, { x: number, y: number }>} */
  const fingers = new Map();
  /** two of them: how far apart they began, how near one looked then, and what of the room is between them
   * @type {{ apart: number, zoom: number, way: number[], x: number, y: number } | null} */
  let pinch = null;
  /** @param {PointerEvent} e */
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const seen = (/** @type {number} */ x, /** @type {number} */ y) => thingAt(pos, rayAt(x, y));
  const letGo = () => {
    clearTimeout(hand.ring);
    clearTimeout(hand.hold);
    on('unpress');
  };
  /** Turns the head so that this way of the room's lies under this point of the screen.
   * @param {number[]} way a ray @param {number} x @param {number} y @param {number} tan half the height taken in
   * @param {number} [most] how far it may turn at once, degrees */
  function hold(way, x, y, tan, most = 360) {
    const a = (((2 * x) / screen.w - 1) * tan * screen.w) / screen.h;
    const b = (1 - (2 * y) / screen.h) * tan;
    const up = (way[1] / Math.hypot(way[0], way[1], way[2])) * Math.hypot(1, a, b);
    const pitch = Math.asin(clamp(up / Math.hypot(1, b), -1, 1)) - Math.atan(b);
    const yaw = Math.atan2(way[0], -way[2]) - Math.atan2(a, Math.cos(pitch) - b * Math.sin(pitch));
    const [y0, p0] = [eye.yaw, eye.pitch];
    eye.yaw += clamp(wrap(yaw - (now.yaw + eye.yaw) * DEG) / DEG, -most, most);
    eye.pitch = clamp(pitch / DEG, -86, 86) - now.pitch;
    return [eye.yaw - y0, eye.pitch - p0];
  }
  const middle = () => {
    const [p, q] = [...fingers.values()];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, apart: Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)) };
  };
  function pinched() {
    if (!pinch) return;
    const m = middle();
    const most = page() ? ZOOM.page : ZOOM.most;
    let z = (pinch.zoom * m.apart) / pinch.apart;
    if (z < 1) z = page() ? 1 : Math.max(ZOOM.least, 1 - (1 - z) * 0.45);
    if (z > most) z = Math.min(most * 1.12, most + (z - most) * 0.3);
    const tan = (now.tan * near.zoom) / z;
    if (page()) {
      // the page's own part under the fingers stays there: the lens moves over it, square on
      const [w, h] = [((2 * m.x) / screen.w - 1) * (screen.w / screen.h), 1 - (2 * m.y) / screen.h];
      const base = aimAt(here);
      near.x = pinch.x - w * tan - base.cx;
      near.y = pinch.y - h * tan - base.cy;
      near.zoom = z;
    } else {
      near.zoom = z;
      hold(pinch.way, m.x, m.y, tan);
    }
    wake(200);
  }
  /** @param {PointerEvent} e */
  const down = (e) => {
    const { x, y } = point(e);
    fingers.set(e.pointerId, { x, y });
    if (fingers.size === 2 && !trip && !gonePlace) {
      letGo();
      hand.id = -1;
      const m = middle();
      near.held = true;
      eye.held = true;
      eye.vy = eye.vp = 0;
      pinch = {
        apart: m.apart,
        zoom: near.zoom,
        way: rayAt(m.x, m.y),
        x: ((2 * m.x) / screen.w - 1) * cam.tx + cam.cx,
        y: (1 - (2 * m.y) / screen.h) * cam.ty + cam.cy,
      };
      on('pinch');
      return;
    }
    const over = page() && near.zoom > 1.02; // nearer to the page, a finger moves over it
    const theirs = taken(e);
    if (hand.id >= 0 || fingers.size > 1 || (theirs && !over)) return;
    Object.assign(hand, { id: e.pointerId, x, y, lx: x, ly: y, t: performance.now(), moved: false, held: theirs });
    if (theirs) return;
    eye.held = true;
    eye.vy = eye.vp = 0;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    letGo();
    if (trip) return;
    hand.ring = setTimeout(
      () => on('press', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y, ms: HOLD.open - HOLD.ring }),
      HOLD.ring,
    );
    hand.hold = setTimeout(() => {
      if (hand.id < 0 || hand.moved || trip) return;
      hand.held = true;
      on('hold', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y });
    }, HOLD.open);
  };
  /** @param {PointerEvent} e */
  const move = (e) => {
    const f = fingers.get(e.pointerId);
    if (f) Object.assign(f, point(e));
    if (pinch && fingers.size > 1) return pinched();
    if (e.pointerId !== hand.id) return;
    const { x, y } = point(e);
    if (!hand.moved && Math.hypot(x - hand.x, y - hand.y) > 9) {
      hand.moved = true;
      letGo();
      hand.lx = x;
      hand.ly = y;
      if (!hand.held) on('look');
    }
    if (!hand.moved) return;
    if (hand.held) {
      if (page() && near.zoom > 1.02) {
        near.x -= ((x - hand.lx) * 2 * now.tan) / screen.h;
        near.y += ((y - hand.ly) * 2 * now.tan) / screen.h;
        hand.lx = x;
        hand.ly = y;
        wake(120);
      }
      return;
    }
    // what is under the finger stays under it
    const a = (2 * now.tan) / screen.h / DEG;
    const lean = Math.max(0.35, Math.cos((now.pitch + eye.pitch) * DEG));
    const way = (() => {
      camera(pos, now, [eye.yaw, eye.pitch], cam);
      return rayAt(hand.lx, hand.ly);
    })();
    const [dx, dy] = hold(way, x, y, now.tan, (Math.hypot(x - hand.lx, y - hand.ly) * a) / lean + 0.02);
    eye.vy = eye.vy * 0.4 + dx * 0.6;
    eye.vp = eye.vp * 0.4 + dy * 0.6;
    hand.lx = x;
    hand.ly = y;
    hand.t = performance.now();
    wake(120);
  };
  /** @param {PointerEvent} e */
  const up = (e) => {
    fingers.delete(e.pointerId);
    if (pinch) {
      if (fingers.size < 2) {
        pinch = null;
        near.held = eye.held = false;
        const most = page() ? ZOOM.page : ZOOM.most;
        near.zoom = Math.min(near.zoom, most);
        if (near.zoom > 0.97 && near.zoom < 1.03) near.zoom = 1;
        wake(300);
      }
      return;
    }
    if (e.pointerId !== hand.id) return;
    hand.id = -1;
    letGo();
    if (hand.held && !eye.held) return;
    eye.held = false;
    if (hand.moved && performance.now() - hand.t > 90) eye.vy = eye.vp = 0;
    if (!hand.moved && !hand.held && e.type === 'pointerup')
      on('tap', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y });
    wake(200);
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  // --- the first picture, then the room itself ------------------------------------------------------------------
  measure();
  foot.now = foot.to;
  now = was = aimAt(here);
  {
    const a = around(first);
    let n = 0;
    while (alive() && !a.ready) {
      if (a.feed(true)) on('progress', 0.15 + (++n / FACES.length) * 0.85);
      if (!arounds.has(first)) await a.opened; // it could not be opened: say so
      await breath();
    }
    if (!alive()) throw new Error('worlds: the drawing context was lost');
  }
  wake(100);
  let loading = false;
  /** Fetches and builds the live room, once. */
  async function build() {
    if (loading || room.ready || !floats || jump || !alive()) return;
    loading = true;
    try {
      if (await room.load((n) => blob(`room/${n}`), alive)) {
        const [r, l] = [room.texture('vellumR_c'), room.texture('vellumL_c')];
        if (r && l && look.live.pageR) surfaces.leafOf(look.live.pageR, [r, l]);
        on('live');
        wake(200);
      }
    } catch (e) {
      if (alive()) on('error', e);
    } finally {
      loading = false;
    }
  }
  if (live()) setTimeout(() => void build(), 60);

  return {
    gl,
    surfaces,
    toScreen,
    look,
    /** Draws again soon: something on a surface has changed. */
    changed() {
      dirty = true;
      wake();
    },
    go,
    back,
    hurry,
    build,
    /** Fetches a place's pictures ahead of going there. @param {string} id */
    ready: (id) => known(id) && Boolean(arounds.get(id)?.ready),
    get here() {
      return here;
    },
    /** Where one is going, or null. */
    get going() {
      return trip ? (trip.dir > 0 ? trip.to : trip.from) : gonePlace ? here : null;
    },
    get live() {
      return room.ready;
    },
    /** Where one stands and which way one has turned, to come back to. */
    get spot() {
      return { ...here, yaw: Math.round(eye.yaw * 10) / 10, pitch: Math.round(eye.pitch * 10) / 10 };
    },
    /** The eye goes toward what is about to open (1), or comes back from it (0). @param {number} v
     * @param {boolean} [now_] at once */
    push(v, now_ = false) {
      push.to = v;
      if (now_) push.now = v;
      wake(400);
    },
    /** Whether one has drawn nearer with two fingers. */
    get nearer() {
      return near.zoom !== 1;
    },
    /** What a keyboard covers of the screen, CSS px. */
    get keys() {
      return covered.keys;
    },
    /** The canvas as it is laid out, CSS px. */
    get size() {
      return { w: screen.w, h: screen.h };
    },
    /** How much of the screen's foot is covered by home's bars, CSS px. @param {number} px */
    bar(px) {
      covered.bar = px;
      cover_();
      wake(200);
    },
    /** How much of its head is, CSS px. @param {number} px */
    head(px) {
      if (px === screen.top) return;
      screen.top = px;
      wake(200);
    },
    /** @param {(e: PointerEvent) => boolean} f */
    take(f) {
      taken = f;
    },
    /** Something covers the whole space: stop drawing (true), or go on. @param {boolean} v */
    cover(v) {
      if (v === paused) return;
      paused = v;
      if (v) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        last = performance.now();
        dirty = true;
        wake(300);
      }
    },
    /** A sealed letter lies on the desk while something waits to be read. @param {boolean} v */
    letter(v) {
      sealed = v;
      room.letter(v);
      for (const a of arounds.values()) {
        const changed = a.letter(v);
        for (const s of room.slots) if (s.id === a.id) for (const k of changed) s.laid.delete(k);
      }
      dirty = true;
      wake(200);
    },
    /** Fewer frames while one reads. @param {boolean} v */
    calm(v) {
      quiet = v;
    },
    /** Whether the candles and the dust hold still. @param {boolean} v */
    hush(v) {
      still = v;
      dirty = true;
      wake(200);
    },
    /** For the tests and the workshop. */
    probe: () => ({
      ...here,
      fade,
      smooth,
      dots: screen.dots,
      triangles: room.triangles,
      trip: trip && { from: trip.from.id, to: trip.to.id, t: trip.t, dir: trip.dir },
      slots: room.slots.map((s) => ({ id: s.id, w: s.w, whole: s.whole })),
      pos,
      aim: now,
    }),
    destroy() {
      gone = true;
      cancelAnimationFrame(raf);
      clearTimeout(hand.ring);
      clearTimeout(hand.hold);
      ro?.disconnect();
      vv?.removeEventListener('resize', measure);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      for (const a of arounds.values()) a.drop();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
/** @typedef {Awaited<ReturnType<typeof createSpace>>} Space */
