// @ts-check
// Tone mapping and highlight roll-off kernels (wgsl.js `tabled` and `finish`):
//   1. `film` / `filmK`: base curve for a sensor with no DCP profile (fitted on X-E5 RAFs).
//   2. `shoulder`: standard Process 3 hue-preserving log2 Hermite highlight roll-off (SHOULDER = 0.7 -> TOP = 2.0).
//   3. `agx`: AgX Filmic highlight tone mapper — primary inset matrix, C2-smooth asymptotic highlight compression
//      (zero Mach-band kink at pivot, infinite headroom past +6 EV for DR200/DR400), and tunable outset purity
//      (`preserve`: 0 = cinematic creamy flight-to-white, 1 = maximum midtone/highlight hue fidelity).

export const TONEMAP = /* wgsl */ `
// The base look of a sensor's data with no profile (graph/colour.js fallbackOf: the camera matrix): colour a little
// stronger (Oklab chroma × 1.15 for muted colours, less for strong ones: × (1 + 0.15 / (1 + (C/0.13)⁴)), and fading out over Oklab L 0.55–0.75 of the scene (about
// 0.6–1.3 stops over grey) so near-whites stay neutral; smooth, so the
// colour table holds it and fewer colours meet the gamut fit after it; hue and lightness held, the same in any output
// space), then one curve on luminance, every
// channel scaled with it (hue and ratios hold): y → A·y·(y+P)/((y+Q)(1+R·y)). Its slope at black is A·P/Q ≈ 0.42 (the old
// 1.6·y/(1+0.6y) had 1.6 there: lifted, milky blacks), rising like a power of 1.4 through the shadows (a toe), middle grey
// 0.18 → 0.285 (0.57 encoded), easing towards A/R ≈ 1.6 above, where finish()'s shoulder takes over. Fitted on three
// X-E5 RAFs to the camera's JPEG and RawTherapee (each one's tone against this scene's luminance, 0.5-stop bins from 7
// stops under grey to 2.5 over), the deepest stops leaning a third towards darktable's so shadow detail stays.
const FILM = vec4f(2.414, 0.008, 0.046, 1.5);
const FILM_SAT = 0.15;
const FILM_KNOT = 0.55;   // f(0.55) = 0.6811222 (< SHOULDER 0.7), f'(0.55) = 0.7564041: unlocks full 255 SDR white + 4x (+2 EV) Ultra HDR headroom
fn film(c0: vec3f) -> vec3f {
  let q = vec3f(dot(c0, vec3f(0.7153289, 0.3529082, -0.0682371)), dot(c0, vec3f(0.2743544, 0.6678509, 0.0577947)), dot(c0, vec3f(0.1097542, 0.1862089, 0.7040370)));
  let r = sign(q) * pow(abs(q), vec3f(1.0 / 3.0)); let ab = vec2f(dot(r, vec3f(1.9779985, -2.4285922, 0.4505937)), dot(r, vec3f(0.0259040, 0.7827718, -0.8086758)));
  let l = dot(r, vec3f(0.2104543, 0.7936178, -0.0040720));
  let c = strong(r, l, 1.0 + FILM_SAT * (1.0 - smoothstep(0.55, 0.75, l)) / (1.0 + dot(ab, ab) * dot(ab, ab) / 0.000286));
  return c * filmK(max(dot(c, LUM), 0.0));
}
fn filmK(y: f32) -> f32 {
  if (y <= FILM_KNOT) { return FILM.x * (y + FILM.y) / ((y + FILM.z) * (1.0 + FILM.w * y)); }
  return (0.6811222 + 0.7564041 * (y - FILM_KNOT)) / y;
}
// Process 3's highlight shoulder (§9.2; darktable's filmic/sigmoid, ACR's default roll-off): hue-preserving on the strongest
// channel mx, in stops. From 0.7 of the screen's white (slope 1 there) a cubic Hermite in log2 carries mx to white at
// TOP = 2.0 (a stop past white: about where a Fuji's sensor clips at the default exposure), ending with slope 0.3, so the
// band between white and the clip keeps its gradation instead of sitting flat at 255 (the old curve was flat past 1.6);
// every channel is scaled with mx, so hues and ratios hold and nothing leaves the gamut. Then, by how far up the shoulder
// it is (u, 0 at its start, 1 at TOP), mixed towards the neutral of the same strength by 0.9·u^1.25.
// Anything whose strongest channel is under 0.7 is untouched. A picture (a JPEG: 2097152) holds only colours the screen
// shows, finished by its camera: its shoulder starts at white (the earlier ease to 1.6), so it comes through unchanged
// until it is pushed past it.
const SHOULDER = 0.7;
const TOP = 2.0;
fn shoulder(s: vec3f, mx: f32, s0: f32) -> vec3f {
  if (s0 >= 1.0) {
    let u = clamp((mx - s0) / (1.6 - s0), 0.0, 1.0); let q = 1.0 - u; let to = s0 + (1.0 - s0) * (1.0 - q * q * q * q);
    return mix(s * (to / mx), vec3f(to), (1.0 - exp(-0.8 * max(mx - 1.0, 0.0))) * 0.65 * smoothstep(1.0, 2.2, mx));
  }
  let a = log2(s0); let b = log2(TOP); let k = (b - a) / -a; let x = log2(mx); let u = clamp((x - a) / (b - a), 0.0, 1.0);
  let h = k * (u - 2.0 * u * u + u * u * u) + 3.0 * u * u - 2.0 * u * u * u + 0.3 * (u * u * u - u * u);
  let y = select(a - a * h, 0.0, x >= b); let to = exp2(y);
  return mix(s * (to / mx), vec3f(to), 0.9 * u * sqrt(sqrt(u)));
}
// AgX Filmic highlight tone mapper: C2-smooth asymptotic highlight roll-off inside a row-normalized primary inset matrix,
// eliminating the C1 Mach-band kink and hard TOP = 2.0 wall so DR200/DR400 (+2..+6 EV) highlights roll into creamy
// golden/cyan filmic whites without Abney hue skew or neon clipping. Shadows & midtones below p0 are untouched.
fn agxCurve(x: f32, p0: f32) -> f32 {
  if (x <= p0) { return x; }
  let u = min((x - p0) / (1.0 - p0), 1e4);
  let f = u * pow(1.0 + pow(u, 1.25), -0.8);
  return p0 + (1.0 - p0) * f;
}
fn agx(s: vec3f, preserve: f32, s0: f32) -> vec3f {
  let p0 = select(0.55, 0.85, s0 >= 1.0);
  let hi = max(s.r, max(s.g, s.b));
  if (hi <= p0) { return s; }
  // Row-normalized AgX primary inset matrix (greys sum to exact 1.0)
  let ins = vec3f(
    dot(s, vec3f(0.8424791, 0.0784336, 0.0790873)),
    dot(s, vec3f(0.0423282, 0.8784686, 0.0792032)),
    dot(s, vec3f(0.0423757, 0.0784336, 0.8791907))
  );
  let c = vec3f(agxCurve(ins.r, p0), agxCurve(ins.g, p0), agxCurve(ins.b, p0));
  // Exact inverse of inset (C2-continuous at hi == p0) and soft AgX outset (creamy highlight chroma roll-off)
  let exactOut = vec3f(
    dot(c, vec3f(1.1968699, -0.0980377, -0.0988322)),
    dot(c, vec3f(-0.0528945, 1.1519075, -0.0990131)),
    dot(c, vec3f(-0.0529685, -0.0980377, 1.1510062))
  );
  let softOut = vec3f(
    dot(c, vec3f(1.1320000, -0.0658000, -0.0662000)),
    dot(c, vec3f(-0.0355000, 1.1018000, -0.0663000)),
    dot(c, vec3f(-0.0356000, -0.0658000, 1.1014000))
  );
  let t = smoothstep(p0, p0 + 0.35, hi);
  return clamp(mix(exactOut, mix(softOut, exactOut, clamp(preserve, 0.0, 1.0)), t), vec3f(0.0), vec3f(1.0));
}`;
