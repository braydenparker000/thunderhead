// @ts-check
// Every program the space is drawn with (WebGL2). World axes: y up, -z north. Light is worked out in the render's
// own scale and turned to screen colours at the last step by the render's film curve (`develop`, a table of
// 48 x 48 x 48), so the live room and the finished pictures of the set places are one photograph.

import { GRADED, LENS, STIRRED } from './grade.js';
import { NEAREST } from './night.js';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
#define PI 3.14159265359
${LENS}
`;
/** A side of each picture as it is painted onto the live room (around.js). */
export const TILE = 1536;

/** The film curve: scene light in, screen colour out. */
const FILM = `
uniform sampler2D uFilm;
vec3 develop(vec3 c) {
  vec3 f = clamp((log2(max(c, vec3(1e-6))) + 11.) / 17.5, 0., 1.) * 47.;
  float b = min(floor(f.z), 46.);
  vec2 at = vec2(f.x + .5, (f.y + .5) / 48.);
  vec3 p = texture(uFilm, vec2((b * 48. + at.x) / 2304., at.y)).rgb;
  vec3 q = texture(uFilm, vec2(((b + 1.) * 48. + at.x) / 2304., at.y)).rgb;
  return mix(p, q, f.z - b);
}
`;

/** Which of the six pictures round a place a direction falls on, and where. */
const FACING = `
vec3 facing(vec3 d) { // d in the place's own axes; xy on the picture, z its number (N E S W U D)
  vec3 a = abs(d);
  float m = max(a.x, max(a.y, a.z));
  vec2 q;
  float i;
  if (a.y > max(a.x, a.z)) { q = vec2(d.x, sign(d.y) * d.z); i = d.y > 0. ? 4. : 5.; }
  else if (a.x > a.z) { q = vec2(sign(d.x) * d.z, d.y); i = d.x > 0. ? 1. : 3.; }
  else { q = vec2(-sign(d.z) * d.x, d.y); i = d.z < 0. ? 0. : 2.; }
  return vec3(q / m * .5 + .5, i);
}
`;

/** What hangs and travels in the night (night.js): the moon in its phase, its craters casting shadows along the line of
 * dusk (red: how light the ground is; green and blue: which way it slopes), and small lights on their way between the
 * worlds. Colours as the screen shows them. */
const HEAVENS = `
uniform sampler2D uMoon;
uniform vec3 uMoonAt, uMoonX, uMoonY, uSun;
uniform vec2 uMoonIs; // how wide, and how much of it is lit
uniform vec4 uLights[${NEAREST}];
uniform float uTime, uLate;
vec3 moonlit(vec3 c, vec3 D, float sky, float air) {
  float f = dot(D, uMoonAt);
  if (f < .8) return c;
  vec2 q = vec2(dot(D, uMoonX), dot(D, uMoonY)) / (f * uMoonIs.x);
  float r = length(q);
  vec3 glow = vec3(.50, .60, .82) * (exp(-max(r - 1., 0.) * 2.6) * .42 + exp(-max(r - 1., 0.) * .55) * .16) * uMoonIs.y * max(sky, air * .55);
  c += glow;
  float w = fwidth(r) * 1.2, on = (1. - smoothstep(1. - w, 1., r)) * sky;
  if (on <= 0.) return c;
  vec3 N = vec3(q, sqrt(max(1. - r * r, 0.))), t = texture(uMoon, q * .5 + .5).rgb;
  vec3 L = normalize(uSun), M = normalize(N + vec3((t.gb - .5) * 1.7, 0.));
  float day = dot(N, L), lit = smoothstep(-.03, .16, day) * clamp(dot(M, L) * 1.25 + .28, 0., 1.15);
  // the side turned away is as light as the air before it
  return mix(c, vec3(.97, .98, 1.) * (1. - exp(t.r * lit * -2.)) + t.r * .05 + glow * .75 * (1. - .85 * min(lit, 1.)), on);
}
vec3 deep(vec3 c, float sky) { // the sky behind its stars, darker than the lit stone before it
  return c * mix(vec3(1.), vec3(.60, .63, .68) + vec3(.40, .37, .32) * smoothstep(.42, .95, max(c.r, c.b)), sky);
}
vec3 travelling(vec3 c, vec3 D, float out_) {
  for (int i = 0; i < ${NEAREST}; i++) {
    float a = length(D - uLights[i].xyz);
    if (a < .03) c += vec3(1., .74, .40) * (exp(a * a * -9e5) * 1.3 + exp(a * -420.) * .5 + exp(a * -150.) * .10) * uLights[i].w * out_;
  }
  return c;
}
`;

// ------------------------------------------------------------------ the room, live
export const ROOM_VERT = `${HEAD}
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 aNor;
layout(location = 2) in vec4 aTan;
layout(location = 3) in vec2 aUv;
layout(location = 4) in vec2 aLm;
uniform mat4 uViewProj;
uniform vec3 uLo, uSize;
uniform vec4 uBox;   // where its picture coordinates start, and how far they run
uniform vec4 uHinge; // a door leaf's hinge (x, z) and its turn (cos, sin); 0 0 1 0 for all that stands still
out vec3 vPos;
out vec3 vNor;
out vec4 vTan;
out vec2 vUv;
out vec2 vLm;
out float vStir;
${STIRRED}
vec3 swing(vec3 p) { return vec3(p.x * uHinge.z + p.z * uHinge.w, p.y, p.z * uHinge.z - p.x * uHinge.w); }
void main() {
  vec3 h = vec3(uHinge.x, 0., uHinge.y);
  vPos = swing(uLo + aPos.xyz * uSize - h) + h;
  vNor = swing(aNor.xyz);
  vTan = vec4(swing(aTan.xyz), aTan.w);
  vUv = uBox.xy + aUv * uBox.zw;
  vLm = aLm;
  vStir = stirred(vPos);
  gl_Position = uViewProj * vec4(vPos, 1.);
}`;

/** How many sizes a slot's pictures have, each half the last: what is far off is read from a small one, or it glitters. */
export const SIZES = 3;
/** The film's table as a cube: one look in it. */
const FILMED = `
uniform mediump sampler3D uFilm;
vec3 develop(vec3 c) { return texture(uFilm, (clamp((log2(max(c, vec3(4e-4))) + 11.) / 17.5, 0., 1.) * 47. + .5) / 48.).rgb; }
`;
/**
 * The room's surface: its picture lit by the baked light, the room's reflection in it, and on polished floors each
 * lamp's own long streak. Over it, while gliding, the finished pictures of the places at either end are painted
 * where they could see it (`uSlot`), the truer of the two at each spot; and where they cover it nothing else is
 * worked out at all, which on most of a walk is most of what one sees.
 * @param {{ color: boolean, normal: boolean, orm: boolean, floor: boolean, pipe: boolean, lamps: number }} o
 */
export const roomFrag = (o) => `${HEAD}
${o.color ? '#define COLOR' : ''}
${o.normal ? '#define NORMAL' : ''}
${o.orm ? '#define ORM' : ''}
${o.floor ? '#define FLOOR' : ''}
${o.pipe ? '#define PIPE' : ''}
in vec3 vPos;
in mediump vec3 vNor;
in mediump vec4 vTan;
in vec2 vUv;
in vec2 vLm;
in mediump float vStir;
uniform mediump sampler2D uColorMap, uNormalMap, uOrmMap, uLight, uShade;
uniform mediump sampler2D uLow; // what is left of the light when the candles burn low, as a root
uniform mediump samplerCube uEnv; // what stands round the room, as a root, blurred more in each smaller size
uniform vec3 uEye;
uniform mediump vec3 uAlbedo, uGlow;
uniform mediump vec3 uFinish; // roughness, metal, relief
uniform float uScale, uPixel, uLate;
uniform vec4 uLamp[${o.lamps}]; // those whose streaks one may see: web axes, and how bright
uniform vec4 uKind[${o.lamps}]; // where on the sheet its shadows are, and in which colour; how wide it is
uniform int uMany;
uniform vec4 uGrid; // half the floor's side, columns, rows
uniform mediump sampler2DArray uPicA, uPicB;
uniform highp sampler2DArray uFarA, uFarB;
uniform vec3 uFromA, uFromB;
uniform mat3 uTurnA, uTurnB;
uniform vec2 uSlot;
out vec4 color;
${FILMED}
${GRADED}
${FACING}
const vec3 PROBE = vec3(0., 7., 0.), HALF = vec3(10.6, 9.5, 10.6), MID = vec3(0., 9., 0.);

