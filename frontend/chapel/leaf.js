// @ts-check
// The chapel's Book of Hours as geometry (the Blender scene's numbers, chapel/blender/clips.py in the
// spaces repository): where its pages lie on the writing slope, and the right-hand leaf turning over.
// The page turn is a filmed clip; the phone draws the ink on the moving paper itself, so the leaf here
// must be the very leaf the render moved. tests/chapel-leaf.test.mjs holds the two to within a micron.
// Coordinates are the viewer's (three.js style: +Y up, -Z north); the source works in Blender's
// (+Z up, +Y north): (x, y, z) Blender = (x, -z, y) here.

const ORIGIN = [-2.9, -0.04, 0.76]; // the slope's corner at the gutter, Blender coordinates
const TILT = (14 * Math.PI) / 180; // the writing slope's tilt about Blender's Y axis
export const PAGE_W = 0.23; // one page, metres
export const PAGE_H = 0.32;
const PAGE_Z = 0.046; // the page surface above the slope, before its curl
const LEAF_GAP = 0.0006; // the turning leaf lies this far above the page beneath it
export const LEAF_NS = 48; // grid columns across the page, from the gutter
export const LEAF_NV = 12; // grid rows down the page

/** Height of the page surface above PAGE_Z at s (0 at the gutter, 1 at the fore-edge). @param {number} s */
export const pageLift = (s) => 0.016 * Math.sin(Math.PI * Math.min(1, s * 1.05) ** 0.7) - 0.004 * s ** 4;

/** @param {number} t */
export const smootherstep = (t) => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** A point in the slope's frame (x down the page toward the reader, y across the spread, z off the slope)
 * in viewer coordinates. @param {number} x @param {number} y @param {number} z @returns {[number, number, number]} */
function toView(x, y, z) {
  const c = Math.cos(TILT);
  const s = Math.sin(TILT);
  const bx = ORIGIN[0] + x * c + z * s;
  const by = ORIGIN[1] + y;
  const bz = ORIGIN[2] - x * s + z * c;
  return [bx, bz, -by];
}

/** The page's rest profile across, as segments (length, angle), from the gutter out. */
const SEG = (() => {
  /** @type {[number, number][]} */
  const seg = [];
  for (let i = 0; i < LEAF_NS; i++) {
    const y0 = (i / LEAF_NS) * PAGE_W;
    const y1 = ((i + 1) / LEAF_NS) * PAGE_W;
    const z0 = PAGE_Z + pageLift(i / LEAF_NS);
    const z1 = PAGE_Z + pageLift((i + 1) / LEAF_NS);
    seg.push([Math.hypot(y1 - y0, z1 - z0), Math.atan2(z1 - z0, y1 - y0)]);
  }
  return seg;
})();
const LEN = SEG.reduce((n, [l]) => n + l, 0);

/** The turning leaf at progress t (0: lying on the right page, 1: lying on the left one): (LEAF_NV + 1) rows
 * of (LEAF_NS + 1) points, row j at v = j / LEAF_NV (0 the bottom edge, nearest the reader), column i from the
 * gutter out, as x, y, z triples. The paper does not stretch; early in the turn the fore-edge leads, nearest
 * corner first, and late in it the edge trails. @param {number} t @param {Float32Array} [out] */
export function leafGrid(t, out = new Float32Array((LEAF_NV + 1) * (LEAF_NS + 1) * 3)) {
  const p = Math.min(Math.max(t, 0), 1);
  const a = smootherstep(p);
  const b = 0.9 * Math.sin(2 * Math.PI * p) * Math.sin(Math.PI * p) ** 0.5;
  let k = 0;
  for (let j = 0; j <= LEAF_NV; j++) {
    const v = j / LEAF_NV;
    const x = (0.5 - v) * PAGE_H;
    const lead = 1 + 0.3 * (1 - 2 * v);
    let y = 0;
    let z = PAGE_Z + LEAF_GAP;
    let acc = 0;
    out.set(toView(x, y, z), k);
    k += 3;
    for (const [l, th] of SEG) {
      const w = (acc + l / 2) / LEN;
      acc += l;
      const phi = (1 - a) * th + a * (Math.PI - th) + b * lead * w;
      y += l * Math.cos(phi);
      z += l * Math.sin(phi);
      out.set(toView(x, y, z), k);
      k += 3;
    }
  }
  return out;
}

/** The leaf's texture coordinates on its own page (u from the gutter, v from the foot: the page canvas's
 * own, so the recto's ink is the leaf's), and its triangles, wound so the front faces up while it lies flat.
 * Its back shows the same ink faintly through the paper. */
export function leafMesh() {
  const n = (LEAF_NV + 1) * (LEAF_NS + 1);
  const uv = new Float32Array(n * 2);
  for (let j = 0; j <= LEAF_NV; j++) {
    for (let i = 0; i <= LEAF_NS; i++) {
      const q = (j * (LEAF_NS + 1) + i) * 2;
      uv[q] = i / LEAF_NS;
      uv[q + 1] = j / LEAF_NV;
    }
  }
  const index = new Uint16Array(LEAF_NV * LEAF_NS * 6);
  let k = 0;
  for (let j = 0; j < LEAF_NV; j++) {
    for (let i = 0; i < LEAF_NS; i++) {
      const a = j * (LEAF_NS + 1) + i;
      index.set([a, a + 1, a + LEAF_NS + 2, a, a + LEAF_NS + 2, a + LEAF_NS + 1], k);
      k += 6;
    }
  }
  return { uv, index };
}

/** The page turn clip films only the start of the turn (the leaf is out of sight once past upright):
 * the leaf's progress at frame f of `frames`. @param {number} f @param {number} frames */
export const turnProgress = (f, frames, tEnd = 0.55) => (tEnd * f) / (frames - 1);
