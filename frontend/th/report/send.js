// @ts-check
// The editor's reports to the owner's own storage (API.md §11.27), sent by the background worker (sw.js loads this
// with importScripts; Settings' "Send now" and home load it too): the editor's page reaches nothing itself (its CSP
// allows no other host). Whatever is new in the flight recorder (journal.js) goes, a day's events to one file for this
// phone (`report-<model>-<day>.json`): each send puts up that day's file whole, with the sessions it holds, and removes
// the one it sent of that day before, so the owner's workshop holds one file a phone a day; a file older than 30 days
// is removed. Only signed in, and only where the owner leaves Settings › Privacy and data › Editor reports on (the
// pages tell the recorder: `meta.send`; this worker cannot read the setting itself). A failure keeps everything for the
// next try (the background worker's sync is tried again by the browser, the page closed or not). At most one send
// each GAP_MS (the owner, 2026-12-15): each puts up the day's file whole, and home and Music ask at every screen-off,
// so a day of music had the file going up again and again; what comes meanwhile waits for the next ask after the gap.
// Settings' "Send now" goes whatever the gap (`now`). A plain script (no import or export), so the background worker
// can load it: it sets `thReportSend`.
(() => {
  const DB = 'th-report', KEEP_DAYS = 30, G = /** @type {any} */ (globalThis);
  /** @param {IDBDatabase} d @param {string[]} stores @param {IDBTransactionMode} mode @param {(t: IDBTransaction) => any} f @returns {Promise<any>} */
  const tx = (d, stores, mode, f) => new Promise((resolve) => {
    try { const t = d.transaction(stores, mode), r = f(t); t.oncomplete = () => resolve(r && 'result' in r ? r.result : r); t.onerror = t.onabort = () => resolve(undefined); } catch { resolve(undefined); }
  });
  /** @param {string} name @returns {Promise<IDBDatabase | null>} */
  const open = (name) => new Promise((resolve) => {
    try { const req = indexedDB.open(name); req.onupgradeneeded = () => { req.transaction?.abort(); resolve(null); }; req.onsuccess = () => resolve(req.result); req.onerror = () => resolve(null); } catch { resolve(null); }
  });
  /** The session's token, as the shell keeps it (IndexedDB `th-auth`); null signed out. */
  async function token() {
    const d = await open('th-auth'); if (!d) return null;
    const s = await tx(d, ['kv'], 'readonly', (t) => t.objectStore('kv').get('session')); d.close();
    return typeof s?.token === 'string' ? s.token : null;
  }
  /** The shortest time between two sends but a "Send now" (`now`) or a forced one: a send puts up the day's file whole. */
  const GAP_MS = 30 * 60_000;
  const MAX_DAY_BYTES = 7_500_000;   // stay cleanly under Worker's 8 MiB single-part workshop cap
  const PERMANENT_4XX = new Set([400, 404, 413, 422]);
  /** The API's address from this site's config.js (Cache Storage first so offline never mimics signed-out), or ''. */
  async function api() {
    const parse = async (/** @type {Response | null | undefined} */ r) => {
      if (!r?.ok) return '';
      const m = /CONFIG = (\{.*\});/.exec(await r.text());
      return m ? String(JSON.parse(m[1]).api || '').replace(/\/+$/, '') : '';
    };
    try {
      const cached = typeof caches !== 'undefined' ? await parse(await caches.match('/config.js')) : '';
      if (cached) return cached;
    } catch { /* fall through to network */ }
    try { return await parse(await fetch('/config.js', { cache: 'no-cache' })); } catch { return ''; }
  }
  const hex = async (/** @type {Blob} */ b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer())), (x) => x.toString(16).padStart(2, '0')).join('');
  /** A UUIDv7, as the Worker asks for a file's id. */
  function uuid7() {
    const b = crypto.getRandomValues(new Uint8Array(16)), ms = Date.now();
    for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) % 256;
    b[6] = (b[6] & 0x0f) | 0x70; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  const day = (/** @type {number} */ at) => new Date(at).toISOString().slice(0, 10);
  const S = /^[0-9a-z]{6,24}$/;
  /** A session as it goes: its known fields only. @param {any} s */
  const session = (s) => ({ id: String(s.id), at: Number(s.at) || 0, build: /^[0-9a-f]{0,12}$/.test(s.build || '') ? s.build : '', cores: Number(s.cores) || 0, memory: Number(s.memory) || 0, closed: s.closed ? 1 : 0, died: s.died ? 1 : 0 });
  /** Serializes a day's payload, trimming oldest non-meta events if it exceeds MAX_DAY_BYTES.
   * @param {string} dd @param {any} phone @param {any[]} sessions @param {any[]} evs */
  function packDay(dd, phone, sessions, evs) {
    const mk = (/** @type {any[]} */ list) => {
      const ids = new Set(list.map((e) => e.s));
      return new Blob([JSON.stringify({ v: 2, day: dd, phone: phone ? { model: phone.model || '', android: phone.android || '', cores: phone.cores || 0, memory: phone.memory || 0 } : null, sessions: sessions.filter((s) => ids.has(s.id)).map(session), events: list })], { type: 'application/json' });
    };
    let body = mk(evs);
    if (body.size <= MAX_DAY_BYTES) return body;
    const head = evs.filter((e) => e.kind === 'phone' || e.kind === 'gpu').slice(-2);
    let tail = evs;
    while (body.size > MAX_DAY_BYTES && tail.length > 16) {
      tail = tail.slice(Math.ceil(tail.length / 3));
      const seen = new Set(tail);
      body = mk([...head.filter((e) => !seen.has(e)), ...tail]);
    }
    return body;
  }
  let going = /** @type {Promise<{ sent: number, files: number, why?: string }> | null} */ (null);
  /** @param {() => Promise<{ sent: number, files: number, why?: string }>} fn @returns {Promise<{ sent: number, files: number, why?: string }>} */
  const withLock = async (fn) => (navigator.locks?.request ? await navigator.locks.request('th-report-send', fn) : await fn());

  /** Sends what is new. `o.force`: whatever the last send, the day's files go again. `o.now`: whatever the gap (GAP_MS)
   * since the last send ("Send now"). Gives how many events went, in how many files, or why none ('too soon': within
   * the gap). @param {{ force?: boolean, now?: boolean }} [o] */
  G.thReportSend = (o = {}) => (going ||= withLock(async () => {
    const F = G.thReportFields;
    const d = await open(DB);
    if (!d || !F) return { sent: 0, files: 0, why: 'nothing kept' };
    try {
      const [send, cursor, files, sentAt] = await tx(d, ['meta'], 'readonly', (t) => { const m = t.objectStore('meta'), r = [m.get('send'), m.get('cursor'), m.get('files'), m.get('sentAt')]; return { get result() { return r.map((x) => x.result); } }; });
      if (send === false) return { sent: 0, files: 0, why: 'switched off' };
      // (a last send that reads as later than now is a clock put back: it holds nothing)
      const since = Date.now() - (Number(sentAt) || 0);
      if (!o.force && !o.now && since >= 0 && since < GAP_MS) return { sent: 0, files: 0, why: 'too soon' };
      const [tok, base] = await Promise.all([token(), api()]);
      if (!tok) return { sent: 0, files: 0, why: 'signed out' };
      if (!base) return { sent: 0, files: 0, why: navigator.onLine === false ? 'not sent' : 'signed out' };
      const fresh = (await tx(d, ['events'], 'readonly', (t) => t.objectStore('events').getAll(IDBKeyRange.lowerBound(o.force ? 0 : cursor || 0, true)))) || [];
      if (!fresh.length) return { sent: 0, files: 0, why: 'nothing new' };
      const days = [...new Set(fresh.map((/** @type {any} */ e) => day(e.at)))], kept = /** @type {Record<string, string>} */ ({ ...(files || {}) });
      const all = /** @type {any[]} */ ((await tx(d, ['events'], 'readonly', (t) => t.objectStore('events').getAll())) || []), sessions = /** @type {any[]} */ ((await tx(d, ['sessions'], 'readonly', (t) => t.objectStore('sessions').getAll())) || []);
      const headers = { Authorization: `Bearer ${tok}`, 'TH-Client': 'report.2' };
      let sent = 0, made = 0, top = cursor || 0;
      for (const dd of days) {
        const evs = all.filter((e) => day(e.at) === dd && S.test(e.s)).map((e) => { const { ok } = F.clean(e); return ok && { s: e.s, n: Number(e.n) || 0, at: Number(e.at) || 0, ...ok }; }).filter(Boolean);
        const phone = evs.filter((e) => e.kind === 'phone').at(-1), model = String(phone?.model || 'phone').replace(/[^A-Za-z0-9-]/g, '') || 'phone';
        const body = packDay(dd, phone, sessions, evs);
        const id = uuid7(), name = `report-${model}-${dd}.json`;
        const put = await fetch(`${base}/v1/workshop/${id}/parts/1?bytes=${body.size}`, { method: 'PUT', body, headers: { ...headers, 'Content-Type': 'application/octet-stream', 'TH-File-Name': encodeURIComponent(name), 'TH-Sha256': await hex(body) } }).catch(() => null);
        if (!put?.ok) {
          if (put && PERMANENT_4XX.has(put.status)) {
            console.warn(`th-report: skipping ${dd} (HTTP ${put.status}, ${body.size} bytes)`);
            for (const e of fresh) if (day(e.at) === dd && e.k > top) top = e.k;
            await tx(d, ['meta'], 'readwrite', (t) => t.objectStore('meta').put(top, 'cursor'));
            continue;
          }
          return { sent, files: made, why: 'not sent' };
        }
        if (kept[dd]) await fetch(`${base}/v1/workshop/${kept[dd]}`, { method: 'DELETE', headers }).catch(() => null);   // the day's file before this one
        kept[dd] = id; made++;
        for (const e of fresh) if (day(e.at) === dd) { sent++; if (e.k > top) top = e.k; }
        await tx(d, ['meta'], 'readwrite', (t) => { const m = t.objectStore('meta'); m.put(top, 'cursor'); m.put(kept, 'files'); });
      }
      const old = day(Date.now() - KEEP_DAYS * 86_400_000);   // a month on, a day's file goes
      for (const [dd, id] of Object.entries(kept)) if (dd < old) { await fetch(`${base}/v1/workshop/${id}`, { method: 'DELETE', headers }).catch(() => null); delete kept[dd]; }
      await tx(d, ['meta'], 'readwrite', (t) => { const m = t.objectStore('meta'); m.put(top, 'cursor'); m.put(kept, 'files'); m.put(Date.now(), 'sentAt'); });
      return { sent, files: made };
    } finally { d.close(); }
  }).finally(() => { going = null; }));
})();
