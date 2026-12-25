// @ts-check
// Worlds Without Number, drawn by the phone. Standing in a place one sees its finished pictures, path-traced from
// exactly there (around.js); going to another, one glides through the live room (room.js) along a walked path
// (path.js), the pictures of both ends painted onto it, and may turn back or change one's mind on the way. The
// pictures come first, so home shows at once; the live room follows in the background, and until it has (or where
// motion is not wanted) one place dissolves into the next. The app's own surfaces, the flames, the dust and the
// clock's hands live over both. This module holds the camera, the hand's look around, and the frame.

import { Around, axesOf, depthFor, FACES } from './around.js';
import { breath, decode, gunzip, picture, presses, programs, quad, texture, unpack } from './gl.js';
import { createGrade } from './grade.js';
import { createKeep, KEEP } from './keep.js';
import { clamp, DEG, ease, mat4, multiply, wrap } from './math.js';
import { lateness, lights, moon, NEAREST } from './night.js';
import { BEAT, createPace, goes, REST, told as went } from './pace.js';
import { between, reroute } from './path.js';
import { aim, INTO, PLACES, thingAt } from './places.js';
import { createRoom } from './room.js';
import * as S from './shaders.js';
import { createSmooth, SMOOTH } from './smooth.js';
import { blend, comeTo, gate, rest, setOff, stride, turned } from './stride.js';
import { createSurfaces } from './surfaces.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {import('./places.js').Aim} Aim */
/** @typedef {import('./path.js').Route} Route */
/** @typedef {import('./stride.js').At} At */
/** @typedef {import('./stride.js').Trip} Trip */

const NEAR = 0.04;
const FAR = 6000;
/** Dots per CSS px, at the most: the canvas has the phone's own, one for one, and never changes; and what a walk is drawn
 * with before it is laid on it (smooth.js), as many as the phone keeps up with. */
const SHARP = 3;
const WALK = { most: 1.75, first: 1.5, least: 1 };
/** How near one may look, and how long a finger rests on a thing before it opens (ms): the ring round it begins to
 * fill after the first moment. */
const ZOOM = { least: 0.8, most: 3.4, page: 2.4 };
const HOLD = { ring: 130, open: 640 };
/** What only a walk needs of the graphics memory is let go of this long after the last touch (ms). */
const LETGO = 9e3;

