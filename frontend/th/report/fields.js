// The editor's reports: what a report may hold, one list for the phone that records it (journal.js), the background
// worker that sends it (send.js) and the reader (scripts/reports.mjs). The owner, 2026-11-17: "design a better
// reporting design": a field not named here is dropped where it is recorded, and counted there, so a new one cannot be
// lost on the way unseen (it was: the reset logs of 2026-11-16 never left the phone). Numbers and a few fixed words
// only, never a photo, its name or its settings. A plain script (no import or export), so the background worker can
// load it too (importScripts): it sets `thReportFields`.
(() => {
  /** What an event is. Timings of the editor and the engine pages, as before (open, full, detail, fine, save, tune,
   * check, move, turn, lost, oom), and how a swipe of the panel and a turn of the tool dial went (`swipe`, `tools`); and the flight recorder's own: `begin`/`end` of a heavy job (an unended one is what
   * was running when the page or the chip died), `died` (a visit that never closed, found by the next), `phone` and
   * `gpu` (what this phone is), `mark` (the compare page's verdicts), `dropped` (a field not in this list, by name).
   * And the wider diagnostics (the owner, 2026-12-04: "expand the diagnostics completely"): `fault` (an error the page or the
   * engine met: where, its kind, its message with every name taken out (`tidy`), and the lines of this site's code it came
   * from), `life` (the page hidden, shown, frozen, put away), `jank` (the scripts that held the page and the taps answered
   * late, summed), `layout` (two controls drawn over each other, by their class names), `self` (the self-test page's
   * steps as it goes), `edit` (a control dragged: how the drafts kept up), `settle` (a view come to rest below 100 %) and
   * `script` (which of this site's code held the page longest in a half minute: its file, the function the browser entered it
   * by and how it was called, as the browser's long-animation-frame measure names them; never what it was working on). */
  const KINDS = ['open', 'full', 'detail', 'fine', 'save', 'tune', 'check', 'move', 'turn', 'swipe', 'tools', 'lost', 'oom', 'begin', 'end', 'died', 'phone', 'gpu', 'mark', 'dropped', 'pipeline',
    'fault', 'life', 'jank', 'layout', 'self', 'edit', 'settle', 'script',   // the wider diagnostics (2026-12-04): see below
    'music', 'shell'];   // the player and home as they keep music going (2026-12-15): see ACTS below
  const NUMBERS = new Set(['at', 'ms', 'heard', 'fromCopy', 'decode', 'threads', 'code', 'wasm', 'pool', 'waited', 'age', 'px', 'files', 'bytes', 'gpu', 'read', 'write', 'demosaic', 'noise', 'sharpen', 'warp', 'colour', 'net', 'fell', 'made', 'wait', 'off', 'first', 'kept', 'again', 'held',
      ...['op', 'alt', 'wid', 'one', 'blk', 'nar'].flatMap((k) => Array.from({ length: 16 }, (_, i) => `${k}${i}`)),   // the network's passes timed apart: as the phone runs them (an export: net-tune.js `timed`), and on the engine test page each other way too (-1 none, -2 it did not compile)
      'laid', 'whole', 'chosen', 'floats', 'after', 'ways', 'apart', 'apartc', 'cpu1', 'cpun', 'fuse1', 'fusen', 'gpu1', 'tog', 'togn', 'togl',
      'shots', 'same', 'diff', 'offdb', 'offgrid', 'netdb', 'netndb',
      'frames', 'worst', 'slow', 'busy', 'parts', 'part', 'left', 'pct', 'steps', 'back', 'refit', 'rebuilt',
      'mb', 'peakMb', 'budgetMb', 'since', 'level', 'tile', 'calm', 'graph',
      'asked', 'drawn', 'merged', 'gpuWait', 'heap', 'heapMax', 'line', 'line2', 'line3', 'col', 'count', 'total', 'late', 'lateWorst', 'area', 'vw', 'vh', 'store', 'quota', 'discarded', 'persisted', 'sw', 'online',
      'cpu', 'ahead', 'gap', 'deepest', 'forced', 'compiling', 'working', 'ready', 'whole', 'place', 'places', 'row', 'seen'].concat(['t', 'cores', 'memory', 'dpr', 'w', 'h', 'hidden', 'fails', 'tta', 'wino'],
      // `music` and `shell` (2026-12-15): where a song is and how long it is (ms), which deck (0, 1) and the player's state
      // (0 stopped, 1 playing, 2 paused), each deck's readyState and networkState, what is buffered ahead (ms), a try's
      // number, the AudioContext's clock (ms), and 0/1 flags: the deck paused, ended, has played, kept as the lock
      // screen's anchor, the silent keeper on, the player's own pause, a song resumable, and the shell's reasons to wait
      ['pos', 'dur', 'deck', 'state', 'rs', 'ns', 'paused', 'ended', 'played', 'buf', 'attempt', 'anchor', 'keeper', 'quiet', 'idle',
        'decks', 'auto', 'self', 'acMs', 'resumable', 'playing', 'typing', 'overlay', 'busy', 'visible', 'written', 'frames', 'tracks']));
  /** Fractions, kept to four places (where on a photo the compare page was looked at, how far in). */
  const FRACTIONS = new Set(['x', 'y', 'zoom']);
  const MARKS = '(frame|part|tile|map|board|copy|long)', WAY = /^(classic|faster|network|camera|file)$/;
  const ERR = /^[A-Za-z0-9 .,:;()\[\]\/_=+#<>~'-]{0,320}$/, SRC = /^\/[A-Za-z0-9_.\/-]{1,80}$/, EL = /^[a-z0-9]{1,12}(\.[A-Za-z0-9_-]{1,40})?$/;
  /** A fault's message made safe to keep: whatever is quoted goes (a name could be), except property reads
   * ("reading 'x'"), WebGPU/DOM API calls ("Failed to execute 'createBuffer' on 'GPUDevice'") and GPU object labels;
   * addresses, file names and camera-shaped names (DSCF1234) are redacted; plain characters only, 320 at most. @param {unknown} text */
  function tidy(text) {
    return String(text ?? '')
      .replace(/\((reading|setting) '([A-Za-z_$][\w$]{0,31})'\)/g, '($1 <$2>)')
      .replace(/\b(Failed to execute|on|property|method|argument|parameter) '([A-Za-z_$][\w$]{0,39})'/g, '$1 <$2>')
      .replace(/'(GPU[A-Za-z0-9_]{0,36}|HTML[A-Za-z0-9_]{0,36}|OffscreenCanvas|ImageBitmap|IDB[A-Za-z0-9_]{0,32}|Worker|WebAssembly)'/g, '<$1>')
      .replace(/\[(\w{1,24}) "([A-Za-z][A-Za-z0-9 ._:-]{0,39})"\]/g, '[$1 <$2>]')
      .replace(/("[^"\n]*"|`[^`\n]*`|\u201c[^\u201d\n]*\u201d|\u2018[^\u2019\n]*\u2019|(?<![A-Za-z0-9])'[^'\n]*'(?![A-Za-z0-9]))/g, '~')
      .replace(/\b(?:blob|https?|file|data):\S+/gi, '~')
      .replace(/(?<=^|[\s,;()\[\]=:])(?:[A-Za-z]:\\|[^\s/\\,;()\[\]=:]*[/\\])[^\n,;()\[\]]{0,260}\.(?:raf|jpe?g|png|tiff?|dng|heic|xmp|cube|zip|dcp|json|webp|avif)\b/gi, '~')
      .replace(/(?<!\S)\S+\.(?:raf|jpe?g|png|tiff?|dng|heic|xmp|cube|zip|dcp|json|webp|avif)\b/gi, '~')
      .replace(/\b[A-Za-z_]{1,8}\d{4,}\b/g, '~')
      .replace(/[^A-Za-z0-9 .,:;()\[\]\/_=+#<>~-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 320);
  }
  /** What is kept of an error: its kind, its message tidied, and up to three places of this site's code on its way
   * (path and line; never a query, never another site's). @param {any} e */
  function say(e) {
    const out = /** @type {Record<string, string | number>} */ ({ type: String(e?.name || (e instanceof Object ? e.constructor?.name || 'Error' : typeof e)).replace(/[^A-Za-z0-9]/g, '').slice(0, 32) || 'Error', err: tidy(e?.message ?? e) });
    const origin = /** @type {any} */ (globalThis).location?.origin || '';
    let i = 0;
    for (const m of String(e?.stack || '').matchAll(/(?:blob:)?(https?:\/\/[^/\s)]+)(\/[A-Za-z0-9_.\/-]{1,80}?\.m?js)(?:\?[^:\s)]*)?:(\d+)(?::(\d+))?/g)) {
      if (origin && m[1] !== origin) continue;
      if (i && out[i === 1 ? 'src' : `src${i}`] === m[2] && out[i === 1 ? 'line' : `line${i}`] === +m[3]) continue;
      i++; out[i === 1 ? 'src' : `src${i}`] = m[2]; out[i === 1 ? 'line' : `line${i}`] = +m[3]; if (i === 1 && m[4]) out.col = +m[4];
      if (i === 3) break;
    }
    return out;
  }
  /** What a `music` event (the player, music/src/player/report-log.js) or a `shell` event (home: its updates, the island and
   * its frames, the ways home is left) is. The owner, 2026-12-15: "extensive automatically saving logging", so a phone's
   * background playback, its AirPods presses and what home did meanwhile can be read without a copied report. */
  const ACTS = [
    // the player: its state, its decks and the songs they load, what the lock screen and headset asked, the system's pauses
    'boot', 'state', 'load', 'play', 'pause', 'ended', 'error', 'end', 'seek', 'sleep', 'media', 'sys-pause', 'sys-resume', 'quiet', 'kick',
    // what keeps the phone's media session (the lock screen's card and the headset's buttons) while the music pauses or changes
    'anchor', 'anchor-off', 'keeper-on', 'keeper-off', 'keeper-pause', 'hold', 'hold-end',
    // the network: a stream's tries, its waits for the network, its fallback; the stall guard's stalls, reloads, give-up, resume
    'stream-retry', 'stream-wait', 'stream-fallback', 'reload', 'preload', 'preload-fail', 'stall', 'recover', 'give-up', 'auto-resume', 'skip', 'offline-skip',
    // the sound engine and the page: the AudioContext's state, a watchdog's findings, a wake from the background, a snapshot
    'ctx', 'ctx-stuck', 'ctx-fallback', 'wake', 'snapshot', 'theme-hold', 'theme-reload', 'link',
    // sign-in: asked for, held back (never from a headset or a hidden page), gone to, cleared by a check
    'signin', 'signin-held', 'signin-go', 'signin-clear',
    // home: a release waiting, applied, reloading; the island's frames and commands; the ways home opens an app or is left
    'update-found', 'update-wait', 'update-apply', 'update-reload', 'frame-load', 'frame-ready', 'frame-reset', 'frame-restore', 'frame-retry',
    'island-cmd', 'open-app', 'deep-link', 'route-open', 'notify-open', 'back', 'hush', 'rewarm', 'leave',
  ];
  const WORDS = /** @type {Record<string, RegExp>} */ ({
    file: /^(raf|jpeg|stack)$/, kinds: /^(JPEG|PNG|TIFF)( (JPEG|PNG|TIFF)){0,7}$/,
    job: /^(none|open|full|copy|copy-maker|copy-compile|copy-tile|copy-read|raw|raw-hot|prep|starfish|detail|small|export)$/,   // a heavy job (and what a reset or a death blamed); the copy's own steps: its demosaic made, its passes compiled, its first tile, its reading back
    outcome: /^(done|left|failed|landed|returned|chose|shut)$/,   // a job's; a swipe's (on to another section, or back); a turn of the tool dial's (a tool chosen, or let go of)
    ran: new RegExp(`^(none|${MARKS}( ${MARKS}){0,6})$`),   // what ran in a gesture's worst gap (photos/app/moved.js)
    model: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/, android: /^[0-9.]{1,12}$/,   // the phone's model number (SM-A155F) and Android version, as Chrome gives them
    vendor: /^[a-z0-9][a-z0-9 ._-]{0,31}$/, arch: /^[a-z0-9][a-z0-9 ._-]{0,31}$/,   // the graphics chip's maker and kind (arm, valhall)
    stage: /^(draft|preview|full|starfish)$/,   // what a 100 % view showed when its time was taken (`detail`, `fine`; the graph's viewport too)
    from: /^(graph|classic)$/, to: /^(graph|classic)$/, why: /^(noroom|lost|node|stall|open|test)$/,   // a photo put on the other drawing pipeline, and why (photos/app/session/graph.js `fellBack`)
    where: /^(window|promise|load|open|draw|node|gpu|self|export|save|worker)$/,   // a fault's place
    step: /^[a-z0-9-]{1,24}$/,   // how far a job had come (a graph open: nodes, source, photo; a stall: what was being made; the self-test's steps)
    err: ERR, type: /^[A-Za-z0-9]{1,32}$/,   // a fault's message, names taken out (`tidy`: `clean` runs it whatever the caller did), and its kind (TypeError)
    src: SRC, src2: SRC, src3: SRC,   // the files of this site's code a fault came through (with `line`, `line2`, `line3`)
    ev: /^(hidden|shown|freeze|resume|hide|show|offline|online)$/, nav: /^(navigate|reload|back_forward|prerender)$/,   // the page's comings and goings, and how this visit began
    part: /^(resident|n1|n2|picture|scratch|present|work|limit)$/,   // the part of the graph's memory told no most often (graph/budget.js)
    fn: /^[A-Za-z0-9_$.]{1,48}$/, call: /^[a-z-]{1,24}$/,   // a script that held the page: the function it was entered by (this site's code's own name) and how (event-listener, user-callback, resolve-promise…)
    el1: EL, el2: EL,   // two controls drawn over each other, each as tag.class (the site's own class names)
    a: WAY, b: WAY, picked: WAY, name: /^[a-zA-Z0-9]{1,24}$/,   // a mark's two ways and the one picked; `dropped`: the field's name
    act: new RegExp(`^(${ACTS.join('|')})$`),   // what a `music` or `shell` event is (ACTS)
    by: /^(ui|media|island|system|guard|sleep|end|auto|intent|boot|access|update|keeper|anchor|stream|chat|search|briefing|notify|ring|back|theme|timer|visible|hidden|network)$/,   // who or what caused it
    reason: /^[a-z0-9][a-z0-9.-]{0,31}$/,   // a code: a stream's failure (network, http-503, media-3), a lock-screen action (nexttrack), a wait's cause
    ac: /^(running|suspended|interrupted|closed|none)$/,   // the AudioContext's state
    route: /^(stream|element|copy|played|none)$/,   // where a song plays from: streamed, the plain element, an offline copy, a kept played copy
    song: /^[0-9a-f]{8}$/,   // a song, as a short hash of its id (to follow one song through a visit; never its title)
    app: /^(music|podcasts|home)$/,   // which app an island or update event is about
  });
  /** One event made safe: its known fields only, and the names of any others (`dropped`). @param {any} e
   * @returns {{ ok: Record<string, number | string | boolean> | null, dropped: string[] }} */
  function clean(e) {
    if (!e || typeof e !== 'object' || !KINDS.includes(e.kind)) return { ok: null, dropped: [] };
    const ok = /** @type {Record<string, number | string | boolean>} */ ({ kind: e.kind }), dropped = [];
    for (const [k, v] of Object.entries(e)) {
      if (k === 'kind') continue;
      if (NUMBERS.has(k) && Number.isFinite(v)) ok[k] = Math.round(v);
      else if (FRACTIONS.has(k) && Number.isFinite(v)) ok[k] = Math.round(v * 1e4) / 1e4;
      else if (k === 'err' && typeof v === 'string') ok[k] = tidy(v);   // (tidied here whatever the caller did: the one gate)
      else if (WORDS[k] && typeof v === 'string' && WORDS[k].test(v)) ok[k] = v;
      else if (k === 'quick' && typeof v === 'boolean') ok[k] = v;
      else if (v !== undefined) dropped.push(k);
    }
    return { ok, dropped };
  }
  /** Whether `name` is a field an event may hold. @param {string} name */
  const known = (name) => NUMBERS.has(name) || FRACTIONS.has(name) || name in WORDS || name === 'quick' || name === 'kind';
  /** @type {any} */ (globalThis).thReportFields = { KINDS, clean, known, tidy, say };
})();
