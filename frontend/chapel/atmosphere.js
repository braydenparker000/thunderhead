// @ts-check
// Living room atmosphere and diegetic presence cues:
// 1. Real-time sky light, moon illumination, twilight/night tone, and subtle rain or snow outside the north
//    window (depth-tested behind the Gothic stone tracery via the room's per-pixel depth buffer).
// 2. Quiet radial brass/amber presence glows in 3D space: on the Liahona while the mind works or holds a
//    decision, and over the Book of Hours when an unread reply or fresh Briefing awaits (zero badges).

import { mesh, program } from './gl.js';
import { AURA_FRAG, AURA_VERT, WEATHER_FRAG, WEATHER_VERT } from './shaders.js';
import { moonAge, moonIllumination } from './sky.js';

/** @typedef {'clear' | 'cloudy' | 'rain' | 'snow'} WeatherKind */

/** The weather's words, each family by the kind it shows (the first found of these wins: snow, then rain, then
 * cloud; any other weather, sunny, fair or dry, is clear). */
const FAMILIES = /** @type {[WeatherKind, RegExp][]} */ ([
  [
    'snow',
    /^(snow(s|y|ing|ed|fall|flakes?|storms?|showers?)?|flurr(y|ies)|sleet(s|y|ing)?|blizzards?|hail(s|ing|storms?)?)$/,
  ],
  [
    'rain',
    /^(rain(s|y|ing|ed|fall|storms?|showers?)?|showers?|showery|drizzl(e|es|ed|y|ing)|downpours?|storm(s|y)?|thunder(s|y|storms?|showers?)?|lightning)$/,
  ],
  ['cloudy', /^(clouds?|cloudy|overcast|fog(s|gy)?|mist(s|y)?|haz(e|y))$/],
]);
/** Words that say the weather after them will not come ("no rain", "without snow", "not raining"). */
const NOT = new Set(['no', 'not', 'without', 'neither', 'nor', 'never', 'zero']);
/** Words where the weather turns ("no rain now, but snow later"): a "no" before one does not reach past it. */
const TURN = new Set(['but', 'and', 'with', 'then', 'though', 'although', 'however', 'yet', 'later', 'until', 'till']);

/** Infers precipitation/cloud state from the Briefing's plain-English weather text: its words in any of their forms
 * (rainy, showers, thunderstorms, flurries, partly cloudy), and none that it says will not come ("no rain expected",
 * "without snow", "rain-free", "free of fog"). @param {string} detail @returns {WeatherKind} */
export function weatherKind(detail) {
  /** @type {Set<WeatherKind>} */
  const found = new Set();
  // a "no" reaches to the end of its own clause at most
  for (const clause of (detail || '').toLowerCase().split(/[.,;:!?()\u2013\u2014]+/)) {
    const words = clause.split(/[^a-z]+/).filter(Boolean);
    let not = false;
    for (const [i, word] of words.entries()) {
      if (NOT.has(word) || (word === 'free' && words[i + 1] === 'of')) not = true;
      else if (TURN.has(word)) not = false;
      else if (!not && words[i + 1] !== 'free') {
        const kind = FAMILIES.find(([, re]) => re.test(word))?.[0];
        if (kind) found.add(kind);
      }
    }
  }
  return FAMILIES.find(([kind]) => found.has(kind))?.[0] ?? 'clear';
}

/**
 * Computes the room's sky gain (offset on the sky light group, 0 = as rendered), colour tint, star twinkle
 * multiplier, and window precipitation from the local clock, real moon phase, and Briefing weather.
 * @param {Date} [date] @param {string} [detail]
 */
