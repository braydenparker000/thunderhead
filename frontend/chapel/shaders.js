// @ts-check
// The chapel's shaders (GLSL ES 3.00). The room and the still at the end of each move share LIVING: the
// path-traced picture brightened or dimmed per light group, stars twinkling in the windows, faint moving grain.
//
// The picture D is already display colour (Blender's AgX). The bake stored, per pixel, each group's share of
// the light (a, b, c maps) and S = dD / d ln L, how the displayed colour moves per unit of log exposure (t
// map, as S / 0.5). With each group's gain g_k (1 = as rendered) the light is L' = L (1 + sum share_k (g_k - 1)),
// so D' = D + S ln(1 + sum share_k (g_k - 1)): exact for small changes, and the flicker is small.
// The c map's third channel is nearness, 0.5 m / depth along the camera's axis, for the depth test that
// hides flames and dust behind things.

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

/** Noise, the composite and the grain, shared by the room's and the still's fragment shaders. */
export const LIVING = `
uniform vec3 uGA;        // gain - 1: horos, north_l, north_r
uniform vec3 uGB;        // organ, sill, south
uniform vec2 uGC;        // desk, sky
uniform vec3 uSkyTint;   // real-time moon / twilight colour tint applied to the sky group (0 = neutral)
uniform float uTime;     // seconds, wrapped
uniform float uTwinkle;  // star twinkle strength
uniform float uGrain;    // grain strength (display units)
uniform float uFrame;    // frame count, wrapped, for the grain
uniform vec2 uTexel;     // the picture's size in pixels

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = x - i;
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x);
  float b = mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x);
  float c = mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x);
  float d = mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z) * 2.0 - 1.0;
}

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// The living picture at picture coordinate ti and map coordinate tm.
vec3 living(sampler2D img, sampler2D ma, sampler2D mb, sampler2D mc, sampler2D mt, vec2 ti, vec2 tm) {
  vec3 d = texture(img, ti).rgb;
  vec3 a = texture(ma, tm).rgb;
  vec3 b = texture(mb, tm).rgb;
  vec3 c = texture(mc, tm).rgb;
  vec3 s = texture(mt, tm).rgb * 0.5;
  float x = dot(a, uGA) + dot(b, uGB) + dot(c.rg, uGC);
  d += s * log(max(1.0 + x, 0.05));
  if (c.g > 0.05) {
    d = max(d + uSkyTint * c.g * (0.28 + 0.72 * dot(d, LUMA)), vec3(0.0));
  }
  // Stars: strictly far sky pixels (nearness c.b < 0.08 => depth > 6.2 m) so moonlit mullions never shimmer.
  if (uTwinkle > 0.0 && c.g > 0.78 && c.b < 0.08) {
    float lum = dot(d, LUMA);
    float star = smoothstep(0.78, 0.94, c.g) * smoothstep(0.25, 0.62, lum) * (1.0 - smoothstep(0.05, 0.08, c.b));
    float tw = noise3(vec3(ti * uTexel / 2.5, uTime * 2.3)) + 0.5 * noise3(vec3(ti * uTexel / 1.5 + 17.0, uTime * 5.1));
    d *= 1.0 + uTwinkle * star * tw;
  }
  return d;
}

// Faint film grain: triangular noise per screen pixel, new each frame, a little stronger in the shadows.
vec3 grain(vec3 d) {
  if (uGrain <= 0.0) return d;
  vec2 p = gl_FragCoord.xy + vec2(37.0, 17.0) * uFrame;
  float n = hash12(p) + hash12(p + 71.37) - 1.0;
  float lum = dot(d, LUMA);
  return d + n * uGrain * (0.6 + 0.4 * (1.0 - lum));
}
`;

/** The room: six faces of the cube around the eye, each a 65 x 65 depth mesh so the view can move a few
 * centimetres and the near things shift against the far (parallax). */
