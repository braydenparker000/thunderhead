// @ts-check
// Worlds Without Number on home (Settings › Appearance › Look): home is a great domed room at night among the stars,
// all one's own, and the whole app lives in it. One glides between its places and may look round, or turn back, at
// any moment. What each place holds (the owner, 2026-12-21 and 22):
//   the book on the desk  the conversation; the Briefing on its left-hand page; every conversation under its leaf
//   the great window      Astra             the library      Study            the window seat  My Media
//   the organ             Music, Podcasts   the painting     Photos           the guitar       Guitar
//   the hall              the menu and Settings, on the banner outside the great doors
// and the dome, the icons, the clock and the gallery, which are only to be in.
// Chat, the Briefing, the menu, Settings and Podcasts stay in the space; Music, Astra, Study and My Media begin in it
// and then fill the screen; Photos and Guitar are their own pages. One always comes back to the very spot one left.
// A tap on a thing glides to it; a tap there, a hold from afar, or the button at the foot opens what it holds. The bar
// over the ask bar names the place one is in (a tap lists them all) and holds that button, or Turn back on the way.
// Loaded by ui/theme.js on home's document while the look is chosen; it takes itself away when another is.
import { api, signedIn } from '/th/client.js';
import { appFor, landing } from '/th/registry/apps.js';
import { store } from '/th/session.js';
import { launch, from as launchFrom } from '/ui/launch.js';
import { holds, nameOf, PLACES, ROWS } from './places.js';

/** The pictures' release in the private bucket (chapel/<release>/, the folder this look took over): a new render is a
 * new name. */
export const RELEASE = '2026-12-22-b';

/** How often a lost drawing context is built again before home goes plain. */
const RESTARTS = 3;
/** Whether this session has said the space could not be drawn, and where in it one was when home was left. */
const SAID = 'th-worlds-said';
const SPOT = 'th-worlds-at';
/** The bar rests this long after the last touch (ms). */
const REST = 4500;
/** How long the eye moves toward a thing before what it holds begins to open (ms). */
const TOWARD = 260;
/** An app opens out of the dark of the window it is seen through, not out of its tile's colour. */
const NIGHT = '#050507';

/** @typedef {import('/th/contract.js').AppId} AppId */

const root = document.documentElement;
const $ = (/** @type {string} */ s) => /** @type {HTMLElement | null} */ (document.querySelector(s));
/** @param {string} tag @param {string} [cls] @param {string} [text] */
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
/** @param {string} text @param {string} [cls] */
const button = (text, cls) => {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  return b;
};
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Whether what has not been asked for may be fetched: not on cellular data or with Data Saver on. */
export function roomy() {
  /** @type {any} */
  const c = /** @type {any} */ (navigator).connection;
  return !c || (!c.saveData && c.type !== 'cellular');
}
/** Whether motion troubles whoever holds the phone (its own setting, or the app's). */
const troubled = () => {
  const set = root.dataset.reducedMotion;
  return set === 'always' || (set !== 'never' && matchMedia('(prefers-reduced-motion: reduce)').matches);
};
/** Where one was when home was last left in this tab. @returns {{ id: string, view?: string, yaw?: number,
 *   pitch?: number, into?: boolean }} */
function spot() {
  try {
    const s = JSON.parse(sessionStorage.getItem(SPOT) || 'null');
    if (s && PLACES[s.id]) return s;
  } catch {}
  return { id: 'desk' };
}

/** The space while the look is on; null while off. @type {null | { stop: () => void }} */
let running = null;
let restarts = 0;

