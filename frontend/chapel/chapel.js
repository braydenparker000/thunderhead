// @ts-check
// The Evening Celestial Chapel, drawn: the room you look around in, the filmed moves into each object, the
// still where each move ends, and over all of them the living things (flames, flickering light, dust, the
// stars, the live surfaces). This module owns the canvas, the camera and the order of things; the page that
// uses it (the chapel look, or a prototype) owns what each object opens and what the surfaces show.
//
// Modes: 'room' (looking around), 'turning' (facing an object before its move), 'move' (a filmed move),
// 'still' (arrived; the app is over it, or the book is open), 'leaving' (back to the room).
// Battery: it draws at most 60 frames a second, and only while something moves; at rest (the phone's tilt
// included) the candles flicker at 24 frames a second; covered (an app over the whole screen) or hidden, it
// draws nothing.

import { createAtmosphere } from './atmosphere.js';
import { chapelClouds, createDust } from './dust.js';
import { createFlames } from './flames.js';
import { GROUPS, groupGains } from './flicker.js';
import { building, decode } from './gl.js';
import {
  basis,
  DEG,
  easeInOut,
  hitBox,
  mat4,
  multiply,
  perspective,
  project,
  ray,
  rotate,
  view,
  wrap,
  yawPitch,
} from './math.js';
import { createMoves } from './moves.js';
import { createRoom, inSight } from './room.js';
import { cover, createScreen, lensShift } from './screen.js';
import { createSurfaces } from './surfaces.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {import('./math.js').Quat} Quat */
/** @typedef {[number, number, number, number, number, number, number, number]} Cam position, quaternion, vfov */
/**
 * @typedef {object} MoveSpec
 * @property {number} frames
 * @property {Cam[]} cams
 * @property {string} file the move's video, by name in the release (`video/<file>.mp4`)
 * @property {string} still where it ends
 * @property {Vec3} [anchor] what it moves toward (the room turns to face it first)
 * @property {number[]} [leaf] the page turn: the leaf's progress at each frame (its ink follows it)
 * @property {number} [arrive] the fraction of the move at which the app arrives (0.8 unless given)
 */
/**
 * @typedef {object} SceneSpec
 * @property {Vec3} home
 * @property {number} vfov
 * @property {[number, number]} clipSize
 * @property {number} fps
 * @property {{ res: number, inner: number, faces: Record<string, { fwd: Vec3, right: Vec3, up: Vec3 }> }} cube
 * @property {Record<string, MoveSpec>} moves
 * @property {Record<string, Cam>} stills
 * @property {Record<string, { min: Vec3, max: Vec3, name: string }[]>} hotspots
 * @property {import('./flames.js').FlameSpec[]} flames
 */
/**
 * @typedef {object} LiveSpec
 * @property {string[]} groups
 * @property {number} grid
 * @property {{ res: number, inner: number, maps: number, maps_inner: number }} room
 */

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const NEAR = 0.02;
const FAR = 60;
const HEAD = 0.03; // the eye this far in front of the point the head turns about, metres
const PEEK = [0.015, 0.01]; // how far tilting the phone moves the eye, sideways and up, metres
const IDLE_MS = 1000 / 16;
/** Reading stills (the open Book of Hours, Cloister board) idle gently at 10 Hz until touched, typed on, or scrolled. */
const STILL_IDLE_MS = 1000 / 10;
/** While something moves, a frame at most this often: a 90 or 120 Hz screen costs the GPU what a 60 Hz one does. */
const MOVE_MS = 1000 / 60;
/** The canvas's pixels to a CSS pixel, at most. Held upright, a phone shows about 850 of a face's 2,080 texels
 * across (`vfov` 84°), about one to a pixel at 2; mid-range mobile GPUs (e.g. Mali-G57) render cleanly at 1.5
 * for ~44% fewer shaded pixels per frame. */
const MAX_DPR = 2;
const MOBILE_MID_GPU = /Mali-G[356]|Mali-T|Adreno \(TM\) [45]|Adreno \(TM\) 61|PowerVR/i;
/** A reading still is drawn at this density even on those GPUs, while its relit picture is kept (a frame between two
 * relights is one copy and the surfaces): the book's ink and the paper under it come out crisper, and a typed or
 * scrolled frame still costs well under the 1.5 direct one it replaces (about 0.6-0.9 ms against 1.9-2.7 on a
 * Mali-G57 MC2; each relight, 10 a second, about 3.4-4.8). */
const READING_DPR = 2;
/** Where the room is drawn at under MAX_DPR, its faces are decoded at this share of their size (1560 texels of 2080):
 * at 1.5 pixels to a CSS pixel and zoom 1 they then meet the screen about one to one (no shimmer, no mipmaps needed,
 * about 45 MB less), a little softer only when pinched in. */
const FACE_SCALE = 0.75;
/** A face shown with more than this many texels to a pixel at zoom 1 (its widest view) gets mipmaps. */
const MIPS_OVER = 1.15;
const KEEP_STILLS = 2; // decoded stills kept at once (see loadStill), one more while the book is in use
const LEAVES = new Set(['R', 'L', 'T']); // the book's, among which it turns
const READING_STILLS = new Set(['R', 'L', 'T', 'cloister']);
/** A reading still is relit at once when the living light's level has moved this much since (its ease after a move). */
const LIVE_STEP = 1 / 128;
const WALLS = { north: [0, 0.06], east: [-Math.PI / 2, 0.04], south: [Math.PI, 0.12], west: [Math.PI / 2, -0.02] };
const HOLD_MS = 380;