export const ROOM_VERT = `${HEADER}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const ROOM_FRAG = `${HEADER}
${LIVING}
in vec2 vUv;                       // across the 90-degree face, 0..1, v down
uniform sampler2D uImg;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform sampler2D uT;
uniform vec2 uCrop;                // picture: t = x + uv * y (the face is its middle)
uniform vec2 uMapCrop;             // maps: the same
uniform vec2 uMapSize;             // the maps' size in texels
uniform mat4 uViewProj;
uniform vec3 uHome;                // where the cube was rendered from
uniform vec3 uFwd;                 // this face's frame
uniform vec3 uRight;
uniform vec3 uUp;
out vec4 outColor;
void main() {
  vec2 ti = uCrop.x + vUv * uCrop.y;
  vec2 tm = uMapCrop.x + vUv * uMapCrop.y;
  vec3 d = grain(living(uImg, uA, uB, uC, uT, ti, tm));
  outColor = vec4(d, 1.0);
  // depth from the map's own nearness, unfiltered, so a flame or a mote hides behind the very pixel in front
  float near = texelFetch(uC, ivec2(clamp(tm * uMapSize, vec2(0.0), uMapSize - 1.0)), 0).b;
  float z = 0.5 / max(near, 0.5 / 255.0);
  vec3 dir = uFwd + (vUv.x * 2.0 - 1.0) * uRight + (1.0 - vUv.y * 2.0) * uUp;
  vec4 clip = uViewProj * vec4(uHome + dir * z, 1.0);
  gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
}
`;

/** A whole-screen picture: a filmed move's frame (plain) or a still (living), cover-fitted. */
export const SCREEN_VERT = `${HEADER}
layout(location = 0) in vec2 aPos;
uniform vec2 uScale;               // cover fit: the part of the picture the screen shows
uniform vec2 uShift;               // and where it is, from the middle (the eye leaning to a still's foot)
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x, -aPos.y) * 0.5 * uScale + 0.5 + uShift;   // t = 0 is the picture's top
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAME_FRAG = `${HEADER}
in vec2 vUv;
uniform sampler2D uImg;
uniform float uOpacity;
out vec4 outColor;
void main() {
  outColor = vec4(texture(uImg, vUv).rgb, uOpacity);
}
`;

export const STILL_FRAG = `${HEADER}
${LIVING}
in vec2 vUv;
uniform sampler2D uImg;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform sampler2D uT;
uniform vec2 uMapSize;
uniform vec2 uNearFar;             // the projection's near and far planes
uniform float uOpacity;
out vec4 outColor;
void main() {
  vec3 d = grain(living(uImg, uA, uB, uC, uT, vUv, vUv));
  outColor = vec4(d, uOpacity);
  float near = texelFetch(uC, ivec2(clamp(vUv * uMapSize, vec2(0.0), uMapSize - 1.0)), 0).b;
  float z = 0.5 / max(near, 0.5 / 255.0);
  float n = uNearFar.x;
  float f = uNearFar.y;
  float ndc = (f + n) / (f - n) - 2.0 * f * n / ((f - n) * z);
  gl_FragDepth = clamp(0.5 * ndc + 0.5, 0.0, 1.0);
}
`;

/** A picture the size of the screen copied onto it pixel for pixel (one fetch a pixel, no filtering): the relit
 * reading still, kept between two relights. */
