// @ts-check
// St Paul's on home (Settings › Appearance › Look): the inside of the cathedral by candlelight, full screen, to walk
// about in (church/, a frame of its own with its own script). The app stands over it, one tap away: a small gold button
// at the foot brings home as Classic has it, over the church gone dark and still, and Back leads into the church again. Held,
// that button is home's own empty spot (the ring of apps), and a swipe from it brings the Briefing or the menu, so
// nothing in the church itself needs a finger's language of home's. Where the apps will stand in the church is not
// settled yet (docs/design/ST-PAULS.md).
// Loaded by ui/theme.js on home's document while the look is chosen; it takes itself away when another is.
import { api, signedIn } from '/th/client.js';
import { toggle as layer } from '/th/layers.js';
import { store } from '/th/session.js';
import { createAssets } from '../worlds/assets.js';
import { FILES, named, RELEASE } from './files.js';
import { patient } from './patience.js';

/** Whether this session has said that the church could not be drawn. */
const SAID = 'th-pauls-said';
/** How often it is asked whether nobody walks just now, before the next file is fetched ahead (ms). */
const LULL = 700;

const root = document.documentElement;
const $ = (/** @type {string} */ s) => /** @type {HTMLElement | null} */ (document.querySelector(s));
/** @param {string} tag @param {string} cls */
const el = (tag, cls) => {
  const n = document.createElement(tag);
  n.className = cls;
  return n;
};
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** One quiet line. @param {string} text */
const say = (text) => void import('/th/ui.js').then((u) => u.toast(text)).catch(() => {});
/** Whether what has not been asked for may be fetched: not on cellular data or with Data Saver on. */
const roomy = () => {
  const c = /** @type {any} */ (navigator).connection;
  return !c || (!c.saveData && c.type !== 'cellular');
};

/** What the frame's own page offers (church/main.js). @typedef {Window & { HUSH?: (on: boolean) => void,
 *   QUIET?: () => boolean }} Church */

/** The church while the look is on; null while off. @type {null | { stop: () => void }} */
let running = null;

