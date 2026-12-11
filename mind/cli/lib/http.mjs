// One HTTPS call to the Worker, with the headers RUNTIME.md §5.1 and API.md §1 ask for,
// and retries (1 s, 2 s, 4 s) on network errors and 5xx.
//
// The token: in cloud sessions the environment's network secret adds `Authorization` on the way
// out, so th normally has no token at all. `TH_TOKEN` is used only when it is set (local runs, tests).
// The token is never logged, printed or put in a URL.
import {checkRoute} from './contract.mjs';
import {EXIT, ThError, VERSION, exitFor} from './io.mjs';
import {getState, setState} from './state.mjs';

const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== '' && value !== undefined ? Number(value) : fallback);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** `--proposal <id>`: the approved card that lets a write through while its standing permission is
 * Ask (API.md §11.11), sent as `TH-Proposal`; the Worker checks the card itself. */
export function proposalHeaders(flags) {
  const id = flags.proposal;
  if (id === undefined) return undefined;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    throw new ThError(EXIT.validation, 'validation', '--proposal takes the approved card\'s id');
  return {'TH-Proposal': id};
}

/** A gated write's `permit` (its class and position: `tell` means say what you did), when it has one. */
export const permitOut = data => (data && data.permit ? {permit: data.permit} : {});

export function settings(env = process.env) {
  return {
    api: (env.TH_API || '').replace(/\/+$/, ''),
    token: env.TH_TOKEN || '',
    role: env.TH_ROLE || '',
    session: env.CLAUDE_CODE_REMOTE_SESSION_ID || getState('session_id') || '',
    retryBaseMs: num(env.TH_RETRY_BASE_MS, 1000),
    timeoutMs: num(env.TH_REQUEST_TIMEOUT_MS, 28_000),
  };
}

async function readBody(res) {
  const text = await res.text().catch(() => '');
  if (!text) return {};
  try { return JSON.parse(text); } catch {
    if (res.ok) throw new ThError(EXIT.unexpected, 'bad_json', `the Worker answered HTTP ${res.status} with non-JSON`);
    return {error: {code: 'unavailable', message: `non-JSON response (HTTP ${res.status})`}};
  }
}

/**
 * @param {string} method
 * @param {string} path  starts with /v1/
 * @param {{query?: Record<string, any>, body?: any, raw?: Buffer, headers?: Record<string,string>,
 *          retry?: boolean, timeoutMs?: number}} [opts]
 * @returns {Promise<{status: number, data: any, headers: Headers}>}
 */
export async function request(method, path, opts = {}) {
  checkRoute(method, path);
  const s = settings();
  if (!s.api) throw new ThError(EXIT.unreachable, 'no_api', 'TH_API is not set');
  const url = new URL(s.api + path);
  for (const [k, v] of Object.entries(opts.query || {})) {
    if (v !== undefined && v !== null && v !== '' && v !== false) url.searchParams.set(k, String(v));
  }
  /** @type {Record<string, string>} */
  const headers = {'TH-Client': `th/${VERSION}`, ...(opts.headers || {})};
  if (s.role) headers['TH-Role'] = s.role;
  if (s.session) headers['TH-Session'] = s.session;
  // The eval sandbox (th eval begin … end, EVALS.md §1.1): every call goes to the scratch instance.
  if (opts.sandbox !== false && (process.env.TH_SANDBOX === 'eval' || getState('sandbox') === 'eval')) headers['TH-Sandbox'] = 'eval';
  if (s.token) headers.Authorization = `Bearer ${s.token}`;
  let body;
  if (opts.raw !== undefined) body = opts.raw;
  else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }

  const tries = opts.retry === false ? 1 : 4;
  let last = new ThError(EXIT.unreachable, 'unreachable', 'no attempt made');
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await sleep(s.retryBaseMs * 2 ** (attempt - 1));
    let res;
    try {
      res = await fetch(url, {method, headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? s.timeoutMs)});
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      last = new ThError(EXIT.unreachable, timedOut ? 'timeout' : 'unreachable',
        `${method} ${url.pathname}: ${timedOut ? 'timed out' : error?.cause?.code || error?.cause?.errors?.[0]?.code || error?.message || 'network error'}`);
      continue;
    }
    const data = await readBody(res);
    if (res.ok) return {status: res.status, data, headers: res.headers};
    const code = data?.error?.code || `http_${res.status}`;
    const exit = exitFor(res.status, code);
    last = new ThError(exit, code, data?.error?.message || `HTTP ${res.status}`,
      data?.error?.request_id || res.headers.get('th-request-id'), data?.error?.details);
    if (exit !== EXIT.unreachable) throw last;
  }
  throw last;
}

/** `TH-Waiting` on a chat session's status or say: owner messages sent while it works, not yet
 * handed to it (state `waiting`). th tells the session once per count (waitingNotice). */
export function noteWaiting(res) {
  const raw = res?.headers?.get?.('th-waiting');
  if (raw === null || raw === undefined) return;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return;
  const was = getState('waiting');
  if (!n) { if (was) setState('waiting', null); return; }
  if (was?.n !== n) setState('waiting', {n, told: was?.told ?? 0});
}

/** Once per count: tells the session on stderr that the owner wrote while it works. */
export function waitingNotice() {
  const w = getState('waiting');
  if (!w || !(w.n > 0) || w.told >= w.n) return false;
  setState('waiting', {n: w.n, told: w.n});
  process.stderr.write(`th: WAITING: the owner sent ${w.n} new message${w.n === 1 ? '' : 's'} while you work. ` +
    'Finish this step and answer; th reply (or th listen) then hands it to you.\n');
  return true;
}

/** RUNTIME.md §5.1: when the owner has tapped Stop, say/status responses say so; th prints `th: STOP` on stderr. */
export function stopNotice(res) {
  noteWaiting(res);
  if (res.headers.get('th-stop') === '1' || res.data?.stop) {
    process.stderr.write('th: STOP: the owner tapped Stop. Finish the current step, reply "Stopped. Done: … Not done: …", and stop that work.\n');
    return true;
  }
  return false;
}