// how well a place saw this spot, 0 to 1; where that is on its pictures, and how small they may be read there (at); and how
// coarse they are, and with that how far short of the truth (off: for they were seen from another side)
float sight(highp sampler2DArray far, vec3 from, mat3 turn, float w, vec3 N0, vec3 V, float nv, float D, out vec4 at, out vec2 off) {
  vec3 v = vPos - from;
  float d = length(v), slant = abs(dot(N0, v)) / d, same = -dot(v, V) / d;
  // how many screen dots one dot of the picture is stretched over: past a few, the live room is the sharper
  float even = d * (2. / ${TILE}.) / (D * uPixel), thin = even * max(nv, .02) / max(slant, .02);
  off = vec2(.5 * log2(even * thin));
  at = vec4(facing(turn * v), clamp(-off.x - .4, 0., ${SIZES - 1}.));
  off.y += 5. * (1. - same);
  float a = (1. - smoothstep(1.8, 4., thin)) * w;
#ifdef FLOOR
  a *= smoothstep(.86, .97, same); // (what a floor mirrors goes with the eye)
#endif
  if (a < .003) return 0.;
  float slack = d * .009 / max(slant, .07) + .03;
  return a * (1. - smoothstep(slack, slack * 2.4, d - 1. / max(textureLod(far, at.xyz, 0.).r, .0005)));
}
#if defined(COLOR) || defined(ORM) || defined(NORMAL)
vec2 uv, ux, uy;
float fine;
/** which of a surface picture's sizes to read, so much coarser: told, for on a side street of the program the card may not ask */
vec4 drawn(mediump sampler2D t, float more) { return textureLod(t, uv, fine + more + log2(float(textureSize(t, 0).x))); }
#endif
vec3 lit(vec3 N0, vec3 V, float bend) {
#ifdef COLOR
#ifdef FLOOR
  mediump vec3 s = textureGrad(uColorMap, uv, ux, uy).rgb;
#else
  mediump vec3 s = drawn(uColorMap, 0.).rgb;
#endif
  mediump vec3 alb = s * (s * (s * .3053 + .6822) + .0125);
#else
  mediump vec3 alb = uAlbedo;
#endif
#ifdef ORM
  mediump vec3 orm = drawn(uOrmMap, 0.).rgb;
#else
  mediump vec3 orm = vec3(1., uFinish.x, uFinish.y);
#endif
  vec3 N = N0;
#ifdef NORMAL
  vec3 tt = normalize(vTan.xyz), bt = cross(N0, tt) * vTan.w;
  mediump vec3 nt = drawn(uNormalMap, 0.).xyz * 2. - 1.;
  N = normalize(tt * nt.x * uFinish.z + bt * nt.y * uFinish.z + N0 * nt.z);
  bend += max(.98 - length(nt), 0.); // many small slopes in one dot are a rougher one, not a glint
#endif
  mediump vec3 e = textureLod(uLight, vLm, 0.).rgb, L = e * e * 4.;
  if (uLate > 0.) {
    e = dusk(textureLod(uLow, vLm, 0.).rgb, alb);
    L *= e * e;
  }
  float nv = clamp(abs(dot(N, V)), 0., 1.) + .001;
  float rough = clamp(sqrt(orm.g * orm.g + min(bend, .22)), .08, 1.);
  mediump float metal = orm.b;
  // the room's reflection, corrected for where this spot stands in it
  vec3 R = reflect(-V, N), inv = 1. / (R + 1e-4);
  vec3 a = (MID + HALF - vPos) * inv, b = (MID - HALF - vPos) * inv, f = max(a, b);
  mediump vec3 env = textureLod(uEnv, vPos + R * max(min(min(f.x, f.y), f.z), 0.) - PROBE, clamp((log2(rough) + 3.) / .6, 0., 5.)).rgb;
  mediump vec3 F0 = mix(vec3(.04), alb, metal);
  vec4 r = rough * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); // Karis' fit of the reflection table
  float a4 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  mediump vec2 ab = vec2(-1.04, 1.04) * a4 + r.zw;
  mediump float occ = clamp(sqrt(dot(L, vec3(.3, .5, .2)) * 3.2), .06, 1.) * orm.r;
  vec3 spec = env * env * 16. * (F0 * ab.x + ab.y) * occ;
