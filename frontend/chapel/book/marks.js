// @ts-check
// The book's drawn marks: the signs a fifteenth-century scribe made with the pen that the book's faces do not have
// (☞ ℟ ▲ ▼ ☾ ✦ ♪ ▶ ■ ✕ and the rest; DESIGN.md §3). Each is drawn as a broad-nib pen leaves it: thick where the pen
// moved across its edge, a hairline where it moved along it, a little uneven, in one ink.
//
// Geometry is built once per mark, size and variant (plain numbers, so layout code can ask for a mark's box in node
// too) and turned into a Path2D the first time it is painted; painting is a translate and one to three fills. The
// ink is a CSS colour string (e.g. css(INKS.red.dense, 0.9)); a mark's washes are the same ink at a fraction of its
// alpha. Marks draw in the caller's current transform (page units, pu) and honour its globalAlpha. No randomness at
// draw time: every unevenness is seeded by the mark's name.

const DEG = Math.PI / 180;
/** The thinnest line the pen leaves (pu). The page's texture is 0.72 px a pu, so thinner lines vanish on a phone. */
const HAIR = 1.05;
/** How strongly a mark's light wash is laid, as a share of its ink's alpha; its shade is laid twice as strong. */
const WASH = 0.13;

/** @typedef {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} Ctx */
/** @typedef {{ x0: number, y0: number, x1: number, y1: number }} Box */
/**
 * A built mark: polygons in pu from its anchor (ink filled solid, wash and shade lightly), its ink box and advance.
 * @typedef {{ ink: Float32Array[], wash: Float32Array[], shade: Float32Array[], box: Box, adv: number,
 *   paths: (Path2D | null)[] | null }} Geo
 */
/**
 * How a stroke is written: `ang` the nib's angle in degrees (its edge from lower left to upper right; default 35, an
 * italic hand's), `hair` the thinnest line in design units (never under HAIR pu), `taper` the share of the stroke's
 * length over which the pressure swells in and dies out at each end, `tip` the pressure at the two ends (0 a
 * hairline, 1 the full nib), `wob` how much the pressure wanders along the stroke (default 0.05), `point` how fine the
 * two ends draw out within the taper, as a share of the hairline (default 1: no finer than the hairline; 0.3 for a
 * stroke that ends as the pen lifts).
 * @typedef {{ ang?: number, hair?: number, taper?: [number, number], tip?: [number, number], wob?: number,
 *   point?: [number, number] }} StrokeOpts
 */

/** The same marks get the same small unevenness every time. @param {string} s */
function seeded(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Roughly normal, mean 0 and deviation 1. @param {() => number} r */
const gauss = (r) => (r() + r() + r() - 1.5) * 2;
/** @param {number} v @param {number} a @param {number} b */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** @param {number} t */
const smooth = (t) => t * t * (3 - 2 * t);

/** Every polygon is wound the same way, so overlapping strokes and fills join under the nonzero rule.
 * @param {Float32Array} poly */
function wound(poly) {
  let a = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    a += poly[i] * poly[j + 1] - poly[j] * poly[i + 1];
  }
  if (a <= 0) return poly;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    out[i] = poly[n - 2 - i];
    out[i + 1] = poly[n - 1 - i];
  }
  return out;
}

/**
 * Draws a mark in design units: 100 units are the mark's size, x to the right and y down from its anchor. Every
 * point is moved a little (seeded) so the mark looks written, not ruled.
 */
class Pen {
  /** @param {number} k pu per design unit @param {string} seed
   * @param {{ jit?: number, mirror?: number | null, hair?: number }} [o] `hair` the thinnest line (pu; default HAIR) */
  constructor(k, seed, o = {}) {
    this.k = k;
    this.r = seeded(seed);
    this.jit = o.jit ?? 0.3;
    this.hair = o.hair ?? HAIR;
    /** Mirrors x about this design x (a hand pointing left is the right one turned over, by the same scribe). */
    this.mirror = o.mirror ?? null;
    /** @type {Float32Array[]} */
    this.ink = [];
    /** @type {Float32Array[]} */
    this.wash = [];
    /** @type {Float32Array[]} */
    this.shade = [];
  }

  /** A design point, mirrored if asked and moved a little, in pu. @param {number} x @param {number} y
   * @returns {[number, number]} */
  pt(x, y) {
    const mx = this.mirror == null ? x : 2 * this.mirror - x;
    return [(mx + gauss(this.r) * this.jit) * this.k, (y + gauss(this.r) * this.jit) * this.k];
  }

  /** Samples a polybézier [x0, y0, (c1x, c1y, c2x, c2y, x, y)...] in pu: points and unit tangents.
   * @param {number[]} d @param {boolean} [still] no unevenness (for shapes that must close exactly)
   * @returns {{ p: number[], t: number[] }} */
  sample(d, still = false) {
    const jit = this.jit;
    if (still) this.jit = 0;
    /** @type {[number, number][]} */
    const q = [];
    for (let i = 0; i < d.length; i += 2) q.push(this.pt(d[i], d[i + 1]));
    this.jit = jit;
    const p = [];
    const t = [];
    for (let s = 0; s + 3 < q.length; s += 3) {
      const [a, b, c, e] = [q[s], q[s + 1], q[s + 2], q[s + 3]];
      const len =
        Math.hypot(b[0] - a[0], b[1] - a[1]) +
        Math.hypot(c[0] - b[0], c[1] - b[1]) +
        Math.hypot(e[0] - c[0], e[1] - c[1]);
      const n = clamp(Math.ceil(len / 0.8), 3, 90);
      for (let i = s ? 1 : 0; i <= n; i++) {
        const u = i / n;
        const v = 1 - u;
        const x = v * v * v * a[0] + 3 * v * v * u * b[0] + 3 * v * u * u * c[0] + u * u * u * e[0];
        const y = v * v * v * a[1] + 3 * v * v * u * b[1] + 3 * v * u * u * c[1] + u * u * u * e[1];
        let dx = 3 * v * v * (b[0] - a[0]) + 6 * v * u * (c[0] - b[0]) + 3 * u * u * (e[0] - c[0]);
        let dy = 3 * v * v * (b[1] - a[1]) + 6 * v * u * (c[1] - b[1]) + 3 * u * u * (e[1] - c[1]);
        let m = Math.hypot(dx, dy);
        if (m < 1e-6) {
          dx = e[0] - a[0];
          dy = e[1] - a[1];
          m = Math.hypot(dx, dy) || 1;
        }
        p.push(x, y);
        t.push(dx / m, dy / m);
      }
    }
    return { p, t };
  }

