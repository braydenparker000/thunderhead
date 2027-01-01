// Metres, x south, y east, z up. All light is worked out linear; film() is pauls_light/film.py for one dot. The files: pauls_walk/PACK.md on build/heights.
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
`;
const FILM = `
float grain(vec2 at) { return fract(52.9829189 * fract(dot(at, vec2(.06711056, .00583715)))) - .5; } // against bands, the same at every picture
uniform vec4 uFilm;   // ev, how much moon, tangent of half the picture up and down, metres of air
uniform vec2 uWhole;  // the picture in dots
uniform float uShift; // a strip of it: where its lowest line lies
const vec3 Y3 = vec3(.2126, .7152, .0722);
float g_pale = 0.; // 1 on pale stone, 0 on gold and oak: near a flame pale stone keeps more of its white (approved pictures: 202/160/110)
vec3 one(vec3 a) { return a / dot(a, Y3); }
vec3 film(vec3 c, vec3 mo, vec3 s, float fall, float dist) { // pauls_light/film.py for one dot: candle (fall: how much of it falls there), moon, the windows' glow
  float ev = exp2(uFilm.x + 1.0 * (1. - smoothstep(.02, .34, fall))), // the eye stands wider open where little falls; near a rack it was right before
    E = log2(max(fall, 1e-6)), t1 = smoothstep(-1.9, 1.5, E), t2 = smoothstep(-2.5, .1, E), y = max(dot(c, Y3), 1e-7);
  c = c / one(vec3(1., .70, .43)) * mix(mix(one(vec3(1., .945, .885)), one(mix(vec3(1., .82, .56), vec3(1., .84, .62), g_pale)), t2), one(mix(vec3(1., .60, .25), vec3(1., .71, .43), g_pale)), t1);
  float my = max(dot(mo, Y3), 1e-7), sy = dot(s, Y3) * 9.; mo = (.4 * mo + .6 * my * one(vec3(.90, 1., 1.16))) * uFilm.y; mo /= 1. + dot(mo, Y3) * ev / .10; s = sy / (1. + sy * ev / .03) * one(vec3(1., .94, .86)); c += mo + s;
  c = c * exp(-.005 * dist) + .005 * min(dist, 60.) * .0010 * one(vec3(1., .90, .78)); c *= ev;
  y = max(dot(c, Y3), 1e-7); const float L = .335; if (y > L * .45) c *= (L * .45 + L * .55 * (1. - exp(-(y - L * .45) / (L * .75)))) / y;
  vec2 q2 = ((gl_FragCoord.xy + vec2(0., uShift)) / uWhole * 2. - 1.) * vec2(uWhole.x / uWhole.y, 1.) * uFilm.z; float r2 = 1. + dot(q2, q2); c *= .70 + .30 / (r2 * r2);
  y = max(dot(c, Y3), 1e-7); c *= pow(y / .18, .52); y = max(dot(c, Y3), 1e-7); c = max(y + (c - y) * 1.2 * mix(.72, 1., smoothstep(0., 3.5, log2(y / .012))) - .0035 * exp(-y / .03), 0.);
  y = max(dot(c, Y3), 1e-7); float f = y < .30 ? y : .30 + .70 * (1. - exp(-(y - .30) / .70)); vec3 z = mix(.30 + .70 * (1. - exp(-(c - .30) / .70)), c, vec3(lessThan(c, vec3(.30)))); return clamp(mix(c * f / y, z, smoothstep(.45, .95, f)), 0., 1.);
}
vec3 screen(vec3 p) { return mix(p * 12.92, 1.055 * pow(max(p, 1e-6), vec3(1. / 2.4)) - .055, step(.0031308, p)) + grain(gl_FragCoord.xy) / 255.; }
`;
const OCT = `vec3 oct(vec2 e) { vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.); n.xy += mix(vec2(t), vec2(-t), step(0., n.xy)); return normalize(n); }`;

const TAKE = (name, k, low) => `vec4 ${name}(int n, float l) { if (n == 1) return textureGrad(t1${k}, vec3(g_u, l), g_x, g_y); if (n == 0) return textureGrad(t0${k}, vec3(g_u, l), g_x, g_y); if (n == uOwn) return textureGrad(tP${k}, vec3(g_u, l), g_x, g_y); return textureGrad(tL${k}, vec3(g_u, l + ${low}[n - 2]), g_x, g_y); }
`;
// by day: the light of the three hours on what stands live and on the floor (render/library pauls_light/floormap_day.py): curve() the same for all hours; the church's inner part is seen with a wider eye (uOpen)
export const UNSHOWN = `float unshoulder(float y) { float k = clamp((y - .52) / .48, 0., .992); return y < .52 ? y : .52 + .48 * k / pow(1. - pow(k, 1.7), 1. / 1.7); }
vec3 unshown_(vec3 c) { vec3 e = pow(max(c, vec3(0.)), vec3(2.2)); float b = max(dot(e, vec3(.2126, .7152, .0722)), 1e-6); return e * unshoulder(b) / b * (1. + 9. * smoothstep(.10, .32, e.b - e.r) + 6. * vec3(1.15, .95, .62) * smoothstep(.55, .95, e.r) * smoothstep(.25, .62, e.r - e.b)); } /* the picture holds windows and sunlit stone down for the eye; the floor mirrors them as bright as they are */`;
export const DAY = `uniform float uOpen, uLid; uniform vec3 uToward; const vec3 YD = vec3(.2126, .7152, .0722);
float shoulder(float x) { float t = max(x - .52, 0.) / .48; return x < .52 ? x : .52 + .48 * t / pow(1. + pow(t, 1.7), 1. / 1.7); }
vec3 dayFilm(vec3 c) { float b = max(dot(c, YD), 1e-7), f = shoulder(b); vec3 a = c / b * f; float w = smoothstep(.75, 1., f) * .35; c = clamp(a / max(max(a.r, max(a.g, a.b)), 1.) * (1. - w) + vec3(shoulder(c.r), shoulder(c.g), shoulder(c.b)) * w, 0., 1.); return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 held(vec3 q) { return q / (1. + dot(q, YD) * uLid); }`;
export const STONE_V = `${HEAD}
layout(location = 0) in vec3 aP; layout(location = 1) in uint aW; layout(location = 2) in uint aT; layout(location = 3) in vec2 aU; layout(location = 4) in mat4x3 aM; layout(location = 8) in uvec2 aL; layout(location = 9) in float aFirst;
uniform mat4 uVP; uniform vec4 uBox; uniform highp sampler2D uStuff; uniform highp sampler2DArray uFew; uniform int uHere, uPoints, uPiece, uSets, uStraight, uThin; // uHere: 0 this part's light is not here, 1 it is, 2 lit by the lamps themselves (the desk)
out vec3 vP, vN, vT; out vec2 vU; flat out vec4 vA, vB, vC, vF; flat out float vS; out vec3 vL0, vL1, vL2; out vec2 vL; flat out int vKind;
vec4 one(int i, int s) { return texelFetch(uFew, ivec3(i & 2047, i >> 11, s), 0); }
vec3 node(int a, int b, float t, int s, mat3 D) { vec4 x = one(a, s), y = one(b, s); x.xyz = x.xyz * (255. / 127.) - 1.; y.xyz = y.xyz * (255. / 127.) - 1.; x.xyz *= abs(x.xyz); y.xyz *= abs(y.xyz); x.w *= x.w; y.w *= y.w; vec4 g = mix(x, y, t); vec3 l = g.w + max(vec3(0.), g.xyz * D); if (uStraight == 1) l *= 3. * (g.w + max(0., dot(g.xyz, normalize(D[0] + D[1] + D[2])))) / max(l.x + l.y + l.z, 1e-6); return l; } // straight: the mean of the three is the light that falls straight on (PACK.md)
vec3 un(vec2 e) { vec3 v = vec3(e, 1. - abs(e.x) - abs(e.y)); if (v.z < 0.) v.xy = (1. - abs(v.yx)) * vec2(v.x >= 0. ? 1. : -1., v.y >= 0. ? 1. : -1.); return normalize(v); }
void main() {
  int i = int(aW & 1023u); vec3 n = un(vec2(float(aT & 4095u), float(aT >> 12 & 4095u)) / 2047. - 1.), t1 = normalize(cross(abs(n.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.), n)); float an = float(aT >> 24) * .02454369; vec3 t = t1 * cos(an) + cross(n, t1) * sin(an);
  vA = texelFetch(uStuff, ivec2(0, i), 0); vB = texelFetch(uStuff, ivec2(1, i), 0); vC = texelFetch(uStuff, ivec2(2, i), 0); vF = texelFetch(uStuff, ivec2(3, i), 0); bool drop = uThin > 0 && vC.y < .5, gone = vC.y > 1.5;
  mat3 R = mat3(aM[0], aM[1], aM[2]); float flip = dot(cross(R[0], R[1]), R[2]) < 0. ? -1. : 1.; vC.y = flip; vS = (aW & 32768u) != 0u ? -flip : flip; mat3 K = mat3(cross(R[1], R[2]), cross(R[2], R[0]), cross(R[0], R[1])) * flip; // a mirrored copy turns its triangles round: known here, so right and mirrored ones go in one call
  vP = aM * vec4(uBox.xyz + aP * uBox.w, 1.); vN = K * n; vT = R * t; vU = aU * vC.z; gl_Position = uVP * vec4(vP, 1.); if (drop || gone || (uThin == 2 && vP.y > 95.5)) gl_Position = vec4(2., 2., 2., 1.);
  vKind = 0; vL0 = vL1 = vL2 = vec3(0.); vL = vec2(aL) / 65535.; // the light: by nodes for copies, by number for small things, from the sheet for large stone
  if (uHere == 1) {
    if (uPiece == 1) { vKind = 2; vec3 m = normalize(vN), h = normalize(cross(abs(m.z) > .9 ? vec3(0., 1., 0.) : vec3(0., 0., 1.), m)); mat3 D = mat3(h, cross(m, h), m) * mat3(vec3(.81649658, 0., .57735027), vec3(-.40824829, .70710678, .57735027), vec3(-.40824829, -.70710678, .57735027)); int j = uPoints + int(aFirst), x = j + int(aL.x & 255u), y = j + int(aL.x >> 8); float q = float(aL.y) / 255.; vL0 = node(x, y, q, 0, D); if (uSets > 1) { vL1 = node(x, y, q, 1, D); vL2 = node(x, y, q, 2, D); } }
    else if ((aW & 16384u) != 0u) { vKind = 2; int j = int(aL.x) + int(aL.y) * 65536; vL0 = pow(one(j, 0).rgb, vec3(3.)); if (uSets > 1) { vL1 = pow(one(j, 1).rgb, vec3(3.)); vL2 = pow(one(j, 2).rgb, vec3(3.)); } }
    else vKind = 1;
  }
}`;
// one program for all that is solid; CUT where a picture's alpha cuts holes (it costs the card its early test of depth, so only where it is needed), METAL for brass, iron and wood
export const STONE_F = (defs) => `${HEAD}${defs}
#define LAMPS 20
#define UNDER (.010 + .012 * smoothstep(13., 21., vP.z)) // what goes round and round between pale walls and the baking leaves out
precision highp sampler2DArray; in vec3 vP, vN, vT, vL0, vL1, vL2; in vec2 vU, vL; flat in int vKind; uniform int uHere; uniform float uWaxMin, uDeep, uLift, uAisle; uniform int uStraight; uniform sampler2D uCandle, uMoon, uSky; uniform vec3 uTop; flat in vec4 vA, vB, vC, vF; flat in float vS; out vec4 color;
uniform sampler2DArray t0c, t0n, t0s, t1c, t1n, t1s, tPc, tPn, tPs, tLc, tLn, tLs; uniform int uOwn; uniform vec4 uLowC, uLowN; // arrays 0 and 1, the own part's, and the small copies of every part's
uniform vec3 uEye; uniform float uFlick, uSharp, uGrain; uniform int uStill, uPages; uniform float uFade, uMirrored, uHold; uniform vec4 uLamp[LAMPS]; uniform int uLamps; uniform samplerCube uAround; uniform vec3 uProbe, uBox0, uBox1; uniform float uGleam;
${FILM}
#ifdef DAYLIGHT
${DAY}
const float PLANK = 2.6; uniform vec3 uSix[6]; uniform int uDeskMap; // the daylight at the owner's desk from +x -x +y -y +z -z; uDeskMap 1: its own pictures are there (make/desk_day.py), in the places of the night's light
#endif
vec2 g_u, g_x, g_y;
vec4 grainAt(vec2 u, vec2 x, vec2 y) { return textureGrad(t1n, vec3(u, uGrain), x * uSharp, y * uSharp) - .5; } // make/grain.py: 1.5 mm a dot
${TAKE('colour', 'c', 'uLowC')}${TAKE('turn', 'n', 'uLowN')}${TAKE('shade', 's', 'uLowN')}
vec3 bare(float g) { return g < .42 ? mix(vec3(.27, .215, .18), vec3(.52, .485, .44), clamp((g - .08) / .34, 0., 1.)) : mix(vec3(.52, .485, .44), vec3(.63, .615, .58), clamp((g - .42) / .38, 0., 1.)); }
const vec3 B1 = vec3(.81649658, 0., .57735027), B2 = vec3(-.40824829, .70710678, .57735027), B3 = vec3(-.40824829, -.70710678, .57735027);
vec3 weigh(vec3 N0, vec3 N) { vec3 T = normalize(cross(abs(N0.z) > .9 ? vec3(0., 1., 0.) : vec3(0., 0., 1.), N0)), B = cross(N0, T), n = vec3(dot(N, T), dot(N, B), dot(N, N0)), w = max(vec3(dot(n, B1), dot(n, B2), dot(n, B3)), 0.); w *= w; return w / (w.x + w.y + w.z); }
vec3 soft(sampler2D t, vec2 u) { // near by a round spot from four taps, else one reading
  vec2 n = vec2(textureSize(t, 0)), p = u * n; vec2 d = fwidth(p); if (max(d.x, d.y) > .5) return textureLod(t, u, 0.).rgb;
  p -= .5; vec2 i = floor(p), f = p - i, g = 1. - f, a = g * g * g / 6., b = (4. - 6. * f * f + 3. * f * f * f) / 6., c = (4. - 6. * g * g + 3. * g * g * g) / 6., e = f * f * f / 6., l = a + b, r = c + e, x = (i - .5 + b / l) / n, y = (i + 1.5 + e / r) / n;
  return l.y * (l.x * textureLod(t, x, 0.).rgb + r.x * textureLod(t, vec2(y.x, x.y), 0.).rgb) + r.y * (l.x * textureLod(t, vec2(x.x, y.y), 0.).rgb + r.x * textureLod(t, y, 0.).rgb);
}
float dice(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sheen(float r, float c) { // what a polished skin throws back of light from all round (Lazarov, Karis; F0 .04): on old oak more than the wood itself, on pale stone next to nothing
  vec4 q = r * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); float a = min(q.x * q.x, exp2(-9.28 * c)) * q.x + q.y; return .04 * (-1.04 * a + q.z) + 1.04 * a + q.w; }
float mist(vec2 p) { vec2 i = floor(p), f = p - i; f *= f * (3. - 2. * f); return mix(mix(dice(i), dice(i + vec2(1., 0.)), f.x), mix(dice(i + vec2(0., 1.)), dice(i + 1.), f.x), f.y); }
vec3 night(vec3 N0) { // a soft night sky behind small panes: paler to the top, thin leads that fade before they flicker
  bool drum = vP.z > 30. && length(vP.xy - vec2(0., 76.)) < 24.; float a = drum ? atan(vP.x, vP.y - 76.) * 16. : dot(vP.xy, normalize(vec2(-N0.y, N0.x) + 1e-5)); vec2 p = vec2(a, vP.z) / vec2(.30, .42), w = max(fwidth(p), 1e-4), d = abs(fract(p) - .5); d = .5 - d;
  float thin = max(1. - smoothstep(.05, .05 + w.x, d.x), 1. - smoothstep(.04, .04 + w.y, d.y)) * (1. - smoothstep(.12, .45, max(w.x, w.y))); float sky = .72 + .5 * mist(vec2(a, vP.z) * .35) + .05 * mist(p * 1.3);
  return vec3(23., 26., 36.) / 255. * sky * (1. - .5 * thin); }
void main() {
  int n = int(vB.y), f = int(vB.w), rule = int(vC.x); vec3 V = uEye - vP; float dist = length(V); V /= dist; g_x = dFdx(vU); g_y = dFdy(vU); g_u = vU; if (vF.z > 0.) { g_u = vF.xy + fract(vU) * vF.zw; g_x *= vF.zw; g_y *= vF.zw; } g_x *= uSharp; g_y *= uSharp; vec3 dX = dFdx(vP), dY = dFdy(vP); vec2 w_x = dFdx(vU), w_y = dFdy(vU);
#ifdef METAL
  g_x *= .5; g_y *= .5; // the sheets of brass and oak have black between their pieces, which creeps in when they are read small
#endif
  if (uFade != 0.) { float h = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); if (uFade > 0. ? h >= uFade : h < -uFade) discard; } // one form dissolves into the other
  if (rule == 4 || (uPages > 0 && vB.z < .5)) discard; // uPages: of the owner's desk only the open book's two pages
  vec3 alb = vA.rgb, s = vec3(1., vA.w, vB.x), N0 = normalize(vN), N = N0; float al = 1., wax = 0.;
  if (n >= 0) {
    s = shade(n, vB.z).rgb;
    if ((f & 1) != 0) { alb *= bare(mix(s.g, .62, .30)); s = vec3(mix(s.r, 1., .5), .82, 0.); }
    else { vec4 q = colour(n, vB.z); alb *= q.rgb;
#ifdef CUT
      if ((f & 2) != 0) { al = clamp((q.a - .5) / max(fwidth(q.a), .05) + .5, 0., 1.); if (al < (uStill > 0 ? .5 : .02)) discard; }
#endif
      if ((f & 4) != 0 && rule != 7) wax = q.a; if (rule == 7) alb = mix(alb, vec3(.010, .012, .017), q.a); }
    vec3 m = turn(n, vB.z).xyz * 2. - 1.; vec2 px = max(abs(g_x), abs(g_y)) * 1024.; m.xy *= 1. / (1. + .4 * max(max(px.x, px.y) - 1., 0.)); vec3 T = vT - N0 * dot(vT, N0); float tl = dot(T, T); if (tl < 1e-4) { T = cross(N0, abs(N0.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.)); m.xy = vec2(0.); tl = dot(T, T); } T *= inversesqrt(tl); // a sheet with no direction of its own: without this it came out black
    N = normalize(T * m.x + cross(N0, T) * vS * m.y + N0 * max(m.z, .05));
  }
  if (gl_FrontFacing != (vC.y > 0.)) { N = -N; N0 = -N0; }
  vec3 bare0 = alb, tilt = vec3(0.); float speck = 0.;
  if (uGrain > 0. && dist < 14. && uHere != 2 && wax < .1 && s.b < .3 && rule != 5 && rule != 9) { // the finest grain, only near by; further off its small copies are plain
#ifdef METAL
    if (vC.w > .5) { float k = vF.z > 0. ? 1.3 : 3.4; bool along = vF.x > .3 || vF.z == 0.; speck = grainAt((along ? vU.yx : vU) * k, (along ? w_x.yx : w_x) * k, (along ? w_y.yx : w_y) * k).a * (vC.w > 1.5 ? .3 : 1.3); } /* carving wants next to none */ else
#endif
    { vec3 a = abs(N0); vec4 g; if (a.z > .7) { g = grainAt(vP.xy / 1.54, dX.xy / 1.54, dY.xy / 1.54); tilt = vec3(g.xy, 0.); } else if (a.x > a.y) { g = grainAt(vP.yz / 1.54, dX.yz / 1.54, dY.yz / 1.54); tilt = vec3(0., g.xy); } else { g = grainAt(vP.xz / 1.54, dX.xz / 1.54, dY.xz / 1.54); tilt = vec3(g.x, 0., g.y); } speck = g.b * 1.1; }
  }
  bool floor_ = rule == 2 || rule == 6 || (vC.w < .5 && N0.z > .98 && vP.z < .03 && abs(vP.z) < .06); float up = smoothstep(.25, .95, N0.z);
  if (rule == 3) alb = mix(alb, vec3(.20, .185, .160), .5 * up);
  if (rule == 5 || rule == 9) { vec3 c = night(N0); if (rule == 9) { c *= vec3(1., 1.1, 1.7); float y = dot(alb, Y3); c = c * mix(.25, .95, smoothstep(.02, .45, y)) + .10 * alb * y; } color = vec4(c + grain(gl_FragCoord.xy) / 255., 1.); return; } // the night behind the panes; 9: painted glass, whose drawing stands dark before it
  if (rule == 1) { float wall = step(.75, abs(vP.x) > 17. ? abs(N0.y) : abs(N0.x)) * step(vP.z, 14.15), under = smoothstep(9.1, 9.5, vP.z) * step(vP.z, 14.15) * (1. - wall); // washed below, warmer from the lesser capitals up; the wall over the arches cool grey, what lies under an arch darker (PACK.md)
    alb *= mix(vec3(1., .955, .935), mix(vec3(.90, .775, .68) * mix(vec3(1.), vec3(.80, .785, .785), under), vec3(.80, .81, .845), wall), smoothstep(7.7, 8.1, vP.z)); }
  if (floor_) { speck *= .25; tilt *= 0.; } alb *= max(.88 * (1. + speck), 0.); float skin = 0.; if (n >= 0 && s.b <= .3 && !floor_ && uHere != 2) skin = sheen(s.g, abs(dot(N, V))); vec3 bare_ = alb; alb += skin; vec3 warm = vec3(0.), mir = vec3(0.); float c = 0., mo = 0., sky = 0., metal = s.b, nv = clamp(dot(N, V), .001, 1.);
  if (uHere == 2) { for (int i = 0; i < uLamps; i++) { vec3 l = uLamp[i].xyz - vP; float d2 = dot(l, l); c += uLamp[i].w * max(dot(N, l) * inversesqrt(d2) * .85 + .15, 0.) / (d2 + .15); } c = c * .17 * mix(.35, 1., s.r) + .03; c = max(c, uWaxMin * smoothstep(.25, .45, dot(bare0, Y3)) * smoothstep(.6, .3, abs(N0.z))); /* upright wax is lit through by its own flame: left to the lamps beside it, one candle stood in the dark, which the film makes blue */ } // .30: the choir's own candles stand close by; so the page lies as calm as in the approved picture
  else if (vKind > 0) { vec3 w = metal > .3 ? vec3(1. / 3.) : weigh(N0, N), a0 = vL0, a1 = vL1, a2 = vL2; if (vKind == 1) { a0 = soft(uCandle, vL); a1 = texture(uMoon, vL).rgb; a2 = texture(uSky, vL).rgb; a0 *= a0 * a0; a1 *= a1 * a1; a2 *= a2 * a2; } vec3 q = vec3(dot(a0, w), dot(a1, w), dot(a2, w)) * uTop * vec3(mix(.72, 1., s.r), s.r, s.r); c = q.x * ((f & 1) != 0 ? uDeep : 1.); mo = q.y; sky = q.z; c *= uLift * mix(1., uAisle, smoothstep(8.9, 9.6, abs(vP.x))); } // carved pieces: their light was taken deep among their own leaves, and their shade besides; uDeep is 1 for parts made anew, where the aisles' lift (3.5 in the first nave) is put right too
  if (uLamps > 0) c *= clamp(1. - 1.6 * dot(tilt, normalize(uLamp[0].xyz - vP)), .5, 1.5); /* the grain stands out to the nearest flame */ c = c * uFlick + UNDER; if (rule == 1) alb *= mix(vec3(.93, 1.0, 1.12), vec3(1.), max(1. - smoothstep(7.7, 8.1, vP.z), smoothstep(.05, .35, c))); /* the high walls' yellow, out where it is dim */ if (uHere == 0) c += .09; // no light file
  if (uHere != 2 && s.b < .3) g_pale = smoothstep(.45, .72, bare0.b / max(bare0.r, 1e-3)) * smoothstep(.10, .25, dot(bare0, Y3)); if (floor_) g_pale = 1.;
  float fall = c; if (!floor_ && uHere != 2) c = mix(c, c / sqrt(1. + c * c / (uHold * uHold)), g_pale); // close to a rack pale stone would burn out to one flat field: its light is held where joints and grain can still be read, and the flame stays the brightest
  warm = alb * mix(1., .40, metal) * min(c, 8.) * (uHere == 2 ? vec3(1., .80, .60) : vec3(1., .70, .43));
  if (wax > 0.) warm += vec3(1., .52, .20) * .30 * wax;
  if (floor_) {
    vec2 cell = floor(vec2(vP.x + vP.y, vP.x - vP.y) / (.48 * 1.41421356)); vec3 h3 = vec3(dice(cell), dice(cell + 17.3), dice(cell + 41.7)); warm *= (rule == 2 ? mix(.50, .68, h3.z) : .68) * mix(vec3(1.), vec3(2.75, 2.3, 1.75), smoothstep(92., 98., vP.y)); /* the quire's lies light between the stalls in the approved picture */
    float wear = .112 + .04 * h3.z + .05 * smoothstep(.35, .8, s.g); vec3 M = normalize(vec3((N.xy) * .10 + (h3.xy - .5) * .010, 1.)), R = reflect(-V, M); R.z = max(R.z, .004); nv = max(V.z, .001);
    vec3 inv = 1. / (R + 1e-5), far = max((uBox1 - vP) * inv, (uBox0 - vP) * inv); float d = min(min(far.x, far.y), far.z); vec3 D = vP + R * d - uProbe; float F = .04 + .96 * pow(1. - nv, 5.); float choir = smoothstep(90., 97., vP.y), lv = clamp(.2 + (wear + .02 * choir) * 9. * min(1., .15 + d * .08), 0., 6.); vec3 e = textureLod(uAround, D, lv).rgb; e *= e;
    if (choir > 0.) { vec3 up_ = textureLod(uAround, D + vec3(0., 0., .55 * d * R.z + 1.2), lv + .6).rgb, lo = textureLod(uAround, D - vec3(0., 0., .45 * d * R.z), lv + .6).rgb, hi = textureLod(uAround, D + vec3(0., 0., 1.6 * d * R.z + 3.), lv + 1.).rgb; vec3 a = (e + up_ * up_ + lo * lo + hi * hi) * .25; a = mix(a, dot(a, vec3(.5, .4, .1)) * vec3(1.36, .97, .60), .75); a *= a / (dot(a, Y3) + .12) * 1.25; e = mix(e, a, choir); } /* between the stalls: drawn out lengthwise, and gold, as in the approved picture: the great window did stand in it as a blue block */
    float room = smoothstep(-.3, 1.2, vP.y - uBox0.y) * smoothstep(-.3, 1.2, uBox1.y - vP.y); /* the mirror's picture holds for its own room only: a floor beyond it would be shown what lies behind one's back */ mir = (e * uMirrored * room * mix(.22, 3.4, smoothstep(.34, .06, nv)) + vec3(.020, .014, .009) * smoothstep(8., 45., dist) + .0035) * F * mix(1., .25, smoothstep(.0, 1.2, max(abs(vP.x) - uBox1.x, 0.)));
    float aa = wear * wear, a2 = aa * aa, st = 0.;
    for (int i = 0; i < uLamps; i++) { vec3 l = uLamp[i].xyz - vP; float d2 = dot(l, l); l *= inversesqrt(d2); vec3 h = normalize(l + V); float nh = dot(M, h), w2 = a2 + .11 / d2, q = nh * nh * (w2 - 1.) + 1., nl = max(l.z, .001), Fh = .04 + .96 * pow(1. - max(dot(h, V), 0.), 5.); st += uLamp[i].w * uGleam * Fh * a2 / (3.14159 * q * q) / max(4. * mix(nl, 1., aa * .5) * mix(nv, 1., aa * .5), .002) * nl / d2; }
    st *= exp2(uFilm.x); st = pow(st / .18, 1.25) * .18; mir *= 1. + .8 * smoothstep(92., 98., vP.y); /* the quire's floor lies between two rows of flames, more than are counted here */ mir += (1. - exp(-st * vec3(1.15, .66, .25))) * .92;
  }
#ifdef METAL
  else { vec3 R = reflect(-V, N), e = textureLod(uAround, R, 1. + s.g * 5.).rgb; mir = e * e * mix(vec3(.04 + .4 * pow(1. - nv, 5.)), alb * 1.5, metal) * (1. - .6 * step(.1, wax)); float g = smoothstep(-.3, .9, R.z), h = pow(max(R.z, 0.), 10.); warm += alb * min(c, 4.) * (.9 + g * .35 + h * 1.6) * metal * vec3(1., .72, .45); // its own candles stand all round a chandelier: it shines from below too
    if (uStraight == 1 && vC.w > .5 && metal < .3 && wax < .1 && uHere != 2 && (vC.w > 1.5 || dot(bare_, Y3) < .16)) { float o = dot(bare_, Y3), k = min(o, .03 + .22 * o); vec3 b = mix(k * vec3(1.6, .90, .50), bare_ * k / max(o, 1e-4), .3); warm = (b * 2.5 + skin * vec3(1., .58, .32) * (2. + 4. * smoothstep(.75, .15, nv))) * c * vec3(1., .72, .46); mir *= .15; } // the quire's oak: brown, the carving (limewood on its sheet) as brown as the panels round it, and the light its old polish throws back
    else if (vC.w > .5 && metal < .3 && wax < .1 && uHere != 2 && dot(alb, Y3) > .16) { warm = alb * c * vec3(1., .70, .43); mir *= .2; } // marble that stands among the brass
    else if (vC.w > .5 && metal < .3 && wax < .1 && uHere != 2) { float o = dot(alb, Y3); alb = mix(vec3(o) * vec3(1.35, .95, .68), alb, .4) * 1.5 + vec3(.010, .0068, .0045); warm = alb * (1.9 * c + .15) * vec3(1., .78, .56); mir *= .15; } // oak: matt, brown, no pale edges

    warm += alb * metal * (.10 + .16 * g + .16 * pow(1. - nv, 3.) + .12 * min(c, 1.)) * mix(1.4, .8, s.g) * vec3(1., .70, .43); if (metal > .5) { float by = smoothstep(7., 3., dist); warm *= mix(1., .32, by); mir *= mix(1., 1.8, by); } /* a stick at arm's length is dark brass with small bright edges */ } // old leaf: a third of it is matt, and there is always some flame far off to answer to
#endif
#ifdef DAYLIGHT
  if (uHere == 2) { vec3 n2 = N * N, l = n2.x * (N.x > 0. ? uSix[0] : uSix[1]) + n2.y * (N.y > 0. ? uSix[2] : uSix[3]) + n2.z * (N.z > 0. ? uSix[4] : uSix[5]); vec3 e = pow(textureLod(uAround, reflect(-V, N), 1. + s.g * 5.).rgb, vec3(2.2)) / uOpen, own_ = warm * .22; l *= mix(.35, 1., s.r);
    if (uDeskMap == 1) { vec2 q = clamp(fract(vU), .002, .998) * (vB.z < .5 ? vec2(1.) : vec2(.5)) + (vB.z < .5 ? vec2(0.) : vec2(vB.z < 1.5 ? 0. : .5, 1.)); q.y /= 1.5; vec3 k = texture(uCandle, q).rgb; k *= k; k = bare_ * k * k * 220.; own_ = k / sqrt(1. + pow(dot(k, YD) / .45, 2.)) / uOpen; vec3 m = pow(texture(uSky, q).rgb, vec3(2.4)) * 1.3; l = m * mix(.6, 1., s.r); if (vP.z < 1.612 && metal < .3) { l *= PLANK; own_ *= PLANK; } /* the day's drawings have pale oak: the plank under the owner's things is as pale as the desks on either side */ }
    color = vec4(dayFilm(uOpen * (bare_ * (1. - metal) * l + e * mix(vec3(.04 + .4 * pow(1. - nv, 5.) * (1. - s.g)), bare_ * 1.5, metal) + own_)) + grain(gl_FragCoord.xy) / 255., al); return; }
#endif
  if (uHere == 2 && metal < .3 && vP.z < 1.612 && vP.z > 1.60) { // the plank of the owner's desk: warm oak, whose polish gleams for whoever looks along it toward the altar's lights, like the drawn desks beyond it
    float to_ = dot(-V.xy, vec2(0., 1.)) / max(length(V.xy), 1e-3), g_ = smoothstep(.45, .98, to_) * smoothstep(.88, .22, nv), w_ = clamp(dot(bare_, Y3) / .05, .4, 1.6); warm = warm * vec3(1.15, .86, .66) + mix(vec3(1., .52, .24), vec3(1., .70, .42), g_) * (.55 * g_ * g_ + .035) * mix(.6, 1., w_ * .7) * mix(.3, 1., s.r); }
  color = vec4(screen(film(warm, alb * mo * vec3(.62, .80, 1.), alb * sky * .03 * vec3(.45, .60, 1.), fall, dist) + mir) * .985 + vec3(.019, .015, .010), al); // the darkest is a little brown, never nothing
}`;
export const FLAME_V = `${HEAD}
layout(location = 0) in vec2 aQ; layout(location = 1) in vec4 aF; uniform mat4 uVP; uniform vec3 uEye; uniform float uTime, uGlow, uFrom, uTrue; out vec2 vQ; out float vK;
void main() {
  float size = aF.w > 5. ? 2.1 : 1. /* a thick candle: 10 is added to its flicker */, shy = aF.w > 5. ? aF.w - 10. : aF.w, id = float(gl_InstanceID), a = uTime * (1.7 + fract(id * .37)) + id * 2.4, s = sin(a) * .5 + sin(a * 2.13 + 1.) * .3 + sin(a * 4.7 + id) * .12; s *= shy / .06; vK = 1. + .06 * s;
  vec3 to = uEye - aF.xyz, r = normalize(vec3(-to.y, to.x, 0.)); vQ = aQ;
  vec3 u = normalize(cross(to, -r)); u = u.z < 0. ? -u : u;
  float big = 1. + .9 * smoothstep(3., 28., length(to)) * (1. - .6 * uTrue); big *= size; // from afar a flame looks larger than it is
  float tall = mix(.85, 1.12, fract(id * .618)); vK *= uGlow > 0. ? mix(1.9, 1., smoothstep(2., 16., length(to))) : 1.;
  vec3 p = uGlow > 0. ? aF.xyz + vec3(0., 0., .012) + (r * aQ.x + u * aQ.y) * mix(.075, uGlow, smoothstep(2., 24., length(to))) * big + normalize(to) * .04 : aF.xyz + big * r * (aQ.x * .0098 + (aQ.y + 1.) * (aQ.y + 1.) * .0013 * sin(a * .8)) + vec3(0., 0., .0035 + big * (aQ.y + .72) * .0205 * tall * (1. + .06 * s));
  gl_Position = length(to) < uFrom ? vec4(2., 2., 2., 1.) : uVP * vec4(p, 1.);
}`;
export const FLAME_F = `${HEAD}
in vec2 vQ; in float vK; uniform float uGlow; uniform highp sampler2D uDepth; uniform vec2 uWhole; uniform int uBehind; uniform float uMuch; out vec4 color;
void main() {
  if (uBehind > 0 && texture(uDepth, gl_FragCoord.xy / uWhole).r < gl_FragCoord.z - clamp(3.7 * (1. - gl_FragCoord.z) * (1. - gl_FragCoord.z), 2e-7, 2e-5)) discard; /* some .3 m, however far off */ // over the still picture: what stands before the flame is known from its own depth
  if (uGlow > 0.) { float r = length(vQ), g = max(1. - r, 0.); g *= g; color = vec4(vec3(1., .56, .20) * (g * g * .30 + g * g * g * g * g * .75) * vK, 0.) * uMuch; return; }
  float y = vQ.y * .5 + .5, w = .80 * pow(max(sin(3.14159 * pow(clamp(y, 0., 1.), .58)), 0.), .85) * (1. - .42 * y) + .001, d = abs(vQ.x) / w, a = smoothstep(1., .62, d) * smoothstep(0., .07, y) * smoothstep(1., .86, y), core = smoothstep(.95, .15, d) * smoothstep(.10, .38, y) * smoothstep(1.02, .72, y), wick = smoothstep(.34, .0, d) * smoothstep(.30, .08, y);
  vec3 c = mix(vec3(1., .46, .08), vec3(1., .90, .62), core); c = mix(c, vec3(.55, .22, .05), wick * .75); c = mix(vec3(.10, .17, .55), c, smoothstep(.02, .24, y + .10 * (1. - d))); color = vec4(c * a * 1.06, a * mix(.45, .96, max(core, smoothstep(.2, .5, y)))) * uMuch;
}`;
// the halo of a flame in the eye (pauls_light/HAND.md, the third round): three rounds of .15, .6 and 2 degrees, by candela over the square of the distance. It belongs before the last curve; here it is laid over the finished picture as what it adds to stone of middling darkness, and bright ground takes less of it
export const HALO_V = `${HEAD}
layout(location = 0) in vec2 aQ; layout(location = 1) in vec4 aF; uniform mat4 uVP; uniform vec3 uEye; uniform float uTime, uDot, uDim; out vec2 vT; flat out vec4 vI; // uDot: a dot of the screen in degrees
void main() {
  float id = float(gl_InstanceID), a = uTime * (1.7 + fract(id * .37)) + id * 2.4; vec3 to = uEye - aF.xyz; float d2 = max(dot(to, to), .16), d = sqrt(d2), I = uDim * aF.w / d2 * (1. + .05 * sin(a));
  vec3 way = vec3(7.2, .61, .061) * I / .0025, R = vec3(.15, .6, 2.) * sqrt(2. * log(max(way, 1.))); float sg = max(.78 * uDot, .34 / d), core = min(.57 * I / (6.2832 * sg * sg * 3.046e-4), 1.7); /* the flame itself: its candela spread over no less than a dot of the screen, so a far one stays a bright point and does not go out */ float far = max(max(R.x, sg * 3.2 * step(.02, core)), max(R.y, R.z)); vI = vec4(I, far, core, sg); vT = aQ * far;
  vec3 n = to / d, r = normalize(vec3(-n.y, n.x, 1e-5)), u = cross(n, r); float pull = min(.15, d * .3);
  gl_Position = far < .05 ? vec4(2., 2., 2., 1.) : uVP * vec4(aF.xyz + vec3(0., 0., .012) + n * pull + (r * aQ.x + u * aQ.y) * tan(radians(far)) * (d - pull), 1.);
}`;
export const HALO_F = `${HEAD}
in vec2 vT; flat in vec4 vI; uniform highp sampler2D uDepth; uniform vec2 uWhole; uniform int uBehind; uniform float uMuch, uRing, uGround; out vec4 color; // uGround: how light the ground is that a halo lies on
vec3 shown(vec3 x) { x = mix(x, .30 + .70 * (1. - exp(-(x - .30) / .70)), step(.30, x)); return 1.055 * pow(x, vec3(1. / 2.4)) - .055; }
void main() {
  if (uBehind > 0 && texture(uDepth, gl_FragCoord.xy / uWhole).r < gl_FragCoord.z - clamp(3.7 * (1. - gl_FragCoord.z) * (1. - gl_FragCoord.z), 2e-7, 2e-5)) discard; /* some .3 m, however far off */
  float t2 = dot(vT, vT), h = vI.x * (7.2 * uRing * exp(-t2 / .045) + .61 * exp(-t2 / .72) + .061 * exp(-t2 / 8.)) * smoothstep(1., .7, sqrt(t2) / vI.y) + vI.z * exp(-.5 * t2 / (vI.w * vI.w)); if (h < 1e-4) discard;
  vec3 s = max(shown(uGround + h * vec3(1.433, .946, .473)) - shown(vec3(uGround)), 0.) * uMuch; color = vec4(s, dot(s, vec3(.35, .45, .20)));
}`;
export const LAY_V = `${HEAD}
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`;
export const LAY_F = `${HEAD}
uniform sampler2D uPicture; uniform float uShift, uPart; out vec4 color;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); p.y = uPart > 1.5 ? int(-uShift) - 1 - p.y : p.y - int(uShift); color = vec4(texelFetch(uPicture, p, 0).rgb, min(uPart, 1.)); } // uPart 2: top row first, as a plain canvas wants it`;
// the finely drawn picture all round from one spot: one side of its cube
export const ROUND_V = `${HEAD}
uniform mat4 uVP; uniform vec3 uEye, uRight, uUp, uLook; out vec2 vU;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vU = vec2(q.x, -q.y) * .5 + .5; gl_Position = uVP * vec4(uEye + (uLook + uRight * q.x + uUp * q.y) * 8., 1.); }`;
export const ROUND_F = `${HEAD}
uniform sampler2D uPicture; uniform float uMuch; in vec2 vU; out vec4 color;
void main() { // sharper than plain reading between dots (Catmull-Rom, nine readings)
  vec2 n = vec2(textureSize(uPicture, 0)), p = vU * n, c = floor(p - .5) + .5, f = p - c, w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), m = w1 + w2, a = (c - 1.) / n, b = (c + w2 / m) / n, d = (c + 2.) / n;
  #define T(x, y) textureLod(uPicture, vec2(x, y), 0.).rgb
  vec3 s = (T(a.x, a.y) * w0.x + T(b.x, a.y) * m.x + T(d.x, a.y) * w3.x) * w0.y + (T(a.x, b.y) * w0.x + T(b.x, b.y) * m.x + T(d.x, b.y) * w3.x) * m.y + (T(a.x, d.y) * w0.x + T(b.x, d.y) * m.x + T(d.x, d.y) * w3.x) * w3.y;
  float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5; color = vec4(clamp(s, 0., 1.) + g / 255., uMuch); }`;