export function atmosphereState(date = new Date(), detail = '') {
  const h = date.getHours() + date.getMinutes() / 60;
  const lit = moonIllumination(moonAge(date));
  const kind = weatherKind(detail);
  // twilight bands (dawn 5..7.5, dusk 17.5..20.5) lift the window blue gently; deep night shifts by moon phase
  const dusk = Math.max(0, 1 - Math.abs(h - 19.0) / 1.8);
  const dawn = Math.max(0, 1 - Math.abs(h - 6.2) / 1.5);
  const day = h >= 7.5 && h <= 17.5 ? 0.45 : 0;
  const twilight = Math.max(dusk, dawn);
  // moon illumination: new moon is deep starry dark (-0.22), full moon pours silver light (+0.28)
  let skyGain = (lit - 0.45) * 0.52 + twilight * 0.28 + day * 0.22;
  /** @type {[number, number, number]} */
  const tint = [
    (lit - 0.5) * 0.04 - twilight * 0.02 + day * 0.02,
    (lit - 0.5) * 0.05 + twilight * 0.02 + day * 0.04,
    (lit - 0.5) * 0.09 + twilight * 0.09 + day * 0.07,
  ];
  let twinkle = 0.32 * (1 - twilight * 0.55) * (1 - day * 0.65);
  let precipKind = 0;
  let precipAmount = 0;
  if (kind === 'cloudy') {
    skyGain -= 0.14;
    twinkle *= 0.22;
  } else if (kind === 'rain') {
    skyGain -= 0.18;
    twinkle *= 0.12;
    precipKind = 1;
    precipAmount = 0.72;
  } else if (kind === 'snow') {
    skyGain += 0.06;
    twinkle *= 0.18;
    precipKind = 2;
    precipAmount = 0.8;
  }
  return {
    skyGain: Math.max(-0.45, Math.min(0.65, skyGain)),
    tint,
    twinkle: Math.max(0.02, twinkle),
    precipKind,
    precipAmount,
    kind,
    lit: Math.round(lit * 100),
  };
}

/**
 * The north window weather quad and diegetic 3D presence auras (Liahona + Book of Hours).
 * @param {WebGL2RenderingContext} gl @param {any} scene
 */