#ifdef PIPE
  // an organ pipe's sides see only its dark neighbours
  spec *= smoothstep(-.25, .95, dot(R, vec3(-vPos.x, 0., -vPos.z) / (length(vPos.xz) + .01))) + .08;
#endif
#ifdef FLOOR
  // the floor sees the candles themselves: long streaks towards you, as on any polished floor
  float al = rough * rough, k = al * .5, gv = nv * (1. - k) + k;
  vec2 g = clamp(vec2(vPos.x, -vPos.z) / (uGrid.x * 2.) + .5, .006, .994);
  for (int i = 0; i < uMany; i++) {
    vec3 l = uLamp[i].xyz - vPos;
    float d2 = dot(l, l), dl = sqrt(d2);
    vec3 l1 = l / dl, h = normalize(l1 + V);
    float nl = clamp(dot(N, l1), 0., 1.), nh = clamp(dot(N, h), 0., 1.);
    float wide = clamp(al + uKind[i].w / dl, 0., 1.), a2 = wide * wide, q = nh * nh * (a2 - 1.) + 1.;
    vec3 F = F0 + (1. - F0) * pow(1. - clamp(dot(h, V), 0., 1.), 5.);
    float sees = textureLod(uShade, (g + uKind[i].xy) / uGrid.yz, 0.)[int(uKind[i].z)];
    spec += F * sees * (al * al / (q * q * PI)) * nl / ((nl * (1. - k) + k) * gv * 4.) * vec3(1., .715, .43) * uLamp[i].w / d2;
  }
#endif
  return develop(alb * (1. - metal) * L + spec + (uGlow.x < 0. ? alb * -uGlow : uGlow));
}
void main() {
  vec3 N0 = normalize(vNor), V = uEye - vPos, tx = dFdx(N0), ty = dFdy(N0);
  float D = length(V);
  V /= D;
#if defined(COLOR) || defined(ORM) || defined(NORMAL)
  // (a little finer than one look at a dot would have it: many are taken, smooth.js)
  uv = vUv * uScale;
  ux = dFdx(uv) * .75;
  uy = dFdy(uv) * .75;
  fine = .25 * log2(max(dot(ux, ux) * dot(uy, uy), 1e-20));
#endif
  float nv = abs(dot(N0, V));
  vec4 pa, pb;
  vec2 wa = vec2(9.), wb = vec2(9.);
  float a = 0., b = 0.;
  if (uSlot.x > .001) a = sight(uFarA, uFromA, uTurnA, uSlot.x, N0, V, nv, D, pa, wa);
  if (uSlot.y > .001) b = sight(uFarB, uFromB, uTurnB, uSlot.y, N0, V, nv, D, pb, wb);
  // the truer of the two over the other
  a *= 1. - b * smoothstep(-.35, .35, wa.y - wb.y);
  mediump vec3 c = (1. - a) * (1. - b) > .004 ? lit(N0, V, (dot(tx, tx) + dot(ty, ty)) * .6) : vec3(0.);
  if (b * (1. - a) > .004) c = mix(c, textureLod(uPicB, pb.xyz, pb.w).rgb, b);
  if (a > .004) c = mix(c, textureLod(uPicA, pa.xyz, pa.w).rgb, a);
#ifdef COLOR
  // what a picture is too coarse to have of the surface's own drawing
  float more = mix(b > .004 ? wb.x : 0., wa.x, a);
  if (more > .02 && a + b > .5) {
    vec3 f = (drawn(uColorMap, 0.).rgb + .05) / (drawn(uColorMap, more + .85).rgb + .05);
    c *= mix(vec3(1.), clamp(f, .4, 2.2), min(more * 2.5, 1.) * (1. - (1. - a) * (1. - b)));
  }
#endif
  color = vec4(graded(c * vStir), 1.);
}`;
/** The room's reflection, in six blurs on one sheet, laid round a ball (`uEnv`): one side of it (`uSide`: right, down and
 * out), in one blur. */
export const BALL_FRAG = `${HEAD}
in vec2 vUv;
uniform sampler2D uSheet;
uniform float uBlur;
uniform mat3 uSide;
out vec4 color;
void main() {
  vec3 D = normalize(uSide * vec3(vUv * 2. - 1., 1.));
  vec2 e = vec2(atan(D.z, D.x) / (2. * PI) + .5, asin(clamp(D.y, -1., 1.)) / PI + .5);
  bool big = uBlur < 1.5;
  vec2 z = big ? vec2(1024., 512.) : vec2(512., 256.);
  float i = uBlur - 2.;
  vec2 o = big ? vec2(0., uBlur * 512.) : vec2(mod(i, 2.) * 512., floor(i / 2. + .01) * 256. + 1024.);
  color = textureLod(uSheet, (o + vec2(e.x * (z.x - 4.) + 2., clamp(e.y * z.y, .5, z.y - .5))) / vec2(1024., 1536.), 0.);
}`;

/** The room as distances from a place's eye (one over them), for what each picture could see. */
export const FAR_FRAG = `${HEAD}
in vec3 vPos;
uniform vec3 uEye;
out vec4 color;
void main() { color = vec4(1. / length(vPos - uEye), 0., 0., 1.); }`;

// ------------------------------------------------------------------ the pictures round a set place
export const PICTURE_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform mat4 uViewProj;
uniform vec3 uAt, uX, uY; // the picture's middle, and half its width and height, from the eye
uniform vec3 uEye;
out vec2 vUv;
out vec3 vWay;
void main() {
  vUv = aCorner * .5 + .5;
  vWay = uAt + uX * aCorner.x + uY * aCorner.y;
  gl_Position = uViewProj * vec4(uEye + vWay, 1.);
}`;
/**
 * Each spot moves with the candles that light it (`uShare`: how much of its light is the desk's, the altar's and the
 * crown's), and darkens as they burn low (`uDim`: what is left then). `outside`: a picture that sees some of the
 * night, whose clouds drift, whose stars and far windows flicker, and where the moon is (`uMask`: red all that is
 * outside, green the open sky, blue cloud).
 * @param {boolean} outside
 */