/** What the phone remembers of its walks (pace.js), on itself alone. @param {any} [v] */
function memory(v) {
  try {
    if (v) localStorage.setItem('worlds-pace', JSON.stringify(v));
    else return JSON.parse(localStorage.getItem('worlds-pace') ?? 'null');
  } catch {
    return null; // (a phone that keeps nothing finds its pace anew each time)
  }
}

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
      antialias: false, // a walk smooths its own edges (smooth.js); the finished pictures have none to smooth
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

  // --- the release's own table of contents, then the first place's pictures ------------------------------------
  /** @type {Map<string, Around>} */
  const arounds = new Map();
  const packs = /** @type {Map<string, Promise<Blob>>} */ (new Map());
  const pack = (/** @type {string} */ id) => {
    let p = packs.get(id);
    if (!p) {
      p = blob(named(`still/${id}`));
      p.catch(() => {}).then(() => packs.delete(id));
      packs.set(id, p);
    }
    return p;
  };
  const first = PLACES[start.id] ? start.id : 'desk';
  const head = await unpack(await blob('room/look.bin'));
  /** @type {import('./room.js').Look} */
  const look = JSON.parse(new TextDecoder().decode(await gunzip(/** @type {Blob} */ (head.get('look.json.gz')))));
  // a phone whose graphics card reads its own kind of picture (gl.js `presses`) has the packs made of those
  const own = new Set(presses(gl) ? (look.pressed ?? []) : []);
  /** A pack's file. @param {string} path */
  const named = (path) => `${path}${own.has(path.slice(path.lastIndexOf('/') + 1)) ? '-a' : ''}.bin`;
  void pack(first).catch(() => {});
  const [film, disc] = await Promise.all(
    ['film.webp', 'moon.webp'].map((n) => decode(/** @type {Blob} */ (head.get(n))).then((b) => picture(gl, b, { mips: n === 'moon.webp' }))),
  );
  const none = texture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  on('progress', 0.12);
  const q = quad(gl);
  const grade = createGrade(gl);
  const [pic, out_, surf, leaf, ...rest_] = await programs(gl, [
    [S.PICTURE_VERT, S.pictureFrag(false)],
    [S.PICTURE_VERT, S.pictureFrag(true)],
    [S.SURFACE_VERT, S.SURFACE_FRAG],
    [S.SURFACE_VERT, S.LEAF_FRAG],
    ...SMOOTH,
    ...KEEP,
  ]);
  const pics = [pic, out_];
  const smooth = createSmooth(gl, rest_.splice(0, SMOOTH.length), q);
  const stay = createKeep(gl, rest_, q);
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
  /** the head on a walk, and until it has come to rest after one @type {import('./stride.js').Head | null} */
  let head_ = null;
  /** a finger is held down: one runs */
  let running = false;
  /** the push toward what is about to open (0 to 1) */
  const push = { now: 0, to: 0 };
  let pos = /** @type {Vec3} */ ([...eyes[first]]);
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
  /** What one takes in while walking. */
  const OPEN = () => Math.tan(((screen.w > screen.h * 0.75 ? 62 : 74) * DEG) / 2);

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
  const most = devicePixelRatio || 1;
  const pace = createPace({
    first: Math.min(most, WALK.first),
    least: Math.min(most, WALK.least),
    most: Math.min(most, WALK.most),
    kept: memory(),
    keep: (v) => memory(v),
  });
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
    wake(60);
  }
  const covered = { keys: 0, bar: 0 };
  function cover_() {
    foot.to = Math.max(covered.keys, covered.bar);
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
  ro?.observe(host);
  const vv = globalThis.visualViewport;
  vv?.addEventListener('resize', measure);
  function size() {
    const [w, h] = sized(Math.min(devicePixelRatio || 1, SHARP));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    screen.dots = h / screen.h;
  }
  /** The screen in so many dots a px. @param {number} dots */
  const sized = (dots) => [screen.w, screen.h].map((v) => Math.max(1, Math.round(v * dots)));

  // --- the pictures of the places near at hand -------------------------------------------------------------------
  /** @param {string} id */
  const around = (id) => {
    let a = arounds.get(id);
    if (!a) {
      const p = PLACES[id];
      // what one will face there comes first
      const v = aimAt({ id, view: id === here.id ? here.view : trip?.to.id === id ? trip.to.view : p.first });
      a = new Around(gl, id, look.places[id], pack(id), v, () => wake(60));
      a.letter(sealed);
      const mine = a;
      a.opened.then(
        () => wake(100),
        (e) => {
          if (arounds.get(id) === mine) {
            arounds.delete(id);
            mine.drop();
          }
          if (alive()) on('error', e);
        },
      );
      arounds.set(id, a);
    }
    return a;
  };
  /** Lets go of every place's pictures but those one stands among, goes to, or may turn back to. */
  const keep = () => {
    const ids = [here.id, trip?.from.id, trip?.to.id, trip?.back?.id];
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
  /** something changed that the last picture does not show */
  let stale = true;
  let paused = false;
  let failed = false;
  let nap = 0;
  let touched = last;
  /** Somebody is about, wherever their finger is. */
  const about = () => {
    touched = performance.now();
  };
  const next = () => {
    nap = 0;
    raf = requestAnimationFrame(frame);
  };
  /** Draws again as soon as may be, and goes on for `ms` more. */
  const wake = (/** @type {number} */ ms = 0) => {
    busy = Math.max(busy, performance.now() + ms);
    stale = true;
    if (raf || paused || gone) return;
    clearTimeout(nap);
    next();
  };
  /** the room's own clock, which slows and stops when nobody has been about for a while */
  let clock = performance.now() / 1000;
  const seconds = () => (still ? 0 : clock);
  /** how each place's still picture stands over the live room, 0 to 1 */
  let fade = 0;
  let shown = false;

  /** the screen's own beat (ms), as the shortest of late, and the last of them */
  let [tick, beat_] = [1000 / 60, 0];
  /** @param {number} t */
  function frame(t) {
    raf = 0;
    if (paused || gone) return;
    if (t < drawn) drawn = last = touched = busy = t - 1000; // the page's clock was set back
    if (t - beat_ > 4) tick = Math.min(tick * 1.002, t - beat_);
    beat_ = t;
    const idle = t - touched;
    const falls = !still && room.falling(clock, here.id);
    const moving =
      Boolean(trip || shift || (gonePlace && arounds.get(here.id)?.ready) || head_) ||
      extras.some((x) => x.busy()) ||
      t < busy ||
      push.now !== push.to ||
      foot.now !== foot.to;
    // (over the open book only the page itself changes; a falling star is gone in under a second, and 30 do for it)
    const each = moving
      ? BEAT[trip ? pace.beat : 0]
      : still || page() || (idle >= REST.stillAfter && !falls)
        ? REST.still
        : falls
          ? BEAT[1]
          : REST.lively;
    // a screen shows a new picture only at its own beats: the first of them that is not too soon, so all are as long
    const wait = (stale ? BEAT[trip ? pace.beat : 0] : each) - 2 - (t - drawn);
    const due = wait <= 0;
    // at rest the next picture is asked for when it is due and not before, so the screen may rest between them too
    const rest = moving ? 0 : (due ? each : wait) - 12;
    if (rest <= 0) next();
    else nap = setTimeout(next, rest);
    if (!due) return;
    if (gl.isContextLost()) return;
    drawn = t;
    stale = false;
    const gone_ = Math.max(0, t - last);
    last = t;
    if (!trip) pace.rest();
    const dt = trip ? pace.took(gone_, tick) / 1000 : Math.min(0.1, gone_ / 1000);
    clock += dt * goes(idle, falls);
    try {
      const wait_ = held(dt);
      step(wait_ ? 0 : dt);
      draw(dt, !wait_);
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
    const d_ = push.to - push.now;
    push.now = jump ? push.to : push.now + clamp(d_, -dt / 0.95, dt / 0.72);
    toward(foot, 11, 0.4);
    let p = eyes[here.id];
    /** @type {Aim} */
    let a;
    if (!near.held && near.zoom < 1) {
      near.zoom = near.zoom > 0.997 ? 1 : 1 - (1 - near.zoom) * Math.exp(-dt * 9);
      wake(60);
    }
    if (trip) {
      const k = trip;
      const to = k.dir > 0 ? k.to : k.from;
      head_ ??= rest(now);
      const on_ = stride(k, head_, aimAt(to), OPEN(), dt, running);
      p = on_.p;
      a = on_.a;
      if (!eye.held) {
        const f = Math.exp(-dt * 1.6);
        eye.yaw = (wrap(eye.yaw * DEG) / DEG) * f;
        eye.pitch *= f;
      }
      if (!on_.left) {
        trip = null;
        here = to;
        p = eyes[here.id];
        settle();
      }
    } else if (head_) {
      // come to a stop, the head still turning to the place
      const there = comeTo(head_, aimAt(here), dt, Boolean(eye.held || eye.yaw || eye.pitch));
      a = head_.at;
      if (there) head_ = null;
    } else if (shift) {
      shift.t = Math.min(1, shift.t + dt / shift.secs);
      a = aimAt(here);
      a = blend(shift.from, { ...a, yaw: turned(a.yaw, shift.from.yaw) }, ease(shift.t));
      if (shift.t >= 1) shift = null;
    } else a = aimAt(here);
    if (gonePlace) {
      gonePlace.t = Math.min(1, gonePlace.t + dt / 0.75);
      if (gonePlace.t >= 1) {
        gonePlace = null;
        settle();
      }
    }
    a = nearer(a);
    if (push.now) {
      const k = ease(push.now);
      const into = trip ? null : (INTO[here.id] ?? INTO[`${here.id}/${here.view}`]);
      if (!into) a = { ...a, tan: a.tan * (1 - 0.42 * k) };
      else {
        // the head turns to it as one goes in, until there is nothing else to be seen
        const [x, y, z] = into.at.map((v, i) => v - p[i]);
        const end = Math.min(into.h, (into.w * screen.h) / screen.w) / Math.hypot(x, y, z);
        const nearer_ = (Math.min(a.tan, end) / a.tan) ** k;
        a = { ...a, tan: a.tan * nearer_ };
        // what is off the middle comes to it as fast on the screen however near one is
        const turn = 1 - (1 - k) * nearer_;
        a.yaw += (wrap(Math.atan2(x, -z) - (a.yaw + eye.yaw) * DEG) / DEG) * turn;
        a.pitch += (Math.atan2(y, Math.hypot(x, z)) / DEG - a.pitch - eye.pitch) * turn;
      }
    }
    eye.pitch = clamp(eye.pitch, -86 - a.pitch, 86 - a.pitch);
    pos = p;
    now = a;
  }
  /** Come to a place: only its own pictures stay. */
  function settle() {
    keep();
    around(here.id);
    wake(100);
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
      if (Math.abs(late - laid) > 0.08 && !trip) {
        laid = late;
        for (const s of room.slots) s.laid.clear();
      }
      night.late = late;
      room.late(late);
      night.moon = moon(d);
    }
    night.time = seconds();
    lights(night.time, cam.back.map((v) => -v), night.lights);
  }
  /** the hour the painted pictures were laid in at */
  let laid = lateness(new Date());
  let sealed = false;
  /** @type {ReturnType<typeof depthFor> | null} what the places are measured on */
  let depth = null;
  /** when a walk may set off: once the pictures of where one stands lie on the live room, which are laid as a finger comes down;
   * till then, and never for long, one stands still. @param {number} dt */
  const held = (dt) => {
    if (!trip || trip.t || fade < 1) return (late_ = 0) > 0;
    late_ += dt;
    return late_ < 0.6 && room.slots.some((s) => s.id === trip?.from.id && !s.whole && !s.left.length);
  };
  let late_ = 0;
  /** What the live room is painted with: the places at both ends, taken in and measured a piece at a time, and on a walk only at
   * every other picture. Where one stands is only measured; its pictures are laid in once a finger comes down, so they are there
   * when one sets off. @param {number} dt @param {boolean} going */
  function slotsFor(dt, going) {
    const ids = trip ? [trip.from.id, trip.to.id].filter(Boolean) : [here.id];
    const soon = Boolean(trip) || fade < 1 || performance.now() - touched < LETGO;
    for (const s of room.slots) {
      if (ids.includes(s.id)) {
        if (!soon && s.pics) s.shut();
      } else if (s.id && s.w < 0.001) s.shut(true);
    }
    for (const id of ids) {
      if (room.slots.some((s) => s.id === id)) continue;
      const s = room.slots.filter((x) => !ids.includes(x.id)).sort((x, y) => x.w - y.w)[0];
      if (s && s.w < 0.02) s.take(id, look.places[id]);
    }
    turn_ = !turn_;
    let more = false;
    for (const s of room.slots) {
      const a = arounds.get(s.id);
      const k = soon && a && FACES.find((n) => a.faces[n] && !a.faces[n].src && !s.laid.has(n));
      if (more || !ids.includes(s.id) || !(k || s.left.length)) continue;
      more = true;
      if (going && turn_) break;
      if (k) s.lay(/** @type {Around} */ (a), k, room.copy, q, night.late, none);
      else {
        depth ??= depthFor(gl);
        s.measure(room.measure, depth, room.wide, q);
      }
    }
    if (depth && !room.slots.some((s) => s.left.length)) {
      depth.drop();
      depth = null;
    }
    for (const s of room.slots) {
      const unseen = fade >= 1; // under the still picture, or at the first step off it
      s.up = !s.whole ? 0 : unseen ? 1 : Math.min(1, s.up + dt / 0.5);
      const on_ = ids.includes(s.id) ? s.up : 0;
      s.w += unseen ? on_ - s.w : clamp(on_ - s.w, -dt / 0.55, dt / 0.55);
    }
    if (more) wake(60);
    const [w, h] = sized(Math.min(most, WALK.most));
    smooth.ready(w, h);
  }
  let turn_ = false;

  /** @param {number} dt @param {boolean} [off] one has set off, if one is on a walk */
  function draw(dt, off = true) {
    const going = Boolean(trip) && off;
    // pictures on their way to the graphics card, a strip a frame
    for (const a of arounds.values())
      if (a.left.length) {
        a.feed(going ? 256 : undefined);
        wake(60);
        break;
      }
    const a = arounds.get(here.id);
    camera(pos, now, [eye.yaw, eye.pitch], cam);
    // (with no live room to fall back on, a turn too quick for the pictures still on their way finds the dark there)
    const standing = !going && Boolean(a?.sees(cam.PV) || (a && shown && !room.ready && !gonePlace));
    const wasFull = fade >= 1;
    if (room.ready) slotsFor(dt, going);
    if (!going && !gonePlace)
      fade = standing ? (room.ready && shown ? Math.min(1, fade + dt / 0.7) : 1) : Math.max(0, fade - dt / 0.35);
    else if (going) fade = Math.max(0, fade - dt / 0.35);
    const full = fade >= 1 && standing && !gonePlace;
    if (full !== wasFull || (fade > 0 && fade < 1)) wake(60);

    const moving = going || (room.ready && !full && !gonePlace);
    if (!full) stay.free();
    size();
    const f = flicker();
    const time = seconds();
    hour();
    const [left, come, share] = trip
      ? [trip.back?.id ?? trip.from.id, trip.to.id, ease(trip.s / trip.way.length)]
      : [gonePlace?.from.id ?? here.id, here.id, gonePlace ? ease(gonePlace.t) : 1];
    /** @param {{ width: number, height: number }} [size] @param {number} [dither] */
    const print = (size = canvas, dither) => grade.frame(size, left, come, share, night.late, f, dither);
    const shot = { flick: f.all, live: f.live, none, night };
    const gate_ = doorNow(dt);
    /** The moment, for a picture so many dots high. @param {number} height @param {Float32Array} viewProj @param {number[]} [side]
     * how far beside it looks */
    const moment = (height, viewProj, [x, y] = [0, 0]) => ({
      viewProj,
      eye: pos,
      right: cam.right,
      up: cam.up,
      back: cam.back,
      rays: [
        cam.right.map((v) => v * cam.tx),
        cam.up.map((v) => v * cam.ty),
        [0, 1, 2].map((k) => cam.right[k] * (cam.cx - x * cam.tx) + cam.up[k] * (cam.cy - y * cam.ty) - cam.back[k]),
      ],
      dots: height / 2 / cam.ty,
      flick: f.all,
      time,
      door: gate_,
      pixel: (2 * cam.ty) / height,
      night,
    });
    const m = moment(canvas.height, cam.PV);
    const spec = look.places[here.id];
    const slot = room.slots.find((s) => s.id === here.id && !s.left.length);
    const far = slot?.far ? { tex: slot.far, from: slot.spec.eye, turn: slot.turn } : null;
    const surface = { viewProj: cam.PV, flick: f.all, film, place: here.id, far, late: grade.dusk(night.late) };
    const clear = () => {
      gl.depthMask(true);
      gl.clearColor(0.006, 0.005, 0.004, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    };
    const live_ = moving && room.ready;
    if (live_) {
      const [w, h] = sized(pace.dots);
      const { view, side } = smooth.begin(w, h, cam.PV);
      const l = moment(h, view, side);
      print({ width: w, height: h }, 0);
      clear();
      room.draw(l);
      surfaces.draw({ ...surface, viewProj: view, still: false, fade: 1 });
      room.show(null, night.late);
      room.alive(l, { still: false, at: here.id, dust: !still });
      smooth.end(cam.PV);
    } else {
      smooth.cut();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      clear();
    }
    print();

    if (gonePlace && a) {
      // the place left, whole and alight, and the new one coming up over it
      const old = gonePlace;
      const was = old.around.spec;
      const c = camera(/** @type {Vec3} */ (was.eye), old.aim, old.look, other);
      const share = ease(old.t);
      if (old.around.ready) old.around.draw(pics, q, { ...shot, viewProj: c.PV, fade: 1 });
      surfaces.draw({ ...surface, viewProj: c.PV, place: old.around.id, far: null, still: true, fade: 1 });
      room.show(was.seen, night.late);
      room.alive(
        { ...m, viewProj: c.PV, eye: was.eye, right: c.right, up: c.up, back: c.back },
        { still: true, at: old.around.id, clock: was.clock > 0.4, dust: !still },
      );
      if (a.sees(cam.PV)) a.draw(pics, q, { ...shot, viewProj: cam.PV, fade: share });
      else old.t = Math.min(old.t, 0.001);
      room.show(spec.seen, night.late);
      surfaces.draw({ ...surface, still: true, fade: share });
      room.alive(m, { still: true, at: here.id, gain: share, clock: spec.clock > 0.4, dust: !still });
    } else if (full && a) {
      const o = { ...shot, viewProj: cam.PV, fade: 1 };
      // a dot of the picture straight ahead, in the screen's own
      const dot = canvas.height / cam.ty / Math.max(1, ...Object.values(a.faces).map((x) => x.size));
      let other_ = false;
      const { done, more } = stay.show(a, o, night.late.toFixed(2), dot, ({ size, ...p }) => {
        print(size, 0);
        other_ = true;
        a.draw(pics, q, { ...o, ...p });
      });
      if (other_) print();
      if (!done) a.draw(pics, q, o);
      if (more) wake(60);
      surfaces.draw({ ...surface, still: true, fade: 1 });
      room.show(spec.seen, night.late);
      room.alive(m, { still: true, at: here.id, clock: spec.clock > 0.4, dust: !still });
      for (const x of extras) {
        gl.disable(gl.DEPTH_TEST); // (a finished picture has no depth)
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        x.draw(m);
      }
      gl.depthMask(true);
    } else if (live_ && a && fade > 0) {
      // the finished picture over the live room, as sharp as it will be, coming or going
      const gain = ease(fade);
      a.draw(pics, q, { ...shot, viewProj: cam.PV, fade: gain });
      surfaces.draw({ ...surface, still: true, fade: gain });
      room.show(spec.seen, night.late);
      room.alive(m, { still: true, at: here.id, gain, clock: spec.clock > 0.4, dust: !still });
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
  /** What others draw over a place one stands at, last of all: `draw` with the moment `room.alive` has, blending on, no
   * depth; while `busy()` it is drawn as often as a walk. @type {{ draw: (m: import('./room.js').Moment) => void, busy: () => boolean }[]} */
  const extras = [];
  /** How far the great doors stand open: wide while one is in the hall or on the way through, else shut. */
  let door = look.places[first].door ?? 0;
  function doorNow(/** @type {number} */ dt) {
    const need = (/** @type {string} */ id) => look.places[id]?.door ?? 0;
    if (!trip) {
      door = need(here.id);
      return door;
    }
    // they swing open as one comes to them, and shut once one is well past
    door = gate(trip, door, dt, need);
    return door;
  }
  // --- going somewhere ---------------------------------------------------------------------------------------------
  /** The way there from here. @param {At} from @param {At} to @param {Trip | null} [was] the walk one is on now */
  function set_off(from, to, was = null) {
    const way = was ? reroute(was.way, was.s, was.v, to.id, eyes, look.ways) : between(from.id, to.id, eyes, look.ways);
    around(to.id);
    trip = setOff(from, to, way, [was ? null : aimAt(from), aimAt(to)], was);
    return trip;
  }
  /**
   * Goes to a place, or to another view of this one. On the way, changes course.
   * @param {string} id @param {string} [view]
   */
  function go(id, view) {
    if (!known(id) || gone) return false;
    about();
    const to = { id, view: view && PLACES[id].views[view] ? view : PLACES[id].first };
    push.to = 0;
    if (trip) {
      if (trip.to.id === id || (trip.from.id === id && !trip.back)) {
        const on_ = trip.to.id === id;
        trip.dir = on_ ? 1 : -1;
        if (on_ && trip.to.view !== to.view) {
          trip.ends[1] = turned(aimAt(to).yaw, trip.ends[1]);
          trip.to = to;
        }
        on('turn', { to: on_ ? to : trip.from });
      } else {
        // another place: on or back along the way walked, whichever is the nearer to it
        const was = trip;
        const k = set_off({ id: '', view: '' }, to, was);
        k.back = was.back ?? was.from;
        keep();
        on('turn', { to });
      }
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
        head_ = null;
        eye.yaw = eye.pitch = eye.vy = eye.vp = 0;
        near.zoom = 1;
        near.x = near.y = 0;
      }
      here = to;
      wake();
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
      on('leave', { from, to });
      wake(100);
      return true;
    }
    shift = null;
    head_ = { ...(head_ ?? rest(set)), at: set };
    set_off(from, to);
    on('leave', { from, to });
    wake(200);
    return true;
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
    if (trip.back) return go(trip.back.id, trip.back.view);
    trip.dir = -trip.dir;
    on('turn', { to: trip.dir > 0 ? trip.to : trip.from });
    wake(200);
    return true;
  }

  // --- the hand: a look around, a tap, a hold, two fingers to look nearer -------------------------------------------
  /** Gestures another part of the look takes for itself (the open book, the banner's list): true when it did.
   * @type {(e: PointerEvent) => boolean} */
  let taken = () => false;
  const hand = { id: -1, x: 0, y: 0, lx: 0, ly: 0, t: 0, moved: false, ran: false, ring: 0, hold: 0, held: false };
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
  /** What stands under a finger, unless a wall does before it. */
  const seen = (/** @type {number} */ x, /** @type {number} */ y) => {
    const ray = rayAt(x, y);
    return thingAt(pos, ray, room.reach(pos, ray, (28 * cam.ty) / screen.h, door));
  };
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
    touched = performance.now();
    wake();
    if (fingers.size === 2 && !trip && !gonePlace) {
      letGo();
      running = false;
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
    hand.ran = false;
    const held = () => {
      hand.held = true;
      on('hold', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y });
      run();
    };
    // on the way, or just set off for what lies under the finger: one runs while it is held
    const run = () => {
      if (!trip) return;
      running = hand.ran = true;
      hand.held = false;
      wake(200);
    };
    hand.ring = setTimeout(() => {
      if (trip) return run();
      const ms = HOLD.open - HOLD.ring;
      hand.hold = setTimeout(held, on('press', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y, ms }) ?? ms);
    }, HOLD.ring);
  };
  /** @param {PointerEvent} e */
  const move = (e) => {
    const f = fingers.get(e.pointerId);
    if (f) Object.assign(f, point(e));
    touched = performance.now();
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
    running = false;
    if (hand.held && !eye.held) return;
    eye.held = false;
    if (hand.moved && performance.now() - hand.t > 90) eye.vy = eye.vp = 0;
    if (!hand.moved && !hand.held && !(hand.ran && performance.now() - hand.t > 350) && e.type === 'pointerup')
      on('tap', { thing: seen(hand.x, hand.y), x: hand.x, y: hand.y });
    wake(200);
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  const seen_ = () => {
    cancelAnimationFrame(raf);
    clearTimeout(nap);
    raf = nap = 0;
    if (document.hidden) return;
    last = performance.now();
    about();
    wake(60);
  };
  document.addEventListener('visibilitychange', seen_);

  // --- the first picture, then the room itself ------------------------------------------------------------------
  measure();
  foot.now = foot.to;
  now = aimAt(here);
  camera(pos, now, [eye.yaw, eye.pitch], cam);
  {
    // as soon as all that is in sight is there; the rest follows
    const a = around(first);
    let n = 0;
    while (alive() && !a.sees(cam.PV)) {
      if (a.feed(1e5)) on('progress', 0.15 + (++n / FACES.length) * 0.85);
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
      if (await room.load((n) => blob(named(`room/${n}`)), alive)) {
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
    extra: {
      /** @param {typeof extras[number]} x @returns {() => void} takes it away again */
      add(x) {
        extras.push(x);
        wake();
        return () => {
          extras.splice(extras.indexOf(x) >>> 0, 1);
          wake();
        };
      },
    },
    toScreen,
    look,
    /** Draws again soon: something on a surface has changed. */
    changed() {
      wake();
    },
    go,
    back,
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
      about();
      push.to = v;
      if (now_) push.now = v;
      wake();
    },
    /** A part of what is seen this moment, as a picture (window px: x, y, width, height). @param {number[]} r */
    grab([x, y, w, h]) {
      step(0);
      draw(0);
      const b = canvas.getBoundingClientRect();
      const k = canvas.width / b.width;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d')?.drawImage(canvas, (b.left - x) * k, (b.top - y) * k);
      return c;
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
      wake();
    },
    /** How much of its head is, CSS px. @param {number} px */
    head(px) {
      if (px === screen.top) return;
      screen.top = px;
      wake();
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
        clearTimeout(nap);
        raf = 0;
      } else {
        last = performance.now();
        about();
        wake(60);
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
      wake(200);
    },
    /** How the walks go on this phone, in plain lines: kept on it, and sent nowhere. */
    report() {
      const card = gl.getExtension('WEBGL_debug_renderer_info');
      return [
        `Graphics: ${gl.getParameter(card?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)}`,
        `Screen: ${canvas.width} x ${canvas.height} dots, ${screen.dots.toFixed(2)} a point`,
        `The next walk: ${pace.beat ? 30 : 60} pictures a second, ${pace.dots.toFixed(2)} dots a point`,
        ...went(pace.walks),
      ];
    },
    /** Whether the candles and the dust hold still. @param {boolean} v */
    hush(v) {
      still = v;
      wake(200);
    },
    /** For the tests and the workshop. */
    /** The packs this phone reads: the room's and those of the places given. @param {string[]} ids */
    packs: (ids) => ['room/light', 'room/room', 'room/tex', ...ids.map((id) => `still/${id}`)].map(named),
    probe: () => ({
      ...here,
      fade,
      smooth: pace.dots,
      beat: pace.beat,
      dots: screen.dots,
      triangles: room.triangles,
      trip: trip && { from: trip.from.id, to: trip.to.id, t: trip.s / trip.way.length, dir: trip.dir, v: trip.v },
      still: !raf && !nap,
      slots: room.slots.map((s) => ({ id: s.id, w: s.w, whole: s.whole })),
      pos,
      aim: now,
    }),
    destroy() {
      gone = true;
      cancelAnimationFrame(raf);
      clearTimeout(nap);
      clearTimeout(hand.ring);
      clearTimeout(hand.hold);
      ro?.disconnect();
      vv?.removeEventListener('resize', measure);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      document.removeEventListener('visibilitychange', seen_);
      for (const a of arounds.values()) a.drop();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
/** @typedef {Awaited<ReturnType<typeof createSpace>>} Space */