  /**
   * A pen stroke along a polybézier: the band a broad nib sweeps (its width w, in design units, across the stroke
   * when the pen moves square to its edge), never thinner than a hairline.
   * @param {number[]} d @param {number} w @param {StrokeOpts} [o]
   */
  stroke(d, w, o = {}) {
    const { p, t } = this.sample(d);
    const n = p.length / 2;
    const ang = (o.ang ?? 35) * DEG + gauss(this.r) * 1.2 * DEG;
    const half = (w * this.k * (1 + gauss(this.r) * 0.035)) / 2;
    const hx = Math.cos(ang);
    const hy = -Math.sin(ang);
    const hair = Math.max(this.hair, (o.hair ?? 0) * this.k) / 2;
    const [ta, tb] = o.taper ?? [0, 0];
    const [pa, pb] = o.tip ?? [1, 1];
    const [qa, qb] = o.point ?? [1, 1];
    const wob = o.wob ?? 0.05;
    const ph = this.r() * Math.PI * 2;
    const per = 16 + this.r() * 12;
    const s = [0];
    for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]));
    const total = s[n - 1] || 1;
    const poly = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const f = s[i] / total;
      let press = 1;
      let fine = 1;
      if (ta > 0 && f < ta) {
        press = pa + (1 - pa) * smooth(f / ta);
        fine = qa + (1 - qa) * smooth(f / ta);
      } else if (ta === 0 && i === 0) press = pa;
      if (tb > 0 && f > 1 - tb) {
        press = Math.min(press, pb + (1 - pb) * smooth((1 - f) / tb));
        fine = Math.min(fine, qb + (1 - qb) * smooth((1 - f) / tb));
      } else if (tb === 0 && i === n - 1) press = Math.min(press, pb);
      press *= 1 + wob * Math.sin((s[i] / per) * Math.PI * 2 + ph);
      const tx = t[2 * i];
      const ty = t[2 * i + 1];
      // the nib's half on the stroke's left: full where the pen moves square to its edge, none along it
      const c = clamp((tx * hy - ty * hx) / 0.22, -1, 1);
      const ox = press * c * hx * half - ty * hair * fine;
      const oy = press * c * hy * half + tx * hair * fine;
      poly[2 * i] = p[2 * i] + ox;
      poly[2 * i + 1] = p[2 * i + 1] + oy;
      poly[4 * n - 2 - 2 * i] = p[2 * i] - ox;
      poly[4 * n - 1 - 2 * i] = p[2 * i + 1] - oy;
    }
    this.ink.push(wound(poly));
  }

  /** A closed shape: filled solid, or laid as a light wash or a shade. @param {number[]} d
   * @param {'ink' | 'wash' | 'shade'} [tone] @param {boolean} [still] */
  fill(d, tone = 'ink', still = false) {
    const { p } = this.sample(d, still);
    this[tone].push(wound(Float32Array.from(p)));
  }

  /** A polygon of design points, filled solid (sharp corners). @param {number[]} pts */
  poly(pts) {
    const out = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) {
      const [x, y] = this.pt(pts[i], pts[i + 1]);
      out[i] = x;
      out[i + 1] = y;
    }
    this.ink.push(wound(out));
  }

  /** A round dot. @param {number} x @param {number} y @param {number} r @param {'ink' | 'wash' | 'shade'} [tone] */
  dot(x, y, r, tone = 'ink') {
    const [cx, cy] = this.pt(x, y);
    const rr = r * this.k;
    const n = clamp(Math.ceil(rr * 3), 10, 32);
    const poly = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      poly[2 * i] = cx + Math.cos(a) * rr * (1 + gauss(this.r) * 0.025);
      poly[2 * i + 1] = cy + Math.sin(a) * rr * (1 + gauss(this.r) * 0.025);
    }
    this[tone].push(wound(poly));
  }

  /** The pen set down and drawn a little toward the lower right: the lozenge a scribe makes for a point.
   * @param {number} x @param {number} y the point's middle @param {number} w the nib's width */
  point(x, y, w) {
    const d = w * 0.36;
    this.stroke(line(x - d * 0.57, y - d * 0.82, x + d * 0.57, y + d * 0.82), w, { wob: 0 });
  }

  /** @param {number} adv the advance in design units @returns {Geo} */
  done(adv) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const poly of [...this.ink, ...this.wash, ...this.shade]) {
      for (let i = 0; i < poly.length; i += 2) {
        if (poly[i] < x0) x0 = poly[i];
        if (poly[i] > x1) x1 = poly[i];
        if (poly[i + 1] < y0) y0 = poly[i + 1];
        if (poly[i + 1] > y1) y1 = poly[i + 1];
      }
    }
    if (x0 > x1) x0 = y0 = x1 = y1 = 0;
    const box = {
      x0: Math.floor(x0 * 2) / 2,
      y0: Math.floor(y0 * 2) / 2,
      x1: Math.ceil(x1 * 2) / 2,
      y1: Math.ceil(y1 * 2) / 2,
    };
    return {
      ink: this.ink,
      wash: this.wash,
      shade: this.shade,
      box,
      adv: Math.round(adv * this.k * 100) / 100,
      paths: null,
    };
  }
}

/** A straight line as a polybézier. @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 */
const line = (x0, y0, x1, y1) => [
  x0,
  y0,
  x0 + (x1 - x0) / 3,
  y0 + (y1 - y0) / 3,
  x0 + ((x1 - x0) * 2) / 3,
  y0 + ((y1 - y0) * 2) / 3,
  x1,
  y1,
];

/**
 * A smooth curve through points (Catmull-Rom), as a polybézier; `closed` joins the last point to the first.
 * @param {number[]} pts [x0, y0, x1, y1, ...] @param {boolean} [closed] @param {number} [tension] 1 is the usual
 * @returns {number[]}
 */
function curve(pts, closed = false, tension = 1) {
  const n = pts.length / 2;
  /** @param {number} i */
  const P = (i) => {
    const j = closed ? ((i % n) + n) % n : clamp(i, 0, n - 1);
    return [pts[2 * j], pts[2 * j + 1]];
  };
  const out = [pts[0], pts[1]];
  const k = tension / 6;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    out.push(
      p1[0] + (p2[0] - p0[0]) * k,
      p1[1] + (p2[1] - p0[1]) * k,
      p2[0] - (p3[0] - p1[0]) * k,
      p2[1] - (p3[1] - p1[1]) * k,
    );
    out.push(p2[0], p2[1]);
  }
  return out;
}

/** An ellipse (or circle) of points for `curve(..., true)`. @param {number} cx @param {number} cy @param {number} rx
 * @param {number} ry @param {number} [n] @param {number} [a0] the first point's angle */
function ring(cx, cy, rx, ry, n = 10, a0 = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2;
    out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  return out;
}

// ---------------------------------------------------------------- the cache and the painter

/** @type {Map<string, any>} */
const built = new Map();
const MAX_BUILT = 300;

/** A mark's geometry, built once for a key. @template T @param {string} key @param {() => T} make @returns {T} */
function cached(key, make) {
  let g = built.get(key);
  if (!g) {
    if (built.size >= MAX_BUILT) built.delete(built.keys().next().value ?? '');
    g = make();
    built.set(key, g);
  }
  return g;
}

/** Sizes are kept to half a pu, so a page's marks share a few builds. @param {number} size */
const snap = (size) => Math.max(2, Math.round(size * 2) / 2);

/** @param {Float32Array[]} polys */
function toPath(polys) {
  if (typeof Path2D === 'undefined' || !polys.length) return null;
  const p = new Path2D();
  for (const poly of polys) {
    p.moveTo(poly[0], poly[1]);
    for (let i = 2; i < poly.length; i += 2) p.lineTo(poly[i], poly[i + 1]);
    p.closePath();
  }
  return p;
}

/** @param {Ctx} ctx @param {Float32Array[]} polys @param {Path2D | null} path */
function fillPolys(ctx, polys, path) {
  if (path) {
    ctx.fill(path);
    return;
  }
  ctx.beginPath();
  for (const poly of polys) {
    ctx.moveTo(poly[0], poly[1]);
    for (let i = 2; i < poly.length; i += 2) ctx.lineTo(poly[i], poly[i + 1]);
    ctx.closePath();
  }
  ctx.fill();
}

/**
 * Paints a built mark with its anchor at (x, y): its wash, its shade, then its ink.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {Geo} g @param {string} ink
 * @param {number} [wash] the wash's share of the ink's alpha (0 for none)
 */
function paint(ctx, x, y, g, ink, wash = WASH) {
  if (!g.paths) g.paths = [toPath(g.wash), toPath(g.shade), toPath(g.ink)];
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ink;
  if (wash > 0 && (g.wash.length || g.shade.length)) {
    const a = ctx.globalAlpha;
    if (g.wash.length) {
      ctx.globalAlpha = a * wash;
      fillPolys(ctx, g.wash, g.paths[0]);
    }
    if (g.shade.length) {
      ctx.globalAlpha = a * Math.min(1, wash * 2);
      fillPolys(ctx, g.shade, g.paths[1]);
    }
    ctx.globalAlpha = a;
  }
  if (g.ink.length) fillPolys(ctx, g.ink, g.paths[2]);
  ctx.restore();
}

// ---------------------------------------------------------------- the manicule