export const pictureFrag = (outside) => `${HEAD}
${outside ? '#define OUTSIDE' : ''}
in vec2 vUv;
in vec3 vWay;
uniform sampler2D uPic, uShare, uDim;
uniform vec2 uInner; // the picture's part of its file (a few dots of margin all round), scale and start
uniform vec4 uLive;
uniform float uFade, uFlick;
out vec4 color;
${GRADED}
#ifdef OUTSIDE
uniform sampler2D uMask;
uniform vec3 uAt, uX, uY;
${HEAVENS}
vec2 spot(vec3 d) { // where a way falls on this picture
  float k = dot(uAt, uAt), f = dot(d, uAt) / k;
  return (vec2(dot(d, uX), dot(d, uY)) / (f * k) * .5 + .5) * uInner.x + uInner.y;
}
vec3 drifted(vec3 c, vec3 D, float by) {
  vec2 at = spot(vec3(D.x * cos(by) - D.z * sin(by), D.y, D.x * sin(by) + D.z * cos(by)));
  return mix(c, textureLod(uPic, at, 0.).rgb, textureLod(uMask, at, 0.).b);
}
#endif
void main() {
  vec2 st = vUv * uInner.x + uInner.y;
  vec3 q = texture(uShare, st).rgb, c = texture(uPic, st).rgb;
#ifdef OUTSIDE
  vec3 m = texture(uMask, st).rgb, D = normalize(vWay);
  float beyond = smoothstep(.12, .48, m.r); // through the glass; over a half, which lit window it is of the city's
  if (beyond > .01) {
    if (m.b > .03) { // the clouds go by: two copies of them, each fading as it has gone its way
      float a = fract(uTime / 54.), b = fract(a + .5);
      vec3 gone = drifted(c, D, (a - .5) * .030) * (1. - abs(a * 2. - 1.)) + drifted(c, D, (b - .5) * .030) * (1. - abs(b * 2. - 1.));
      c = mix(c, gone, m.b);
    }
    float bright = max(c.r, c.b), id = texelFetch(uMask, ivec2(st * vec2(textureSize(uMask, 0))), 0).r, k = floor((1. - id) * 127.5 + .5) * step(.5, id);
    float h = fract(k * .61803);
    // a window over there: its own candle, put out for a while now and then, and most of them in the small hours
    float window_ = step(.5, k) * smoothstep(.06, .24, c.r - c.b) * smoothstep(.26, .5, c.r);
    float shut = smoothstep(.93, .97, sin(uTime * (.012 + .02 * h) + h * 60.)) + step(h, uLate * .55);
    c *= 1. - window_ * (min(shut, 1.) * .72 + .16 * sin(uTime * (1.3 + 2.6 * h) + h * 90.) * (1. - min(shut, 1.)));
    if (m.g * bright > .2) { // the stars, each a point brighter than the sky round it, twinkle; the Milky Way's haze is still
      vec2 px = 3. / vec2(textureSize(uPic, 0));
      vec3 round_ = texture(uPic, st + px).rgb + texture(uPic, st - px).rgb + texture(uPic, st + px * vec2(1., -1.)).rgb + texture(uPic, st - px * vec2(1., -1.)).rgb;
      vec3 w = sin(D * vec3(311., 287., 353.)) * 3.;
      c *= 1. + m.g * smoothstep(.08, .3, bright - max(round_.r, round_.b) * .25) * .4 * (.6 * sin(uTime * 2.3 + w.x + w.y) + .4 * sin(uTime * 3.7 + w.y - w.z));
    }
    c = travelling(moonlit(deep(c, m.g), D, m.g, m.b), D, beyond);
  }
#endif
  float rest = clamp(1. - q.x - q.y - q.z, 0., 1.);
  c *= (dot(q, uLive.xyz) + rest * uLive.w + 1.) * uFlick * dusk(texture(uDim, st).rgb, c);
  color = vec4(graded(c), uFade);
}`;
/** The nearest thing round each dot of the distances (one over them): a thin candle is not to be painted on the wall behind. */
export const WIDE_FRAG = `${HEAD}
uniform sampler2D uPic;
out vec4 color;
void main() {
  float m = 0.;
  for (int i = 0; i < 9; i++) m = max(m, texelFetch(uPic, clamp(ivec2(gl_FragCoord.xy) + ivec2(i % 3 - 1, i / 3 - 1), ivec2(0), textureSize(uPic, 0) - 1), 0).r);
  color = vec4(m, 0., 0., 1.);
}`;
/** A picture laid into a slot's sheet, for painting on the live room. */
export const COPY_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform vec2 uInner;
out vec2 vUv;
void main() { vUv = (aCorner * .5 + .5) * uInner.x + uInner.y; gl_Position = vec4(aCorner, 0., 1.); }`;
export const COPY_FRAG = `${HEAD}
in vec2 vUv;
uniform sampler2D uPic, uDim;
out vec4 color;
${GRADED}
void main() {
  vec2 t = .25 / vec2(textureSize(uPic, 0)) * float(textureSize(uPic, 0).x) / ${TILE}.;
  color = (texture(uPic, vUv + vec2(-t.x, -t.y)) + texture(uPic, vUv + vec2(t.x, -t.y)) + texture(uPic, vUv + vec2(-t.x, t.y)) + texture(uPic, vUv + t)) * .25;
  color.rgb *= dusk(texture(uDim, vUv).rgb, color.rgb);
}`;

// ------------------------------------------------------------------ the night outside
export const NIGHT_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform vec3 uRayX, uRayY, uRayZ;
out vec3 vRay;
void main() { vRay = uRayZ + uRayX * aCorner.x + uRayY * aCorner.y; gl_Position = vec4(aCorner, 1., 1.); }`;
/** Where the city's two pictures lie on the sky: the wide one all round, the near one on the city itself. */
const CITY = `
uniform sampler2D uCity, uNear;
vec4 city(vec2 at, float lat) { // at.x once round, lat in degrees
  vec4 wide = textureLod(uCity, vec2(at.x, clamp((lat + 52.) / 108., .002, .998)), 0.);
  wide.a *= step(-52., lat) * step(lat, 56.);
  vec2 q = vec2((at.x - .1328125) / .234375, (lat + 34.013671875) / 78.046875);
  float e = min(min(q.x, 1. - q.x), min(q.y, 1. - q.y));
  if (e < .004) return wide;
  return mix(wide, textureLod(uNear, q, 0.), smoothstep(.004, .03, e));
}
vec3 round_(vec3 D) { return vec3(atan(D.z, D.x) / (2. * PI) + .5, asin(clamp(D.y, -1., 1.)) / PI + .5, degrees(asin(clamp(D.y, -1., 1.)))); }
`;
export const NIGHT_FRAG = `${HEAD}
in vec3 vRay;
uniform sampler2D uSky;
out vec4 color;
${FILM}
${GRADED}
${CITY}
${HEAVENS}
void main() {
  vec3 D = normalize(vRay), at = round_(D);
  vec3 s = textureLod(uSky, at.xy, 0.).rgb;
  vec4 c = city(at.xy, at.z);
  float below = 1. - smoothstep(-52., -50., at.z);
  vec3 cloud = textureLod(uCity, vec2(at.x, .01), 0.).rgb;
  vec3 seen = develop(mix(mix(s * s * .85, c.rgb * c.rgb * 1.7, c.a), cloud * cloud * 1.7, below));
  color = vec4(graded(travelling(moonlit(deep(seen, 1. - c.a), D, 1. - c.a, 0.), D, 1.)), 1.);
}`;
/** The brightest stars, each a point that twinkles; hidden where the city or its cloud stands before them. */
export const STAR_VERT = `${HEAD}
layout(location = 0) in vec3 aDir;
layout(location = 1) in vec4 aStar;
uniform mat4 uTurn; // the view with the eye at the middle
uniform float uDots, uTime;
out vec3 vC;
${CITY}
void main() {
  vec4 p = uTurn * vec4(aDir, 1.);
  gl_Position = p.xyww;
  vec3 at = round_(aDir);
  float hid = city(at.xy, at.z).a;
  gl_PointSize = max(2., (aStar.w * 9. + 5.) / 2500. * 2. * uDots);
  vC = aStar.rgb * (aStar.w * 2.6 + .35) * (sin(uTime * (aStar.x * 3. + 1.1) + aStar.y * 90.) * .16 + .92) * (1. - smoothstep(.2, .7, hid));
}`;
export const STAR_FRAG = `${HEAD}
in vec3 vC;
out vec4 color;
void main() {
  float d = length(gl_PointCoord * 2. - 1.);
  color = vec4(vC * exp(d * d * -7.5), 1.);
}`;