export function createAtmosphere(gl, scene) {
  const weatherProg = program(gl, WEATHER_VERT, WEATHER_FRAG);
  const auraProg = program(gl, AURA_VERT, AURA_FRAG);

  // Build the north window weather quad behind the stone tracery (z = -4.46 m) from hotspots.astra when present
  const winBox = scene?.hotspots?.astra?.find((/** @type {any} */ b) => b.name === 'APP_ASTRA_WindowGlass');
  const wx0 = winBox ? winBox.min[0] : -1.26;
  const wx1 = winBox ? winBox.max[0] : 1.26;
  const wy0 = winBox ? winBox.min[1] : 1.4;
  const wy1 = winBox ? winBox.max[1] : 5.34;
  const wz = winBox ? Math.min(winBox.min[2], winBox.max[2]) - 0.05 : -4.46;
  const weatherMesh = mesh(
    gl,
    new Float32Array([wx0, wy0, wz, 0, 0, wx1, wy0, wz, 1, 0, wx1, wy1, wz, 1, 1, wx0, wy1, wz, 0, 1]),
    [
      { loc: 0, size: 3 },
      { loc: 1, size: 2 },
    ],
    new Uint16Array([0, 1, 2, 0, 2, 3]),
  );

  // Unit billboard quad for soft 3D radial presence auras
  const auraMesh = mesh(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), [{ loc: 0, size: 2 }]);

  /** Centre of a hotspot part, or fallback. @param {string} app @param {string} part @param {[number, number, number]} fb */
  const centre = (app, part, fb) => {
    const b = scene?.hotspots?.[app]?.find((/** @type {any} */ x) => x.name === part) ?? scene?.hotspots?.[app]?.[0];
    return b ? /** @type {[number, number, number]} */ ([0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2)) : fb;
  };
  const liahonaPos = centre('mind', 'APP_MIND_LiahonaOuter', [0.95, 1.52, -2.5]);
  const bookPos = centre('briefing', 'LIVE_BookOfHours_Pages', [-2.89, 0.85, 0.04]);
  bookPos[1] += 0.09; // float softly right over the open parchment

  let detail = '';
  let state = atmosphereState(new Date(), '');
  let lastCheck = performance.now();

  /** @type {{ mind: 'idle' | 'working' | 'waiting' | 'error', book: boolean }} */
  const presence = { mind: 'idle', book: false };

  return {
    get state() {
      const now = performance.now();
      if (now - lastCheck > 60_000) {
        lastCheck = now;
        state = atmosphereState(new Date(), detail);
      }
      return state;
    },
    /** Updates weather detail text from the Briefing. @param {string} d */
    setWeather(d) {
      if (d === detail) return;
      detail = d;
      lastCheck = performance.now();
      state = atmosphereState(new Date(), detail);
    },
    /** Updates diegetic presence cues (Liahona glow and Book of Hours unread aura).
     * @param {{ mind?: 'idle' | 'working' | 'waiting' | 'error', book?: boolean }} next */
    setPresence(next) {
      if (next.mind !== undefined) presence.mind = next.mind;
      if (next.book !== undefined) presence.book = next.book;
    },
    /** Draws north window rain/snow behind the stone tracery (depth-tested against room depth).
     * @param {Float32Array} viewProj @param {number} t @param {number} level */
    drawWeather(viewProj, t, level) {
      const st = this.state;
      if (!st.precipKind || st.precipAmount <= 0.005 || level <= 0.001) return;
      gl.useProgram(weatherProg.p);
      gl.uniformMatrix4fv(weatherProg.u('uViewProj'), false, viewProj);
      gl.uniform1f(weatherProg.u('uTime'), t % 10000);
      gl.uniform1i(weatherProg.u('uKind'), st.precipKind);
      gl.uniform1f(weatherProg.u('uAmount'), st.precipAmount * level);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.disable(gl.CULL_FACE);
      weatherMesh.draw();
      gl.depthMask(true);
    },
    /** Draws subtle diegetic presence auras in the room.
     * @param {Float32Array} viewM @param {Float32Array} projM @param {number} t @param {number} level */
    drawAuras(viewM, projM, t, level) {
      if (level <= 0.001 || (presence.mind === 'idle' && !presence.book)) return;
      gl.useProgram(auraProg.p);
      gl.uniformMatrix4fv(auraProg.u('uView'), false, viewM);
      gl.uniformMatrix4fv(auraProg.u('uProj'), false, projM);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.disable(gl.CULL_FACE);

      if (presence.mind !== 'idle') {
        const pulse =
          presence.mind === 'working'
            ? 0.14 + 0.1 * (0.5 + 0.5 * Math.sin(t * 2.2))
            : presence.mind === 'waiting'
              ? 0.16 + 0.06 * (0.5 + 0.5 * Math.sin(t * 1.1))
              : 0.12 + 0.05 * (0.5 + 0.5 * Math.sin(t * 3.0));
        const col =
          presence.mind === 'error'
            ? [0.95, 0.34, 0.22]
            : presence.mind === 'waiting'
              ? [1.0, 0.82, 0.44]
              : [1.0, 0.74, 0.38];
        gl.uniform3fv(auraProg.u('uPos'), liahonaPos);
        gl.uniform1f(auraProg.u('uRadius'), 0.44);
        gl.uniform1f(auraProg.u('uSlack'), 0.22);
        gl.uniform3f(auraProg.u('uColor'), col[0], col[1], col[2]);
        gl.uniform1f(auraProg.u('uStrength'), pulse * level);
        auraMesh.draw(gl.TRIANGLE_STRIP);
      }

      if (presence.book) {
        const breathe = 0.09 + 0.045 * (0.5 + 0.5 * Math.sin(t * 1.35 + 1.2));
        gl.uniform3fv(auraProg.u('uPos'), bookPos);
        gl.uniform1f(auraProg.u('uRadius'), 0.48);
        gl.uniform1f(auraProg.u('uSlack'), 0.18);
        gl.uniform3f(auraProg.u('uColor'), 1.0, 0.78, 0.42);
        gl.uniform1f(auraProg.u('uStrength'), breathe * level);
        auraMesh.draw(gl.TRIANGLE_STRIP);
      }

      gl.depthMask(true);
    },
  };
}