/** @param {number} size @param {boolean} left */
function maniculeGeo(size, left) {
  return cached(`manicule|${snap(size)}|${left ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, 'manicule', { mirror: left ? 50 : null, jit: 0.16 });
    // a light wash over the hand; the cuff, a sleeve of coloured cloth, a little deeper
    b.fill(
      curve(
        [
          25.4, -31.4, 38, -34.4, 51, -36.6, 62, -36, 76, -35.4, 90, -34.8, 95.6, -33.4, 98.2, -30, 96.8, -26.6, 92,
          -25.6, 78, -25.4, 72.6, -24.6, 73.8, -21.4, 70.8, -18.6, 66.4, -17.4, 65, -12.4, 62.6, -8.4, 61.4, -6, 59.2,
          -1.4, 54, -0.2, 42, -0.8, 31, -3, 25.2, -5.2,
        ],
        true,
      ),
      'wash',
      true,
    );
    b.fill(
      curve(
        [
          9.6, -38.8, 17.4, -39.6, 24.6, -38.4, 26, -26.6, 26, -12, 25.2, 2, 17.4, 3, 8.8, 2.6, 5.6, -3.6, 7.8, -9.8, 5,
          -16, 7.6, -22.2, 5, -28.4, 7.8, -34,
        ],
        true,
      ),
      'shade',
      true,
    );
    // the cuff: the opening at the wrist, its hem, a seam, and the frill at its edge
    b.stroke(curve([24.6, -38.4, 26.2, -26.6, 26.2, -12, 25.2, 2]), 2.8, { tip: [0.55, 0.6] });
    b.stroke(curve([9.8, -38.8, 17.4, -39.8, 24.8, -38.4]), 2.2, { tip: [0.5, 0.8] });
    b.stroke(curve([8.8, 2.8, 17.4, 3.2, 25.2, 2.1]), 2.2, { tip: [0.7, 0.6] });
    b.stroke(
      curve([9.8, -38.8, 5.6, -36.4, 7.8, -34, 5, -28.4, 7.6, -22.2, 5, -16, 7.8, -9.8, 5.6, -3.6, 8.8, 2.8]),
      2,
      {
        taper: [0.06, 0.06],
        tip: [0.4, 0.4],
      },
    );
    b.stroke(curve([20.8, -38, 22, -25.6, 21.8, -11, 21, 2.4]), 1.1, { hair: 1.2 });
    b.stroke(curve([12.6, -39, 13.4, -25.6, 13.2, -11, 12.4, 2.9]), 1, {
      hair: 1.1,
      taper: [0.2, 0.2],
      tip: [0.3, 0.3],
      point: [0.4, 0.4],
    });
    // the back of the hand and the top of the finger, lit, in a fine line; round the tip and back along the
    // underside, in shadow, fuller (a pen illustrator's way of giving the hand its roundness)
    b.stroke(curve([25.6, -31.6, 38, -34.6, 51, -36.8, 62, -36.2, 76, -35.6, 89.6, -35, 94.6, -34]), 2.2, {
      ang: 12,
      taper: [0.08, 0],
      tip: [0.4, 1],
      point: [0.5, 1],
    });
    b.stroke(
      curve([92.6, -34.6, 96.6, -32.6, 98.2, -29.6, 96.8, -26.8, 92.4, -25.6, 84, -25.6, 77, -25, 70, -25.7, 61, -26]),
      2.6,
      {
        ang: 62,
        taper: [0.08, 0.2],
        tip: [0.5, 0.2],
        point: [1, 0.4],
      },
    );
    // the nail
    b.stroke(curve([88, -34.2, 88.8, -31.9, 91.6, -31.1, 94.6, -31.8]), 1, {
      hair: 1.1,
      taper: [0.35, 0.35],
      tip: [0.15, 0.25],
    });
    // the thumb, laid along under the finger
    b.stroke(
      curve([57.6, -25.9, 66, -25.7, 71.4, -24.6, 73.6, -21.8, 72.2, -19, 67.6, -18.2, 59, -18.3, 52.6, -19.1]),
      2.4,
      {
        ang: 62,
        taper: [0.15, 0.4],
        tip: [0.1, 0],
        point: [0.5, 0.3],
      },
    );
    // the three fingers folded into the palm, their knuckles making the front of the fist
    b.stroke(curve([56, -18.3, 62.4, -17.6, 65.4, -15.6, 65, -12.8, 62, -11.8, 55.6, -11.9, 50.6, -12.6]), 2.2, {
      ang: 62,
      taper: [0.3, 0.45],
      tip: [0, 0],
      point: [0.3, 0.3],
    });
    b.stroke(curve([54.6, -11.9, 60.2, -11.4, 63, -9.2, 62.4, -6.6, 59.4, -5.8, 53.6, -5.9, 48.6, -6.6]), 2.2, {
      ang: 62,
      taper: [0.3, 0.45],
      tip: [0, 0],
      point: [0.3, 0.3],
    });
    // the little finger, and the heel of the hand back to the cuff
    b.stroke(curve([52.6, -5.9, 57.6, -5.4, 60.2, -3.4, 59.4, -1.2, 55.8, -0.3, 44, -0.6, 33, -2.6, 25.4, -5.4]), 2.6, {
      ang: 60,
      taper: [0.12, 0.1],
      tip: [0.15, 0.6],
    });
    return b.done(100);
  });
}

/**
 * The manicule, the scribe's pointing hand (☞): the index finger out, the thumb along it, the other fingers folded,
 * at a frilled cuff. Anchor: baseline-left (the hand stands about a cap height above the line, its fist resting on
 * it); `size` is its width (60-80 pu beside 35-40 pu Felipa). It points right, or left with `dir: 'left'`. Returns
 * its advance (its width; leave a word space before the text that follows).
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ dir?: 'right' | 'left', wash?: number }} [opts] `wash` 0 draws it in line only
 */
export function manicule(ctx, x, y, size, ink, opts = {}) {
  const g = maniculeGeo(size, opts.dir === 'left');
  paint(ctx, x, y, g, ink, opts.wash ?? WASH * 0.85);
  return g.adv;
}

// ---------------------------------------------------------------- the response ℟

/** @param {number} size */
function responseGeo(size) {
  return cached(`response|${snap(size)}`, () => {
    // drawn to stand beside EB Garamond's versicle: its weight, its fine hairlines, its cap of 0.66 em
    const b = new Pen(snap(size) / 100, 'response', { jit: 0.16, hair: 0.85 });
    // the stem, entered from its head serif as the pen writes it (fine along, full down), and a foot serif
    b.stroke(curve([2.8, -64.4, 8.4, -64.9, 11.4, -63.6, 12.2, -57, 12, -40, 12.2, -14, 12.6, -1.6]), 6.6, {
      ang: 8,
      taper: [0.04, 0.1],
      tip: [0.6, 0.8],
    });
    b.stroke(curve([2.6, -0.2, 9, -0.9, 16, -0.9, 23.6, -0.2]), 2.2, { ang: 82, tip: [0.35, 0.35], taper: [0.3, 0.3] });
    // the bowl: fine along its head and foot, full at its round
    b.stroke(
      curve([12.6, -65.4, 27, -66.4, 39.4, -64, 46.6, -56.4, 46.4, -46.6, 39.6, -38.4, 27, -34.2, 12.6, -34]),
      7,
      {
        ang: 8,
        taper: [0.1, 0.18],
        tip: [0.3, 0.4],
      },
    );
    // the leg: away from the bowl in a long S, flattening into its tail on the line
    b.stroke(
      curve([17.6, -34.4, 23.4, -31, 28.4, -24, 33.8, -14.6, 40.6, -5.4, 47.6, -1, 55, 0.2, 61, -0.6, 65.4, -2.8]),
      6.8,
      {
        ang: 36,
        taper: [0.16, 0.3],
        tip: [0.2, 0.12],
      },
    );
    // the stroke through the leg that makes it a response, fine and steep as the versicle's, curled at its foot
    b.stroke(curve([18.8, 3.2, 19.8, 7.6, 22.8, 9.8, 26.6, 7.2, 31.2, -3.8, 36, -15.2, 40.8, -28]), 4.4, {
      taper: [0.3, 0.3],
      tip: [0.2, 0.2],
    });
    return b.done(70);
  });
}

/**
 * The response ℟ (an R with a stroke through its leg), to stand with EB Garamond's versicle ℣ before a suggested
 * reply. Anchor: baseline-left; `size` is the font size it matches (40-46 pu, as ℣ is set; its cap is 0.66 of it).
 * Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function response(ctx, x, y, size, ink) {
  const g = responseGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- triangles (a change up or down)

/** @param {number} size @param {boolean} down */
function triangleGeo(size, down) {
  return cached(`triangle|${snap(size)}|${down ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, down ? 'tri-down' : 'tri-up', { jit: 0.5 });
    const H = 84;
    /** @param {number} y */
    const Y = (y) => (down ? -H - y : y);
    b.poly([5, Y(-1), 27, Y(-38), 50, Y(-H + 1), 73, Y(-38), 95, Y(-1), 50, Y(0.6)]);
    // the strokes that drew it: the two sides and the foot
    b.stroke(line(5, Y(-1.5), 50, Y(-H + 1.5)), 7, { tip: [0.5, 0.75] });
    b.stroke(line(50, Y(-H + 1.5), 95, Y(-1.5)), 7, { tip: [0.75, 0.5] });
    b.stroke(line(5, Y(-0.8), 95, Y(-0.8)), 6, { tip: [0.6, 0.6] });
    return b.done(100);
  });
}

/**
 * A small triangle for a change: pointing up (a rise) or down (a fall), solid, inked by pen. Anchor: baseline-left;
 * `size` is its width (18-24 pu); it stands 0.84 of that tall, about an x-height. Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ dir?: 'up' | 'down' }} [opts]
 */