// ---- trial: the church covered with finished round pictures, as by slide projectors (?cover=1). A place takes its colour from the picture of eye a in the direction place - a; two eyes are mixed by nearness; what an eye does not see is told by its depth cube
export const COVER_V = (multi) => `${multi ? HEAD.replace('#version 300 es', '#version 300 es\n#extension GL_ANGLE_multi_draw : require') : HEAD}
layout(location = 0) in vec3 aP; layout(location = 1) in uint aW; layout(location = 3) in vec2 aU; layout(location = 4) in mat4x3 aM; layout(location = 8) in uvec2 aL; uniform mat4 uVP; uniform vec4 uBox[64]; uniform highp sampler2D uStuff; uniform int uSkin; uniform float uDrop; /* the light set: floor that lies in a wall's tile goes under the floor's own piece */ uniform vec2 uGone; out vec3 vP; out vec2 vU, vL; flat out vec4 vF, vG, vH, vI; // vF: layer, rule (0: no floor), whether its light lies on the sheet, array; vG: a piece of a sheet; vH: grain 1 stone 2 oak
void main_() { vec4 box = uBox[${multi ? 'gl_DrawID' : '0'}]; vP = aM * vec4(box.xyz + aP * box.w, 1.);
  if (uSkin > 1) { vF = vec4(0., 0., 0., -1.); vG = vec4(0., 0., 0., uSkin == 4 ? -7. : 0.); vI = vec4(.35, .30, .24, 1.); vH = vec4(1., 0., 0., 0.); vU = vL = vec2(0.); gl_Position = uVP * vec4(vP - vec3(0., 0., uSkin == 3 || vP.z < .02 ? .012 + (uSkin == 2 ? uDrop : 0.) : vP.x > 4.1 && vP.x < 4.8 && vP.y > 108.85 && vP.y < 111.55 && vP.z > 1.59 && vP.z < 1.635 ? .025 : 0.), 1.); return; } // a closed skin of build/heights: only its shape; 3: the floor's, a little under the live one
  int i = int(aW & 1023u); vec4 b = texelFetch(uStuff, ivec2(1, i), 0), c = texelFetch(uStuff, ivec2(2, i), 0); float rule = c.x == 2. || c.x == 6. ? c.x : 0.; vF = vec4(b.z, b.y == 0. ? rule : 0., (aW & 16384u) == 0u ? 1. : 0., b.y); vG = texelFetch(uStuff, ivec2(3, i), 0); vI = texelFetch(uStuff, ivec2(0, i), 0); vH = vec4(c.w > .5 ? 2. : c.x == 1. ? 1. : 0., c.w, uSkin == 1 ? 1. : 0., 0.); vU = aU * c.z; vL = vec2(aL) / 65535.;
  gl_Position = c.y > .5 || c.x == 4. || (uSkin == 1 && (vP.y < uGone.x || vP.y > uGone.y) && vF.y == 0.) ? vec4(2., 2., 2., 1.) : uVP * vec4(vP, 1.); } // thin and cut out things are drawn live
void main() { main_(); if (abs(gl_Position.w) < .01) { float to = gl_Position.w < 0. ? -.01 : .01; gl_Position.z += to - gl_Position.w; /* moved along the look, so a floor stays level */ gl_Position.w = to; } } // a corner of a wide triangle exactly beside the eye, divided by next to nothing, would fill the screen`;
export const DEEP_F = `${HEAD}
in vec3 vP; void main() {}`; // the depth cube
export const DETAIL = '.55', FLOOR = ['2.55, 2.10, 1.62', '16.', '1500.', '.3', '.050', '1.'];
// the film of the finished pictures, dot by dot (build/heights-card pauls_walk/card/floor/curve.py), and the way back for its luminance by a table
export const CURVE = `const vec3 YY = vec3(.2126, .7152, .0722);
vec3 curve_(vec3 c) { float y = max(dot(c, YY), 1e-7); c *= pow(y / .18, .65); y = max(dot(c, YY), 1e-7); c *= pow(max(.025 / y, 1.), .25); y = max(dot(c, YY), 1e-7); c = max(y + (c - y) * 1.2 * (.45 + .27 * smoothstep(0., 2., log2(y / .003)) + .28 * smoothstep(0., 3.5, log2(y / .012))), 0.);
  y = max(dot(c, YY), 1e-7); float f = y < .30 ? y : .30 + .70 * (1. - exp(-(y - .30) / .70)); vec3 z = mix(c, .30 + .70 * (1. - exp(-(c - .30) / .70)), step(.30, c)), p = mix(c / y * f, z, smoothstep(.45, .95, f)); y = max(dot(p, YY), 1e-7); float code = (y <= .0031308 ? y * 12.92 : 1.055 * pow(y, 1. / 2.4) - .055) * 255.; p = mix(p, vec3(y), .25 * clamp((code - 110.) / 100., 0., 1.)); return clamp(p + .0004 * vec3(1.028, .997, .946) * exp(-max(dot(p, YY), 1e-7) / .004), 0., 1.); }
const float BACK[33] = float[33](0., .0025, .0109, .0218, .0348, .05, .0637, .0767, .0902, .1041, .1183, .1327, .1475, .1625, .1778, .1933, .209, .225, .2411, .2577, .2752, .2939, .314, .3355, .3589, .3845, .413, .445, .4816, .5248, .5776, .6464, .748);
vec3 uncurve_(vec3 c) { float y = max(dot(c, YY), 1e-5), t = min(sqrt(y), .9599) / .03, l = mix(BACK[int(t)], BACK[int(t) + 1], fract(t)); c *= l / y; return max(l + (c - l) / (1.2 * (.45 + .27 * smoothstep(0., 2., log2(max(l, 1e-5) / .003)) + .28 * smoothstep(0., 3.5, log2(max(l, 1e-5) / .012)))), 0.); }`;
// the highlights of the lamps on the polished floor, summed in a small picture: the same sum at three roughnesses, .13, .20 and .31 (red, green, blue); every slab reads between them by its own polish
export const SHINE_V = `${HEAD}
layout(location = 0) in vec2 aQ; out vec2 vQ; void main() { vQ = aQ; gl_Position = vec4(aQ, 0., 1.); }`;
export const SHINE_F = `${HEAD}
in vec2 vQ; uniform vec3 uEye, uX, uY, uZ; uniform vec4 uL[96]; uniform int uN; out vec4 color;
void main() { vec3 d = uZ + uX * vQ.x + uY * vQ.y; if (d.z > -.004) { color = vec4(0.); return; } vec3 P = uEye + d * (uEye.z / -d.z), V = -normalize(d); vec3 a2 = vec3(.00028561, .0016, .00923521), s = vec3(0.); float nv = max(V.z, 1e-3); vec3 gv = 2. * nv / (nv + sqrt(a2 + (1. - a2) * nv * nv));
  for (int i = 0; i < uN; i++) { vec3 l = uL[i].xyz - P; float r2 = dot(l, l); l *= inversesqrt(r2); vec3 H = normalize(l + V); float nl = max(l.z, 1e-4), nh2 = H.z * H.z, k = 1. - dot(V, H), k2 = k * k; vec3 q = nh2 * (a2 - 1.) + 1.; s += uL[i].w * a2 / (3.14159 * q * q) * 2. * nl / (nl + sqrt(a2 + (1. - a2) * nl * nl)) * (.031 + .969 * k2 * k2 * k) / r2; }
  s *= gv / (4. * nv) * .565; color = vec4(sqrt(s / (1. + s)), 1.); }`;