/**
 * @param {{ canvas: HTMLCanvasElement, scene: SceneSpec, live: LiveSpec,
 *   blob: (path: string) => Promise<Blob>,
 *   on?: (type: string, detail?: any) => void,
 *   host?: HTMLElement }} o
 */
export async function createChapel({ canvas, scene, live, blob, on = () => {}, host }) {
  const ctx = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: true,
    powerPreference: 'default',
  });
  if (!ctx) throw new Error('chapel: WebGL2 is off in this browser');
  const gl = ctx;
  let dprCap = MAX_DPR;
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const ren = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    if (MOBILE_MID_GPU.test(ren)) dprCap = 1.5;
  } catch {}
  const HOME = scene.home;
  const ASPECT = scene.clipSize[0] / scene.clipSize[1];

  // --- the parts ------------------------------------------------------------------------------------------
  const depth = new Uint16Array(await (await blob('room/depth.bin')).arrayBuffer());
  // their programs are built in the GPU's own threads where it can, while the room's pictures come (none is used
  // before the room is up, and the room is not up unless they all built)
  const { made, built } = building(gl, () => ({
    room: createRoom(
      gl,
      {
        home: HOME,
        faces: scene.cube.faces,
        res: live.room.res,
        inner: live.room.inner,
        maps: live.room.maps,
        mapsInner: live.room.maps_inner,
        grid: live.grid,
      },
      depth,
    ),
    screen: createScreen(gl),
    flames: createFlames(gl, scene.flames),
    dust: createDust(gl, chapelClouds(scene.flames, live.groups)),
    atmosphere: createAtmosphere(gl, scene),
    // a rendered sprite (the wax-seal stamp, the book's ink) follows its group's light as the candles flicker: the
    // light drawn last, so over a reading still kept between relights it never flickers ahead of the paper beneath it
    surfaces: createSurfaces(gl, (i) => 1 + (shownGains[i] - 1) * shownLevel),
  }));
  const { room, screen, flames, dust, atmosphere, surfaces } = made;
  const moves = createMoves({ blob: (name) => blob(`video/${name}.mp4`), fps: scene.fps, host });

  // --- the camera -----------------------------------------------------------------------------------------
  const size = { w: 1, h: 1, visH: 1, dpr: 1 };
  const cam = {
    yaw: 0,
    pitch: 0.06,
    zoom: 1,
    tYaw: 0,
    tPitch: 0.06,
    tZoom: 1,
    vYaw: 0,
    vPitch: 0,
    head: 1, // how much of the head's offset the eye has (0 before a move, which was filmed from HOME)
    peekX: 0,
    peekY: 0,
  };
  const tilt = { base: /** @type {{ g: number, b: number } | null} */ (null), x: 0, y: 0, on: true };
  /** tan of half the vertical field of view that shows a frame of `vfov` cover-fitted to the screen. @param {number} vfov */
  const coverTan = (vfov) => Math.tan((vfov * DEG) / 2) * Math.min(1, ASPECT / (size.w / size.h));
  const V = mat4();
  const P = mat4();
  const VP = mat4();
  /** @type {{ eye: Vec3, q: Quat, tan: number }} */
  const now = { eye: [...HOME], q: [0, 0, 0, 1], tan: 1 };

  /** The camera for the room: the head's turn, the phone's peek, the zoom. */
  function roomCamera() {
    const q = yawPitch(cam.yaw, cam.pitch);
    const fwd = rotate(q, [0, 0, -HEAD * cam.head]);
    const { right, up } = basis(q);
    const px = cam.peekX * PEEK[0];
    const py = cam.peekY * PEEK[1];
    now.eye = /** @type {Vec3} */ ([0, 1, 2].map((i) => HOME[i] + fwd[i] + right[i] * px + up[i] * py));
    now.q = q;
    now.tan = coverTan(scene.vfov) / cam.zoom;
  }
  /** The camera of a filmed frame or a still. @param {Cam} k */
  function filmCamera(k) {
    now.eye = [k[0], k[1], k[2]];
    now.q = [k[3], k[4], k[5], k[6]];
    now.tan = coverTan(k[7]);
  }
  /** @param {number} [shift] a filmed picture's part on screen, moved down (shiftOf): the projection moves with it */
  function matrices(shift = 0) {
    view(V, now.eye, now.q);
    perspective(P, now.tan, size.w / size.h, NEAR, FAR);
    if (shift) lensShift(P, shift, cover(ASPECT, size.w / size.h)[1]);
    multiply(VP, P, V);
  }
  /** Yaw, pitch and the zoom that frame a filmed camera from the room. @param {Cam} k */
  function anglesOf(k) {
    const f = rotate([k[3], k[4], k[5], k[6]], [0, 0, -1]);
    return {
      yaw: Math.atan2(-f[0], -f[2]),
      pitch: Math.asin(Math.max(-1, Math.min(1, f[1]))),
      zoom: Math.tan((scene.vfov * DEG) / 2) / Math.tan((k[7] * DEG) / 2),
    };
  }

  // --- state ----------------------------------------------------------------------------------------------
  /** @typedef {'loading' | 'room' | 'turning' | 'move' | 'still' | 'leaving'} Mode */
  /** @type {Mode} */
  let mode = 'loading';
  /** @param {Mode} m */
  const setMode = (m) => {
    mode = m;
    sense();
  };
  /** What is on screen: the room (with a still fading over it while leaving), a filmed frame, or a still.
   * @type {'room' | 'frame' | 'still'} */
  let shown = 'room';
  let covered = false;
  let warmed = ''; // the move's file got ready ahead of a likely tap
  let liveLevel = 1; // the living light: 1 in the room, 0 while a filmed move plays (its light is as rendered)
  let flameLevel = 1;
  /** @type {{ name: string, spec: MoveSpec, frame: number } | null} */
  let current = null;
  /** @type {Cam | null} the camera of the filmed frame on screen */
  let filmed = null;
  /** @type {Cam | null} */
  let stillCam = null;
  let stillName = '';
  let stillOpacity = 0;
  /** A filmed move turns between two reading stills (a page of the book): drawn at the reading density throughout. */
  let filmReading = false;
  const gains = new Float32Array(GROUPS.length);
  /** The light groups' gains and the living level the picture on screen was lit with. */
  const shownGains = new Float32Array(GROUPS.length).fill(1);
  let shownLevel = 1;
  /** The reading still kept: lit under what (the still, its pictures, the layer's allocation, the shift), when (ms),
   * at what living level. */
  const lit = { key: '', at: -Infinity, live: -1 };
  const tween = { on: false, t0: 0, ms: 0, from: [0, 0, 0, 0], to: [0, 0, 0, 0], done: () => {} };
  const fade = { on: false, t0: 0, ms: 0, from: 0, to: 0 };
  /** The eye leaning to the foot of a filmed picture the screen shows only part of (the keyboard up while the
   * book is written in): 0 shows the picture's middle, 1 its foot. */
  const leaning = { now: 0, to: 0 };
  /** How far the part of a filmed picture on screen is moved down from its middle, as a share of the picture.
   * On Android Chrome (resizes-visual) the soft keyboard shrinks visualViewport without resizing the canvas, so
   * `extra` lifts the book's writing line and wax seal cleanly above the keyboard. */
  const shiftOf = () => {
    const [, sy] = cover(ASPECT, size.w / size.h);
    const base = (1 - sy) / 2;
    const kb = Math.max(0, (size.h - size.visH) / size.h);
    const extra = kb > 0.08 ? Math.min(0.28, kb * sy * 0.56) : 0;
    return leaning.now * (base + extra);
  };

  // --- the still where a move ends ------------------------------------------------------------------------
  /** @type {Map<string, Promise<{ img: ImageBitmap, maps: ImageBitmap[] }>>} */
  const stills = new Map();
  /** A still, decoded. Only the last two asked for are kept (each about 13 MB): the one up, and the likeliest
   * next (the book's three leaves while it is in use, so a turn back decodes none again); an older one's pictures
   * are let go, and read again from the phone if wanted. @param {string} name */
  const loadStill = (name) => {
    let p = stills.get(name);
    if (p) {
      stills.delete(name);
      stills.set(name, p);
      return p;
    }
    const mine = (async () => {
      const [img, ...maps] = await Promise.all(
        ['', '_a', '_b', '_c', '_t'].map(async (k) => decode(await blob(`still/${name}${k}.${k ? 'png' : 'jpg'}`))),
      );
      return { img, maps };
    })();
    p = mine;
    stills.set(name, p);
    p.catch(() => {
      if (stills.get(name) === mine) stills.delete(name);
    });
    while (stills.size > KEEP_STILLS + (LEAVES.has(name) ? 1 : 0)) {
      const [old, gone] = /** @type {[string, Promise<{ img: ImageBitmap, maps: ImageBitmap[] }>]} */ (
        stills.entries().next().value
      );
      stills.delete(old);
      gone.then(
        (s) => {
          s.img.close();
          for (const m of s.maps) m.close();
        },
        () => {},
      );
    }
    return p;
  };

  // --- the room's pictures --------------------------------------------------------------------------------
  /** Loads the six faces 2 at a time (as the eye sees them: the one it faces first) to cut peak startup RAM by ~3x
   * on mid-range phones. */
  async function loadRoom() {
    // the faces' pictures at FACE_SCALE where the room is drawn under MAX_DPR (their crop and the stars' scale are
    // shares of the face, so they hold); mipmaps if the screen, as it is drawn now, still shows them minified
    const res = dprCap < MAX_DPR ? Math.round(live.room.res * FACE_SCALE) : live.room.res;
    const mips = (res * coverTan(scene.vfov)) / (size.h * size.dpr) > MIPS_OVER;
    const names = inSight(scene.cube.faces, rotate(yawPitch(cam.yaw, cam.pitch), [0, 0, -1]));
    const loadOne = async (/** @type {string} */ name) => {
      const [img, ...maps] = await Promise.all(
        ['', '_a', '_b', '_c', '_t'].map(async (k) => {
          const file = await blob(`room/${name}${k}.${k ? 'png' : 'jpg'}`);
          return k || res === live.room.res ? decode(file) : decode(file, [res, res]);
        }),
      );
      room.setFace(name, img, maps, mips);
      img.close();
      for (const m of maps) m.close();
      on('progress', { face: name });
    };
    for (let i = 0; i < names.length; i += 2) {
      await Promise.all(names.slice(i, i + 2).map(loadOne));
    }
  }

  // --- drawing --------------------------------------------------------------------------------------------
  let frameNo = 0;
  /** Points a program's LIVING uniforms at this moment's light. @param {import('./gl.js').Program} p */
  const living = (p) => {
    const atmo = atmosphere.state;
    const g = (/** @type {number} */ i) => (gains[i] - 1) * liveLevel;
    gl.uniform3f(p.u('uGA'), g(0), g(1), g(2));
    gl.uniform3f(p.u('uGB'), g(3), g(4), g(5));
    gl.uniform2f(p.u('uGC'), g(6), atmo.skyGain * liveLevel);
    gl.uniform3f(p.u('uSkyTint'), atmo.tint[0] * liveLevel, atmo.tint[1] * liveLevel, atmo.tint[2] * liveLevel);
    gl.uniform1f(p.u('uTime'), (performance.now() / 1000) % 10000);
    gl.uniform1f(p.u('uTwinkle'), atmo.twinkle * liveLevel);
    gl.uniform1f(p.u('uGrain'), 0.0045);
    gl.uniform1f(p.u('uFrame'), frameNo % 997);
  };

  /**
   * A reading still's picture, kept (screen.layer): relit, the still and its flames drawn into it, only when due (every
   * STILL_IDLE_MS, as its idle frames; at once when the still, its pictures, the canvas's size, the shift or the living
   * light's level change); the frames between only copy it. False when it cannot be kept: draw the still directly.
   * @param {Cam} k the still's camera @param {number} t seconds
   */
  function relight(k, t) {
    const shift = shiftOf();
    filmCamera(k);
    matrices(shift);
    if (!screen.layer.fits(canvas.width, canvas.height)) return false;
    const key = `${stillName} ${screen.generation} ${screen.layer.gen} ${shift}`;
    const ms = t * 1000;
    if (key === lit.key && ms - lit.at < STILL_IDLE_MS - 2 && Math.abs(liveLevel - lit.live) <= LIVE_STEP) return true;
    lit.key = key;
    lit.at = ms;
    lit.live = liveLevel;
    shownGains.set(gains);
    shownLevel = liveLevel;
    screen.layer.begin();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    screen.drawStill(cover(ASPECT, size.w / size.h), 1, [NEAR, FAR], living, [0, shift]);
    flames.draw(V, P, now.eye, t, flameLevel);
    screen.layer.end();
    return true;
  }

  /** @param {number} t seconds */
  function draw(t) {
    frameNo++;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.02, 0.016, 0.012, 1);
    gl.depthMask(true);
    if (shown === 'still' && stillCam && READING_STILLS.has(stillName) && relight(stillCam, t)) {
      // a reading still: its kept picture under the surfaces (which never depth-test over a still)
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      screen.layer.blit();
      surfaces.draw(VP);
      return;
    }
    if (!filmReading) screen.layer.free();
    shownGains.set(gains);
    shownLevel = liveLevel;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const pxPerTan = canvas.height / 2;
    if (shown === 'frame' && filmed) {
      const shift = shiftOf();
      filmCamera(filmed);
      matrices(shift);
      screen.drawFrame(cover(ASPECT, size.w / size.h), 1, [0, shift]);
      surfaces.draw(VP);
      return;
    }
    if (shown === 'still' && stillCam) {
      const shift = shiftOf();
      filmCamera(stillCam);
      matrices(shift);
      screen.drawStill(cover(ASPECT, size.w / size.h), 1, [NEAR, FAR], living, [0, shift]);
      if (stillName === 'astra') atmosphere.drawWeather(VP, t, liveLevel);
      flames.draw(V, P, now.eye, t, flameLevel);
      if (!READING_STILLS.has(stillName)) dust.draw(V, P, now.eye, t, pxPerTan / now.tan, gains, 1);
      surfaces.draw(VP);
      return;
    }
    // the room, and while leaving the still fading over it
    roomCamera();
    matrices();
    room.draw(VP, living);
    atmosphere.drawWeather(VP, t, liveLevel);
    flames.draw(V, P, now.eye, t, flameLevel);
    dust.draw(V, P, now.eye, t, pxPerTan / now.tan, gains, 1);
    atmosphere.drawAuras(V, P, t, liveLevel);
    if (mode === 'leaving' && stillCam && stillOpacity > 0.001) {
      // the still fades over the room with its own flames (from its own camera, so not depth-tested)
      const save = { eye: now.eye, q: now.q, tan: now.tan };
      const shift = shiftOf();
      filmCamera(stillCam);
      view(V2, now.eye, now.q);
      perspective(P2, now.tan, size.w / size.h, NEAR, FAR);
      if (shift) lensShift(P2, shift, cover(ASPECT, size.w / size.h)[1]);
      screen.drawStill(cover(ASPECT, size.w / size.h), stillOpacity, [NEAR, FAR], living, [0, shift]);
      flames.draw(V2, P2, now.eye, t, flameLevel * stillOpacity, false);
      Object.assign(now, save);
      matrices();
    }
    surfaces.draw(VP);
  }
  const V2 = mat4();
  const P2 = mat4();

  // --- the frame loop -------------------------------------------------------------------------------------
  let raf = 0;
  let idleTimer = 0; // a still room: nothing runs between two of the candles' frames
  let lastDraw = 0;
  let last = performance.now();
  let busyUntil = 0; // draw as often as MOVE_MS allows until then
  let dirty = false; // a surface's picture changed: draw the next frame
  let fresh = false; // a filmed move's new frame is in its texture: draw it (between two, nothing new to draw)
  const busy = (ms = 600) => {
    busyUntil = Math.max(busyUntil, performance.now() + ms);
    wake();
  };
  function wake() {
    if (raf || covered || document.hidden || mode === 'loading') return;
    clearTimeout(idleTimer);
    idleTimer = 0;
    raf = requestAnimationFrame(frame);
  }
  /** @param {number} ts */
  function frame(ts) {
    raf = 0;
    const dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    const t = ts / 1000;
    step(ts, dt);
    groupGains(t, GROUPS, gains);
    // a filmed move on screen is drawn as each of its frames comes (fresh), and not between them
    const filming = mode === 'move' && shown === 'frame';
    const moving =
      ts < busyUntil ||
      tween.on ||
      fade.on ||
      mode === 'turning' ||
      mode === 'leaving' ||
      (mode === 'move' && !filming);
    const idleMs = filming ? Infinity : shown === 'still' && READING_STILLS.has(stillName) ? STILL_IDLE_MS : IDLE_MS;
    // a frame when due, and at once when the canvas wants other pixels (set just before it is drawn: never shown cleared)
    if (ts - lastDraw >= (moving || dirty || fresh ? MOVE_MS : idleMs) - 2 || stale()) {
      dirty = false;
      fresh = false;
      lastDraw = ts;
      fit();
      draw(t);
    }
    // One next frame at most: busy() while stepping has asked for it already (asking again here as well had each
    // frame ask for two, doubling with every frame while the phone was held, until the page did nothing but draw).
    if (raf || covered || document.hidden) return;
    // While something moves, every screen frame (drawn at most each MOVE_MS); a still room wakes only for the
    // candles' next frame, and a filmed move for its next frame (moves.play wakes it).
    if (moving || dirty || fresh) raf = requestAnimationFrame(frame);
    else if (!filming)
      idleTimer = window.setTimeout(
        () => {
          idleTimer = 0;
          wake();
        },
        Math.max(0, lastDraw + idleMs - 2 - performance.now()),
      );
  }

  /** @param {number} ts @param {number} dt */
  function step(ts, dt) {
    if (tween.on) {
      const x = Math.min(1, (ts - tween.t0) / tween.ms);
      const e = easeInOut(x);
      cam.yaw = cam.tYaw = tween.from[0] + (tween.to[0] - tween.from[0]) * e;
      cam.pitch = cam.tPitch = tween.from[1] + (tween.to[1] - tween.from[1]) * e;
      cam.zoom = cam.tZoom = tween.from[2] + (tween.to[2] - tween.from[2]) * e;
      cam.head = tween.from[3] + (tween.to[3] - tween.from[3]) * e;
      if (x >= 1) {
        tween.on = false;
        tween.done();
      }
    } else if (mode === 'room') {
      if (!drag) {
        cam.tYaw += cam.vYaw;
        cam.tPitch = Math.max(-1.4, Math.min(1.4, cam.tPitch + cam.vPitch));
        cam.vYaw *= 0.03 ** dt;
        cam.vPitch *= 0.03 ** dt;
        if (Math.abs(cam.vYaw) + Math.abs(cam.vPitch) > 1e-5) busy(100);
      }
      const k = 1 - Math.exp(-11 * dt);
      const before = cam.yaw + cam.pitch + cam.zoom;
      cam.yaw += (cam.tYaw - cam.yaw) * k;
      cam.pitch += (cam.tPitch - cam.pitch) * k;
      cam.zoom += (cam.tZoom - cam.zoom) * k;
      if (Math.abs(cam.yaw + cam.pitch + cam.zoom - before) > 1e-5) busy(100);
    }
    if (leaning.now !== leaning.to) {
      const d = leaning.to - leaning.now;
      leaning.now = Math.abs(d) < 0.002 ? leaning.to : leaning.now + d * (1 - Math.exp(-10 * dt));
      busy(60);
    }
    if (fade.on) {
      const x = Math.min(1, (ts - fade.t0) / fade.ms);
      stillOpacity = fade.from + (fade.to - fade.from) * easeInOut(x);
      if (x >= 1) fade.on = false;
    }
    // the phone's tilt moves the eye a little (the room only), easing so the hand's tremor does not show
    const tl = 1 - Math.exp(-4 * dt);
    const tx = tilt.on && mode === 'room' ? -tilt.x : 0;
    const ty = tilt.on && mode === 'room' ? tilt.y : 0;
    const dx = (tx - cam.peekX) * tl;
    const dy = (ty - cam.peekY) * tl;
    cam.peekX += dx;
    cam.peekY += dy; // drawn with the candles' next frame: a hand's tremor never has the GPU draw every frame
    // the living light comes back over half a second after a move, and goes in a quarter before one
    const target = mode === 'room' || mode === 'still' || mode === 'leaving' ? 1 : 0;
    liveLevel += (target - liveLevel) * (1 - Math.exp(-(target ? 4 : 14) * dt));
    flameLevel = shown === 'frame' ? 0 : 1;
  }

  // --- moves ----------------------------------------------------------------------------------------------
  /**
   * Plays a move: the room turns to face it (its video ready meanwhile), then the filmed move, then its still.
   * `arrive` fires part way through (the app comes in over the end of the move); resolves at the still.
   * @param {string} name @param {{ arrive?: () => void, from?: 'room' | 'still' }} [o]
   */
  async function enter(name, o = {}) {
    const spec = scene.moves[name];
    if (!spec || (mode !== 'room' && mode !== 'still')) return false;
    const fromStill = mode === 'still';
    const prev = mode;
    filmReading = fromStill && READING_STILLS.has(stillName) && READING_STILLS.has(spec.still);
    setMode('turning');
    busy(2000);
    const video = moves.prepare(spec.file, spec.frames);
    /** The still it ends on, once decoded: its pictures go up one a frame while the film is on screen. @type {{ img:
     * ImageBitmap, maps: ImageBitmap[] } | null} */
    let ahead = null;
    loadStill(spec.still).then(
      (s) => (ahead = s),
      () => {},
    );
    if (fromStill) {
      // the still's light settles to the render's own before the film takes over from it
      await Promise.all([wait(170), video.catch(() => null)]);
    } else {
      // face the first frame exactly: its direction and field of view, the head's offset gone
      const a = anglesOf(spec.cams[0]);
      const ang = Math.hypot(wrap(a.yaw - cam.yaw), a.pitch - cam.pitch);
      await Promise.all([
        turnTo(a.yaw, a.pitch, a.zoom, 0, Math.max(280, Math.min(820, ang * 520))),
        video.catch(() => null),
      ]);
    }
    let m;
    try {
      m = await video;
    } catch (e) {
      setMode(prev);
      filmReading = false;
      on('error', e);
      return false;
    }
    current = { name, spec, frame: 0 };
    filmed = spec.cams[0];
    setMode('move');
    const arriveAt = Math.round((spec.frames - 1) * (spec.arrive ?? 0.8));
    let arrived = false;
    on('move', { name });
    await moves.play(
      m,
      (v) => screen.uploadFrame(v),
      (f) => {
        if (!current) return;
        current.frame = f;
        filmed = spec.cams[Math.min(f, spec.frames - 1)];
        if (shown !== 'frame') busyUntil = 0; // the film is up: drawn as its frames come, not every screen frame
        shown = 'frame';
        if (spec.leaf) on('leaf', { name, frame: f, t: spec.leaf[Math.min(f, spec.leaf.length - 1)] });
        if (!arrived && f >= arriveAt) {
          arrived = true;
          o.arrive?.();
        }
        if (ahead && f >= 2) screen.stage(ahead);
        fresh = true;
        wake();
      },
    );
    if (!arrived) o.arrive?.();
    stillCam = spec.cams[spec.frames - 1];
    stillName = spec.still;
    current = null;
    const s = await loadStill(spec.still).catch(() => null);
    if (s && screen.setStill(s)) {
      // the still goes up between two frames: the last filmed frame, then the same view living
      shown = 'still';
      screen.dropVideo();
    }
    filmReading = false;
    setMode('still');
    liveLevel = 0;
    busy(800);
    on('still', { name: spec.still });
    moves.release(spec.file);
    if (warmed === spec.file) warmed = '';
    return true;
  }

  /** Back to the room from a still: the still dissolves while the room eases out from the same framing. */
  function leave() {
    if (mode !== 'still' || !stillCam) return Promise.resolve();
    const a = anglesOf(stillCam);
    setMode('leaving');
    cam.yaw = cam.tYaw = cam.yaw + wrap(a.yaw - cam.yaw);
    cam.pitch = cam.tPitch = a.pitch;
    cam.zoom = cam.tZoom = Math.max(1, a.zoom);
    cam.head = 0;
    Object.assign(fade, { on: true, t0: performance.now(), ms: 520, from: 1, to: 0 });
    busy(1200);
    shown = 'room';
    return turnTo(a.yaw, a.pitch, 1, 1, 900).then(() => {
      setMode('room');
      stillCam = null;
      screen.release(); // the room shows neither the still nor the film
      on('room');
    });
  }

  /** @param {number} yaw @param {number} pitch @param {number} zoom @param {number} head @param {number} ms */
  function turnTo(yaw, pitch, zoom, head, ms) {
    return new Promise((done) => {
      Object.assign(tween, {
        on: true,
        t0: performance.now(),
        ms,
        from: [cam.yaw, cam.pitch, cam.zoom, cam.head],
        to: [cam.yaw + wrap(yaw - cam.yaw), pitch, zoom, head],
        done,
      });
      busy(ms + 100);
    });
  }

  // --- input: look, pinch, tap, hold ----------------------------------------------------------------------
  /** What is under a screen point: an object's app and where, or null. @param {number} x @param {number} y */
  function pick(x, y) {
    const r = canvas.getBoundingClientRect();
    const nx = ((x - r.left) / r.width) * 2 - 1;
    const ny = -(((y - r.top) / r.height) * 2 - 1);
    const rr = ray(now.eye, now.q, now.tan, size.w / size.h, nx, ny);
    /** @type {{ app: string, point: Vec3, d: number } | null} */
    let best = null;
    for (const [app, boxes] of Object.entries(scene.hotspots)) {
      for (const b of boxes) {
        const d = hitBox(rr, b.min, b.max);
        if (d === null || (best && d >= best.d)) continue;
        best = { app, point: [rr.o[0] + rr.d[0] * d, rr.o[1] + rr.d[1] * d, rr.o[2] + rr.d[2] * d], d };
      }
    }
    return best;
  }
  /** Where a point in the room is on screen, in CSS pixels. @param {Vec3} p */
  function toScreen(p) {
    const q = project(VP, p);
    return { x: (q.x * 0.5 + 0.5) * size.w, y: (-q.y * 0.5 + 0.5) * size.h, front: q.front };
  }

  const ptrs = new Map();
  /** @type {{ x: number, y: number, lx: number, ly: number, t: number, moved: number } | null} */
  let drag = null;
  let pinch0 = 0;
  let zoom0 = 1;
  /** @type {{ hit: { app: string, point: Vec3 }, t0: number, timer: number } | null} */
  let hold = null;
  /** Optional drag interceptor (e.g. scrubbing the organ's seek rail without turning the room).
   * @type {{ down: (x: number, y: number) => boolean, move: (x: number, y: number) => void, up: () => void } | null} */
  let scrubber = null;
  let scrubbingId = -1;
  const cancelHold = () => {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold = null;
    on('hold', { state: 'cancel' });
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'room') return;
    canvas.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect();
    const at = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (ptrs.size === 0 && scrubber?.down(at.x, at.y)) {
      scrubbingId = e.pointerId;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) {
      cancelHold();
      const [a, b] = [...ptrs.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      zoom0 = cam.tZoom;
      drag = null;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), moved: 0 };
    cam.vYaw = cam.vPitch = 0;
    const hit = pick(e.clientX, e.clientY);
    const t0 = performance.now();
    const h = {
      hit: hit || { app: '', point: /** @type {Vec3} */ ([0, 0, 0]) },
      t0,
      timer: window.setTimeout(() => {
        if (!drag || drag.moved >= 12) return;
        on('hold', { state: 'start', app: h.hit.app, ...at });
        const tick = () => {
          if (hold !== h) return;
          const frac = Math.min(1, (performance.now() - t0 - 95) / (HOLD_MS - 95));
          on('hold', { state: 'progress', app: h.hit.app, frac });
          if (frac < 1) return void requestAnimationFrame(tick);
          hold = null;
          drag = null;
          on('hold', { state: 'done', app: h.hit.app, ...at });
        };
        requestAnimationFrame(tick);
      }, 95),
    };
    hold = h;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerId === scrubbingId) {
      const r = canvas.getBoundingClientRect();
      scrubber?.move(e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0 > 10) cam.tZoom = Math.max(1, Math.min(1.9, zoom0 * (d / pinch0)));
      busy();
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.lx;
    const dy = e.clientY - drag.ly;
    drag.lx = e.clientX;
    drag.ly = e.clientY;
    drag.moved += Math.hypot(dx, dy);
    if (drag.moved > 9) {
      cancelHold();
      on('look');
    }
    const radPerPx = (2 * Math.atan(now.tan)) / size.h;
    cam.tYaw += dx * radPerPx;
    cam.tPitch = Math.max(-1.4, Math.min(1.4, cam.tPitch + dy * radPerPx));
    cam.vYaw = dx * radPerPx * 0.4;
    cam.vPitch = dy * radPerPx * 0.3;
    busy();
  });
  const end = (/** @type {PointerEvent} */ e) => {
    ptrs.delete(e.pointerId);
    if (e.pointerId === scrubbingId) {
      scrubbingId = -1;
      scrubber?.up();
      return;
    }
    if (ptrs.size > 0 || !drag) return;
    const wasTap = drag.moved < 11 && performance.now() - drag.t < 360;
    drag = null;
    cancelHold();
    if (!wasTap || mode !== 'room') return;
    const hit = pick(e.clientX, e.clientY);
    const r = canvas.getBoundingClientRect();
    on('tap', { app: hit?.app || '', point: hit?.point || null, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (mode !== 'room') return;
      e.preventDefault();
      cam.tZoom = Math.max(1, Math.min(1.9, cam.tZoom * Math.exp(-e.deltaY * 0.0012)));
      busy();
    },
    { passive: false },
  );
  /** @param {DeviceOrientationEvent} ev */
  const orient = (ev) => {
    if (ev.gamma == null || ev.beta == null) return;
    if (!tilt.base) tilt.base = { g: ev.gamma, b: ev.beta };
    tilt.base.g += (ev.gamma - tilt.base.g) * 0.004;
    tilt.base.b += (ev.beta - tilt.base.b) * 0.004;
    const clamp = (/** @type {number} */ v) => Math.max(-1, Math.min(1, v));
    tilt.x = clamp((ev.gamma - tilt.base.g) / 28);
    tilt.y = clamp((ev.beta - tilt.base.b) / 28);
  };
  /** The tilt is listened to only while it can move the eye: in the room, in sight, with tilt on (the sensor's
   * events otherwise wake the page some 60 times a second for nothing). Listening again, the phone as it is held
   * then is level. */
  let sensing = false;
  function sense() {
    const want = tilt.on && mode === 'room' && !covered && !document.hidden;
    if (want === sensing) return;
    sensing = want;
    if (want) {
      tilt.base = null;
      addEventListener('deviceorientation', orient, true);
    } else {
      removeEventListener('deviceorientation', orient, true);
      tilt.x = tilt.y = 0;
    }
  }

  // --- size -----------------------------------------------------------------------------------------------
  /** A reading still is on screen, or a filmed move between two of them (a page turned). */
  const reading = () => (shown === 'still' && READING_STILLS.has(stillName)) || (shown === 'frame' && filmReading);
  /** The canvas's pixels at `d` to a CSS pixel. @param {number} d @returns {[number, number]} */
  const pixels = (d) => [Math.max(1, Math.round(size.w * d)), Math.max(1, Math.round(size.h * d))];
  /** The canvas's pixels for its size and what it shows: at most `dprCap` to a CSS pixel, READING_DPR for a reading
   * still that can be kept between relights (its picture made ready at that size here, so a GPU that cannot keep it
   * never has the still drawn directly at the higher density). @returns {[number, number]} */
  function backing() {
    const dev = window.devicePixelRatio || 1;
    size.dpr = Math.min(dev, dprCap);
    const d = Math.min(dev, READING_DPR);
    if (d > size.dpr && reading() && screen.layer.fits(...pixels(d))) size.dpr = d;
    return pixels(size.dpr);
  }
  /** The canvas wants other pixels than it has. */
  const stale = () => {
    const [w, h] = backing();
    return canvas.width !== w || canvas.height !== h;
  };
  /** Gives the canvas its pixels: only just before a frame is drawn, since setting them clears it (a canvas shown
   * cleared is a black frame). */
  function fit() {
    const [w, h] = backing();
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }
  /** The canvas's size on the page and the part of it the visual viewport shows (the soft keyboard), when either
   * changed: a new size is drawn at once, in the same task, so the canvas is never shown cleared or stretched. */
  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    const vv = window.visualViewport;
    const visH = vv ? Math.max(1, Math.min(h, vv.height + vv.offsetTop)) : h;
    if (w === size.w && h === size.h && visH === size.visH) return;
    const boxed = w !== size.w || h !== size.h;
    size.w = w;
    size.h = h;
    size.visH = visH;
    if (boxed && mode !== 'loading' && !covered && !document.hidden) {
      lastDraw = performance.now();
      fit();
      draw(lastDraw / 1000);
    }
    busy(200);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const vv = window.visualViewport;
  vv?.addEventListener('resize', resize);
  vv?.addEventListener('scroll', resize);
  resize();
  fit();
  const seen = () => {
    sense();
    if (document.hidden) screen.layer.free();
    else {
      last = performance.now();
      busy(300);
    }
  };
  document.addEventListener('visibilitychange', seen);
  // a lost context takes the kept still with it; once it is back the still may be kept again
  const lost = () => screen.layer.lost();
  const restored = () => screen.layer.restored();
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);

  /** Lets everything go: the listeners, the frame loop and the context. */
  function takeDown() {
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(idleTimer);
    idleTimer = 0;
    covered = true;
    sense();
    ro.disconnect();
    vv?.removeEventListener('resize', resize);
    vv?.removeEventListener('scroll', resize);
    document.removeEventListener('visibilitychange', seen);
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // --- start ----------------------------------------------------------------------------------------------
  // a room that cannot be drawn (its pictures did not come, a program did not build) leaves nothing behind
  try {
    await Promise.all([loadRoom(), built]);
  } catch (e) {
    takeDown();
    throw e;
  }
  setMode('room');
  roomCamera();
  matrices();
  busy(500);

  return {
    gl,
    surfaces,
    atmosphere,
    get mode() {
      return mode;
    },
    get still() {
      return stillName;
    },
    /** The move in sight: its name, the frame shown and how many it has (null between moves). */
    get film() {
      return current ? { name: current.name, frame: current.frame, frames: current.spec.frames } : null;
    },
    get matrices() {
      return { V, P, VP, eye: now.eye };
    },
    enter,
    leave,
    pick,
    toScreen,
    loadStill,
    /** Installs a pointer drag interceptor (e.g. organ seek bar scrubbing).
     * @param {{ down: (x: number, y: number) => boolean, move: (x: number, y: number) => void, up: () => void } | null} s */
    setScrub(s) {
      scrubber = s;
    },
    /** Gets a move's video (and its still) ready ahead of a likely tap; the one warmed before is let go (a
     * phone has few video decoders). @param {string} name */
    warm(name) {
      const spec = scene.moves[name];
      if (!spec) return;
      if (warmed && warmed !== spec.file && current?.spec.file !== warmed) moves.release(warmed);
      warmed = spec.file;
      moves.prepare(spec.file, spec.frames).catch(() => {});
      loadStill(spec.still).catch(() => {});
    },
    /** Turns to face a wall. @param {'north' | 'east' | 'south' | 'west'} w */
    face(w) {
      if (mode !== 'room') return;
      const [yaw, pitch] = WALLS[w];
      cam.vYaw = cam.vPitch = 0;
      cam.tYaw = cam.yaw + wrap(yaw - cam.yaw);
      cam.tPitch = pitch;
      cam.tZoom = 1;
      busy(1200);
    },
    /** Looks a given way at once (for tests and the first frame). @param {number} yaw @param {number} pitch @param {number} [zoom] */
    look(yaw, pitch, zoom = 1) {
      cam.yaw = cam.tYaw = yaw;
      cam.pitch = cam.tPitch = pitch;
      cam.zoom = cam.tZoom = zoom;
      busy(200);
    },
    /** An app or the book covers the whole screen: stop drawing (true), or start again. @param {boolean} c */
    cover(c) {
      covered = c;
      sense();
      if (c) screen.layer.free();
      else busy(300);
    },
    /** Leans the eye to the foot of a filmed picture the screen shows only part of (1), or back to its middle (0):
     * with the keyboard up, the book's writing line stays in sight above it. @param {number} v */
    lean(v) {
      leaning.to = Math.max(0, Math.min(1, v));
      if (leaning.to !== leaning.now) busy(60);
    },
    /** Whether tilting the phone moves the eye. @param {boolean} v */
    tilt(v) {
      tilt.on = v;
      sense();
    },
    /** A surface's picture changed: draw the next frame. */
    changed() {
      dirty = true;
      wake();
    },
    destroy: takeDown,
  };
}

/** @typedef {Awaited<ReturnType<typeof createChapel>>} Chapel */