export function triangle(ctx, x, y, size, ink, opts = {}) {
  const g = triangleGeo(size, opts.dir === 'down');
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- the crescent moon

/** @param {number} size */
function moonGeo(size) {
  return cached(`moon|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'moon', { jit: 0.25 });
    // the outer circle and an inner one set toward the upper right: a crescent, horns to the right
    const [ox, oy, orad] = [50, -50, 48];
    const [ix, iy, irad] = [69, -56, 40];
    const dx = ix - ox;
    const dy = iy - oy;
    const dd = Math.hypot(dx, dy);
    const a = (orad * orad - irad * irad + dd * dd) / (2 * dd);
    const hh = Math.sqrt(Math.max(0, orad * orad - a * a));
    const mx = ox + (a * dx) / dd;
    const my = oy + (a * dy) / dd;
    const pA = [mx - (hh * dy) / dd, my + (hh * dx) / dd];
    const pB = [mx + (hh * dy) / dd, my - (hh * dx) / dd];
    const [top, bot] = pA[1] < pB[1] ? [pA, pB] : [pB, pA];
    const pts = [];
    const a0 = Math.atan2(top[1] - oy, top[0] - ox);
    let a1 = Math.atan2(bot[1] - oy, bot[0] - ox);
    // the outer edge goes the long way round, by the left
    while (a1 > a0 - 1e-9) a1 -= Math.PI * 2;
    for (let i = 0; i <= 48; i++) {
      const an = a0 + ((a1 - a0) * i) / 48;
      pts.push(ox + Math.cos(an) * orad, oy + Math.sin(an) * orad);
    }
    const b0 = Math.atan2(bot[1] - iy, bot[0] - ix);
    let b1 = Math.atan2(top[1] - iy, top[0] - ix);
    while (b1 < b0 + 1e-9) b1 += Math.PI * 2;
    for (let i = 1; i < 48; i++) {
      const an = b0 + ((b1 - b0) * i) / 48;
      pts.push(ix + Math.cos(an) * irad, iy + Math.sin(an) * irad);
    }
    b.poly(pts);
    return b.done(94);
  });
}

/**
 * A crescent moon (☾), its horns to the right, solid. For night lines. Anchor: baseline-left; `size` is its height
 * (28-32 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function moon(ctx, x, y, size, ink) {
  const g = moonGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- the four-point star and the bell

/** @param {number} size */
function starGeo(size) {
  return cached(`star|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'star', { jit: 0.25 });
    const cx = 40;
    const cy = -50;
    /** @type {[number, number][]} */
    const rays = [
      [0, -50],
      [40, 0],
      [0, 50],
      [-40, 0],
    ];
    // from tip to tip, each edge drawn in toward the middle (the nearer its handles lie to it, the finer the rays)
    const f = 0.54;
    const d = [cx + rays[0][0], cy + rays[0][1]];
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = rays[i];
      const [bx, by] = rays[(i + 1) % 4];
      d.push(cx + ax * (1 - f), cy + ay * (1 - f), cx + bx * (1 - f), cy + by * (1 - f), cx + bx, cy + by);
    }
    b.fill(d, 'ink', true);
    return b.done(80);
  });
}

/**
 * A four-pointed star (✦), solid, its rays drawn in to a waist. For reminders. Anchor: baseline-left; `size` is its
 * height (28-32 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function star(ctx, x, y, size, ink) {
  const g = starGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

/** @param {number} size */
function bellGeo(size) {
  return cached(`bell|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'bell', { jit: 0.3 });
    b.fill(
      curve(
        [
          42, -84, 35, -77, 31.6, -61, 29.8, -43, 23.4, -27.6, 13, -19.6, 50, -14.6, 87, -19.6, 76.6, -27.6, 70.2, -43,
          68.4, -61, 65, -77, 58, -84, 50, -86,
        ],
        true,
      ),
      'wash',
      true,
    );
    // the crown's loop
    b.stroke(curve([44.4, -85.6, 43.4, -93, 50, -97.4, 56.6, -93, 55.6, -85.6]), 4, { tip: [0.6, 0.6] });
    // the two flanks, flaring to the lip
    b.stroke(curve([44, -85.4, 35.2, -78, 31.8, -60, 29.8, -42, 23.4, -27.8, 12.4, -19.6]), 5.6, {
      taper: [0.1, 0.15],
      tip: [0.5, 0.5],
    });
    b.stroke(curve([56, -85.4, 64.8, -78, 68.2, -60, 70.2, -42, 76.6, -27.8, 87.6, -19.6]), 5.6, {
      taper: [0.1, 0.15],
      tip: [0.5, 0.5],
    });
    b.stroke(curve([43, -85.6, 50, -87.4, 57, -85.6]), 4, {});
    // the lip, and a band above it
    b.stroke(curve([12, -19.8, 30, -13.4, 50, -12.6, 70, -13.4, 88, -19.8]), 5, { tip: [0.6, 0.6] });
    b.stroke(curve([26.4, -32.2, 38, -29.6, 50, -29, 62, -29.6, 73.6, -32.2]), 1.8, {
      hair: 1.2,
      taper: [0.2, 0.2],
      tip: [0.3, 0.3],
    });
    // the clapper
    b.dot(50, -7.4, 6.2);
    return b.done(100);
  });
}

/**
 * A small hand bell with its clapper. For reminders. Anchor: baseline-left; `size` is its height (28-32 pu).
 * Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ wash?: number }} [opts]
 */
export function bell(ctx, x, y, size, ink, opts = {}) {
  const g = bellGeo(size);
  paint(ctx, x, y, g, ink, opts.wash ?? WASH * 1.4);
  return g.adv;
}

// ---------------------------------------------------------------- notes: square notation, and the player

/** A square note, as one stroke of a nib held nearly flat: straight sides, its head and foot at the nib's slant.
 * @param {Pen} b @param {number} x its left @param {number} y its middle @param {number} s its side */
function punctum(b, x, y, s) {
  const h = s * 0.48;
  const sl = s * 0.07;
  b.poly([
    x,
    y - h + sl,
    x + s * 0.5,
    y - h - sl * 0.1,
    x + s,
    y - h - sl,
    x + s,
    y + h - sl,
    x + s * 0.5,
    y + h - sl * 0.1,
    x,
    y + h + sl,
  ]);
}

/** @param {string | undefined} k @returns {'virga' | 'pair' | 'minim'} */
const neumeKind = (k) => (k === 'minim' || k === 'pair' ? k : 'virga');

/** @param {number} size @param {'virga' | 'pair' | 'minim'} kind @param {boolean} staff */
function neumeGeo(size, kind, staff) {
  return cached(`neume|${snap(size)}|${kind}|${staff ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, `neume-${kind}`, { jit: 0.22 });
    if (kind === 'minim') {
      // a fifteenth-century note: a lozenge head, its stem up, a flag (a semiminim, as a ♪ is)
      b.poly([4, -21, 18.6, -38.6, 33.4, -21, 18.6, -3.4]);
      b.stroke(curve([31.4, -23, 31.6, -50, 31.2, -78, 31, -99]), 4.2, { ang: 10, tip: [0.8, 1] });
      b.stroke(curve([31, -99, 38, -93, 48, -84, 49.4, -72, 43.6, -62.6]), 6.4, {
        ang: 30,
        taper: [0.1, 0.4],
        tip: [0.8, 0.15],
      });
    } else if (kind === 'pair') {
      // two square notes rising: a punctum, and a virga a third above it
      punctum(b, 4, -40, 34);
      punctum(b, 44, -80, 34);
      b.stroke(curve([75.4, -82, 75.6, -60, 75.4, -36, 75.2, -14]), 2.8, { ang: 6, taper: [0, 0.4], tip: [1, 0.3] });
    } else if (staff) {
      // a virga in the top space of a four-line staff, its stem down through two spaces
      for (const y of [-94, -66, -38, -10]) b.stroke(line(-4, y, 62, y + 0.5), 1.2, { hair: 1.1, ang: 0, wob: 0.02 });
      punctum(b, 17, -80, 27);
      b.stroke(curve([41.2, -82, 41.4, -64, 41.2, -44, 41, -27]), 3.4, { ang: 6, taper: [0, 0.4], tip: [1, 0.3] });
    } else {
      // a square note with its stem down from its right side, a virga
      punctum(b, 4, -78, 42);
      b.stroke(curve([43.4, -80, 43.6, -56, 43.4, -26, 43, -1]), 2.8, { ang: 6, taper: [0, 0.4], tip: [1, 0.3] });
    }
    if (staff && kind === 'minim') {
      for (const y of [-95, -66, -37, -8]) b.stroke(line(-10, y, 62, y + 0.6), 1.2, { hair: 1.1, ang: 0, wob: 0.02 });
    }
    return b.done(kind === 'pair' ? 84 : staff ? 66 : kind === 'minim' ? 56 : 52);
  });
}