/** Opens the church under home. */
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
    delete root.dataset.pauls;
    delete root.dataset.paulsIn;
  }
  /** @param {EventTarget} t @param {string} type @param {any} fn @param {any} [opt] */
  const on = (t, type, fn, opt) => {
    t.addEventListener(type, fn, opt);
    offs.push(() => t.removeEventListener(type, fn, opt));
  };
  if (!(await store.read()) || !alive()) return void stop();
  root.dataset.pauls = 'loading';

  // --- its files: signed in, and kept on the phone ---------------------------------------------------------------------
  const line = patient((p) => signedIn((tok) => api.download(`/v1/look/chapel/${RELEASE}/${p}`, tok)), {
    on: (reached) => {
      if (!reached && root.dataset.pauls === 'ready' && inside())
        say('The rest of St Paul’s can’t be reached just now. It comes by itself when it can.');
    },
  });
  on(window, 'online', () => {
    line.again();
    if (root.dataset.pauls === 'ready') void ahead();
  });
  const assets = createAssets({
    version: RELEASE,
    world: 'pauls',
    get: line.get,
    on: (_, e) => reportError(e), // the phone would not keep a file
  });
  const has = new Set(FILES);

  // --- the church, and the button ----------------------------------------------------------------------------------------
  const stage = el('div', 'pauls');
  const frame = /** @type {HTMLIFrameElement & { church?: object }} */ (el('iframe', 'pauls-church'));
  frame.title = 'St Paul’s';
  frame.allow = 'clipboard-write';
  frame.church = {
    /** One of its files by its path, or null for one it does not have. @param {string} path */
    file: (path) => (has.has(path) ? assets.blob(named(path)) : Promise.resolve(null)),
    /** How it goes. @param {string} kind @param {any} [what] */
    told: (kind, what) => {
      if (!alive()) return;
      if (kind === 'ready') ready();
      if (kind === 'failed') failed(what);
    },
  };
  frame.src = '/pauls/church/';
  stage.append(frame, el('div', 'pauls-scrim'));
  // not a <button>: a finger held on it opens home's ring of apps, as on any empty spot (apps/home/home.js `blocked`)
  const door = el('div', 'pauls-door');
  door.setAttribute('role', 'button');
  door.tabIndex = 0;
  home.before(stage);
  home.after(door);
  offs.push(() => {
    stage.remove();
    door.remove();
  });
  const church = () => /** @type {Church | null} */ (frame.contentWindow);

  /** In the church itself, or at home over it. */
  const inside = () => 'paulsIn' in root.dataset;
  /** @param {boolean} yes */
  function enter(yes) {
    if (yes) root.dataset.paulsIn = '';
    else {
      delete root.dataset.paulsIn;
      door.classList.remove('news');
    }
    door.setAttribute('aria-label', yes ? 'Thunderhead: home over the church' : 'Back into the church');
    if (yes) $('#q')?.blur();
    layer('pauls-home', !yes, () => enter(true));
    cover();
  }
  offs.push(() => layer('pauls-home', false, () => {}));

  /** Nothing is drawn while something lies over the church: home, the Briefing, the menu, a Settings page, an app. */
  function cover() {
    const over =
      !inside() ||
      $('#brief')?.inert === false ||
      $('#side')?.inert === false ||
      Boolean(document.querySelector('#app > .spage')) ||
      // (an app put away is marked on <body> first, and as `parked` only when it has sunk: island.js)
      (!document.body.dataset.island && Boolean(document.querySelector('.th-app-shell:not(.parked)')));
    church()?.HUSH?.(over);
    // and its small line does not stand under home's date (a page that has only begun to come has no root yet; it is told again when it stands)
    church()?.document?.documentElement?.toggleAttribute('data-under', over);
  }
  const watch = new MutationObserver(cover);
  watch.observe(app, { childList: true });
  watch.observe(document.body, { attributes: true, attributeFilter: ['data-island'], childList: true });
  for (const n of [$('#brief'), $('#side')]) if (n) watch.observe(n, { attributes: true, attributeFilter: ['inert'] });
  offs.push(() => watch.disconnect());
  on(document, 'th:app-ready', cover);

  const press = () => {
    if ($('#ring')?.classList.contains('show')) return; // it was held: the ring's own
    enter(!inside());
  };
  on(door, 'click', press);
  on(door, 'keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    press();
  });

  // Whatever sends one home (a conversation or a hit in the menu, the Briefing's "Waiting on you", search's "ask instead")
  // means home itself, over the church. The row Now too, which at home only says that this is the conversation one is in.
  on(document, 'th:go', (/** @type {CustomEvent} */ e) => {
    if (e.detail === 'home' && inside()) enter(false);
  });
  on(
    document,
    'click',
    (/** @type {Event} */ e) => {
      if (
        !inside() ||
        !(/** @type {HTMLElement} */ (e.target).closest?.('#now')) ||
        home.classList.contains('pastview')
      )
        return;
      e.stopPropagation();
      document.dispatchEvent(new CustomEvent('th:go', { detail: 'home' }));
    },
    true,
  );
  const past = new MutationObserver(() => {
    if (home.classList.contains('pastview') && inside()) enter(false);
  });
  past.observe(home, { attributes: true, attributeFilter: ['class'] });
  offs.push(() => past.disconnect());
  // Something shared from another app waits in home's ask bar (apps/home/boot.js `shared`).
  const q = /** @type {HTMLTextAreaElement | null} */ ($('#q'));
  const shared = () => Boolean(q?.value.startsWith('Shared: '));
  if (q)
    on(q, 'input', () => {
      if (shared() && inside()) enter(false);
    });
  // Something waits at home: the button says so with a red seal. Home's edge is gold while a security notice or a decision
  // needs the owner (boot.js `glow`).
  const edge = $('#edge');
  const waits = () =>
    door.classList.toggle(
      'news',
      inside() &&
        Boolean(
          edge?.classList.contains('gold') || $('#decision')?.childElementCount || $('#turns > .card.news:not(.gone)'),
        ),
    );
  on(document, 'th:decisions', waits);
  on(document, 'th:news', waits);
  const gold = new MutationObserver(waits);
  if (edge) gold.observe(edge, { attributes: true, attributeFilter: ['class'] });
  offs.push(() => gold.disconnect());

  /** The church stands. */
  function ready() {
    root.dataset.pauls = 'ready';
    cover();
    void ahead();
  }
  /** No church: home as it was, and one quiet line (once a session). @param {any} e */
  function failed(e) {
    reportError(e instanceof Error ? e : new Error(`pauls: ${e}`));
    stop();
    if (sessionStorage.getItem(SAID)) return;
    sessionStorage.setItem(SAID, '1');
    say('St Paul’s couldn’t be drawn here, so home is plain for now.');
  }
  let fetching = false;
  /** What is further on comes down ahead of one's steps, a file at a time, never on cellular data and never while one walks
   * or looks about; then an older release's files go. */
  async function ahead() {
    if (fetching) return; // (the church may stand up a second time, when the phone took its picture away)
    fetching = true;
    try {
      for (const f of FILES) {
        while (alive() && (document.hidden || !roomy() || !church()?.QUIET?.())) await wait(LULL);
        if (!alive() || !(await assets.prefetch([named(f)], alive))) return;
      }
      await assets.prune();
    } catch {
      // the next visit carries on
    } finally {
      fetching = false;
    }
  }

  enter(!shared());
  waits();
}

// On while the look is chosen; gone the moment another is.
const follow = () => {
  if (root.dataset.look === 'pauls') void start();
  else {
    running?.stop();
    delete root.dataset.pauls; // (chosen and left again before this script was here: ui/theme.js had said `soon`)
  }
};
follow();
new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ['data-look'] });
