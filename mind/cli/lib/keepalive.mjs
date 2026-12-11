// While the mind works on a reply no th command is running, so nothing renews the chat lease
// (90 s) and the Worker would take the session for dead and start another one. So when th hands
// the session owner messages it reports `working` itself, naming them (`ack`): that acknowledges
// exactly what the model got (a hand-out lost on the way is never acknowledged, so the Worker hands
// it out again, RUNTIME.md §4.5), renews the lease and lets the PostToolUse hook's live notes go on.
// An acknowledgement that doesn't get through is sent again by the keep-alive. And it leaves one
// small detached process that repeats the report every 25 s until the next th listen, reply or wait
// starts, the session closes or is limited (the StopFailure hook's local mark, which stops it even
// when its report never reached the Worker), or 10 minutes pass. The process dies with the
// container, so a session that is really gone still lapses and is owned up to. Each report also
// learns whether owner messages wait untaken (`TH-Waiting`), which th tells the session at its
// next command (http.mjs). `th keepalive` is th's own: the mind never runs it.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {noteWaiting, request} from './http.mjs';
import {getState, setState} from './state.mjs';

const TH = fileURLToPath(new URL('../th.mjs', import.meta.url));
const everyMs = () => Number(process.env.TH_KEEPALIVE_MS) || 25_000;
const maxMs = () => Number(process.env.TH_KEEPALIVE_MAX_MS) || 10 * 60_000;

/** One `working` report, with the acknowledgement still owed (state `ack`), cleared once it lands. */
async function working() {
  const owed = Array.isArray(getState('ack')) ? getState('ack') : [];
  const res = await request('POST', '/v1/mind/status', {body: {state: 'working', ...(owed.length ? {ack: owed} : {})}, retry: false});
  if (owed.length) {
    const left = (Array.isArray(getState('ack')) ? getState('ack') : []).filter(id => !owed.includes(id));
    setState('ack', left.length ? left : null);
  }
  noteWaiting(res);
  setState('status', {state: 'working', at: Date.now()});
}

/** th has just handed the model owner messages (`ids`; none: only keep the lease while it works):
 * acknowledge them, and keep the lease while the mind works. Never fails the command it is part of. */
export async function handedOver(ids = []) {
  if (process.env.TH_ROLE !== 'chat') return;
  const owed = Array.isArray(getState('ack')) ? getState('ack') : [];
  if (ids.length) setState('ack', [...new Set([...owed, ...ids])].slice(-50));
  try { await working(); } catch { /* the keep-alive tries again, acknowledgement and all */ }
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  setState('keepalive', nonce);
  if (process.env.TH_KEEPALIVE === 'off') return;
  try {
    spawn(process.execPath, [TH, 'keepalive', nonce], {detached: true, stdio: 'ignore', env: process.env}).unref();
  } catch { /* best effort: the hook's live notes renew the lease too */ }
}

/** A listener starts: its own takes renew the lease from here, so the keep-alive ends. */
export function listening() {
  if (getState('keepalive')) setState('keepalive', null);
}

/** The session hit a limit or an API error (the StopFailure hook): no more `working` from here,
 * whether or not its report reached the Worker, so the lease lapses and a new wake can come. */
export function stopKeeping() {
  setState('keepalive', null);
  setState('status', {state: 'limited', at: Date.now()});
}

/** `th keepalive <nonce>`: the detached process itself. */
export async function keepalive(nonce) {
  const until = Date.now() + maxMs();
  while (Date.now() < until) {
    await new Promise(r => setTimeout(r, everyMs()));
    if (getState('keepalive') !== nonce || getState('closed') === true || getState('status')?.state !== 'working') return 0;
    try { await working(); } catch { /* next round */ }
  }
  return 0;
}
