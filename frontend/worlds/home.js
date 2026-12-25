// @ts-check
// Worlds Without Number on home (Settings › Appearance › Look): home is a great domed room at night among the stars, and
// the whole app lives in it; docs/design/WORLDS.md says what each place holds and how one gets about. Chat, the Briefing,
// the menu, Settings and Podcasts stay in the space; Music, Astra, Study and My Media begin in it and then fill the
// screen; Photos and Guitar are their own pages. One always comes back to the very spot one left.
// Loaded by ui/theme.js on home's document while the look is chosen; it takes itself away when another is.
import { api, signedIn } from '/th/client.js';
import { appFor, landing } from '/th/registry/apps.js';
import { store } from '/th/session.js';
import { launch } from '/ui/launch.js';
import { answerIn, lastRead } from './letter.js';
import { holds, nameOf, PLACES } from './places.js';

/** The pictures' release in the private bucket (chapel/<release>/, the folder this look took over): a new render is a
 * new name. */
export const RELEASE = '2026-12-23-a';

/** How often a lost drawing context is built again before home goes plain. */
const RESTARTS = 3;
/** Whether this session has said the space could not be drawn, and where in it one was when home was left. */
const SAID = 'th-worlds-said';
const SPOT = 'th-worlds-at';
/** The plate rests this long after the last touch (ms). */
const REST = 4500;
/** How long the eye goes into a thing before what it holds begins to show (ms), and how long that takes to cover it. */
const TOWARD = 400;
const VEIL = 340;
/** What an app comes out of: the book's own vellum, the night behind the glass, the painting's ground, the dark in the
 * guitar's sound hole. It stands still until the app's own page fades in over it (ui/arrive.js). */