/**
 * A note for a music pick in its line: `kind` 'virga' (default; the square note with its stem, as chant is written),
 * 'pair' (a punctum and a virga a third above it: two notes rising, which read as music more readily than one), or
 * 'minim' (the fifteenth century's own measured note: a lozenge with its stem up and a flag, a ♪ to modern eyes);
 * `staff` sets a virga or a minim on four short staff lines. Anchor: baseline-left; `size` is its height (30-36 pu).
 * Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ kind?: 'virga' | 'pair' | 'minim', staff?: boolean }} [opts]
 */
export function neume(ctx, x, y, size, ink, opts = {}) {
  const g = neumeGeo(size, neumeKind(opts.kind), !!opts.staff);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

/**
 * Where a chant staff's notes fall: the staff spans [0, w] from its anchor; the clef sits at its head and the notes
 * between x0 and x1, `count` of them `step` apart, each `head` wide. Pure, for hit testing: a tap at x seeks to
 * (x - x0) / (x1 - x0).
 * @param {number} w the staff's length (pu) @param {number} sp the space between two staff lines (pu)
 * @param {number} n how many values there are
 */
export function chantLayout(w, sp, n) {
  const head = sp * 0.9;
  const x0 = sp * 2.2;
  const room = Math.max(head, w - x0 - sp * 0.4);
  const fit = Math.max(1, Math.floor((room - head) / (head * 1.35)) + 1);
  const count = Math.max(1, Math.min(n, fit));
  const step = count > 1 ? Math.min(head * 2.8, (room - head) / (count - 1)) : 0;
  return { x0, x1: x0 + step * (count - 1) + head, step, count, head };
}

/** Resamples values to n by taking the largest in each run. @param {number[]} v @param {number} n */
function bucket(v, n) {
  if (v.length <= n) return v.slice();
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * v.length) / n);
    const z = Math.max(a + 1, Math.floor(((i + 1) * v.length) / n));
    let m = 0;
    for (let j = a; j < z; j++) m = Math.max(m, v[j]);
    out.push(m);
  }
  return out;
}

/** The staff's lines, its clef and notes, built once for a memo. @param {number} w @param {number} sp
 * @param {number[]} values */
function staffGeo(w, sp, values) {
  const L = chantLayout(w, sp, values.length);
  const v = bucket(values, L.count).map((x) => Math.round(clamp(x, 0, 1) * 8));
  return cached(`staff|${snap(w)}|${snap(sp)}|${v.join('')}`, () => {
    const k = sp / 25;
    const W = w / k;
    // four lines ruled by hand, apart from the notes, so they can be another ink
    const lines = new Pen(k, 'staff-lines', { jit: 0.16 });
    for (let i = 0; i < 4; i++) lines.stroke(line(0, i * 25, W, i * 25 + 0.3), 1.4, { hair: 1.2, ang: 0, wob: 0.03 });
    const b = new Pen(k, `staff${v.length}`, { jit: 0.2 });
    const head = L.head / k;
    // the C clef on the second line from the top, as square notation sets it
    const cx = 9;
    punctum(b, cx, 25 - 7.4, head * 0.7);
    punctum(b, cx, 25 + 7.4, head * 0.7);
    b.stroke(line(cx + 1.4, 25 - 14.6, cx + 1.6, 25 + 14.6), 3.6, { ang: 8 });
    for (let i = 0; i < v.length; i++) {
      // nine places: under the staff, on each line and in each space, and over it
      const pos = v[i] - 1;
      const x = (L.x0 + i * L.step) / k;
      const y = 75 - pos * 12.5;
      punctum(b, x, y, head);
      const prev = i > 0 ? v[i - 1] : -1;
      const next = i < v.length - 1 ? v[i + 1] : -1;
      // where the voice peaks, the note takes a stem: a virga
      if (v[i] > prev && v[i] > next && pos > 1) {
        b.stroke(line(x + head - 1.2, y, x + head - 1, y + 36), 3, { ang: 6, taper: [0, 0.45], tip: [1, 0.3] });
      }
    }
    return { notes: b.done(W), lines: lines.done(W) };
  });
}

/** The play head: a tall virga through the staff. @param {number} sp */
function playHeadGeo(sp) {
  return cached(`playhead|${snap(sp)}`, () => {
    const b = new Pen(sp / 25, 'playhead', { jit: 0.16 });
    punctum(b, -9, -27, 18);
    b.stroke(curve([8.4, -32, 8.8, 10, 8.6, 60, 8.2, 99]), 3.4, { ang: 6, taper: [0, 0.3], tip: [1, 0.35] });
    return b.done(0);
  });
}

/**
 * A voice memo as chant: four red staff lines, a C clef, the memo's loudness as square notes (puncta, and virgae
 * where it peaks), the played notes in their own ink, and a red virga for the play head. Anchor: the left end of the
 * TOP staff line; `w` the staff's length, `sp` the space between its lines (the staff is 3 sp tall, the play head
 * reaches about 1.5 sp above it and 1 sp below; 14-18 pu suits a memo). `values` are 0..1 loudness peaks, any count:
 * they are fitted to the staff. Returns the notes' span (pu from x) for seeking; see chantLayout.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} w @param {number} sp @param {number[]} values
 * @param {string} ink the staff lines' ink (and the head's and played notes' unless given)
 * @param {{ notes?: string, played?: string, head?: string, progress?: number | null }} [opts] `progress` 0..1 shows
 *   the play head (null or absent: none)
 */
export function chantStaff(ctx, x, y, w, sp, values, ink, opts = {}) {
  const vals = values.length ? values : [0];
  const g = staffGeo(w, sp, vals);
  const L = chantLayout(w, sp, vals.length);
  paint(ctx, x, y, g.lines, ink, 0);
  const notesInk = opts.notes ?? ink;
  const p = opts.progress;
  const hx = p == null ? 0 : L.x0 + (L.x1 - L.x0 - L.head) * clamp(p, 0, 1) + L.head * 0.5;
  if (p == null || !opts.played || opts.played === notesInk) {
    paint(ctx, x, y, g.notes, notesInk, 0);
  } else {
    // the played notes in their ink: the same notes, cut at the play head
    for (const [ink2, x0, x1] of /** @type {[string, number, number][]} */ ([
      [opts.played, -sp * 2, hx],
      [notesInk, hx, w + sp * 2],
    ])) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + x0, y - sp * 4, x1 - x0, sp * 11);
      ctx.clip();
      paint(ctx, x, y, g.notes, ink2, 0);
      ctx.restore();
    }
  }
  if (p != null) paint(ctx, x + hx - (L.head * 0.5 + sp * 0.02), y, playHeadGeo(sp), opts.head ?? ink, 0);
  return { x0: L.x0, x1: L.x1 };
}

/** @param {number} size @param {'play' | 'pause' | 'stop'} kind */
function playerGeo(size, kind) {
  return cached(`player|${snap(size)}|${kind}`, () => {
    const b = new Pen(snap(size) / 100, `player-${kind}`, { jit: 0.35 });
    if (kind === 'play') {
      b.poly([14, -98, 56, -73, 94, -50, 56, -27, 14, -2, 17, -50]);
      b.stroke(curve([14.6, -97, 16.4, -66, 16.4, -34, 14.6, -3]), 9, { ang: 20, tip: [0.6, 0.6] });
      b.stroke(line(16, -96, 93, -50.6), 5, { tip: [0.5, 0.4] });
      b.stroke(line(93, -49.4, 16, -4), 5, { tip: [0.4, 0.5] });
    } else if (kind === 'pause') {
      for (const x0 of [16, 58]) {
        b.stroke(curve([x0 + 12, -97, x0 + 12.6, -66, x0 + 12.6, -34, x0 + 12, -3]), 25, {
          ang: 12,
          tip: [1, 1],
          wob: 0.03,
        });
      }
    } else {
      punctum(b, 11, -50, 78);
    }
    return b.done(100);
  });
}

/**
 * The memo's player marks in the square notes' idiom: `play` (a pen triangle), `pause` (two virga stems), `stop`
 * (a punctum, the square note itself). Anchor: baseline-left; `size` is their height (26-34 pu). Returns the advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ kind?: 'play' | 'pause' | 'stop' }} [opts]
 */