// ------------------------------------------------------------------ flames, motes, the clock
/** A candle's flame: a drop of light, blue at its foot and clear about the wick, white where the film can hold no more,
 * orange only at its edge. Round it what a lens makes of a thing so bright: a rim that runs from white to orange, and
 * a wide soft glow, as strong as the flame is large on the screen; the square it is drawn on is no larger than its glow
 * can be seen. */
export const FLAME_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aFlame; // where, and how tall
layout(location = 2) in float aOn; // 0: out; else 1 and which of the four flickers it keeps to; 5: behind red glass
uniform mat4 uViewProj;
uniform vec3 uRight, uUp, uBack;
out vec2 vP;
out float vSeed;
flat out vec4 vGlow; // the rim's strength and width, the soft glow's (in flames)
flat out float vDot; // a screen dot, in flames
flat out float vRed; // whether it burns behind red glass
void main() {
  int own = int(aOn + .5) - 1;
  float stir = own < 0 ? 0. : uDusk.z * (1. + uStir[min(own, 3)]) - 1., h = own < 0 ? 0. : aFlame.w * (1. + 1.4 * stir);
  vRed = own == 4 ? 1. : 0.;
  vSeed = fract(float(gl_InstanceID) * .618);
  vec4 foot = uViewProj * vec4(aFlame.xyz + uBack * .03, 1.), tall = uViewProj * vec4(uUp * h, 0.);
  float dots = length(tall.xy / uFrame.xy) / max(foot.w, .01), unit = 2. / (max(uFrame.x, uFrame.y) * 780.);
  float area = dots * dots * .2, near = 3.4 * unit, wide = 24. * unit;
  vGlow = vec4(3.2 * sqrt(area / (area + 8. * near * near)), near / dots, 1.15 * sqrt(area / (area + 6. * wide * wide)), wide / dots) * vec4(1. + 4. * stir, 1., 1. + 4. * stir, 1.);
  vDot = 1. / dots;
  float reach = max(vGlow.y * sqrt(max(pow(vGlow.x / .015, .667) - 1., 0.)), vGlow.w * log(max(vGlow.z / .01, 1.)));
  vP = aCorner * (min(reach, 14.) + .75);
  vec3 p = aFlame.xyz + vec3(0., h * .45, 0.) + (uRight * vP.x + uUp * vP.y) * h + uBack * .03;
  gl_Position = h > 0. ? uViewProj * vec4(p, 1.) : vec4(2., 2., 2., 1.);
}`;
export const FLAME_FRAG = `${HEAD}
in vec2 vP;
in float vSeed;
flat in vec4 vGlow;
flat in float vDot, vRed;
uniform float uTime, uGain;
out vec4 color;
void main() {
  float t = uTime * 3.1 + vSeed * 40.;
  float sway = sin(t) * .05 + sin(t * 2.3) * .03, breathe = sin(t * 1.7) * .05 + 1. + (vSeed - .5) * .16;
  float y = (vP.y + .45) / breathe, x = vP.x - sway * y * y; // y: 0 at the wick, 1 at the tip
  float w = (.34 + .08 * fract(vSeed * 7.3)) * pow(clamp(y, 0., 1.), .5) * pow(clamp(1. - y, 0., 1.), .62), in_ = w - abs(x), soft = max(.012, vDot * .7);
  float body = smoothstep(-soft, soft, in_) * step(0., y) * step(y, 1.), hot = smoothstep(0., .05, in_) * smoothstep(1.04, .74, y);
  float d = max(length(vec2(vP.x, vP.y - clamp(vP.y, -.25, .30))) - .09, 0.);
  vec3 rim = vGlow.x * pow(1. + d * d / (vGlow.y * vGlow.y), -1.5) * vec3(1., .66, .34);
  vec3 glow = 1. - exp(-rim - vGlow.z * exp(-d / vGlow.w) * vec3(1., .54, .20));
  vec3 flame = mix(vec3(1., .80, .44), vec3(1., .975, .88), hot) + vec3(-.75, -.45, .30) * smoothstep(.13, .02, y);
  float solid = body * mix(.35, 1., smoothstep(.02, .30, y));
  if (vRed > .5) { // the glass takes the shape from it, and all but the red
    solid = .85 * smoothstep(-.04, .16, in_) * smoothstep(0., .3, y);
    flame = vec3(1., .78, .54);
    glow *= vec3(1., .34, .22);
  }
  vec3 c = mix(glow, flame, solid);
  color = vec4(c, max(solid, dot(glow, vec3(.34)))) * uGain;
}`;
/** Dust in the candlelight: a few specks that hang and drift round whoever is standing there. */
export const MOTE_VERT = `${HEAD}
layout(location = 0) in vec3 aAt;
layout(location = 1) in vec4 aSpeck;
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform float uTime, uDots;
out float vLit;
const vec3 BOX = vec3(6., 4., 6.);
void main() {
  vec4 k = aSpeck;
  float t = uTime;
  vec3 wander = vec3(sin(t * .11 + k.x * 40.) * .05 + t * (k.x - .5) * .004,
                     t * (k.y * .0032 - .0010) + sin(t * .17 + k.y * 60.) * .02,
                     cos(t * .09 + k.z * 50.) * .05 + t * (k.z - .5) * .004);
  vec3 o = (fract(aAt + wander - uEye / BOX) - .5) * BOX;
  float far = length(o);
  vLit = smoothstep(.5, 1.1, far) * (1. - smoothstep(1.9, 2.9, far)) * (sin(t * (k.z * .9 + .4) + k.x * 30.) * .35 + .65);
  gl_Position = uViewProj * vec4(uEye + o, 1.);
  gl_PointSize = max(1., 2. * k.w * uDots / max(gl_Position.w, .05));
}`;
export const MOTE_FRAG = `${HEAD}
in float vLit;
uniform float uGain;
out vec4 color;
void main() {
  float d = length(gl_PointCoord * 2. - 1.);
  color = vec4(vec3(1., .74, .42) * (1. - smoothstep(.15, 1., d)) * vLit * .30 * uGain, 1.);
}`;
/** A falling star, on the plane of a window's glass and inside its clear light. */
export const FALL_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform mat4 uViewProj;
uniform vec3 uFoot, uRight, uEye;
uniform vec4 uWay; // the head and the tail, across and up
uniform float uDots;
out vec2 vP, vQ;
void main() {
  vec2 way = uWay.xy - uWay.zw, q = mix(uWay.zw, uWay.xy, aCorner.x * .5 + .5);
  vec3 p = uFoot + uRight * q.x + vec3(0., q.y, 0.);
  q += normalize(vec2(-way.y, way.x)) * aCorner.y * 3. * length(p - uEye) / uDots;
  vP = aCorner; vQ = q;
  gl_Position = uViewProj * vec4(uFoot + uRight * q.x + vec3(0., q.y, 0.), 1.);
}`;
export const FALL_FRAG = `${HEAD}
in vec2 vP, vQ;
uniform vec4 uLight; // half its width, where its arch springs, the arch's radius and how far off its centres are
uniform float uGain;
out vec4 color;
void main() {
  float x = abs(vQ.x), y = vQ.y - uLight.y, t = vP.x * .5 + .5;
  if (y < 0. ? x > uLight.x : length(vec2(x + uLight.w, y)) > uLight.z) discard;
  color = vec4(vec3(.80, .88, 1.) * t * t * t * exp(vP.y * vP.y * -4.) * smoothstep(1., .97, t) * uGain, 1.);
}`;
/** The great clock's hands: a sun for the hour (noon at the top, once round a day), a star for the minute, and the
 * moon where it is, in its real phase. */