/** Builds the space under home. Resolves once it shows, or once it could not (home then stays as it was). */
async function start() {
  const app = $('#app');
  const home = $('#home');
  if (running || !app || !home) return;
  /** @type {(() => void)[]} undone in reverse at stop */
  const offs = [];
  const me = { stop };
  running = me;
  const alive = () => running === me;
  function stop() {
    if (running === me) running = null;
    for (const off of offs.splice(0).reverse()) off();
    for (const k of ['worlds', 'worldsAt', 'worldsBook', 'worldsPage', 'worldsPlain', 'worldsKeys'])
      delete root.dataset[k];
  }
  /** @param {EventTarget} t @param {string} type @param {any} fn @param {any} [opt] */
  const on = (t, type, fn, opt) => {
    t.addEventListener(type, fn, opt);
    offs.push(() => t.removeEventListener(type, fn, opt));
  };
  if (!(await store.read()) || !alive()) return void stop();
  root.dataset.worlds = 'loading';

  // --- what stands under home and over it: the space, its first light, the bar and its list -------------------------
  const stage = el('div', 'worlds');
  stage.setAttribute('aria-hidden', 'true');
  const canvas = /** @type {HTMLCanvasElement} */ (el('canvas', 'worlds-gl'));
  const loader = el('div', 'worlds-loader');
  const light = el('i');
  const line = el('div', 'l');
  line.append(light);
  loader.append(el('div', 't', 'Worlds Without Number'), line);
  stage.append(canvas, el('div', 'worlds-scrim'), loader);

  const bar = el('div', 'worlds-bar');
  const place = button('', 'place');
  place.setAttribute('aria-expanded', 'false');
  const placeName = el('span');
  place.append(placeName);
  const more = button('Another picture', 'more');
  const act = button('', 'act');
  bar.append(place, more, act);
  const list = el('nav', 'worlds-list');
  list.setAttribute('aria-label', 'Places');
  list.inert = true;
  for (const [i, r] of ROWS.entries()) {
    const b = button('', r.where ? '' : 'quiet');
    b.dataset.row = String(i);
    b.append(el('span', 'n', r.name));
    if (r.where) b.append(el('span', 'w', r.where));
    list.append(b);
  }
  // the open book's pages, for a keyboard or a screen reader (on the page they are a swipe, and its notes in red)
  const leaves = el('nav', 'worlds-pages');
  leaves.setAttribute('aria-label', 'The book');
  for (const [go, text] of [
    ['L', 'Briefing'],
    ['R', 'This day'],
    ['T', 'Every conversation'],
    ['plain', 'Plain'],
  ]) {
    const b = button(text);
    b.dataset.go = go;
    leaves.append(b);
  }
  // and the banner's places
  const board = el('nav', 'worlds-board');
  board.setAttribute('aria-label', 'Menu and Settings');
  home.before(stage);
  $('#ask')?.before(list, bar, leaves, board);
  offs.push(() => {
    for (const n of [stage, bar, list, leaves, board]) n.remove();
  });
  // The space takes every gesture that starts on it, and so do these: home's own (the ring, the swipes) never start there.
  for (const n of [stage, bar, list, leaves, board])
    on(n, 'pointerdown', (/** @type {Event} */ e) => e.stopPropagation());

  let resting = 0;
  const stir = () => {
    bar.classList.remove('rest');
    clearTimeout(resting);
    resting = window.setTimeout(() => bar.classList.add('rest'), REST);
  };
  offs.push(() => clearTimeout(resting));
  for (const n of [stage, bar]) on(n, 'pointerdown', stir, { passive: true });

  /** What the space says once it shows: set below. @type {Record<string, (e: any) => void>} */
  const events = {
    progress: (/** @type {number} */ p) => light.style.setProperty('--p', String(p)),
    error: (e) => reportError(e),
  };
  const from = spot();
  /** @type {import('./assets.js').Assets} */
  let assets;
  /** @type {import('./space.js').Space} */
  let space;
  /** @type {typeof import('/th/island/island.js')} */
  let island;
  let lost = false;
  try {
    const [{ createAssets }, { createSpace }, isl] = await Promise.all([
      import('./assets.js'),
      import('./space.js'),
      import('/th/island/island.js'),
    ]);
    if (!alive()) return;
    island = isl;
    assets = createAssets({
      version: RELEASE,
      get: (p) => signedIn((tok) => api.download(`/v1/look/chapel/${RELEASE}/${p}`, tok)),
    });
    const held = await assets.kept(['room/room.bin', 'room/tex.bin', 'room/light.bin']).catch(() => false);
    space = await createSpace({
      canvas,
      blob: assets.blob,
      at: from,
      still: root.dataset.still !== undefined,
      jump: troubled(),
      live: () => held || roomy(),
      on: (type, e) => events[type]?.(e),
    });
    offs.push(() => space.destroy());
    if (!alive()) return;
    // A lost drawing context (the phone took its graphics memory back): the space is built again from the phone's
    // own copy, a few times at most, where one stood; after that home goes plain.
    on(canvas, 'webglcontextlost', (/** @type {Event} */ e) => {
      if (!alive() || lost) return;
      lost = true;
      e.preventDefault();
      remember();
      stop();
      if (++restarts <= RESTARTS && root.dataset.look === 'worlds') setTimeout(() => void start(), 400);
    });
  } catch (e) {
    if (!alive()) return;
    // No space: home as it was, and one quiet line (once a session: it is the same each time home loads).
    reportError(e);
    stop();
    if (!sessionStorage.getItem(SAID)) {
      sessionStorage.setItem(SAID, '1');
      import('/th/ui.js')
        .then((u) => u.toast('The room couldn’t be drawn here, so home is plain for now.'))
        .catch(() => {});
    }
    return;
  }

  // --- where one is, and what is over it -----------------------------------------------------------------------------
  /** nothing, an app's page that home has gone to, or a player in front @type {'' | 'away' | 'app'} */
  let over = '';
  /** what is to open once one is there @type {{ id: string, view?: string, app: AppId } | null} */
  let opening = null;
  /** the open book is turning to another page */
  let turning = false;
  /** a conversation of the table is open over the book: its Back is its own */
  let past = false;
  /** a step back of our own is on its way: not the owner's */
  let ours = 0;
  /** @type {import('./hours.js').Hours | null} */
  let hours = null;
  /** @type {import('./standard.js').Banner | null} */
  let banner = null;
  /** @type {import('./sheet.js').Sheet | null} */
  let sheet = null;
  /** @type {import('./painting.js').Painting | null} */
  let painting = null;
  /** @type {ReturnType<typeof import('./sound.js').createSound> | null} */
  let sound = null;
  const at = (/** @type {string} */ id) => space.here.id === id && !space.going;
  const plain = () => 'worldsPlain' in root.dataset;
  /** Home's own menu, its search, or a Settings page, over the space. */
  const covered = () => Boolean(document.querySelector('#app > .spage')) || $('#side')?.inert === false;
  const reading = () => at('book') && !over && !turning && !plain() && !home.classList.contains('pastview');

  function remember(into = false) {
    try {
      sessionStorage.setItem(SPOT, JSON.stringify({ ...space.spot, ...(into ? { into } : {}) }));
    } catch {}
  }
  on(window, 'pagehide', () => remember(over === 'away'));

  /** Draws nothing while something covers the whole space: a Settings page, a player in front, or the plain page
   * over the open book. (The menu leaves an edge of it in sight.) */
  const cover = () => {
    const c =
      Boolean(document.querySelector('#app > .spage')) ||
      Boolean(over) ||
      (at('book') && (plain() || home.classList.contains('pastview')));
    space.cover(c);
    hours?.view.pause(c);
    if (!c && at('hall')) banner?.refresh(); // a Settings page over it may have changed what it shows
  };

  // --- the bar: the place's name, and what can be done there -----------------------------------------------------------
  /** the tallest home has been at this width: less than that, and a keyboard is up */
  const tall = { w: 0, h: 0 };
  function measure() {
    if (tall.w !== innerWidth) Object.assign(tall, { w: innerWidth, h: 0 });
    tall.h = Math.max(tall.h, innerHeight);
    const keys = tall.h - Math.min(innerHeight, globalThis.visualViewport?.height ?? innerHeight) > 120;
    if (keys) root.dataset.worldsKeys = '';
    else delete root.dataset.worldsKeys;
    const r = bar.getBoundingClientRect();
    space.bar(r.height ? Math.max(0, innerHeight - r.top + 10) : 0);
  }
  on(window, 'resize', () => requestAnimationFrame(measure));
  function show() {
    const to = space.going;
    const here = to ?? space.here;
    const app = to ? null : appFor(holds(here) ?? '');
    root.dataset.worldsAt = to ? 'way' : here.id;
    placeName.textContent = nameOf(here);
    place.setAttribute('aria-label', `${to ? 'Going to: ' : ''}${nameOf(here)}. All places`);
    more.hidden = Boolean(to) || app?.id !== 'photos' || !painting?.many;
    act.textContent = to
      ? 'Turn back'
      : app
        ? `Open ${app.name}`
        : here.id === 'desk'
          ? 'Open the book'
          : here.id === 'hall'
            ? 'Back inside'
            : 'Back to your desk';
    requestAnimationFrame(measure);
  }
  function places(/** @type {boolean} */ v) {
    if (list.inert === !v) return;
    list.inert = !v;
    list.classList.toggle('in', v);
    place.setAttribute('aria-expanded', String(v));
    if (v) {
      q?.blur();
      for (const b of /** @type {NodeListOf<HTMLElement>} */ (list.querySelectorAll('button'))) {
        const r = ROWS[Number(b.dataset.row)];
        const here = space.here.id === r.go && (!r.view || space.here.view === r.view);
        if (here) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      }
    }
  }
  on(document, 'pointerdown', (/** @type {Event} */ e) => {
    if (!list.inert && !list.contains(/** @type {Node} */ (e.target))) places(false);
  });
  on(place, 'click', () => {
    places(list.inert);
    stir();
  });
  on(stage, 'pointerdown', () => places(false), { capture: true });

  // --- going, coming, opening ------------------------------------------------------------------------------------------
  /** One step in the browser's history stands for being away from the desk: Back brings one home. */
  const away = () => {
    if (history.state?.th !== 'space') history.pushState({ th: 'space' }, '');
  };
  /** Ours is taken away again once one is back by other means. */
  const home_ = () => {
    if (history.state?.th !== 'space') return;
    ours++;
    history.back();
  };
  /**
   * Glides to a place, and opens what is there if asked.
   * @param {string} id @param {string} [view] @param {AppId | null} [open]
   */
  function go(id, view, open = null) {
    if (over) return;
    places(false);
    stir();
    opening = open ? { id, view, app: open } : null;
    const v = view ?? PLACES[id].first;
    if (at(id) && space.here.view === v) return void (open ? launchApp(open) : space.go(id, v));
    if (at('book')) void leaveBook();
    if (at(id) && id === 'book') return void toPage(/** @type {any} */ (v));
    if (!space.live && !roomy()) void space.build(); // asked for now, so worth fetching even on cellular data
    space.go(id, v);
    if (at(id)) arrived();
    show();
  }
  /** Opens an app from where one stands: the eye goes toward it, then the app comes. @param {AppId} id */
  function launchApp(id) {
    opening = null;
    if (over) return;
    if (id === 'music' || id === 'podcasts') {
      over = 'app';
      space.push(1);
      island.openApp(id, { by: 'worlds' }).then(
        async (ok) => {
          if (!ok) return leave(id);
          await island.whenResting();
          if (alive()) front();
        },
        () => leave(id),
      );
      return;
    }
    leave(id);
  }
  /** Leaves for an app's own page; one comes back to this very spot. @param {string} id */
  function leave(id) {
    const a = appFor(id);
    if (!a) {
      over = '';
      return;
    }
    over = 'away';
    remember(true);
    space.push(1);
    void wait(troubled() ? 0 : TOWARD).then(() => {
      launchFrom(innerWidth / 2, innerHeight * 0.44);
      return launch(NIGHT).then(() => location.assign(landing(a.path)));
    });
  }
  /** Whether a player is in front now, however it came there; it goes back into the organ's sheet. */
  function front() {
    if (over === 'away') return;
    const f = Boolean(island.st.layer?.front);
    if (!f && over) space.push(0);
    over = f ? 'app' : '';
    cover();
    sheet?.update();
  }
  // Back from an app's page that the browser kept whole: the eye draws back from what it had gone to.
  on(window, 'pageshow', (/** @type {PageTransitionEvent} */ e) => {
    if (!e.persisted || over !== 'away') return;
    over = '';
    cover();
    space.push(0);
  });
  const isle = new MutationObserver(front);
  isle.observe(document.body, { attributes: true, attributeFilter: ['data-island'] });
  offs.push(() => isle.disconnect());
  on(document, 'th:app-ready', front);
  // Music and Podcasts grow out of the organ's sheet when one is at it, else out of the middle of the screen
  island.st.at = () => (at('organ') && sheet?.rect()) || [innerWidth / 2 - 32, innerHeight * 0.44 - 20, 64, 40, 10];
  offs.push(() => {
    island.st.at = null;
  });

  function arrived() {
    const here = space.here;
    if (here.id === 'desk') home_();
    else away();
    if (here.id === 'book') {
      hours?.opened();
      hours?.at(here.view === 'L' ? 'L' : 'R');
      bar.classList.remove('news');
    } else if (hours && hours.page !== 'R') {
      void hours.view.turnLeaf(false, true);
      hours.at('R');
    }
    hours?.view.setLive(here.id === 'book');
    hours?.view.rate(here.id === 'book' ? 48 : 320);
    space.calm(here.id === 'book' || here.id === 'hall');
    if (here.id === 'hall') banner?.opened();
    if (here.id === 'organ') sheet?.update();
    markPage();
    show();
    cover();
    if (opening && opening.id === here.id) launchApp(opening.app);
    opening = null;
  }

  /** @param {{ thing: { id: string, place: string, view?: string } | null }} e */
  const isHere = ({ thing }) => Boolean(thing && at(thing.place) && (!thing.view || thing.view === space.here.view));
  Object.assign(events, {
    leave: () => {
      root.dataset.worldsAt = 'way';
      q?.blur();
      banner?.letGo();
      show();
    },
    turn: (/** @type {{ to: { id: string } }} */ e) => {
      if (opening && opening.id !== e.to.id) opening = null;
      show();
    },
    view: show,
    arrive: arrived,
    look: () => {
      banner?.letGo();
      places(false);
    },
    live: () => {
      sheet?.update();
      space.changed();
    },
    /** @param {{ thing: { id: string, place: string, view?: string } | null, x: number, y: number }} e */
    tap: (e) => {
      if (over || space.going) return;
      if (at('hall') && banner?.tap(e.x, e.y)) return;
      if (at('organ') && sheet?.tap(e.x, e.y)) return;
      const t = e.thing;
      if (!t) return;
      if (t.id === 'doors' && at('hall')) return go('desk');
      if (!isHere(e)) return go(t.place, t.view);
      const app = holds(space.here);
      if (app) launchApp(app);
    },
    /** @param {{ thing: { id: string, place: string, view?: string } | null }} e */
    hold: (e) => {
      const t = e.thing;
      if (!t || over || space.going || (t.id === 'doors' && at('hall'))) return;
      const app = holds({ id: t.place, view: t.view ?? PLACES[t.place].first });
      void import('/th/motion.js').then((m) => m.haptic('open')).catch(() => {});
      go(t.place, t.view, app);
    },
  });
  on(act, 'click', () => {
    stir();
    if (space.going) {
      opening = null;
      space.back();
      return show();
    }
    const app = holds(space.here);
    if (app) launchApp(app);
    else go(at('desk') ? 'book' : 'desk');
  });
  on(more, 'click', () => {
    stir();
    more.disabled = true;
    void painting?.next().finally(() => {
      more.disabled = false;
    });
  });
  on(list, 'click', (/** @type {MouseEvent} */ e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-row]'));
    const r = b && ROWS[Number(b.dataset.row)];
    if (r) go(r.go, r.view, r.open);
  });

  // --- the open book: its pages, the plain page, and writing ---------------------------------------------------------
  const ask = /** @type {HTMLFormElement | null} */ ($('#ask'));
  const q = /** @type {HTMLTextAreaElement | null} */ ($('#q'));
  /** Turns the open book to a page: across to the Briefing, or the leaf over to the table (from the one to the other by
   * this day). @param {'L' | 'R' | 'T'} to @returns {Promise<boolean>} */
  async function toPage(to) {
    if (!hours || !at('book') || turning) return false;
    if (hours.page === to) return true;
    if (hours.page !== 'R' && to !== 'R' && !(await toPage('R'))) return false;
    turning = true;
    setPlain(false);
    sound?.turn();
    const was = hours.page;
    hours.toward(to);
    if (to === 'T' || was === 'T') {
      hours.view.setLive(true);
      await hours.view.turnLeaf(to === 'T', troubled());
    } else {
      space.go('book', to);
      await wait(troubled() ? 0 : 620);
    }
    turning = false;
    if (!alive() || !hours) return false;
    hours.at(to);
    markPage();
    return true;
  }
  /** The page the book lies open at, for its buttons. */
  function markPage() {
    const p = hours?.page ?? 'R';
    root.dataset.worldsPage = p;
    for (const b of /** @type {NodeListOf<HTMLElement>} */ (leaves.querySelectorAll('button'))) {
      if (b.dataset.go === p) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  }
  /** The plain page over the book: home's own conversation, with all a page cannot hold. It has a step of its own in
   * the history, so Back closes it (`steps`: false when Back already has).
   * @param {boolean} v @param {boolean} [steps] */
  function setPlain(v, steps = true) {
    if (v === plain()) return;
    if (v) root.dataset.worldsPlain = '';
    else delete root.dataset.worldsPlain;
    if (steps && v) history.pushState({ th: 'plain' }, '');
    else if (steps && history.state?.th === 'plain') {
      ours++;
      history.back();
    }
    cover();
  }
  async function leaveBook() {
    setPlain(false);
    q?.blur();
    sound?.turn();
  }
  on(leaves, 'click', (/** @type {MouseEvent} */ e) => {
    const to = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-go]'))?.dataset
      .go;
    if (to === 'plain') setPlain(!plain());
    else if (to) void toPage(/** @type {'L' | 'R' | 'T'} */ (to));
  });
  // A conversation of the table opens over the book (th/convos/past.js), which stays dark and still under it.
  const homeClass = new MutationObserver(() => {
    if (home.classList.contains('pastview')) past = true;
    cover();
  });
  homeClass.observe(home, { attributes: true, attributeFilter: ['class'] });
  offs.push(() => homeClass.disconnect());
  on(window, 'popstate', () => {
    if (ours > 0) {
      ours--;
      return;
    }
    const th = history.state?.th;
    if (plain() && th !== 'plain') return setPlain(false, false);
    if (th === 'space') {
      if (at('hall') && banner?.leaf) banner.show(null); // from a leaf of the banner to its rest
      return;
    }
    if (th || (at('desk') && !space.going)) return;
    if (past) {
      // the conversation of the table took our step for its own (past.js): it is put back
      past = false;
      return away();
    }
    if (covered() || over === 'app') return;
    opening = null;
    go('desk');
  });
  // From anywhere, what one asks goes at once, and one glides to the book to read the answer as it is written.
  on(
    document,
    'submit',
    (/** @type {SubmitEvent} */ e) => {
      if (!hours || e.target !== ask || over) return;
      if (at('book')) {
        if (hours.page !== 'R') void toPage('R');
      } else if (q?.value.trim()) go('book', 'R');
    },
    true,
  );
  // words that come while one is elsewhere: a small light on the bar
  let read = Date.now();
  on(document, 'th:chat', () => {
    void import('/th/chat/index.js').then(({ current }) => {
      const m = current.shown?.[current.shown.length - 1];
      if (!alive() || !m || (m.author !== 'mind' && m.author !== 'muse') || m.created_at <= read) return;
      read = m.created_at;
      if (space.here.id !== 'book' && space.going?.id !== 'book') bar.classList.add('news');
    });
  });
  // A page opened from the space (the banner, a line of the book) closes back onto it, where the shell would show its
  // menu; one opened from the menu goes back to the menu.
  let straight = false;
  on(
    document,
    'th:open',
    () => {
      straight = $('#side')?.inert !== false;
    },
    true,
  );
  on(
    document,
    'th:go',
    (/** @type {CustomEvent} */ e) => {
      if (e.detail !== 'side' || !straight) return;
      straight = false;
      e.stopImmediatePropagation();
    },
    true,
  );
  // A Settings page over the space however it came (the banner, a link in the conversation): nothing drawn under it.
  const pages = new MutationObserver(cover);
  pages.observe(app, { childList: true });
  offs.push(() => pages.disconnect());
  // The still background, whoever set it.
  const stillness = new MutationObserver(() => space.hush(root.dataset.still !== undefined));
  stillness.observe(root, { attributes: true, attributeFilter: ['data-still'] });
  offs.push(() => stillness.disconnect());

  /** What a place on the banner does that is home's to do. @param {import('./standard.js').Go} go_ */
  function onBanner(go_) {
    if (!banner) return;
    if (go_.kind === 'leaf')
      history.pushState({ th: 'space', leaf: 1 }, ''); // Back closes it
    else if (go_.kind === 'rest') {
      if (history.state?.leaf)
        history.back(); // as Back does: the banner shows its rest as it lands
      else banner.show(null);
    } else if (go_.kind === 'page')
      document.dispatchEvent(new CustomEvent('th:open', { detail: { name: go_.page, focus: go_.focus } }));
    else if (go_.kind === 'now') go('book', 'R');
    else if (go_.kind === 'every') {
      after = () => void toPage('T');
      go('book', 'R');
    } else {
      /** @type {HTMLButtonElement | null} */ ($('.skips [data-skip="side"]'))?.click();
      if (go_.kind === 'search') /** @type {HTMLButtonElement | null} */ ($('#search'))?.click();
    }
  }
  /** what to do on reaching the book @type {(() => void) | null} */
  let after = null;

  // --- the space shows: then what lives in it, one thing after another -------------------------------------------------
  root.dataset.worlds = 'ready';
  loader.classList.add('done');
  restarts = 0;
  if (from.into) {
    // back from an app: the eye draws back from what it had gone to
    space.push(1, true);
    space.push(0);
  }
  space.take((e) => (hours !== null && reading()) || (at('organ') && !over && Boolean(sheet?.take(e))));
  if (space.here.id !== 'desk') away();
  show();
  stir();
  try {
    const [{ createBanner }, { createSheet }, { createPainting }, { createSound }, { createHours }] = await Promise.all(
      [
        import('./standard.js'),
        import('./sheet.js'),
        import('./painting.js'),
        import('./sound.js'),
        import('./hours.js'),
      ],
    );
    if (!alive()) return;
    const sh = createSheet({ space, canvas, here: () => at('organ') && !over, island, open: launchApp });
    sheet = sh;
    offs.push(() => sh.destroy());
    const so = createSound({ quiet: () => sh.playing() });
    sound = so;
    offs.push(() => so.destroy());
    const b = createBanner({
      space,
      canvas,
      here: () => at('hall') && !over && !covered(),
      act: onBanner,
      drawn: () => {
        board.replaceChildren(
          ...b.places.map((p) => {
            const n = button(p.label);
            n.addEventListener('click', () => b.choose(p.go));
            return n;
          }),
        );
      },
    });
    banner = b;
    offs.push(() => b.destroy());
    if (ask && q) {
      const h = await createHours({
        space,
        canvas,
        ask,
        q,
        open: reading,
        turn: (to) => void toPage(to),
        thread: (id) => void import('/th/convos/menu.js').then((m) => m.openThread(id)).catch(reportError),
        plain: () => setPlain(true),
        room: () => go('desk'),
        onSeal: () => so.seal(),
      });
      if (!alive()) return void h.destroy();
      hours = h;
      offs.push(() => h.destroy());
      root.dataset.worldsBook = '';
      if (at('book')) arrived();
      else {
        h.view.rate(320);
        h.view.setLive(false);
      }
      const come = events.arrive;
      events.arrive = (e) => {
        come(e);
        const f = after;
        after = null;
        if (f && at('book')) f();
      };
    }
    const p = createPainting({ space });
    painting = p;
    offs.push(() => p.destroy());
    void p.begin().then(() => alive() && show(), reportError);
  } catch (e) {
    reportError(e); // home's own conversation, menu and Settings stay as they were, over the space
  }
  const timer = setInterval(() => {
    if (!document.hidden && !over) sheet?.update();
  }, 500);
  offs.push(() => clearInterval(timer));

  // Every place's pictures come down in the background (on Wi-Fi), the likeliest first, one at a time; then an older
  // release's go. On cellular data a place's come when it is first gone to.
  const order = [
    'desk',
    'book',
    'hall',
    'organ',
    'window',
    'books',
    'parlour',
    'media',
    'icons',
    'dome',
    'clock',
    'gallery',
  ];
  if (roomy())
    assets
      .prefetch(
        ['room/look.bin', 'room/light.bin', 'room/room.bin', 'room/tex.bin', ...order.map((id) => `still/${id}.bin`)],
        alive,
      )
      .then((whole) => (whole ? assets.prune() : undefined))
      .catch(() => {});
}

// On while the look is chosen; gone the moment another is.
const follow = () => {
  if (root.dataset.look === 'worlds') void start();
  else running?.stop();
};
follow();
new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ['data-look'] });
