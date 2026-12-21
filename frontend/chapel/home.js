// @ts-check
// The look Evening Chapel on home (Settings › Appearance › Look; the owner, 2026-12-15: "It can be a third look
// for now in the settings"): home is a chapel at evening, pre-rendered and drawn by the phone (chapel.js: living
// light, flames, dust, real-time sky/weather, diegetic presence glows, the eye's small moves), and its objects are
// the way to everything:
//   the north window  Astra            the lectern  Study           the Liahona       Settings › The mind
//   the organ         Music, Podcasts  the guitar   Guitar          the Alpine print  Photos (or your own print)
//   the south doors   the cloister     the chest    My Media         the Book of Hours  the chat, the Briefing
// A tap shows a quiet whisper bar at the bottom and a second tap (or a hold, or its button) opens it: the eye moves
// to it and the app arrives over the end of the move. Holding the organ pipes opens Podcasts directly; tapping the
// astronomical clock's sky band opens Tonight's Sky. An app on its own page is gone to; the menu, a Settings page and
// the players open over the room, which waits at the object and moves back when they close. Through the south doors
// the eye walks the cloister to its board (cloister.js). The book opens on the desk (hours.js): today's conversation
// with tipped-in photos, file dockets, and playable voice memos on its right page, the Briefing over the gutter, the
// Table under the leaf, and the plain page for what a page cannot hold. In the room the ask bar stays at the bottom;
// N, E, S and W turn to a wall, with no mark on any (the owner: "No indicator."), dimming softly while the room rests;
// and the island never floats over the room: the organ shows what plays on one unified console display.
// Loaded by ui/theme.js on home's document while the look is chosen; it takes itself away when another is.
import { api, signedIn } from '/th/client.js';
import { kv } from '/th/idb.js';
import { appFor, landing } from '/th/registry/apps.js';
import { store } from '/th/session.js';
import { launch, from as launchFrom } from '/ui/launch.js';
import { OBJECTS, PAGES } from './objects.js';

/** The renders' release in the private bucket (chapel/<release>/): a new render is a new name. */
export const RELEASE = '2026-12-18';

/** The fonts the room's bands and the organ's screen are drawn in. */
const FONTS = ["430 100px 'EB Garamond'", "600 13px 'Geist Mono'", "400 15px 'Switzer'"];
/** How often a lost drawing context is built again before home goes plain. */
const RESTARTS = 3;
/** Whether this session has said the room could not be drawn. */
const SAID = 'th-chapel-said';
/** The book's moves between its pages: over the gutter, and the leaf. */
const LEAVES = /** @type {Record<string, string>} */ ({
  'R>L': 'glide',
  'L>R': 'glide_back',
  'R>T': 'turn',
  'T>R': 'turn_back',
});

const root = document.documentElement;
const $ = (/** @type {string} */ s) => /** @type {HTMLElement | null} */ (document.querySelector(s));
/** @param {string} tag @param {string} [cls] @param {string} [text] */
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
/** @param {string} text */
const button = (text) => {
  const b = el('button', '', text);
  b.setAttribute('type', 'button');
  return b;
};

/** Whether the background may fetch the moves: not on cellular data or with Data Saver on. */
export function roomy() {
  /** @type {any} */
  const c = /** @type {any} */ (navigator).connection;
  return !c || (!c.saveData && c.type !== 'cellular');
}

/** Reads the most recent reading place from `th-study` strictly read-only without ever creating the DB.
 * @returns {Promise<string>} */
async function studyBookmark() {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return '';
  const dbs = await indexedDB.databases().catch(() => null);
  if (!dbs?.some((d) => d.name === 'th-study')) return '';
  return new Promise((resolve) => {
    let created = false;
    const req = indexedDB.open('th-study');
    req.onupgradeneeded = () => {
      created = true;
      req.transaction?.abort();
    };
    req.onerror = () => resolve('');
    req.onsuccess = () => {
      const db = req.result;
      if (created || !db.objectStoreNames.contains('kv')) {
        db.close();
        resolve('');
        return;
      }
      try {
        const tx = db.transaction('kv', 'readonly');
        const storeObj = tx.objectStore('kv');
        let bestAt = 0;
        let bestPage = 0;
        const cur = storeObj.openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) {
            db.close();
            resolve(bestPage > 0 ? `Study · p. ${bestPage}` : '');
            return;
          }
          const k = String(c.key);
          const v = c.value;
          if (k.startsWith('place:') && v && typeof v.pdf_page === 'number' && (v.at || 0) >= bestAt) {
            bestAt = v.at || 0;
            bestPage = v.pdf_page;
          }
          c.continue();
        };
        cur.onerror = () => {
          db.close();
          resolve('');
        };
      } catch {
        db.close();
        resolve('');
      }
    };
  });
}

/** The room while the look is on; null while off. @type {null | { stop: () => void }} */
let running = null;
let restarts = 0;

