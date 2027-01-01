// @ts-check
// The pictures on the mask tiles and in the masks' list (docs/design/EDITOR.md "The darkroom and the lens"): one small
// landscape, 3:2 as a frame of film is, under a thunderhead, with a person in it; what a mask of that kind selects lies
// under red film, as a printer's rubylith mask does. The same scene each time, so the red is all that changes, and it
// says what Sky, Background or Radial does before a word is read. The parts of a person are the same thing nearer: a
// head and shoulders, an eye, a mouth.
const NS = 'http://www.w3.org/2000/svg';
const el = (
  /** @type {string} */ tag,
  /** @type {Record<string, string | number>} */ a,
  /** @type {Node[]} */ ...kids
) => {
  const e = document.createElementNS(NS, tag);
  for (const k in a) e.setAttribute(k, String(a[k]));
  e.append(...kids);
  return e;
};

const R = '#e0363e';
/** Each part's own grey, and what it is through the red film. */
const PARTS = /** @type {Record<string, [string, string]>} */ ({
  sky: ['#4b525a', '#a3262e'],
  cloud: ['#767e87', '#c94a50'],
  sun: ['#aab0b7', '#e58a8d'],
  far: ['#363c42', '#7e1c23'],
  near: ['#23272b', '#54151a'],
  man: ['#d5d9de', R],
});
const RED = /** @type {Record<string, string[]>} */ ({
  subject: ['man'],
  sky: ['sky', 'cloud', 'sun'],
  background: ['sky', 'cloud', 'sun', 'far', 'near'],
  all: ['sky', 'cloud', 'sun', 'far', 'near', 'man'],
  luma: ['cloud', 'sun'],
  color: ['far'],
});
const SHAPES = /** @type {[string, string][]} */ ([
  ['sky', 'M0 0h84v56H0z'],
  ['sun', 'M11 14a5 5 0 1 0 10 0 5 5 0 1 0-10 0z'],
  [
    'cloud',
    'M28 9h42c4 0 6 2.5 2 4.5-5 2.5-11 2-13 6.5-1 2.5-.5 5 2 7H37c2-2 2.5-4.5 1-7-2-4-8-4-12-6.5-3-2-1-4.5 2-4.5z',
  ],
  ['far', 'M0 40L13 28l9 8 13-12 14 13 10-7 25 14v12H0z'],
  ['near', 'M0 47c20-5 50-5 84-1v10H0z'],
]);
const person = (
  /** @type {number} */ x,
  /** @type {number} */ y,
  /** @type {number} */ s,
  /** @type {string} */ fill,
) =>
  el('path', {
    transform: `translate(${x} ${y}) scale(${s})`,
    fill,
    d: 'M-3.4-15.5a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0zM-4.6 0V-7.5a4.6 4.6 0 0 1 9.2 0V0z',
  });
const line = (/** @type {string} */ d, w = 1.2, more = {}) =>
  el('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': w, ...more });