export function player(ctx, x, y, size, ink, opts = {}) {
  const g = playerGeo(size, opts.kind === 'pause' ? 'pause' : opts.kind === 'stop' ? 'stop' : 'play');
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- ×, and arrows up and down

/** @param {number} size */
function crossGeo(size) {
  return cached(`cross|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'cross', { jit: 0.45 });
    b.stroke(curve([17, -83, 40, -60, 62, -37.6, 84, -16]), 14, { taper: [0.2, 0.25], tip: [0.3, 0.25] });
    b.stroke(curve([82, -85, 62, -62.6, 39, -38.6, 18, -15]), 9, { ang: 8, taper: [0.2, 0.3], tip: [0.25, 0.2] });
    return b.done(100);
  });
}

/**
 * A × written as two pen strokes, the first broad and the second finer, for taking something away. Anchor:
 * baseline-left; `size` is its box (26-34 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function cross(ctx, x, y, size, ink) {
  const g = crossGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

/** @param {number} size @param {boolean} down */
function arrowGeo(size, down) {
  return cached(`arrow|${snap(size)}|${down ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, down ? 'arrow-down' : 'arrow-up', { jit: 0.35 });
    /** @param {number} y */
    const Y = (y) => (down ? -100 - y : y);
    // the shaft, a little sinuous, swelling toward the head
    b.stroke(curve([40, Y(-2), 39, Y(-24), 41, Y(-46), 40, Y(-66)]), 6.4, { ang: 30, taper: [0.5, 0], tip: [0.3, 1] });
    // the head: a lance-head, its barbs drawn back
    b.fill(
      [
        40,
        Y(-100),
        44,
        Y(-90),
        52,
        Y(-77),
        62,
        Y(-63),
        52,
        Y(-66.4),
        46,
        Y(-67.4),
        40,
        Y(-71.4),
        34,
        Y(-67.4),
        28,
        Y(-66.4),
        18,
        Y(-63),
        28,
        Y(-77),
        36,
        Y(-90),
        40,
        Y(-100),
      ],
      'ink',
      true,
    );
    b.stroke(curve([40, Y(-99), 36, Y(-88), 27, Y(-75), 18.6, Y(-63.6)]), 3.4, { tip: [1, 0.5] });
    b.stroke(curve([40, Y(-99), 44, Y(-88), 53, Y(-75), 61.4, Y(-63.6)]), 4, { tip: [1, 0.5] });
    return b.done(80);
  });
}

/**
 * An arrow written with the pen, pointing up (to the one before) or down (to the one after). Anchor: baseline-left;
 * `size` is its height (28-34 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ dir?: 'up' | 'down' }} [opts]
 */
export function arrow(ctx, x, y, size, ink, opts = {}) {
  const g = arrowGeo(size, opts.dir === 'down');
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- nota and quaere

/** @param {number} size */
function notaGeo(size) {
  return cached(`nota|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'nota', { jit: 0.3 });
    // o: a loop that the N's first stem is drawn out of
    b.stroke(
      curve([14.6, -60, 9, -63.6, 6.4, -71, 9.6, -79.4, 17.6, -81, 23.6, -75.6, 22.6, -67.6, 16.6, -61.6, 13.4, -58]),
      4.6,
      {
        taper: [0.15, 0],
        tip: [0.4, 1],
      },
    );
    // N: the first stem, down to a little foot
    b.stroke(curve([13.4, -58.6, 13, -40, 12.8, -14, 12, -2, 7.6, 2]), 7, { taper: [0, 0.14], tip: [1, 0.35] });
    // its diagonal, broad
    b.stroke(curve([14.6, -57, 24, -39, 35, -19, 45, -1.4]), 9, { taper: [0.12, 0.1], tip: [0.5, 0.7] });
    // the second stem, carried up as the t and crossed
    b.stroke(curve([45.4, -1, 45.8, -32, 46.2, -66, 47.6, -100]), 5, { taper: [0.08, 0.35], tip: [0.8, 0.2] });
    b.stroke(curve([33, -73, 42, -74.4, 51, -75.4, 60, -77]), 4.6, { ang: 60, taper: [0.25, 0.3], tip: [0.3, 0.3] });
    // a, hung from the foot of the t
    b.stroke(curve([66.4, -20.6, 59, -23, 51.6, -18, 51.4, -8.4, 55.6, -1.8, 62.4, -3.6, 66.6, -12.6]), 5, {
      tip: [0.6, 0.6],
    });
    b.stroke(curve([67.2, -22.2, 66.4, -12, 66.6, -3.4, 71, -0.6, 75.6, -3.2]), 5.2, {
      taper: [0.1, 0.35],
      tip: [0.6, 0.2],
    });
    return b.done(80);
  });
}

/**
 * The nota monogram (o, N, t and a in one figure), the reader's "mark this" in the margin. Anchor: baseline-left;
 * `size` is its height (44-56 pu in the margin; it is 0.8 of that wide). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function nota(ctx, x, y, size, ink) {
  const g = notaGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

/** @param {number} size */
function quaereGeo(size) {
  return cached(`quaere|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'quaere', { jit: 0.3 });
    b.stroke(
      curve([43, -45, 34.6, -51.6, 22, -50, 12.8, -37, 11.2, -21, 16.8, -5.4, 27, -2.6, 37.6, -10, 42.6, -22]),
      7.2,
      {
        taper: [0.1, 0.2],
        tip: [0.4, 0.5],
      },
    );
    b.stroke(curve([45, -52, 44, -30, 42, -2, 39.4, 22, 37.6, 30]), 8, { taper: [0.08, 0.1], tip: [0.5, 0.6] });
    b.stroke(curve([30.4, 29.6, 38.4, 30, 46, 28.2, 51, 24.2]), 3.6, { ang: 70, taper: [0.3, 0.3], tip: [0.3, 0.3] });
    b.point(59, -5, 10);
    return b.done(68);
  });
}

/**
 * "q." for quaere, the reader's "ask about this" in the margin, written as the nota is. Anchor: baseline-left;
 * `size` is the font size it stands with (36-46 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 */
export function quaere(ctx, x, y, size, ink) {
  const g = quaereGeo(size);
  paint(ctx, x, y, g, ink, 0);
  return g.adv;
}

// ---------------------------------------------------------------- the candle

/** @param {number} size @param {number} lit 0..6 @param {number} sway 0..7 */
function candleGeo(size, lit, sway) {
  return cached(`candle|${snap(size)}|${lit}|${sway}`, () => {
    const b = new Pen(snap(size) / 100, 'candle', { jit: 0.28 });
    // the candlestick's pan and foot
    b.stroke(curve([17, -11.6, 32, -7, 50, -6, 68, -7, 83, -11.6]), 4.2, { tip: [0.5, 0.5] });
    b.stroke(curve([17.4, -12, 30, -15.6, 50, -16.2, 70, -15.6, 82.6, -12]), 2, { hair: 1.2, tip: [0.5, 0.5] });
    b.stroke(curve([40.6, -6, 37.6, -2.4, 34, -0.6, 50, -0.2, 66, -0.6, 62.4, -2.4, 59.4, -6]), 3.4, {
      tip: [0.6, 0.6],
    });
    // the candle, its melted rim and a run of wax
    b.fill(
      curve(
        [40.4, -15, 40.2, -34, 40.4, -50.6, 45, -53, 50, -51.6, 55, -52.6, 59.6, -49.6, 59.6, -34, 59.6, -15],
        true,
      ),
      'wash',
      true,
    );
    b.stroke(curve([40.4, -15.6, 40.2, -34, 40.4, -50.8]), 4.6, { tip: [0.6, 0.8] });
    b.stroke(curve([59.6, -15.6, 59.6, -34, 59.8, -49.6]), 4.6, { tip: [0.6, 0.8] });
    b.stroke(curve([40.2, -50.8, 45, -53.4, 50, -51.8, 55, -53, 60, -49.6]), 2.8, { tip: [0.6, 0.6] });
    b.stroke(curve([57.6, -50.6, 58.2, -44.6, 56.8, -40, 57.8, -37.6]), 2.4, {
      hair: 1.2,
      taper: [0.2, 0.3],
      tip: [0.4, 0.7],
    });
    // the wick
    b.stroke(curve([50, -52.2, 49.6, -55.4, 50.6, -58.6]), 2, { hair: 1.25, tip: [0.8, 0.5] });
    if (lit > 0) {
      const f = lit / 6;
      if (f < 0.25) {
        // the spark, as the wick takes
        b.dot(50.8, -61.6, 3);
        for (const [dx, dy] of [
          [-7, -3.4],
          [7, -4.4],
          [0.4, -9],
        ]) {
          b.stroke(line(50.8 + dx * 0.6, -61.6 + dy * 0.6, 50.8 + dx * 1.3, -61.6 + dy * 1.3), 1.6, {
            hair: 1.15,
            tip: [0.4, 0.4],
          });
        }
      } else {
        const sw = Math.sin((sway / 8) * Math.PI * 2) * 3 * f;
        const y0 = -57.6;
        const top = y0 - 42 * f;
        const wide = 6 + 4 * f;
        const mid = y0 - 12 * f - 3;
        const flame = [
          50.4,
          y0,
          50 - wide * 0.9,
          y0 - 5 * f - 2,
          50 - wide,
          mid,
          50 - wide * 0.45 + sw * 0.5,
          (mid + top) / 2,
          50.6 + sw,
          top,
          50 + wide * 0.55 + sw * 0.5,
          (mid + top) / 2,
          50 + wide + 0.6,
          mid,
          50 + wide * 0.9,
          y0 - 5 * f - 2,
        ];
        b.fill(curve(flame, true), 'wash', true);
        b.stroke(curve([...flame, 50.4, y0]), 2.6, { hair: 1.2, tip: [0.6, 0.6] });
        if (f > 0.5) {
          // the flame's bright core, inked as a scribe would show it: a small solid tongue
          const ct = y0 - (y0 - top) * 0.5;
          b.fill(
            curve([50.4, y0 - 2, 47.4, y0 - 6, 47.8, ct + 6, 50.6 + sw * 0.4, ct, 53.2, ct + 6, 53.4, y0 - 6], true),
            'ink',
            true,
          );
        }
      }
    }
    return b.done(100);
  });
}