export const COVER_F = `${HEAD}
precision highp samplerCube; precision highp samplerCubeShadow; precision highp sampler2DArray; in vec3 vP; in vec2 vU, vL; flat in vec4 vF, vG, vH, vI; uniform samplerCube ${[0, 1, 2, 3].map((i) => 'uC' + i).join(', ')}; uniform samplerCubeShadow ${[0, 1, 2, 3].map((i) => 'uD' + i).join(', ')}; uniform vec4 uAt[4], uSheen; uniform mat3 uTurn[4]; // uAt: where the eye stood, how far it is faded in
uniform sampler2D uMirror, uStar, uPlain, uLight, uGrate; uniform sampler2DArray uStone, uFine; uniform vec4 uStarAt, uPlainAt; /* the bare floor (make/bare_floor.py): x0, y1, 1 / breadth, 1 / depth */ uniform float uSharp; uniform float uClip, uCand, uGrain; uniform int uFloor, uShow; uniform vec3 uEye; uniform vec2 uNF; out vec4 color; // uNF: near and far of the depth cubes
${FILM}
${CURVE}
uniform sampler2D uShine; uniform float uFocal; uniform vec3 uHue;
#ifdef DAYLIGHT
${DAY}
uniform vec3 uSunHue;
${UNSHOWN}
uniform float uHdr; // 1: the mirror is kept as light, not as a picture (R11F_G11F_B10F), so what is bright stays bright however softly it is read
vec3 mirrored_(vec4 e) { return (uHdr > .5 ? e.rgb : unshown_(e.rgb)) / uOpen; }
#define GOLD_ 1.
#define MIR mix(1., 1.3, smoothstep(80., 92., vP.y)) // measured against the drawings (HAND.md): right in the nave, a little weak in the choir
#define fin_(X) vec4(dayFilm(uOpen * (X)) + grain(gl_FragCoord.xy) / 255., 1.)
#else
#define MIR .5
#define GOLD_ mix(vec3(1.), vec3(1.05, .97, .82), smoothstep(93.6, 94.8, vP.y))
#define fin_(X) vec4(screen(curve_(X)), 1.)
#endif
vec2 lightAt_() { return (vP.xy - uPlainAt.xy) * vec2(uPlainAt.z, -uPlainAt.w)
#ifdef DAYLIGHT
  * vec2(1., .83333333); } // by day the light's sheet of 800 x 1600 has the slabs' own colours below it, 320 x 320, one dot each
vec3 slab_(vec2 cell) { return pow(textureLod(uLight, (cell + vec2(64.5, 1860.5)) / vec2(800., 1920.), 0.).rgb, vec3(2.4)); }
vec3 light_() { return pow(texture(uLight, lightAt_()).rgb, vec3(2.4)) * 4.; }
vec3 lit_(vec3 a) { float s = pow(texture(uLight, lightAt_()).a, 3.2) * 64.; return a * light_() + held(a * s * uSunHue); } // the sun is held by how bright the stone makes it
vec3 map_(vec3 c) { return lit_(pow(c, vec3(2.4))); } // the maps from above: by day the stone's own colour, by night the stone in its light
#else
  ; }
vec3 light_() { return pow(texture(uLight, lightAt_()).rgb, vec3(2.4)) * 2.6; }
vec3 honey_() { return mix(vec3(1.), vec3(1.25, 1.05, .80), smoothstep(93.6, 94.8, vP.y)); } // the choir's last drawings by night have warmer light on the stone than those from which the floor's light was taken (make/floor_check.py)
vec3 lit_(vec3 a) { return a * light_() * honey_(); }
vec3 map_(vec3 c) { return pow(c, vec3(2.4)) * 1.3 * honey_(); }
#endif
float dice(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mist(vec2 p) { vec2 i = floor(p), f = p - i; f *= f * (3. - 2. * f); return mix(mix(dice(i), dice(i + vec2(1., 0.)), f.x), mix(dice(i + vec2(0., 1.)), dice(i + 1.), f.x), f.y); }
float box_(vec2 p, float x0, float x1, float y0, float y1) { return min(min(p.x - x0, x1 - p.x), min(p.y - y0, y1 - p.y)); }
float chess(vec2 p) { // how far within the one great chequer a place lies (build/pauls worlds/pauls/floor_plan.json): nave and aisles, crossing and arms without the star and its ring, the piers' borders and the grating; the quire's middle
  float x = abs(p.x), d = max(box_(vec2(x, p.y), -1., 19.8, 3.87, 61.9), box_(vec2(x, p.y), -1., x < 8.95 ? 35. : 34.7, 53.4, x < 8.95 ? 94.6 : 93.8)); d = min(d, min(length(p - vec2(0., 77.6)) - 14.6, length(p - vec2(0., 33.45)) - .712));
  if (x > 4.9 && x < 10.3 && p.y < 63.) d = min(d, -max(box_(vec2(x, p.y), 5.49, 9.79, 17.26, 24.915), max(box_(vec2(x, p.y), 5.49, 9.79, 31.085, 35.12), max(box_(vec2(x, p.y), 5.49, 9.79, 41.385, 45.64), box_(vec2(x, p.y), 5.49, 9.79, 52.06, 62.24))))); return max(d, box_(vec2(x, p.y), -1., 2.53, 95.02, 129.78)); }
vec3 laid(sampler2D t, vec2 q, float dist, vec2 dx, vec2 dy) { // a picture of the floor from above, its edges drawn together where one stands near: two stones meet in a line, not in a haze. Never beyond what lies beside the dot
  vec3 c = textureGrad(t, q, dx, dy).rgb;
#ifdef LIGHT
  return c;
#endif
  float k = smoothstep(8., 4., dist); if (k <= 0.) return c; vec2 e = 1. / vec2(textureSize(t, 0)); if (max(abs(dx.x) + abs(dy.x), abs(dx.y) + abs(dy.y)) > 3. * e.x) return c;
  vec3 a = textureLod(t, q + e * vec2(1.1, .4), 0.).rgb, b = textureLod(t, q + e * vec2(-.9, .75), 0.).rgb, f = textureLod(t, q + e * vec2(-.2, -1.15), 0.).rgb; return mix(c, clamp(c + 1.6 * (c - (a + b + f) / 3.), min(a, min(b, f)), max(a, max(b, f))), k); }
vec3 laid(sampler2D t, vec2 q, float dist) { return laid(t, q, dist, dFdx(q), dFdy(q)); }
uniform float uTilt, uFar, uDisc; uniform int uTiled; /* 1: the slabs' own sheet is there; till then the great chequer comes from the map from above, never from an empty sheet */ 
float near_(inout vec4 b, float s, vec2 n) { if (abs(s) < abs(b.x)) b = vec4(s, n, 1.); return b.x; } // the nearest line so far: how far beyond it, and which way that is
#ifdef DAYLIGHT
vec2 starAt_(vec2 o) { return vec2(o.x / 17.2 + .5, .5 - o.y / 17.2) * .3125 + vec2(0., .671875); }
#endif
vec3 stars(vec2 o, float dist) { // the star's stones. Out to 8.2 m they are drawn as fine as one stands on them, without light (make/star_sheet.py), and the hour's light is laid on: codes of 1 / 2.4 multiply. Farther out the map from above is coarse, but its lines are known: beside one it is read a little inside each stone, and the edge itself is reckoned
  float R = length(o), w = uDisc * smoothstep(8.19, 8.15, R), in_ = smoothstep(2.5, 2.4, R); vec2 ox = dFdx(o), oy = dFdy(o); vec3 c = vec3(0.);
#ifdef DAYLIGHT
  if (w < 1.) { // the day's church has another ring: one eighth of it, unrolled (make/ring_day.py), lies there eight times
    if (R > 8.19) { float t = degrees(atan(o.x, o.y)) + 22.5, k = 57.29578 / (R * R); vec2 q = vec2(t - 45. * floor(t / 45.) + 1.5, 0.) / 48.; q.y = (R - 8.15) / 6.5 * .65625; vec2 gx = vec2((o.y * ox.x - o.x * ox.y) * k / 48., dot(o, ox) / R / 6.5 * .65625), gy = vec2((o.y * oy.x - o.x * oy.y) * k / 48., dot(o, oy) / R / 6.5 * .65625); c = laid(uStar, q, dist, gx, gy); }
    else c = textureGrad(uStar, starAt_(o), ox * vec2(1., -1.) * .018169, oy * vec2(1., -1.) * .018169).rgb; }
  if (false) { vec2 at = o,
#else
  if (w < 1.) { vec2 at = o,
#endif
 over = o, too = vec2(0.); float cut = 0., px = max(length(abs(ox) + abs(oy)) * .5, 1e-4), edge = 9.;
#ifndef LIGHT
    if (R > 8.2 && R < 14.4 && px < .04) { vec4 b = vec4(9.); vec2 r_ = o / R; float t = degrees(atan(o.x, o.y)), g = radians(45. * (floor(t / 45.) + .5)), v = dot(o, vec2(cos(g), -sin(g))), l = abs(v); vec2 S = vec2(sin(g), cos(g)), P = vec2(S.y, -S.x) * sign(v), m_ = o - 11.34 * S; float q = length(m_);
      near_(b, R - 8.48, r_); near_(b, R - 14.19, r_); if (l > .25) { near_(b, R - 8.93, r_); near_(b, R - 13.69, r_); }
      if (q < 1.4) { near_(b, q - .73, m_ / q); near_(b, q - 1.13, m_ / q); near_(b, q - 1.25, m_ / q); } if (R > 8.93 && R < 13.69 && q > 1.13) near_(b, l - .25, P);
      if (R > 9. && R < 13.63 && q > 1.2 && l > .33) { near_(b, l - .375, P); near_(b, R - 9.06, r_); near_(b, R - 13.57, r_); if (l > .375 && q > 1.25 && R > 9.06 && R < 13.57) { float a = radians(45. * floor(t / 45. + .5)), ca = cos(a), sa = sin(a); vec2 p = vec2(ca * o.x - sa * o.y, sa * o.x + ca * o.y), k = vec2(p.x + p.y, p.x - p.y) * .70710678 / .42, f_ = (k - floor(k + .5)) * .42; vec2 nx = vec2(ca + sa, ca - sa) * .70710678, ny = vec2(ca - sa, -sa - ca) * .70710678; float was = near_(b, 9., nx), x = near_(b, f_.x, nx), y = near_(b, f_.y, ny); if (y != was) { bool yy = y != x; float z_ = yy ? f_.x : f_.y; if (abs(z_) < .021) too = (yy ? nx : ny) * ((z_ > 0. ? .021 : -.021) - z_); } } } /* at a corner of four slabs it is read inside both ways */
      const float IN = .021; edge = abs(b.x); if (edge < IN) { float s = b.x > 0. ? 1. : -1.; at = o + b.yz * (s * IN - b.x); over = o - b.yz * (s * IN + b.x); at += too; over += too; cut = clamp(.5 - edge / (2. * px), 0., .5); } }
#endif
    vec2 k = vec2(uStarAt.z, -uStarAt.w), z = vec2(0., 77.6) - uStarAt.xy, dx = ox * k, dy = oy * k; c = laid(uStar, (at + z) * k, max(dist, 8. - 8. * smoothstep(.02, .06, edge)), dx, dy); if (cut > 0.) c = mix(c, textureGrad(uStar, (over + z) * k, dx, dy).rgb, cut); }
  if (w > 0.) { vec3 e = vec3(0.),
#ifdef DAYLIGHT
      L = vec3(1.);
#else
      L = texture(uLight, (o + vec2(0., 77.6) - uPlainAt.xy) * vec2(uPlainAt.z, -uPlainAt.w)).rgb * 1.3348;
#endif
     vec2 u;
    if (in_ < 1.) { vec2 k = vec2(1., -1. / 1.5) / 16.4; u = vec2(.5, .33333333) + o * k; e = laid(uGrate, u, dist, ox * k, oy * k); } if (in_ > 0.) { vec2 k = vec2(.1, -.066666667); u = vec2(.25, .83333333) + o * k; vec3 d = laid(uGrate, u, dist, ox * k, oy * k); e = mix(e, d, in_); } c = mix(c, e * L, w); }
  return c; }
uniform vec3 uFa[4], uFb[4]; uniform float uUp[4], uCrisp, uLead, uKeen; /* uKeen: slanted things a little finer than their longer side allows, only at rest, where twelve layers smooth them */ // an eye may have an extra level of sharp faces (make/sharp.py): uUp 1 if its cube carries it, uFa, uFb how far each side (+x -x +y, -y +z -z) is faded in
float grain_(vec3 a, vec3 x, vec3 y) { float l2 = dot(a, a); x -= a * dot(a, x) / l2; y -= a * dot(a, y) / l2; float p = sqrt(dot(x, x) / l2), q = sqrt(dot(y, y) / l2); return log2(max(mix(max(p, q), min(p, q), uKeen), 1e-7) * 768.); } // which level of an eye's picture has dots as large as the screen's, 0 the ordinary one of 1536; below 0 it is enlarged
float side_(vec3 d, vec3 A, vec3 B) { vec3 a = abs(d); return a.x >= a.y && a.x >= a.z ? (d.x > 0. ? A.x : A.y) : a.y >= a.z ? (d.y > 0. ? A.z : B.x) : d.z > 0. ? B.y : B.z; }
${[0, 1, 2, 3].map((i) => `vec3 pic${i}(vec3 d, float lod) { vec3 a_ = abs(d); lod += .8 * log2(dot(d, d) / pow(max(a_.x, max(a_.y, a_.z)), 2.)); /* toward a side's corners its dots lie closer */ float L = max(lod, uUp[${i}] > 0. ? -side_(d, uFa[${i}], uFb[${i}]) : 0.), k = uCrisp * smoothstep(-.3, .8, L - lod + uKeen); vec3 c = textureLod(uC${i}, d, L + uUp[${i}]).rgb; return k > 0. ? max(c + clamp(k * (c - textureLod(uC${i}, d, L + uUp[${i}] + 1.1).rgb), -.12, .12), 0.) : c; }`).join(' ')} // enlarging takes the fine detail's strength; what is lost is given back by laying on what is finer than the next smaller copy
float want(vec3 d, float slope) { vec3 a = abs(d); float m = max(a.x, max(a.y, a.z)); m = m * (1. - .0035 - .0045 * slope) - .012; return ((uNF.y + uNF.x) / (uNF.y - uNF.x) - 2. * uNF.y * uNF.x / ((uNF.y - uNF.x) * m)) * .5 + .5; }
float a_(vec3 d) { vec3 a = abs(d); return max(a.x, max(a.y, a.z)); }
float rim(samplerCubeShadow t, vec3 d, float slope) { // the outermost dots of what stands before a place have run into it in the picture: whoever lies within two dots of such a rim goes over softly to the other eye, if there is one
  vec3 a = abs(d), u = normalize(cross(d, a.z < max(a.x, a.y) ? vec3(0., 0., 1.) : vec3(1., 0., 0.))) * max(a.x, max(a.y, a.z)) * .0085, v = normalize(cross(d, u)) * length(u); float w = want(d, min(slope * 1.6 + .6, 16.)); float o = (texture(t, vec4(d + u, w)) + texture(t, vec4(d - u, w)) + texture(t, vec4(d + v, w)) + texture(t, vec4(d - v, w))) / 4.; float f = 1.05 + .014 * slope, w2 = want(d * f + d / a_(d) * .06, 0.); float b = (texture(t, vec4(d + u, w2)) + texture(t, vec4(d - u, w2)) + texture(t, vec4(d + v, w2)) + texture(t, vec4(d - v, w2))) / 4.; /* and where this eye saw the thing only at its own outline, what lies behind has run into it */ return max(smoothstep(.35, 1., o) * mix(1., .03, smoothstep(.05, .45, b)), 1e-7); }
#ifdef LIGHT
uniform vec3 uMr, uMu, uMd;
#endif
vec3 shine_(vec3 V, float dist, float rough, vec2 tilt) { // what a polished floor adds to its stone, as light: the lamps' own highlights and, weakly, the live mirror. tilt: how the slab leans (rise per metre along x and y)
  float nv = max(V.z, .001), F = .04 + .96 * pow(1. - nv, 5.); vec2 q = (gl_FragCoord.xy + vec2(0., uShift)) / uWhole /* at rest the picture is drawn in strips */, h = -V.xy / max(length(V.xy), 1e-4); vec2 o = -vec2(dot(tilt, vec2(h.y, -h.x)) * nv * uWhole.y / uWhole.x, dot(tilt, h)) * 2. * uFocal; vec3 e = texture(uShine, q + o).rgb; e *= e; e /= max(1. - e, .004); vec3 m = vec3(0.);
  
#ifdef LIGHT
  { vec3 D_ = -V; q = vec2(dot(D_, uMr), dot(D_, uMu)) / max(dot(D_, uMd), .05) * .5 + .5; } // the mirror is drawn at every second picture only: read by direction, so it stays in place when one turns
#ifdef DAYLIGHT
  { float up = .017 / max(nv, .10), l_ = max(0., 2.6 + .7 * min(1., dist * .12) + log2(uWhole.y / 1266.)); vec4 z = vec4(0.); for (int i = -1; i <= 1; i++) z += textureLod(uMirror, q + o + vec2(0., float(i) * up), l_); m = mirrored_(z / 3.) * .976; }
#else
  { float up = .045 / max(nv, .08) * smoothstep(0., 3., dist) * .3, l_ = max(0., .9 + 2.2 * min(1., dist * .12) + log2(uWhole.y / 1266.)); m = uncurve_(pow((textureLod(uMirror, q + o - vec2(0., up), l_).rgb + textureLod(uMirror, q + o + vec2(0., up), l_).rgb) * .5, vec3(2.2))); }
#endif
#elif defined(DAYLIGHT)
  float up = .0085 / max(nv, .10); for (int i = -3; i <= 3; i++) m += mirrored_(textureLod(uMirror, q + o + vec2(0., float(i) * up), max(0., 3.2 + .7 * min(1., dist * .12) + log2(uWhole.y / 1266.)))) * (.19 - .023 * float(i * i) * .55); /* windows lie in the floor as long pale streaks: drawn out toward the looker, hardly sideways */
#else
  float up = .045 / max(nv, .08) * smoothstep(0., 3., dist) * .5; for (int i = -1; i <= 1; i++) m += uncurve_(pow(textureLod(uMirror, q + o + vec2(0., float(i) * up), max(0., 1.5 + 2.2 * min(1., dist * .12) + log2(uWhole.y / 1266.))).rgb, vec3(2.2))) * (i == 0 ? .4 : .3);
#endif

  float t = rough < .20 ? log(max(rough, .10) / .13) / .4308 : 1. + log(rough / .20) / .4383; float s_ = t < 1. ? mix(e.x, e.y, max(t, -.4)) : mix(e.y, e.z, min(t - 1., 1.)) * min(1., .13 / (rough * rough + .034)); /* rougher than the last picture: broader and weaker */ s_ = max(s_, 0.); s_ = s_ < .30 ? s_ : .30 + .55 * (1. - exp(-(s_ - .30) / .55)); /* a lamp's image stays darker than the lamp */ if (uShow == 5) m *= 0.; if (uShow == 6) s_ = 0.; return s_ * uHue * GOLD_ + m * F * MIR; }
vec3 brass_(vec3 lit, vec3 V, float dist, float rough, float much) { // metal has no colour of its own but what it mirrors: some two thirds straight on, where stone gives a twentieth; tarnish and the open slots between the bars (dark in the picture) mirror less. lit: its picture under the night's light
  vec3 L = light_(); float a = dot(lit, Y3) / max(dot(L, Y3), 1e-3), k = pow(1. - max(V.z, .001), 5.), clean = smoothstep(.0, .20, a); 
#ifdef DAYLIGHT
  lit *= .5;
#endif
  return lit * .55 + shine_(V, dist, rough, .0011 * vec2(sin(vP.x * 1.3 + vP.y * .7), cos(vP.y * 1.1 - vP.x * .6))) * vec3(1.22, .97, .52) * (.62 + .38 * k) / (.04 + .96 * k) * mix(.10, much, clean); }
uniform vec4 uFeet[8]; // where things stand on the floor, xy, how wide, how dark
vec2 leans_(vec2 id) { float a = dice(id + 3.7) * 6.2832; return mix(.00105, .0021, dice(id + 11.9)) * uTilt * vec2(cos(a), sin(a)); } // every slab lies a hair differently: .06 to .12 degrees
vec2 waves_(vec2 p, vec3 h) { return .0045 * vec2(sin(p.x * (13. + 6. * h.x) + p.y * (9. * h.y - 4.) + 40. * h.z), sin(p.y * (13. + 6. * h.y) - p.x * (9. * h.z - 4.) + 40. * h.x)); } // left by the grinding
vec3 stars_(vec2 o) { // which stone of the star and its ring a place belongs to (measured on the map from above): xy its own number, z 1 for the small chequers between the spokes, turned with each eighth
  float R = length(o), t = degrees(atan(o.x, o.y)); if (R > 8.6) { float k = floor(t / 45. + .5), a = radians(45. * k); if (R > 13.7) return vec3(floor(t / 7.5), 90., 0.); if (abs(t - 45. * k) > 20.) return vec3(k, 91., 0.); vec2 p = vec2(cos(a) * o.x - sin(a) * o.y, sin(a) * o.x + cos(a) * o.y); return vec3(floor(vec2(p.x + p.y, p.x - p.y) / (.42 * 1.41421356)) + 200. * (k + 5.), 1.); }
  if (R > 6.95) return vec3(floor(t / 11.25 + .5), 70. + floor(R / .5), 0.); if (R < 2.5) return vec3(floor(t / 15.), 60. + floor(R / .6), 0.);
  float k = floor(t / 22.5 + .5), b = radians(abs(t - 22.5 * k)); if (R * sin(b) < .1344 * (6.75 - R * cos(b))) return vec3(k, 50., 0.); b = radians(11.25) - b; float m = floor(t / 22.5); if (R * sin(b) < .106 * (6.85 - R * cos(b))) return vec3(m, 51., 0.); return vec3(floor(t / 11.25), 52. + floor(R / 1.3), 0.); }
bool isFloor_ = false; uniform vec2 uEyeFloor; // at rest on an eye's own place its floor is right too, mirror and all: which eye, how far faded in
void paint_() {
  if (vP.z < uClip || (vH.z > .5 && (vF.y <= 0. || chess(vP.xy) < 0.))) discard; /* with the skins the live floor is only the great chequer */ vec3 V = uEye - vP; float dist = length(V); V /= dist; if (uClip > -1e8 && dice(gl_FragCoord.xy) > smoothstep(30., 22., dist)) discard; /* in the floor's mirror the shapes go over into the blurred picture behind them, none drops out at once */ vec3 dX = dFdx(vP), dY = dFdy(vP), n = normalize(cross(dX, dY)); vec2 ux = dFdx(vU), uy = dFdy(vU);
  if (uShow > 4 && uFloor > 0 && vP.z < .02 && vP.z > -.1 && abs(n.z) > .9) { color = vec4(screen(curve_(shine_(V, dist, .2, vec2(0.)))), 1.); return; } /* for make/steps.cjs: 5 the lamps' highlights alone, 6 the mirror alone */
  if (vG.w < -6.) { /* the sheet behind everything: each eye's picture in that direction, softly; none saw this place itself */ vec3 c = vec3(0.); float w = 0.; ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0.) { vec3 a = vP - uAt[${i}].xyz, g = uEye - uAt[${i}].xyz; float k = uAt[${i}].w / (.3 + dot(g, g)); k *= k; c += textureLod(uC${i}, uTurn[${i}] * a, 2.5 + uUp[${i}]).rgb * k; w += k; }`).join(' ')} color = vec4(uShow == 1 ? vec3(0., 1., 1.) : c / max(w, 1e-6) + grain(gl_FragCoord.xy) / 255., 1.); return; }
  if (uFloor > 0 && vF.y > 0. && uTiled > 0) { isFloor_ = true; // the floor stays live: its own stone and light, and the same covered shapes mirrored in it, drawn out lengthwise by its wear
    vec2 cell = floor(vec2(vP.x + vP.y, vP.x - vP.y) / (.48 * 1.41421356)); vec3 h = vec3(dice(cell), dice(cell + 17.3), dice(cell + 41.7)); 
#ifdef DAYLIGHT
      ux = dX.xy / 5.43058; uy = dY.xy / 5.43058; vec3 alb = textureGrad(uStone, vec3(vP.xy / 5.43058, vF.x), ux * .7, uy * .7).rgb; /* one way everywhere: in the arms the shapes carry the sheet turned by 45 degrees, but the day's slabs lie as in the nave */
#else
      vec3 alb = textureGrad(uStone, vec3(vU, vF.x), ux * .7, uy * .7).rgb;
#endif
      float white_ = smoothstep(.04, .13, dot(alb, Y3)), nv = max(V.z, .001);
#ifdef DAYLIGHT
    { vec2 m_ = (cell + .5) * .48 * 1.41421356, mid = vec2(m_.x + m_.y, m_.x - m_.y) * .5; vec3 own_ = textureGrad(uStone, vec3(mid / 5.43058, vF.x), vec2(.08 / 5.43058, 0.), vec2(0., .08 / 5.43058)).rgb, true_ = slab_(cell); if (true_.g > .002) alb = true_ * clamp(dot(alb, YD) / max(dot(own_, YD), .002), .3, 2.5); alb *= mix(.74, 1., smoothstep(.05, .20, dot(true_, YD))); } /* the drawings deepen what is dark beside something pale */ // every slab has its own tint in the map from above; the sheet gives its veins
#else
    alb *= 1.08 * mix(.92, 1.08, h.z);
#endif
#ifdef LIGHT
    { float dot_ = dist * 1.36 / uWhole.y / max(nv, .04), one_ = 1. - smoothstep(.06, .30, dot_), walk = 1. - smoothstep(.26, 1.28, abs(vP.x)), rough = mix(.19, mix(mix(.08, .16, h.x), mix(.20, .28, h.x), white_) + .035 + .115 * walk, one_) + .02 * one_; vec3 stone = lit_(alb), S = shine_(V, dist, rough, (1. - smoothstep(.12, .42, dot_)) * leans_(cell));
      if (dist < 6.) { vec2 f_ = fract(vec2(vP.x + vP.y, vP.x - vP.y) / (.48 * 1.41421356)), to = min(f_, 1. - f_) * .48; float w_ = .0018 + dist * 1.2 / uWhole.y / max(nv, .12); float joint = (1. - smoothstep(w_ * .35, w_, min(to.x, to.y))) * min(1., .0045 / w_) * smoothstep(6., 3., dist); stone *= 1. - .45 * joint; S *= 1. - .6 * joint; }
      color = fin_(stone + S); return; }
#else
     vec3 stone = lit_(alb);  vec2 su = vec2(vP.x + vP.y, vP.x - vP.y) / (.48 * 1.41421356), sf = fract(su), sd = min(sf, 1. - sf) * .48; // every slab for itself (stone_mat.py chess): its polish, its lean, a slow wave, and rims that fall away, each side by its own chance
    float cloud = mist(vP.xy * 2.2 + 31.), walk = 1. - smoothstep(.26, 1.28, abs(vP.x + (mist(vec2(vP.y * .35, 7.)) - .5) * .9)), rough = mix(mix(.08, .16, h.x), mix(.20, .28, h.x), white_) + mix(.015, .055, cloud) + .115 * walk;
    vec2 side = sign(sf - .5), kx = vec2(dice(cell + vec2(side.x * 3.1, 5.)), dice(cell + vec2(9., side.x * 7.3))), ky = vec2(dice(cell + vec2(side.y * 4.7, 15.)), dice(cell + vec2(19., side.y * 2.9))); vec2 fall = vec2(mix(.007, .048, kx.x * kx.x * kx.x), mix(.007, .048, ky.x * ky.x * ky.x)) * smoothstep(vec2(1.), vec2(0.), sd / mix(vec2(.03), vec2(.085), vec2(kx.y, ky.y)));
    float dot_ = dist * 1.36 / uWhole.y / max(nv, .04), rims_ = 1. - smoothstep(.003, .010, dot_), one_ = 1. - smoothstep(.06, .30, dot_); /* what is finer than a dot of the screen goes over into roughness */ vec2 lean = -side * fall * rims_; lean = vec2(lean.x + lean.y, lean.x - lean.y) * .7071 + (1. - smoothstep(.12, .42, dot_)) * leans_(cell) + (1. - smoothstep(.09, .34, dot_)) * waves_(vP.xy, h); rough = mix(.19, rough, one_) + .03 * (1. - rims_) * one_; rough += rims_ * .16 * smoothstep(.006, .002, min(sd.x, sd.y));
    vec3 S = shine_(V, dist, rough, lean); // all live: nothing of it is borrowed from an eye
    // each slab for itself: joints, worn edges that turn toward the light or away from it, chipped corners, pits in the black
    vec2 uv = vec2(vP.x + vP.y, vP.x - vP.y) / (.48 * 1.41421356), f_ = fract(uv), to = min(f_, 1. - f_) * .48; float px = dist * 1.36 / uWhole.y / max(nv, .12), fine_ = clamp(2.2 - px / .004, 0., 1.); if (fine_ > 0.) {
      float rag = mist(vP.xy * 55.) * .6 + mist(vP.xy * 140.) * .4, d_ = min(to.x, to.y), at_ = d_ - .0052 * smoothstep(.45, .95, rag), aa = max(px, .0012); vec2 side = to.x < to.y ? vec2(f_.x < .5 ? -1. : 1., 0.) : vec2(0., f_.y < .5 ? -1. : 1.); vec2 way = normalize(vec2(V.x + V.y, V.x - V.y));
      float wide_ = .0018 + aa * .9, joint = (1. - smoothstep(wide_ * .35, wide_, at_)) * min(1., .0045 / wide_), /* thinner than a dot it grows pale, not broken */ lip = smoothstep(.0016, .004, at_) * (1. - smoothstep(.006, .006 + .012 + aa, at_)), away_ = -dot(side, way);
      
      S *= (1. + fine_ * (lip * .12 * away_)); stone *= 1. - .45 * fine_ * joint; S *= 1. - fine_ * joint * .6; }
    color = fin_(stone + S); return;
#endif
    }
  // how finely each eye saw this place: squarely and near is best. This hangs on the place alone, not on who looks, so nothing swims while one walks; an eye that comes or goes is faded
  vec3 n0_ = n;
  { vec3 k = abs(n) / max(abs(n.x), max(abs(n.y), abs(n.z))); k *= k; n = normalize(sign(n) * k * k); } // a flat thing's coarse form is a little crumpled: facets that lie nearly alike shall choose their eyes alike, or the desk becomes a patchwork