export const HANDS_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform mat4 uViewProj;
out vec2 vP;
void main() { vP = aCorner; gl_Position = uViewProj * vec4(-aCorner.x * 1.36, 7.42 + aCorner.y * 1.36, 13.25, 1.); }`;
export const HANDS_FRAG = `${HEAD}
in vec2 vP;
uniform vec4 uHands; // the hour, the minute, the moon's place, its age
uniform float uFlick, uGain;
out vec4 color;
${FILM}
${GRADED}
vec2 along(vec2 p, float a) { return vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }
float inside(float d, float w) { return 1. - smoothstep(-w, w, d); }
float arm(vec2 q, float a, float b, float w) {
  return inside(max(abs(q.x) - (w * (1. - smoothstep(b - .10, b, q.y)) + .0005), max(a - q.y, q.y - b)), .004);
}
float burst(vec2 q, float r, float n, float dip) {
  float t = abs(fract(atan(q.x, q.y) / (2. * PI) * n) - .5) * 2.;
  return inside(length(q) - mix(r * dip, r, pow(t, 1.5)), .004);
}
float gold(vec2 p) {
  vec2 h = along(p, uHands.x), n = along(p, uHands.y), s = h - vec2(0., .40);
  float sun = max(arm(h, -.16, .80, .013), max(burst(s, .115, 16., .66), inside(length(s) - .068, .004)));
  return max(sun, max(arm(n, -.12, .56, .008), max(burst(n - vec2(0., .62), .078, 8., .38), inside(length(p) - .030, .004))));
}
void main() {
  vec2 p = vP, at = vec2(sin(uHands.z), cos(uHands.z)) * .27, q = (p - at) / .062, o = p - vec2(.012, .020);
  float rr = length(q), g = gold(p);
  vec3 N = vec3(q, sqrt(max(1. - rr * rr, 0.)));
  float ball = inside(rr - 1., .05), rim = inside(abs(rr - 1.10) - .085, .05);
  float dark = max(gold(o), inside(length(o - at) - .068, .012)) * .55;
  float lit = smoothstep(-.06, .22, dot(N, vec3(sin(uHands.w), 0., -cos(uHands.w))));
  float mare = smoothstep(-.5, .7, sin(q.x * 4.1 + q.y * 2.3 + 1.) * sin(q.y * 3.7 - q.x * 1.7 + .6) + .25 * sin(q.x * 9.) * sin(q.y * 11.)) * .5 + .5;
  vec3 leaf = vec3(1., .47, .11) * mix(.12, .32, .5 - p.y * .5) * (sin(length(p) * 60.) * .06 + 1.);
  float ring = inside(abs(length(along(p, uHands.x) - vec2(0., .40)) - .066) - .0035, .004);
  vec3 c = mix(mix(leaf * (1. - ring * .55), leaf * .8, rim), vec3(.56, .56, .54) * mare * (lit * N.z * .55 + .02), ball * (1. - g));
  float solid = max(g, max(ball, rim));
  color = vec4(graded(develop(c * solid * uFlick)), max(solid, dark) * uGain);
}`;

// ------------------------------------------------------------------ the surfaces the app writes on
export const SURFACE_VERT = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec3 aLit;
uniform mat4 uViewProj;
uniform float uFlipV;
out vec2 vUv;
out vec3 vLit;
out vec3 vPos;
out float vStir;
${STIRRED}
void main() { vUv = vec2(aUv.x, 1. - aUv.y); vLit = aLit; vPos = aPos; vStir = stirred(aPos); gl_Position = uViewProj * vec4(aPos, 1.); }`;
/** Ink on skin: what the page's own drawing (colour, and how much of it) does to the vellum it lies on, and in the last
 * number how much it shines. No letter comes out the same twice: the hand wanders a little from one to the next, and the
 * skin takes the ink unevenly. It pools at a stroke's edges and thins in its middle, soaks a hair's breadth out into the
 * skin, stands a little proud of it, and glistens until it dries. Broad painted things (silk, wax, pictures) keep their colour. */