const ring = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r, w = 1.3) =>
  line(`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, w);
/** What is laid over the landscape. @type {Record<string, () => Node[]>} */
const OVER = {
  people: () => [person(31, 50, 1.15, R), person(44, 50, 1.4, R), person(56, 50, 0.95, R)],
  object: () => [
    el('path', { d: 'M36 50V38h-7l9-11h-5l8-13 8 13h-5l9 11h-7v12z', fill: R }),
    el('path', { d: 'M38 34a3 3 0 1 0 6 0 3 3 0 1 0-6 0z', fill: '#fff' }),
    ring(41, 34, 7, 1.2),
  ],
  brush: () => [
    person(57, 50, 1.45, PARTS.man[0]),
    line('M9 41C20 24 26 46 37 30S58 14 74 20', 10, { stroke: R, 'stroke-linecap': 'round', opacity: '.92' }),
    ring(74, 20, 6.5),
  ],
  linear: () => [
    person(57, 50, 1.45, PARTS.man[0]),
    fade('linearGradient', 'ly-sc-lin', { x1: 0, y1: 0, x2: 0, y2: 1 }, [
      [0, 0.95],
      [0.25, 0.95],
      [0.75, 0],
    ]),
    el('path', { d: 'M0 0h84v56H0z', fill: 'url(#ly-sc-lin)' }),
    line('M0 14H84M0 42H84', 1, { 'stroke-dasharray': '3 3' }),
  ],
  radial: () => [
    person(57, 50, 1.45, PARTS.man[0]),
    fade('radialGradient', 'ly-sc-rad', {}, [
      [0.3, 0.95],
      [1, 0],
    ]),
    el('ellipse', { cx: 34, cy: 30, rx: 25, ry: 19, fill: 'url(#ly-sc-rad)' }),
    el('ellipse', { cx: 34, cy: 30, rx: 25, ry: 19, fill: 'none', stroke: '#fff', 'stroke-width': 1.2 }),
  ],
  paste: () => [
    person(57, 50, 1.45, PARTS.man[0]),
    el('path', { d: 'M30 62L42 4l56 11-12 58z', fill: R, opacity: '.86' }),
    line('M30 62L42 4l56 11', 1.2),
  ],
};
/** A gradient of the film, thick to nothing. @param {string} tag @param {string} id @param {Record<string, number>} at @param {[number, number][]} stops */
const fade = (tag, id, at, stops) =>
  el(
    'defs',
    {},
    el(tag, { id, ...at }, ...stops.map(([o, a]) => el('stop', { offset: o, 'stop-color': R, 'stop-opacity': a }))),
  );
// nearer: a head and shoulders, an eye, a mouth
const HEAD = /** @type {[string, string, string][]} */ ([
  ['', 'M0 0h84v56H0z', '#3c4248'],
  ['clothes', 'M12 56c1-9 9-13 19-15h22c10 2 18 6 19 15z', '#5d656d'],
  ['body', 'M35 34h14v8c0 4-3 6-7 6s-7-2-7-6z', '#a9afb6'],
  ['face', 'M42 6c8 0 12 6 12 15 0 10-6 18-12 18S30 31 30 21c0-9 4-15 12-15z', '#d5d9de'],
  ['hair', 'M42 3c11 0 16 7 14 20l-3 3c0-7-2-11-6-13-6 3-12 2-15 1-1 3-1 7-1 12l-3-3C26 10 31 3 42 3z', '#23272b'],
]);
const EYE = /** @type {[string, string, string][]} */ ([
  ['', 'M0 0h84v56H0z', '#8d949b'],
  ['brows', 'M12 15C24 5 50 3 72 14c-20-5-40-4-58 4z', '#23272b'],
  ['sclera', 'M12 33C22 20 34 16 44 16s20 5 28 17C62 42 52 46 43 46S22 43 12 33z', '#e8ebee'],
  ['iris', 'M30 30a13 13 0 1 0 26 0 13 13 0 1 0-26 0z', '#4b525a'],
  ['', 'M37 30a6 6 0 1 0 12 0 6 6 0 1 0-12 0z', '#101214'],
]);
const MOUTH = /** @type {[string, string, string][]} */ ([
  ['', 'M0 0h84v56H0z', '#8d949b'],
  ['lips', 'M10 27c10-8 20-13 26-13 3 0 4 2 6 2s3-2 6-2c6 0 16 5 26 13-10 13-20 18-32 18S20 40 10 27z', '#5d656d'],
  ['teeth', 'M17 27c16-5 34-5 50 0-8 7-16 9-25 9s-17-2-25-9z', '#e8ebee'],
]);
const NEAR = /** @type {Record<string, [[string, string, string][], string[]]>} */ ({
  hair: [HEAD, ['hair']],
  face: [HEAD, ['face']],
  body: [HEAD, ['body']],
  skin: [HEAD, ['face', 'body']],
  clothes: [HEAD, ['clothes']],
  brows: [EYE, ['brows']],
  eyes: [EYE, ['sclera', 'iris']],
  iris: [EYE, ['iris']],
  sclera: [EYE, ['sclera']],
  lips: [MOUTH, ['lips']],
  teeth: [MOUTH, ['teeth']],
});

/** The picture of a kind of mask (model.js KINDS, the networks' kinds, or `paste`). @param {string} kind @returns {SVGElement} */
export function scene(kind) {
  const near = NEAR[kind],
    red = RED[kind] || [];
  const body = near
    ? near[0].map(([p, d, c]) => el('path', { d, fill: near[1].includes(p) ? R : c }))
    : [
        ...SHAPES.map(([p, d]) => el('path', { d, fill: PARTS[p][red.includes(p) ? 1 : 0] })),
        ...(OVER[kind] ? OVER[kind]() : [person(57, 50, 1.45, PARTS.man[red.includes('man') ? 1 : 0])]),
      ];
  return /** @type {SVGElement} */ (
    el(
      'svg',
      { viewBox: '0 0 84 56', class: 'ly-scene', 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid slice' },
      ...body,
    )
  );
}