#ifdef LIGHT
  if (vP.z < .045) { isFloor_ = true; // what main.js has sorted out as floor
#else
  if (uFloor > 0 && vP.z < .02 && vP.z > -.1 && n.z * n.z > .9) { isFloor_ = true;
#endif
    // star, ring, paving, borders: their bare stone out of the finished pictures (make/bare_floor.py), the shine live over it
    vec2 o = vP.xy - vec2(0., 77.6); vec3 stone = dot(o, o) < 213. ? stars(o, dist) : laid(uPlain, (vP.xy - uPlainAt.xy) * vec2(uPlainAt.z, -uPlainAt.w), dist); if (uGrain > 0. && dist < 5.) stone *= exp2((textureLod(uFine, vec3(vP.xy / 1.54, uGrain), log2(max(length(dX.xy), length(dY.xy)) * 420.)).b - .5) * .3 * smoothstep(5., 3., dist)); /* the stone's own grain, finer than any picture from above */
    float ax_ = abs(vP.x), pier_ = max(box_(vec2(ax_, vP.y), 5.49, 9.79, 17.26, 24.915), max(box_(vec2(ax_, vP.y), 5.49, 9.79, 31.085, 35.12), max(box_(vec2(ax_, vP.y), 5.49, 9.79, 41.385, 45.64), box_(vec2(ax_, vP.y), 5.49, 9.79, 52.06, 62.24)))); vec2 g_ = vP.xy - vec2(0., 33.45);
    if (dot(g_, g_) < .56) { vec3 fine_ = texture(uGrate, vec2(.5, .33333333) + vec2(g_.x, -g_.y / 1.5) / 1.5 * .15625).rgb; stone = map_(textureLod(uPlain, (vP.xy - uPlainAt.xy) * vec2(uPlainAt.z, -uPlainAt.w), 1.).rgb) / 1.3 * fine_.g * fine_.g * 14.; float low_ = pow(1. - abs(V.z), 4.); /* seen flat the bars close over the holes: from afar it is nearly as bright as the slabs, from above black lace */ vec3 b_ = brass_(stone * mix(2.6, 8., low_) + low_ * vec3(.024, .0165, .0085), V, dist, .28, mix(.4, .6, low_)); color = fin_(mix(b_, dot(b_, Y3) * vec3(1.24, .96, .69), .8 * low_)); return; } /* the brass grating */ if (dot(o, o) < 1.36) { vec3 fine_ = texture(uGrate, vec2(.25, .83333333) + o * vec2(.1, -.066666667)).rgb; stone = map_(textureLod(uStar,
#ifdef DAYLIGHT
      starAt_(o), 1.
#else
      (vP.xy - uStarAt.xy) * vec2(uStarAt.z, -uStarAt.w), 2.5
#endif
      ).rgb) / 1.3 * fine_.g * fine_.g * 2.4; /* make/heart.py */ color = fin_(brass_(stone * 1.3, V, dist, .24, .5)); return; } /* the star's brass heart */
    if (pier_ > 0.) { /* the border of grey slabs round a pier: .97 m long, set along its sides */ vec2 lo_ = vec2(5.49, vP.y < 28. ? 17.26 : vP.y < 38. ? 31.085 : vP.y < 48. ? 41.385 : 52.06), hi_ = vec2(9.79, vP.y < 28. ? 24.915 : vP.y < 38. ? 35.12 : vP.y < 48. ? 45.64 : 62.24), to_ = min(vec2(ax_, vP.y) - lo_, hi_ - vec2(ax_, vP.y)); bool along = to_.x < to_.y; float run = (along ? vP.y - lo_.y : ax_ - lo_.x) / .97, id_ = floor(run) + (along ? 31. : 7.) + floor(lo_.y) * 3. + sign(vP.x) * 50., jn = min(min(fract(run), 1. - fract(run)) * .97, abs(min(to_.x, to_.y) - .45)), dot3 = dist * 1.36 / uWhole.y / max(V.z, .08); jn = smoothstep(.0025 + dot3, .5 * dot3, jn) * min(1., .005 / dot3);
      float cl = mist(vP.xy * 3.1 + id_) * .6 + mist(vP.xy * 11. + id_ * 2.) * .4; /* the stone and its light are the drawing's own; joints and clouds are finer than its map */
      color = fin_(map_(stone) * mix(.90, 1.10, cl) * mix(.96, 1.04, dice(vec2(id_, 3.))) * (1. - .30 * jn) + .55 * (1. - .6 * jn) * shine_(V, dist, .34, vec2(0.))); return; }
    bool side_ = vP.y > 94.6 && vP.y < 130.4; float half_ = 1.;
#ifdef LIGHT
    if (side_) half_ = .5; /* veins, joints and grinding only in the finished picture */
#else
    if (side_) { /* the marble along the stalls: its own veins, a joint every 1.2 m, a duller polish */ vec2 w_ = vP.xy * .55 + .35 * vec2(mist(vP.xy * 1.3), mist(vP.yx * 1.1 + 5.)); float vein = pow(1. - abs(2. * mist(w_ * 2.7) - 1.), 9.), jy = abs(fract(vP.y / 1.2) - .5) * 1.2, dot2 = dist * 1.36 / uWhole.y / max(V.z, .08); stone *= mix(.90, 1.06, mist(vP.xy * 2.1 + floor(vP.y / 1.2) * 7.3)) * (1. - .22 * vein); half_ = .5; float jn = smoothstep(.003 + dot2, .5 * dot2, .6 - jy) * min(1., .006 / dot2); stone *= 1. - .35 * jn; half_ *= 1. - .6 * jn; }
#endif
    if (ax_ > 3.9 && ax_ < 5.75 && vP.y > 98. && vP.y < 126.) { /* under the desks of the stalls no light falls at all: whoever sits there sees dark boards, not a hole */ float dark_ = smoothstep(.022, .005, dot(map_(stone), Y3)); if (dark_ > 0.) { float plank = floor(vP.x / .16), vein = mist(vec2(vP.x * 60., vP.y * 3.) + plank * 7.), edge_ = smoothstep(.0, .035, min(fract(vP.x / .16), 1. - fract(vP.x / .16)));
      vec3 wood_ =
#ifdef DAYLIGHT
        vec3(.150, .118, .092);
#else
        vec3(.118, .070, .040);
#endif
      wood_ *= mix(.80, 1.12, vein) * mix(.88, 1.1, dice(vec2(plank, 5.))) * mix(.55, 1., edge_); vec3 c_ = fin_(map_(stone)).rgb; color = vec4(mix(c_, wood_, dark_) + grain(gl_FragCoord.xy) / 255., 1.); return; } }
    vec2 lean_ = .0011 * vec2(sin(vP.x * 1.3 + vP.y * .7), cos(vP.y * 1.1 - vP.x * .6)); float rough_ = side_ ? .35 : .31;
#ifdef LIGHT
    if (dot(o, o) < 213.) rough_ = .26;
#else
    if (dot(o, o) < 213.) { vec3 id_ = stars_(o), h_ = vec3(dice(id_.xy), dice(id_.xy + 17.3), dice(id_.xy + 41.7)); float dot4 = dist * 1.36 / uWhole.y / max(V.z, .04), w_ = 1. - smoothstep(.09, .34, dot4); lean_ = leans_(id_.xy) * (1. - smoothstep(.12, .42, dot4)) + w_ * waves_(vP.xy * mix(.45, 1., id_.z), h_) * mix(.5, 1., id_.z); rough_ = mix(.31, mix(.26, .22, id_.z) + .05 * (h_.x - .5), w_); }
#endif
    half_ *= mix(1., uFar, smoothstep(.17, .30, V.z)); // the drawing's gleams fall off toward the looker's feet
    color = fin_(map_(stone) + half_ * shine_(V, dist, rough_, lean_)); return; }
  float q[4], r[4], off[4], lead[4]; vec3 d[4]; for (int i = 0; i < 4; i++) { q[i] = 0.; r[i] = 0.; off[i] = lead[i] = 0.; if (uAt[i].w <= 0.) continue; vec3 a = vP - uAt[i].xyz, g = uEye - uAt[i].xyz; float l = length(a), c = max(abs(dot(n, a)) / l, .03); d[i] = uTurn[i] * a; lead[i] = uLead * smoothstep(1.3, .25, length(g)) * smoothstep(.2, .6, uAt[i].w); r[i] = uAt[i].w * c / (l * l) * (1. + 40. * lead[i]); q[i] = min(1. / c, 12.); off[i] = l / max(length(cross(g, a)) / l, 1e-4); }
  // Did this eye see the place? Our shapes and the drawing never agree to the hair along an outline. So it is not asked whether both are equally far, but how far the dot would be shifted for this looker if they are not: way across the look x |1 / depth - 1 / distance|. At the eye's own place that is nothing, and the drawing is right by itself. Up to half a dot of the picture an eye counts in full, up to three of them faintly
  ${[0, 1, 2, 3].map((i) => `if (r[${i}] > 0.) { float e_ = uUp[${i}] > 0. ? .0004 : .0007, t = smoothstep(.25, .9, texture(uD${i}, vec4(d[${i}], want(d[${i}] * (uLead > 0. ? 1. / (1. + e_ * off[${i}]) : 1.), q[${i}])))); if (t < .9 && uLead > 0.) t = max(t, .12 * smoothstep(.25, .9, texture(uD${i}, vec4(d[${i}], want(d[${i}] / (1. + .0021 * off[${i}]), q[${i}]))))); r[${i}] *= t * (uUp[${i}] > 0. ? 1. + 6. * side_(d[${i}], uFa[${i}], uFb[${i}]) : 1.); }`).join(' ')}
  { // varnish and polish gleam for whoever looks along them. Where only such an eye saw a place and one looks squarely at it now, a squarer eye that saw something hardly nearer there counts instead
    float top = 0., cb = 1., cl = abs(dot(n, V)); for (int i = 0; i < 4; i++) if (r[i] > top) { top = r[i]; cb = 1. / q[i]; } float g = top > 0. && cb < .45 ? smoothstep(.2, .5, cl - cb) * (1. - max(max(lead[0], lead[1]), max(lead[2], lead[3]))) : 0.;
    if (g > 0.) { float found = 0.; vec4 add = vec4(0.); ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0. && r[${i}] < top * .5 && 1. / q[${i}] > cb + .15) { float l = length(d[${i}]), k = texture(uD${i}, vec4(d[${i}], want(d[${i}] * (1. - min(1.2, .1 * l + .6) / l), 8.))); add[${i}] = g * k * uAt[${i}].w / (q[${i}] * l * l); found = max(found, k * uAt[${i}].w * smoothstep(.15, .3, 1. / q[${i}] - cb)); }`).join(' ')}
      for (int i = 0; i < 4; i++) { if (1. / q[i] < cb + .15) r[i] *= 1. - .97 * g * found; r[i] = max(r[i], add[i]); } } }
  if (max(max(r[0], r[1]), max(r[2], r[3])) < 1e-4 * .01) { // the narrow strip beside an edge, where the depth of what stands before it was grown: the picture just beside it, on the side from which this place's ground is seen, is drawn over it
    ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0.) { vec3 D = d[${i}], A = abs(D), u = normalize(cross(D, A.z < max(A.x, A.y) ? vec3(0., 0., 1.) : vec3(1., 0., 0.))) * max(A.x, max(A.y, A.z)), v = normalize(cross(D, u)) * length(u), S_ = vec3(0.); float W = 0.; for (int k = 0; k < 12; k++) { float t = float(k) * 2.618; vec3 o = D + (u * cos(t) + v * sin(t)) * (.004 + .0009 * float(k)); float p = texture(uD${i}, vec4(o, want(o, 10.))) / (1. + .25 * float(k)); S_ += o * p; W += p; } if (W > .02) { d[${i}] = S_ / W; r[${i}] = uAt[${i}].w * min(W, 1.) / dot(D, D); } }`).join(' ')} }
  if (max(max(r[0], r[1]), max(r[2], r[3])) < 1e-7) { // nobody by the strict measure: a coarse form strays, or has lost what lay thin before it; then whoever saw something not much nearer in that direction
    ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0.) { float l = length(d[${i}]); r[${i}] = uAt[${i}].w / (l * l) * texture(uD${i}, vec4(d[${i}], want(d[${i}] * (1. - min(.6, .010 * l + .03) / l), 8.))); }`).join(' ')} }
  float a1 = 0., a2 = 0., a3 = 0.; for (int i = 0; i < 4; i++) { float x = r[i]; if (x > a1) { a3 = a2; a2 = a1; a1 = x; } else if (x > a2) { a3 = a2; a2 = x; } else if (x > a3) a3 = x; }
  vec3 c = vec3(0.); float s = 0.; if (a1 > 1e-7) { float low = min(a3, a1 * .9); ${[0, 1, 2, 3].map((i) => `if (r[${i}] > low) { float w = r[${i}] - low; w *= w; w *= mix(rim(uD${i}, d[${i}], q[${i}]), 1., uLead * max(lead[${i}], smoothstep(4., 12., off[${i}] / length(d[${i}])))); c += pic${i}(d[${i}], grain_(vP - uAt[${i}].xyz, dX, dY)) * w; s += w; }`).join(' ')} c /= max(s, 1e-30); } // the two best, the change between them without a step
  else if (uShow == 1) c = vec3(1., 0., .8);
  else { vec3 m = vec3(0.); ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0.) { float w = uAt[${i}].w / dot(vP - uAt[${i}].xyz, vP - uAt[${i}].xyz); m += textureLod(uC${i}, d[${i}], 5. + uUp[${i}]).rgb * w; s += w; }`).join(' ')} c = m / max(s, 1e-6); /* the shape itself, as stone in the shade: turned toward the lit nave it is paler, below ledges darker, with the marble's own clouds */ vec3 N_ = normalize(n0_ + 1.4 * n); if (dot(N_, V) < 0.) N_ = -N_; vec3 to_ = normalize(vec3(-vP.x * .16, .25, 1.4 - vP.z * .10)); float lit_ = .46 + .14 * max(dot(N_, to_), 0.) - .05 * max(-N_.z, 0.), cloud_ = mist(vP.xy * 1.7 + vP.z * 2.3) * .6 + mist(vP.yz * 4.1 + vP.x * 3.) * .4; c = mix(c, vec3(dot(c, Y3)) * vec3(1.02, .99, .90), .75) * lit_ * mix(.90, 1.06, cloud_);
    vec3 E_ = vec3(0.), G_ = vec3(0.); float eW = 0., gW = 0., all_ = 1e-9; /* a small hole (something hung before it, a slit): the seen dots round it that lie on the same surface close it, up to some 25 dots wide; a large one stays in the shade */ ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > .3) { vec3 D = d[${i}], A = abs(D), u = normalize(cross(D, A.z < max(A.x, A.y) ? vec3(0., 0., 1.) : vec3(1., 0., 0.))) * max(A.x, max(A.y, A.z)), v = normalize(cross(D, u)) * length(u); for (int k = 0; k < 18; k++) { float t = float(k) * 2.39996, far_ = .010 * sqrt(float(k) + 1.5); vec3 o = D + (u * cos(t) + v * sin(t)) * far_ * 1.25; float p = texture(uD${i}, vec4(o, want(o * .93, 6.))) * (1. - texture(uD${i}, vec4(o, want(o * 1.12, 0.)))) * exp(-far_ * 45.); E_ += textureLod(uC${i}, o, 2. + uUp[${i}]).rgb * p; eW += p; } }`).join(' ')}
    if (eW < .08) { ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > .3) { vec3 D = d[${i}], A = abs(D), u = normalize(cross(D, A.z < max(A.x, A.y) ? vec3(0., 0., 1.) : vec3(1., 0., 0.))) * max(A.x, max(A.y, A.z)), v = normalize(cross(D, u)) * length(u); for (int k = 0; k < 8; k++) { float t = float(k) * 2.39996; vec3 o = D + (u * cos(t) + v * sin(t)) * .032 * sqrt(float(k) * 1.8 + 1.5); float p = texture(uD${i}, vec4(o, want(o * .84, 6.))) * (1. - texture(uD${i}, vec4(o, want(o * 1.2, 0.)))) * uAt[${i}].w / dot(D, D); all_ += uAt[${i}].w / dot(D, D); G_ += textureLod(uC${i}, o, 3.5 + uUp[${i}]).rgb * p; gW += p; } }`).join(' ')} }
    if (gW > 0.) c = mix(c, G_ / gW * .9, smoothstep(.02, .14, gW / all_)); /* wider round about, whatever is nearest to the same surface: a place that nobody saw takes its neighbours' colour, never black */ if (eW > .002) c = mix(c, E_ / eW, smoothstep(.002, .08, eW));
    vec3 H_ = vec3(0.); float hW = 0.; /* a tear in the shape: one looks through it at something that lies hidden behind what the eyes did see. So one goes back along the look to where an eye sees the way free, and if its surface lies right behind that place, that is what is missing here. Where one only leaves the shadow of a pier there is none right behind, and nothing is taken */
    ${[0, 1, 2, 3].map((i) => `if (uAt[${i}].w > 0.) { float o0 = 0., o1 = -1., o = .07; for (int k = 0; k < 13; k++) { if (o > dist * .9) break; vec3 D = uTurn[${i}] * (vP + V * o - uAt[${i}].xyz); if (texture(uD${i}, vec4(D, want(D, 2.))) > .5) { o1 = o; break; } o0 = o; o *= 1.7; } if (o1 > 0.) { for (int k = 0; k < 8; k++) { float m_ = (o0 + o1) * .5; vec3 D = uTurn[${i}] * (vP + V * m_ - uAt[${i}].xyz); if (texture(uD${i}, vec4(D, want(D, 2.))) > .5) o1 = m_; else o0 = m_; } vec3 D = uTurn[${i}] * (vP + V * o1 - uAt[${i}].xyz); float l = length(D), p = (1. - texture(uD${i}, vec4(D, want(D * (1. + (.12 + .012 * l) / l), 0.)))) * uAt[${i}].w / (l * l); H_ += pic${i}(D, grain_(vP + V * o1 - uAt[${i}].xyz, dX, dY)) * p; hW += p; } }`).join(' ')}
    if (hW > 1e-5) c = H_ / hW; } // but no brighter than what the eyes saw round about: none sees it: the shape in today's baked light
  if (uGrain > 0. && dist < 13. && dot(c, c) > 1e-6) { // the picture is coarser than the thing: the high part of the thing's own picture and of its hollows (each divided by its own blurred self) lies over it; light and colour stay the picture's
    float g = 0.;
    if (dist < 5. && vH.x > 0.) { float f = 0.; vec3 a = abs(n); { vec2 p = a.z > .7 ? vP.xy : a.x > a.y ? vP.yz : vP.xz, px = a.z > .7 ? dX.xy : a.x > a.y ? dX.yz : dX.xz, py = a.z > .7 ? dY.xy : a.x > a.y ? dY.yz : dY.xz; f = (textureGrad(uFine, vec3(p / 1.54, uGrain), px / 1.54 * .7, py / 1.54 * .7).b - .5) * 1.1; } g += f * 1.4 * smoothstep(5., 2.5, dist); }
    c *= exp2(clamp(g, -1.4, 1.) * ${DETAIL}); } // the picture is as the screen shows it, so the light's part is about halved
