// @ts-check
// The floor plan: every place of the space on one painted sheet, the building seen from above among gold stars and other
// worlds, with a small gilded picture where each thing is. A tap walks there; held, one walks there and goes in. The
// sheet comes with the release (room/plan.webp, painted from the room itself: spaces repo, worlds/py/plan.py and
// chart.py); its names are laid over it here, as buttons, so a keyboard and a screen reader have them too.

/** @typedef {import('/th/contract.js').AppId} AppId */
/** A name on the sheet: where it leads, the middle and the top of its line, whether it lies on the sky, the gilded picture
 * it goes with (its middle and how wide), and what it is called aloud. All in the sheet's own dots.
 * @typedef {{ go: string, view?: string, open?: AppId, name: string, x: number, y: number, on?: 'sky' | 'small',
 *   pic?: [number, number, number], say?: string }} Mark */

/** The sheet's size, where the middle of the dome stands on it, and its dots to a metre of the room. */
const SHEET = { w: 1080, h: 2400, x: 540, y: 1010, m: 33 };
/** Held this long, a name leads in as well (ms). */
const HOLD = 520;

/** @type {Mark[]} */
export const MARKS = [
  { go: 'book', view: 'R', name: 'Chat', x: 540, y: 1006, pic: [540, 1195, 222], say: 'Chat, the book on your desk' },
  { go: 'book', view: 'L', name: 'Briefing', x: 540, y: 1312, say: "Briefing, the book's left-hand page" },
  { go: 'window', open: 'astra', name: 'Astra', x: 540, y: 752, pic: [540, 650, 190], say: 'Astra, the great window' },
  { go: 'books', open: 'study', name: 'Study', x: 806, y: 846, pic: [806, 744, 190], say: 'Study, the library' },
  { go: 'media', open: 'media', name: 'My Media', x: 806, y: 1112, pic: [806, 1276, 190], say: 'My Media, the window seat' },
  { go: 'organ', open: 'music', name: 'Music', x: 274, y: 846, pic: [274, 744, 190], say: 'Music, the organ' },
  { go: 'organ', open: 'podcasts', name: 'Podcasts', x: 274, y: 914, say: 'Podcasts, the organ' },
  { go: 'parlour', view: 'painting', open: 'photos', name: 'Photos', x: 282, y: 1090, pic: [212, 1225, 146], say: 'Photos, the painting' },
  { go: 'parlour', view: 'guitar', open: 'guitar', name: 'Guitar', x: 318, y: 1488, on: 'sky', pic: [326, 1338, 146], say: 'Guitar, on the chair by the painting' },
  { go: 'hall', name: 'Menu and Settings', x: 540, y: 1844, on: 'sky', pic: [540, 1634, 146], say: 'Menu and Settings, the banner in the hall' },
  { go: 'desk', name: 'your desk', x: 350, y: 1168, on: 'small' },
  { go: 'icons', name: 'the icons', x: 540, y: 818, on: 'small' },
  { go: 'dome', name: 'under the dome', x: 540, y: 928, on: 'small' },
  { go: 'clock', name: 'the great clock', x: 540, y: 1396, on: 'small' },
  { go: 'gallery', name: 'the gallery', x: 178, y: 1000, on: 'small' },
];

/**
 * @param {{ get: () => Promise<Blob>, go: (m: Mark, open: boolean) => void, shut: () => void }} o `go`: a name was
 *   chosen; `shut`: the sheet should be put away
 */
export function createPlan({ get, go, shut }) {
  const pc = (/** @type {number} */ v, /** @type {number} */ of) => `${((v / of) * 100).toFixed(3)}%`;
  const root = document.createElement('nav');
  root.className = 'worlds-plan';
  root.setAttribute('aria-label', 'The floor plan');
  root.inert = true;
  const sheet = document.createElement('div');
  sheet.className = 'chart';
  const img = document.createElement('canvas');
  img.width = SHEET.w;
  img.height = SHEET.h;
  const title = document.createElement('p');
  title.className = 'top';
  title.textContent = 'Worlds Without Number';
  const hint = document.createElement('p');
  hint.className = 'foot';
  hint.textContent = 'Tap a place to walk there.\nHold it to walk there and go in.';
  const here = document.createElement('i');
  here.className = 'here';
  sheet.append(img, title);
  let painted = false;
  let timer = 0;
  const buttons = MARKS.map((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = m.on === 'sky' ? 'sky' : (m.on ?? '');
    b.style.left = pc(m.x, SHEET.w);
    b.style.top = pc(m.y, SHEET.h);
    b.setAttribute('aria-label', m.say ?? m.name);
    b.dataset.go = [m.go, m.view, m.open].filter(Boolean).join('/');
    const s = document.createElement('span');
    s.textContent = m.name;
    if (m.pic) {
      const i = document.createElement('i');
      const [x, y, w] = m.pic;
      i.style.cssText = `left:calc(50% + ${(((x - m.x) / SHEET.w) * 100).toFixed(2)}cqw);top:${(((y - m.y) / SHEET.w) * 100).toFixed(2)}cqw;width:${((w / SHEET.w) * 100).toFixed(2)}cqw;height:${((w / SHEET.w) * 100).toFixed(2)}cqw`;
      b.append(i);
    }
    b.append(s);
    let held = false;
    b.addEventListener('pointerdown', () => {
      held = false;
      clearTimeout(timer);
      if (!m.open) return;
      timer = window.setTimeout(() => {
        held = true;
        b.classList.add('held');
        go(m, true);
      }, HOLD);
    });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => clearTimeout(timer));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => !held && go(m, false));
    return b;
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'shut';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Put the plan away');
  close.addEventListener('click', shut);
  sheet.append(...buttons, hint, here);
  root.append(sheet, close);
  root.addEventListener('pointerdown', (e) => e.stopPropagation());
  root.addEventListener('keydown', (e) => e.key === 'Escape' && shut());
  // a tap on the painted sky puts it away
  sheet.addEventListener('click', (e) => (e.target === img || e.target === title || e.target === hint) && shut());

  return {
    el: root,
    get shown() {
      return !root.inert;
    },
    /** Unrolls it. @param {{ id: string, view: string }} at where one is @param {number[]} eye where that is in the room */
    async open(at, eye) {
      for (const [i, b] of buttons.entries()) {
        const m = MARKS[i];
        b.classList.remove('held');
        if (m.go === at.id && (!m.view || m.view === at.view)) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      }
      here.style.left = pc(SHEET.x + eye[0] * SHEET.m, SHEET.w);
      here.style.top = pc(SHEET.y + eye[2] * SHEET.m, SHEET.h);
      root.inert = false;
      if (!painted) {
        const picture = await createImageBitmap(await get());
        img.getContext('2d')?.drawImage(picture, 0, 0, SHEET.w, SHEET.h);
        picture.close();
        painted = true;
      }
      if (root.inert) return;
      root.classList.add('in');
      (buttons.find((b) => b.hasAttribute('aria-current')) ?? buttons[0]).focus({ preventScroll: true });
    },
    close() {
      clearTimeout(timer);
      root.classList.remove('in');
      root.inert = true;
    },
    destroy() {
      clearTimeout(timer);
      root.remove();
    },
  };
}
/** @typedef {ReturnType<typeof createPlan>} Plan */
