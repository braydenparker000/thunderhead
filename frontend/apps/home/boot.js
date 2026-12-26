// Sign-in for the shell. With no API address configured, it does nothing and Home stays as in P0.
// Otherwise: no session → /signin/?next=<this path>; a session → the menu's Settings button opens
// Settings (its rows open the other pages), /settings/<page>/ opens one directly, security notices show on
// Home as cards with the gold bottom edge until answered (SIGN-IN.md §3.3, §11.4), and so do
// decision cards (th/decide/card.js, HOME.md §3), and /share/ (the share sheet) puts what was shared
// in the ask bar. Always: the service worker (th/update.js).
import { api, configured, flushPendingSignout, signedIn, toSignin } from '/th/client.js';
import { lineFor } from '/th/copy.js';
import { failure } from '/th/flow.js';
import { noticeCard } from '/th/format.js';
import { onSignedOut, store } from '/th/session.js';
import { el, toast, tooSoon } from '/th/ui.js';
import { startUpdates } from '/th/update.js';

const ROUTES = { '/settings/password/': 'account', '/settings/agents/': 'agents', '/settings/devices/': 'devices', '/settings/memory/': 'memory', '/settings/photos/': 'photos', '/settings/workshop/': 'workshop' };

/** Whether the app names a release of Photos' private network (lab/engine/net-super-pin.js; tests/lab-super.test.mjs holds the two
 * together): home asks for nothing of it until then. */
const NEXT_NET = true;

// The service worker works with or without sign-in.
startUpdates();

/** Into home's flight recorder (th/report/journal.js, `shell`).
 * @param {string} act @param {Record<string, unknown>} fields */
const note = (act, fields) => import('/th/report/journal.js').then((j) => j.shell(act, fields)).catch(() => false);
// Home keeps its flight recorder from the start of each visit (the owner, 2026-12-15: "extensive automatically saving
// logging"): its faults, its pauses and what it does about the music in its frames; never the look for controls drawn
// over each other, which home's layers are by design.
if (window.top === window.self) {
  requestAnimationFrame(() => setTimeout(() => {
    import('/th/report/journal.js').then((j) => j.start('', { layout: false })).catch(() => {});
  }, 0));
}

const feel = new URLSearchParams(location.search).get('feel');
if (feel === 'off' && window.top === window.self) { try { localStorage.removeItem('th.lab.feel'); } catch {} }

// A framed copy does nothing at all (frame guard, SECURITY.md §4.3).
if (configured && window.top === window.self) {
  if (!(await store.read())) toSignin();
  else void start().then(() => {
    if (feel !== null && feel !== 'off') return import('/lab/feel/panel.js').then((m) => m.start());
  });
}

