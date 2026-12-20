// The chapel's renderer in a test browser without its renders: an invented room (six blank faces, no flames, nothing
// to tap unless a test adds it) drawn through a WebGL2 stand-in that draws nothing (each frame drawn sets the
// viewport once, counted). Used by tests/chapel-frames-browser.test.mjs, tests/chapel-organ-browser.test.mjs and the
// book's (tests/chapel-book-browser.test.mjs, tests/chapel-stamp-browser.test.mjs: an open book before the eye).

/** Before anything in the page runs: the WebGL2 stand-in, and the frame loop's own animation frames (the renderer's
 * `frame`) counted while asked for and not yet run (`__most`, the most at once). The hold ring's and a playing
 * move's frames are their own, and these tests start neither.
 * Also counted: the reading still's relights (`__relit`, each ends by letting its depth go), the framebuffers held
 * (`__fbos`), a move's video frames sent up (`__uploads`), and, once a test sets `__watchBlank`, the canvas given new
 * pixels with no frame drawn into them before the page could show it (`__blank`: a black frame). A test may set
 * `__renderer` (the GPU's name, e.g. a mid-range phone's) and `__incomplete` (the still's framebuffer is never
 * complete) before the room starts, and `__onDraw()` and `__onUpload(picture)` to hear of each frame drawn and each
 * picture sent up. */
export function standIn() {
  const w = /** @type {any} */ (window);
  w.__drawn = 0;
  w.__most = 0;
  w.__relit = 0;
  w.__uploads = 0;
  w.__blank = 0;
  w.__fbos = 0;
  const RENDERER = 0x9246; // WEBGL_debug_renderer_info's UNMASKED_RENDERER_WEBGL
  /** @type {Map<string, number>} */ const enums = new Map();
  const enumOf = (/** @type {string} */ k) => {
    if (!enums.has(k)) enums.set(k, 0x9000 + enums.size);
    return enums.get(k);
  };
  const context = (/** @type {HTMLCanvasElement} */ canvas) =>
    new Proxy(
      {},
      {
        get(_, k) {
          if (typeof k !== 'string') return undefined;
          if (k === 'canvas') return canvas;
          if (/^[A-Z0-9_]+$/.test(k)) return enumOf(k);
          if (k === 'viewport')
            return () => {
              w.__drawn++;
              w.__onDraw?.();
            };
          // the last picture each live surface's canvas sent up, by its size (`640x340`: the organ's glass)
          if (k === 'texImage2D' || k === 'texSubImage2D')
            return (/** @type {any[]} */ ...a) => {
              const src = a[a.length - 1];
              if (src instanceof HTMLCanvasElement) (w.__fills ||= {})[`${src.width}x${src.height}`] = src;
              if (src instanceof HTMLVideoElement) w.__uploads++;
              w.__onUpload?.(src);
            };
          if (k === 'invalidateFramebuffer') return () => void w.__relit++;
          if (k === 'createFramebuffer') return () => (w.__fbos++, {});
          if (k === 'deleteFramebuffer') return (/** @type {any} */ f) => void (f && w.__fbos--);
          if (k === 'getShaderParameter' || k === 'getProgramParameter') return () => true;
          if (k === 'getShaderInfoLog' || k === 'getProgramInfoLog') return () => '';
          if (k === 'isContextLost') return () => false;
          if (k === 'getParameter') return (/** @type {number} */ p) => (p === RENDERER && w.__renderer) || 8192;
          if (k === 'getAttribLocation') return () => 0;
          if (k === 'checkFramebufferStatus') return () => (w.__incomplete ? 0 : enumOf('FRAMEBUFFER_COMPLETE'));
          if (k === 'getExtension') return () => ({ loseContext() {}, UNMASKED_RENDERER_WEBGL: RENDERER });
          return () => ({});
        },
      },
    );
  // the drawn canvas given new pixels: a frame must be drawn into them before the page can show them
  for (const side of ['width', 'height']) {
    const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side));
    Object.defineProperty(HTMLCanvasElement.prototype, side, {
      ...own,
      /** @this {any} @param {number} v */
      set(v) {
        own.set?.call(this, v);
        if (!this.__gl || !w.__watchBlank) return;
        const at = w.__drawn;
        queueMicrotask(() => {
          if (w.__drawn === at) w.__blank++;
        });
      },
    });
  }
  const getContext = HTMLCanvasElement.prototype.getContext;
  /** @this {any} @param {string} type @param {any} [o] */
  function standInContext(type, o) {
    if (type !== 'webgl2') return getContext.call(this, /** @type {any} */ (type), o);
    this.__gl ||= context(this);
    return this.__gl;
  }
  HTMLCanvasElement.prototype.getContext = /** @type {any} */ (standInContext);
  const ask = window.requestAnimationFrame.bind(window);
  const drop = window.cancelAnimationFrame.bind(window);
  /** @type {Set<number>} */ const open = new Set();
  window.requestAnimationFrame = (cb) => {
    if (cb.name !== 'frame') return ask(cb);
    const id = ask((ts) => {
      open.delete(id);
      cb(ts);
    });
    open.add(id);
    w.__most = Math.max(w.__most, open.size);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    open.delete(id);
    drop(id);
  };
}

