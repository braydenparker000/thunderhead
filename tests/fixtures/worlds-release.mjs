// An invented release of the look Worlds Without Number (frontend/worlds/): the same packs the private bucket keeps,
// with every place's eye, the surfaces the phone writes on as plain flat sheets, one flame, one stone floor, and grey
// pictures of a few dots; the desk's with the sky marked, its light late at night, and the letter that comes to lie there. Drawn by the browser's own WebGL2 in software, so the shaders are compiled and run as they are.
import { deflateSync, gzipSync } from 'node:zlib';

/** @param {string} name @param {Buffer} data */
function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  let c = 0xffffffff;
  for (const b of body) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, data.length + 8);
  return out;
}
/** One colour, as a PNG. @param {number} w @param {number} h @param {number[]} rgba */
export function flat(w, h, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgba))]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
/** A pack: a length, a table of names and sizes, the files one after another. @param {[string, Buffer][]} files */
export function pack(files) {
  const table = Buffer.from(JSON.stringify(files.map(([n, b]) => [n, b.length])));
  const n = Buffer.alloc(4);
  n.writeUInt32LE(table.length, 0);
  return Buffer.concat([n, table, ...files.map(([, b]) => b)]);
}

/** A flat sheet between four corners (foot left, foot right, head right, head left), as a fine grid.
 * @param {number[][]} c */
function sheet(c) {
  const N = 20;
  /** @type {{ pos: number[][], uv: number[][], lit: number[][], idx: number[] }} */
  const m = { pos: [], uv: [], lit: [], idx: [] };
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const [u, v] = [i / N, j / N];
      m.pos.push(
        [0, 1, 2].map((k) => (c[0][k] * (1 - u) + c[1][k] * u) * (1 - v) + (c[3][k] * (1 - u) + c[2][k] * u) * v),
      );
      m.uv.push([u, v]);
      m.lit.push([0.6, 0.5, 0.4]);
      const a = j * (N + 1) + i;
      if (i < N && j < N) m.idx.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1);
    }
  return m;
}

/** The sheets the phone writes on, where they hang and lie in the room. */
const LIVE = {
  banner: sheet([[0.51, 0.94, 22.73], [-0.51, 0.94, 22.73], [-0.53, 3.3, 22.73], [0.53, 3.3, 22.73]]),
  studyL: sheet([[9.29, 0.92, -9.72], [9.51, 0.89, -9.51], [9.93, 1.1, -9.93], [9.72, 1.13, -10.14]]),
  painting: sheet([[-12.14, 1.16, 7], [-11.37, 1.16, 6.23], [-11.37, 2.6, 6.23], [-12.14, 2.6, 7]]),
  sheet: sheet([[-10.36, 1.07, -9.91], [-9.91, 1.07, -10.36], [-10.01, 1.5, -10.47], [-10.47, 1.5, -10.01]]),
  pageL: sheet([[-0.235, 1.215, 6.55], [0, 1.215, 6.55], [0, 1.57, 6.16], [-0.235, 1.57, 6.16]]),
  pageR: sheet([[0, 1.215, 6.55], [0.235, 1.215, 6.55], [0.235, 1.57, 6.16], [0, 1.57, 6.16]]),
};

const PLACES = {
  desk: { eye: [0, 1.74, 7.95], yaw: 0, tilt: 0, door: 0, clock: 1 },
  book: { eye: [0, 1.6953, 6.6274], yaw: 0, tilt: -48, door: 0, clock: 1 },
  hall: { eye: [0, 1.8, 21.05], yaw: 180, tilt: 0, door: 1, clock: 0 },
  organ: { eye: [-9.263, 1.42, -9.263], yaw: -45, tilt: 0, door: 0, clock: 0 },
  parlour: { eye: [-9.616, 1.62, 8.344], yaw: -45, tilt: 0, door: 0, clock: 0 },
  window: { eye: [0, 5.3, -10.5], yaw: 0, tilt: 0, door: 0, clock: 1 },
  media: { eye: [8.2, 1.85, 8.2], yaw: 135, tilt: 0, door: 0, clock: 0 },
  books: { eye: [8.2, 1.85, -8.2], yaw: 45, tilt: 0, door: 0, clock: 0 },
  icons: { eye: [0, 1.92, -10.3], yaw: 0, tilt: 0, door: 0, clock: 1 },
  dome: { eye: [0, 1.6, 0.6], yaw: 0, tilt: 0, door: 0, clock: 1 },
  clock: { eye: [0, 1.8, 3.2], yaw: 180, tilt: 0, door: 0, clock: 1 },
  gallery: { eye: [-6.62, 16.35, 6.62], yaw: 45, tilt: 0, door: 0, clock: 0 },
};