const INK = `
uniform sampler2D uDice;
uniform vec3 uBody; // how far the writing has moved up the page, and from where to where on it it does
uniform vec3 uPen; // where the pen is, and how wet what it wrote
uniform vec2 uPage; // its units, across and down
vec4 dice(vec2 p) { return textureLod(uDice, p / 128., 0.); }
vec4 inked(vec2 uv) {
  vec2 p = uv * uPage, q = p;
  if (p.y > uBody.y && p.y < uBody.z) q.y += uBody.x;
  vec4 a = dice(q / 21.), b = dice(q / 1.7), c = dice(q / 64. + 9.);
  vec2 at = p + (a.xy - .5) * 3.4 + (c.xy - .5) * 3. + (b.xy - .5) * 1.1;
#define DAB(x, y) texture(uTex, (at + vec2(x, y)) / uPage).a
  vec4 t = texture(uTex, at / uPage);
  float l = DAB(-2.2, 0.), r = DAB(2.2, 0.), u = DAB(0., -2.2), d = DAB(0., 2.2);
  float around = (l + r + u + d) * .25, broad = min(min(DAB(-8., -7.), DAB(8., 7.)), min(DAB(-7., 8.), DAB(7., -8.)));
  vec2 slope = vec2(r - l, d - u);
  float thin = 1. - smoothstep(.5, .95, broad), rim = clamp((t.a - around) * 1.9, 0., 1.);
  float wet = 0.;
  if (uPen.z > .01) {
    float n = floor((uPen.y + 16. - p.y) / 56.), far = n * 800. + uPen.x - p.x;
    if (n >= 0. && far > -6.) wet = uPen.z * exp(-far / 620.) * thin;
  }
  float load = mix(1., .42 + .62 * a.z + .42 * c.z + .62 * rim + .22 * (b.z - .5), thin) + wet * .5;
  vec3 through = pow(max(t.a > .004 ? t.rgb / t.a : vec3(1.), .012), vec3(load));
  vec3 ink = mix(vec3(1.), through, min(1., t.a * mix(1., .93 + .12 * b.w, thin)));
  ink *= 1. - max(around - t.a, 0.) * thin * vec3(.10, .15, .20);
  ink *= 1. - dot(slope, vec2(.6, .8)) * .055 * thin * t.a;
  ink *= 1. - .045 * b.w * c.w;
  float shine = wet * t.a * (.10 + pow(max(dot(normalize(vec3(-slope * 1.3, .9)), vec3(-.42, -.50, .757)), 0.), 22.));
  return vec4(ink, clamp(shine, 0., 1.));
}`;
/** Thread on velvet: stitches laid close, side by side and a little slanting, over a padding that lifts them; each takes the
 * light for itself. They press into the nap, which is dark about them. What is sewn is light, its shadow is not. Returns the
 * thread's own light (x), its gleam (y) and the dark about it (z). */