export const BLIT_VERT = `${HEADER}
layout(location = 0) in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const BLIT_FRAG = `${HEADER}
uniform sampler2D uImg;
out vec4 outColor;
void main() {
  outColor = vec4(texelFetch(uImg, ivec2(gl_FragCoord.xy), 0).rgb, 1.0);
}
`;

/** A candle flame, ray-marched through a teardrop of light inside a quad that faces the camera. Each flame
 * is one instance: its wick, height and width now (after the flicker), brightness, sway and depth slack.
 * Everything runs in view space: the eye at the origin. */
export const FLAME_VERT = `${HEADER}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aBase;   // xyz wick (world), w height (m)
layout(location = 2) in vec4 aShape;  // x width (m), y brightness, z sway at the tip (m), w depth slack (m)
uniform mat4 uView;
uniform mat4 uProj;
out vec3 vPos;                         // this corner, view space (the ray goes from the eye through it)
flat out vec3 vBase;
flat out vec3 vUp;
flat out vec3 vSide;
flat out vec4 vShape;                  // height, width, brightness, sway
void main() {
  float h = aBase.w;
  float w = aShape.x;
  vec3 base = (uView * vec4(aBase.xyz, 1.0)).xyz;
  vec3 up = normalize((uView * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 c = base + up * (h * 0.5);
  // the side the flame sways toward: across the view, level with the floor
  vec3 side = cross(up, normalize(c));
  side = length(side) > 1e-4 ? normalize(side) : vec3(1.0, 0.0, 0.0);
  float r = 0.5 * h + 6.0 * w;          // the flame, and the soft glow around it
  vec3 p = c + vec3(aCorner * r, 0.0);
  vPos = p;
  vBase = base;
  vUp = up;
  vSide = side;
  vShape = vec4(h, w, aShape.y, aShape.z);
  // the quad's depth: the flame's middle, pulled toward the eye by the slack
  vec3 q = p * (1.0 - aShape.w / max(length(c), 1e-3));
  gl_Position = uProj * vec4(q, 1.0);
}
`;

export const FLAME_FRAG = `${HEADER}
in vec3 vPos;
flat in vec3 vBase;
flat in vec3 vUp;
flat in vec3 vSide;
flat in vec4 vShape;
uniform float uLevel;                  // 0..1, the flames' presence (they go while a filmed move plays)
out vec4 outColor;

// the flame's radius at height s (0 wick .. 1 tip), as a fraction of its half width: widest a third of the way up
float profile(float s) {
  if (s <= 0.0 || s >= 1.0) return 0.0;
  return pow(s, 0.45) * pow(1.0 - s, 0.9) / 0.4235;
}

void main() {
  float h = vShape.x;
  float w = vShape.y;
  float bright = vShape.z;
  float sway = vShape.w;
  vec3 d = normalize(vPos);
  vec3 c = vBase + vUp * (h * 0.5);
  // the bounding sphere of the flame body
  float R = 0.5 * h + 0.6 * w;
  float b = dot(d, c);
  float disc = b * b - dot(c, c) + R * R;
  vec3 col = vec3(0.0);
  if (disc > 0.0) {
    float sq = sqrt(disc);
    float t0 = max(b - sq, 0.0);
    float t1 = b + sq;
    const int N = 10;
    float dt = (t1 - t0) / float(N);
    vec3 acc = vec3(0.0);
    for (int i = 0; i < N; i++) {
      vec3 p = d * (t0 + (float(i) + 0.5) * dt) - vBase;
      float s = dot(p, vUp) / h;
      if (s <= 0.0 || s >= 1.0) continue;
      vec3 axis = vUp * (s * h) + vSide * (sway * s * s);
      float rn = length(p - axis) / (0.5 * w * profile(s));
      if (rn >= 1.0) continue;
      float e = pow(1.0 - rn * rn, 1.5);
      // a dark cone around the wick with a blue foot, then a white-gold heart in an orange mantle, redder at the tip
      float heart = smoothstep(0.1, 0.3, s) * (1.0 - smoothstep(0.55, 0.95, s)) * (1.0 - smoothstep(0.35, 0.8, rn));
      float lit = smoothstep(0.02, 0.14, s);
      float blue = (1.0 - smoothstep(0.06, 0.22, s)) * smoothstep(0.35, 0.85, rn);
      vec3 mantle = mix(vec3(1.0, 0.62, 0.22), vec3(1.0, 0.42, 0.12), smoothstep(0.55, 1.0, s));
      vec3 em = mix(mantle, vec3(1.0, 0.93, 0.78), heart) * (0.55 + 1.6 * heart) * lit;
      em += vec3(0.22, 0.36, 1.0) * blue * 0.55;
      acc += em * e * dt;
    }
    // optical depth in flame widths: through the middle of the flame is about one
    acc *= 2.2 / w;
    col = 1.0 - exp(-acc * vec3(1.6, 1.35, 1.1));
  }
  // the glow: how close the ray passes the flame's heart, in flame widths
  vec3 heartP = vBase + vUp * (h * 0.38);
  float dist = length(heartP - d * dot(d, heartP)) / w;
  vec3 glow = vec3(1.0, 0.66, 0.32) * (0.10 * exp(-dist * dist / 3.0) + 0.035 * exp(-dist * dist / 18.0));
  outColor = vec4((col + glow) * bright * uLevel, 0.0);
}
`;

/** Dust in the candlelight: motes drifting near each light, bright only where a flame lights them (most
 * when the light is behind them), hidden behind the room. One point per mote; the drift and group gain lookup
 * run entirely on the GPU (zero per-frame VBO uploads). */
export const DUST_VERT = `${HEADER}
layout(location = 0) in vec4 aSeed;    // xyz a random point in the unit ball, w a random number
layout(location = 1) in vec4 aCloud;   // xyz the cloud's centre (world), w its radius
layout(location = 2) in vec4 aLight;   // xyz the light this cloud gathers around (world), w its light group index
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uPx;                     // pixels per unit of tan at the screen (for the point size)
uniform vec3 uEye;
uniform float uGroupGains[8];
out float vBright;
void main() {
  float t = uTime;
  vec3 s = aSeed.xyz;
  float k = aSeed.w * 6.2831853;
  // a slow wander, a slower settle, and the warm air lifting near the flame
  vec3 drift = vec3(
    sin(t * 0.071 + k) + 0.5 * sin(t * 0.163 + k * 2.3),
    0.6 * sin(t * 0.053 + k * 1.7),
    cos(t * 0.067 + k * 0.7) + 0.5 * sin(t * 0.141 + k * 3.1)
  ) * 0.06 * aCloud.w;
  vec3 p = aCloud.xyz + s * aCloud.w + drift;
  float rise = fract(aSeed.w * 7.31 + t * 0.004);
  p.y += (rise - 0.5) * 0.25 * aCloud.w;
  vec3 toLight = aLight.xyz - p;
  float dl = length(toLight);
  vec3 toEye = uEye - p;
  float de = length(toEye);
  // forward scattering: brightest with the light behind the mote
  float cosA = dot(-toLight / dl, toEye / de);
  float phase = 0.35 + 1.6 * pow(max(cosA, 0.0), 6.0);
  int gi = clamp(int(aLight.w + 0.5), 0, 7);
  float lit = uGroupGains[gi] * 0.012 / (dl * dl + 0.02);
  // a speck turns as it falls and catches the light now and then
  float glint = 0.55 + 0.45 * sin(t * (0.8 + aSeed.w * 1.7) + k * 5.0);
  vBright = lit * phase * glint * smoothstep(0.25, 0.6, de);
  vec4 v = uView * vec4(p, 1.0);
  gl_Position = uProj * v;
  gl_PointSize = clamp(uPx * 0.0011 / max(-v.z, 0.05), 1.0, 4.0);
}
`;

export const DUST_FRAG = `${HEADER}
in float vBright;
uniform float uLevel;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(q, q) * 2.5);
  outColor = vec4(vec3(1.0, 0.82, 0.6) * vBright * a * uLevel, 0.0);
}
`;

/** A live surface (a band, the organ's screen, the book's ink): a mesh in the room with its own picture,
 * drawn over the room or a move's frame. */
export const SURFACE_VERT = `${HEADER}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const SURFACE_FRAG = `${HEADER}
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform int uMode;                     // 0 add, 1 multiply (ink: white paper multiplies by one), 2 over
uniform vec4 uCell;                    // the part of the picture shown (offset, size; from its top left): a sheet's frame
uniform vec4 uCrop;                    // where on the surface that part lies (offset, size; from its top left)
uniform vec3 uTint;                    // the light it is in now, against the light it was rendered in
out vec4 outColor;
void main() {
  vec2 q = (vec2(vUv.x, 1.0 - vUv.y) - uCrop.xy) / uCrop.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) discard;
  vec4 c = texture(uTex, uCell.xy + q * uCell.zw);
  c.rgb *= uTint;
  if (uMode == 1) outColor = vec4(mix(vec3(1.0), c.rgb, c.a * uOpacity), 1.0);
  else if (uMode == 2) outColor = vec4(c.rgb, c.a * uOpacity);
  else outColor = vec4(c.rgb * uOpacity, 1.0);
}
`;