/**
 * A small candle on its stick, being lit: `lit` 0 is unlit, a little is the spark as the wick takes, 1 is the full
 * flame; `t` (seconds) makes the flame lean as flames do (eight steps a cycle). For waking. Anchor: baseline-left;
 * `size` is its height (44-56 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ lit?: number, t?: number, wash?: number }} [opts]
 */
export function candle(ctx, x, y, size, ink, opts = {}) {
  const lit = Math.round(clamp(opts.lit ?? 1, 0, 1) * 6);
  const sway = lit > 1 ? Math.floor(((opts.t ?? 0) * 3) % 8) : 0;
  const g = candleGeo(size, lit, sway);
  paint(ctx, x, y, g, ink, opts.wash ?? WASH);
  return g.adv;
}

// ---------------------------------------------------------------- the foot's tools: attach, voice, find

/** @param {number} size */
function attachGeo(size) {
  return cached(`attach|${snap(size)}`, () => {
    const b = new Pen(snap(size) / 100, 'attach', { jit: 0.35 });
    // a leaf tipped in, a little askew, its corner turned down, pinned at its head
    b.fill(curve([24, -85, 64, -90, 80, -76.6, 84, -14, 28, -9], true, 0.4), 'wash', true);
    b.fill(curve([64.6, -89.6, 66, -82, 67.8, -77, 79.6, -77], true, 0.4), 'shade', true);
    b.stroke(curve([24, -85.4, 44, -87.6, 64.6, -90]), 3.2, { tip: [0.7, 0.7] });
    b.stroke(curve([24, -85, 26, -47, 28.2, -9.4]), 4.4, { tip: [0.7, 0.7] });
    b.stroke(curve([27.8, -9, 56, -11.4, 84.4, -14.2]), 3.8, { tip: [0.7, 0.7] });
    b.stroke(curve([84.2, -14.4, 82, -45, 79.8, -76.8]), 4.4, { tip: [0.7, 0.7] });
    // the turned corner
    b.stroke(curve([64.6, -90, 65.8, -82.6, 67.6, -77, 80, -76.8]), 2.6, { hair: 1.2, tip: [0.6, 0.6] });
    b.stroke(line(64.8, -89.6, 79.8, -77), 2.2, { hair: 1.2, tip: [0.6, 0.6] });
    // lines written on it
    for (const [y, x1] of [
      [-64, 66],
      [-51, 72],
      [-38, 70],
      [-25, 57],
    ]) {
      b.stroke(line(35, y, x1, y - 2), 1.5, { hair: 1.15, taper: [0.15, 0.2], tip: [0.4, 0.3] });
    }
    // the pin: through the leaf's head and out again
    b.dot(12.6, -98.6, 4.8);
    b.stroke(line(14.6, -96.4, 27.4, -84.2), 2.4, { hair: 1.3, tip: [1, 0.8] });
    b.stroke(line(33.6, -78.4, 40.4, -72), 2, { hair: 1.25, tip: [0.8, 0.2] });
    return b.done(100);
  });
}