/** What the painted sheet holds: the great letters in blue and in red, and the small things of a page. */
const PAINTED = [
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((c) => [`${c}b`, `${c}r`]),
  ...['tail', 'rule', 'spray-b', 'spray-r', 'slip', 'leaf', 'gilt', 'silk-L1', 'silk-R1', 'silk-S1', 'silk-T1'],
  ...['pause', 'play', 'send', 'star', 'stop', 'voice'].map((n) => `seal-${n}`),
  ...Array.from({ length: 11 }, (_, i) => `kl${i + 2}`),
];

/** Every file of the release by its path (`room/look.bin`, `still/desk.bin`, ...). @returns {Map<string, Buffer>} */
export function inventedRelease() {
  // one square of floor, 26 m a side: four corners as 16-bit shares of its box, then two triangles
  const geometry = Buffer.alloc(4 * 8 + 4 * 4 * 4 + 12);
  for (const [i, [x, z]] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].entries()) {
    geometry.writeUInt16LE(x * 65535, i * 8);
    geometry.writeUInt16LE(z * 65535, i * 8 + 4);
    geometry.writeInt8(127, 32 + i * 4 + 1);
    geometry.writeInt8(127, 48 + i * 4);
  }
  for (const [i, n] of [0, 2, 1, 0, 3, 2].entries()) geometry.writeUInt16LE(n, 96 + i * 2);
  const look = {
    places: Object.fromEntries(Object.entries(PLACES).map(([k, p]) => [k, { ...p, seen: [1], ...(k === 'desk' ? { letter: { D: { x: 10, y: 10, w: 16, h: 16 } } } : {}) }])),
    live: LIVE,
    doors: { leafL: [1.5, 0, 13.48, 84], leafR: [-1.5, 0, 13.48, -84] },
    flames: [[1, 6, 1.2, 0.03], [-1, 6, 1.2, 0.03]],
    late: [1, 0],
    // the stair to the great window, and what the book is painted with: the same small red square for all of it
    ways: { window: Array.from({ length: 15 }, (_, i) => [-2.32 + 0.166 * i, 0.26 * i, -7.7 - 0.2 * i]) },
    hand: Object.fromEntries(PAINTED.map((n) => [n, [0, 0, 24, 24]])),
    mats: { floor: [[0.5, 0.45, 0.4], 0.7, 0, null, null, 1] },
    tex: {},
    lamps: { half: 13, cols: 4, rows: 3, lamps: [[0, 0, 6, 12, 1, 0.3]] },
    sections: [
      { mat: 'floor', nv: 4, ni: 6, lo: [-13, 0, -13], sz: [26, 0.001, 26], u0: [0, 0], us: [1, 1], wide: 0, pos: 0, nor: 32, tan: 48, uv: 64, lm: 80, idx: 96 },
    ],
  };
  const grey = flat(16, 16, [150, 130, 110, 255]);
  const face = flat(48, 48, [150, 130, 110, 255]);
  const files = new Map([
    ['room/look.bin', pack([['look.json.gz', gzipSync(JSON.stringify(look))], ['film.webp', flat(2304, 48, [128, 128, 128, 255])], ['moon.webp', grey]])],
    ['room/light.bin', pack([.../** @type {[string, Buffer][]} */ (['light', 'low', 'probe', 'probe0', 'lamps', 'sky', 'city', 'near'].map((n) => [`${n}.webp`, grey])), ['stars.json', Buffer.from('[[0,80,40,1,1,1,1]]')]])],
    ['room/plan.webp', flat(108, 240, [40, 50, 90, 255])],
    ['room/hand.webp', flat(24, 24, [150, 40, 30, 160])],
    ['room/tex.bin', pack([['none.webp', grey]])],
    ['room/room.bin', gzipSync(geometry)],
  ]);
  for (const id of Object.keys(PLACES))
    files.set(`still/${id}.bin`, pack(['N', 'E', 'S', 'W', 'U', 'D'].flatMap((k) => /** @type {[string, Buffer][]} */ ([[`${k}.webp`, face], [`${k}f.webp`, grey]]))));
  // the desk's as a real place's are: which of it is sky, what is left of its light late at night, and the letter
  const desk = ['N', 'E', 'S', 'W', 'U', 'D'].flatMap((k) => /** @type {[string, Buffer][]} */ ([
    [`${k}.webp`, face],
    [`${k}f.webp`, grey],
    [`${k}n.webp`, grey],
    ...(k === 'N' ? [[`${k}m.webp`, flat(48, 48, [255, 255, 0, 255])]] : []),
    ...(k === 'D' ? [[`${k}l.webp`, flat(16, 16, [200, 190, 170, 255])]] : []),
  ]));
  files.set('still/desk.bin', pack(desk));
  return files;
}