/** The turning leaf's ink: each side its own page of the ink canvas, multiplied over the filmed paper. */
export const LEAF_VERT = `${HEADER}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

// the leaf's front carries the page's ink; its back shows the same ink faintly and softly through the paper
export const LEAF_FRAG = `${HEADER}
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
out vec4 outColor;
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec4 f = texture(uTex, uv);
  vec4 b = texture(uTex, uv, 2.5);
  vec4 c = gl_FrontFacing ? f : b;
  float a = c.a * uOpacity * (gl_FrontFacing ? 1.0 : 0.09);
  outColor = vec4(mix(vec3(1.0), c.rgb, a), 1.0);
}
`;

/** Rain streaks or drifting snow outside the north window glass: placed just behind the stone tracery so the
 * room's per-pixel depth buffer hides it cleanly behind every mullion and rose spoke. */
export const WEATHER_VERT = `${HEADER}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const WEATHER_FRAG = `${HEADER}
in vec2 vUv;
uniform float uTime;
uniform int uKind;      // 1 = rain, 2 = snow
uniform float uAmount;  // 0..1 intensity
out vec4 outColor;

float h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  if (uKind == 0 || uAmount <= 0.005) discard;
  float acc = 0.0;
  if (uKind == 1) {
    // three depth-layered rain sheets falling slightly slanted across the night glass
    for (int l = 0; l < 3; l++) {
      float fl = float(l);
      float cols = 38.0 + fl * 26.0;
      float speed = 1.9 + fl * 0.65;
      vec2 uv = vec2(vUv.x + vUv.y * (0.11 + fl * 0.02), vUv.y);
      vec2 g = vec2(uv.x * cols, uv.y * (5.5 + fl * 2.5) + uTime * speed);
      vec2 id = floor(g);
      vec2 f = fract(g);
      float r = h12(id + fl * 47.3);
      if (r > 0.68) {
        float x = abs(f.x - (0.2 + 0.6 * fract(r * 19.7)));
        float streak = smoothstep(0.065, 0.0, x) * smoothstep(0.0, 0.25, f.y) * smoothstep(1.0, 0.35, f.y);
        acc += streak * (0.24 - fl * 0.05);
      }
    }
    vec3 col = vec3(0.68, 0.78, 0.96) * acc * uAmount;
    outColor = vec4(col, 0.0);
  } else {
    // drifting snow flakes outside the glass
    for (int l = 0; l < 3; l++) {
      float fl = float(l);
      float scale = 18.0 + fl * 12.0;
      float t = uTime * (0.24 + fl * 0.08);
      vec2 uv = vec2(vUv.x + sin(t * 0.7 + vUv.y * 4.0 + fl) * 0.04, vUv.y + t * 0.25);
      vec2 g = uv * vec2(scale, scale * 1.45);
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      float r = h12(id + fl * 91.1);
      if (r > 0.66) {
        vec2 off = vec2(fract(r * 13.3) - 0.5, fract(r * 31.7) - 0.5) * 0.55;
        float d = length(f - off);
        acc += smoothstep(0.16, 0.02, d) * (0.26 - fl * 0.06);
      }
    }
    vec3 col = vec3(0.84, 0.89, 0.98) * acc * uAmount;
    outColor = vec4(col, 0.0);
  }
}
`;

/** A quiet radial presence aura in 3D world space (the Liahona while the mind works, or the Book of Hours
 * when an unread reply or fresh Briefing awaits): camera-facing billboard, depth-tested softly. */
export const AURA_VERT = `${HEADER}
layout(location = 0) in vec2 aCorner;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uPos;
uniform float uRadius;
uniform float uSlack;
out vec2 vUv;
void main() {
  vUv = aCorner;
  vec3 c = (uView * vec4(uPos, 1.0)).xyz;
  vec3 p = c + vec3(aCorner * uRadius, 0.0);
  vec3 q = p * (1.0 - uSlack / max(length(c), 1e-3));
  gl_Position = uProj * vec4(q, 1.0);
}
`;

export const AURA_FRAG = `${HEADER}
in vec2 vUv;
uniform vec3 uColor;
uniform float uStrength;
out vec4 outColor;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  float glow = exp(-r2 * 4.2) * (1.0 - r2);
  outColor = vec4(uColor * glow * uStrength, 0.0);
}
`;