/** @param {number} size @param {boolean} active */
function voiceGeo(size, active) {
  return cached(`voice|${snap(size)}|${active ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, 'voice', { jit: 0.35 });
    // a horn: narrow at the mouthpiece, swelling along its curve to the bell
    b.fill(
      curve([10, -41, 32, -38, 54, -46, 72, -62, 82, -74, 92, -54, 94, -46, 78, -36, 56, -24, 32, -25, 10, -33], true),
      'wash',
      true,
    );
    b.stroke(curve([9.6, -41.4, 32, -38.6, 54, -46.6, 72, -62.4, 81.6, -74]), 4.4, { taper: [0.1, 0], tip: [0.5, 1] });
    b.stroke(curve([9.6, -33.2, 32, -25.2, 56, -24.4, 78, -36.4, 94.2, -46.4]), 5.2, {
      taper: [0.1, 0],
      tip: [0.5, 1],
    });
    // the bell's mouth
    b.stroke(curve([81.4, -74.6, 89, -71, 95, -60, 94.4, -46.6]), 4.8, { tip: [0.8, 0.8] });
    b.stroke(curve([81.4, -74.4, 84.6, -64, 90, -53, 94.4, -46.8]), 1.8, { hair: 1.2, tip: [0.6, 0.6] });
    // the mouthpiece and two bands
    b.stroke(line(7.4, -44.4, 7.4, -30.4), 4, { ang: 20 });
    b.stroke(curve([30.4, -38.4, 31.6, -32, 31, -25.4]), 2.4, { hair: 1.2 });
    b.stroke(curve([54.6, -46.6, 57.6, -36, 56.6, -24.8]), 2.4, { hair: 1.2 });
    if (active) {
      for (const r of [8, 16]) {
        b.stroke(curve([96 + r * 0.45, -76 - r * 0.45, 99 + r * 0.85, -61, 98 + r * 0.55, -45 + r * 0.25]), 2.2, {
          hair: 1.2,
          taper: [0.3, 0.3],
          tip: [0.2, 0.2],
        });
      }
    }
    return b.done(100);
  });
}

/** @param {number} size @param {boolean} active */
function findGeo(size, active) {
  return cached(`find|${snap(size)}|${active ? 1 : 0}`, () => {
    const b = new Pen(snap(size) / 100, 'find', { jit: 0.3 });
    const [cx, cy, r] = [42, -58, 29];
    if (active) b.fill(curve(ring(cx, cy, r - 2, r - 2, 12), true), 'wash', true);
    // the lens's rim: a broad ring, and a fine one inside it
    b.stroke(
      curve([
        ...ring(cx, cy, r, r, 12, -Math.PI * 0.75),
        cx + Math.cos(-Math.PI * 0.75) * r,
        cy + Math.sin(-Math.PI * 0.75) * r,
      ]),
      6,
      {
        tip: [1, 1],
        wob: 0.04,
      },
    );
    const ri = r - 6.4;
    b.stroke(
      curve([
        ...ring(cx, cy, ri, ri, 12, -Math.PI * 0.75),
        cx + Math.cos(-Math.PI * 0.75) * ri,
        cy + Math.sin(-Math.PI * 0.75) * ri,
      ]),
      1.3,
      {
        hair: 1.1,
        wob: 0.02,
      },
    );
    // a glint, and the turned handle
    b.stroke(curve([27.6, -62.6, 29.6, -70.6, 36, -76]), 2, { hair: 1.15, taper: [0.3, 0.3], tip: [0.3, 0.3] });
    b.stroke(curve([63, -37.6, 70, -30, 78, -21.4, 86.6, -11.6]), 9.4, { ang: 50, taper: [0, 0.2], tip: [1, 0.7] });
    b.dot(88.8, -9.2, 5.4);
    return b.done(100);
  });
}

/**
 * The foot's tools as small red line drawings: `attach` (a leaf tipped in and pinned), `voice` (a horn; with
 * `active`, its sound), `find` (a reading glass; with `active`, its lens washed). Anchor: baseline-left (the foot's
 * tool line); `size` is the box (44-56 pu). Returns its advance.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} size @param {string} ink
 * @param {{ kind?: 'attach' | 'voice' | 'find', active?: boolean, wash?: number }} [opts]
 */
export function tool(ctx, x, y, size, ink, opts = {}) {
  const g = toolGeo(size, opts.kind ?? 'attach', !!opts.active);
  paint(ctx, x, y, g, ink, opts.wash ?? (opts.active ? WASH * 1.6 : WASH));
  return g.adv;
}

/** @param {number} size @param {string} kind @param {boolean} active */
function toolGeo(size, kind, active) {
  return kind === 'voice' ? voiceGeo(size, active) : kind === 'find' ? findGeo(size, active) : attachGeo(size);
}

// ---------------------------------------------------------------- the wax seal

/**
 * A wax seal for a choice (the "To be decided" card's buttons), a smaller cousin of the stamp's seal at the foot:
 * a blot of sealing wax spread a little unevenly, a raised rim, and a die's eight-pointed star pressed into it.
 * Anchor: its centre; `r` its radius (about 40 pu; the primary choice 1.08 of that). `over` draws it for the photo
 * layer (composited over the page, so it can shine); without it, it is drawn for the ink layer (multiplied over the
 * paper: colours there are what the wax does to the paper, and highlights are where less of it shows). `pressed`
 * deepens the impression (the chosen seal); `seed` varies the blot, so seals in a row differ.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} r
 * @param {{ over?: boolean, pressed?: boolean, primary?: boolean, seed?: number }} [opts]
 */
export function waxSeal(ctx, x, y, r, opts = {}) {
  const g = sealGeo(r, opts.seed ?? 0);
  const over = !!opts.over;
  const base = opts.primary ? [0.69, 0.16, 0.08] : [0.55, 0.1, 0.07];
  const dark = opts.pressed ? 0.78 : 1;
  /** @param {number[]} c @param {number} [a] */
  const rgb = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
  /** @param {number} f lighter (> 1) or darker (< 1) */
  const tone = (f) => base.map((v) => clamp(v * f * dark, 0, 1));
  ctx.save();
  ctx.translate(x, y);
  if (over) {
    // its shadow on the paper, to the lower right of the candle
    ctx.fillStyle = 'rgba(40,18,8,0.22)';
    ctx.save();
    ctx.translate(r * 0.08, r * 0.12);
    fillPolys(ctx, [g.blot], g.paths[0]);
    ctx.restore();
  }
  // the blot, lit from the upper left
  const grad = ctx.createRadialGradient(-r * 0.4, -r * 0.45, r * 0.05, 0, 0, r * 1.12);
  grad.addColorStop(0, rgb(over ? tone(1.45) : tone(1.25)));
  grad.addColorStop(0.5, rgb(tone(1)));
  grad.addColorStop(1, rgb(tone(over ? 0.62 : 0.72)));
  ctx.fillStyle = grad;
  fillPolys(ctx, [g.blot], g.paths[0]);
  // the impression: a disc pressed in, shadowed on its upper left edge and lit on its lower right
  const ir = r * 0.66;
  const pg = ctx.createLinearGradient(-ir, -ir, ir, ir);
  pg.addColorStop(0, rgb(tone(opts.pressed ? 0.52 : 0.64)));
  pg.addColorStop(0.55, rgb(tone(0.9)));
  pg.addColorStop(1, rgb(tone(over ? 1.25 : 1.12)));
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(0, 0, ir, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgb(tone(opts.pressed ? 0.74 : 0.84));
  ctx.beginPath();
  ctx.arc(r * 0.02, r * 0.02, ir * 0.9, 0, Math.PI * 2);
  ctx.fill();
  // the die's star in relief, bold enough to read at a phone's size: its shadow cast to the lower right, then each
  // ray's two facets, the one turned to the light (upper left) bright and the other dark
  /** @type {[number, number][]} */
  const starPts = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? ir * 0.3 : i % 4 ? ir * 0.6 : ir * 0.82;
    starPts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  ctx.fillStyle = rgb(tone(0.42), 0.85);
  ctx.beginPath();
  for (const [i, [px, py]] of starPts.entries()) {
    if (i) ctx.lineTo(px + r * 0.035, py + r * 0.045);
    else ctx.moveTo(px + r * 0.035, py + r * 0.045);
  }
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 16; i += 2) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const [tx, ty] = starPts[i];
    for (const side of [-1, 1]) {
      const [wx, wy] = starPts[(i + side + 16) % 16];
      const lit = -(Math.cos(a + (side * Math.PI) / 2) + Math.sin(a + (side * Math.PI) / 2)) * Math.SQRT1_2;
      const f = lit > 0 ? (over ? 1.36 : 1.2) + lit * 0.3 : 0.44 + (1 + lit) * 0.22;
      ctx.fillStyle = rgb(tone(f));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tx, ty);
      ctx.lineTo(wx, wy);
      ctx.closePath();
      ctx.fill();
    }
  }
  // the rim's edge where the die met the wax
  ctx.strokeStyle = rgb(tone(0.58), 0.9);
  ctx.lineWidth = Math.max(HAIR, r * 0.035);
  ctx.beginPath();
  ctx.arc(0, 0, ir, Math.PI * 0.75, Math.PI * 1.85);
  ctx.stroke();
  if (over) {
    // the wax's shine on the rim, to the upper left
    ctx.fillStyle = 'rgba(255,226,206,0.55)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.5, -r * 0.62, r * 0.2, r * 0.07, -0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,236,220,0.4)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.78, -r * 0.18, r * 0.05, r * 0.11, 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** The blot's outline, built once per radius and seed. @param {number} r @param {number} seed */
function sealGeo(r, seed) {
  return cached(`seal|${snap(r)}|${seed}`, () => {
    const rand = seeded(`seal${seed}`);
    const ph = [rand(), rand(), rand(), rand()].map((v) => v * Math.PI * 2);
    const n = 56;
    const blot = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const wob = 0.045 * Math.sin(3 * a + ph[0]) + 0.03 * Math.sin(5 * a + ph[1]) + 0.022 * Math.sin(9 * a + ph[2]);
      // a run of wax that spread further on one side
      const run = 0.07 * Math.max(0, Math.cos(a - ph[3])) ** 6;
      const rr = r * (1 + wob + run);
      blot[2 * i] = Math.cos(a) * rr;
      blot[2 * i + 1] = Math.sin(a) * rr;
    }
    const geo = { blot: wound(blot), paths: [/** @type {Path2D | null} */ (null)] };
    geo.paths[0] = toPath([geo.blot]);
    return geo;
  });
}

// ---------------------------------------------------------------- boxes, for layout

/**
 * A mark's ink box (pu, from its anchor) and advance, without drawing: for layout and hit rects (works in node).
 * `opts` are the mark's own (dir, kind, staff, active, lit).
 * @param {'manicule' | 'response' | 'triangle' | 'moon' | 'star' | 'bell' | 'neume' | 'player' | 'cross' | 'arrow' |
 *   'nota' | 'quaere' | 'candle' | 'tool'} name
 * @param {number} size
 * @param {{ dir?: string, kind?: string, staff?: boolean, active?: boolean, lit?: number }} [opts]
 * @returns {Box & { adv: number }}
 */
export function markBox(name, size, opts = {}) {
  const down = opts.dir === 'down';
  /** @type {Record<string, () => Geo>} */
  const make = {
    manicule: () => maniculeGeo(size, opts.dir === 'left'),
    response: () => responseGeo(size),
    triangle: () => triangleGeo(size, down),
    moon: () => moonGeo(size),
    star: () => starGeo(size),
    bell: () => bellGeo(size),
    neume: () => neumeGeo(size, neumeKind(opts.kind), !!opts.staff),
    player: () => playerGeo(size, opts.kind === 'pause' ? 'pause' : opts.kind === 'stop' ? 'stop' : 'play'),
    cross: () => crossGeo(size),
    arrow: () => arrowGeo(size, down),
    nota: () => notaGeo(size),
    quaere: () => quaereGeo(size),
    candle: () => candleGeo(size, Math.round(clamp(opts.lit ?? 1, 0, 1) * 6), 0),
    tool: () => toolGeo(size, opts.kind ?? 'attach', !!opts.active),
  };
  const g = (make[name] ?? make.cross)();
  return { ...g.box, adv: g.adv };
}