const SEWN = `
vec3 sewn(vec2 uv) {
  vec4 a = dice(uv * uPage / 33.);
  vec2 p = uv * uPage + (a.xy - .5) * 1.4;
#define NAP(x, y) texture(uTex, (p + vec2(x, y)) / uPage).r
  float l = NAP(-2.6, 0.), r = NAP(2.6, 0.), u = NAP(0., -2.6), d = NAP(0., 2.6);
  float L = NAP(-7., 0.), R = NAP(7., 0.), U = NAP(0., -7.), D = NAP(0., 7.);
  float turn = .42 + a.z * .35, c = cos(turn), s = sin(turn), row = dot(p, vec2(s, c)) / 5.2, f = fract(row) * 2. - 1.;
  float fine = (1. - smoothstep(.30, .75, fwidth(row))) * (.3 + .7 * smoothstep(.45, .85, (l + r + u + d) * .25)); // a thin line is one thread
  vec4 own = dice(vec2(floor(row) * 5.3, dot(p, vec2(c, -s)) / 60.));
  vec3 N = normalize(vec3(vec2(l - r + L - R, u - d + U - D) * .62 + vec2(s, c) * f * .95 * fine, 1.));
  float lit = max(dot(N, vec3(-.36, -.55, .754)), 0.), gleam = pow(max(dot(N, vec3(-.19, -.29, .938)), 0.), 26.);
  return vec3((.06 + 1.2 * lit) * (1. - .5 * fine * f * f * f * f) * (.80 + .4 * own.x), gleam * own.y, (l + r + u + d + L + R + U + D) * .125);
}`;
/** 1 'over': colour on it, in the light that falls there. 2 'glow': light added.
 * 3 'ink': written or painted on the skin of a page. 4 'thread': sewn on cloth, in the light that falls there. */
export const SURFACE_FRAG = `${HEAD}
in vec2 vUv;
in vec3 vLit;
in vec3 vPos;
in float vStir;
uniform sampler2D uTex;
uniform int uMode;
uniform float uOpacity, uGain;
uniform vec4 uCell;
uniform float uSee; // 1: hidden by what stands before it (the still pictures have no depth of their own)
uniform highp sampler2DArray uFarA;
uniform vec3 uFromA;
uniform mat3 uTurnA;
out vec4 color;
${FILM}
${GRADED}
${FACING}
${INK}
${SEWN}
void main() {
  if (vUv.x < 0. || vUv.x > 1. || vUv.y < 0. || vUv.y > 1.) discard;
  vec4 t = texture(uTex, uCell.xy + vUv * uCell.zw);
  float show = uOpacity;
  if (uSee > .5) {
    vec3 v = vPos - uFromA, at = facing(uTurnA * v);
    float d = length(v), o = 1. / max(textureLod(uFarA, at, 0.).r, .0005);
    show *= smoothstep(-.10 - d * .02, -.05 - d * .01, o - d);
  }
  if (uMode == 3) {
    vec4 k = inked(vUv);
    color = vec4(mix(vec3(1.), mix(k.rgb, vec3(1., .9, .74), k.a), show), k.a * show * .6);
    return;
  }
  if (uMode == 2) { color = vec4(t.rgb * show * uGain, 1.); return; }
  vec3 s = t.a > 0. ? t.rgb / t.a : vec3(0.);
  vec3 lin = mix(s / 12.92, pow((s + .055) / 1.055, vec3(2.4)), step(.04045, s));
  if (uMode == 4) {
    vec3 k = sewn(vUv);
    float all_ = max(t.a, k.z * .8);
    lin = (lin * k.x + vec3(1., .86, .42) * k.y * .9 * t.r) * t.a / max(all_, .001);
    t.a = all_;
  }
  color = vec4(graded(develop(lin * vLit * uGain) * vStir), t.a * show);
}`;
/** The turning leaf: vellum on both its sides, the page's ink on the face it carried. */
export const LEAF_FRAG = `${HEAD}
in vec2 vUv;
in vec3 vLit;
in vec3 vPos;
in float vStir;
uniform sampler2D uTex, uPaperR, uPaperL;
uniform float uShadeLeaf;
out vec4 color;
${FILM}
${GRADED}
${INK}
void main() {
  bool front = gl_FrontFacing;
  vec2 uv = front ? vUv : vec2(1. - vUv.x, vUv.y);
  vec2 at = vec2(uv.x, 1. - uv.y);
  vec3 a = texture(uPaperR, at).rgb, b = texture(uPaperL, at).rgb, s = front ? a : b;
  vec3 lin = mix(s / 12.92, pow((s + .055) / 1.055, vec3(2.4)), step(.04045, s));
  vec3 ink = front ? inked(vUv).rgb : vec3(1.);
  vec3 N = normalize(cross(dFdx(vPos), dFdy(vPos)));
  float turned = mix(1., .45 + .55 * abs(N.y), uShadeLeaf);
  color = vec4(graded(develop(lin * vLit * turned) * vStir) * ink, 1.);
}`;