async function start() {
  const root = document.documentElement;
  root.dataset.signedIn = '';
  onSignedOut(() => location.replace('/signin/'));
  flushPendingSignout();
  for (const row of document.querySelectorAll('[data-open] small')) row.remove();
  // The Settings home builds synchronously once both modules are parsed, even if tapped before idle.
  const open = async (name, opts) => {
    const [settings] = await Promise.all([import('/apps/settings/settings.js'), ...(name === 'settings' || name === 'quiet' ? [import('/apps/settings/home.js')] : [])]);
    return settings.openPage(name, opts);
  };
  const prepareMenu = menuCode();
  // Capture phase: the rows' "comes with sign-in" toasts (home.js) never run once signed in.
  document.addEventListener('click', (e) => {
    const row = e.target.closest?.('[data-open]');
    if (!row) return;
    e.stopImmediatePropagation();
    open(row.dataset.open, { over: Boolean(row.closest('.spage')) });
  }, true);
  // Search's "Go to" (th/convos/search.js) opens a page, or Settings at one of its controls.
  document.addEventListener('th:open', (e) => open(e.detail.name, { focus: e.detail.focus }));
  const path = location.pathname.endsWith('/') ? location.pathname : `${location.pathname}/`;
  if (ROUTES[path]) {
    open(ROUTES[path], { role: new URLSearchParams(location.search).get('new') ?? undefined, fromRoute: true });
    note('route-open', { reason: ROUTES[path], by: 'boot' });
  }
  routed(open);
  if (path === '/share/') shared();
  // A Forget that never reached the Worker (the Memory page closed first) goes now; that page
  // sends its own when it is the one opening.
  try {
    if (localStorage.getItem('th.p.forget') && ROUTES[path] !== 'memory')
      import('/apps/settings/memory-queue.js').then((m) => m.flush()).catch(() => {});
  } catch {}
  // The conversation loads after the first paint, so the shell stays small (PERFORMANCE.md §2). If
  // it can't, the ask bar says so (home.js) rather than doing nothing.
  requestAnimationFrame(() => setTimeout(() => import('/th/chat/index.js').then((m) => m.startChat()).catch(() => { root.dataset.chat = 'failed'; }).finally(() => {
    const prepare = () => Promise.all([prepareMenu(), import('/apps/settings/settings.js'), import('/apps/settings/home.js')]).catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(prepare, { timeout: 2000 });
    else setTimeout(prepare, 2000);
  }), 0));
  // The Briefing page (BRIEFING.md) too: from this phone at once, then from the Worker.
  requestAnimationFrame(() => setTimeout(() => import('/th/briefing/page.js').then((m) => m.startBriefing()).catch(() => {}), 0));
  // Decision cards (HOME.md §3) load after the first paint too.
  requestAnimationFrame(() => setTimeout(() => import('/th/decide/card.js').then((m) => m.startDecisions()).catch(() => {}), 0));
  // The shell's and home's senses (th/senses/shell.js): heard from what home shows, ids and times.
  requestAnimationFrame(() => setTimeout(() => import('/th/senses/shell.js').then((m) => m.startShellSenses()).catch(() => {}), 0));
  // The editor's reports go to the owner's storage from the background worker (th/report/send.js); a while after
  // home opens it is asked again, and where there is no background worker home sends them itself.
  setTimeout(() => import('/th/report/journal.js').then((j) => { if (navigator.serviceWorker?.controller) j.sendSoon(); else return import('/th/report/fields.js').then(() => import('/th/report/send.js')).then(() => /** @type {any} */ (globalThis).thReportSend()); }).catch(() => {}), 8000);
  // Photos' private network (API.md §11.32), where the app names one the phone lacks: fetched here, since Photos' page may reach no server.
  // Soon after the first paint: going on to Photos leaves this page, and a file on its way with it (it is asked for again next time).
  if (NEXT_NET) setTimeout(() => import('/lab/engine/net-super-store.js').then((m) => m.fetchSuper()).catch(() => {}), 4_000);
  // What's new after an update (th/news), once per release, unless the owner turned it off.
  if (localStorage.getItem('th.s.chat.news') !== 'false') requestAnimationFrame(() => setTimeout(() => import('/th/news/news.js').then((m) => m.startNews()).catch(() => {}), 0));
  // Push (SECURITY.md §10): when it is on, the subscription follows a replaced key and a new sign-in.
  if ('Notification' in window && Notification.permission === 'granted')
    requestAnimationFrame(() => setTimeout(() => import('/th/push/phone.js').then((m) => m.recheck()).catch(() => {}), 0));
  const show = notices(open);
  // One /v1/auth/me at a time; a change heard meanwhile asks once more after it.
  let busy = false, again = false;
  const load = async (first = false) => {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        try { show((await signedIn((t) => api.me(t))).notices ?? []); } catch (e) { if (first && failure(e).kind === 'api') toast(lineFor(failure(e))); }
      } while (again);
    } finally { busy = false; }
  };
  // A notice made or answered elsewhere (a reset requested, a new sign-in) comes as a `notice` change.
  document.addEventListener('th:changed', (e) => {
    if ((/** @type {CustomEvent<string[]>} */ (e).detail ?? []).includes('notice')) void load();
  });
  await load(true);
}

/** A notification's tap that finds home open (sw.js `openAt`): one of home's own pages opens in place, as a route
 * does at boot, over what is open (an app in front goes down into the island first, as Back takes it), with a step
 * and an address of its own, so what plays in the island plays on; home itself is there already. The worker is
 * answered, or loads the place after 1.5 s as before; it also says when it only brought home to the front or loads
 * a place in it, for the flight recorder. */
function routed(open) {
  navigator.serviceWorker?.addEventListener('message', async (e) => {
    const m = e.data, port = e.ports?.[0];
    if (m?.type === 'th-notify' && (m.how === 'focus' || m.how === 'navigate')) {
      await note('notify-open', { reason: m.how, by: 'notify' });
      return port?.postMessage({ ok: true });
    }
    if (m?.type !== 'th-route' || (m.path !== '/' && !ROUTES[m.path])) return;
    const page = ROUTES[m.path];
    try {
      if (history.state?.th === 'app' && document.querySelector('.th-app-shell:not(.parked)')) await back();
      if (page) {
        const was = history.state;
        await open(page, { fromRoute: true, over: document.querySelector('.spage') !== null });
        // (a step the page took itself, where the owner had just touched home: th/layers.js; it takes the address)
        if (history.state !== was) history.replaceState(history.state, '', m.path);
        else if (location.pathname !== m.path) history.pushState(null, '', m.path);
      }
      note('route-open', { reason: page ?? 'home', by: 'notify' });
      note('notify-open', { reason: 'route', by: 'notify' });
      port?.postMessage({ ok: true });
    } catch {
      port?.postMessage({ ok: false });
    }
  });
}