#ifndef DAYLIGHT
  if (vP.z > .02 && vP.z < 3.4) { float y_ = dot(c, Y3); if (y_ > .54) { float to_ = .54 + .20 * (1. - exp(-(y_ - .54) / .20)), k_ = smoothstep(3.4, 2.2, vP.z) * smoothstep(.25, .45, c.b / max(c.r, 1e-3)); vec3 warm_ = vec3(1.215, .975, .645) * to_; /* the burnt cream has lost its hue: warm stone by candles */ c = mix(c, mix(c * to_ / y_, warm_ * mix(1., dot(c, Y3) / y_, .5), smoothstep(.60, .84, y_)), k_); } } /* the wall behind a tray full of candles: stone stays darker than the flame before it, so both can be read */
#endif
  if (uShow == 2) c = vec3(r[0], r[1], r[2]) / max(a1, 1e-7) * .7; color = vec4(c + grain(gl_FragCoord.xy) / 255., 1.); }
void main() { paint_();
#ifdef DAYLIGHT
  if (uHdr > .5 && uClip > -1e8) color.rgb = min(unshown_(color.rgb), 60.);
#endif
  if (isFloor_ && uEyeFloor.y > 0.) { vec3 x = dFdx(vP), y = dFdy(vP), c = color.rgb; int i = int(uEyeFloor.x); ${[0, 1, 2, 3].map((i) => `if (i == ${i}) { vec3 a = vP - uAt[${i}].xyz; c = pic${i}(uTurn[${i}] * a, grain_(a, x, y)); }`).join(' ')} float s = 1.; for (int k = 0; k < 8; k++) if (uFeet[k].w > 0.) { vec2 q = (vP.xy - uFeet[k].xy) / uFeet[k].z; s *= 1. - uFeet[k].w * exp(-2.2 * dot(q, q)); } /* what stands free is not in the drawing: its soft shadow */ color.rgb = mix(color.rgb, c * s + grain(gl_FragCoord.xy) / 255., uEyeFloor.y); } }`; // alpha is only kept in the mirrored pass, where the flames alone write it
// ---- FOR WEAK PHONES, while one moves (?light=1, or chosen by the page itself when pictures come late at the least size; LIGHT in main.js). The big program costs a Mali-G57 some 90 thousandths of a second a picture at 540 x 1018: half of that the search for places nobody saw. Here three small ones: walls, their mirror, the floor. The finished picture at rest stays the big one
// the walls: two eyes, chosen once a picture, one reading of the depth each. No discard, so that a phone's chip can throw away hidden dots by itself
export const LIGHT_WALL = (mirror, day) => `${HEAD}${mirror ? '#define MIRROR\n' : ''}${day ? '#define DAYLIGHT\n' : ''}
precision mediump samplerCube; precision highp samplerCubeShadow; in vec3 vP; uniform samplerCube uC0, uC1, uC2, uC3; uniform samplerCubeShadow uD0, uD1, uD2, uD3; uniform vec4 uTwo[4]; uniform mat3 uTurn[4]; uniform vec3 uEye; uniform float uClip, uSoft, uShade; uniform int uBack, uShow; out vec4 color;
float want(vec3 d, float slope) { vec3 a = abs(d); return 1.0013480 - .35047179 / (max(a.x, max(a.y, a.z)) * (1. - .0035 - .0045 * slope) - .012); }
#ifdef DAYLIGHT
uniform float uHdr; const vec3 YD = vec3(.2126, .7152, .0722);
${UNSHOWN.includes('uOpen') ? 'uniform float uOpen, uLid;' : ''}
${UNSHOWN}
#endif
void main() {
#ifdef MIRROR
  if (vP.z < uClip) discard;
#endif
  highp vec3 a0 = vP - uTwo[0].xyz, a1 = vP - uTwo[1].xyz, d0 = uTurn[0] * a0, d1 = uTurn[1] * a1, n = normalize(cross(dFdx(vP), dFdy(vP))); float l0 = 1. / dot(a0, a0), l1 = 1. / dot(a1, a1); mediump vec3 c;
  mediump vec3 p0 = texture(uC0, d0, uSoft).rgb, p1 = texture(uC1, d1, uSoft).rgb;
  if (uBack > 0) c = (textureLod(uC0, d0, 2.5).rgb + textureLod(uC1, d1, 2.5).rgb * uTwo[1].w) / (1. + uTwo[1].w); // the sheet behind everything: softly, nobody saw this place itself
  else { float c0 = max(abs(dot(n, a0)) * sqrt(l0), .03), c1 = max(abs(dot(n, a1)) * sqrt(l1), .03), r0 = uTwo[0].w * c0 * l0 * smoothstep(.25, .9, texture(uD0, vec4(d0, want(d0, min(1. / c0, 12.))))), r1 = uTwo[1].w * c1 * l1 * smoothstep(.25, .9, texture(uD1, vec4(d1, want(d1, min(1. / c1, 12.))))); r0 *= r0; r1 *= r1; float s = r0 + r1;
    if (s > 1e-12) c = (p0 * r0 + p1 * r1) / s; else { highp vec3 a2 = vP - uTwo[2].xyz, a3 = vP - uTwo[3].xyz, d2 = uTurn[2] * a2, d3 = uTurn[3] * a3; float l2 = 1. / dot(a2, a2), l3 = 1. / dot(a3, a3), c2 = max(abs(dot(n, a2)) * sqrt(l2), .03), c3 = max(abs(dot(n, a3)) * sqrt(l3), .03); // only here the other two eyes are asked as well
      r0 = uTwo[2].w <= 0. ? 0. : uTwo[2].w * c2 * l2 * smoothstep(.25, .9, texture(uD2, vec4(d2, want(d2, min(1. / c2, 12.))))); r1 = uTwo[3].w <= 0. ? 0. : uTwo[3].w * c3 * l3 * smoothstep(.25, .9, texture(uD3, vec4(d3, want(d3, min(1. / c3, 12.))))); s = r0 + r1;
      if (s > 1e-12) c = (textureLod(uC2, d2, .8).rgb * r0 + textureLod(uC3, d3, .8).rgb * r1) / s; else { // nobody saw it: the shape itself as stone in the shade, as in COVER_F, out of the eyes' picture in that direction, very soft. The two share by nearness alone
      r0 = uTwo[0].w * l0; r1 = uTwo[1].w * l1; c = ((textureLod(uC0, d0, 5.).rgb + textureLod(uC0, d0, 8.).rgb) * r0 + (textureLod(uC1, d1, 5.).rgb + textureLod(uC1, d1, 8.).rgb) * r1) / (r0 + r1) * .84; vec3 N_ = dot(n, uEye - vP) < 0. ? -n : n, to_ = normalize(vec3(-vP.x * .16, .25, 1.4 - vP.z * .10));
      c = mix(c, vec3(dot(c, vec3(.2126, .7152, .0722))) * vec3(1.06, .99, .84), .75) * (.46 + .14 * max(dot(N_, to_), 0.) - .05 * max(-N_.z, 0.)) * uShade; if (uShow == 1) c = vec3(1., 0., .8); } } } 
#ifndef DAYLIGHT
  if (vP.z > .02 && vP.z < 3.4) { float y_ = dot(c, vec3(.2126, .7152, .0722)); if (y_ > .54) { float to_ = .54 + .20 * (1. - exp(-(y_ - .54) / .20)), k_ = smoothstep(3.4, 2.2, vP.z) * smoothstep(.25, .45, c.b / max(c.r, 1e-3)); c = mix(c, mix(c * to_ / y_, vec3(1.215, .975, .645) * to_, smoothstep(.60, .84, y_)), k_); } } // as in COVER_F
#endif
#if defined(DAYLIGHT) && defined(MIRROR)
  if (uHdr > .5) c = min(unshown_(c), 60.);
#endif
  color = vec4(c, 1.); }`;
// the floor: COVER_F's own, cut short under LIGHT, and without its walls
export const LIGHT_FLOOR = (() => { const cut = (s, a, b, t) => { const i = s.indexOf(a), j = s.indexOf(b); if (i < 0 || j < i) throw new Error('LIGHT_FLOOR ' + a); return s.slice(0, i) + t + s.slice(j); }; let s = COVER_F.replace('#version 300 es', '#version 300 es\n#define LIGHT'); s = cut(s, '  float q[4], r[4], off[4], lead[4];', 'void main() { paint_();', '  color = vec4(vec3(.10), 1.); }\n'); const e = s.indexOf('  if (isFloor_ && uEyeFloor.y > 0.)'); if (e < 0) throw new Error('LIGHT_FLOOR end'); return s.slice(0, e) + '}'; })();
export const COVER_SHORT = (() => { const a = COVER_F.indexOf('    vec3 E_ = vec3(0.), G_ = vec3(0.);'), z = '    if (hW > 1e-5) c = H_ / hW; }', b = COVER_F.indexOf(z); if (a < 0 || b < a) throw new Error('COVER_SHORT'); return COVER_F.slice(0, a) + '    }' + COVER_F.slice(b + z.length); })(); // COVER_F without the search round about for places nobody saw: only for the phone's own test
// ---- the free-standing things (render/windsor, pauls_things/live; make/things.py): trays, stands, chandeliers, lectern with their own pictures and the light of their own flames baked in. Worked out in the thing's own axes
export const DAYED = (s) => s.replace('#version 300 es', '#version 300 es\n#define DAYLIGHT');
export const THING_V = `${HEAD}
layout(location = 0) in vec4 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec3 aT; layout(location = 3) in vec2 aU; layout(location = 4) in vec4 aPlace; layout(location = 5) in vec2 aMore; uniform mat4 uVP; uniform vec3 uLo, uHi, uEye; out vec3 vP, vN, vT, vV; out vec2 vU; flat out vec4 vS; // vS: the turn's cosine and sine, the tangent's side, how much church there is
void main() { vec3 p = mix(uLo, uHi, aP.xyz); float c = cos(aPlace.w), s = sin(aPlace.w); vP = p; vN = aN; vT = aT; vU = aU; vS = vec4(c, s, aP.w > .5 ? -1. : 1., aMore.y); vec3 e = (uEye - aPlace.xyz) / aMore.x; vV = vec3(c * e.x + s * e.y, -s * e.x + c * e.y, e.z) - p; p *= aMore.x; gl_Position = uVP * vec4(vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z) + aPlace.xyz, 1.); }`;
export const THING_F = `${HEAD}
in vec3 vP, vN, vT, vV; in vec2 vU; flat in vec4 vS; out vec4 color; uniform sampler2D uColour, uRelief, uLight, uStuff; uniform samplerCube uAround; uniform float uEv, uFlick, uChurch, uSharp, uFade, uLamps; uniform int uFlames; uniform vec4 uFlame[40];
const vec3 FIRE = vec3(1., .58, .235);
float lux(float g) { float e = .5 * (exp2(13. * g) - 1.); return e / pow(1. + e / 16., .74); } // held back close to the flames, as an eye does
vec3 round_(vec3 n, float rough) { n = vec3(vS.x * n.x - vS.y * n.y, vS.y * n.x + vS.x * n.y, n.z); vec3 e = textureLod(uAround, n, rough > .95 ? 6.5 : rough * 5.).rgb; return e * e * 1.1 + vec3(.020, .015, .010); }
vec3 film(vec3 c) { c *= uEv; float y = dot(c, vec3(.2126, .7152, .0722)); c = mix(c, vec3(y), .35 * smoothstep(.8, 4., y)); c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
void main() {
  if (uFade != 0.) { float h = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); if (uFade > 0. ? h >= uFade : h < -uFade) discard; }
  vec2 x = dFdx(vU) * uSharp, y = dFdy(vU) * uSharp; vec3 N = normalize(vN), T = normalize(vT - N * dot(N, vT)), B = cross(N, T) * vS.z, m = textureGrad(uRelief, vU, x, y).xyz * 2. - 1.; N = normalize(T * m.x + B * m.y + N * m.z);
  vec3 V = normalize(vV), alb = pow(textureGrad(uColour, vU, x, y).rgb, vec3(2.2)), st = textureGrad(uStuff, vU, x, y).rgb; vec2 li = textureGrad(uLight, vU, x, y).rg; if (dot(N, V) < 0.) N = normalize(N - 1.02 * dot(N, V) * V);
  float church = uChurch * vS.w, rough = clamp(st.g, .08, 1.), metal = st.b, own = lux(li.g) * uFlick * uLamps; vec3 f0 = mix(vec3(.04), alb, metal), R = reflect(-V, N), c = alb * (1. - metal) * (FIRE * own + round_(N, 1.) * 3.1 * church * li.r) / 3.14159;
  c += (f0 + (1. - f0) * pow(1. - max(dot(N, V), 0.), 5.) * (1. - rough)) * round_(R, rough) * church * mix(li.r, 1., .15);
  if (uFlames > 0) { vec3 s = vec3(0.); float a = max(rough * rough, .03), a2 = a * a; for (int i = 0; i < uFlames; i++) { vec3 l = uFlame[i].xyz - vP; float d2 = dot(l, l) + 1e-4; l *= inversesqrt(d2); float nl = dot(N, l); if (nl <= 0.) continue; vec3 h = normalize(l + V); float nh = max(dot(N, h), 0.), w = a2 + min(.0004 / d2, .2), q = nh * nh * (w - 1.) + 1.; s += (f0 + (1. - f0) * pow(1. - max(dot(h, V), 0.), 5.)) * uFlame[i].w * nl / d2 * a2 / (3.14159 * q * q) * .25 / max(mix(max(dot(N, V), 0.), 1., a * .5) * mix(nl, 1., a * .5), .02); } c += s * FIRE * uFlick * uLamps * smoothstep(.0, .25, li.g + li.r * .15); }
  c += alb * metal * FIRE * own * .10 + vec3(1., .44, .12) * (st.r * st.r * 66. + st.r * 9.) * uFlick * alb; color = vec4(film(c), 1.); }`;
// ---- everything free-standing in one set (render/windsor's live/things.bin, make/live.py): its shader is pack.html's, with the page's cube for the church round about. Points carry metal, openness and the light of the thing's own flames
export const LIVE_V = `${HEAD}
layout(location = 0) in uvec4 aP; layout(location = 1) in vec4 aN; layout(location = 2) in vec4 aT; layout(location = 3) in vec2 aU; layout(location = 4) in mat4x3 aM; uniform mat4 uVP; uniform vec3 uLo, uHi, uEye; layout(location = 8) in float aProbe; uniform float uNearer; out vec3 vP, vN, vL; out vec4 vT; out vec2 vU; flat out int vProbe;
void main() { vProbe = int(aProbe + .5); vP = aM * vec4(mix(uLo, uHi, vec3(aP.xyz) / 65535.), 1.); mat3 R = mat3(aM[0], aM[1], aM[2]); vN = R * aN.xyz; vT = vec4(R * aT.xyz, (aP.w >= 32768u ? -1. : 1.) * sign(determinant(R))); vU = aU; vL = vec3(aN.w, aT.w, float(aP.w & 255u) / 255.); gl_Position = uVP * vec4(mix(vP, uEye, uNearer), 1.); /* ironwork a hundredth nearer along the look: see RAIL_V */ }`;
export const LIVE_F = `${HEAD}
${DAY}
uniform sampler2D uProbes; uniform int uDay; uniform float uHdr; flat in int vProbe;
in vec3 vP, vN, vL; in vec4 vT; in vec2 vU; out vec4 color; uniform sampler2D uColour, uRelief; uniform samplerCube uAround; uniform vec3 uEye; uniform float uEv, uFlick, uChurch, uSharp, uFade, uGold, uFoot; uniform int uFlames, uWax; uniform vec4 uFlame[40];
const vec3 FIRE = vec3(1., .58, .235);
float lux(float g) { float e = .5 * (exp2(13. * g) - 1.); return e / pow(1. + e / 16., .74); }
vec3 round_(vec3 n, float rough) { vec3 e = textureLod(uAround, n, rough > .95 ? 6.5 : rough * 5.).rgb; return e * e * 1.1 + vec3(.020, .015, .010); }
vec3 film(vec3 c) { c *= uEv; float y = dot(c, vec3(.2126, .7152, .0722)); c = mix(c, vec3(y), .35 * smoothstep(.8, 4., y)); c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
void main() {
  if (uFade != 0.) { float h = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); if (uFade > 0. ? h >= uFade : h < -uFade) discard; }
  vec3 V = normalize(uEye - vP), N = normalize(vN); if (dot(N, V) < 0.) N = -N; /* leaves are single sheets: turned by the smooth normal's side, before the picture's */ vec2 x = dFdx(vU) * uSharp, y = dFdy(vU) * uSharp; vec3 T = normalize(vT.xyz - N * dot(N, vT.xyz)), B = cross(N, T) * vT.w, m = textureGrad(uRelief, vU, x, y).xyz; vec2 q = m.xy * 2. - 1.; N = normalize(T * q.x + B * q.y + N * sqrt(max(1. - dot(q, q), .05))); if (dot(N, V) < 0.) N = normalize(N - 1.02 * dot(N, V) * V);
  vec3 alb = pow(textureGrad(uColour, vU, x, y).rgb, vec3(2.2)), R = reflect(-V, N); float rough = clamp(m.z, .08, 1.), metal = vL.z, glow = uWax == 0 || uWax == 4 ? vL.y : uWax == 2 ? .34 : metal < .02 ? max(vL.y, uWax == 3 ? .46 : .50) : uWax == 3 ? vL.y : .42, own = lux(glow) * uFlick; /* uWax: small candles, one stick each: 1 burns, the wax lit right through; 2 does not burn; 3 a thick one on a gilt stick with a dark foot, 4 the altar's cross */ float gilt = smoothstep(.5, .8, metal); if (uWax == 3) { gilt = smoothstep(.25, .5, metal); alb = mix(alb, max(alb, vec3(.42, .29, .11)), gilt); metal = max(metal, gilt * .86); } /* the altar's tall sticks are of the rail's kind: gilt shafts */ vec3 f0 = mix(vec3(.04), mix(alb, alb * mix(vec3(1.), alb / max(alb.r, .01), .45), gilt), metal), c = alb * (1. - metal) * (FIRE * own + round_(N, 1.) * 3.1 * uChurch * vL.x) / 3.14159;
  c += (f0 + (1. - f0) * pow(1. - max(dot(N, V), 0.), 5.) * (1. - rough)) * round_(R, rough) * uChurch * mix(vL.x, 1., .15) * mix(1., uGold, gilt) * (uWax > 2 ? mix(.22, 1., smoothstep(.25, 1.05, vP.z - uFoot + (uWax == 4 ? 9. : 0.))) : 1.); /* the feet stand in the dark */ if (uWax == 4) c += alb * vec3(1., .72, .30) * 3. * (.45 + .55 * max(dot(N, V), 0.)); /* the altar's cross in the light of its candles */
  if (uFlames > 0) { vec3 s = vec3(0.); float a = max(rough * rough, .03), a2 = a * a; for (int i = 0; i < uFlames; i++) { vec3 l = uFlame[i].xyz - vP; float d2 = dot(l, l) + 1e-4; l *= inversesqrt(d2); float nl = dot(N, l); if (nl <= 0.) continue; vec3 h = normalize(l + V); float nh = max(dot(N, h), 0.), w = a2 + min(.0004 / d2, .2), k = nh * nh * (w - 1.) + 1.; s += (f0 + (1. - f0) * pow(1. - max(dot(h, V), 0.), 5.)) * uFlame[i].w * nl / d2 * a2 / (3.14159 * k * k) * .25 / max(mix(max(dot(N, V), 0.), 1., a * .5) * mix(nl, 1., a * .5), .02); } c += s * FIRE * uFlick * smoothstep(0., .25, vL.y + vL.x * .15); }
  if (uWax == 0 && metal > .12 && metal < .5) c += vec3(1., .62, .30) * (.05 + .22 * pow(1. - max(dot(N, V), 0.), 2.) + .5 * smoothstep(.08, .4, vL.y)); /* iron before a light wall: a little edge of its own candles' light */ c += alb * metal * FIRE * own * (uWax > 0 && uWax < 3 ? .30 * (.35 + pow(max(dot(N, V), 0.), 3.)) : .10); if (metal < .02) c += vec3(1., .44, .12) * alb * 60. * uFlick * smoothstep(.60, .72, glow); /* wax in the last two centimetres under its flame */
  if (uDay > 0) { // c holds the candles alone (uChurch is 0). 1: this place's own light; 2: white light from everywhere, for the pictures of the rails
    vec3 l0 = vec3(1.), sun = vec3(0.); if (uDay == 1) { ivec3 k = ivec3(N.x < 0. ? 1 : 0, N.y < 0. ? 3 : 2, N.z < 0. ? 5 : 4); vec3 n2 = N * N; l0 = n2.x * texelFetch(uProbes, ivec2(k.x, vProbe), 0).rgb + n2.y * texelFetch(uProbes, ivec2(k.y, vProbe), 0).rgb + n2.z * texelFetch(uProbes, ivec2(k.z, vProbe), 0).rgb;
      float foot = texelFetch(uProbes, ivec2(0, vProbe), 0).a, top = texelFetch(uProbes, ivec2(1, vProbe), 0).a, h = clamp((vP.z - foot) / max(top - foot, .01), 0., 1.) * 3.; vec4 s = texelFetch(uProbes, ivec2(7, vProbe), 0); sun = texelFetch(uProbes, ivec2(6, vProbe), 0).rgb * (h < 1. ? mix(s.x, s.y, h) : h < 2. ? mix(s.y, s.z, h - 1.) : mix(s.z, s.w, h - 2.)); }
    float ao = mix(.35, 1., vL.x), nv = max(dot(N, V), 0.); vec3 F = f0 + (1. - f0) * pow(1. - nv, 5.) * (1. - rough), day = alb * (1. - metal) * l0 * ao, e = vec3(.6); if (uDay == 1) { e = textureLod(uAround, R, rough * 5.).rgb; e = mix(pow(e, vec3(2.2)) / uOpen, l0, .35 + .5 * rough); }
    vec3 q = alb * (1. - metal) * sun * max(dot(N, uToward), 0.); float hl = max(dot(N, normalize(uToward + V)), 0.), a = max(rough * rough, .05), a2 = a * a, d = hl * hl * (a2 - 1.) + 1.; q += F * sun * max(dot(N, uToward), 0.) * min(a2 / (4. * d * d), 6.);
    c = uOpen * (day + F * e * ao + held(q)) + c * uEv; color = vec4(uDay == 2 ? sqrt(clamp(day + F * e * ao, 0., 1.)) : dayFilm(c), 1.); if (uHdr > .5) color.rgb = pow(color.rgb, vec3(2.2)); return; }
  color = vec4(film(c), 1.); }`;

// a rail from far: its own picture on one flat piece (railsFirst in main.js)
export const RAIL_V = `${HEAD}
layout(location = 0) in vec2 aQ; layout(location = 4) in mat4x3 aM; layout(location = 8) in float aMuch; layout(location = 9) in float aProbe; uniform mat4 uVP; uniform vec4 uBox; uniform vec3 uEye; uniform float uY, uNear_; out vec2 vQ; out vec3 vP, vN; out float vMuch; flat out int vProbe;
void main() { vProbe = int(aProbe + .5); vQ = aQ; vMuch = aMuch; vP = aM * vec4(mix(uBox.x, uBox.y, aQ.x), uY, mix(uBox.z, uBox.w, aQ.y), 1.); vN = aM[1]; vec3 w = uEye - vP; gl_Position = uVP * vec4(vP + w * (uNear_ / max(length(w), 1.)), 1.); } // drawn nearer along the look, at the same place of the picture: the walls' coarse forms stray by centimetres and would hide it`;
export const RAIL_F = `${HEAD}
${DAY}
uniform sampler2D uProbes; uniform int uDay; flat in int vProbe;
in vec2 vQ; in vec3 vP, vN; in float vMuch; uniform sampler2D uPic; uniform vec3 uEye; out vec4 color;
void main() { vec4 c = texture(uPic, vQ); if (c.a < .003) discard; vec3 V = uEye - vP; float slant = abs(dot(normalize(vN.xy), normalize(V.xy))), a = min(1., c.a / max(slant, .35)); /* seen aslant the bars stand closer, but are as thick as before */
  if (uDay > 0) { vec3 w = c.rgb / c.a, n = normalize(vec3(V.xy, .25 * length(V.xy))); ivec2 k = ivec2(n.x < 0. ? 1 : 0, n.y < 0. ? 3 : 2); vec3 n2 = n * n, l = n2.x * texelFetch(uProbes, ivec2(k.x, vProbe), 0).rgb + n2.y * texelFetch(uProbes, ivec2(k.y, vProbe), 0).rgb + n2.z * texelFetch(uProbes, ivec2(4, vProbe), 0).rgb; vec4 s = texelFetch(uProbes, ivec2(7, vProbe), 0); vec3 sun = texelFetch(uProbes, ivec2(6, vProbe), 0).rgb * dot(s, vec4(.25)) * max(dot(n, uToward), 0.); color = vec4(dayFilm(uOpen * w * w * (l + held(w * w * sun) / max(w * w, vec3(.02)))) * a, a) * vMuch; return; }
  color = vec4(c.rgb * a / c.a, a) * vMuch; }`;