/** Builds the room under home. Resolves once it shows, or once it could not (home then stays as it was). */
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
    for (const k of ['chapel', 'chapelUi', 'chapelBook', 'chapelPage', 'chapelPlain']) delete root.dataset[k];
  }
  /** @param {EventTarget} t @param {string} type @param {any} fn @param {any} [opt] */
  const on = (t, type, fn, opt) => {
    t.addEventListener(type, fn, opt);
    offs.push(() => t.removeEventListener(type, fn, opt));
  };
  if (!(await store.read()) || !alive()) return void stop();
  root.dataset.chapel = 'loading';

  // --- the stage under home: the room, its loader, whisper bar, Tonight's Sky card, hold ring -----------------
  const stage = el('div', 'chapel');
  stage.setAttribute('aria-hidden', 'true');
  const canvas = /** @type {HTMLCanvasElement} */ (el('canvas', 'chapel-gl'));
  const loader = el('div', 'chapel-loader');
  const status = el('div', 's', 'Lighting the room…');
  loader.append(el('div', 't', 'Evening Chapel'), status);

  const callout = el('div', 'chapel-callout');
  const card = el('div', 'card');
  const info = el('div', 'info');
  const cName = el('div', 'name');
  const cRole = el('div', 'role');
  const acts = el('div', 'acts');
  info.append(cName, cRole);
  card.append(info, acts);
  callout.append(card);

  const skyCard = el('div', 'chapel-sky');
  skyCard.setAttribute('role', 'dialog');
  skyCard.setAttribute('aria-label', "Tonight's sky");
  const skyEye = el('div', 'sk-eye');
  const skyLine = el('div', 'sk-line');
  const skyDesc = el('div', 'sk-desc');
  const skyWeath = el('div', 'sk-weath');
  const skyActs = el('div', 'sk-acts');
  const skyAstra = button('Open Astra');
  const skyTone = button('Stillness: Off');
  skyTone.className = 'sk-mute';
  const skyClose = button('Close');
  skyClose.className = 'sk-close';
  skyActs.append(skyAstra, skyTone, skyClose);
  skyCard.append(skyEye, skyLine, skyDesc, skyWeath, skyActs);

  const hold = el('div', 'chapel-hold');
  const holdLabel = el('div', 'lbl');
  hold.append(holdLabel);
  hold.insertAdjacentHTML(
    'beforeend',
    '<svg viewBox="0 0 68 68"><circle class="track" cx="34" cy="34" r="30"/><circle class="prog" cx="34" cy="34" r="30"/></svg>',
  );
  const holdProg = /** @type {SVGCircleElement} */ (hold.querySelector('.prog'));
  stage.append(canvas, el('div', 'chapel-scrim'), loader, callout, skyCard, hold, el('div', 'chapel-wait'));

  // N, E, S and W, over home with the ask bar; and the objects as a list, for a screen reader or a keyboard
  const walls = el('div', 'chapel-walls');
  walls.setAttribute('role', 'group');
  walls.setAttribute('aria-label', 'Turn to a wall');
  for (const w of ['north', 'east', 'south', 'west']) {
    const b = button(w[0].toUpperCase());
    b.dataset.wall = w;
    b.setAttribute('aria-label', `The ${w} wall`);
    walls.append(b);
  }
  const list = el('nav', 'chapel-list');
  list.setAttribute('aria-label', 'The chapel');
  for (const [name, o] of Object.entries(OBJECTS)) {
    const b = button(`${o.name}: ${o.opens}`);
    b.dataset.object = name;
    list.append(b);
  }
  // the open book's pages, the way back to the room, and the plain page, for a keyboard or a screen reader (unseen
  // until one comes to them: on the page itself they are a swipe, Back, and the notes in red)
  const leaves = el('nav', 'chapel-pages');
  leaves.setAttribute('aria-label', 'The Book of Hours');
  for (const [go, text] of [
    ['room', '‹ Room'],
    ['L', 'Briefing'],
    ['R', 'This day'],
    ['T', 'Table'],
    ['plain', 'Plain'],
  ]) {
    const b = button(text);
    b.dataset.go = go;
    leaves.append(b);
  }
  const plainBtn = /** @type {HTMLElement} */ (leaves.lastElementChild);
  // the cloister's board, place by place, for a keyboard or a screen reader (unseen until one comes to it)
  const boardList = el('nav', 'chapel-board');
  boardList.setAttribute('aria-label', 'The cloister');
  plainBtn.setAttribute('aria-pressed', 'false');
  /** @type {HTMLElement} */ (leaves.firstElementChild).setAttribute('aria-label', 'Close the book');
  home.before(stage);
  $('#ask')?.before(walls, list, leaves, boardList);
  offs.push(() => {
    stage.remove();
    walls.remove();
    list.remove();
    leaves.remove();
    boardList.remove();
  });
  // The room takes every gesture that starts on it, and so do the walls, the book's pages and the board's list:
  // home's own (the ring, the swipes to the Briefing and the menu) never start there.
  for (const n of [stage, walls, leaves, boardList, skyCard])
    on(n, 'pointerdown', (/** @type {Event} */ e) => e.stopPropagation());

  // Softly dim N E S W after 4 s of stillness; wake cleanly on any touch or look
  let restTimer = 0;
  const wakeWalls = () => {
    walls.classList.remove('rest');
    clearTimeout(restTimer);
    restTimer = window.setTimeout(() => walls.classList.add('rest'), 4000);
  };
  offs.push(() => clearTimeout(restTimer));
  on(stage, 'pointerdown', wakeWalls, { passive: true });
  on(walls, 'pointerdown', wakeWalls, { passive: true });

  let faces = 0;
  /** What the room says while it loads and after: set below once it shows. @type {Record<string, (e: any) => void>} */
  const events = {
    progress: () => {
      faces++;
      status.textContent = `Lighting the room… ${Math.round((Math.min(faces, 6) / 6) * 100)}%`;
    },
    error: (e) => reportError(e),
  };
  /** @type {import('./assets.js').Assets} */
  let assets;
  /** @type {import('./chapel.js').Chapel} */
  let c;
  /** @type {ReturnType<typeof import('./organ.js').createOrgan>} */
  let organ;
  /** @type {Awaited<ReturnType<typeof import('./clock.js').createClock>>} */
  let clock;
  /** @type {ReturnType<typeof import('./gallery.js').createGallery>} */
  let gallery;
  /** @type {ReturnType<typeof import('./sound.js').createSound>} */
  let sound;
  /** @type {any} */
  let scene;
  /** @type {typeof import('/th/island/island.js')} */
  let island;
  let lost = false;
  try {
    // the renderer itself only now, signed in
    const [{ createAssets }, { createChapel }, { createClock }, { createOrgan }, { createGallery }, { createSound }] =
      await Promise.all([
        import('./assets.js'),
        import('./chapel.js'),
        import('./clock.js'),
        import('./organ.js'),
        import('./gallery.js'),
        import('./sound.js'),
      ]);
    if (!alive()) return;
    assets = createAssets({
      version: RELEASE,
      get: (p) => signedIn((tok) => api.download(`/v1/look/chapel/${RELEASE}/${p}`, tok)),
      list: (r) => signedIn((tok) => api.call(`/v1/look/chapel/${r}`, { token: tok })),
    });
    island = await import('/th/island/island.js');
    const [sc, live] = await Promise.all([assets.json('scene.json'), assets.json('live.json')]);
    scene = sc;
    if (!alive()) return;
    c = await createChapel({ canvas, scene, live, blob: assets.blob, host: stage, on: (type, e) => events[type]?.(e) });
    offs.push(() => c.destroy());
    if (!alive()) return;
    // A lost drawing context (the phone took the GPU's memory back): the room is built again from the phone's
    // copy, a few times at most; after that home goes plain.
    on(canvas, 'webglcontextlost', (/** @type {Event} */ e) => {
      if (!alive() || lost) return;
      lost = true;
      e.preventDefault();
      stop();
      if (++restarts <= RESTARTS && root.dataset.look === 'chapel') setTimeout(() => void start(), 400);
    });
    await Promise.all(FONTS.map((f) => document.fonts.load(f).catch(() => {})));
    organ = createOrgan({ chapel: c, scene, island });
    organ.update();
    c.setScrub(organ.scrub);
    // Music and Podcasts grow out of the organ's glass and go back into it: the island's place in this look (out of
    // sight, the middle of the screen)
    island.st.at = () => organ.rect() ?? [innerWidth / 2 - 32, innerHeight / 2 - 20, 64, 40, 10];
    offs.push(() => {
      island.st.at = null;
    });
    clock = await createClock({ chapel: c, scene, blob: assets.blob });
    gallery = createGallery({ chapel: c, scene });
    offs.push(() => gallery.destroy());
    sound = createSound();
    offs.push(() => sound.destroy());
    if (!alive()) return;
  } catch (e) {
    if (!alive()) return;
    // No room: home as it was, and one quiet line (once a session: it is the same each time home loads).
    reportError(e);
    stop();
    if (!sessionStorage.getItem(SAID)) {
      sessionStorage.setItem(SAID, '1');
      import('/th/ui.js')
        .then((u) => u.toast('The chapel couldn’t be drawn here, so home is plain for now.'))
        .catch(() => {});
    }
    return;
  }

  /** 'room' | 'moving' (into an object) | 'app' (over the room) | 'away' (gone to its page) | 'book' (open on the
   * desk) | 'board' (the cloister's) | 'leaving' */
  let ui = 'room';
  /** The cloister's board (cloister.js), once made; without it (an older render) the doors open home's own menu.
   * @type {import('./cloister.js').Cloister | null} */
  let board = null;
  /** The Book of Hours (hours.js), once bound; without it the book is not opened and home's conversation shows.
   * @type {import('./hours.js').Hours | null} */
  let hours = null;
  /** the open book is moving to another page */
  let turning = false;
  /** a conversation of the Table is open over the book: its Back is its own */
  let pastOver = false;
  /** the move under way: resolves at its still (true) or when it could not run (false) */
  let entering = Promise.resolve(true);
  let filming = false;
  /** @type {{ app: string } | null} */
  let selected = null;
  /** @type {(() => void) | null} what stops watching an app over the room */
  let unwatch = null;
  /** Current weather summary from the Briefing (for north window weather + Tonight's Sky card). */
  let weatherLine = '';
  let lastSeenMind = 0;

  /** Updates north window weather + Tonight's Sky text from a Briefing response. @param {any} b */
  const applyWeather = (b) => {
    const w = b?.weather;
    if (!w) return;
    const detail = String(w.detail || '').trim();
    weatherLine = [w.temp, detail].filter(Boolean).join(' · ');
    c.atmosphere.setWeather(detail);
    sound.sync(organ.playing(), c.atmosphere.state.kind);
    c.changed();
  };
  kv('th-data')
    .get('briefing')
    .then((b) => {
      if (alive() && b) applyWeather(b);
    })
    .catch(() => {});

  // Diegetic presence glow on the Liahona from home's edge state (no badges on screen)
  const syncMindPresence = () => {
    const st = $('#edge')?.dataset.state;
    const mind = st === 'think' ? 'working' : st === 'error' ? 'error' : st === 'offline' ? 'waiting' : 'idle';
    c.atmosphere.setPresence({ mind });
    c.changed();
  };
  const edgeEl = $('#edge');
  if (edgeEl) {
    const edgeObs = new MutationObserver(syncMindPresence);
    edgeObs.observe(edgeEl, { attributes: true, attributeFilter: ['data-state'] });
    offs.push(() => edgeObs.disconnect());
    syncMindPresence();
  }
  // Soft desk-lamp glow on the Book of Hours when a fresh reply arrives while you are out in the room
  on(document, 'th:chat', () => {
    if (ui === 'book') return;
    const now = Date.now();
    if (now - lastSeenMind < 2000) return;
    import('/th/chat/index.js')
      .then(({ current }) => {
        if (!alive() || ui === 'book') return;
        const last = current.shown?.[current.shown.length - 1];
        if (last && (last.author === 'mind' || last.author === 'muse') && last.created_at > lastSeenMind) {
          c.atmosphere.setPresence({ book: true });
          c.changed();
        }
      })
      .catch(() => {});
  });

  /** Draws nothing while something covers the whole room: a Settings page, an app over it once the move is done
   * (the menu leaves an edge of the room in sight, dimmed and still), or the plain page over the open book. */
  const cover = () => {
    const covered =
      Boolean(document.querySelector('#app > .spage')) ||
      ui === 'away' ||
      (ui === 'app' && !filming) ||
      (ui === 'book' && !turning && ('chapelPlain' in root.dataset || home.classList.contains('pastview')));
    c.cover(covered);
    hours?.view.pause(covered);
    // a Settings page gone from over the board: what it shows is read again (a page may have changed it)
    if (!covered && ui === 'board') board?.refresh();
  };
  const state = () => ui; // (read afresh after an await)
  /** @param {string} v */
  const setUi = (v) => {
    ui = v;
    stage.dataset.ui = v;
    root.dataset.chapelUi = v;
    // the book's pen at its full pace only with the book open; from across the room, a few times a second
    hours?.view.rate(v === 'book' ? 48 : 320);
    hours?.view.setLive(v === 'book');
    if (v === 'room') wakeWalls();
    cover();
  };
  setUi('room');
  root.dataset.chapel = 'ready';
  loader.classList.add('done');
  restarts = 0;

  // --- opening and coming back --------------------------------------------------------------------------------
  /** @param {string} name the object @param {string} [which] the organ's app: music or podcasts */
  async function open(name, which = name) {
    if (ui !== 'room' || !OBJECTS[name] || (name === 'briefing' && !hours)) return;
    hideCallout();
    hideSky();
    setUi('moving');
    filming = true;
    stage.dataset.wait = ''; // until the film starts (its file may still be coming down)
    entering = c.enter(name, { arrive: () => arrive(name, which) });
    const ok = await entering.catch(() => false);
    filming = false;
    delete stage.dataset.wait;
    if (!ok && state() === 'moving') setUi('room');
    else cover();
  }
  /** The app comes in over the end of the move: its colour grows from the middle, where the object now is.
   * @param {string} name @param {string} id */
  function arrive(name, id) {
    if (!alive()) return;
    if (name === 'briefing' && hours) {
      lastSeenMind = Date.now();
      c.atmosphere.setPresence({ book: false });
      hours.opened();
      setUi('book');
      markPage();
      // Back closes the book (one history entry while it is open)
      if (history.state?.th !== 'book') history.pushState({ th: 'book' }, '');
      return;
    }
    if (id === 'music' || id === 'podcasts') {
      // the app grows out of the organ's glass (island.st.at, above); without the island, its own page
      const away = () => go(id);
      island.openApp(id, { by: 'chapel' }).then((ok) => (ok ? watchPlayer() : away()), away);
      return;
    }
    if (PAGES[name]) return go(PAGES[name]);
    if (name === 'mind') {
      document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'mind' } }));
      return watch(/** @type {HTMLElement} */ ($('#app')), { childList: true }, () => !$('#app > .spage'));
    }
    if (name === 'cloister' && board) {
      // at the board: Back goes back to the room (a leaf open, to the board's rest first)
      board.opened();
      setUi('board');
      if (history.state?.th !== 'board') history.pushState({ th: 'board' }, '');
      return;
    }
    if (name === 'cloister') {
      const side = /** @type {HTMLElement} */ ($('#side'));
      /** @type {HTMLButtonElement | null} */ ($('.skips [data-skip="side"]'))?.click();
      return watch(side, { attributes: true, attributeFilter: ['inert'] }, () => side.inert !== false);
    }
    leave();
  }
  /** Leaves for an app's own page. @param {string} id */
  function go(id) {
    const a = appFor(id);
    if (!a) return void leave();
    setUi('away');
    launchFrom(innerWidth / 2, innerHeight / 2);
    launch(a.color).then(() => location.assign(landing(a.path)));
  }
  /** An app over the room: the eye goes back once `closed()` says it has gone.
   * @param {Node} target @param {MutationObserverInit} what @param {() => boolean} closed */
  function watch(target, what, closed) {
    setUi('app');
    const seen = new MutationObserver(() => {
      if (closed()) leave();
    });
    seen.observe(target, what);
    const t = setTimeout(() => {
      if (ui === 'app' && closed()) leave(); // closed already (a quick Back), or it never opened
    }, 1500);
    unwatch = () => {
      seen.disconnect();
      clearTimeout(t);
    };
  }
  /** A player in front: back to the room once it goes into the island (which the room never shows). */
  function watchPlayer() {
    watch(document.body, { attributes: true, attributeFilter: ['data-island'] }, () =>
      Boolean(document.body.dataset.island),
    );
  }
  async function leave() {
    if (!alive() || ui === 'room' || ui === 'leaving') return;
    if (ui === 'book') {
      // the leaf goes down first: the book is left as it lies in the room
      while (turning) await entering.catch(() => false);
      if (hours?.page === 'T') await toPage('R');
      if (!alive() || state() !== 'book') return;
      // the book's history entries go (the plain page's over its own), and the keys with it
      const th = history.state?.th;
      const steps = th === 'plain' ? 2 : th === 'book' ? 1 : 0;
      setPlain(false, false);
      if (steps) history.go(-steps);
      q?.blur();
      lastSeenMind = Date.now();
    }
    if (ui === 'board') {
      // the board's history entries go (a leaf's over its own), and it is at rest when the eye next comes
      const th = history.state?.th;
      const steps = th === 'leaf' ? 2 : th === 'board' ? 1 : 0;
      if (steps) history.go(-steps);
      board?.show(null);
    }
    unwatch?.();
    unwatch = null;
    setUi('leaving');
    await entering.catch(() => false);
    await c.leave();
    if (!alive()) return;
    setUi('room');
    hours?.at('R');
    organ.update();
  }

  // --- the open book: its pages, the plain page, and the ask bar -----------------------------------------------
  /** Turns the open book to a page: over the gutter, or the leaf (from the Briefing to the Table by this day).
   * @param {'L' | 'R' | 'T'} to @returns {Promise<boolean>} */
  async function toPage(to) {
    if (!hours || ui !== 'book' || turning) return false;
    if (hours.page === to) return true;
    if (hours.page !== 'R' && to !== 'R' && !(await toPage('R'))) return false;
    if (state() !== 'book' || !hours) return false;
    turning = true;
    setPlain(false);
    sound.turn();
    hours.toward(to);
    stage.dataset.wait = '';
    entering = c.enter(LEAVES[`${hours.page}>${to}`]);
    const ok = await entering.catch(() => false);
    turning = false;
    delete stage.dataset.wait;
    if (!alive()) return false;
    if (ok) hours.at(to);
    markPage();
    return ok;
  }
  /** The page the book lies open at, for its controls. */
  function markPage() {
    const p = hours?.page ?? 'R';
    root.dataset.chapelPage = p;
    for (const b of leaves.querySelectorAll('button')) {
      if (b.dataset.go === p) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  }
  /** The plain page over the book: home's own conversation, with all a page cannot hold. It has a history entry
   * of its own, so Back closes it (`steps`: false when the caller takes the entries away itself).
   * @param {boolean} v @param {boolean} [steps] */
  function setPlain(v, steps = true) {
    const was = 'chapelPlain' in root.dataset;
    if (v) root.dataset.chapelPlain = '';
    else delete root.dataset.chapelPlain;
    plainBtn.setAttribute('aria-pressed', String(v));
    if (steps && v && !was && history.state?.th === 'book') history.pushState({ th: 'plain' }, '');
    if (steps && !v && was && history.state?.th === 'plain') history.back();
    cover();
  }
  on(leaves, 'click', (/** @type {MouseEvent} */ e) => {
    const go = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-go]'))?.dataset
      .go;
    if (!go || ui !== 'book') return;
    if (go === 'room') void leave();
    else if (go === 'plain') setPlain(!('chapelPlain' in root.dataset));
    else void toPage(/** @type {'L' | 'R' | 'T'} */ (go));
  });
  // A conversation of the Table opens over the book (th/convos/past.js); the book stays dark and still under it.
  const homeClass = new MutationObserver(() => {
    if (ui === 'book' && home.classList.contains('pastview')) pastOver = true;
    cover();
  });
  homeClass.observe(home, { attributes: true, attributeFilter: ['class'] });
  offs.push(() => homeClass.disconnect());
  // Back in the open book: to the room. Back from the plain page, or a conversation of the Table, only closes that.
  on(window, 'popstate', () => {
    if (ui !== 'book') return;
    const th = history.state?.th;
    if ('chapelPlain' in root.dataset && th !== 'plain') return void setPlain(false, false);
    if (th === 'book' || th === 'past' || th === 'plain') return;
    if (pastOver) {
      pastOver = false;
      history.pushState({ th: 'book' }, '');
      return;
    }
    void leave();
  });
  // Back at the board: an open leaf closes to the rest; at the rest, to the room. Back that closes something over
  // the board (home's menu, its search, a Settings page) leaves the board as it was under it.
  on(window, 'popstate', () => {
    if (ui !== 'board' || !board) return;
    const th = history.state?.th;
    if (th === 'leaf') return;
    if (th === 'board') return void board.show(null);
    if (over()) return;
    void leave();
  });
  /** Something over the board: home's menu (and its search), or a Settings page. */
  const over = () => Boolean(document.querySelector('#app > .spage')) || $('#side')?.inert === false;
  /** Home's own menu over the board, its search open with `search`. @param {boolean} search */
  function menu(search) {
    /** @type {HTMLButtonElement | null} */ ($('.skips [data-skip="side"]'))?.click();
    if (search) /** @type {HTMLButtonElement | null} */ ($('#search'))?.click();
  }
  /** What a place on the board does that is home's to do. @param {import('./cloister.js').Go} go */
  async function boardAct(go) {
    if (ui !== 'board' || !board) return;
    if (go.kind === 'leaf') {
      history.pushState({ th: 'leaf' }, ''); // the board shows it; Back closes it
    } else if (go.kind === 'rest') {
      if (history.state?.th === 'leaf')
        history.back(); // as Back: the board shows its rest as it lands
      else board.show(null);
    } else if (go.kind === 'page') {
      document.dispatchEvent(new CustomEvent('th:open', { detail: { name: go.page, focus: go.focus } }));
    } else if (go.kind === 'search' || go.kind === 'plain' || (go.kind === 'every' && !hours)) {
      menu(go.kind === 'search');
    } else if (go.kind === 'chapel') {
      void leave();
    } else if (go.kind === 'now' || go.kind === 'every') {
      // today's page of the book, or the Table under its leaf: back to the room, and to the desk
      await leave();
      if (!hours || state() !== 'room') return;
      await open('briefing');
      if (go.kind === 'every' && state() === 'book') void toPage('T');
    }
  }
  /** The board's places as buttons, for a keyboard or a screen reader. */
  function boardPlaces() {
    if (!board) return;
    const b = board;
    boardList.replaceChildren(
      ...b.places.map((p) => {
        const n = button(p.label);
        n.addEventListener('click', () => b.choose(p.go));
        return n;
      }),
    );
  }
  // The ask bar in the room opens the book and sends once it lies open; in the book the conversation sends as
  // ever and the page writes it (from the Briefing or the Table the book first goes back to this day).
  const ask = /** @type {HTMLFormElement | null} */ ($('#ask'));
  const q = /** @type {HTMLTextAreaElement | null} */ ($('#q'));
  let through = false;
  on(
    document,
    'submit',
    (/** @type {SubmitEvent} */ e) => {
      if (through || !hours || !ask || e.target !== ask) return;
      if (ui === 'book') {
        if (hours.page !== 'R') void toPage('R');
        return;
      }
      if (ui !== 'room' || !q?.value.trim()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      q.blur();
      void open('briefing').then(() => {
        through = true;
        try {
          ask.requestSubmit();
        } finally {
          through = false;
        }
      });
    },
    true,
  );
  // Back from an app's page that the browser kept whole: the eye moves back into the room.
  on(window, 'pageshow', (/** @type {PageTransitionEvent} */ e) => {
    if (e.persisted && ui === 'away') leave();
  });
  on(document, 'visibilitychange', () => sound.sync(organ.playing(), c.atmosphere.state.kind));
  // A Settings page over the room however it came (the menu, a link in the conversation): nothing drawn under it.
  const pages = new MutationObserver(cover);
  pages.observe(/** @type {HTMLElement} */ ($('#app')), { childList: true });
  offs.push(() => pages.disconnect());

  // --- Tonight's Sky card (tap the astronomical clock's sky band) --------------------------------------------
  function syncToneBtn() {
    skyTone.textContent = sound.ambience ? 'Stillness: On' : 'Stillness: Off';
    skyTone.setAttribute('aria-pressed', String(sound.ambience));
  }
  function showSky() {
    hideCallout();
    const tn = clock.info();
    skyEye.textContent = tn.eyebrow;
    skyLine.textContent = tn.line;
    skyDesc.textContent = tn.sentence;
    skyWeath.textContent = weatherLine ? `Outside: ${weatherLine}` : '';
    skyWeath.style.display = weatherLine ? '' : 'none';
    syncToneBtn();
    skyCard.classList.add('show');
  }
  function hideSky() {
    skyCard.classList.remove('show');
  }
  on(skyAstra, 'click', (/** @type {MouseEvent} */ e) => {
    e.stopPropagation();
    hideSky();
    void open('astra');
  });
  on(skyTone, 'click', (/** @type {MouseEvent} */ e) => {
    e.stopPropagation();
    sound.setAmbience(!sound.ambience);
    sound.sync(organ.playing(), c.atmosphere.state.kind);
    syncToneBtn();
  });
  on(skyClose, 'click', (/** @type {MouseEvent} */ e) => {
    e.stopPropagation();
    hideSky();
  });

  // --- what an object opens: quiet bottom whisper bar, and the ring under a holding finger -------------------
  /** @param {string} name */
  function showCallout(name) {
    hideSky();
    selected = { app: name };
    const o = OBJECTS[name];
    cName.textContent = name === 'photos' ? gallery.label() : o.name;
    cRole.textContent = o.opens;
    acts.replaceChildren();
    /** @param {string} text @param {() => void} fn @param {string} [cls] */
    const act = (text, fn, cls = '') => {
      const b = button(text);
      if (cls) b.className = cls;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      acts.append(b);
    };
    if (name === 'music') {
      act('Music', () => open('music', 'music'));
      act('Podcasts', () => open('music', 'podcasts'));
    } else if (name === 'photos') {
      if (gallery.count > 0) {
        act(
          'Next print',
          () => {
            void gallery.next().then(() => {
              if (selected?.app === 'photos') cName.textContent = gallery.label();
            });
          },
          'sec',
        );
      }
      act('Open', () => open('photos'));
    } else {
      act('Open', () => open(name));
    }
    if (name === 'study') {
      void studyBookmark().then((place) => {
        if (alive() && place && selected?.app === 'study') cRole.textContent = place;
      });
    }
    callout.classList.add('show');
    c.warm(name);
  }
  function hideCallout() {
    selected = null;
    callout.classList.remove('show');
  }

  /** @type {{ app: string, t: number } | null} */
  let lastTap = null;
  /** a hold that began on the organ's glass: it works the console key instead of opening Podcasts */
  let organHold = false;
  Object.assign(events, {
    move: () => delete stage.dataset.wait,
    /** the page turning: the conversation's ink goes up with the leaf @param {{ t: number }} e */
    leaf: (e) => hours?.view.leaf(e.t),
    look: () => {
      hideCallout();
      hideSky();
      wakeWalls();
    },
    /** @param {{ app: string, point: import('./math.js').Vec3 | null, x: number, y: number }} e */
    tap: (e) => {
      if (ui !== 'room') return;
      wakeWalls();
      if (e.app === 'music' && organ.tap(e.x, e.y, (which) => open('music', which || 'music'))) return;
      if (clock.hitBand(e.x, e.y)) {
        showSky();
        return;
      }
      if (!e.app || !OBJECTS[e.app] || !e.point) {
        hideCallout();
        hideSky();
        lastTap = null;
        return;
      }
      const now = performance.now();
      if ((lastTap?.app === e.app && now - lastTap.t < 320) || selected?.app === e.app) {
        lastTap = null;
        open(e.app);
      } else {
        lastTap = { app: e.app, t: now };
        showCallout(e.app);
      }
    },
    /** @param {{ state: string, app: string, frac: number, x: number, y: number }} e */
    hold: (e) => {
      if (ui !== 'room') return;
      if (e.state === 'start') organHold = e.app === 'music' && organ.owns(e.x, e.y);
      if (organHold) {
        if (e.state === 'done') organ.tap(e.x, e.y, (which) => open('music', which || 'music'));
        if (e.state === 'done' || e.state === 'cancel') organHold = false;
        return;
      }
      if (e.state === 'start' && e.app && OBJECTS[e.app]) {
        hold.style.left = `${e.x}px`;
        hold.style.top = `${e.y}px`;
        // Hold on the organ's wooden pipes opens Podcasts directly (tap opens Music or the console glass)
        holdLabel.textContent = e.app === 'music' ? 'Podcasts' : OBJECTS[e.app].opens.split(' · ')[0];
        hold.classList.add('active');
        c.warm(e.app);
      } else if (e.state === 'progress') {
        holdProg.style.strokeDashoffset = String(188.5 * (1 - e.frac));
      } else {
        hold.classList.remove('active');
        holdProg.style.strokeDashoffset = '188.5';
        if (e.state === 'done' && e.app && OBJECTS[e.app]) {
          open(e.app, e.app === 'music' ? 'podcasts' : e.app);
        }
      }
    },
  });
  on(walls, 'click', (/** @type {MouseEvent} */ e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-wall]'));
    if (b && ui === 'room') {
      wakeWalls();
      c.face(/** @type {any} */ (b.dataset.wall));
    }
  });
  on(list, 'click', (/** @type {MouseEvent} */ e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-object]'));
    if (b?.dataset.object) open(b.dataset.object);
  });

  // --- the room's own clock: the organ's screen while something plays, the hands each 20 s --------------------
  let lastClock = performance.now();
  const timer = setInterval(() => {
    if (document.hidden || !alive()) return;
    const now = performance.now();
    if (ui === 'room' || ui === 'moving' || ui === 'leaving') organ.update(now / 1000, ui === 'room');
    sound.sync(organ.playing(), c.atmosphere.state.kind);
    if (now - lastClock > 20_000) {
      lastClock = now;
      clock.set().catch(reportError);
    }
  }, 300);
  offs.push(() => clearInterval(timer));

  // The Book of Hours, bound once the room shows; if it cannot be, the book stays shut and home's conversation
  // stays in sight over the room.
  if (ask && q) {
    try {
      const { createHours } = await import('./hours.js');
      if (!alive()) return;
      const h = await createHours({
        chapel: c,
        scene,
        canvas,
        ask,
        q,
        open: () => ui === 'book' && !turning && !('chapelPlain' in root.dataset),
        turn: (to) => void toPage(to),
        thread: (id) => void import('/th/convos/menu.js').then((m) => m.openThread(id)).catch(reportError),
        plain: () => setPlain(true),
        room: () => void leave(),
        blob: assets.blob,
        onSeal: () => sound.seal(),
        onBriefing: applyWeather,
      });
      if (!alive()) return void h.destroy();
      hours = h;
      offs.push(() => h.destroy());
      h.view.rate(ui === 'book' ? 48 : 320);
      h.view.setLive(ui === 'book');
      cover();
      root.dataset.chapelBook = '';
    } catch (e) {
      reportError(e);
    }
  }

  // The cloister's board, made once the room shows (in an older render there is none, and the doors open home's
  // own menu).
  try {
    const { createCloister } = await import('./cloister.js');
    if (!alive()) return;
    board = createCloister({
      chapel: c,
      scene,
      canvas,
      blob: assets.blob,
      here: () => ui === 'board' && !over(),
      act: (go) => void boardAct(go).catch(reportError),
      drawn: boardPlaces,
    });
    const b = board;
    if (b) offs.push(() => b.destroy());
  } catch (e) {
    reportError(e);
  }

  // Files a new release did not change are first moved across on the phone (on any connection). Then every move and
  // still comes down in the background (on Wi-Fi), the likeliest first, one at a time; then the older release's files
  // go. On cellular data a move comes when its object is first tapped.
  const book = ['briefing', 'glide', 'turn', 'glide_back', 'turn_back'];
  const order = [...(hours ? book : []), 'music', 'cloister', 'astra', 'study', 'mind', 'guitar', 'photos', 'media'];
  const paths = [...new Set([...order, ...Object.keys(scene.moves)])]
    .filter((n) => scene.moves[n] && (hours || !book.includes(n)))
    .flatMap((n) => {
      const m = scene.moves[n];
      return [
        `video/${m.file}.mp4`,
        `still/${m.still}.jpg`,
        ...['a', 'b', 'c', 't'].map((k) => `still/${m.still}_${k}.png`),
      ];
    });
  assets
    .carry(alive)
    .then(() => (roomy() ? assets.prefetch([...new Set(paths)], alive) : false))
    .then((whole) => (whole ? assets.prune() : undefined))
    .catch(() => {});
}

// On while the look is chosen; gone the moment another is. The same look set again (Settings puts every phone
// setting back on <html> as it loads) changes nothing: a room that could not be drawn is not tried twice.
let following = '';
const follow = () => {
  const look = root.dataset.look ?? '';
  if (look === following) return;
  following = look;
  if (look === 'chapel') void start();
  else running?.stop();
};
follow();
new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ['data-look'] });