/** The page a test starts the room on: a blank page of the site's own (the renderer's modules come from the site
 * as they are published), at `${base}/chapel-stand-in`. @param {import('playwright').Page} page @param {string} base */
export async function blankPage(page, base) {
  await page.route(`${base}/chapel-stand-in`, (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"></body>',
    }),
  );
  await page.goto(`${base}/chapel-stand-in`, { waitUntil: 'load' });
}

/** In the page: starts the renderer on the invented room, with `liveSurfaces` as the scene's live surfaces, and
 * keeps it as `window.__chapel` (its scene as `window.__scene`). The eye stands 1.5 m up, looking along −z.
 * @param {Record<string, { pos: number[][], uv: number[][], idx: number[] }>} liveSurfaces */
export async function inventedRoom(liveSurfaces) {
  const { createChapel } = await import('/chapel/chapel.js');
  /** @param {number[]} fwd @param {number[]} right @param {number[]} up */
  const face = (fwd, right, up) => ({ fwd, right, up });
  const scene = {
    home: [0, 1.5, 0],
    vfov: 84,
    clipSize: [1080, 2340],
    fps: 30,
    cube: {
      res: 8,
      inner: 8,
      faces: {
        px: face([1, 0, 0], [0, 0, 1], [0, 1, 0]),
        nx: face([-1, 0, 0], [0, 0, -1], [0, 1, 0]),
        py: face([0, 1, 0], [1, 0, 0], [0, 0, 1]),
        ny: face([0, -1, 0], [1, 0, 0], [0, 0, -1]),
        pz: face([0, 0, 1], [-1, 0, 0], [0, 1, 0]),
        nz: face([0, 0, -1], [1, 0, 0], [0, 1, 0]),
      },
    },
    moves: {},
    stills: {},
    hotspots: {},
    flames: [],
    live: liveSurfaces,
  };
  const grid = 3;
  const liveSpec = { groups: [], grid, room: { res: 8, inner: 8, maps: 4, maps_inner: 4 } };
  const blank = new OffscreenCanvas(2, 2);
  blank.getContext('2d')?.fillRect(0, 0, 2, 2);
  const picture = await blank.convertToBlob({ type: 'image/png' });
  const depth = new Blob([new Uint16Array(6 * grid * grid).fill(2500)]); // every wall 2.5 m away
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100vw;height:100vh';
  document.body.append(canvas);
  const chapel = await createChapel({
    canvas,
    scene: /** @type {any} */ (scene),
    live: liveSpec,
    // a test may give a path its own file first (`__blobs`: a move's video)
    blob: async (/** @type {string} */ path) =>
      /** @type {any} */ (window).__blobs?.[path] ?? (path === 'room/depth.bin' ? depth : picture),
  });
  const w = /** @type {any} */ (window);
  w.__chapel = chapel;
  w.__scene = scene;
  chapel.look(0, 0);
  const r = canvas.getBoundingClientRect();
  return { mode: chapel.mode, width: canvas.width, height: canvas.height, css: [r.width, r.height] };
}

// The open book: two pages side by side (the left one u 0 to 0.5 of the spread, the right one 0.5 to 1), 0.25 by
// 0.35 m each, 0.72 m before the eye and a little below it; uv (0, 0) is a page's lower outer corner, as the scene's.
const W = 0.25;
const H = 0.35;
const Y0 = 1.3;
const Z = -0.75;
const SPREAD = {
  pos: [
    [-W, Y0, Z],
    [0, Y0, Z],
    [0, Y0 + H, Z],
    [-W, Y0 + H, Z],
    [W, Y0, Z],
    [W, Y0 + H, Z],
  ],
  uv: [
    [0, 0],
    [0.5, 0],
    [0.5, 1],
    [0, 1],
    [1, 0],
    [1, 1],
  ],
  idx: [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2],
};

// What hours.js asks of home, stood in: an empty conversation, no Briefing kept and none to be had, no Table, every
// setting at its default (a 24-hour clock). The normal chat's own pure functions (th/chat/model.js, rich.js, using.js)
// are served as they are.
const STUBS = {
  '/th/chat/index.js': "export const current = { shown: [], slot: 'none', cards: [] };",
  '/th/pref.js': "export const pref = (k) => (k === 'appearance.clock' ? '24' : null);",
  '/th/idb.js': 'export const kv = () => ({ get: async () => null });',
  '/th/client.js':
    "export const api = { call: async () => { throw new Error('offline'); } };\nexport const signedIn = async (f) => f('t');",
  '/th/convos/data.js':
    'export const list = { threads: new Map(), at: Date.now() };\nexport const fromCache = async () => false;\nexport const refresh = async () => {};',
  '/th/convos/model.js': "export const titleOf = (t) => t.title ?? '';",
};

/** The open book and what hours.js asks of home, for the book's tests. */
export const BOOK = { W, H, Y0, Z, SPREAD, STUBS };