// the print on the open books of the stalls: ink laid over the finished picture (multiplied), faint, gone beyond 7 m
export const PAGE_V = `${HEAD}
layout(location = 0) in vec3 aP; layout(location = 1) in vec2 aU; uniform mat4 uVP; uniform vec3 uEye; out vec3 vP; out vec2 vU; void main() { vP = aP; vU = aU; gl_Position = uVP * vec4(aP + normalize(uEye - aP) * .035 /* the closed shape's page lies up to a finger higher */, 1.); }`;
export const PAGE_F = `${HEAD}
in vec3 vP; in vec2 vU; uniform sampler2D uPages; uniform vec3 uEye; out vec4 color; void main() { color = vec4(mix(vec3(1.), texture(uPages, vU, -.4).rgb, .80 * smoothstep(7., 4., distance(vP, uEye))), 1.); }`;

// behind everything: the nearest eye's own picture, blurred, in the walker's direction. Where the closed shapes have a hole there is stone round about, never black
export const BACK_V = `${HEAD}
layout(location = 0) in vec2 aQ; out vec2 vQ; void main() { vQ = aQ; gl_Position = vec4(aQ, .99999, 1.); }`;
export const BACK_F = `${HEAD}
precision highp samplerCube;
${UNSHOWN}
in vec2 vQ; uniform samplerCube uC; uniform vec3 uX, uY, uZ, uOff; uniform mat3 uTurn_; uniform float uPart, uHdr; out vec4 color; void main() { color = vec4(textureLod(uC, uTurn_ * (normalize(uZ + uX * vQ.x + uY * vQ.y) * 14. + uOff), 3.5).rgb, uPart); if (uHdr > .5) color.rgb = min(unshown_(color.rgb), 60.); }`;