const NIGHT = 'radial-gradient(120% 90% at 50% 38%,#16203f 0%,#0a0f22 45%,#050507 100%)';
/** @type {Record<string, string>} */
const OUT_OF = {
  books: 'radial-gradient(130% 80% at 50% 45%,#efe3c8 0%,#dcc79c 55%,#8f7346 100%)',
  'parlour/painting': 'radial-gradient(120% 90% at 50% 42%,#4b3018 0%,#1d1009 60%,#0a0604 100%)',
  'parlour/guitar': 'radial-gradient(90% 60% at 50% 45%,#050302 0%,#1a0c06 70%,#3a1c0c 100%)',
};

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
/** It has stood this long (ms): losing it again counts from one. */
const STOOD = 180e3;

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
    for (const k of ['worlds', 'worldsAt', 'worldsBook', 'worldsInto', 'worldsLive', 'worldsPage', 'worldsPlain'])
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

  // the plate: where one is, and what a touch does there. What it says to do is also a button, for a keyboard or a
  // screen reader (`act`, `more`: unseen until one comes to them)
  const bar = el('div', 'worlds-bar');
  const place = button('', 'place');
  const placeName = el('span', 'n');
  const placeHint = el('span', 'h');
  place.append(placeName, placeHint);
  const act = button('', 'act');
  const more = button('Another picture', 'more');
  bar.append(place, act, more);
  // the ring of gold that fills round a finger that holds
  const ring = el('div', 'worlds-ring');
  ring.innerHTML = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="46" pathLength="1"/></svg>';
  // a wax seal at the screen's edge once words have come while one is elsewhere: it leads to them
  const letter = button('', 'worlds-news');
  letter.setAttribute('aria-label', 'Something new in the book');
  letter.hidden = true;
  // takes the letters of a search in the book; the page shows them
  const seek = /** @type {HTMLInputElement} */ (el('input', 'worlds-seek'));
  Object.assign(seek, { type: 'search', autocomplete: 'off', spellcheck: false, enterKeyHint: 'search' });
  seek.setAttribute('aria-label', 'Search the whole book');
  // the open book's pages, for a keyboard or a screen reader (on the page they are a swipe, and its notes in red)
  const leaves = el('nav', 'worlds-pages');
  leaves.setAttribute('aria-label', 'The book');
  for (const [go, text] of [
    ['L', 'Briefing'],
    ['R', 'Today'],
    ['T', 'Past days'],
    ['S', 'Search'],
    ['next', 'Next leaf'],
    ['back', 'Leaf before'],
    ['days', 'The days of this book'],
    ['plain', 'Plain page'],
    ['desk', 'Back to your desk'],
  ]) {
    const b = button(text);
    b.dataset.go = go;
    leaves.append(b);
  }
  // a month's volume is open: which of its leaves is up (hours.js), and its own buttons
  const leafName = el('p', 'worlds-leaf');
  leafName.setAttribute('role', 'status');
  leaves.prepend(leafName);
  /** @param {string} label */
  const onLeaf = (label) => {
    leafName.textContent = label;
    for (const b of leaves.querySelectorAll('button')) if (['next', 'back', 'days'].includes(b.dataset.go ?? '')) b.hidden = !label;
  };
  onLeaf('');
  // and the banner's places
  const board = el('nav', 'worlds-board');
  board.setAttribute('aria-label', 'Menu and Settings');
  home.before(stage);
  stage.append(ring);
  $('#ask')?.before(letter, bar, leaves, seek, board);
  offs.push(() => {
    for (const n of [stage, letter, bar, leaves, seek, board]) n.remove();
  });
  // The space takes every gesture that starts on it, and so do these: home's own (the ring, the swipes) never start there.
  for (const n of [stage, letter, bar, leaves, board])
    on(n, 'pointerdown', (/** @type {Event} */ e) => e.stopPropagation());

  let resting = 0;
  const stir = () => {
    bar.classList.remove('rest', 'tell');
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
      on: (_, e) => reportError(e), // the phone would not keep a file
    });
    const { kept } = assets;
    // (one kind of picture or the other: gl.js `presses`)
    const all = (/** @type {string} */ a) => kept(['room/room.bin', `room/tex${a}.bin`, `room/light${a}.bin`]);
    const held = (await all('').catch(() => false)) || (await all('-a').catch(() => false));
    const made = await createSpace({
      canvas,
      blob: assets.blob,
      at: from,
      still: root.dataset.still !== undefined,
      jump: troubled(),
      // lost twice over: the pictures alone, without the room to walk through, ask far less of the phone's memory
      live: () => restarts < 2 && (held || roomy()),
      on: (type, e) => events[type]?.(e),
    });
    if (!alive()) return made.destroy();
    space = made;
    offs.push(() => made.destroy());
    // A lost drawing context (the phone took its graphics memory back): the space is built again from the phone's
    // own copy, a few times at most, where one stood; after that home goes plain.
    on(canvas, 'webglcontextlost', (/** @type {Event} */ e) => {
      if (!alive() || lost) return;
      lost = true;
      e.preventDefault();
      remember();
      stop();
      if (!document.hidden) restarts++; // (a phone takes it from a page out of sight as it likes)
      if (restarts <= RESTARTS && root.dataset.look === 'worlds') setTimeout(() => void start(), 400);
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
  /** what is to open once one is there @type {{ id: string, view?: string, app: AppId, path: string } | null} */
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
  /** The library's open book: the one being read. @type {import('./reading.js').ReadingBook | null} */
  let lectern = null;
  /** @type {import('./plan.js').Plan | null} */
  let plan = null;
  /** @type {ReturnType<typeof import('./sound.js').createSound> | null} */
  let sound = null;
  const at = (/** @type {string} */ id) => space.here.id === id && !space.going;
  const plain = () => 'worldsPlain' in root.dataset;
  /** Home's own menu, its search, or a Settings page, over the space. */
  const covered = () => Boolean(document.querySelector('#app > .spage')) || $('#side')?.inert === false;
  const reading = () => at('book') && !over && !turning && !plain() && !past_();
  const past_ = () => home.classList.contains('pastview');

  function remember(into = false) {
    try {
      sessionStorage.setItem(SPOT, JSON.stringify({ ...space.spot, ...(into ? { into } : {}) }));
    } catch {}
  }
  on(window, 'pagehide', () => remember(over === 'away'));

  // A keyboard over the open book, or a slip that waits for a yes or a no (th/decide/card.js): what is written there
  // moves up over it, and the room stays still. While one writes, the slip waits out of sight.
  let keyboard = 0;
  const seen = () => {
    const slip = document.getElementById('decision')?.offsetHeight ?? 0;
    home.classList.toggle('worlds-keys', keyboard > 0);
    if (!keyboard && slip && !at('book')) return; // it is measured on the page as it lies when one reads it
    hours?.seen(keyboard ? space.size.h - keyboard : slip ? space.size.h - slip - 22 : null);
  };
  const slips = new ResizeObserver(seen);
  const watchSlip = () => {
    const slot = document.getElementById('decision');
    if (slot) slips.observe(slot);
  };
  watchSlip();
  on(document, 'th:decisions', watchSlip);
  offs.push(() => slips.disconnect());
  /** Draws nothing while something covers the whole space: a Settings page, a player in front, or the plain page
   * over the open book. (The menu leaves an edge of it in sight.) */
  const cover = () => {
    const c =
      Boolean(document.querySelector('#app > .spage')) ||
      Boolean(over) ||
      Boolean(plan?.shown) ||
      (at('book') && (plain() || home.classList.contains('pastview')));
    space.cover(c);
    hours?.view.pause(c);
    if (!c && at('hall')) banner?.refresh(); // a Settings page over it may have changed what it shows
  };

  // --- the plate: the place's name, and what a touch does there -------------------------------------------------------
  function measure() {
    const r = bar.getBoundingClientRect();
    space.bar(r.height ? Math.max(0, innerHeight - r.top + 6) : 0);
  }
  on(window, 'resize', () => requestAnimationFrame(measure));
  /** What stands where one is: the app it opens, if any. */
  const held = () => appFor(holds(space.here) ?? '');
  function show() {
    const to = space.going;
    const here = to ?? space.here;
    const app = to ? null : held();
    const many = app?.id === 'photos' && Boolean(painting?.many);
    root.dataset.worldsAt = to ? 'way' : here.id;
    placeName.textContent = nameOf(here);
    placeHint.textContent = to
      ? 'Hold to run · tap here to turn back'
      : app
        ? `${many ? 'Tap for another · hold' : 'Hold'} to open ${app.name}`
        : here.id === 'desk'
          ? 'Tap the book to write'
          : here.id === 'hall'
            ? 'Tap a line of the banner'
            : 'Tap here for the plan';
    place.setAttribute('aria-label', to ? `Going to: ${nameOf(here)}. Turn back` : `${nameOf(here)}. The floor plan`);
    more.hidden = !many;
    act.hidden = Boolean(to);
    act.textContent = app
      ? `Open ${app.name}`
      : here.id === 'desk'
        ? 'Open the book'
        : here.id === 'hall'
          ? 'Back inside'
          : 'Back to your desk';
    requestAnimationFrame(measure);
  }
  /** Says again what a touch does here: the plate, for a moment. */
  const tell = (hint = '') => {
    stir();
    if (hint) placeHint.textContent = hint;
    void bar.offsetWidth; // so that it begins anew
    bar.classList.add('tell');
  };
  on(place, 'click', () => {
    stir();
    if (space.going) {
      opening = null;
      space.back();
      return show();
    }
    if (!plan) return;
    q?.blur();
    history.pushState({ th: 'plan' }, ''); // Back puts it away
    void plan
      .open(space.here, space.look.places[space.here.id].eye)
      .then(cover)
      .catch((e) => {
        void hidePlan();
        reportError(e);
      });
  });
  /** Puts the plan away; done once the step it took in the history is back (`steps`: false when Back already has).
   * @param {boolean} [steps] @returns {Promise<unknown>} */
  function hidePlan(steps = true) {
    plan?.close();
    cover();
    if (!steps || history.state?.th !== 'plan') return Promise.resolve();
    ours++;
    history.back();
    return new Promise((done) => addEventListener('popstate', done, { once: true }));
  }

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
   * @param {string} id @param {string} [view] @param {AppId | null} [open] @param {string} [path] a page of the app
   */
  function go(id, view, open = null, path = '') {
    if (over) return;
    stir();
    opening = open ? { id, view, app: open, path } : null;
    const v = view ?? PLACES[id].first;
    if (at(id) && space.here.view === v) return void (open ? launchApp(open, path) : space.go(id, v));
    if (at('book')) void leaveBook();
    if (at(id) && id === 'book') return void toPage(/** @type {any} */ (v));
    if (!space.live && !roomy() && restarts < 2) void space.build(); // asked for now, so worth fetching even on cellular data
    space.go(id, v);
    if (at(id)) arrived();
    show();
  }
  /** Opens an app from where one stands, or a page of it (`path`): the eye goes toward it, then the app comes.
   * @param {AppId} id @param {string} [path] */
  function launchApp(id, path = '') {
    opening = null;
    if (over) return;
    if (id === 'music' || id === 'podcasts') {
      over = 'app';
      root.dataset.worldsInto = '';
      space.push(1);
      island.openApp(id, { by: 'worlds' }).then(
        (ok) => (ok ? front() : leave(id)),
        () => leave(id),
      );
      return;
    }
    leave(id, path);
  }
  /** Leaves for an app's own page: the eye goes into the thing that holds it, and what it is made of fills the screen
   * until the app has something to show. One comes back to this very spot. @param {string} id @param {string} [path] */
  function leave(id, path = '') {
    const a = appFor(id);
    if (!a) {
      over = '';
      return;
    }
    over = 'away';
    remember(true);
    root.dataset.worldsInto = '';
    space.push(1);
    void wait(troubled() ? 0 : TOWARD).then(() =>
      launch(OUT_OF[space.here.id] ?? OUT_OF[`${space.here.id}/${space.here.view}`] ?? NIGHT, VEIL).then(() =>
        location.assign(landing(path || a.path)),
      ),
    );
  }
  /** Whether a player is in front now, however it came there; it goes back into the organ's sheet. */
  function front() {
    if (over === 'away' || !alive()) return;
    const f = Boolean(island.st.layer?.front);
    if (f && !island.st.s?.morph.resting) {
      // the room goes on until the app covers it
      over = 'app';
      return void island.whenResting().then(front);
    }
    // one stands back where one was: the app goes back into the sheet as it lies there
    if (over) space.push(0, f);
    over = f ? 'app' : '';
    if (!f) delete root.dataset.worldsInto;
    cover();
    sheet?.update();
  }
  // Back from an app's page that the browser kept whole: the eye draws back from what it had gone to.
  on(window, 'pageshow', (/** @type {PageTransitionEvent} */ e) => {
    if (!e.persisted || over !== 'away') return;
    over = '';
    delete root.dataset.worldsInto;
    cover();
    space.push(0);
  });
  const isle = new MutationObserver(front);
  isle.observe(document.body, { attributes: true, attributeFilter: ['data-island'] });
  offs.push(() => isle.disconnect());
  on(document, 'th:app-ready', front);
  // Music and Podcasts grow out of the organ's sheet when one is at it, else out of the middle of the screen
  island.st.at = () => (at('organ') && sheet?.rect()) || [innerWidth / 2 - 32, innerHeight * 0.44 - 20, 64, 40, 10];
  // Under the app is the sheet itself, as it lies there in the candlelight: it comes up and fills the screen, and the
  // player shows through it, once it is there to be seen.
  /** @type {HTMLCanvasElement | null} */
  let paper = null;
  let risen = true;
  /** The player comes up on the paper. @param {{ shell: HTMLElement, frame: HTMLElement }} l */
  const rise = (l) => {
    if (risen) return;
    risen = true;
    l.shell.classList.remove('worlds-on-paper');
    l.frame.style.opacity = '';
    l.frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: 'ease-out' });
  };
  island.st.skin = {
    /** @param {{ shell: HTMLElement, frame: HTMLElement, ready: boolean, loaded: Promise<unknown> }} l */
    dress(l) {
      paper?.remove();
      paper = null;
      sheet?.update();
      if (at('organ') && !lost) space.grab([0, 0, 1, 1]); // where the sheet is comes from what was last drawn
      const r = at('organ') && !lost && sheet?.rect();
      if (r) {
        const c = space.grab(r);
        // round it goes on its bare vellum: the lightest there is
        const [red, green, blue] = [0.3, 0.4, 0.5, 0.6, 0.7]
          .map((k) => c.getContext('2d')?.getImageData(c.width * k, c.height * 0.72, 1, 1).data ?? [])
          .sort((p, q) => q[1] - p[1])[0];
        l.shell.style.background = `radial-gradient(130% 70% at 50% 50%,rgb(${red},${green},${blue}) 35%,rgb(${red * 0.52},${green * 0.44},${blue * 0.36}))`;
        c.className = 'worlds-paper';
        l.shell.prepend(c);
        paper = c;
      } else l.shell.style.background = '';
      risen = !paper || l.ready;
      l.shell.classList.toggle('worlds-on-paper', !risen);
      const mine = paper;
      if (!risen) void l.loaded.then(() => paper === mine && rise(l));
    },
    /** The paper where the app is, on its way (C: x, y, width, height); how much of the app shows on it.
     * @param {unknown} _l @param {number[]} C @param {number} u 0 on the sheet, 1 the whole screen */
    draw(_l, [x, y, w, h], u) {
      if (!paper) return undefined;
      paper.style.transform = `translate(${x}px,${y + (h - (w * paper.height) / paper.width) / 2}px) scale(${w / innerWidth})`;
      return risen ? String(Math.min(1, Math.max(0, u * 2 - 0.6))) : '0';
    },
  };
  offs.push(() => {
    island.st.at = island.st.skin = null;
    if (island.st.layer) rise(island.st.layer);
    paper?.remove();
  });

  /** Music starts as one comes to the organ, and is there by the time one opens it. */
  function tuneUp() {
    if (/** @type {any} */ (navigator).connection?.saveData || root.dataset.signedIn === undefined || root.dataset.island === 'off') return;
    void island.prepare('music').catch(() => {});
  }
  function arrived() {
    const here = space.here;
    if (here.id === 'desk') home_();
    else away();
    if (here.id === 'book') {
      void hours?.view.turnLeaf(false, true); // one may have left it lying open at the past days, and turned back
      hours?.opened();
      hours?.at(here.view === 'L' ? 'L' : 'R');
      seen();
      news(false);
      readAll();
    } else if (hours && hours.page !== 'R') {
      void hours.view.turnLeaf(false, true);
      hours.at('R');
    }
    waits();
    hours?.view.setLive(here.id === 'book');
    hours?.view.rate(here.id === 'book' ? 48 : 320);
    space.calm(here.id === 'book' || here.id === 'hall');
    if (here.id === 'hall') banner?.opened();
    if (here.id === 'organ') {
      sheet?.update();
      tuneUp();
    }
    markPage();
    show();
    cover();
    if (opening && opening.id === here.id) launchApp(opening.app, opening.path);
    opening = null;
  }

  /** @typedef {{ id: string, place: string, view?: string } | null} Thing */
  /** Whether a touch is for the place one stands in: its own thing, or nothing in particular.
   * @param {Thing} t */
  const isHere = (t) => !t || (t.place === space.here.id && (!t.view || t.view === space.here.view));
  /** Where a touch on a thing leads: the hall's doors lead back in. @param {NonNullable<Thing>} t */
  const leads = (t) => (t.id === 'doors' && space.here.id === 'hall' ? { id: 'desk' } : { id: t.place, view: t.view });
  /** Where the library's open book leads: Study, at the page last read there. @param {Thing} t */
  const read_ = (t) => (t?.id === 'reading' && lectern?.book ? `/study/?book=${encodeURIComponent(lectern.book.id)}` : '');
  const ringOff = () => ring.classList.remove('in');
  Object.assign(events, {
    leave: (/** @type {{ from: { id: string } }} */ e) => {
      if (e.from.id === 'desk') away(); // Back on the way turns one round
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
    look: () => banner?.letGo(),
    pinch: () => {
      banner?.letGo();
      hours?.letGo();
    },
    keys: (/** @type {number} */ px) => {
      keyboard = px;
      seen();
    },
    /** A finger rests on something. What is elsewhere needs it held only a moment; what one stands at, till the ring
     * round the finger closes. @param {{ thing: Thing, x: number, y: number, ms: number }} e */
    press: (e) => {
      if (!isHere(e.thing)) return 170;
      if (over || at('book') || at('hall') || !holds(space.here)) return;
      ring.style.setProperty('--x', `${e.x}px`);
      ring.style.setProperty('--y', `${e.y}px`);
      ring.style.setProperty('--ms', `${e.ms}ms`);
      ringOff();
      void ring.offsetWidth;
      ring.classList.add('in');
    },
    unpress: ringOff,
    live: () => {
      root.dataset.worldsLive = ''; // from now on one walks
      sheet?.update();
      space.changed();
    },
    /** @param {{ thing: Thing, x: number, y: number }} e */
    tap: (e) => {
      if (over) return;
      const t = e.thing;
      if (space.going) {
        // on the way: another thing is gone to instead
        const to = t && leads(t);
        if (to && to.id !== space.going.id && !at('book')) go(to.id, to.view);
        return;
      }
      if (at('hall') && banner?.tap(e.x, e.y)) return;
      if (at('organ') && sheet?.tap(e.x, e.y)) return;
      if (!isHere(t)) {
        const to = leads(/** @type {NonNullable<Thing>} */ (t));
        return go(to.id, to.view);
      }
      if (t && held()?.id === 'photos' && painting?.many) return void painting.next();
      tell(read_(t) && 'Hold to read on in Study');
    },
    /** @param {{ thing: Thing }} e */
    hold: (e) => {
      ringOff();
      const t = e.thing;
      if (over || space.going) return;
      if (!isHere(t)) {
        // held on what is elsewhere: one runs there, for as long as the finger stays down
        const to = leads(/** @type {NonNullable<Thing>} */ (t));
        return go(to.id, to.view);
      }
      const app = !at('hall') && holds(space.here);
      if (!app) return tell();
      void import('/th/motion.js').then((m) => m.haptic('open')).catch(() => {});
      launchApp(app, read_(t));
    },
  });
  on(act, 'click', () => {
    stir();
    const app = holds(space.here);
    if (app) launchApp(app);
    else go(at('desk') ? 'book' : 'desk');
  });
  on(more, 'click', () => {
    stir();
    void painting?.next();
  });
  on(letter, 'click', () => go('book', 'R'));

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
    if (!alive() || !hours || !at('book')) return false; // or one left while it turned
    hours.at(to);
    markPage();
    seen();
    readAll();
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
    hours?.find(false);
    sound?.turn();
  }
  on(leaves, 'click', (/** @type {MouseEvent} */ e) => {
    const to = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-go]'))?.dataset
      .go;
    if (to === 'plain' && hours?.reads) openPlain(hours.reads);
    else if (to === 'plain') setPlain(!plain());
    else if (to === 'next' || to === 'back' || to === 'days') hours?.turn({ next: 1, back: -1, days: 0 }[to]);
    else if (to === 'desk') go('desk');
    else if (to === 'S') {
      hours?.find(true);
      void toPage('T');
    } else if (to) void toPage(/** @type {'L' | 'R' | 'T'} */ (to));
  });
  /** A past conversation on the plain page. @param {string} id @param {string} [focus] */
  const openPlain = (id, focus) =>
    void import('/th/convos/menu.js').then((m) => m.openThread(id, focus)).catch(reportError);
  // A month's volume is taken from the shelf: down to the desk with it, and open (`worlds:volume`, { month: 'YYYY-MM' }).
  on(document, 'worlds:volume', (/** @type {CustomEvent<{ month: string }>} */ e) => {
    const { month } = e.detail;
    const f = () => void toPage('T').then((there) => there && hours?.volume(month));
    if (at('book')) return f();
    after = f;
    go('book', 'R');
  });
  // One that no volume holds opens over the book (th/convos/past.js), which stays dark and still under it.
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
    if (plan?.shown) return void hidePlan(false);
    if (hours?.sheet && !past) {
      // a sheet over the page, or a month's volume, goes first, and the step Back took is put back
      hours.shut();
      return th ? undefined : away();
    }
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
  // Words begun anywhere (a share, a keyboard, the lock screen's widget) are written on the page too.
  const toWrite = () => {
    if (hours && !over && !plain() && !past_() && space.here.id !== 'book' && space.going?.id !== 'book') go('book', 'R');
  };
  if (q) for (const type of ['focus', 'input']) on(q, type, () => (type === 'focus' || q.value.trim()) && toWrite());
  /** Whether something new waits in the book: a seal at the screen's edge, and a sealed letter on the desk.
   * @param {boolean} v */
  function news(v) {
    letter.hidden = !v;
    space.letter(v);
  }
  const last = lastRead();
  /** When the answer that waits on today's page was written (0: none does). */
  let answer = 0;
  /** What stands on today's page has been read, if that is what one has before one. */
  const readAll = () => {
    if (at('book') && (hours?.page ?? 'R') === 'R' && !document.hidden) last.read(answer);
  };
  /** An answer one has not read lies on the desk as a sealed letter, whenever it came. */
  const waits = () => {
    if (answer > last.at && space.here.id !== 'book' && space.going?.id !== 'book') news(true);
  };
  const heard = () =>
    void import('/th/chat/index.js').then(({ current }) => {
      if (!alive()) return;
      answer = answerIn(current.shown ?? []);
      readAll();
      waits();
    });
  on(document, 'th:chat', heard);
  heard(); // the conversation may have been here before the room
  on(document, 'visibilitychange', readAll);
  // what an update brought is read in the book too (th/news/news.js)
  const brought = () => {
    if (document.querySelector('#turns > .card.news:not(.gone)') && space.here.id !== 'book' && space.going?.id !== 'book') news(true);
  };
  on(document, 'th:news', brought);
  brought();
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
  const stood = setTimeout(() => {
    restarts = 0;
  }, STOOD);
  offs.push(() => clearTimeout(stood));
  if (from.into) {
    // back from an app: the eye draws back from what it had gone to
    space.push(1, true);
    space.push(0);
  }
  // (a page that is turning takes the hand too, and does nothing with it: the head stays over the book)
  space.take((e) => (hours !== null && (reading() || (turning && at('book')))) || (at('organ') && !over && Boolean(sheet?.take(e))));
  if (space.here.id !== 'desk') away();
  if (at('organ')) tuneUp();
  show();
  stir();
  try {
    const [{ createBanner }, { createSheet }, { createPainting }, { createSound }, { createHours }, { createPlan }, { createReading }, { painted, seal }] =
      await Promise.all([
        import('./standard.js'),
        import('./sheet.js'),
        import('./painting.js'),
        import('./sound.js'),
        import('./hours.js'),
        import('./plan.js'),
        import('./reading.js'),
        import('./book.js'),
      ]);
    if (!alive()) return;
    const wax = /** @type {any} */ (el('canvas'));
    const press = () => {
      wax.width = wax.height = 190;
      seal(wax.getContext('2d'), 95, 95, 76);
    };
    press();
    letter.append(wax);
    void painted.then(press);
    const pl = createPlan({
      get: () => assets.blob('room/plan.webp'),
      go: (m, open) => void hidePlan().then(() => go(m.go, m.view, open ? m.open : null)),
      shut: () => void hidePlan(),
    });
    plan = pl;
    letter.before(pl.el);
    offs.push(() => pl.destroy());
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
        blob: assets.blob,
        space,
        canvas,
        ask,
        q,
        seek,
        open: reading,
        turn: toPage,
        thread: openPlain,
        still: troubled,
        onLeaf,
        plain: () => setPlain(true),
        room: () => go('desk'),
        onSeal: () => so.seal(),
      });
      if (!alive()) return void h.destroy();
      hours = h;
      seen();
      offs.push(() => h.destroy());
      root.dataset.worldsBook = '';
      if (at('book')) arrived();
      else if (document.activeElement === q) toWrite(); // a draft left lying does not call one over: one stands where one stood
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
    const l = createReading({ space });
    lectern = l;
    offs.push(() => l.destroy());
    void l.begin().catch(() => {}); // unreachable: the one last read lies there still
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
        ['room/look.bin', 'room/hand.webp', 'room/plan.webp', ...space.packs(order)],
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