/** One step back, once it has landed (at most half a second). */
function back() {
  return new Promise((resolve) => {
    addEventListener('popstate', resolve, { once: true });
    setTimeout(resolve, 500);
    history.back();
  });
}

/** Something shared from another app (the manifest's share target, IDEAS.md HM3): it waits in the ask
 * bar as "Shared: …" for the owner's words; nothing reaches the mind until they send it. */
function shared() {
  const p = new URLSearchParams(location.search);
  const said = p.get('text') ?? '';
  const url = (p.get('url') || said.match(/https?:\/\/\S+/)?.[0] || '').slice(0, 1000);
  const words = [(p.get('title') ?? '').trim(), said.replace(url, '').trim()].filter(Boolean).join(' · ').slice(0, 300);
  history.replaceState(null, '', '/');
  const q = /** @type {HTMLTextAreaElement | null} */ (document.querySelector('#q'));
  if (!q || !(words || url)) return;
  q.value = `Shared: ${[words, url].filter(Boolean).join(' ')} `;
  q.dispatchEvent(new Event('input'));
  setTimeout(() => q.focus(), 300);
}

/** The menu's conversations and search (th/convos) load once the menu starts to open, so the shell
 * stays inside its budget; a tap on "Search everything" waits for them. */
function menuCode() {
  const side = document.querySelector('#side');
  /** @type {Promise<unknown> | null} */
  let menu = null;
  const load = () => (menu ??= import('/th/convos/menu.js').then((m) => m.startMenu()).catch((e) => { menu = null; throw e; }));
  new MutationObserver(() => { if (side.classList.contains('open')) load().catch(() => {}); }).observe(side, { attributes: true, attributeFilter: ['class'] });
  // Capture phase: the pill's "comes with sign-in" toast (home.js) never runs once signed in.
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('#search')) return;
    e.stopImmediatePropagation();
    load().then(() => import('/th/convos/search.js')).then((s) => s.enter()).catch(() => toast("Couldn't load search. Reload to try again."));
  }, true);
  // Task B may supply a cheap preparation hook. Without it, parsing must not load conversations.
  return () => import('/th/convos/menu.js').then((m) => { if (typeof m.prepare === 'function') m.prepare(); });
}

const hidden = (id) => { try { return localStorage.getItem(`th.p.hide.${id}`) === '1'; } catch { return false; } };

/** Home's notice cards; the returned function shows a fresh list from /v1/auth/me: new cards
 * join, and ones answered or ended elsewhere fold. */
function notices(open) {
  const turns = document.querySelector('#turns');
  const edge = document.querySelector('#edge');
  /** @type {Map<string, HTMLElement>} */
  const cards = new Map();
  // Gold while any card needs the owner: a notice here, or a decision card (th/decide/card.js).
  const glow = () => edge?.classList.toggle('gold', document.querySelector('#convo .card.notice:not(.gone), #decision .card:not(.gone)') !== null);
  const fold = (id) => { const card = cards.get(id); cards.delete(id); card?.classList.add('gone'); setTimeout(() => card?.remove(), 600); glow(); };
  return (items) => {
    const shown = items.filter((n) => !hidden(n.id));
    for (const id of [...cards.keys()]) if (!shown.some((n) => n.id === id)) fold(id);
    for (const n of shown) if (!cards.has(n.id)) add(n);
    document.querySelector('#hint')?.classList.toggle('gone', cards.size > 0);
    glow();
  };

  function add(n) {
    const c = noticeCard(n);
    const buttons = c.buttons.map((b) => {
      const btn = el('button', { type: 'button', class: b.primary ? 'yes' : '', text: b.label });
      btn.addEventListener('click', () => act(n, b.act, btn));
      return btn;
    });
    const card = el('div', { class: 'card notice', role: 'group', 'aria-label': 'Security notice' }, [
      el('div', { class: 'why' }, [el('span', { class: 'd' }), 'Security']),
      el('div', { class: 'q', text: c.text }),
      el('div', { class: 'decide' }, buttons),
    ]);
    cards.set(n.id, card);
    turns.append(card);
  }

  async function act(n, what, btn) {
    if (tooSoon()) return;
    if (what === 'hide') {
      try { localStorage.setItem(`th.p.hide.${n.id}`, '1'); } catch {}
      fold(n.id);
      return;
    }
    btn.disabled = true;
    try {
      if (what === 'cancel_reset') await signedIn((t) => api.cancelReset(t, n.args.ticket_id));
      else await signedIn((t) => api.ackNotice(t, n.id, what === 'agents' ? 'ok' : what));
      fold(n.id);
      if (what === 'agents') open('agents');
      if (what === 'cancel_reset') toast('Reset cancelled');
      if (what === 'not_me') toast(n.kind === 'agent_key_created' ? 'Key revoked' : 'Signed out');
    } catch (e) {
      btn.disabled = false;
      toast(lineFor(failure(e)));
    }
  }
}
